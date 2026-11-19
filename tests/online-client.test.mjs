import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../js/online.js", import.meta.url), "utf8");

function harness(locationHref = "https://example.test/?room=AB2C3D") {
  const sockets = [];
  const timers = new Map();
  let timerId = 0;

  class FakeWebSocket {
    static OPEN = 1;

    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 0;
      this.listeners = new Map();
      this.sent = [];
      sockets.push(this);
    }

    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) || [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    emit(type, event = {}) {
      if (type === "open") this.readyState = FakeWebSocket.OPEN;
      for (const listener of this.listeners.get(type) || []) listener(event);
    }

    send(payload) {
      this.sent.push(JSON.parse(payload));
    }

    close() {
      this.readyState = 3;
    }
  }

  const localStorage = new Map([
    ["jp-match-online-session:AB2C3D", JSON.stringify({ roomCode: "AB2C3D", token: "host-token", playerName: "Host" })],
  ]);
  const location = new URL(locationHref);
  const window = {
    location,
    history: {
      replaceState(_state, _title, url) {
        location.href = String(url);
      },
    },
    localStorage: {
      getItem: (key) => localStorage.get(key) || null,
      setItem: (key, value) => localStorage.set(key, value),
      removeItem: (key) => localStorage.delete(key),
    },
    setTimeout(callback, delay) {
      timerId += 1;
      timers.set(timerId, { callback, delay });
      return timerId;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  const context = vm.createContext({
    URL,
    WebSocket: FakeWebSocket,
    document: { querySelector: () => ({ content: "https://api.example.test" }) },
    fetch: async () => { throw new Error("not used"); },
    navigator: { clipboard: { writeText: async () => {} } },
    window,
  });
  vm.runInContext(source, context);

  return {
    online: window.JPMatchOnline,
    sockets,
    localStorage,
    location,
    runTimer(delay) {
      const match = [...timers.entries()].find(([, timer]) => timer.delay === delay);
      assert.ok(match, `missing ${delay}ms timer`);
      timers.delete(match[0]);
      match[1].callback();
    },
    hasTimer(delay) {
      return [...timers.values()].some((timer) => timer.delay === delay);
    },
  };
}

test("a stale socket close cannot discard the current connection", () => {
  const { online, sockets } = harness();
  online.resume("AB2C3D");
  online.resume("AB2C3D");
  assert.equal(sockets.length, 2);

  sockets[0].emit("close", { code: 4001, reason: "superseded" });
  sockets[1].emit("open");
  sockets[1].emit("message", {
    data: JSON.stringify({
      type: "state",
      room: { roomCode: "AB2C3D", version: 2, players: [{ connected: true }, null] },
    }),
  });

  assert.equal(online.ready(true), true);
  assert.equal(online.configure({ pairCount: 6 }, [{ pairKey: "a", side: "hira" }]), true);
  assert.deepEqual(sockets[1].sent.map((message) => message.type), ["sync", "ready", "configure"]);
});

test("the handshake keeps the seat credential out of the URL", () => {
  const { online, sockets } = harness();
  online.resume("AB2C3D");
  assert.equal(new URL(sockets[0].url).search, "");
  assert.equal(sockets[0].protocols.join(","), "jp-match,session.host-token");
});

test("a released seat clears its saved credential", () => {
  const { online, sockets, localStorage, location } = harness();
  online.resume("AB2C3D");
  sockets[0].emit("close", { code: 4002, reason: "Seat released" });
  assert.equal(localStorage.size, 0);
  assert.equal(location.search, "");
});

test("a websocket error without close schedules a replacement connection", () => {
  const { online, sockets, runTimer } = harness();
  online.resume("AB2C3D");
  sockets[0].emit("error");
  runTimer(250);
  runTimer(500);
  assert.equal(sockets.length, 2);
});

test("only one flip is sent until an authoritative state advances", () => {
  const { online, sockets } = harness();
  online.resume("AB2C3D");
  sockets[0].emit("open");
  sockets[0].emit("message", {
    data: JSON.stringify({
      type: "state",
      room: { roomCode: "AB2C3D", version: 7, players: [{ connected: true }, { connected: true }] },
    }),
  });
  assert.equal(online.flip(0), true);
  assert.equal(online.flip(1), false);
  assert.deepEqual(sockets[0].sent.map((message) => message.type), ["sync", "flip"]);
  assert.equal(sockets[0].sent[1].version, 7);

  sockets[0].emit("message", {
    data: JSON.stringify({
      type: "state",
      room: { roomCode: "AB2C3D", version: 8, players: [{ connected: true }, { connected: true }] },
    }),
  });
  assert.equal(online.flip(1), true);
  assert.equal(sockets[0].sent.at(-1).version, 8);
});

test("a missing flip acknowledgement resyncs and releases the transport lock", () => {
  const { online, sockets, runTimer } = harness();
  const errors = [];
  online.init({ onError: (error) => errors.push(error) });
  online.resume("AB2C3D");
  sockets[0].emit("open");
  sockets[0].emit("message", {
    data: JSON.stringify({
      type: "state",
      room: { roomCode: "AB2C3D", version: 7, players: [{ connected: true }, { connected: true }] },
    }),
  });

  assert.equal(online.flip(0), true);
  runTimer(4000);

  assert.deepEqual(sockets[0].sent.map((message) => message.type), ["sync", "flip", "sync"]);
  assert.equal(errors.at(-1)?.code, "FLIP_TIMEOUT");
  assert.equal(online.flip(1), true);
});

test("connection loss cancels the flip acknowledgement watchdog", () => {
  for (const event of ["error", "close"]) {
    const { online, sockets, hasTimer } = harness();
    const errors = [];
    online.init({ onError: (error) => errors.push(error) });
    online.resume("AB2C3D");
    sockets[0].emit("open");
    sockets[0].emit("message", {
      data: JSON.stringify({
        type: "state",
        room: { roomCode: "AB2C3D", version: 7, players: [{ connected: true }, { connected: true }] },
      }),
    });
    assert.equal(online.flip(0), true);
    assert.equal(hasTimer(4000), true);
    sockets[0].emit(event, event === "close" ? { code: 1006, reason: "network lost" } : {});
    assert.equal(hasTimer(4000), false);
    assert.equal(errors.some((error) => error.code === "FLIP_TIMEOUT"), false);
  }
});

test("LAN preview uses the same host for the local room worker", () => {
  const { online, sockets } = harness("http://192.168.1.20:5173/?room=AB2C3D");
  assert.equal(online.apiBase, "http://192.168.1.20:8787");
  online.resume("AB2C3D");
  assert.match(sockets[0].url, /^ws:\/\/192\.168\.1\.20:8787\//);
});

test("an expired room (4000) forgets the stale credential and the room link", () => {
  const { online, sockets, localStorage, location } = harness();
  online.resume("AB2C3D");
  sockets[0].emit("close", { code: 4000, reason: "Room expired" });
  assert.equal(localStorage.has("jp-match-online-session:AB2C3D"), false);
  assert.equal(location.searchParams.get("room"), null);
});

test("another tab taking over (4001) keeps the credential and stops reconnecting", () => {
  const { online, sockets, localStorage, hasTimer } = harness();
  const errors = [];
  online.init({ onError: (error) => errors.push(error) });
  online.resume("AB2C3D");
  sockets[0].emit("close", { code: 4001, reason: "Reconnected from another tab" });
  assert.equal(localStorage.has("jp-match-online-session:AB2C3D"), true);
  assert.equal(hasTimer(500), false);
  assert.equal(errors.at(-1)?.code, "SESSION_TAKEN_OVER");
});

test("a credential that never connects is dropped after reconnect attempts run out", () => {
  const { online, sockets, localStorage, location, runTimer } = harness();
  online.resume("AB2C3D");
  const delays = [500, 1000, 2000, 4000, 8000, 8000, 8000, 8000];
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    sockets.at(-1).emit("close", { code: 1006, reason: "" });
    runTimer(delays[attempt]);
  }
  assert.equal(sockets.length, 9);
  sockets.at(-1).emit("close", { code: 1006, reason: "" });
  assert.equal(localStorage.has("jp-match-online-session:AB2C3D"), false);
  assert.equal(location.searchParams.get("room"), null);
});

test("a credential that already connected survives a long network outage", () => {
  const { online, sockets, localStorage, runTimer } = harness();
  online.resume("AB2C3D");
  sockets[0].emit("open");
  const delays = [500, 1000, 2000, 4000, 8000, 8000, 8000, 8000];
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    sockets.at(-1).emit("close", { code: 1006, reason: "" });
    runTimer(delays[attempt]);
  }
  sockets.at(-1).emit("close", { code: 1006, reason: "" });
  assert.equal(localStorage.has("jp-match-online-session:AB2C3D"), true);
});
