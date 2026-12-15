import { DurableObject } from "cloudflare:workers";
import {
  applyFlip,
  configureNextRound,
  createRoomState,
  joinRoom,
  leaveRoom,
  nextRoomAlarmAt,
  publicRoomState,
  RECONNECT_GRACE_MS,
  releaseExpiredDisconnectedPlayers,
  resolvePending,
  roomExpired,
  sanitizeRoomCode,
  seatForToken,
  setConnected,
  setReady,
} from "./room-core.mjs";

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 6;
const MAX_MESSAGE_BYTES = 64 * 1024;
const SOCKET_PROTOCOL = "jp-match";

function randomString(length, alphabet = ROOM_ALPHABET) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function createToken() {
  return randomString(32, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_");
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

async function readJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_MESSAGE_BYTES) throw new Error("PAYLOAD_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("INVALID_JSON");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_MESSAGE_BYTES) throw new Error("PAYLOAD_TOO_LARGE");
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("INVALID_JSON");
    return body;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw new Error(error.message === "PAYLOAD_TOO_LARGE" ? error.message : "INVALID_JSON");
  } finally {
    reader.releaseLock();
  }
}

function parseCommand(message) {
  const command = JSON.parse(message);
  if (!command || typeof command !== "object" || Array.isArray(command) || typeof command.type !== "string") {
    throw new Error("INVALID_MESSAGE");
  }
  if (command.type === "sync") return command;
  if (
    !Number.isSafeInteger(command.version) ||
    (command.actionId !== undefined && (typeof command.actionId !== "string" || command.actionId.length > 64)) ||
    (command.type === "flip" && !Number.isInteger(command.index)) ||
    (command.type === "ready" && typeof command.ready !== "boolean")
  ) {
    throw new Error("INVALID_MESSAGE");
  }
  return command;
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function isPrivateDevHost(hostname) {
  return (
    /^(localhost|127\.0\.0\.1|::1)$/.test(hostname) ||
    /^10\./.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
  );
}

function originAllowed(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  if (allowedOrigins(env).includes(origin)) return true;
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    return (
      isPrivateDevHost(originUrl.hostname) &&
      isPrivateDevHost(requestUrl.hostname) &&
      (originUrl.port === "5173" || originUrl.port === "")
    );
  } catch (_) {
    return false;
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  return origin && originAllowed(request, env)
    ? {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
        vary: "Origin",
      }
    : { vary: "Origin" };
}

function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders(request, env))) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function roomStub(env, code) {
  return env.ROOMS.getByName(code);
}

async function proxyRoomRequest(env, code, path, init) {
  return roomStub(env, code).fetch(`https://room.internal${path}`, init);
}

