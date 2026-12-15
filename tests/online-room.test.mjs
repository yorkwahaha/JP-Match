import test from "node:test";
import assert from "node:assert/strict";
import {
  MATCH_HOLD_MS,
  MISMATCH_HOLD_MS,
  RECONNECT_GRACE_MS,
  applyFlip,
  configureNextRound,
  createRoomState,
  joinRoom,
  leaveRoom,
  nextRoomAlarmAt,
  publicRoomState,
  prepareDeck,
  releaseExpiredDisconnectedPlayers,
  resolvePending,
  sanitizeConfig,
  seatForToken,
  setConnected,
  setReady,
} from "../worker/src/room-core.mjs";

test("anime room configuration and voice-pack metadata survive sanitization", () => {
  assert.deepEqual(
    sanitizeConfig({
      kind: "anime",
      pairMode: "pic-hira",
      animeSeries: "jjk",
      animeSeriesLabel: "咒術迴戰",
      pairCount: 6,
    }),
    {
      kind: "anime",
      pairMode: "pic-hira",
      pairModeLabel: "",
      gridId: "",
      gridLabel: "",
      rowFrom: "",
      rowTo: "",
      rangeLabel: "",
      wordCategory: "",
      wordCategoryLabel: "",
      animeSeries: "jjk",
      animeSeriesLabel: "咒術迴戰",
      pairCount: 6,
    },
  );

  const animeDeck = Array.from({ length: 6 }, (_, index) => [
    {
      pairKey: `anime-${index}`,
      side: "pic",
      text: `assets/icons/anime/jjk/${index}.webp`,
      display: "img",
      voicePack: "anime",
      label: `角色${index}`,
    },
    {
      pairKey: `anime-${index}`,
      side: "hira",
      text: `かな${index}`,
      voicePack: "anime",
      matchLabel: `かな${index}`,
    },
  ]).flat();
  const preparedAnimeDeck = prepareDeck(animeDeck, () => 0.999);
  assert.ok(preparedAnimeDeck.every((card) => card.voicePack === "anime"));
  assert.equal(
    preparedAnimeDeck.find((card) => card.side === "hira").matchLabel,
    "かな0",
  );
});

test("online decks reject traversal paths and unknown voice packs", () => {
  const invalidAssetDeck = deck();
  invalidAssetDeck[0] = {
    ...invalidAssetDeck[0],
    display: "img",
    text: "assets/../../secret.png",
  };
  assert.throws(() => prepareDeck(invalidAssetDeck), /INVALID_CARD_ASSET/);

  const invalidVoiceDeck = deck();
  invalidVoiceDeck[0] = { ...invalidVoiceDeck[0], voicePack: "remote" };
  assert.throws(() => prepareDeck(invalidVoiceDeck), /INVALID_CARD_VOICE_PACK/);

  const invalidVoiceKeyDeck = deck();
  invalidVoiceKeyDeck[0] = { ...invalidVoiceKeyDeck[0], voiceKey: "../../secret" };
  assert.throws(() => prepareDeck(invalidVoiceKeyDeck), /INVALID_CARD_AUDIO_KEY/);

  const invalidAudioKeyDeck = deck();
  invalidAudioKeyDeck[0] = { ...invalidAudioKeyDeck[0], audioKey: "..\\\\secret" };
  assert.throws(() => prepareDeck(invalidAudioKeyDeck), /INVALID_CARD_AUDIO_KEY/);

  const missingImageLabelDeck = deck();
  missingImageLabelDeck[0] = {
    ...missingImageLabelDeck[0],
    side: "pic",
    display: "img",
    text: "assets/icons/home/denki.png",
  };
  assert.throws(() => prepareDeck(missingImageLabelDeck), /INVALID_CARD_LABEL/);

  const mismatchedAudioDeck = deck();
  mismatchedAudioDeck[1] = { ...mismatchedAudioDeck[1], audioKey: "i" };
  assert.throws(() => prepareDeck(mismatchedAudioDeck), /INVALID_PAIR_VOICE/);

  const mismatchedVoiceDeck = deck();
  mismatchedVoiceDeck[0] = { ...mismatchedVoiceDeck[0], voiceKey: "a", voicePack: "words" };
  mismatchedVoiceDeck[1] = { ...mismatchedVoiceDeck[1], voiceKey: "i", voicePack: "words" };
  assert.throws(() => prepareDeck(mismatchedVoiceDeck), /INVALID_PAIR_VOICE/);

  const mismatchedPackDeck = deck();
  mismatchedPackDeck[0] = { ...mismatchedPackDeck[0], voicePack: "anime" };
  assert.throws(() => prepareDeck(mismatchedPackDeck), /INVALID_PAIR_VOICE/);
});

