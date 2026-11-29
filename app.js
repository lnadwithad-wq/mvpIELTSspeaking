/* =========================================================
   IELTS SPEAKING BY MANDY - UNIFIED STUDIO + PRACTICE TEST
   ========================================================= */
(() => {
  "use strict";

  const DATA_URL = "speaking-data.json";
  const NOTES_KEY = "mandy_qbank_notes_v1";
  const MOCK_HISTORY_KEY = "mandy_mock_completed_v1";
  const DB_NAME = "MandyQBankAudioDB";
  const DB_VERSION = 2;
  const REC_STORE = "recordings";
  const MOCK_STORE = "mock_tests";

  const MOCK_CONFIGS = {
    short: {
      id: "short",
      label: "Short (~11 min)",
      p1Topics: 3,
      p1PerTopic: 2,
      p3Topics: 3,
      p3PerTopic: 2,
      totalLabel: "~11 min"
    },
    long: {
      id: "long",
      label: "Long (~14 min)",
      p1Topics: 4,
      p1PerTopic: 2,
      p3Topics: 3,
      p3PerTopic: 3,
      totalLabel: "~14 min"
    }
  };

  const TIMERS = {
    introSec: 10,
    p1QuestionSec: 25,
    p2PrepSec: 60,
    p2SpeakIntroSec: 3,
    p2SpeakSec: 120,
    p3QuestionSec: 45
  };

  const REASON_META = {
    C: { key: "core", label: "Core", tierClass: "tier-core" },
    U: { key: "unique", label: "Unique", tierClass: "tier-unique" },
    R: { key: "rare", label: "Rare", tierClass: "tier-rare" }
  };

  const TYPE_COLOR_PALETTE = [
    "pill-blue",
    "pill-green",
    "pill-matcha",
    "pill-gold",
    "pill-peach",
    "pill-rose",
    "pill-purple"
  ];

  // =========================================================
  // APP STATE
  // =========================================================
  const state = {
    data: null,
    activeTab: "part1", // "part1" | "part2" | "part3" | "mock"
    bankMode: { part1: "all", part2: "all", part3: "all" },
    selectedGroup: { part1: "ALL", part2: "ALL", part3: "ALL" },
    tierFilter: { part1: "all", part2: "all", part3: "all" },
    typeFilter: { part1: "ALL", part2: "ALL", part3: "ALL" },
    searchQuery: "",
    openCards: new Set(),

    notes: loadNotes(),
    recordingsMeta: {},
    activeRecorder: null,
    activeRecordingItemId: null,
    recTimerInterval: null,
    recStartedAt: 0,
    audioUrls: new Map(),

    // Practice Test state
    mockPool: "mvp",     // "mvp" | "all"
    mockLength: "short", // "short" | "long"
    mockPlan: null,
    mockHistory: loadMockHistory(),
    mockPastTests: [],
    exam: {
      phase: "idle",
      qIndex: 0,
      remainingSec: 0,
      totalPhaseSec: 0,
      timerId: null,
      notesText: "",
      recorder: null,
      stream: null,
      chunks: [],
      startedAt: 0,
      lastResult: null,
      finishing: false
    }
  };

  // =========================================================
  // DOM REFERENCES
  // =========================================================
  const els = {
    total: document.getElementById("total"),
    practicedPill: document.getElementById("practiced-pill"),
    audioPill: document.getElementById("audio-pill"),
    partNav: document.getElementById("part-nav"),
    themesLabel: document.getElementById("themes-label"),
    nav: document.getElementById("nav"),
    searchWrap: document.getElementById("search-wrap"),
    search: document.getElementById("search"),
    btnExport: document.getElementById("btn-export"),
    btnImport: document.getElementById("btn-import"),
    importFile: document.getElementById("import-file"),
    main: document.getElementById("main"),
    toast: document.getElementById("toast")
  };

  // =========================================================
  // STORAGE: LOCALSTORAGE + INDEXEDDB
  // =========================================================
  function loadNotes() {
    try {
      const raw = localStorage.getItem(NOTES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveNotes() {
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes));
    } catch {
      showToast("Could not save notes to browser storage.", "error");
    }
  }

  function defaultMockHistory() {
    return {
      all: { p1: [], p2: [], p3: [] },
      mvp: { p1: [], p2: [], p3: [] }
    };
  }

  function loadMockHistory() {
    try {
      const raw = localStorage.getItem(MOCK_HISTORY_KEY);
      if (!raw) return defaultMockHistory();
      const parsed = JSON.parse(raw);
      return {
        all: {
          p1: Array.isArray(parsed?.all?.p1) ? parsed.all.p1 : [],
          p2: Array.isArray(parsed?.all?.p2) ? parsed.all.p2 : [],
          p3: Array.isArray(parsed?.all?.p3) ? parsed.all.p3 : []
        },
        mvp: {
          p1: Array.isArray(parsed?.mvp?.p1) ? parsed.mvp.p1 : [],
          p2: Array.isArray(parsed?.mvp?.p2) ? parsed.mvp.p2 : [],
          p3: Array.isArray(parsed?.mvp?.p3) ? parsed.mvp.p3 : []
        }
      };
    } catch {
      return defaultMockHistory();
    }
  }

  function saveMockHistory() {
    try {
      localStorage.setItem(MOCK_HISTORY_KEY, JSON.stringify(state.mockHistory));
    } catch {
      showToast("Could not save practice test history.", "error");
    }
  }

  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(REC_STORE)) {
          const store = db.createObjectStore(REC_STORE, { keyPath: "id" });
          store.createIndex("itemId", "itemId", { unique: false });
        }
        if (!db.objectStoreNames.contains(MOCK_STORE)) {
          db.createObjectStore(MOCK_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function dbPut(storeName, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDelete(storeName, id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbGetAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadAllRecordings() {
    try {
      const recs = await dbGetAll(REC_STORE);
      const map = {};
      for (const r of recs) {
        if (!map[r.itemId]) map[r.itemId] = [];
        map[r.itemId].push(r);
      }
      for (const key of Object.keys(map)) {
        map[key].sort((a, b) => b.createdAt - a.createdAt);
      }
      state.recordingsMeta = map;

      const mocks = await dbGetAll(MOCK_STORE);
      mocks.sort((a, b) => b.createdAt - a.createdAt);
      state.mockPastTests = mocks;
    } catch {
      state.recordingsMeta = {};
      state.mockPastTests = [];
    }
  }

  // =========================================================
  // HELPERS
  // =========================================================
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text);
    if (!query) return safe;
    const escapedQ = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return safe.replace(new RegExp(`(${escapedQ})`, "gi"), "<mark>$1</mark>");
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function getTypeColorClass(partKey, typeCode) {
    const typesObj = state.data?.[partKey]?.types || {};
    const keys = Object.keys(typesObj);
    const idx = Math.max(0, keys.indexOf(typeCode));
    return TYPE_COLOR_PALETTE[idx % TYPE_COLOR_PALETTE.length];
  }

  function getAudioUrl(record) {
    if (!record?.blob) return "";
    if (!state.audioUrls.has(record.id)) {
      state.audioUrls.set(record.id, URL.createObjectURL(record.blob));
    }
    return state.audioUrls.get(record.id);
  }

  let toastTimer = null;
  function showToast(msg, variant = "") {
    els.toast.textContent = msg;
    els.toast.className = variant ? `show ${variant}` : "show";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.className = "";
    }, 2800);
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // =========================================================
  // >=80% FRESHNESS CYCLE RANDOMIZER (READ-ONLY UNTIL FINISH)
  // =========================================================
  function pickFreshIds(allIds, seenList, count, excludeSet = new Set()) {
    const available = allIds.filter((id) => !excludeSet.has(id));
    if (available.length <= count) return shuffle(available);

    const seenSet = new Set(seenList);
    const unseen = available.filter((id) => !seenSet.has(id));
    const seen = available.filter((id) => seenSet.has(id));

    const minFreshNeeded = Math.ceil(count * 0.8);

    // If too few unseen items remain to hit >=80% new, draw from a fresh cycle
    if (unseen.length < minFreshNeeded) {
      return shuffle(available).slice(0, count);
    }

    const picked = [];
    const shuffledUnseen = shuffle(unseen);
    const takeFresh = Math.min(count, shuffledUnseen.length);

    for (let i = 0; i < takeFresh; i++) {
      picked.push(shuffledUnseen[i]);
    }

    if (picked.length < count) {
      const shuffledSeen = shuffle(seen);
      for (const id of shuffledSeen) {
        if (picked.length >= count) break;
        picked.push(id);
      }
    }

    return shuffle(picked);
  }

  function getPoolItems(partKey, poolMode) {
    const all = state.data[partKey].items;
    return poolMode === "mvp" ? all.filter((x) => x.isMvp) : all;
  }

  function getUniqueTopicMap(items) {
    const map = new Map();
    for (const item of items) {
      if (!map.has(item.topicId)) {
        map.set(item.topicId, { topicId: item.topicId, topic: item.topic, group: item.group, items: [] });
      }
      map.get(item.topicId).items.push(item);
    }
    return map;
  }

  function pickQuestionsForTopic(topicId, partKey, poolMode, neededCount) {
    const poolItems = getPoolItems(partKey, poolMode).filter((x) => x.topicId === topicId);
    const chosen = shuffle(poolItems).slice(0, neededCount);
    const chosenIds = new Set(chosen.map((x) => x.id));

    if (chosen.length < neededCount) {
      const fullTopicItems = state.data[partKey].items.filter(
        (x) => x.topicId === topicId && !chosenIds.has(x.id)
      );
      for (const item of shuffle(fullTopicItems)) {
        if (chosen.length >= neededCount) break;
        chosen.push(item);
        chosenIds.add(item.id);
      }
    }

    if (chosen.length < neededCount) {
      const refGroup = chosen[0]?.group || state.data[partKey].items.find((x) => x.topicId === topicId)?.group;
      const groupItems = state.data[partKey].items.filter(
        (x) => x.group === refGroup && !chosenIds.has(x.id)
      );
      for (const item of shuffle(groupItems)) {
        if (chosen.length >= neededCount) break;
        chosen.push(item);
        chosenIds.add(item.id);
      }
    }

    return chosen;
  }

  function generateMockPlan() {
    const poolMode = state.mockPool;
    const cfg = MOCK_CONFIGS[state.mockLength];
    const hist = state.mockHistory[poolMode];

    // 1. Part 1 topics
    const p1Pool = getPoolItems("part1", poolMode);
    const p1TopicMap = getUniqueTopicMap(p1Pool);
    const p1TopicIds = Array.from(p1TopicMap.keys());
    const chosenP1TopicIds = pickFreshIds(p1TopicIds, hist.p1, cfg.p1Topics);

    const p1Topics = chosenP1TopicIds.map((tid) => {
      const meta = p1TopicMap.get(tid);
      const questions = pickQuestionsForTopic(tid, "part1", poolMode, cfg.p1PerTopic);
      return { topicId: tid, topic: meta.topic, questions };
    });
    const p1Questions = p1Topics.flatMap((t) => t.questions);

    // 2. Part 2 cue card
    const p2Pool = getPoolItems("part2", poolMode);
    const p2Ids = p2Pool.map((c) => c.id);
    const [chosenP2Id] = pickFreshIds(p2Ids, hist.p2, 1);
    const p2Card = p2Pool.find((c) => c.id === chosenP2Id) || p2Pool[0];
    const p2TypeName = state.data.part2.types[p2Card.type] || p2Card.type;

    // 3. Part 3 topics (Topic #1 automatically matches Part 2's related topic)
    const p3Pool = getPoolItems("part3", poolMode);
    const p3TopicMap = getUniqueTopicMap(p3Pool);
    const allP3TopicIds = Array.from(p3TopicMap.keys());

    let relatedId = p2Card.relatedP3TopicId;
    if (!p3TopicMap.has(relatedId)) {
      const fallback = state.data.part3.items.find((x) => x.topicId === relatedId);
      if (fallback) {
        p3TopicMap.set(relatedId, {
          topicId: relatedId,
          topic: fallback.topic,
          group: fallback.group,
          items: [fallback]
        });
      } else {
        relatedId = allP3TopicIds[0];
      }
    }

    const otherP3Ids = pickFreshIds(
      allP3TopicIds,
      hist.p3,
      cfg.p3Topics - 1,
      new Set([relatedId])
    );
    const chosenP3TopicIds = [relatedId, ...otherP3Ids];

    const p3Topics = chosenP3TopicIds.map((tid) => {
      const meta = p3TopicMap.get(tid);
      const questions = pickQuestionsForTopic(tid, "part3", poolMode, cfg.p3PerTopic);
      return { topicId: tid, topic: meta.topic, questions };
    });
    const p3Questions = p3Topics.flatMap((t) => t.questions);

    // Seen history is NOT updated here. It only updates when the test is finished.
    state.mockPlan = {
      poolMode,
      lengthId: cfg.id,
      p1Topics,
      p1Questions,
      p2Card,
      p2TypeName,
      p3Topics,
      p3Questions
    };
  }

  function commitCompletedTest(plan) {
    if (!plan) return;
    const poolMode = plan.poolMode;
    const hist = state.mockHistory[poolMode];

    const p1AllCount = getUniqueTopicMap(getPoolItems("part1", poolMode)).size;
    const p2AllCount = getPoolItems("part2", poolMode).length;
    const p3AllCount = getUniqueTopicMap(getPoolItems("part3", poolMode)).size;

    const addUnique = (arr, ids, maxLen) => {
      const set = new Set(arr);
      for (const id of ids) set.add(id);
      const next = Array.from(set);
      return next.length > maxLen ? ids.slice() : next;
    };

    const p1TopicIds = plan.p1Topics.map((t) => t.topicId);
    const p3TopicIds = plan.p3Topics.map((t) => t.topicId);

    hist.p1 = hist.p1.length >= p1AllCount ? p1TopicIds.slice() : addUnique(hist.p1, p1TopicIds, p1AllCount);
    hist.p2 = hist.p2.length >= p2AllCount ? [plan.p2Card.id] : addUnique(hist.p2, [plan.p2Card.id], p2AllCount);
    hist.p3 = hist.p3.length >= p3AllCount ? p3TopicIds.slice() : addUnique(hist.p3, p3TopicIds, p3AllCount);

    saveMockHistory();
  }

  function getMockSeenStats(poolMode) {
    const hist = state.mockHistory[poolMode];
    const p1Valid = new Set(getUniqueTopicMap(getPoolItems("part1", poolMode)).keys());
    const p2Valid = new Set(getPoolItems("part2", poolMode).map((c) => c.id));
    const p3Valid = new Set(getUniqueTopicMap(getPoolItems("part3", poolMode)).keys());

    return {
      p1Seen: hist.p1.filter((id) => p1Valid.has(id)).length,
      p1Total: p1Valid.size,
      p2Seen: hist.p2.filter((id) => p2Valid.has(id)).length,
      p2Total: p2Valid.size,
      p3Seen: hist.p3.filter((id) => p3Valid.has(id)).length,
      p3Total: p3Valid.size
    };
  }

  // =========================================================
  // SIDEBAR & GLOBAL COUNTS
  // =========================================================
  function updateSidebarStats() {
    const practicedCount = Object.values(state.notes).filter(
      (n) => (n?.lang || "").trim() || (n?.ideas || "").trim()
    ).length;

    let audioCount = 0;
    for (const list of Object.values(state.recordingsMeta)) {
      audioCount += list.length;
    }
    audioCount += state.mockPastTests.length;

    els.practicedPill.textContent = `${practicedCount} practiced`;
    els.audioPill.textContent = `${audioCount} recordings`;

    if (state.data) {
      const c = state.data.meta.counts;
      const totalAll = c.p1All + c.p2All + c.p3All;
      els.total.textContent = `${totalAll.toLocaleString()} prompts`;
    }
  }

  function renderPartTabs() {
    const tabs = [
      { id: "part1", label: "Part 1" },
      { id: "part2", label: "Part 2" },
      { id: "part3", label: "Part 3" },
      { id: "mock", label: "Practice Test" }
    ];

    els.partNav.innerHTML = tabs
      .map((t) => {
        const active = state.activeTab === t.id ? " active" : "";
        return `<button type="button" class="part-tab${active}" data-tab="${t.id}">${t.label}</button>`;
      })
      .join("");
  }

  function renderThemeNav() {
    const isMock = state.activeTab === "mock";
    els.themesLabel.hidden = isMock;
    els.nav.hidden = isMock;
    els.searchWrap.hidden = isMock;
    if (isMock || !state.data) return;

    const partKey = state.activeTab;
    const mode = state.bankMode[partKey];
    const items = getPoolItems(partKey, mode);
    const groups = state.data[partKey].groups;
    const currentGroup = state.selectedGroup[partKey];

    const countByGroup = {};
    for (const item of items) {
      countByGroup[item.group] = (countByGroup[item.group] || 0) + 1;
    }

    const html = [
      `<button type="button" class="duo-nav-item${currentGroup === "ALL" ? " active" : ""}" data-group="ALL">
        <span>All Themes</span>
        <span class="nav-count">${items.length}</span>
      </button>`
    ];

    for (const g of groups) {
      const cnt = countByGroup[g.id] || 0;
      html.push(
        `<button type="button" class="duo-nav-item${currentGroup === g.id ? " active" : ""}" data-group="${g.id}">
          <span>${escapeHtml(g.name)}</span>
          <span class="nav-count">${cnt}</span>
        </button>`
      );
    }

    els.nav.innerHTML = html.join("");
  }

  // =========================================================
  // RENDER QUESTION BANK (PART 1, PART 2, PART 3)
  // =========================================================
  function getBankTitle(partKey, mode) {
    const partLabel =
      partKey === "part1" ? "Speaking Part 1" : partKey === "part2" ? "Speaking Part 2" : "Speaking Part 3";
    const bankLabel = mode === "mvp" ? "Shortened Bank" : "Complete Bank";
    return `${partLabel} ${bankLabel}`;
  }

  function filterBankItems(partKey) {
    const mode = state.bankMode[partKey];
    const group = state.selectedGroup[partKey];
    const tier = state.tierFilter[partKey];
    const type = state.typeFilter[partKey];
    const q = state.searchQuery.trim().toLowerCase();

    return getPoolItems(partKey, mode).filter((item) => {
      if (group !== "ALL" && item.group !== group) return false;
      if (tier !== "all") {
        const meta = REASON_META[item.reason];
        if (!meta || meta.key !== tier) return false;
      }
      if (type !== "ALL" && item.type !== type) return false;
      if (q) {
        const note = state.notes[item.id] || {};
        const haystack = [
          item.id,
          item.topic || "",
          item.title || "",
          item.text || "",
          item.prompts || "",
          note.lang || "",
          note.ideas || ""
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function renderBank() {
    const partKey = state.activeTab;
    const mode = state.bankMode[partKey];
    const tier = state.tierFilter[partKey];
    const type = state.typeFilter[partKey];
    const typesMap = state.data[partKey].types;
    const items = filterBankItems(partKey);

    const groupObj =
      state.selectedGroup[partKey] === "ALL"
        ? null
        : state.data[partKey].groups.find((g) => g.id === state.selectedGroup[partKey]);

    const subText = groupObj
      ? `${groupObj.name} (${items.length} shown)`
      : `${items.length} ${partKey === "part2" ? "cue cards" : "questions"} shown`;

    const typeOptions = [
      `<option value="ALL">${partKey === "part2" ? "All card types" : "All question types"}</option>`,
      ...Object.entries(typesMap).map(
        ([code, label]) =>
          `<option value="${code}"${type === code ? " selected" : ""}>${escapeHtml(label)}</option>`
      )
    ].join("");

    const headerHtml = `
      <div class="heading">
        <h1>${escapeHtml(getBankTitle(partKey, mode))}</h1>
        <p class="desc">${escapeHtml(subText)}</p>
      </div>

      <div class="bar">
        <div class="bar-group">
          <div class="segmented" role="group" aria-label="Bank version">
            <button type="button" class="${mode === "all" ? "active" : ""}" data-bank-mode="all">All</button>
            <button type="button" class="${mode === "mvp" ? "active" : ""}" data-bank-mode="mvp">MVP</button>
          </div>

          <div class="tier-group" role="group" aria-label="Filter by priority">
            <button type="button" class="tier-btn tier-all${tier === "all" ? " is-selected" : ""}" data-tier="all">All</button>
            <button type="button" class="tier-btn tier-core${tier === "core" ? " is-selected" : ""}" data-tier="core">Core</button>
            <button type="button" class="tier-btn tier-unique${tier === "unique" ? " is-selected" : ""}" data-tier="unique">Unique</button>
            <button type="button" class="tier-btn tier-rare${tier === "rare" ? " is-selected" : ""}" data-tier="rare">Rare</button>
          </div>
        </div>

        <div class="bar-group">
          <select id="type-filter" class="type-select" aria-label="Filter by type">
            ${typeOptions}
          </select>
        </div>
      </div>
    `;

    if (!items.length) {
      els.main.innerHTML = `${headerHtml}<div class="empty">No matching questions found. Try clearing a filter or search term.</div>`;
      return;
    }

    const bodyHtml =
      partKey === "part2"
        ? renderPart2Cards(items)
        : renderGroupedTopicSections(partKey, items);

    els.main.innerHTML = headerHtml + bodyHtml;
  }

  function renderGroupedTopicSections(partKey, items) {
    const byTopic = new Map();
    for (const item of items) {
      if (!byTopic.has(item.topicId)) {
        byTopic.set(item.topicId, { topicId: item.topicId, topic: item.topic, items: [] });
      }
      byTopic.get(item.topicId).items.push(item);
    }

    const q = state.searchQuery.trim();
    const sections = [];
    let idx = 0;

    for (const group of byTopic.values()) {
      const openAttr = idx < 2 || q ? " open" : "";
      idx++;
      const cardsHtml = group.items.map((item) => renderQuestionCard(partKey, item, q)).join("");

      sections.push(`
        <details class="section"${openAttr}>
          <summary>
            <span class="pill pill-topic">${escapeHtml(group.topic)}</span>
            <span class="s-sub">${group.items.length} ${group.items.length === 1 ? "question" : "questions"}</span>
          </summary>
          <div class="section-body">${cardsHtml}</div>
        </details>
      `);
    }

    return sections.join("");
  }

  function renderPart2Cards(items) {
    const q = state.searchQuery.trim();
    return `<div class="p2-grid">${items.map((item) => renderPart2Card(item, q)).join("")}</div>`;
  }

  function renderQuestionCard(partKey, item, q) {
    const isOpen = state.openCards.has(item.id);
    const typeLabel = state.data[partKey].types[item.type] || item.type;
    const typeColor = getTypeColorClass(partKey, item.type);
    const reason = REASON_META[item.reason] || REASON_META.U;
    const recs = state.recordingsMeta[item.id] || [];
    const note = state.notes[item.id] || { lang: "", ideas: "" };
    const hasSaved = Boolean((note.lang || "").trim() || (note.ideas || "").trim() || recs.length);

    return `
      <article class="q-card${isOpen ? " is-open" : ""}" data-card-id="${item.id}">
        <div class="q-head">
          <div class="q-text-wrap">
            <div class="q-text">${highlightText(item.text, q)}</div>
            <div class="q-badges">
              <span class="q-id">${escapeHtml(item.id)}</span>
              <div class="q-badges">
              <span class="pill ${typeColor}">${escapeHtml(typeLabel)}</span>
              <span class="pill ${reason.tierClass}">${reason.label}</span>
              ${item.isMvp ? `<span class="pill pill-mvp">MVP</span>` : ""}
              ${recs.length ? `<span class="pill tier-core">${recs.length} audio</span>` : ""}
          </div>

          <button type="button" class="q-toggle-btn${hasSaved ? " has-notes" : ""}" data-toggle-card="${item.id}">
            ${isOpen ? "Hide" : "Notes"}
          </button>
        </div>

        ${isOpen ? renderPracticeDrawer(item.id, note, recs) : ""}
      </article>
    `;
  }

  function renderPart2Card(item, q) {
    const isOpen = state.openCards.has(item.id);
    const typeLabel = state.data.part2.types[item.type] || item.type;
    const typeColor = getTypeColorClass("part2", item.type);
    const reason = REASON_META[item.reason] || REASON_META.U;
    const recs = state.recordingsMeta[item.id] || [];
    const note = state.notes[item.id] || { lang: "", ideas: "" };
    const hasSaved = Boolean((note.lang || "").trim() || (note.ideas || "").trim() || recs.length);

    const promptLines = (item.prompts || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `<li>${highlightText(line.replace(/^[•→\-]\s*/, ""), q)}</li>`)
      .join("");

    return `
      <article class="q-card p2-card${isOpen ? " is-open" : ""}" data-card-id="${item.id}">
        <div class="q-head">
          <div class="q-text-wrap">
            <div class="q-text p2-title">${highlightText(item.title, q)}</div>
            <div class="p2-say-label">You should say:</div>
            <ul class="p2-bullets">${promptLines}</ul>
            <div class="q-badges">
              <span class="q-id">${escapeHtml(item.id)}</span>
              <span class="pill ${typeColor}">${escapeHtml(typeLabel)}</span>
              <span class="pill ${reason.tierClass}">${reason.label}</span>
              ${item.isMvp ? `<span class="pill pill-mvp">MVP</span>` : ""}
              ${recs.length ? `<span class="pill tier-core">${recs.length} audio</span>` : ""}
            </div>
          </div>

          <button type="button" class="q-toggle-btn${hasSaved ? " has-notes" : ""}" data-toggle-card="${item.id}">
            ${isOpen ? "Hide" : "Notes"}
          </button>
        </div>

        ${isOpen ? renderPracticeDrawer(item.id, note, recs) : ""}
      </article>
    `;
  }

  function renderPracticeDrawer(itemId, note, recs) {
    const isRecHere = state.activeRecordingItemId === itemId;

    const takesHtml = recs.length
      ? recs
          .map((r, idx) => {
            const url = getAudioUrl(r);
            return `
              <div class="take-row">
                <div class="take-meta">
                  <span class="take-name">Take ${recs.length - idx}</span>
                  <span class="take-date">${formatDate(r.createdAt)} (${formatDuration(r.durationSec)})</span>
                </div>
                <audio class="take-player" controls src="${url}"></audio>
                <div class="take-btns">
                  <a class="btn-link" href="${url}" download="${escapeHtml(itemId)}_take_${recs.length - idx}.webm">Download</a>
                  <button type="button" class="btn-subtle" data-del-take="${r.id}" data-item-id="${itemId}">Delete</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="takes-empty">No recordings yet. Tap Record whenever you want to practice out loud.</div>`;

    return `
      <div class="practice-drawer">
        <div class="notes-grid">
          <div class="note-box lang-box">
            <div class="note-box-header">
              <span class="note-label">Vocabulary &amp; Phrases</span>
              <span class="note-hint">Auto-saved</span>
            </div>
            <textarea class="note-textarea" data-note-id="${itemId}" data-note-field="lang" placeholder="Useful collocations, idioms, or sentence starters...">${escapeHtml(note.lang || "")}</textarea>
          </div>

          <div class="note-box ideas-box">
            <div class="note-box-header">
              <span class="note-label">Notes &amp; Ideas</span>
              <span class="note-hint">Auto-saved</span>
            </div>
            <textarea class="note-textarea" data-note-id="${itemId}" data-note-field="ideas" placeholder="Bullet points, personal examples, or story structure...">${escapeHtml(note.ideas || "")}</textarea>
          </div>
        </div>

        <div class="audio-studio">
          <div class="audio-controls-row">
            <div class="audio-title-wrap">
              <span class="audio-title">Voice Practice</span>
              ${isRecHere ? `<span class="rec-timer"><span class="rec-dot"></span><span id="live-rec-time">0:00</span></span>` : ""}
            </div>
            <div class="rec-actions">
              <button type="button" class="${isRecHere ? "btn-recording" : "primary"}" data-rec-toggle="${itemId}">
                ${isRecHere ? "Stop Recording" : "Record Answer"}
              </button>
            </div>
          </div>
          <div class="takes-list">${takesHtml}</div>
        </div>
      </div>
    `;
  }

  // =========================================================
  // PER-QUESTION VOICE RECORDER
  // =========================================================
  async function toggleCardRecording(itemId) {
    if (state.activeRecordingItemId === itemId && state.activeRecorder) {
      state.activeRecorder.stop();
      return;
    }

    if (state.activeRecorder) {
      showToast("Please stop your current recording first.", "error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      const recorder = new MediaRecorder(stream);

      state.activeRecorder = recorder;
      state.activeRecordingItemId = itemId;
      state.recStartedAt = Date.now();

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        clearInterval(state.recTimerInterval);
        stream.getTracks().forEach((t) => t.stop());
        const durationSec = (Date.now() - state.recStartedAt) / 1000;
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });

        const record = {
          id: `${itemId}_${Date.now()}`,
          itemId,
          createdAt: Date.now(),
          durationSec,
          mimeType: blob.type,
          blob
        };

        await dbPut(REC_STORE, record);
        if (!state.recordingsMeta[itemId]) state.recordingsMeta[itemId] = [];
        state.recordingsMeta[itemId].unshift(record);

        state.activeRecorder = null;
        state.activeRecordingItemId = null;
        updateSidebarStats();
        renderCurrentView();
        showToast("Recording saved!", "success");
      };

      recorder.start();
      renderCurrentView();

      state.recTimerInterval = setInterval(() => {
        const el = document.getElementById("live-rec-time");
        if (el) el.textContent = formatDuration((Date.now() - state.recStartedAt) / 1000);
      }, 500);
    } catch {
      showToast("Microphone access was blocked. Please allow mic permission.", "error");
    }
  }

  // =========================================================
  // PRACTICE TEST: SETUP, ACTIVE EXAM & RESULTS
  // =========================================================
  function renderMockView() {
    if (!state.mockPlan) generateMockPlan();

    const phase = state.exam.phase;
    if (phase === "idle") {
      renderMockSetup();
    } else if (phase === "done") {
      renderMockDone();
    } else {
      renderMockActive();
    }
  }

  function renderMockSetup() {
    const cfg = MOCK_CONFIGS[state.mockLength];
    const plan = state.mockPlan;
    const stats = getMockSeenStats(state.mockPool);
    const p1TotalQs = cfg.p1Topics * cfg.p1PerTopic;
    const p3TotalQs = cfg.p3Topics * cfg.p3PerTopic;

    const p1List = plan.p1Topics
      .map((t) => `<li>${escapeHtml(t.topic)}</li>`)
      .join("");

    const p3List = plan.p3Topics
      .map((t) => `<li>${escapeHtml(t.topic)}</li>`)
      .join("");

    const pastHtml = state.mockPastTests.length
      ? `
        <section class="mock-history-box">
          <h2 class="mock-sub-heading">Saved Mock Test Recordings</h2>
          <div class="takes-list">
            ${state.mockPastTests
              .map((rec, idx) => {
                const url = getAudioUrl(rec);
                return `
                  <div class="take-row">
                    <div class="take-meta">
                      <span class="take-name">Mock Test #${state.mockPastTests.length - idx} (${escapeHtml(rec.lengthLabel || "Test")})</span>
                      <span class="take-date">${formatDate(rec.createdAt)} (${formatDuration(rec.durationSec)})</span>
                    </div>
                    <audio class="take-player" controls src="${url}"></audio>
                    <div class="take-btns">
                      <a class="btn-link" href="${url}" download="mandy_mock_test_${state.mockPastTests.length - idx}.webm">Download</a>
                      <button type="button" class="btn-subtle" data-del-mock="${rec.id}">Delete</button>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </section>
      `
      : "";

    els.main.innerHTML = `
      <div class="mock-shell">
        <section class="mock-intro-box">
          <h1>Practice Test</h1>
          <p class="mock-greeting">Hi! This is a timed mock test with continuous audio recording.</p>

          <div class="mock-format-grid">
            <div class="mock-format-item">
              <div class="mock-format-title">Part 1</div>
              <div class="mock-format-desc">${p1TotalQs} questions from ${cfg.p1Topics} topics (${cfg.p1PerTopic} each, 25s per question)</div>
            </div>
            <div class="mock-format-item">
              <div class="mock-format-title">Part 2</div>
              <div class="mock-format-desc">1 cue card (1 min for notes, then 2 min to speak)</div>
            </div>
            <div class="mock-format-item">
              <div class="mock-format-title">Part 3</div>
              <div class="mock-format-desc">${p3TotalQs} questions from ${cfg.p3Topics} topics (${cfg.p3PerTopic} each, 45s per question)</div>
            </div>
          </div>

          <div class="mock-controls-row">
            <div class="mock-control-group">
              <span class="control-label">Question Pool</span>
              <div class="segmented">
                <button type="button" class="${state.mockPool === "mvp" ? "active" : ""}" data-mock-pool="mvp">MVP</button>
                <button type="button" class="${state.mockPool === "all" ? "active" : ""}" data-mock-pool="all">All</button>
              </div>
            </div>

            <div class="mock-control-group">
              <span class="control-label">Test Length</span>
              <div class="segmented">
                <button type="button" class="${state.mockLength === "short" ? "active" : ""}" data-mock-length="short">Short (~11 min)</button>
                <button type="button" class="${state.mockLength === "long" ? "active" : ""}" data-mock-length="long">Long (~14 min)</button>
              </div>
            </div>
          </div>

          <div class="mock-cta-row">
            <button type="button" id="btn-mix-test" class="btn-beige">Mix Topics</button>
            <button type="button" id="btn-start-test" class="primary">Start Test</button>
          </div>
        </section>

        <section class="mock-progress-strip">
          <div class="mock-progress-items">
            <span class="pill tier-core">Part 1: ${stats.p1Seen}/${stats.p1Total} topics</span>
            <span class="pill tier-unique">Part 2: ${stats.p2Seen}/${stats.p2Total} cards</span>
            <span class="pill tier-rare">Part 3: ${stats.p3Seen}/${stats.p3Total} topics</span>
          </div>
          <button type="button" id="btn-reset-history" class="btn-subtle">Reset Progress</button>
        </section>

        <section class="mock-preview-grid">
          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 1 Topics</div>
            <ul class="mock-topic-list">${p1List}</ul>
          </div>

          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 2 Card Type</div>
            <div class="mock-p2-type-wrap">
              <span class="pill ${getTypeColorClass("part2", plan.p2Card.type)}">${escapeHtml(plan.p2TypeName)}</span>
            </div>
          </div>

          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 3 Topics</div>
            <ul class="mock-topic-list">${p3List}</ul>
          </div>
        </section>

        ${pastHtml}
      </div>
    `;
  }

  async function startMockTest() {
    if (!state.mockPlan) generateMockPlan();

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      showToast("Microphone permission is needed for the mock test.", "error");
      return;
    }

    const chunks = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    state.exam.stream = stream;
    state.exam.recorder = recorder;
    state.exam.chunks = chunks;
    state.exam.startedAt = Date.now();
    state.exam.notesText = "";
    state.exam.lastResult = null;
    state.exam.finishing = false;

    recorder.start();
    enterExamPhase("p1_intro", 0);
  }

  function enterExamPhase(phase, qIndex = 0) {
    clearInterval(state.exam.timerId);
    state.exam.phase = phase;
    state.exam.qIndex = qIndex;

    let dur = 10;
    if (phase === "p1_intro") dur = TIMERS.introSec;
    else if (phase === "p1_q") dur = TIMERS.p1QuestionSec;
    else if (phase === "p2_intro") dur = TIMERS.introSec;
    else if (phase === "p2_prep") dur = TIMERS.p2PrepSec;
    else if (phase === "p2_speak_intro") dur = TIMERS.p2SpeakIntroSec;
    else if (phase === "p2_speak") dur = TIMERS.p2SpeakSec;
    else if (phase === "p3_intro") dur = TIMERS.introSec;
    else if (phase === "p3_q") dur = TIMERS.p3QuestionSec;

    state.exam.remainingSec = dur;
    state.exam.totalPhaseSec = dur;
    renderMockActive();

    state.exam.timerId = setInterval(() => {
      state.exam.remainingSec -= 1;
      if (state.exam.remainingSec <= 0) {
        advanceExamPhase();
      } else {
        updateExamTimerDom();
      }
    }, 1000);
  }

  function advanceExamPhase() {
    clearInterval(state.exam.timerId);
    const plan = state.mockPlan;
    const { phase, qIndex } = state.exam;

    if (phase === "p1_intro") {
      enterExamPhase("p1_q", 0);
    } else if (phase === "p1_q") {
      if (qIndex + 1 < plan.p1Questions.length) {
        enterExamPhase("p1_q", qIndex + 1);
      } else {
        enterExamPhase("p2_intro", 0);
      }
    } else if (phase === "p2_intro") {
      enterExamPhase("p2_prep", 0);
    } else if (phase === "p2_prep") {
      enterExamPhase("p2_speak_intro", 0);
    } else if (phase === "p2_speak_intro") {
      enterExamPhase("p2_speak", 0);
    } else if (phase === "p2_speak") {
      enterExamPhase("p3_intro", 0);
    } else if (phase === "p3_intro") {
      enterExamPhase("p3_q", 0);
    } else if (phase === "p3_q") {
      if (qIndex + 1 < plan.p3Questions.length) {
        enterExamPhase("p3_q", qIndex + 1);
      } else {
        finishMockTest(true);
      }
    }
  }

  function finishMockTest(shouldSaveAndCount) {
    if (state.exam.finishing) return;
    state.exam.finishing = true;
    clearInterval(state.exam.timerId);

    const plan = state.mockPlan;
    const notesSnapshot = state.exam.notesText;
    const durationSec = (Date.now() - state.exam.startedAt) / 1000;
    const recorder = state.exam.recorder;
    const stream = state.exam.stream;

    const finalize = async (blob) => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      state.exam.recorder = null;
      state.exam.stream = null;

      if (!shouldSaveAndCount) {
        state.exam.phase = "idle";
        state.exam.finishing = false;
        renderMockView();
        showToast("Mock test canceled.");
        return;
      }

      // Count seen topics/cards ONLY when the test is finished
      commitCompletedTest(plan);

      const record = {
        id: `mock_${Date.now()}`,
        createdAt: Date.now(),
        durationSec,
        lengthLabel: MOCK_CONFIGS[plan.lengthId].label,
        poolMode: plan.poolMode,
        mimeType: blob.type,
        blob
      };

      await dbPut(MOCK_STORE, record);
      state.mockPastTests.unshift(record);
      updateSidebarStats();

      state.exam.lastResult = {
        record,
        plan,
        notesText: notesSnapshot
      };
      state.exam.phase = "done";
      state.exam.finishing = false;
      renderMockDone();
      showToast("Mock test finished and recording saved!", "success");
    };

    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = () => {
        const blob = new Blob(state.exam.chunks, {
          type: recorder.mimeType || "audio/webm"
        });
        finalize(blob);
      };
      recorder.stop();
    } else {
      const blob = new Blob(state.exam.chunks, { type: "audio/webm" });
      finalize(blob);
    }
  }

  function updateExamTimerDom() {
    const timeEl = document.getElementById("exam-timer-val");
    const barEl = document.getElementById("exam-progress-fill");
    const introNumEl = document.getElementById("exam-intro-count");

    if (timeEl) timeEl.textContent = formatDuration(state.exam.remainingSec);
    if (introNumEl) introNumEl.textContent = String(state.exam.remainingSec);
    if (barEl && state.exam.totalPhaseSec > 0) {
      const pct = Math.max(0, Math.min(100, (state.exam.remainingSec / state.exam.totalPhaseSec) * 100));
      barEl.style.width = `${pct}%`;
    }
  }

  function renderMockActive() {
    const plan = state.mockPlan;
    const { phase, qIndex, remainingSec, totalPhaseSec } = state.exam;
    const pct = totalPhaseSec > 0 ? (remainingSec / totalPhaseSec) * 100 : 100;

    let partHeader = "";
    let stageHtml = "";

    if (phase === "p1_intro") {
      partHeader = "Speaking Part 1";
      stageHtml = `
        <div class="exam-intro-card">
          <div class="exam-intro-eyebrow">Part 1 Introduction</div>
          <h2 class="exam-intro-text">Welcome to Mandy's IELTS Speaking mock test! Take a deep breath and get comfortable. We will begin with Part 1 in a moment.</h2>
          <div class="exam-intro-countdown">Starting in <span id="exam-intro-count">${remainingSec}</span>s</div>
        </div>
      `;
    } else if (phase === "p1_q") {
      const q = plan.p1Questions[qIndex];
      partHeader = `Speaking Part 1 · Question ${qIndex + 1} of ${plan.p1Questions.length}`;
      stageHtml = `
        <div class="exam-question-card">
          <div class="exam-question-text">${escapeHtml(q.text)}</div>
        </div>
      `;
    } else if (phase === "p2_intro") {
      partHeader = "Speaking Part 2";
      stageHtml = `
        <div class="exam-intro-card">
          <div class="exam-intro-eyebrow">Part 2 Introduction</div>
          <h2 class="exam-intro-text">Great job on Part 1! Now let's move on to Part 2. Here is your topic, and you will have 1 minute to take notes.</h2>
          <div class="exam-topic-reveal">${escapeHtml(plan.p2Card.title)}</div>
          <div class="exam-intro-countdown">Note-taking begins in <span id="exam-intro-count">${remainingSec}</span>s</div>
        </div>
      `;
    } else if (phase === "p2_prep" || phase === "p2_speak") {
      partHeader =
        phase === "p2_prep"
          ? "Speaking Part 2 · Prep Time (1 min)"
          : "Speaking Part 2 · Speaking Time (2 min)";

      const promptLines = (plan.p2Card.prompts || "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `<li>${escapeHtml(line.replace(/^[•→\-]\s*/, ""))}</li>`)
        .join("");

      stageHtml = `
        <div class="exam-p2-split">
          <div class="exam-p2-card">
            <div class="exam-p2-label">Cue Card</div>
            <h2 class="exam-p2-title">${escapeHtml(plan.p2Card.title)}</h2>
            <div class="p2-say-label">You should say:</div>
            <ul class="p2-bullets">${promptLines}</ul>
          </div>

          <div class="exam-p2-notes">
            <div class="exam-p2-label">Notes</div>
            <textarea id="exam-p2-textarea" class="exam-notes-textarea" placeholder="Jot down keywords, ideas, or short bullet points here...">${escapeHtml(state.exam.notesText)}</textarea>
          </div>
        </div>
      `;
    } else if (phase === "p2_speak_intro") {
      partHeader = "Speaking Part 2";
      stageHtml = `
        <div class="exam-intro-card">
          <div class="exam-intro-eyebrow">Time to Speak</div>
          <h2 class="exam-intro-text">Time is up for notes! You have 2 minutes to speak now. Take a breath and start whenever you are ready.</h2>
          <div class="exam-intro-countdown">Starting in <span id="exam-intro-count">${remainingSec}</span>s</div>
        </div>
      `;
    } else if (phase === "p3_intro") {
      partHeader = "Speaking Part 3";
      stageHtml = `
        <div class="exam-intro-card">
          <div class="exam-intro-eyebrow">Part 3 Introduction</div>
          <h2 class="exam-intro-text">Well done on Part 2! Now let's move on to Part 3, where we will explore a few broader questions together.</h2>
          <div class="exam-intro-countdown">Starting in <span id="exam-intro-count">${remainingSec}</span>s</div>
        </div>
      `;
    } else if (phase === "p3_q") {
      const q = plan.p3Questions[qIndex];
      partHeader = `Speaking Part 3 · Question ${qIndex + 1} of ${plan.p3Questions.length}`;
      stageHtml = `
        <div class="exam-question-card">
          <div class="exam-question-text">${escapeHtml(q.text)}</div>
        </div>
      `;
    }

    els.main.innerHTML = `
      <div class="exam-shell">
        <div class="exam-topbar">
          <div class="exam-part-title">${escapeHtml(partHeader)}</div>

          <div class="exam-topbar-right">
            <span class="exam-rec-pill"><span class="exam-rec-dot"></span>Recording</span>
            <span class="exam-timer-pill" id="exam-timer-val">${formatDuration(remainingSec)}</span>
            <button type="button" id="btn-finish-exam" class="primary">Finish Test</button>
            <button type="button" id="btn-cancel-exam" class="btn-subtle">Cancel</button>
          </div>
        </div>

        <div class="exam-progress-track">
          <div class="exam-progress-fill" id="exam-progress-fill" style="width: ${pct}%"></div>
        </div>

        <div class="exam-stage">${stageHtml}</div>
      </div>
    `;
  }

  function renderMockDone() {
    const res = state.exam.lastResult;
    if (!res) {
      state.exam.phase = "idle";
      renderMockSetup();
      return;
    }

    const url = getAudioUrl(res.record);
    const { plan, notesText } = res;

    const p1Html = plan.p1Questions
      .map((q, i) => `<li><strong>Q${i + 1}:</strong> ${escapeHtml(q.text)}</li>`)
      .join("");
    const p3Html = plan.p3Questions
      .map((q, i) => `<li><strong>Q${i + 1}:</strong> ${escapeHtml(q.text)}</li>`)
      .join("");

    els.main.innerHTML = `
      <div class="mock-shell">
        <section class="mock-intro-box">
          <h1>Mock Test Complete!</h1>
          <p class="mock-greeting">Nice work finishing your test. Your continuous audio recording is ready below, and your progress has been updated.</p>

          <div class="done-audio-row">
            <audio class="take-player" controls src="${url}"></audio>
            <a class="btn-link" href="${url}" download="mandy_mock_test.webm">Download Audio</a>
          </div>

          <div class="mock-cta-row">
            <button type="button" id="btn-new-mock" class="primary">Mix New Test</button>
            <button type="button" id="btn-back-setup" class="btn-beige">Back to Practice Test</button>
          </div>
        </section>

        <section class="done-review-grid">
          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 1 Questions</div>
            <ul class="done-q-list">${p1Html}</ul>
          </div>

          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 2 Topic &amp; Notes</div>
            <p class="done-p2-title">${escapeHtml(plan.p2Card.title)}</p>
            <div class="done-notes-box">${notesText.trim() ? escapeHtml(notesText) : "No notes taken."}</div>
          </div>

          <div class="mock-preview-card">
            <div class="mock-preview-head">Part 3 Questions</div>
            <ul class="done-q-list">${p3Html}</ul>
          </div>
        </section>
      </div>
    `;
  }

  // =========================================================
  // RENDER DISPATCHER
  // =========================================================
  function renderCurrentView() {
    renderPartTabs();
    renderThemeNav();
    if (state.activeTab === "mock") {
      renderMockView();
    } else {
      renderBank();
    }
  }

  // =========================================================
  // EXPORT & IMPORT NOTES
  // =========================================================
  function exportNotes() {
    const payload = {
      exportedAt: new Date().toISOString(),
      notes: state.notes,
      mockHistory: state.mockHistory
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mandy_ielts_speaking_backup.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup exported!", "success");
  }

  function importNotes(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (parsed.notes && typeof parsed.notes === "object") {
          state.notes = { ...state.notes, ...parsed.notes };
          saveNotes();
        } else if (typeof parsed === "object" && !Array.isArray(parsed)) {
          state.notes = { ...state.notes, ...parsed };
          saveNotes();
        }
        if (parsed.mockHistory) {
          state.mockHistory = parsed.mockHistory;
          saveMockHistory();
        }
        updateSidebarStats();
        renderCurrentView();
        showToast("Notes imported!", "success");
      } catch {
        showToast("Invalid JSON backup file.", "error");
      }
    };
    reader.readAsText(file);
  }

  // =========================================================
  // EVENT LISTENERS
  // =========================================================
  els.partNav.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    if (state.exam.phase !== "idle" && state.exam.phase !== "done") {
      showToast("Finish or cancel the active test first.", "error");
      return;
    }
    state.activeTab = btn.dataset.tab;
    renderCurrentView();
  });

  els.nav.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-group]");
    if (!btn) return;
    state.selectedGroup[state.activeTab] = btn.dataset.group;
    renderCurrentView();
  });

  els.search.addEventListener("input", () => {
    state.searchQuery = els.search.value;
    if (state.activeTab !== "mock") renderBank();
  });

  els.btnExport.addEventListener("click", exportNotes);
  els.btnImport.addEventListener("click", () => els.importFile.click());
  els.importFile.addEventListener("change", () => {
    if (els.importFile.files?.[0]) {
      importNotes(els.importFile.files[0]);
      els.importFile.value = "";
    }
  });

  els.main.addEventListener("click", async (e) => {
    const target = e.target;

    const modeBtn = target.closest("[data-bank-mode]");
    if (modeBtn) {
      state.bankMode[state.activeTab] = modeBtn.dataset.bankMode;
      renderCurrentView();
      return;
    }

    const tierBtn = target.closest("[data-tier]");
    if (tierBtn) {
      state.tierFilter[state.activeTab] = tierBtn.dataset.tier;
      renderBank();
      return;
    }

    const toggleBtn = target.closest("[data-toggle-card]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleCard;
      if (state.openCards.has(id)) state.openCards.delete(id);
      else state.openCards.add(id);
      renderBank();
      return;
    }

    const recBtn = target.closest("[data-rec-toggle]");
    if (recBtn) {
      await toggleCardRecording(recBtn.dataset.recToggle);
      return;
    }

    const delTakeBtn = target.closest("[data-del-take]");
    if (delTakeBtn) {
      const recId = delTakeBtn.dataset.delTake;
      const itemId = delTakeBtn.dataset.itemId;
      await dbDelete(REC_STORE, recId);
      state.recordingsMeta[itemId] = (state.recordingsMeta[itemId] || []).filter((r) => r.id !== recId);
      updateSidebarStats();
      renderBank();
      showToast("Recording deleted.");
      return;
    }

    const delMockBtn = target.closest("[data-del-mock]");
    if (delMockBtn) {
      const id = delMockBtn.dataset.delMock;
      await dbDelete(MOCK_STORE, id);
      state.mockPastTests = state.mockPastTests.filter((m) => m.id !== id);
      updateSidebarStats();
      renderMockSetup();
      showToast("Mock test recording deleted.");
      return;
    }

    const mockPoolBtn = target.closest("[data-mock-pool]");
    if (mockPoolBtn) {
      state.mockPool = mockPoolBtn.dataset.mockPool;
      generateMockPlan();
      renderMockSetup();
      return;
    }

    const mockLenBtn = target.closest("[data-mock-length]");
    if (mockLenBtn) {
      state.mockLength = mockLenBtn.dataset.mockLength;
      generateMockPlan();
      renderMockSetup();
      return;
    }

    if (target.closest("#btn-mix-test")) {
      generateMockPlan();
      renderMockSetup();
      showToast("Mixed a fresh set of topics!");
      return;
    }

    if (target.closest("#btn-start-test")) {
      await startMockTest();
      return;
    }

    if (target.closest("#btn-reset-history")) {
      state.mockHistory[state.mockPool] = { p1: [], p2: [], p3: [] };
      saveMockHistory();
      generateMockPlan();
      renderMockSetup();
      showToast("Practice test progress reset.");
      return;
    }

    if (target.closest("#btn-finish-exam")) {
      finishMockTest(true);
      return;
    }

    if (target.closest("#btn-cancel-exam")) {
      finishMockTest(false);
      return;
    }

    if (target.closest("#btn-new-mock")) {
      state.exam.phase = "idle";
      generateMockPlan();
      renderMockSetup();
      return;
    }

    if (target.closest("#btn-back-setup")) {
      state.exam.phase = "idle";
      renderMockSetup();
      return;
    }
  });

  els.main.addEventListener("change", (e) => {
    if (e.target.id === "type-filter") {
      state.typeFilter[state.activeTab] = e.target.value;
      renderBank();
    }
  });

  els.main.addEventListener("input", (e) => {
    const ta = e.target.closest("[data-note-id]");
    if (ta) {
      const id = ta.dataset.noteId;
      const field = ta.dataset.noteField;
      if (!state.notes[id]) state.notes[id] = { lang: "", ideas: "" };
      state.notes[id][field] = ta.value;
      saveNotes();
      updateSidebarStats();
      return;
    }

    if (e.target.id === "exam-p2-textarea") {
      state.exam.notesText = e.target.value;
    }
  });

  // =========================================================
  // INIT
  // =========================================================
  async function init() {
    try {
      const res = await fetch(DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();
      await loadAllRecordings();
      updateSidebarStats();
      renderCurrentView();
    } catch (err) {
      els.total.textContent = "Failed to load";
      els.main.innerHTML = `
        <div class="empty">
          Could not load <code>${DATA_URL}</code>. Please make sure <code>speaking-data.json</code> is in the same folder and open the page through a local web server (for example, Live Server in VS Code).
        </div>
      `;
      console.error(err);
    }
  }

  init();
})();