export class RoomObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.socketRates = new WeakMap();
    this.initialized = ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get("room")) || null;
      if (!this.room || roomExpired(this.room)) return;
      let changed = false;
      this.room.players.forEach((player, seat) => {
        if (!player) return;
        if (player.connected) {
          const active = ctx.getWebSockets(`seat:${seat}`).some((ws) =>
            ws.readyState === WebSocket.OPEN && this.socketSeat(ws) === seat);
          if (!active) changed = setConnected(this.room, seat, false) || changed;
        } else if (player.disconnectedAt == null) {
          player.disconnectedAt = Date.now();
          changed = true;
        }
      });
      for (const ws of ctx.getWebSockets()) {
        if (this.socketSeat(ws) < 0) ws.close(1012, "Reconnect to refresh your seat");
      }
      if (changed) {
        await this.persist();
        await this.scheduleAlarm();
      }
    });
  }

  async persist() {
    if (this.room) await this.ctx.storage.put("room", this.room);
  }

  async scheduleAlarm() {
    if (!this.room) return;
    const next = nextRoomAlarmAt(this.room);
    if (next != null) await this.ctx.storage.setAlarm(next);
  }

  send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (_) {
      // The close/error callback performs the durable connection cleanup.
    }
  }

  socketSeat(ws) {
    const { seat, token } = ws.deserializeAttachment() || {};
    return Number.isInteger(seat) && token && this.room?.players?.[seat]?.token === token ? seat : -1;
  }

  closeReleasedSeat(seat) {
    for (const ws of this.ctx.getWebSockets(`seat:${seat}`)) {
      if (this.socketSeat(ws) < 0 && ws.readyState === WebSocket.OPEN) ws.close(4002, "Seat released");
    }
  }

  broadcast() {
    if (!this.room) return;
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.socketSeat(ws);
      if (seat >= 0) this.send(ws, { type: "state", room: publicRoomState(this.room, seat) });
    }
  }

  async fetch(request) {
    await this.initialized;
    const url = new URL(request.url);

    if (url.pathname === "/create" && request.method === "POST") {
      const body = await readJson(request);
      if (this.room && !roomExpired(this.room)) return json({ error: "ROOM_EXISTS" }, 409);
      try {
        this.room = createRoomState({
          roomCode: body.roomCode,
          hostName: body.playerName,
          hostToken: body.token,
          config: body.config,
          deck: body.deck,
        });
      } catch (error) {
        return json({ error: error.message || "INVALID_ROOM" }, 400);
      }
      await this.persist();
      await this.scheduleAlarm();
      return json({
        token: body.token,
        seat: 0,
        room: publicRoomState(this.room, 0),
      }, 201);
    }

    if (!this.room || roomExpired(this.room)) return json({ error: "ROOM_NOT_FOUND" }, 404);

    if (url.pathname === "/join" && request.method === "POST") {
      const body = await readJson(request);
      const result = joinRoom(this.room, {
        name: body.playerName,
        token: body.token,
      });
      if (!result.ok) return json({ error: result.error }, result.error === "ROOM_FULL" ? 409 : 400);
      await this.persist();
      await this.scheduleAlarm();
      this.broadcast();
      return json({
        token: body.token,
        seat: result.seat,
        room: publicRoomState(this.room, result.seat),
      });
    }

    if (url.pathname === "/leave" && request.method === "POST") {
      const body = await readJson(request);
      const seat = seatForToken(this.room, body.token);
      if (seat < 0) return json({ error: "INVALID_SESSION" }, 401);
      const result = leaveRoom(this.room, seat);
      if (!result.ok) return json({ error: result.error }, 400);
      this.closeReleasedSeat(seat);
      await this.persist();
      await this.scheduleAlarm();
      this.broadcast();
      return json({ ok: true, room: publicRoomState(this.room, seat) });
    }

    if (url.pathname === "/ws" && request.headers.get("upgrade") === "websocket") {
      const token = request.headers.get("authorization")?.slice("Bearer ".length) || "";
      const seat = seatForToken(this.room, token);
      if (seat < 0) return json({ error: "INVALID_SESSION" }, 401);
      const disconnectedAt = this.room.players[seat].disconnectedAt;
      if (disconnectedAt != null && Date.now() - disconnectedAt >= RECONNECT_GRACE_MS) {
        return json({ error: "INVALID_SESSION" }, 401);
      }

      for (const previous of this.ctx.getWebSockets(`seat:${seat}`)) {
        try {
          previous.close(4001, "Reconnected from another tab");
        } catch (_) {}
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [`seat:${seat}`]);
      server.serializeAttachment({ seat, token });
      setConnected(this.room, seat, true);
      await this.persist();
      await this.scheduleAlarm();
      this.broadcast();
      const headers = request.headers.get("sec-websocket-protocol")
        ? { "sec-websocket-protocol": SOCKET_PROTOCOL }
        : undefined;
      return new Response(null, { status: 101, webSocket: client, headers });
    }

    return json({ error: "NOT_FOUND" }, 404);
  }

  async webSocketMessage(ws, message) {
    await this.initialized;
    if (!this.room || roomExpired(this.room) || ws.readyState !== WebSocket.OPEN) return;
    const seat = this.socketSeat(ws);
    if (seat < 0) return;

    const now = Date.now();
    const rate = this.socketRates.get(ws);
    if (!rate || now - rate.startedAt >= 10_000) {
      this.socketRates.set(ws, { startedAt: now, count: 1 });
    } else if (++rate.count > 45) {
      ws.close(1008, "Too many messages");
      return;
    }

    let command;
    try {
      if (typeof message !== "string" || message.length > MAX_MESSAGE_BYTES ||
          new TextEncoder().encode(message).byteLength > MAX_MESSAGE_BYTES) {
        throw new Error("INVALID_MESSAGE");
      }
      command = parseCommand(message);
    } catch (_) {
      this.send(ws, { type: "error", code: "INVALID_MESSAGE" });
      return;
    }

    if (this.room.pending?.dueAt <= now) {
      const settled = resolvePending(this.room, now);
      if (settled.ok) {
        await this.persist();
        await this.scheduleAlarm();
        this.broadcast();
      }
    }

    if (ws.readyState !== WebSocket.OPEN || this.socketSeat(ws) !== seat) return;
    const player = this.room.players[seat];

    if (command.type === "sync") {
      this.send(ws, { type: "state", room: publicRoomState(this.room, seat) });
      return;
    }

    if (command.actionId && player.lastActionId === command.actionId) {
      this.send(ws, { type: "state", room: publicRoomState(this.room, seat) });
      return;
    }
    if (command.version !== this.room.version) {
      this.send(ws, {
        type: "error",
        code: "STALE_STATE",
        room: publicRoomState(this.room, seat),
      });
      return;
    }

    let result = { ok: false, error: "UNKNOWN_COMMAND" };
    if (command.type === "ready") {
      result = setReady(this.room, seat, command.ready);
    } else if (command.type === "configure") {
      result = configureNextRound(this.room, seat, command.config, command.deck);
    } else if (command.type === "flip") {
      result = applyFlip(this.room, seat, command.index);
    } else if (command.type === "leave") {
      result = leaveRoom(this.room, seat);
    }

    if (!result.ok) {
      this.send(ws, {
        type: "error",
        code: result.error,
        room: publicRoomState(this.room, seat),
      });
      return;
    }
    player.lastActionId = command.actionId || player.lastActionId || "";
    if (command.type === "leave") this.closeReleasedSeat(seat);
    await this.persist();
    await this.scheduleAlarm();
    this.broadcast();
  }

  async markDisconnected(ws) {
    await this.initialized;
    if (!this.room) return;
    const seat = this.socketSeat(ws);
    if (seat < 0) return;
    const anotherOpenSocket = this.ctx
      .getWebSockets(`seat:${seat}`)
      .some((candidate) => candidate !== ws && candidate.readyState === WebSocket.OPEN && this.socketSeat(candidate) === seat);
    if (!anotherOpenSocket && setConnected(this.room, seat, false)) {
      await this.persist();
      await this.scheduleAlarm();
      this.broadcast();
    }
  }

  async webSocketClose(ws) {
    await this.markDisconnected(ws);
  }

  async webSocketError(ws) {
    await this.markDisconnected(ws);
  }

  async alarm() {
    await this.initialized;
    if (!this.room) return;
    const now = Date.now();
    if (roomExpired(this.room, now)) {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(4000, "Room expired");
        } catch (_) {}
      }
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    let changed = false;
    if (this.room.pending?.dueAt <= now) {
      changed = resolvePending(this.room, now).ok || changed;
    }
    const expired = releaseExpiredDisconnectedPlayers(this.room, now);
    for (const seat of expired.releasedSeats) this.closeReleasedSeat(seat);
    if (expired.releasedSeats.length) changed = true;
    if (changed) {
      await this.persist();
      this.broadcast();
    }
    await this.scheduleAlarm();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return originAllowed(request, env)
        ? new Response(null, { status: 204, headers: cors })
        : json({ error: "ORIGIN_NOT_ALLOWED" }, 403, cors);
    }
    if (!originAllowed(request, env)) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403, cors);

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "jp-match-online" }, 200, cors);
    }

    const isCreate = url.pathname === "/rooms" && request.method === "POST";
    const joinMatch = request.method === "POST" && url.pathname.match(/^\/rooms\/([A-Z2-9]{6})\/join$/i);
    const leaveMatch = request.method === "POST" && url.pathname.match(/^\/rooms\/([A-Z2-9]{6})\/leave$/i);
    const wsMatch = request.headers.get("upgrade") === "websocket" && url.pathname.match(/^\/rooms\/([A-Z2-9]{6})\/ws$/i);
    if (isCreate || joinMatch || leaveMatch || wsMatch) {
      const route = isCreate ? "create" : joinMatch ? "join" : leaveMatch ? "leave" : "connect";
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.ROOM_RATE_LIMIT.limit({ key: `${route}:${ip}` });
      if (!success) return json({ error: "RATE_LIMITED" }, 429, { ...cors, "retry-after": "60" });
    }

    if (isCreate) {
      let body;
      try {
        body = await readJson(request);
      } catch (error) {
        return json({ error: error.message || "INVALID_JSON" }, 400, cors);
      }
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const roomCode = randomString(ROOM_CODE_LENGTH);
        const token = createToken();
        const response = await proxyRoomRequest(env, roomCode, "/create", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ playerName: body.playerName, config: body.config, deck: body.deck, roomCode, token }),
        });
        if (response.status !== 409) return withCors(response, request, env);
      }
      return json({ error: "ROOM_CODE_UNAVAILABLE" }, 503, cors);
    }

    if (joinMatch) {
      const roomCode = sanitizeRoomCode(joinMatch[1]);
      let body;
      try {
        body = await readJson(request);
      } catch (error) {
        return json({ error: error.message || "INVALID_JSON" }, 400, cors);
      }
      const response = await proxyRoomRequest(env, roomCode, "/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerName: body.playerName, token: createToken() }),
      });
      return withCors(response, request, env);
    }

    if (leaveMatch) {
      const roomCode = sanitizeRoomCode(leaveMatch[1]);
      let body;
      try {
        body = await readJson(request);
      } catch (error) {
        return json({ error: error.message || "INVALID_JSON" }, 400, cors);
      }
      const response = await proxyRoomRequest(env, roomCode, "/leave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: body.token }),
      });
      return withCors(response, request, env);
    }

    if (wsMatch) {
      const roomCode = sanitizeRoomCode(wsMatch[1]);
      const protocols = (request.headers.get("sec-websocket-protocol") || "").split(",").map((value) => value.trim());
      const modern = protocols.includes(SOCKET_PROTOCOL);
      // Older pages can reconnect during the transition to the new handshake.
      const token = modern
        ? protocols.find((value) => value.startsWith("session."))?.slice("session.".length)
        : url.searchParams.get("token");
      if (!/^[a-zA-Z0-9_-]{32}$/.test(token || "")) return json({ error: "INVALID_SESSION" }, 401, cors);
      const headers = { upgrade: "websocket", authorization: `Bearer ${token}` };
      if (modern) headers["sec-websocket-protocol"] = SOCKET_PROTOCOL;
      return proxyRoomRequest(env, roomCode, "/ws", {
        headers,
      });
    }

    return json({ error: "NOT_FOUND" }, 404, cors);
  },
};
