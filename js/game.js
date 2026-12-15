(() => {
  const {
    PAIR_MODES: KANA_PAIR_MODES,
    GRID_PRESETS,
    DEFAULT_GRID_ID,
    ROWS,
    DEFAULT_ROW_FROM,
    DEFAULT_ROW_TO,
    RANGE_PRESETS,
    DEFAULT_RANGE_PRESET,
    getKanaPool,
    normalizeRowRange,
    buildDeck: buildKanaDeck,
  } = window.JPMatchData;
  const {
    CATEGORIES: WORD_CATEGORIES,
    DEFAULT_CATEGORY: DEFAULT_WORD_CATEGORY,
    PAIR_MODES: WORD_PAIR_MODES,
    getWordsInCategory,
    buildDeck: buildWordDeck,
  } = window.JPMatchWords;
  const {
    SERIES: ANIME_SERIES,
    DEFAULT_SERIES: DEFAULT_ANIME_SERIES,
    PAIR_MODES: ANIME_PAIR_MODES,
    getEntriesInSeries,
    buildDeck: buildAnimeDeck,
  } = window.JPMatchAnime;
  const Sound = window.JPMatchAudio;
  const Online = window.JPMatchOnline;

  const MISMATCH_HOLD_MS = 900;
  const MATCH_HOLD_MS = 280;
  const PLAYER_NAMES = ["玩家 1", "玩家 2"];
  const THEME_STORAGE_KEY = "jp-match-theme";
  const WORD_VOICE_STORAGE_KEY = "jp-match-word-voice";
  const ONLINE_NAME_STORAGE_KEY = "jp-match-online-name";
  const AUDIO_STORAGE_KEY = "jp-match-audio";
  const THEMES = {
    night: { id: "night", label: "夜紺", meta: "#142033" },
    mist: { id: "mist", label: "水霧", meta: "#8fb4c8" },
    yuzu: { id: "yuzu", label: "柚香", meta: "#cbb887" },
  };
  const DEFAULT_THEME = "night";
  const DEFAULT_KIND = "kana";

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeAssetSrc(src) {
    const value = String(src || "");
    if (/^assets\/[a-z0-9_./-]+$/i.test(value) && value.indexOf("..") === -1) {
      return value;
    }
    return "";
  }

  const state = {
    screen: "setup",
    playMode: "local",
    players: 2,
    kind: DEFAULT_KIND,
    pairMode: "romaji-hira",
    gridId: DEFAULT_GRID_ID,
    rowFrom: DEFAULT_ROW_FROM,
    rowTo: DEFAULT_ROW_TO,
    rangePreset: DEFAULT_RANGE_PRESET,
    wordCategory: DEFAULT_WORD_CATEGORY,
    animeSeries: DEFAULT_ANIME_SERIES,
    theme: DEFAULT_THEME,
    deck: [],
    flipped: [],
    pendingClose: [],
    pendingMeta: null,
    mismatchTimer: null,
    roundsStarted: 0,
    matched: new Set(),
    matchTraces: [],
    scores: [0, 0],
    currentPlayer: 0,
    lock: false,
    moves: 0,
    startedAt: null,
    completedAt: null,
    ended: false,
    playerNames: PLAYER_NAMES.slice(),
    onlineSnapshot: null,
    onlineConnection: "idle",
    onlineResultShownForVersion: null,
    onlineRematchSetup: false,
    onlineConfigPending: false,
    onlineReadyAfterConfig: false,
    onlineFlipPending: false,
    onlinePendingSyncTimer: null,
    onlineResultTimer: null,
    // 建立或加入房間的請求尚未回來
    onlineRequestPending: false,
    // 每次開局遞增；async 流程 await 回來須比對，避免舊局殘留的回呼污染新局
    runId: 0,
  };

  const els = {
    setup: document.getElementById("setup-screen"),
    room: document.getElementById("room-screen"),
    game: document.getElementById("game-screen"),
    result: document.getElementById("result-screen"),
    board: document.getElementById("board"),
    turnBanner: document.getElementById("turn-banner"),
    scoreP1: document.getElementById("score-p1"),
    scoreP2: document.getElementById("score-p2"),
    scoreSolo: document.getElementById("score-solo"),
    remaining: document.getElementById("remaining"),
    remainingSolo: document.getElementById("remaining-solo"),
    hudDual: document.getElementById("hud-dual"),
    hudSolo: document.getElementById("hud-solo"),
    modeChip: document.getElementById("mode-chip"),
    btnSettle: document.getElementById("btn-settle"),
    resultTitle: document.getElementById("result-title"),
    resultScoreboard: document.getElementById("result-scoreboard"),
    resultNameP1: document.getElementById("result-name-p1"),
    resultNameP2: document.getElementById("result-name-p2"),
    resultScoreP1: document.getElementById("result-score-p1"),
    resultScoreP2: document.getElementById("result-score-p2"),
    resultMeta: document.getElementById("result-meta"),
    menuOverlay: document.getElementById("menu-overlay"),
    optVoice: document.getElementById("opt-voice"),
    optWordVoice: document.getElementById("opt-word-voice"),
    optSfx: document.getElementById("opt-sfx"),
    optBgm: document.getElementById("opt-bgm"),
    optBgmVolume: document.getElementById("opt-bgm-volume"),
    rowFrom: document.getElementById("row-from"),
    rowTo: document.getElementById("row-to"),
    rangeHint: document.getElementById("range-hint"),
    wordHint: document.getElementById("word-hint"),
    animeHint: document.getElementById("anime-hint"),
    fieldKanaRange: document.getElementById("field-kana-range"),
    fieldWordCategory: document.getElementById("field-word-category"),
    fieldAnimeSeries: document.getElementById("field-anime-series"),
    fieldUiTheme: document.querySelector(".field-ui-theme"),
    fieldWordVoice: document.querySelector(".field-word-voice"),
    selMode: document.getElementById("sel-mode"),
    selGrid: document.getElementById("sel-grid"),
    selRangePreset: document.getElementById("sel-range-preset"),
    selWordCategory: document.getElementById("sel-word-category"),
    selAnimeSeries: document.getElementById("sel-anime-series"),
    selTheme: document.getElementById("sel-theme"),
    selWordVoice: document.getElementById("sel-word-voice"),
    btnStart: document.getElementById("btn-start"),
    fieldOnline: document.getElementById("field-online"),
    onlineName: document.getElementById("online-name"),
    onlineRoomCode: document.getElementById("online-room-code"),
    onlineSetupStatus: document.getElementById("online-setup-status"),
    btnJoinRoom: document.getElementById("btn-join-room"),
    roomStage: document.getElementById("room-stage"),
    roomTitle: document.getElementById("room-title"),
    roomStatus: document.getElementById("room-status"),
    roomLessonSummary: document.getElementById("room-lesson-summary"),
    roomPlayerP1: document.getElementById("room-player-p1"),
    roomPlayerP2: document.getElementById("room-player-p2"),
    btnCopyInvite: document.getElementById("btn-copy-invite"),
    btnRoomReady: document.getElementById("btn-room-ready"),
    btnRoomLeave: document.getElementById("btn-room-leave"),
    onlineConnection: document.getElementById("online-connection"),
  };

  function qs(sel, root) {
    return (root || document).querySelector(sel);
  }

  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function focusWithoutScroll(element) {
    if (!element) return;
    try {
      element.focus({ preventScroll: true });
    } catch (_) {
      element.focus();
    }
  }

  function currentModes() {
    if (state.kind === "words") return WORD_PAIR_MODES;
    if (state.kind === "anime") return ANIME_PAIR_MODES;
    return KANA_PAIR_MODES;
  }

  function currentMode() {
    return currentModes()[state.pairMode];
  }

  function getGrid() {
    return (
      GRID_PRESETS.find((g) => g.id === state.gridId) ||
      GRID_PRESETS.find((g) => g.id === DEFAULT_GRID_ID)
    );
  }

  function pairCount() {
    const g = getGrid();
    return (g.cols * g.rows) / 2;
  }

  function poolSize() {
    if (state.kind === "words") {
      return getWordsInCategory(state.wordCategory).length;
    }
    if (state.kind === "anime") {
      return getEntriesInSeries(state.animeSeries).length;
    }
    return getKanaPool(state.pairMode, state.rowFrom, state.rowTo).length;
  }

  function loadSavedTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved && THEMES[saved]) return saved;
    } catch (err) {
      /* ignore */
    }
    return DEFAULT_THEME;
  }

  function applyTheme(themeId, opts) {
    const theme = THEMES[themeId] || THEMES[DEFAULT_THEME];
    state.theme = theme.id;
    document.documentElement.dataset.theme = theme.id;
    const meta = document.getElementById("meta-theme-color");
    if (meta) meta.setAttribute("content", theme.meta);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch (err) {
      /* ignore */
    }
    if (!(opts && opts.silent)) {
      syncThemeUI();
    }
  }

  function syncThemeUI() {
    qsa('[data-group="theme-menu"] .opt').forEach((btn) => {
      const active = btn.dataset.value === state.theme;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (els.selTheme) els.selTheme.value = state.theme;
  }

  function loadSavedWordVoice() {
    try {
      const saved = window.localStorage.getItem(WORD_VOICE_STORAGE_KEY);
      if (saved && Sound.wordVoices[saved]) return saved;
    } catch (err) {
      /* ignore */
    }
    return Sound.defaultWordVoice;
  }

  function applyWordVoice(voiceId) {
    const id = Sound.wordVoices[voiceId] ? voiceId : Sound.defaultWordVoice;
    Sound.setWordVoice(id);
    try {
      window.localStorage.setItem(WORD_VOICE_STORAGE_KEY, id);
    } catch (err) {
      /* ignore */
    }
    syncWordVoiceUI();
  }

  function syncWordVoiceUI() {
    if (els.selWordVoice) els.selWordVoice.value = Sound.settings.wordVoice;
    if (els.optWordVoice) els.optWordVoice.value = Sound.settings.wordVoice;
  }

  let voicePreference = true;

  function setListeningRound(listening) {
    els.optVoice.disabled = listening;
    els.optVoice.checked = listening || voicePreference;
    Sound.setVoice(els.optVoice.checked);
  }

  function syncAudioSettings() {
    if (!els.optVoice.disabled) voicePreference = els.optVoice.checked;
    Sound.setVoice(els.optVoice.disabled || voicePreference);
    Sound.setSfx(els.optSfx.checked);
    Sound.setBgmVolume(Number(els.optBgmVolume.value) / 100);
    Sound.setBgm(els.optBgm.checked);
    try {
      window.localStorage.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({
          voice: voicePreference,
          sfx: els.optSfx.checked,
          bgm: els.optBgm.checked,
          bgmVolume: Number(els.optBgmVolume.value),
        }),
      );
    } catch (err) {
      /* ignore */
    }
  }

  function restoreAudioSettings() {
    let saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(AUDIO_STORAGE_KEY) || "null");
    } catch (err) {
      saved = null;
    }
    if (!saved || typeof saved !== "object") return;
    if (typeof saved.voice === "boolean") els.optVoice.checked = saved.voice;
    if (typeof saved.sfx === "boolean") els.optSfx.checked = saved.sfx;
    if (typeof saved.bgm === "boolean") els.optBgm.checked = saved.bgm;
    const volume = Number(saved.bgmVolume);
    if (Number.isFinite(volume) && volume >= 0 && volume <= 100) {
      els.optBgmVolume.value = String(Math.round(volume));
    }
  }

  function syncMenuUI() {
    els.optVoice.checked = Sound.settings.voice;
    els.optSfx.checked = Sound.settings.sfx;
    els.optBgm.checked = Sound.settings.bgm;
    els.optBgmVolume.value = String(Math.round(Sound.settings.bgmVolume * 100));
    syncWordVoiceUI();
    syncThemeUI();
  }

  let menuReturnFocus = null;

  function setBackgroundInert(on) {
    [els.setup, els.room, els.game, els.result].forEach((section) => {
      if (section) section.inert = on;
    });
  }

  function openMenu() {
    if (state.screen !== "game" || state.ended) return;
    pausePendingClose();
    syncMenuUI();
    qs("#btn-menu-restart").hidden = state.playMode === "online";
    menuReturnFocus = document.activeElement;
    els.menuOverlay.hidden = false;
    setBackgroundInert(true);
    requestAnimationFrame(() => {
      const closeButton = qs("#btn-menu-close");
      if (closeButton) closeButton.focus();
    });
  }

  function closeMenu() {
    const wasOpen = !els.menuOverlay.hidden;
    els.menuOverlay.hidden = true;
    setBackgroundInert(false);
    if (wasOpen) resumePendingClose();
    if (
      wasOpen &&
      state.screen === "game" &&
      menuReturnFocus &&
      menuReturnFocus.isConnected
    ) {
      menuReturnFocus.focus();
    }
    menuReturnFocus = null;
  }

  function showScreen(name) {
    state.screen = name;
    els.setup.hidden = name !== "setup";
    els.room.hidden = name !== "room";
    els.game.hidden = name !== "game";
    els.result.hidden = name !== "result";
    document.body.dataset.screen = name;
    closeMenu();
    if (name !== "game") {
      setListeningRound(false);
      Sound.cancelWordPreload();
    }

    if (name === "setup") {
      Sound.stopBgm();
      if (Sound.stopReading) Sound.stopReading();
    }
  }

  function syncSetupUI() {
    const configuringRematch = state.onlineRematchSetup && state.playMode === "online";
    qsa('[data-group="play-mode"] .opt').forEach((btn) => {
      const active = btn.dataset.value === state.playMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.disabled = configuringRematch || state.onlineRequestPending;
    });
    qsa('[data-group="kind"] .opt').forEach((btn) => {
      const active = btn.dataset.value === state.kind;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (els.selMode) els.selMode.value = state.pairMode;
    if (els.selGrid) els.selGrid.value = state.gridId;
    if (els.selWordCategory) els.selWordCategory.value = state.wordCategory;
    if (els.selAnimeSeries) els.selAnimeSeries.value = state.animeSeries;
    if (els.selRangePreset) els.selRangePreset.value = state.rangePreset || "";
    if (els.rowFrom) els.rowFrom.value = state.rowFrom;
    if (els.rowTo) els.rowTo.value = state.rowTo;

    const isWords = state.kind === "words";
    const isAnime = state.kind === "anime";
    if (els.fieldKanaRange) els.fieldKanaRange.hidden = isWords || isAnime;
    if (els.fieldWordCategory) els.fieldWordCategory.hidden = !isWords;
    if (els.fieldAnimeSeries) els.fieldAnimeSeries.hidden = !isAnime;
    if (els.fieldOnline) els.fieldOnline.hidden = state.playMode !== "online" || configuringRematch;
    if (els.fieldUiTheme) els.fieldUiTheme.hidden = state.playMode === "online";
    if (els.fieldWordVoice) els.fieldWordVoice.hidden = state.playMode === "online";
    document.body.dataset.playMode = state.playMode;
    els.btnStart.textContent = configuringRematch
      ? "套用設定，返回房間"
      : state.playMode === "online"
        ? "建立線上房間"
        : "開始遊戲";

    syncThemeUI();
    syncWordVoiceUI();
    syncPoolHint();
  }

  function syncPoolHint() {
    const size = poolSize();
    const need = pairCount();
    const ok = size >= need;
    const hintEl =
      state.kind === "words"
        ? els.wordHint
        : state.kind === "anime"
          ? els.animeHint
          : els.rangeHint;
    if (!els.btnStart) return;

    let text = "";
    if (state.kind === "words") {
      if (!ok) {
        text = "目前盤面需 " + need + " 組，請縮小盤面或選擇更多單字";
      }
    } else if (state.kind === "anime") {
      text = "題池 " + size + " 組";
      if (!ok) {
        text += " · 目前盤面需 " + need + " 組，請縮小盤面";
      }
    } else {
      const range = normalizeRowRange(state.rowFrom, state.rowTo);
      const fromLabel = ROWS[range.from].label;
      const toLabel = ROWS[range.to].label;
      const same = range.from === range.to;
      text =
        (same ? fromLabel : fromLabel + "～" + toLabel) +
        " · 題池 " +
        size +
        " 個假名";
      if (!ok) {
        text += " · 目前盤面需 " + need + " 組，請縮小盤面或擴大範圍";
      }
    }
    if (hintEl) {
      hintEl.textContent = text;
      hintEl.hidden =
        (state.kind === "words" || state.kind === "anime") && ok;
      hintEl.classList.toggle("is-warn", !ok);
    }
    if (els.rangeHint && hintEl !== els.rangeHint) {
      els.rangeHint.classList.remove("is-warn");
    }
    if (els.wordHint && hintEl !== els.wordHint) {
      els.wordHint.classList.remove("is-warn");
    }
    if (els.animeHint && hintEl !== els.animeHint) {
      els.animeHint.classList.remove("is-warn");
    }
    const onlineNameOk = state.playMode !== "online" || state.onlineRematchSetup || Boolean(els.onlineName.value.trim());
    els.btnStart.disabled = !ok || !onlineNameOk || state.onlineConfigPending || state.onlineRequestPending;
    if (els.btnJoinRoom) {
      const roomCode = els.onlineRoomCode.value.toUpperCase().replace(/[^A-Z2-9]/g, "");
      els.btnJoinRoom.disabled = !onlineNameOk || roomCode.length !== 6 || state.onlineRequestPending;
    }
  }

  function buildCurrentDeck() {
    if (state.kind === "words") {
      return buildWordDeck(state.pairMode, pairCount(), {
        category: state.wordCategory,
      });
    }
    if (state.kind === "anime") {
      return buildAnimeDeck(state.pairMode, pairCount(), {
        series: state.animeSeries,
      });
    }
    return buildKanaDeck(state.pairMode, pairCount(), {
      fromRow: state.rowFrom,
      toRow: state.rowTo,
    });
  }

  function startGame() {
    if (state.playMode === "online") {
      if (state.onlineRematchSetup) {
        configureOnlineRematch();
        return;
      }
      createOnlineRoom();
      return;
    }
    if (poolSize() < pairCount()) {
      syncPoolHint();
      return;
    }
    syncAudioSettings();
    const mode = currentMode();
    setListeningRound(Boolean(mode?.sides.includes("audio")));
    Sound.unlock();
    Sound.playSfx("start");
    const grid = getGrid();
    state.deck = buildCurrentDeck();
    if (Sound.settings.voice && (state.kind === "words" || state.kind === "anime")) {
      if (Sound.preloadWords) {
        Sound.preloadWords(
          state.deck.map((card) => card.voiceKey).filter(Boolean),
          state.kind === "anime" ? "anime" : "words",
        );
      }
    }
    clearMismatchTimer();
    clearTurnSwitchFeedback();
    state.flipped = [];
    state.pendingClose = [];
    state.pendingMeta = null;
    state.matched = new Set();
    state.matchTraces = [];
    state.scores = [0, 0];
    // 同機雙人每一局換邊先手；單人沒有先後手。
    state.currentPlayer = state.players === 2 ? state.roundsStarted % 2 : 0;
    if (state.players === 2) state.roundsStarted += 1;
    state.lock = false;
    state.moves = 0;
    state.startedAt = Date.now();
    state.completedAt = null;
    state.ended = false;
    state.runId += 1;
    state.onlineFlipPending = false;
    clearOnlinePendingSync();
    renderOnlineConnection();

    els.btnSettle.hidden = true;
    els.modeChip.hidden = false;

    els.board.style.setProperty("--cols", String(grid.cols));
    els.board.style.setProperty("--rows", String(grid.rows));
    document.body.dataset.players = String(state.players);
    document.body.dataset.turn = state.players === 2 ? String(state.currentPlayer) : "";

    els.modeChip.textContent = mode ? mode.label : "";
    renderBoard();
    updateHud();
    showScreen("game");
    scheduleCordRender();
    Sound.startBgm({ nextTrack: true });
  }

  function faceDownLabel(index) {
    return "卡牌 " + (index + 1) + "（未翻開）";
  }

  function wrapReadingLines(text, perLine) {
    const value = String(text || "");
    const size = Math.max(1, perLine || 4);
    if (value.length <= size) return value;
    const lines = [];
    for (let i = 0; i < value.length; i += size) {
      lines.push(value.slice(i, i + size));
    }
    return lines;
  }

  function cardTextClass(text) {
    if (text.length > 6) return " is-long";
    if (text.length > 1) return " is-compact";
    return "";
  }

  function cardContentHtml(card) {
    const isImg = card.display === "img";
    const isPic = card.display === "pic" || (card.side === "pic" && !isImg);
    const isSymbol = card.display === "symbol";
    if (card.side === "audio") {
      return '<span class="card-audio-cue" aria-hidden="true">聽</span>';
    }
    if (isSymbol) {
      const compact = card.text.length > 2 ? " is-compact" : "";
      const stacked = card.picSub ? " is-stacked" : "";
      return (
        '<span class="card-symbol' + compact + stacked + '">' +
        '<span class="card-symbol-main">' + escapeHtml(card.text) + "</span>" +
        (card.picSub
          ? '<span class="card-symbol-sub">' + escapeHtml(card.picSub) + "</span>"
          : "") +
        "</span>"
      );
    }
    if (isImg || isPic) {
      if (isImg) {
        const src = safeAssetSrc(card.text);
        const imageClass = card.voicePack === "anime" ? "card-img card-img-anime" : "card-img";
        return src
          ? '<img class="' + imageClass + '" src="' + escapeHtml(src) + '" alt="" draggable="false" />'
          : '<span class="card-text">?</span>';
      }
      return '<span class="card-emoji" aria-hidden="true">' + escapeHtml(card.text) + "</span>";
    }
    const readingSides = card.side === "hira" || card.side === "kata" || card.side === "kanji";
    const wrapped = readingSides ? wrapReadingLines(card.text, 4) : card.text;
    if (Array.isArray(wrapped)) {
      return (
        '<span class="card-text is-wrapped' + cardTextClass(card.text) + '" lang="ja">' +
        wrapped
          .map(function (line) {
            return '<span class="card-text-line">' + escapeHtml(line) + "</span>";
          })
          .join("") +
        "</span>"
      );
    }
    return (
      '<span class="card-text' + cardTextClass(String(wrapped)) + '"' + (readingSides ? ' lang="ja"' : '') + '>' +
      escapeHtml(wrapped) +
      "</span>"
    );
  }

  function fillCardFront(btn, card) {
    if (!btn || !card) return;
    btn.dataset.side = card.side;
    const front = qs(".card-front", btn);
    if (!front) return;
    front.dataset.side = card.side;
    front.dataset.filled = "1";
    front.innerHTML = '<span class="card-front-frame"></span>' + cardContentHtml(card);
  }

  function clearCardFront(btn) {
    if (!btn) return;
    const front = qs(".card-front", btn);
    if (!front || front.dataset.filled !== "1") return;
    front.innerHTML = '<span class="card-front-frame"></span>';
    delete front.dataset.filled;
    delete front.dataset.side;
    delete btn.dataset.side;
  }

  function renderBoard() {
    els.board.innerHTML = "";
    const cordLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    cordLayer.classList.add("pair-cords");
    cordLayer.setAttribute("aria-hidden", "true");
    cordLayer.setAttribute("preserveAspectRatio", "none");
    els.board.appendChild(cordLayer);
    const frag = document.createDocumentFragment();

    state.deck.forEach((card, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "card";
      btn.dataset.index = String(index);
      btn.setAttribute("aria-label", faceDownLabel(index));
      btn.setAttribute("aria-disabled", "false");

      btn.innerHTML =
        '<span class="card-inner">' +
        '<span class="card-face card-back" aria-hidden="true">' +
        '<span class="card-back-pattern"></span>' +
        '<span class="seal"><span class="seal-ring"></span></span>' +
        "</span>" +
        '<span class="card-face card-front" aria-hidden="true" hidden>' +
        '<span class="card-front-frame"></span>' +
        "</span></span>";
      btn.addEventListener("click", () => onCardTap(index));
      frag.appendChild(btn);
    });

    els.board.appendChild(frag);
  }

  function createSvgElement(name, attrs) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.keys(attrs || {}).forEach((key) => {
      element.setAttribute(key, String(attrs[key]));
    });
    return element;
  }

  function renderMatchCords() {
    const layer = qs(".pair-cords", els.board);
    if (!layer || !state.matchTraces.length || state.screen !== "game") {
      if (layer) layer.innerHTML = "";
      return;
    }

    const boardRect = els.board.getBoundingClientRect();
    if (!boardRect.width || !boardRect.height) return;
    layer.setAttribute("viewBox", "0 0 " + boardRect.width + " " + boardRect.height);
    layer.innerHTML = "";

    state.matchTraces.forEach((trace, traceIndex) => {
      const cardA = cardEl(trace.a);
      const cardB = cardEl(trace.b);
      if (!cardA || !cardB) return;
      const rectA = cardA.getBoundingClientRect();
      const rectB = cardB.getBoundingClientRect();
      const ax = rectA.left - boardRect.left + rectA.width / 2;
      const ay = rectA.top - boardRect.top + rectA.height / 2;
      const bx = rectB.left - boardRect.left + rectB.width / 2;
      const by = rectB.top - boardRect.top + rectB.height / 2;
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      const distance = Math.hypot(bx - ax, by - ay);
      const bend = Math.min(88, Math.max(20, distance * 0.18));
      const controlY = my + (trace.player === 0 ? -bend : bend);
      const pairPath =
        "M " + ax + " " + ay +
        " Q " + mx + " " + controlY + " " + bx + " " + by;
      const ownerClass = trace.player === 0 ? "is-p1" : "is-p2";
      const ageClass = traceIndex === state.matchTraces.length - 1 ? " is-latest" : "";
      const path = createSvgElement("path", {
        d: pairPath,
        class: "pair-cord " + ownerClass + ageClass,
        "vector-effect": "non-scaling-stroke",
      });
      layer.appendChild(path);

      if (Date.now() - trace.createdAt < 900) {
        layer.appendChild(
          createSvgElement("path", {
            d: pairPath,
            class: "pair-cord-draw " + ownerClass,
            pathLength: "100",
            "vector-effect": "non-scaling-stroke",
          })
        );
      }

      [
        [ax, ay],
        [bx, by],
      ].forEach(([x, y]) => {
        if (trace.player === 0) {
          const size = 7;
          layer.appendChild(
            createSvgElement("polygon", {
              points: [x + "," + (y - size), (x + size) + "," + y, x + "," + (y + size), (x - size) + "," + y].join(" "),
              class: "pair-anchor " + ownerClass,
            })
          );
        } else {
          layer.appendChild(
            createSvgElement("rect", {
              x: x - 6,
              y: y - 6,
              width: 12,
              height: 12,
              class: "pair-anchor " + ownerClass,
            })
          );
        }
      });
    });
  }

  let cordRenderFrame = null;
  function scheduleCordRender() {
    if (cordRenderFrame != null) cancelAnimationFrame(cordRenderFrame);
    cordRenderFrame = requestAnimationFrame(() => {
      cordRenderFrame = null;
      renderMatchCords();
    });
  }

  function cardEl(index) {
    return els.board.querySelector('[data-index="' + index + '"]');
  }

  function updateHud(opts) {
    const left = state.deck.length / 2 - state.matched.size;
    els.remaining.textContent = String(left);
    if (els.remainingSolo) els.remainingSolo.textContent = String(left);

    if (state.players === 1) {
      els.hudDual.hidden = true;
      els.hudSolo.hidden = false;
      els.scoreSolo.textContent = String(state.scores[0]);
      els.turnBanner.textContent = "自由練習 · 配對取走";
      els.turnBanner.classList.remove("is-p2");
      document.body.dataset.turn = "";
      clearTurnSwitchFeedback();
      return;
    }

    els.hudDual.hidden = false;
    els.hudSolo.hidden = true;
    const names = state.playerNames || PLAYER_NAMES;
    els.scoreP1.querySelector(".score-name").textContent = names[0];
    els.scoreP2.querySelector(".score-name").textContent = names[1];
    els.scoreP1.querySelector(".score-num").textContent = String(state.scores[0]);
    els.scoreP2.querySelector(".score-num").textContent = String(state.scores[1]);
    els.scoreP1.classList.toggle("is-active", state.currentPlayer === 0);
    els.scoreP2.classList.toggle("is-active", state.currentPlayer === 1);

    const localTurn = state.playMode === "online" && state.onlineSnapshot
      ? state.currentPlayer === state.onlineSnapshot.youSeat
      : false;
    els.turnBanner.textContent =
      names[state.currentPlayer] + " 的回合" + (localTurn ? " · 輪到你了" : "");
    els.turnBanner.classList.toggle("is-p2", state.currentPlayer === 1);
    document.body.dataset.turn = String(state.currentPlayer);

    if (opts && opts.turnSwitched) {
      clearTurnSwitchFeedback();
      // 重觸發動畫
      void document.body.offsetWidth;
      document.body.classList.add("turn-switched");
      updateHud._switchTimer = window.setTimeout(() => {
        document.body.classList.remove("turn-switched");
        updateHud._switchTimer = null;
      }, 1600);
    }
  }

  function clearTurnSwitchFeedback() {
    window.clearTimeout(updateHud._switchTimer);
    updateHud._switchTimer = null;
    document.body.classList.remove("turn-switched");
  }

  function clearMismatchTimer() {
    if (state.mismatchTimer == null) return;
    clearTimeout(state.mismatchTimer);
    state.mismatchTimer = null;
  }

  function closePendingCards() {
    clearMismatchTimer();
    state.pendingClose.forEach(flipClose);
    state.pendingClose = [];
    state.pendingMeta = null;
  }

  function armPendingClose() {
    clearMismatchTimer();
    const meta = state.pendingMeta;
    if (!meta) return;
    meta.armedAt = Date.now();
    state.mismatchTimer = setTimeout(finishPendingClose, meta.remainingMs);
  }

  function finishPendingClose() {
    state.mismatchTimer = null;
    const meta = state.pendingMeta;
    if (!meta || meta.run !== state.runId) return;
    if (state.pendingClose[0] !== meta.a || state.pendingClose[1] !== meta.b) return;
    flipClose(meta.a);
    flipClose(meta.b);
    state.pendingClose = [];
    state.pendingMeta = null;
    if (meta.switchTurn) {
      state.currentPlayer = 1 - state.currentPlayer;
      state.lock = false;
      updateHud({ turnSwitched: true });
    }
  }

  function schedulePendingClose(a, b, run, switchTurn) {
    clearMismatchTimer();
    state.pendingClose = [a, b];
    state.pendingMeta = { a, b, run, switchTurn, remainingMs: MISMATCH_HOLD_MS, armedAt: 0 };
    if (!els.menuOverlay.hidden) return;
    armPendingClose();
  }

  function pausePendingClose() {
    const meta = state.pendingMeta;
    if (!meta || state.mismatchTimer == null) return;
    meta.remainingMs = Math.max(0, meta.remainingMs - (Date.now() - meta.armedAt));
    clearMismatchTimer();
  }

  function resumePendingClose() {
    if (!state.pendingMeta || state.mismatchTimer != null || !state.pendingClose.length) return;
    if (!els.menuOverlay.hidden) return;
    armPendingClose();
  }
  function updateOnlineCardAvailability(snapshot = state.onlineSnapshot) {
    if (!snapshot) return;
    const myTurn = snapshot.youSeat === snapshot.currentPlayer;
    const bothPlayersConnected = snapshot.players.every((player) => player?.connected && !player.left);
    qsa(".card", els.board).forEach((btn) => {
      const slot = snapshot.deck[Number(btn.dataset.index)];
      if (!slot) return;
      const faceUp = slot.state === "up";
      const unavailable = !faceUp && (
        slot.state !== "down" ||
        Boolean(snapshot.pending) ||
        state.onlineFlipPending ||
        !myTurn ||
        !bothPlayersConnected);
      const matched = slot.state === "matched";
      // matched 不用 disabled：瀏覽器預設會把按鈕洗淡。移出 Tab 序即可。
      btn.disabled = unavailable && !matched;
      if (matched) btn.tabIndex = -1;
      else btn.removeAttribute("tabindex");
      btn.setAttribute("aria-disabled", unavailable ? "true" : "false");
    });
  }

  function onCardTap(index) {
    if (!els.menuOverlay.hidden) return;
    const card = state.deck[index];
    const button = cardEl(index);
    if (button?.classList.contains("is-flipped") && !button.classList.contains("is-matched")) {
      Sound.unlock();
      playCardReading(card);
      return;
    }
    if (state.playMode === "online") {
      const snapshot = state.onlineSnapshot;
      if (!snapshot || snapshot.phase !== "playing" || state.onlineFlipPending) return;
      const slot = snapshot.deck[index];
      if (!slot || slot.state !== "down" || snapshot.pending) return;
      if (snapshot.youSeat !== snapshot.currentPlayer) return;
      if (!snapshot.players.every((player) => player?.connected && !player.left)) return;
      if (Online.flip(index)) {
        state.onlineFlipPending = true;
        updateOnlineCardAvailability(snapshot);
        renderOnlineConnection();
      }
      return;
    }
    if (state.lock || state.ended) return;
    if (state.matched.has(state.deck[index].pairKey)) return;
    if (state.flipped.indexOf(index) !== -1) return;
    if (state.pendingClose.indexOf(index) !== -1) return;
    if (state.flipped.length >= 2) return;

    // 翻下一張時先蓋回上一組失敗牌，不必等滿 hold
    if (state.pendingClose.length) closePendingCards();

    flipOpen(index);
    state.flipped.push(index);

    if (state.flipped.length === 2) {
      state.lock = true;
      state.moves += 1;
      const a = state.flipped[0];
      const b = state.flipped[1];
      const cardA = state.deck[a];
      const cardB = state.deck[b];

      if (cardA.pairKey === cardB.pairKey && cardA.side !== cardB.side) {
        handleMatch(a, b, cardA.pairKey);
      } else {
        handleMismatch(a, b);
      }
    }
  }

  function spokenCardValue(card) {
    if (card.display === "img" || card.side === "pic") {
      return card.label || card.matchLabel || "圖片";
    }
    return card.text || card.matchLabel || card.label || "";
  }

  function revealedCardLabel(card, matched = false) {
    if (card.side === "audio") return matched ? "已配對的聲音卡" : "重播讀音";
    const spoken = spokenCardValue(card);
    return card.kindLabel + (spoken ? " " + spoken : "");
  }

  function playCardReading(card) {
    if (card.voiceKey) Sound.playWord(card.voiceKey, card.voiceText, card.voicePack);
    else if (card.audioKey) Sound.playKana(card.audioKey, card.matchLabel || card.text || card.label || "");
  }

  function flipOpen(index) {
    const el = cardEl(index);
    const card = state.deck[index];
    if (el && card) fillCardFront(el, card);
    if (el) {
      const front = qs(".card-front", el);
      if (front) {
        front.hidden = false;
        front.setAttribute("aria-hidden", "false");
      }
      el.classList.add("is-flipped");
      el.setAttribute("aria-label", revealedCardLabel(card));
    }
    Sound.playSfx("flip");
    if (!card) return;
    playCardReading(card);
  }

  function flipClose(index) {
    const el = cardEl(index);
    if (el) {
      el.classList.remove("is-flipped");
      el.classList.remove("is-mismatch");
      clearCardFront(el);
      const front = qs(".card-front", el);
      if (front) {
        front.setAttribute("aria-hidden", "true");
        front.hidden = true;
      }
      el.setAttribute("aria-label", faceDownLabel(index));
    }
  }

  function matchAnchorLabel(card) {
    const raw = card.matchLabel || (card.side === "pic" ? card.label || "圖" : card.text);
    const text = String(raw || "結");
    const wrapped = wrapReadingLines(text, 4);
    return Array.isArray(wrapped) ? wrapped.join("\n") : wrapped;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function handleMatch(a, b, pairKey) {
    const run = state.runId;
    Sound.playSfx("match");
    await wait(MATCH_HOLD_MS);
    if (run !== state.runId) return;
    state.matched.add(pairKey);
    const elA = cardEl(a);
    const elB = cardEl(b);
    if (elA) elA.classList.add("is-matched");
    if (elB) elB.classList.add("is-matched");
    if (elA) elA.setAttribute("aria-disabled", "true");
    if (elB) elB.setAttribute("aria-disabled", "true");
    if (elA) elA.tabIndex = -1;
    if (elB) elB.tabIndex = -1;
    if (state.deck[a].side === "audio") elA?.setAttribute("aria-label", revealedCardLabel(state.deck[a], true));
    if (state.deck[b].side === "audio") elB?.setAttribute("aria-label", revealedCardLabel(state.deck[b], true));
    if (elA) elA.dataset.owner = String(state.currentPlayer);
    if (elB) elB.dataset.owner = String(state.currentPlayer);
    if (elA) elA.dataset.matchLabel = matchAnchorLabel(state.deck[a]);
    if (elB) elB.dataset.matchLabel = matchAnchorLabel(state.deck[b]);
    state.matchTraces.push({
      a,
      b,
      pairKey,
      player: state.currentPlayer,
      createdAt: Date.now(),
    });
    scheduleCordRender();
    state.scores[state.currentPlayer] += 1;
    state.flipped = [];
    state.lock = false;
    updateHud();

    if (state.matched.size === state.deck.length / 2) {
      state.ended = true;
      state.completedAt = Date.now();
      els.turnBanner.textContent = "配對完成，可以慢慢複習";
      els.modeChip.hidden = true;
      els.btnSettle.hidden = false;
      try {
        els.btnSettle.focus({ preventScroll: true });
      } catch (e) {
        els.btnSettle.focus();
      }
    }
    // 答對可連續翻牌，不換手
  }

  function handleMismatch(a, b) {
    Sound.playSfx("mismatch");
    const elA = cardEl(a);
    const elB = cardEl(b);
    if (elA) elA.classList.add("is-mismatch");
    if (elB) elB.classList.add("is-mismatch");
    state.flipped = [];
    const switchTurn = state.players === 2;
    // 雙人失敗牌完整展示 900ms，期間鎖住盤面；蓋回後才正式換手。
    // 單人仍可在下一次翻牌時提前蓋回上一組失敗牌。
    state.lock = switchTurn;
    schedulePendingClose(a, b, state.runId, switchTurn);
    if (!switchTurn) {
      state.lock = false;
      updateHud();
    }
  }
  function endGame() {
    state.ended = true;
    Sound.stopBgm();
    if (Sound.stopReading) Sound.stopReading();
    const elapsed = Math.round(((state.completedAt || Date.now()) - state.startedAt) / 1000);
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;
    const timeText = mins > 0 ? mins + " 分 " + secs + " 秒" : secs + " 秒";
    const metaText = state.moves + " 次嘗試 · " + timeText;

    showScreen("result");
    requestAnimationFrame(() => focusWithoutScroll(els.resultTitle));

    if (state.players === 1) {
      els.resultTitle.textContent = "全部配對完成！";
      if (els.resultScoreboard) els.resultScoreboard.hidden = true;
      els.resultMeta.textContent =
        "配對 " + state.scores[0] + " 組 · " + metaText;
      return;
    }

    const s1 = state.scores[0];
    const s2 = state.scores[1];
    const names = state.playerNames || PLAYER_NAMES;
    const n1 = names[0];
    const n2 = names[1];

    if (s1 === s2) {
      els.resultTitle.textContent = "平手！";
    } else if (s1 > s2) {
      els.resultTitle.textContent = n1 + " 獲勝";
    } else {
      els.resultTitle.textContent = n2 + " 獲勝";
    }

    if (els.resultScoreboard) {
      els.resultScoreboard.hidden = false;
      els.resultNameP1.textContent = n1;
      els.resultNameP2.textContent = n2;
      els.resultScoreP1.textContent = String(s1);
      els.resultScoreP2.textContent = String(s2);
      els.resultScoreP1.classList.toggle("is-winner", s1 > s2);
      els.resultScoreP2.classList.toggle("is-winner", s2 > s1);
    }
    els.resultMeta.textContent = metaText;
  }

  function currentOnlineConfig() {
    const grid = getGrid();
    const mode = currentMode();
    const category = WORD_CATEGORIES.find((item) => item.id === state.wordCategory);
    const series = ANIME_SERIES.find((item) => item.id === state.animeSeries);
    const range = normalizeRowRange(state.rowFrom, state.rowTo);
    const fromLabel = ROWS[range.from].label;
    const toLabel = ROWS[range.to].label;
    return {
      kind: state.kind,
      pairMode: state.pairMode,
      pairModeLabel: mode ? mode.label : "",
      gridId: state.gridId,
      gridLabel: grid.label,
      rowFrom: state.rowFrom,
      rowTo: state.rowTo,
      rangeLabel: fromLabel === toLabel ? fromLabel : fromLabel + "～" + toLabel,
      wordCategory: state.wordCategory,
      wordCategoryLabel: category ? category.label : "",
      animeSeries: state.animeSeries,
      animeSeriesLabel: series ? series.label : "",
      pairCount: pairCount(),
    };
  }

  function applyOnlineConfigToSetup(config = {}) {
    state.kind =
      config.kind === "words" ? "words" : config.kind === "anime" ? "anime" : "kana";
    renderModeOptions();
    if (config.pairMode && currentModes()[config.pairMode]) state.pairMode = config.pairMode;
    if (GRID_PRESETS.some((item) => item.id === config.gridId)) state.gridId = config.gridId;
    if (ROWS.some((item) => item.id === config.rowFrom)) state.rowFrom = config.rowFrom;
    if (ROWS.some((item) => item.id === config.rowTo)) state.rowTo = config.rowTo;
    if (WORD_CATEGORIES.some((item) => item.id === config.wordCategory)) {
      state.wordCategory = config.wordCategory;
    }
    if (ANIME_SERIES.some((item) => item.id === config.animeSeries)) {
      state.animeSeries = config.animeSeries;
    }
    syncRangePresetFromRows();
  }

  function openOnlineRematchSetup() {
    const snapshot = state.onlineSnapshot;
    if (!snapshot || (snapshot.phase !== "complete" && snapshot.phase !== "lobby")) return;
    if (snapshot.youSeat !== snapshot.hostSeat) {
      renderOnlineRoom(snapshot);
      return;
    }
    applyOnlineConfigToSetup(snapshot.config);
    state.onlineRematchSetup = true;
    state.onlineConfigPending = false;
    showScreen("setup");
    syncSetupUI();
  }

  function configureOnlineRematch() {
    if (poolSize() < pairCount() || state.onlineConfigPending) {
      syncPoolHint();
      return;
    }
    state.onlineConfigPending = true;
    state.onlineReadyAfterConfig = true;
    syncSetupUI();
    if (!Online.configure(currentOnlineConfig(), buildCurrentDeck())) {
      state.onlineConfigPending = false;
      state.onlineReadyAfterConfig = false;
      syncSetupUI();
    }
  }

  // 房號欄可直接貼上整段邀請連結：先讀網址上的 room，否則取第一段 6 碼 A-Z2-9
  function extractRoomCode(raw) {
    const text = String(raw || "").trim();
    if (/^https?:\/\//i.test(text)) {
      try {
        const fromUrl = new URL(text).searchParams.get("room");
        if (fromUrl) return fromUrl.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6);
      } catch (_) {}
    }
    return text.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6);
  }

  function saveOnlineName(name) {
    try {
      window.localStorage.setItem(ONLINE_NAME_STORAGE_KEY, name);
    } catch (_) {}
  }

  function onlinePlayerName() {
    return els.onlineName.value.trim().slice(0, 16);
  }

  function setOnlineSetupStatus(message, isError) {
    els.onlineSetupStatus.textContent = message;
    els.onlineSetupStatus.classList.toggle("is-warn", Boolean(isError));
  }

  async function createOnlineRoom() {
    const playerName = onlinePlayerName();
    if (!playerName || poolSize() < pairCount()) {
      syncPoolHint();
      return;
    }
    saveOnlineName(playerName);
    setOnlineSetupStatus("正在建立私人房間…", false);
    state.onlineRequestPending = true;
    syncSetupUI();
    try {
      await Online.create({
        playerName,
        config: currentOnlineConfig(),
        deck: buildCurrentDeck(),
      });
      Sound.playSfx("start");
    } catch (_) {
      setOnlineSetupStatus("建立失敗。請確認線上服務已啟用，再重新嘗試。", true);
    } finally {
      state.onlineRequestPending = false;
      syncSetupUI();
    }
  }

  async function joinOnlineRoom() {
    const playerName = onlinePlayerName();
    const code = els.onlineRoomCode.value.toUpperCase().replace(/[^A-Z2-9]/g, "");
    if (!playerName || code.length !== 6) {
      setOnlineSetupStatus("請輸入暱稱與 6 碼房號。", true);
      return;
    }
    saveOnlineName(playerName);
    setOnlineSetupStatus("正在接上房間 " + code + "…", false);
    state.onlineRequestPending = true;
    syncSetupUI();
    try {
      await Online.join({ playerName, code });
      Sound.playSfx("start");
    } catch (_) {
      setOnlineSetupStatus("加入失敗。請確認房號、房間狀態與網路連線。", true);
    } finally {
      state.onlineRequestPending = false;
      syncSetupUI();
    }
  }

  function renderRoomPlayer(element, player, fallbackName, seat, hostSeat) {
    const label = qs(".room-player-label", element);
    const name = qs(".room-player-name", element);
    const status = qs(".room-player-state", element);
    label.textContent = "玩家 " + (seat + 1) + (seat === hostSeat ? " · 房主" : " · 加入者");
    name.textContent = player ? player.name : fallbackName;
    element.classList.toggle("is-connected", Boolean(player?.connected));
    element.classList.toggle("is-ready", Boolean(player?.ready));
    element.classList.toggle("is-left", Boolean(player?.left));
    if (!player) status.textContent = "尚未加入";
    else if (player.left) status.textContent = "已離開房間";
    else if (!player.connected) status.textContent = "連線中斷 · 保留座位";
    else if (player.ready) status.textContent = "已準備 · 線軸鎖定";
    else status.textContent = "已連線 · 尚未準備";
  }

  function renderOnlineRoom(snapshot) {
    const enteringRoom = state.screen !== "room";
    const players = snapshot.players || [];
    const me = players[snapshot.youSeat];
    const opponent = players[snapshot.youSeat === 0 ? 1 : 0];
    const opponentLeft = Boolean(opponent?.left);
    const readyCount = players.filter((player) => player?.ready).length;
    renderRoomPlayer(els.roomPlayerP1, players[0], "等待加入", 0, snapshot.hostSeat);
    renderRoomPlayer(els.roomPlayerP2, players[1], "等待加入", 1, snapshot.hostSeat);
    els.roomStage.dataset.readyCount = String(readyCount);
    els.roomStage.dataset.p1Ready = String(Boolean(players[0]?.ready));
    els.roomStage.dataset.p2Ready = String(Boolean(players[1]?.ready));
    els.roomStage.classList.toggle("is-connected", players.every((player) => player?.connected));
    els.roomStage.classList.toggle("is-both-ready", readyCount === 2);
    els.roomStage.classList.toggle("has-departed", players.some((player) => player?.left));
    els.btnCopyInvite.textContent = snapshot.roomCode.match(/.{1,2}/g).join(" · ");
    els.btnCopyInvite.setAttribute(
      "aria-label",
      "房號 " + snapshot.roomCode + "，複製邀請連結",
    );
    const config = snapshot.config || {};
    const content =
      config.kind === "words"
        ? config.wordCategoryLabel
        : config.kind === "anime"
          ? config.animeSeriesLabel
          : config.rangeLabel;
    els.roomLessonSummary.textContent =
      [config.pairModeLabel, config.gridLabel, content].filter(Boolean).join(" · ");
    const myConnectionReady = Boolean(me && (me.connected || state.onlineConnection === "connected"));
    const hostWaitingAlone =
      snapshot.phase === "lobby" &&
      snapshot.youSeat === snapshot.hostSeat &&
      players.filter(Boolean).length < 2;
    const waitingForHostConfig =
      snapshot.phase === "complete" && snapshot.youSeat !== snapshot.hostSeat;
    els.btnRoomReady.disabled = !myConnectionReady || opponentLeft || waitingForHostConfig;
    els.btnRoomReady.textContent = opponentLeft
      ? "對手已離開"
      : waitingForHostConfig
        ? "等待房主設定下一局"
        : snapshot.phase === "complete"
          ? "設定下一局"
          : hostWaitingAlone
            ? "修改題目設定"
            : me?.ready
              ? "取消準備"
              : "我準備好了";
    if (opponentLeft) {
      els.roomStatus.textContent = "對手已離開房間。請返回首頁後重新開房。";
    } else if (snapshot.phase === "complete") {
      els.roomStatus.textContent = waitingForHostConfig
        ? "等待房主設定下一局；設定完成後再重新準備。"
        : "先設定下一局內容；套用後雙方再重新準備。";
    } else if (players.filter(Boolean).length < 2) {
      els.roomStatus.textContent = "把邀請連結傳給對手；座位不需要帳號。";
    } else if (!players.every((player) => player.connected)) {
      els.roomStatus.textContent = "另一端暫時斷線，房間會保留匿名座位。";
    } else if (readyCount < 2) {
      els.roomStatus.textContent = "兩端都準備後，繩線會拉緊並展開盤面。";
    } else {
      els.roomStatus.textContent = "雙方已準備，正在展開盤面…";
    }
    showScreen("room");
    if (enteringRoom) requestAnimationFrame(() => focusWithoutScroll(els.roomTitle));
  }

  function hiddenOnlineCard() {
    return { pairKey: "", side: "hidden", text: "", kindLabel: "卡牌" };
  }

  function clearOnlinePendingSync() {
    if (state.onlinePendingSyncTimer != null) {
      window.clearTimeout(state.onlinePendingSyncTimer);
      state.onlinePendingSyncTimer = null;
    }
  }

  function clearOnlineResultTimer() {
    if (state.onlineResultTimer != null) {
      window.clearTimeout(state.onlineResultTimer);
      state.onlineResultTimer = null;
    }
  }

  function scheduleOnlinePendingSync(snapshot) {
    clearOnlinePendingSync();
    const remainingMs = Number(snapshot?.pending?.remainingMs);
    if (!Number.isFinite(remainingMs)) return;
    const delay = Math.max(50, remainingMs + 50);
    state.onlinePendingSyncTimer = window.setTimeout(() => {
      state.onlinePendingSyncTimer = null;
      if (state.playMode === "online" && state.onlineSnapshot?.phase === "playing") {
        Online.sync();
      }
    }, delay);
  }

  function initializeOnlineGame(snapshot) {
    const grid = GRID_PRESETS.find((item) => item.id === snapshot.config.gridId) || getGrid();
    state.playMode = "online";
    state.players = 2;
    state.playerNames = snapshot.players.map((player, index) => player?.name || PLAYER_NAMES[index]);
    state.deck = snapshot.deck.map((slot) => slot.card || hiddenOnlineCard());
    state.flipped = snapshot.flipped.slice();
    state.pendingClose = [];
    state.matched = new Set();
    state.matchTraces = snapshot.matchTraces.slice();
    state.scores = snapshot.scores.slice();
    state.currentPlayer = snapshot.currentPlayer;
    state.lock = Boolean(snapshot.pending);
    state.moves = snapshot.moves;
    state.startedAt = snapshot.startedAt;
    state.completedAt = snapshot.completedAt;
    state.ended = false;
    state.runId += 1;
    state.onlineResultShownForVersion = null;
    state.onlineFlipPending = false;
    clearOnlinePendingSync();
    document.body.dataset.players = "2";
    document.body.dataset.turn = String(state.currentPlayer);
    els.board.style.setProperty("--cols", String(grid.cols));
    els.board.style.setProperty("--rows", String(grid.rows));
    els.modeChip.textContent = snapshot.config.pairModeLabel || "線上配對";
    setListeningRound(Boolean(snapshot.config.pairMode?.startsWith("audio-")));
    els.modeChip.hidden = false;
    els.btnSettle.hidden = true;
    els.onlineConnection.hidden = false;
    renderBoard();
    updateHud();
    showScreen("game");
    requestAnimationFrame(() => focusWithoutScroll(els.turnBanner));
    Sound.unlock();
    Sound.startBgm({ nextTrack: true });
  }

  function playOnlineReveal(card) {
    Sound.playSfx("flip");
    playCardReading(card);
  }

  function applyOnlineGameState(snapshot, previous) {
    const previousTurn = state.currentPlayer;
    state.playerNames = snapshot.players.map((player, index) => player?.name || PLAYER_NAMES[index]);
    state.scores = snapshot.scores.slice();
    state.currentPlayer = snapshot.currentPlayer;
    state.flipped = snapshot.flipped.slice();
    state.lock = Boolean(snapshot.pending);
    state.moves = snapshot.moves;
    state.completedAt = snapshot.completedAt;
    state.matchTraces = snapshot.matchTraces.slice();
    state.matched = new Set();

    snapshot.deck.forEach((slot, index) => {
      const btn = cardEl(index);
      if (slot.card && !state.deck[index].pairKey) state.deck[index] = slot.card;
      const card = state.deck[index];
      const wasDown = previous?.deck[index]?.state === "down";
      const revealed = slot.state === "up" || slot.state === "matched";
      if (revealed && slot.card) {
        const front = qs(".card-front", btn);
        if (front && front.dataset.filled !== "1") fillCardFront(btn, slot.card);
      } else if (!revealed) {
        clearCardFront(btn);
      }
      if (revealed && wasDown && slot.card) playOnlineReveal(slot.card);
      const front = qs(".card-front", btn);
      if (front) {
        front.hidden = !revealed;
        front.setAttribute("aria-hidden", revealed ? "false" : "true");
      }
      btn.classList.toggle("is-flipped", revealed);
      btn.classList.toggle("is-matched", slot.state === "matched");
      btn.classList.toggle("is-mismatch", snapshot.pending?.type === "mismatch" && slot.state === "up");
      if (slot.state === "matched" && card.pairKey) {
        state.matched.add(card.pairKey);
        btn.dataset.owner = String(slot.owner);
        btn.dataset.matchLabel = matchAnchorLabel(card);
      }

      btn.setAttribute(
        "aria-label",
        revealed && slot.card
          ? revealedCardLabel(slot.card, slot.state === "matched")
          : faceDownLabel(index),
      );
    });
    updateOnlineCardAvailability(snapshot);

    if (previous && !previous.pending && snapshot.pending) {
      Sound.playSfx(snapshot.pending.type === "match" ? "match" : "mismatch");
    }
    updateHud({ turnSwitched: previousTurn !== state.currentPlayer });
    renderOnlineConnection();
    if (!previous || previous.matchTraces.length !== snapshot.matchTraces.length) scheduleCordRender();

    if (snapshot.phase === "complete" && state.onlineResultShownForVersion == null) {
      state.onlineResultShownForVersion = snapshot.version;
      clearOnlineResultTimer();
      state.onlineResultTimer = window.setTimeout(() => {
        state.onlineResultTimer = null;
        if (state.onlineSnapshot?.phase === "complete") endGame();
      }, 520);
    }
  }

  function handleOnlineState(snapshot) {
    if (state.playMode !== "online") {
      // 使用者已切回本地或單人；不要讓遲到的房間狀態把畫面拉進線上流程
      Online.leave();
      return;
    }
    const previous = state.onlineSnapshot;
    state.onlineSnapshot = snapshot;
    state.onlineFlipPending = false;
    state.playerNames = snapshot.players.map((player, index) => player?.name || PLAYER_NAMES[index]);
    if (snapshot.phase === "lobby") {
      state.onlineRematchSetup = false;
      state.onlineConfigPending = false;
      clearOnlinePendingSync();
      clearOnlineResultTimer();
      renderOnlineRoom(snapshot);
      const opponentSeat = snapshot.youSeat === 0 ? 1 : 0;
      if (
        previous &&
        (previous.phase === "playing" || previous.phase === "complete") &&
        previous.players?.[opponentSeat] &&
        !snapshot.players?.[opponentSeat]
      ) {
        // 伺服器在對手離開或斷線逾時後會釋出座位並退回大廳，player.left 不會出現
        Sound.stopBgm();
        els.roomStatus.textContent = "對手已離開，本局已結束、座位已釋放；可以把邀請連結傳給新的對手。";
      }
      if (state.onlineReadyAfterConfig && snapshot.youSeat === snapshot.hostSeat) {
        state.onlineReadyAfterConfig = false;
        Online.ready(true);
      }
      return;
    }
    if (snapshot.phase === "complete" && state.screen !== "game") {
      if (state.screen === "room") renderOnlineRoom(snapshot);
      return;
    }
    const newRound =
      state.screen !== "game" ||
      state.deck.length !== snapshot.deck.length ||
      state.startedAt !== snapshot.startedAt;
    if (newRound) initializeOnlineGame(snapshot);
    applyOnlineGameState(snapshot, newRound ? null : previous);
    scheduleOnlinePendingSync(snapshot);
  }

  function renderOnlineConnection() {
    const snapshot = state.onlineSnapshot;
    const opponent = snapshot?.players?.[snapshot.youSeat === 0 ? 1 : 0];
    const connected = state.onlineConnection === "connected";
    const reconnecting = state.onlineConnection === "reconnecting" || state.onlineConnection === "disconnected";
    const opponentLeft = connected && Boolean(opponent?.left);
    const opponentDisconnected = connected && Boolean(opponent && !opponent.connected && !opponent.left);
    els.onlineConnection.hidden = state.playMode !== "online";
    els.onlineConnection.classList.remove("is-error");
    els.onlineConnection.classList.toggle("is-reconnecting", reconnecting);
    els.onlineConnection.classList.toggle("is-syncing", connected && state.onlineFlipPending && !opponentLeft && !opponentDisconnected);
    els.onlineConnection.classList.toggle("is-opponent-away", opponentLeft || opponentDisconnected);
    els.onlineConnection.setAttribute("aria-live", opponentLeft ? "assertive" : "polite");
    els.onlineConnection.textContent = opponentLeft
      ? "對手已離開房間 · 牌局已暫停，請從選單返回首頁"
      : opponentDisconnected
        ? "對手連線中斷 · 牌局暫停並保留座位"
        : connected && state.onlineFlipPending
          ? "翻牌同步中…"
          : connected
            ? "已接線"
            : reconnecting
            ? "重新接線中…"
            : state.onlineConnection === "creating" || state.onlineConnection === "joining"
              ? "建立連線中…"
              : "尚未接線";
  }

  function handleOnlineConnection(info) {
    state.onlineConnection = info.status;
    const reconnecting = info.status === "reconnecting" || info.status === "disconnected";
    renderOnlineConnection();
    if (state.screen === "room" && info.status === "connected" && state.onlineSnapshot) {
      renderOnlineRoom(state.onlineSnapshot);
    }
    if (state.screen === "room" && reconnecting) {
      els.roomStatus.textContent = "連線暫時中斷，正在用匿名憑證重新接線…";
    }
  }

  function handleOnlineError(error) {
    if (state.onlineConfigPending) {
      state.onlineConfigPending = false;
      state.onlineReadyAfterConfig = false;
      syncSetupUI();
    }
    state.onlineFlipPending = false;
    updateOnlineCardAvailability();
    setOnlineSetupStatus(error.message, true);
    if (state.screen === "room") els.roomStatus.textContent = error.message;
    if (state.screen === "game" && state.playMode === "online") {
      els.onlineConnection.hidden = false;
      els.onlineConnection.classList.remove("is-syncing");
      els.onlineConnection.classList.add("is-error");
      els.onlineConnection.setAttribute("aria-live", "assertive");
      els.onlineConnection.textContent = error.message;
    }
  }

  function abandonLocalGame() {
    // 讓 280ms 配對與 900ms 蓋牌的回呼看到新的 runId 後放棄，不再改分數或搶焦點
    state.runId += 1;
    clearMismatchTimer();
    clearTurnSwitchFeedback();
    state.pendingClose = [];
    state.pendingMeta = null;
    state.flipped = [];
    state.lock = false;
    showScreen("setup");
    syncSetupUI();
  }

  function leaveOnlineRoom() {
    Online.leave();
    state.onlineSnapshot = null;
    state.onlineResultShownForVersion = null;
    state.onlineRematchSetup = false;
    state.onlineConfigPending = false;
    state.onlineReadyAfterConfig = false;
    state.onlineFlipPending = false;
    clearOnlinePendingSync();
    clearOnlineResultTimer();
    state.playerNames = PLAYER_NAMES.slice();
    showScreen("setup");
    syncSetupUI();
  }

  function applyRangePreset(presetId) {
    const preset = RANGE_PRESETS[presetId];
    if (!preset) return;
    state.rangePreset = preset.id;
    state.rowFrom = preset.from;
    state.rowTo = preset.to;
  }

  function syncRangePresetFromRows() {
    const match = Object.keys(RANGE_PRESETS).find((id) => {
      const p = RANGE_PRESETS[id];
      return p.from === state.rowFrom && p.to === state.rowTo;
    });
    state.rangePreset = match || "";
  }

  function setKind(kind) {
    if (kind !== "kana" && kind !== "words" && kind !== "anime") return;
    if (state.kind === kind) return;
    state.kind = kind;
    const modes = currentModes();
    const ids = Object.keys(modes);
    state.pairMode = ids[0];
    renderModeOptions();
  }

  function bindSetup() {
    document.getElementById("app").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-group] .opt");
      if (!btn) return;
      const groupEl = btn.parentElement;
      if (!groupEl || !groupEl.dataset.group) return;
      const group = groupEl.dataset.group;
      const value = btn.dataset.value;

      if (group === "theme-menu") {
        applyTheme(value);
        Sound.playSfx("select");
        return;
      }
      if (group === "play-mode") {
        if (state.onlineRequestPending || btn.disabled) return;
        state.playMode = value;
        state.players = value === "solo" ? 1 : 2;
      }
      if (group === "kind") setKind(value);
      Sound.playSfx("select");
      syncSetupUI();
    });

    function onSelectChange(handler) {
      return () => {
        handler();
        Sound.playSfx("select");
        syncSetupUI();
      };
    }

    els.selMode.addEventListener(
      "change",
      onSelectChange(() => {
        state.pairMode = els.selMode.value;
      })
    );
    els.selGrid.addEventListener(
      "change",
      onSelectChange(() => {
        state.gridId = els.selGrid.value;
      })
    );
    els.selWordCategory.addEventListener(
      "change",
      onSelectChange(() => {
        state.wordCategory = els.selWordCategory.value;
      })
    );
    els.selAnimeSeries.addEventListener(
      "change",
      onSelectChange(() => {
        state.animeSeries = els.selAnimeSeries.value;
      })
    );
    els.selRangePreset.addEventListener(
      "change",
      onSelectChange(() => {
        const value = els.selRangePreset.value;
        if (value) applyRangePreset(value);
        else state.rangePreset = "";
      })
    );
    els.selTheme.addEventListener("change", () => {
      applyTheme(els.selTheme.value);
      Sound.playSfx("select");
    });
    els.selWordVoice.addEventListener("change", () => {
      applyWordVoice(els.selWordVoice.value);
      Sound.playSfx("select");
    });
    els.optWordVoice.addEventListener("change", () => {
      applyWordVoice(els.optWordVoice.value);
      Sound.playSfx("select");
    });

    function onRowChange() {
      state.rowFrom = els.rowFrom.value;
      state.rowTo = els.rowTo.value;
      syncRangePresetFromRows();
      Sound.playSfx("select");
      syncSetupUI();
    }
    els.rowFrom.addEventListener("change", onRowChange);
    els.rowTo.addEventListener("change", onRowChange);

    [els.optVoice, els.optSfx, els.optBgm].forEach((input) => {
      input.addEventListener("change", () => {
        Sound.playSfx("select");
        syncAudioSettings();
      });
    });
    els.optBgmVolume.addEventListener("input", syncAudioSettings);

    els.onlineName.addEventListener("input", () => {
      setOnlineSetupStatus("免註冊；暱稱與匿名重連憑證只用於這個房間。", false);
      syncPoolHint();
    });
    els.onlineRoomCode.addEventListener("input", () => {
      const cleaned = extractRoomCode(els.onlineRoomCode.value);
      if (els.onlineRoomCode.value !== cleaned) els.onlineRoomCode.value = cleaned;
      setOnlineSetupStatus("免註冊；暱稱與匿名重連憑證只用於這個房間。", false);
      syncPoolHint();
    });
    els.onlineRoomCode.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !els.btnJoinRoom.disabled) {
        event.preventDefault();
        joinOnlineRoom();
      }
    });

    els.btnStart.addEventListener("click", startGame);
    els.btnJoinRoom.addEventListener("click", joinOnlineRoom);
    els.btnCopyInvite.addEventListener("click", async () => {
      Sound.playSfx("select");
      const copied = await Online.copyInvite();
      els.roomStatus.textContent = copied
        ? "邀請連結已複製，可以傳給另一位玩家。"
        : "無法自動複製；請從瀏覽器網址列分享目前連結。";
    });
    els.btnRoomReady.addEventListener("click", () => {
      const snapshot = state.onlineSnapshot;
      if (!snapshot) return;
      const me = snapshot.players?.[snapshot.youSeat];
      Sound.playSfx("select");
      if (snapshot.phase === "complete") {
        openOnlineRematchSetup();
        return;
      }
      if (
        snapshot.phase === "lobby" &&
        snapshot.youSeat === snapshot.hostSeat &&
        snapshot.players.filter(Boolean).length < 2
      ) {
        openOnlineRematchSetup();
        return;
      }
      Online.ready(!me?.ready);
    });
    els.btnRoomLeave.addEventListener("click", leaveOnlineRoom);
    els.btnSettle.addEventListener("click", () => {
      Sound.playSfx("select");
      endGame();
    });
    qs("#btn-restart").addEventListener("click", () => {
      if (state.playMode === "online") {
        Sound.playSfx("select");
        openOnlineRematchSetup();
        return;
      }
      startGame();
    });
    qs("#btn-to-setup").addEventListener("click", () => {
      if (state.playMode === "online") {
        leaveOnlineRoom();
        return;
      }
      Sound.playSfx("select");
      abandonLocalGame();
    });

    qs("#btn-menu").addEventListener("click", () => {
      Sound.playSfx("select");
      openMenu();
    });
    qs("#btn-menu-close").addEventListener("click", () => {
      Sound.playSfx("select");
      closeMenu();
    });
    qs("#btn-menu-restart").addEventListener("click", () => {
      closeMenu();
      if (state.playMode === "online") {
        leaveOnlineRoom();
        return;
      }
      startGame();
    });
    qs("#btn-menu-home").addEventListener("click", () => {
      Sound.playSfx("select");
      if (state.playMode === "online") {
        leaveOnlineRoom();
        return;
      }
      abandonLocalGame();
    });
    els.menuOverlay.addEventListener("click", (event) => {
      if (event.target === els.menuOverlay) {
        Sound.playSfx("select");
        closeMenu();
      }
    });
    els.menuOverlay.addEventListener("keydown", (event) => {
      if (els.menuOverlay.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        Sound.playSfx("select");
        closeMenu();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = qsa(
        'button:not([disabled]), input:not([disabled]), select:not([disabled])',
        els.menuOverlay
      ).filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  function fillRowSelects() {
    const options = ROWS.map((row) => {
      return (
        '<option value="' +
        escapeHtml(row.id) +
        '">' +
        escapeHtml(row.label) +
        "</option>"
      );
    }).join("");
    els.rowFrom.innerHTML = options;
    els.rowTo.innerHTML = options;
    els.rowFrom.value = state.rowFrom;
    els.rowTo.value = state.rowTo;
  }

  function renderModeOptions() {
    const modes = currentModes();
    els.selMode.innerHTML = Object.keys(modes)
      .map((id) => {
        const m = modes[id];
        return (
          '<option value="' +
          escapeHtml(m.id) +
          '">' +
          escapeHtml(m.label) +
          "</option>"
        );
      })
      .join("");
    els.selMode.value = state.pairMode;
  }

  function fillSetupSelects() {
    renderModeOptions();

    els.selGrid.innerHTML = GRID_PRESETS.map((g) => {
      return (
        '<option value="' +
        escapeHtml(g.id) +
        '">' +
        escapeHtml(g.label) +
        "</option>"
      );
    }).join("");
    els.selGrid.value = state.gridId;

    els.selWordCategory.innerHTML = WORD_CATEGORIES.map((cat) => {
      const count = getWordsInCategory(cat.id).length;
      return (
        '<option value="' +
        escapeHtml(cat.id) +
        '">' +
        escapeHtml(cat.label + " × " + count) +
        "</option>"
      );
    }).join("");
    els.selWordCategory.value = state.wordCategory;

    els.selAnimeSeries.innerHTML = ANIME_SERIES.map((series) => {
      const count = getEntriesInSeries(series.id).length;
      return (
        '<option value="' +
        escapeHtml(series.id) +
        '">' +
        escapeHtml(series.label + " × " + count) +
        "</option>"
      );
    }).join("");
    els.selAnimeSeries.value = state.animeSeries;

    els.selRangePreset.innerHTML =
      Object.keys(RANGE_PRESETS)
        .map((id) => {
          const p = RANGE_PRESETS[id];
          return (
            '<option value="' +
            escapeHtml(p.id) +
            '">' +
            escapeHtml(p.label) +
            "</option>"
          );
        })
        .join("") + '<option value="">自訂</option>';
    els.selRangePreset.value = state.rangePreset || "";

    els.selTheme.innerHTML = Object.keys(THEMES)
      .map((id) => {
        const t = THEMES[id];
        return (
          '<option value="' +
          escapeHtml(t.id) +
          '">' +
          escapeHtml(t.label) +
          "</option>"
        );
      })
      .join("");
    els.selTheme.value = state.theme;

    const voiceOptions = Object.keys(Sound.wordVoices)
      .map((id) => {
        const voice = Sound.wordVoices[id];
        return (
          '<option value="' +
          escapeHtml(voice.id) +
          '">' +
          escapeHtml(voice.label) +
          "</option>"
        );
      })
      .join("");
    els.selWordVoice.innerHTML = voiceOptions;
    els.optWordVoice.innerHTML = voiceOptions;
    syncWordVoiceUI();
  }

  applyTheme(loadSavedTheme(), { silent: true });
  applyWordVoice(loadSavedWordVoice());
  fillRowSelects();
  fillSetupSelects();
  bindSetup();
  try {
    els.onlineName.value = window.localStorage.getItem(ONLINE_NAME_STORAGE_KEY) || "";
  } catch (_) {}
  Online.init({
    onState: handleOnlineState,
    onConnection: handleOnlineConnection,
    onError: handleOnlineError,
  });
  window.addEventListener("resize", scheduleCordRender);
  restoreAudioSettings();
  syncAudioSettings();
  syncSetupUI();
  const invitedRoomCode = new URL(window.location.href).searchParams
    .get("room")
    ?.toUpperCase()
    .replace(/[^A-Z2-9]/g, "") || "";
  if (invitedRoomCode.length === 6) {
    state.playMode = "online";
    state.players = 2;
    els.onlineRoomCode.value = invitedRoomCode;
    if (Online.resume(invitedRoomCode)) {
      showScreen("room");
      els.roomStatus.textContent = "正在用匿名憑證重新接上房間…";
    } else {
      showScreen("setup");
      setOnlineSetupStatus("已填入邀請房號；輸入暱稱後即可加入。", false);
    }
    syncSetupUI();
  } else {
    showScreen("setup");
  }
})();