function deck() {
  return [
    { pairKey: "a", side: "romaji", text: "a", kindLabel: "羅馬拼音", audioKey: "a" },
    { pairKey: "a", side: "hira", text: "あ", kindLabel: "平假名", audioKey: "a" },
    { pairKey: "i", side: "romaji", text: "i", kindLabel: "羅馬拼音", audioKey: "i" },
    { pairKey: "i", side: "hira", text: "い", kindLabel: "平假名", audioKey: "i" },
    { pairKey: "u", side: "romaji", text: "u", kindLabel: "羅馬拼音", audioKey: "u" },
    { pairKey: "u", side: "hira", text: "う", kindLabel: "平假名", audioKey: "u" },
    { pairKey: "e", side: "romaji", text: "e", kindLabel: "羅馬拼音", audioKey: "e" },
    { pairKey: "e", side: "hira", text: "え", kindLabel: "平假名", audioKey: "e" },
    { pairKey: "o", side: "romaji", text: "o", kindLabel: "羅馬拼音", audioKey: "o" },
    { pairKey: "o", side: "hira", text: "お", kindLabel: "平假名", audioKey: "o" },
    { pairKey: "ka", side: "romaji", text: "ka", kindLabel: "羅馬拼音", audioKey: "ka" },
    { pairKey: "ka", side: "hira", text: "か", kindLabel: "平假名", audioKey: "ka" },
  ];
}

function room() {
  return createRoomState({
    roomCode: "AB2C3D",
    hostName: "小春",
    hostToken: "host-token",
    config: { kind: "kana", pairMode: "romaji-hira", pairCount: 6, gridId: "4x3" },
    deck: deck(),
    now: 1000,
    random: () => 0.999,
  });
}

test("anonymous seats can join, reconnect, and start only when both are connected and ready", () => {
  const state = room();
  assert.equal(seatForToken(state, "host-token"), 0);
  assert.deepEqual(joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 }), {
    ok: true,
    seat: 1,
    reconnected: false,
  });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  assert.equal(setReady(state, 0, true, 1300).started, false);
  assert.equal(setReady(state, 1, true, 1400, () => 0.999).started, true);
  assert.equal(state.phase, "playing");
});

test("a disconnected seat is retained only until reconnect grace expires", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);

  const disconnectedAt = 1500;
  setConnected(state, 1, false, disconnectedAt);
  assert.equal(nextRoomAlarmAt(state), disconnectedAt + RECONNECT_GRACE_MS);
  assert.deepEqual(
    releaseExpiredDisconnectedPlayers(state, disconnectedAt + RECONNECT_GRACE_MS - 1).releasedSeats,
    [],
  );
  assert.ok(state.players[1]);
  assert.equal(state.phase, "playing");

  const released = releaseExpiredDisconnectedPlayers(
    state,
    disconnectedAt + RECONNECT_GRACE_MS,
  );
  assert.deepEqual(released.releasedSeats, [1]);
  assert.equal(state.players[1], null);
  assert.equal(state.hostSeat, 0);
  assert.equal(state.phase, "lobby");
});

test("a reserved seat has a deadline before its first connection", () => {
  const state = room();
  assert.equal(nextRoomAlarmAt(state), 1000 + RECONNECT_GRACE_MS);
  setConnected(state, 0, true, 1010);
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  assert.equal(nextRoomAlarmAt(state), 1100 + RECONNECT_GRACE_MS);
  assert.deepEqual(releaseExpiredDisconnectedPlayers(state, 1100 + RECONNECT_GRACE_MS).releasedSeats, [1]);
  assert.equal(state.players[1], null);
});

test("an expired disconnected host is released and the remaining player becomes host", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);

  const disconnectedAt = 1500;
  setConnected(state, 0, false, disconnectedAt);
  const released = releaseExpiredDisconnectedPlayers(
    state,
    disconnectedAt + RECONNECT_GRACE_MS,
  );
  assert.deepEqual(released.releasedSeats, [0]);
  assert.equal(state.players[0], null);
  assert.equal(state.hostSeat, 1);
  assert.equal(state.phase, "lobby");
});

test("hidden cards stay secret until an authoritative reveal", () => {
  const state = room();
  const before = publicRoomState(state, 0, 1000);
  assert.ok(before.deck.every((slot) => slot.card === null));
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  applyFlip(state, 0, 0, 1500);
  const after = publicRoomState(state, 0, 1500);
  assert.equal(after.deck[0].card.text, "a");
  assert.equal(after.deck[1].card, null);
});

test("pending snapshots expose server-relative remaining time", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  applyFlip(state, 0, 0, 1500);
  applyFlip(state, 0, 1, 1510);

  const snapshot = publicRoomState(state, 0, 1600);
  assert.equal(snapshot.pending.type, "match");
  assert.equal(snapshot.pending.dueAt, 1510 + MATCH_HOLD_MS);
  assert.equal(snapshot.pending.remainingMs, 1510 + MATCH_HOLD_MS - 1600);
});

test("a match scores for the active player and preserves the turn", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  assert.equal(state.deck[0].pairKey, state.deck[1].pairKey);
  applyFlip(state, 0, 0, 1500);
  const second = applyFlip(state, 0, 1, 1510);
  assert.equal(second.resolution, "match");
  assert.equal(resolvePending(state, 1510 + MATCH_HOLD_MS).resolution, "match");
  assert.deepEqual(state.scores, [1, 0]);
  assert.equal(state.currentPlayer, 0);
  assert.equal(state.slots[0].owner, 0);
});

test("a mismatch remains visible, then closes and switches the turn", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  applyFlip(state, 0, 0, 1500);
  const second = applyFlip(state, 0, 2, 1510);
  assert.equal(second.resolution, "mismatch");
  assert.equal(state.currentPlayer, 0);
  assert.equal(state.slots[0].state, "up");
  assert.equal(resolvePending(state, 1510 + MISMATCH_HOLD_MS).resolution, "mismatch");
  assert.equal(state.currentPlayer, 1);
  assert.equal(state.slots[0].state, "down");
});

test("stale, duplicate, and out-of-turn flips are rejected", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  assert.equal(applyFlip(state, 1, 0, 1500).error, "NOT_YOUR_TURN");
  assert.equal(applyFlip(state, 0, 0, 1510).ok, true);
  assert.equal(applyFlip(state, 0, 0, 1520).error, "CARD_UNAVAILABLE");
});

test("an intentional guest departure frees the seat for the same nickname", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);

  assert.equal(leaveRoom(state, 1, 1500).ok, true);
  assert.equal(state.phase, "lobby");
  assert.equal(state.players[1], null);
  assert.equal(state.hostSeat, 0);
  assert.deepEqual(joinRoom(state, { name: "太郎", token: "new-guest-token", now: 1600 }), {
    ok: true,
    seat: 1,
    reconnected: false,
  });
  assert.equal(state.players[1].name, "太郎");
});

test("an intentional host departure promotes the remaining player", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);

  assert.equal(leaveRoom(state, 0, 1500).hostSeat, 1);
  assert.equal(state.phase, "lobby");
  assert.equal(state.players[0], null);
  assert.equal(publicRoomState(state, 1, 1500).hostSeat, 1);
  assert.equal(configureNextRound(state, 1, state.config, deck(), 1600, () => 0.999).ok, true);
  assert.deepEqual(joinRoom(state, { name: "小春", token: "new-host-token", now: 1700 }), {
    ok: true,
    seat: 0,
    reconnected: false,
  });
  assert.equal(state.hostSeat, 1);
  assert.equal(configureNextRound(state, 0, state.config, deck(), 1800).error, "ONLY_HOST_CAN_CONFIGURE");
});

test("the host can configure a different rematch before both seats ready", () => {
  const state = room();
  joinRoom(state, { name: "太郎", token: "guest-token", now: 1100 });
  setConnected(state, 0, true, 1200);
  setConnected(state, 1, true, 1200);
  setReady(state, 0, true, 1300);
  setReady(state, 1, true, 1400, () => 0.999);
  let now = 1500;
  for (let index = 0; index < state.deck.length; index += 2) {
    applyFlip(state, 0, index, now);
    applyFlip(state, 0, index + 1, now + 1);
    resolvePending(state, now + MATCH_HOLD_MS + 1);
    now += 400;
  }
  assert.equal(state.phase, "complete");
  assert.equal(publicRoomState(state, 0, now).winner, 0);
  assert.equal(setReady(state, 0, true, now + 1).error, "NOT_IN_READY_PHASE");
  assert.equal(configureNextRound(state, 1, { pairCount: 6 }, deck(), now + 1).error, "ONLY_HOST_CAN_CONFIGURE");
  const configured = configureNextRound(
    state,
    0,
    { kind: "kana", pairMode: "hira-kata", pairCount: 6, gridId: "4x3", gridLabel: "4×3" },
    deck(),
    now + 2,
    () => 0.999,
  );
  assert.equal(configured.ok, true);
  assert.equal(state.phase, "lobby");
  assert.equal(state.config.pairMode, "hira-kata");
  assert.deepEqual(state.scores, [0, 0]);
  assert.ok(publicRoomState(state, 1, now + 2).deck.every((slot) => slot.card === null));
  assert.equal(setReady(state, 0, true, now + 3).started, false);
  assert.equal(setReady(state, 1, true, now + 4, () => 0.999).started, true);
  assert.equal(state.phase, "playing");
  assert.equal(state.currentPlayer, 1);
  assert.deepEqual(state.scores, [0, 0]);
  assert.ok(state.slots.every((slot) => slot.state === "down"));
});
