// UI integration for t3x-thought-translate.
// Concatenated after translators.js inside `function (host) { ... }`.

const { React, h } = host;

const MAX_AUTO_CONCURRENCY = 2;
const AUTO_SETTLE_MS = 700;
const STREAM_THROTTLE_MS = 250;
const STREAM_FOLLOWUP_MS = 120;
const SCAN_THROTTLE_MS = 120;
const EXPAND_WAIT_MS = 2000;
const TOKEN_PAINT_INTERVAL_MS = 40;

const ENGINE_LABELS = {
  mymemory: {
    ko: "MyMemory (무료 공개 번역 API · 기본)",
    en: "MyMemory (Free Public API · Default)",
  },
  bergamot: {
    ko: "오프라인 로컬 번역기 (Firefox Bergamot · WASM)",
    en: "Offline Local NMT (Firefox Bergamot · WASM)",
  },
  "openai-compatible": {
    ko: "로컬 / 사설 LLM (Ollama · LM Studio · llama.cpp)",
    en: "Local / Private LLM (Ollama · LM Studio · llama.cpp)",
  },
};

const ENGINE_SHORT_NAMES = {
  mymemory: "MyMemory",
  bergamot: "Bergamot",
  "openai-compatible": "Local LLM",
};

const FALLBACK_ENGINE_LABELS = {
  none: {
    ko: "사용 안 함 (실패 시 오류 표시)",
    en: "None (show error on failure)",
  },
  bergamot: {
    ko: "오프라인 로컬 번역기 (Firefox Bergamot)",
    en: "Offline Local NMT (Firefox Bergamot)",
  },
  mymemory: {
    ko: "MyMemory (무료 공개 번역 API)",
    en: "MyMemory (Free Public API)",
  },
  "openai-compatible": {
    ko: "로컬 / 사설 LLM (아래 엔드포인트 사용)",
    en: "Local / Private LLM (uses endpoint below)",
  },
};

function formatTranslationError(error, settings) {
  if (error?.code === "ALL_ENGINES_FAILED") {
    const primaryName =
      ENGINE_SHORT_NAMES[error.primaryEngine] || error.primaryEngine || "Primary";
    const fallbackName =
      ENGINE_SHORT_NAMES[error.fallbackEngine] || error.fallbackEngine || "Fallback";
    return uiLabel(
      `모든 번역 수단이 실패했습니다.\n• 기본 (${primaryName}): ${error.primaryError}\n• 폴백 (${fallbackName}): ${error.fallbackError}`,
      `All configured translation engines failed.\n• Primary (${primaryName}): ${error.primaryError}\n• Fallback (${fallbackName}): ${error.fallbackError}`,
      settings,
    );
  }
  const msg = String(error?.message ?? error);
  if (msg.startsWith("BergamotUnsupportedPair:")) {
    const detail = msg.replace(/^BergamotUnsupportedPair:\s*/, "");
    return uiLabel(
      `오프라인 모델 미지원 언어 쌍입니다. (${detail}) 폴백 엔진이나 로컬 LLM을 설정해 사용해 주세요.`,
      `Offline Bergamot does not support this language pair. (${detail}) Configure a fallback engine or Local LLM in settings.`,
      settings,
    );
  }
  return msg;
}

function formatEngineBadge(usedEngine, usedFallback, settings) {
  const engineName =
    ENGINE_SHORT_NAMES[usedEngine] || usedEngine || "Translator";
  if (!usedFallback) return engineName;
  return `${engineName} (${uiLabel("폴백", "fallback", settings)})`;
}

const TARGET_LANGS = [
  { id: "ko", ko: "한국어 (ko)", en: "Korean (ko)" },
  { id: "en", ko: "영어 (en)", en: "English (en)" },
  { id: "ja", ko: "일본어 (ja)", en: "Japanese (ja)" },
  { id: "zh-CN", ko: "중국어 간체 (zh-CN)", en: "Chinese Simplified (zh-CN)" },
  { id: "zh-TW", ko: "중국어 번체 (zh-TW)", en: "Chinese Traditional (zh-TW)" },
  { id: "es", ko: "스페인어 (es)", en: "Spanish (es)" },
  { id: "fr", ko: "프랑스어 (fr)", en: "French (fr)" },
  { id: "de", ko: "독일어 (de)", en: "German (de)" },
  { id: "it", ko: "이탈리아어 (it)", en: "Italian (it)" },
  { id: "pt", ko: "포르투갈어 (pt)", en: "Portuguese (pt)" },
  { id: "ru", ko: "러시아어 (ru)", en: "Russian (ru)" },
  { id: "pl", ko: "폴란드어 (pl)", en: "Polish (pl)" },
  { id: "uk", ko: "우크라이나어 (uk)", en: "Ukrainian (uk)" },
  { id: "tr", ko: "튀르키예어 (tr)", en: "Turkish (tr)" },
  { id: "vi", ko: "베트남어 (vi)", en: "Vietnamese (vi)" },
  { id: "th", ko: "태국어 (th)", en: "Thai (th)" },
  { id: "id", ko: "인도네시아어 (id)", en: "Indonesian (id)" },
  { id: "ar", ko: "아랍어 (ar)", en: "Arabic (ar)" },
  { id: "fa", ko: "페르시아어 (fa)", en: "Persian (fa)" },
  { id: "hi", ko: "힌디어 (hi)", en: "Hindi (hi)" },
  { id: "bn", ko: "벵골어 (bn)", en: "Bengali (bn)" },
  { id: "mr", ko: "마라티어 (mr)", en: "Marathi (mr)" },
  { id: "ta", ko: "타밀어 (ta)", en: "Tamil (ta)" },
  { id: "te", ko: "텔루구어 (te)", en: "Telugu (te)" },
  { id: "ur", ko: "우르두어 (ur)", en: "Urdu (ur)" },
];

const DISPLAY_MODES = {
  replace: { ko: "원문 대체 (토글 가능)", en: "Replace original (toggleable)" },
  below: { ko: "원문 아래 병기", en: "Show below original" },
};

const UI_LANGS = {
  auto: { ko: "자동 (T3 / 브라우저 언어)", en: "Auto (T3 / browser language)" },
  ko: { ko: "한국어", en: "한국어 (Korean)" },
  en: { ko: "English", en: "English" },
};

const PARAGRAPH_TAGS = new Set([
  "P",
  "PRE",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "PRE",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TR",
]);

function isKoreanUi(settings) {
  if (settings?.uiLang === "ko") return true;
  if (settings?.uiLang === "en") return false;
  const docLang =
    typeof document !== "undefined" ? document.documentElement?.lang || "" : "";
  const navLang =
    typeof navigator !== "undefined" ? navigator.language || "" : "";
  return /^ko\b/i.test(docLang) || /^ko\b/i.test(navLang);
}

function uiLabel(ko, en, settings) {
  return isKoreanUi(settings) ? ko : en;
}

const translationClient = createTranslationClient(host);
const bubbleStates = new WeakMap();
const knownRows = new Set();
const liveStates = new WeakMap();
const knownLiveButtons = new Set();
const standaloneStates = new WeakMap();
const knownStandaloneBodies = new Set();
const recentStreamSnapshots = []; // Keep recent streaming prefixes across DOM remounts (s1 -> reasoning row)
const MAX_STREAM_SNAPSHOTS = 12;

function recordStreamSnapshot(sourceText, translatedText, settings, usedEngine, usedFallback) {
  const src = typeof sourceText === "string" ? sourceText.trim() : "";
  const tr = typeof translatedText === "string" ? translatedText.trim() : "";
  if (!src || !tr) return;
  const sig = `${settings.engine}|${settings.fallbackEngine}|${settings.targetLang}|${settings.endpointUrl}|${settings.model}`;
  const entry = {
    src,
    tr,
    sig,
    usedEngine: usedEngine || settings.engine,
    usedFallback: Boolean(usedFallback),
  };
  for (let i = recentStreamSnapshots.length - 1; i >= 0; i -= 1) {
    if (recentStreamSnapshots[i].sig === sig && src.startsWith(recentStreamSnapshots[i].src)) {
      recentStreamSnapshots.splice(i, 1);
    }
  }
  recentStreamSnapshots.unshift(entry);
  if (recentStreamSnapshots.length > MAX_STREAM_SNAPSHOTS) {
    recentStreamSnapshots.length = MAX_STREAM_SNAPSHOTS;
  }
}

function findMatchingSnapshot(sourceText, settings) {
  const src = typeof sourceText === "string" ? sourceText.trim() : "";
  if (!src) return null;
  const sig = `${settings.engine}|${settings.fallbackEngine}|${settings.targetLang}|${settings.endpointUrl}|${settings.model}`;
  for (const snap of recentStreamSnapshots) {
    if (snap.sig !== sig) continue;
    if (src === snap.src) return { ...snap, exact: true };
    if (src.startsWith(snap.src) && snap.src.length >= 20) {
      return { ...snap, exact: false, tail: src.slice(snap.src.length).trim() };
    }
  }
  return null;
}

let disposed = false;
let observer = null;
let scrollHandler = null;
let scanTimer = null;
let scanPending = false;
let mountTime = Date.now();
let programmaticClick = false;
let autoRunning = 0;
const autoQueue = [];
const queuedRows = new Set();
const summaryQueue = [];
const queuedSummaryRows = new Set();
let summaryRunning = 0;

function getSettings() {
  return normalizeSettings(host.storage.get("settings", DEFAULT_SETTINGS));
}

const THINKING_LABEL_RE =
  /^(?:Thinking|생각\s*중|추론\s*중|思考中|正在思考|Denkt nach|Pensando|Réflexion|Myślenie|Думает|Tänker)(?:$|[\s:·,()\[\]])/i;

function getBubbleHeader(row) {
  if (!row) return null;
  const toggleBtn = row.querySelector(':scope > div[role="button"][aria-controls]');
  if (toggleBtn) return toggleBtn;
  for (const child of row.children) {
    if (child.tagName === "DIV" && !child.hasAttribute("data-t3x-tt")) {
      return child;
    }
  }
  return null;
}

function getDetailsWrap(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return null;
  const detailsId = hdr.getAttribute("aria-controls");
  if (detailsId) {
    return document.getElementById(detailsId);
  }
  let el = hdr.nextElementSibling;
  while (el) {
    if (el.tagName === "DIV" && !el.hasAttribute("data-t3x-tt")) {
      return el;
    }
    el = el.nextElementSibling;
  }
  return null;
}

function isBubbleExpanded(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return false;
  if (hdr.hasAttribute("aria-expanded")) {
    return hdr.getAttribute("aria-expanded") === "true";
  }
  // Non-toggleable active reasoning rows render their streaming body directly without aria-expanded.
  return Boolean(getDetailsWrap(row, hdr));
}

function isBubbleThinking(rowOrHeader, maybeHeader) {
  const row = maybeHeader !== undefined ? rowOrHeader : null;
  const header = maybeHeader !== undefined ? maybeHeader : rowOrHeader;
  if (!header) return false;
  if (!header.hasAttribute("aria-expanded")) {
    const targetRow = row || header.parentElement;
    if (targetRow && getDetailsWrap(targetRow, header)) {
      return true;
    }
  }
  const ariaLabel = (header.getAttribute("aria-label") || "").trim();
  if (THINKING_LABEL_RE.test(ariaLabel)) {
    return true;
  }
  const labelText = (extractTextFromHidden(header) || "").trim();
  return THINKING_LABEL_RE.test(labelText);
}

function extractTextFromHidden(node) {
  if (!node) return "";
  let out = "";
  const ensureBreak = (doubleBreak) => {
    if (!out) return;
    if (doubleBreak) {
      if (!out.endsWith("\n\n")) {
        out += out.endsWith("\n") ? "\n" : "\n\n";
      }
    } else if (!out.endsWith("\n")) {
      out += "\n";
    }
  };
  const walk = (el) => {
    for (const child of el.childNodes) {
      if (child.nodeType === 3) {
        out += child.nodeValue || "";
      } else if (child.nodeType === 1) {
        if (child.hasAttribute("data-t3x-tt")) continue;
        if (child.tagName === "BR") {
          out += "\n";
          continue;
        }
        const isPara = PARAGRAPH_TAGS.has(child.tagName);
        const isBlock = BLOCK_TAGS.has(child.tagName);
        if (isPara) ensureBreak(true);
        else if (isBlock) ensureBreak(false);
        walk(child);
        if (isPara) ensureBreak(true);
        else if (isBlock) ensureBreak(false);
      }
    }
  };
  walk(node);
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function extractReasoningText(detailsWrap) {
  if (!detailsWrap) return "";
  const isHiddenMode =
    detailsWrap.getAttribute("data-t3x-tt-mode") === "replace";
  const parts = [];

  for (const child of detailsWrap.children) {
    if (child.hasAttribute("data-t3x-tt")) continue;
    // Ignore transient loading/error placeholders inside TurnItemDetailStatus when no content exists yet.
    const raw =
      !isHiddenMode && typeof child.innerText === "string"
        ? child.innerText.trim()
        : "";
    const text = raw || extractTextFromHidden(child);
    if (text) parts.push(text);
  }

  return parts.join("\n\n").trim();
}

function getBubbleState(row) {
  let state = bubbleStates.get(row);
  if (!state) {
    state = {
      row,
      sourceText: "",
      sourceHash: "",
      translatedText: "",
      usedEngine: "",
      usedFallback: false,
      requestedEngine: "",
      targetLang: "",
      showingTranslation: false,
      loading: false,
      error: null,
      autoTimer: null,
      lastObservedText: "",
      streamSession: null,
      streamActive: false,
      streamInflight: false,
      streamNeedsFollowup: false,
      streamNeedsFlush: false,
      streamTimer: null,
      streamPendingTail: "",
      userStoppedStream: false,
      summarySource: "",
      summaryHash: "",
      summaryTranslated: "",
      summaryTargetLang: "",
      summaryRequestedEngine: "",
      summaryLoading: false,
      summaryError: null,
      eligibleForAutoExpand: false,
      autoExpandedOnce: false,
      userCollapsed: false,
      headerListenerAttached: false,
    };
    bubbleStates.set(row, state);
    knownRows.add(row);
  }
  return state;
}

function stopEvent(e) {
  e.stopPropagation();
}

function createTokenPaintThrottle(fn) {
  let lastPaint = 0;
  let timer = null;
  let latestArgs = null;
  const invoke = () => {
    timer = null;
    lastPaint = Date.now();
    const args = latestArgs;
    latestArgs = null;
    if (args) fn(...args);
  };
  return {
    push(...args) {
      latestArgs = args;
      const elapsed = Date.now() - lastPaint;
      if (elapsed >= TOKEN_PAINT_INTERVAL_MS) {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        invoke();
      } else if (timer === null) {
        timer = setTimeout(invoke, TOKEN_PAINT_INTERVAL_MS - elapsed);
      }
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      latestArgs = null;
    },
  };
}

function updateButtonAppearance(row, state, settings) {
  const header = getBubbleHeader(row);
  const btn = header?.querySelector(':scope > [data-t3x-tt="btn"]');
  if (!btn) return;

  btn.disabled = false;
  btn.removeAttribute("data-state");

  if (state.loading) {
    btn.textContent =
      state.loadingText || uiLabel("번역 중…", "Translating…", settings);
    btn.setAttribute("data-state", "loading");
    btn.title = uiLabel("번역 진행 중", "Translating thought bubble", settings);
    return;
  }

  if (state.streamActive && isBubbleThinking(row, header)) {
    btn.textContent = uiLabel("스트리밍 중", "Streaming", settings);
    btn.setAttribute("data-state", "streaming");
    btn.title = uiLabel(
      "실시간 번역 중 — 클릭하면 중단하고 원문으로 전환",
      "Streaming translation active — click to stop and show original",
      settings,
    );
    return;
  }

  if (state.error) {
    btn.textContent = uiLabel("재시도", "Retry", settings);
    btn.setAttribute("data-state", "error");
    btn.title = state.error;
    return;
  }

  if (state.translatedText && state.showingTranslation) {
    btn.textContent = uiLabel("원문", "Original", settings);
    btn.setAttribute("data-state", "active");
    btn.title = uiLabel("원문 보기로 전환", "Show original text", settings);
    return;
  }

  btn.textContent = uiLabel("번역", "Translate", settings);
  btn.title = uiLabel("이 Thought 버블 번역", "Translate this Thought bubble", settings);
}

function ensureResultContainer(detailsWrap) {
  let container = detailsWrap.querySelector(':scope > [data-t3x-tt="result"]');
  if (container) return container;

  container = document.createElement("div");
  container.className = "t3x-tt-result";
  container.setAttribute("data-t3x-tt", "result");

  const meta = document.createElement("div");
  meta.className = "t3x-tt-meta";
  meta.setAttribute("data-t3x-tt", "meta");

  const badge = document.createElement("span");
  badge.className = "t3x-tt-badge";
  meta.appendChild(badge);

  const actions = document.createElement("span");
  actions.className = "t3x-tt-actions";

  const makeActionBtn = (role, label) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "t3x-tt-action";
    b.setAttribute("data-t3x-tt-action", role);
    b.textContent = label;
    b.addEventListener("pointerdown", stopEvent);
    b.addEventListener("mousedown", stopEvent);
    return b;
  };

  actions.appendChild(makeActionBtn("toggle", ""));
  actions.appendChild(makeActionBtn("retranslate", ""));
  actions.appendChild(makeActionBtn("settings", ""));
  meta.appendChild(actions);

  const body = document.createElement("div");
  body.className = "t3x-tt-body";

  const tail = document.createElement("div");
  tail.className = "t3x-tt-tail";
  tail.hidden = true;

  container.appendChild(meta);
  container.appendChild(body);
  container.appendChild(tail);
  container.addEventListener("click", stopEvent);
  container.addEventListener("pointerdown", stopEvent);
  container.addEventListener("mousedown", stopEvent);

  detailsWrap.appendChild(container);
  return container;
}

function syncBubbleRender(row, settings) {
  if (!row || !row.isConnected) return;
  const header = getBubbleHeader(row);
  const detailsWrap = getDetailsWrap(row, header);
  const state = getBubbleState(row);

  updateButtonAppearance(row, state, settings);
  if (!detailsWrap) return;

  const existing = detailsWrap.querySelector(':scope > [data-t3x-tt="result"]');
  // Clean up any stale result box left inside a nested child when T3 wraps the active body on completion.
  for (const stale of row.querySelectorAll('[data-t3x-tt="result"]')) {
    if (stale !== existing) stale.remove();
  }
  for (const staleMode of row.querySelectorAll("[data-t3x-tt-mode]")) {
    if (staleMode !== detailsWrap) staleMode.removeAttribute("data-t3x-tt-mode");
  }
  const streamingNow = Boolean(state.streamActive && isBubbleThinking(row, header));

  if (
    !state.error &&
    !streamingNow &&
    (!state.translatedText || !state.showingTranslation)
  ) {
    detailsWrap.removeAttribute("data-t3x-tt-mode");
    if (existing) existing.hidden = true;
    return;
  }

  const container = ensureResultContainer(detailsWrap);
  container.hidden = false;

  const badge = container.querySelector(".t3x-tt-badge");
  const toggleBtn = container.querySelector('[data-t3x-tt-action="toggle"]');
  const reBtn = container.querySelector('[data-t3x-tt-action="retranslate"]');
  const settingsBtn = container.querySelector('[data-t3x-tt-action="settings"]');
  const body = container.querySelector(".t3x-tt-body");
  const tail = container.querySelector(".t3x-tt-tail");

  toggleBtn.textContent = uiLabel("원문 보기", "Original", settings);
  reBtn.textContent = uiLabel("재번역", "Retry", settings);
  settingsBtn.textContent = uiLabel("설정", "Settings", settings);
  settingsBtn.hidden = typeof host.openSettings !== "function";

  toggleBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    stopStreamForBubble(state, { userStopped: true });
    state.error = null;
    state.showingTranslation = false;
    syncBubbleRender(row, getSettings());
  };

  reBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    stopStreamForBubble(state, { userStopped: false });
    state.streamSession?.reset();
    runTranslation(row, { force: true });
  };

  settingsBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    host.openSettings?.();
  };

  if (state.error) {
    detailsWrap.setAttribute("data-t3x-tt-mode", "below");
    container.setAttribute("data-state", "error");
    badge.textContent = uiLabel("번역 실패", "Translation failed", settings);
    toggleBtn.textContent = uiLabel("닫기", "Dismiss", settings);
    body.textContent = state.error;
    if (tail) tail.hidden = true;
    return;
  }

  const engineName = formatEngineBadge(
    state.usedEngine,
    state.usedFallback,
    settings,
  );

  if (streamingNow) {
    container.setAttribute("data-state", "streaming");
    const streamTag = uiLabel("스트리밍 중", "Streaming", settings);
    badge.textContent = state.translatedText
      ? `${state.targetLang} · ${engineName} · ${streamTag}`
      : uiLabel("실시간 번역 대기 중…", "Waiting for first sentence…", settings);
    body.textContent = state.translatedText || "";

    const useReplace =
      settings.displayMode !== "below" && Boolean(state.translatedText);
    detailsWrap.setAttribute("data-t3x-tt-mode", useReplace ? "replace" : "below");

    if (tail) {
      if (useReplace && state.streamPendingTail) {
        tail.hidden = false;
        tail.textContent = `${state.streamPendingTail} …`;
      } else {
        tail.hidden = true;
        tail.textContent = "";
      }
    }
    return;
  }

  container.removeAttribute("data-state");
  badge.textContent = `${state.targetLang} · ${engineName}`;
  body.textContent = state.translatedText;
  if (tail) {
    tail.hidden = true;
    tail.textContent = "";
  }
  detailsWrap.setAttribute(
    "data-t3x-tt-mode",
    settings.displayMode === "below" ? "below" : "replace",
  );
}

function waitForBubbleContent(row, timeoutMs = EXPAND_WAIT_MS) {
  return new Promise((resolve) => {
    const check = () => {
      const header = getBubbleHeader(row);
      const detailsWrap = getDetailsWrap(row, header);
      const text = extractReasoningText(detailsWrap);
      if (detailsWrap && text) {
        return { detailsWrap, text };
      }
      return null;
    };

    const immediate = check();
    if (immediate) {
      resolve(immediate);
      return;
    }

    let settled = false;
    let pollTimer = null;
    let deadlineTimer = null;
    let localObserver = null;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(deadlineTimer);
      localObserver?.disconnect();
      resolve(value);
    };

    if (typeof MutationObserver === "function") {
      localObserver = new MutationObserver(() => {
        const hit = check();
        if (hit) finish(hit);
      });
      localObserver.observe(row, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    pollTimer = setInterval(() => {
      const hit = check();
      if (hit) finish(hit);
    }, 60);

    deadlineTimer = setTimeout(() => {
      finish(check());
    }, timeoutMs);
  });
}

async function runTranslation(row, { force = false } = {}) {
  if (disposed || !row || !row.isConnected) return;
  const settings = getSettings();
  const state = getBubbleState(row);
  if (state.loading) return;

  let header = getBubbleHeader(row);
  if (!header) return;

  if (header.hasAttribute("aria-expanded") && header.getAttribute("aria-expanded") !== "true") {
    state.loading = true;
    updateButtonAppearance(row, state, settings);
    clickElementSafely(header);
    const loaded = await waitForBubbleContent(row);
    if (disposed || !row.isConnected) return;
    if (!loaded) {
      state.loading = false;
      state.error = uiLabel(
        "추론 본문을 불러오지 못했습니다.",
        "Could not load reasoning text.",
        settings,
      );
      syncBubbleRender(row, settings);
      return;
    }
  }

  header = getBubbleHeader(row);
  const detailsWrap = getDetailsWrap(row, header);
  const sourceText = extractReasoningText(detailsWrap);
  if (!sourceText) {
    state.loading = false;
    state.error = uiLabel(
      "번역할 추론 텍스트가 아직 없습니다.",
      "No reasoning text available to translate yet.",
      settings,
    );
    syncBubbleRender(row, settings);
    return;
  }

  const sourceHash = hashText(sourceText);
  if (
    !force &&
    state.translatedText &&
    state.sourceHash === sourceHash &&
    state.targetLang === settings.targetLang &&
    state.requestedEngine === settings.engine
  ) {
    state.loading = false;
    state.error = null;
    state.showingTranslation = true;
    syncBubbleRender(row, settings);
    return;
  }

  state.loading = true;
  state.loadingText = "";
  state.error = null;
  syncBubbleRender(row, settings);

  const paintToken = createTokenPaintThrottle((partialText) => {
    if (disposed || !row.isConnected) return;
    state.translatedText = partialText;
    state.usedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    syncBubbleRender(row, getSettings());
  });

  try {
    const res = await translationClient.translate(sourceText, settings, {
      bypassCache: force,
      onProgress: (partialText) => paintToken.push(partialText),
      onStatus: (status) => {
        if (disposed || !row.isConnected) return;
        if (status?.phase === "downloading") {
          const pairTag = status.pairKey
            ? ` (${String(status.pairKey).replace("->", "→")})`
            : "";
          state.loadingText = uiLabel(
            `모델 받는 중${pairTag} ${status.percent ?? 0}%…`,
            `Downloading${pairTag} ${status.percent ?? 0}%…`,
            getSettings(),
          );
          updateButtonAppearance(row, state, getSettings());
        }
      },
    });
    paintToken.cancel();
    if (disposed || !row.isConnected) return;

    state.sourceText = sourceText;
    state.sourceHash = sourceHash;
    state.translatedText = res.translatedText;
    state.usedEngine = res.usedEngine;
    state.usedFallback = Boolean(res.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
  } catch (error) {
    if (disposed || !row.isConnected) return;
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintToken.cancel();
    state.loading = false;
    state.loadingText = "";
    if (!disposed && row.isConnected) {
      syncBubbleRender(row, getSettings());
    }
  }
}

function stopStreamForBubble(state, { userStopped = false } = {}) {
  if (!state) return;
  state.streamActive = false;
  state.streamNeedsFollowup = false;
  state.streamNeedsFlush = false;
  state.streamPendingTail = "";
  if (userStopped) state.userStoppedStream = true;
  if (state.streamTimer) {
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
}

function scheduleStreamTick(row, delayMs, { flush = false } = {}) {
  if (disposed || !row || !row.isConnected) return;
  const state = getBubbleState(row);
  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    return;
  }
  if (state.streamTimer) {
    // Throttle during active streaming: do NOT reset an already-pending timer on every incoming token.
    // Only preempt an existing timer when flushing after Thinking completes.
    if (!flush) return;
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
  state.streamTimer = setTimeout(() => {
    state.streamTimer = null;
    if (!disposed && row.isConnected) {
      runStreamStep(row, { flush });
    }
  }, delayMs);
}

async function runStreamStep(row, { flush = false } = {}) {
  if (disposed || !row || !row.isConnected) return;
  const settings = getSettings();
  const state = getBubbleState(row);

  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    return;
  }

  let header = getBubbleHeader(row);
  if (!header) return;

  if (header.hasAttribute("aria-expanded") && header.getAttribute("aria-expanded") !== "true") {
    state.loading = true;
    updateButtonAppearance(row, state, settings);
    clickElementSafely(header);
    const loaded = await waitForBubbleContent(row);
    if (disposed || !row.isConnected) return;
    if (!loaded) {
      state.loading = false;
      stopStreamForBubble(state);
      syncBubbleRender(row, getSettings());
      return;
    }
  }

  header = getBubbleHeader(row);
  const detailsWrap = getDetailsWrap(row, header);
  const sourceText = extractReasoningText(detailsWrap);
  if (!sourceText) {
    state.loading = false;
    if (flush) stopStreamForBubble(state);
    syncBubbleRender(row, getSettings());
    return;
  }

  if (!state.streamSession) {
    state.streamSession = createStreamSession(translationClient);
  }

  state.streamInflight = true;
  state.loading = Boolean(flush && !state.translatedText);
  state.error = null;
  syncBubbleRender(row, settings);

  const paintStreamToken = createTokenPaintThrottle((partial) => {
    if (disposed || !row.isConnected) return;
    state.translatedText = partial.translatedText;
    state.streamPendingTail = partial.pendingTail;
    state.usedEngine = partial.usedEngine;
    state.usedFallback = Boolean(partial.usedFallback);
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    syncBubbleRender(row, getSettings());
  });

  try {
    const res = await state.streamSession.step(sourceText, settings, {
      flush,
      onPartial: (partial) => paintStreamToken.push(partial),
    });
    paintStreamToken.cancel();
    if (disposed || !row.isConnected) return;

    state.sourceText = sourceText;
    state.sourceHash = flush ? hashText(sourceText) : "";
    state.translatedText = res.translatedText;
    state.streamPendingTail = res.pendingTail;
    state.usedEngine = res.usedEngine;
    state.usedFallback = Boolean(res.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.error = null;
    if (res.translatedText) {
      recordStreamSnapshot(
        res.pendingTail
          ? sourceText.slice(0, Math.max(0, sourceText.length - res.pendingTail.length))
          : sourceText,
        res.translatedText,
        settings,
        res.usedEngine,
        res.usedFallback,
      );
    }
    if (res.hasCommitted || flush) {
      state.showingTranslation = true;
    }
    if (flush) {
      stopStreamForBubble(state);
    }
  } catch (error) {
    if (disposed || !row.isConnected) return;
    stopStreamForBubble(state);
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintStreamToken.cancel();
    state.streamInflight = false;
    state.loading = false;
    if (!disposed && row.isConnected) {
      const nextFlush = state.streamNeedsFlush;
      const nextFollowup = state.streamNeedsFollowup;
      state.streamNeedsFlush = false;
      state.streamNeedsFollowup = false;
      syncBubbleRender(row, getSettings());
      if (nextFlush) {
        scheduleStreamTick(row, 80, { flush: true });
      } else if (nextFollowup && state.streamActive) {
        scheduleStreamTick(row, STREAM_FOLLOWUP_MS, { flush: false });
      }
    }
  }
}

async function onTranslateButtonClick(row) {
  if (disposed || !row || !row.isConnected) return;
  const settings = getSettings();
  const state = getBubbleState(row);
  if (state.loading) return;

  const header = getBubbleHeader(row);
  if (!header) return;

  if (state.streamActive) {
    stopStreamForBubble(state, { userStopped: true });
    state.showingTranslation = false;
    syncBubbleRender(row, settings);
    return;
  }

  if (settings.streamTranslate && isBubbleThinking(row, header)) {
    state.userStoppedStream = false;
    state.streamActive = true;
    state.error = null;
    await runStreamStep(row, { flush: false });
    return;
  }

  const expanded = isBubbleExpanded(row, header);
  if (expanded) {
    const detailsWrap = getDetailsWrap(row, header);
    const currentText = extractReasoningText(detailsWrap);
    const currentHash = hashText(currentText);
    if (
      state.translatedText &&
      state.sourceHash === currentHash &&
      state.targetLang === settings.targetLang &&
      (state.showingTranslation || state.requestedEngine === settings.engine) &&
      !state.error
    ) {
      state.showingTranslation = !state.showingTranslation;
      syncBubbleRender(row, settings);
      return;
    }
  }

  await runTranslation(row, { force: false });
}

function attachBubbleButton(row) {
  const header = getBubbleHeader(row);
  if (!header) return;

  let btn = header.querySelector(':scope > [data-t3x-tt="btn"]');
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "t3x-tt-btn";
    btn.setAttribute("data-t3x-tt", "btn");

    btn.addEventListener("pointerdown", stopEvent);
    btn.addEventListener("mousedown", stopEvent);
    btn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        onTranslateButtonClick(row);
      }
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onTranslateButtonClick(row);
    });

    header.appendChild(btn);
  }
}

function drainAutoQueue() {
  while (autoRunning < MAX_AUTO_CONCURRENCY && autoQueue.length > 0 && !disposed) {
    const row = autoQueue.shift();
    queuedRows.delete(row);
    if (!row || !row.isConnected) continue;

    const settings = getSettings();
    if (!settings.autoTranslate) continue;

    const header = getBubbleHeader(row);
    if (!header || !isBubbleExpanded(row, header)) continue;
    if (isBubbleThinking(row, header)) continue;

    const detailsWrap = getDetailsWrap(row, header);
    const text = extractReasoningText(detailsWrap);
    if (!text) continue;
    if (
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      continue;
    }

    const state = getBubbleState(row);
    const textHash = hashText(text);
    if (
      state.loading ||
      state.error ||
      (state.translatedText &&
        state.sourceHash === textHash &&
        state.targetLang === settings.targetLang)
    ) {
      continue;
    }

    autoRunning += 1;
    runTranslation(row, { force: false }).finally(() => {
      autoRunning = Math.max(0, autoRunning - 1);
      drainAutoQueue();
    });
  }
}

function enqueueAutoTranslate(row) {
  if (queuedRows.has(row)) return;
  queuedRows.add(row);
  autoQueue.push(row);
  drainAutoQueue();
}

function scheduleAutoTranslate(row, settings) {
  const state = getBubbleState(row);
  const header = getBubbleHeader(row);
  if (!header) return;

  const expanded = isBubbleExpanded(row, header);
  const thinking = isBubbleThinking(row, header);

  // Experimental incremental streaming path while Thinking
  if (thinking) {
    if (!settings.streamTranslate) return;
    const shouldTrack =
      state.streamActive ||
      (settings.autoTranslate && expanded && !state.userStoppedStream);
    if (!shouldTrack) return;

    const detailsWrap = getDetailsWrap(row, header);
    const text = extractReasoningText(detailsWrap);
    if (!text) return;

    if (
      !state.streamActive &&
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      return;
    }

    state.streamActive = true;
    if (!state.error && text !== state.lastObservedText) {
      state.lastObservedText = text;
      scheduleStreamTick(row, STREAM_THROTTLE_MS, { flush: false });
    }
    return;
  }

  // If this bubble was actively streaming and Thinking just finished, flush the final tail once.
  if (state.streamActive) {
    scheduleStreamTick(row, 150, { flush: true });
    return;
  }

  if (!settings.autoTranslate) {
    clearTimeout(state.autoTimer);
    state.autoTimer = null;
    return;
  }

  if (!expanded) return;

  const detailsWrap = getDetailsWrap(row, header);
  const text = extractReasoningText(detailsWrap);
  if (!text) return;

  const textHash = hashText(text);
  if (
    state.loading ||
    state.error ||
    (state.translatedText &&
      state.sourceHash === textHash &&
      state.targetLang === settings.targetLang)
  ) {
    return;
  }

  if (
    settings.skipAlreadyTarget &&
    looksLikeTargetLang(text, settings.targetLang)
  ) {
    return;
  }

  if (state.lastObservedText === text && state.autoTimer !== null) {
    return;
  }

  state.lastObservedText = text;
  clearTimeout(state.autoTimer);
  state.autoTimer = setTimeout(() => {
    state.autoTimer = null;
    if (!disposed && row.isConnected) {
      enqueueAutoTranslate(row);
    }
  }, AUTO_SETTLE_MS);
}

function getLiveState(btn) {
  let state = liveStates.get(btn);
  if (!state) {
    state = {
      btn,
      box: null,
      session: null,
      translatedText: "",
      pendingTail: "",
      usedEngine: "",
      usedFallback: false,
      targetLang: "",
      lastObservedText: "",
      inflight: false,
      needsFollowup: false,
      timer: null,
      userDismissed: false,
      autoExpandedOnce: false,
      error: null,
    };
    liveStates.set(btn, state);
    knownLiveButtons.add(btn);
  }
  return state;
}

function cleanupLiveButton(btn) {
  const state = liveStates.get(btn);
  if (!state) return;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.box) {
    state.box.remove();
    state.box = null;
  }
  if (btn && btn.isConnected) {
    btn.removeAttribute("data-t3x-tt-live");
  }
  knownLiveButtons.delete(btn);
}

function extractLiveThoughtText(btn) {
  if (!btn) return "";
  const clamp = btn.querySelector("span.line-clamp-4");
  if (!clamp) return "";
  const raw =
    btn.getAttribute("data-t3x-tt-live") !== "replace" &&
    typeof clamp.innerText === "string"
      ? clamp.innerText.trim()
      : "";
  return (raw || extractTextFromHidden(clamp)).trim();
}

function syncLiveBoxRender(btn, state, settings) {
  if (!btn || !btn.isConnected) return;
  if (
    state.userDismissed ||
    !settings.streamTranslate ||
    !settings.autoTranslate ||
    (!state.translatedText && !state.error)
  ) {
    btn.removeAttribute("data-t3x-tt-live");
    if (state.box) state.box.hidden = true;
    return;
  }

  let box = state.box;
  if (!box || !box.isConnected) {
    box = document.createElement("div");
    box.className = "t3x-tt-result t3x-tt-live-result";
    box.setAttribute("data-t3x-tt", "live-result");

    const meta = document.createElement("div");
    meta.className = "t3x-tt-meta";
    const badge = document.createElement("span");
    badge.className = "t3x-tt-badge";
    meta.appendChild(badge);

    const actions = document.createElement("span");
    actions.className = "t3x-tt-actions";
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "t3x-tt-action";
    toggleBtn.setAttribute("data-t3x-tt-action", "toggle");
    toggleBtn.addEventListener("pointerdown", stopEvent);
    toggleBtn.addEventListener("mousedown", stopEvent);
    actions.appendChild(toggleBtn);
    meta.appendChild(actions);

    const body = document.createElement("div");
    body.className = "t3x-tt-body";
    const tail = document.createElement("div");
    tail.className = "t3x-tt-tail";
    tail.hidden = true;

    box.appendChild(meta);
    box.appendChild(body);
    box.appendChild(tail);
    box.addEventListener("click", stopEvent);
    box.addEventListener("pointerdown", stopEvent);
    box.addEventListener("mousedown", stopEvent);

    btn.insertAdjacentElement("afterend", box);
    state.box = box;
  }

  box.hidden = false;
  const badge = box.querySelector(".t3x-tt-badge");
  const toggleBtn = box.querySelector('[data-t3x-tt-action="toggle"]');
  const body = box.querySelector(".t3x-tt-body");
  const tail = box.querySelector(".t3x-tt-tail");

  toggleBtn.textContent = uiLabel("원문 보기", "Original", settings);
  toggleBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    state.userDismissed = true;
    syncLiveBoxRender(btn, state, getSettings());
  };

  if (state.error) {
    btn.removeAttribute("data-t3x-tt-live");
    box.setAttribute("data-state", "error");
    badge.textContent = uiLabel("번역 실패", "Translation failed", settings);
    toggleBtn.textContent = uiLabel("닫기", "Dismiss", settings);
    body.textContent = state.error;
    if (tail) tail.hidden = true;
    return;
  }

  box.setAttribute("data-state", "streaming");
  const engineName = formatEngineBadge(
    state.usedEngine,
    state.usedFallback,
    settings,
  );
  const streamTag = uiLabel("스트리밍 중", "Streaming", settings);
  badge.textContent = `${state.targetLang} · ${engineName} · ${streamTag}`;
  body.textContent = state.translatedText;

  const useReplace = settings.displayMode !== "below" && Boolean(state.translatedText);
  if (useReplace) {
    btn.setAttribute("data-t3x-tt-live", "replace");
  } else {
    btn.removeAttribute("data-t3x-tt-live");
  }

  if (tail) {
    if (useReplace && state.pendingTail) {
      tail.hidden = false;
      tail.textContent = `${state.pendingTail} …`;
    } else {
      tail.hidden = true;
      tail.textContent = "";
    }
  }
}

function scheduleLiveStreamTick(btn, delayMs) {
  if (disposed || !btn || !btn.isConnected) return;
  const state = getLiveState(btn);
  if (state.inflight) {
    state.needsFollowup = true;
    return;
  }
  if (state.timer !== null) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    if (!disposed && btn.isConnected) {
      runLiveStreamStep(btn);
    }
  }, delayMs);
}

async function runLiveStreamStep(btn) {
  if (disposed || !btn || !btn.isConnected) return;
  const settings = getSettings();
  const state = getLiveState(btn);
  if (state.inflight || state.userDismissed) return;
  if (!settings.streamTranslate || !settings.autoTranslate) return;

  const sourceText = extractLiveThoughtText(btn);
  if (!sourceText) return;
  if (
    settings.skipAlreadyTarget &&
    looksLikeTargetLang(sourceText, settings.targetLang)
  ) {
    return;
  }

  if (!state.session) {
    state.session = createStreamSession(translationClient);
  }

  state.inflight = true;
  state.error = null;
  const paintLiveToken = createTokenPaintThrottle((partial) => {
    if (disposed || !btn.isConnected || state.userDismissed) return;
    state.translatedText = partial.translatedText;
    state.pendingTail = partial.pendingTail;
    state.usedEngine = partial.usedEngine;
    state.usedFallback = Boolean(partial.usedFallback);
    state.targetLang = settings.targetLang;
    state.error = null;
    syncLiveBoxRender(btn, state, getSettings());
  });
  try {
    const res = await state.session.step(sourceText, settings, {
      flush: false,
      onPartial: (partial) => paintLiveToken.push(partial),
    });
    paintLiveToken.cancel();
    if (disposed || !btn.isConnected) return;
    if (res.hasCommitted) {
      state.translatedText = res.translatedText;
      state.pendingTail = res.pendingTail;
      state.usedEngine = res.usedEngine;
      state.usedFallback = Boolean(res.usedFallback);
      state.targetLang = settings.targetLang;
      state.error = null;
    }
  } catch (error) {
    if (disposed || !btn.isConnected) return;
    state.error = formatTranslationError(error, settings);
  } finally {
    paintLiveToken.cancel();
    state.inflight = false;
    if (!disposed && btn.isConnected) {
      const followup = state.needsFollowup;
      state.needsFollowup = false;
      syncLiveBoxRender(btn, state, getSettings());
      if (followup && !state.userDismissed) {
        scheduleLiveStreamTick(btn, STREAM_FOLLOWUP_MS);
      }
    }
  }
}

function isNearViewport(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return true;
  if (typeof window === "undefined") return true;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const vh = window.innerHeight || 900;
  return rect.bottom >= -200 && rect.top <= vh + 400;
}

function getCollapsedSummaryEl(header) {
  if (!header) return null;
  const p = header.querySelector("p");
  if (!p) return null;
  for (const child of p.children) {
    if (child.tagName === "SPAN" && !child.hasAttribute("data-t3x-tt")) {
      return child;
    }
  }
  return null;
}

function extractCollapsedSummaryText(header) {
  const span = getCollapsedSummaryEl(header);
  if (!span) return "";
  const text = (extractTextFromHidden(span) || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (/^(Thought|Thinking|思考中|已思考|생각\s*중|추론\s*중)$/i.test(text)) {
    return "";
  }
  return text;
}

function syncCollapsedSummaryRender(row, settings) {
  const header = getBubbleHeader(row);
  if (!header) return;
  const state = getBubbleState(row);
  const expanded = isBubbleExpanded(row, header);
  const existing = header.querySelector('[data-t3x-tt="summary"]');

  if (
    expanded ||
    !settings.translateCollapsedSummary ||
    !state.summaryTranslated
  ) {
    header.removeAttribute("data-t3x-tt-summary");
    if (existing) existing.hidden = true;
    return;
  }

  const origSpan = getCollapsedSummaryEl(header);
  if (!origSpan || !origSpan.parentElement) {
    header.removeAttribute("data-t3x-tt-summary");
    if (existing) existing.hidden = true;
    return;
  }

  let summaryEl = existing;
  if (!summaryEl || !summaryEl.isConnected) {
    summaryEl = document.createElement("span");
    summaryEl.className = "t3x-tt-summary";
    summaryEl.setAttribute("data-t3x-tt", "summary");
    origSpan.insertAdjacentElement("afterend", summaryEl);
  }
  summaryEl.hidden = false;
  summaryEl.textContent =
    settings.displayMode === "below"
      ? `· ${state.summaryTranslated}`
      : state.summaryTranslated;
  summaryEl.title = state.summarySource || "";
  header.setAttribute(
    "data-t3x-tt-summary",
    settings.displayMode === "below" ? "below" : "replace",
  );
}

function drainSummaryQueue() {
  while (
    summaryRunning < MAX_AUTO_CONCURRENCY &&
    summaryQueue.length > 0 &&
    !disposed
  ) {
    const row = summaryQueue.shift();
    queuedSummaryRows.delete(row);
    if (!row || !row.isConnected) continue;

    const settings = getSettings();
    if (!settings.translateCollapsedSummary) continue;

    const header = getBubbleHeader(row);
    if (!header || isBubbleExpanded(row, header)) continue;
    if (isBubbleThinking(row, header)) continue;
    if (!isNearViewport(row)) continue;

    const text = extractCollapsedSummaryText(header);
    if (!text) continue;
    if (
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      continue;
    }

    const state = getBubbleState(row);
    const textHash = hashText(text);
    if (
      state.summaryLoading ||
      state.summaryError ||
      (state.summaryTranslated &&
        state.summaryHash === textHash &&
        state.summaryTargetLang === settings.targetLang &&
        state.summaryRequestedEngine === settings.engine)
    ) {
      syncCollapsedSummaryRender(row, settings);
      continue;
    }

    state.summaryLoading = true;
    summaryRunning += 1;
    translationClient
      .translate(text, settings)
      .then((res) => {
        if (disposed || !row.isConnected) return;
        state.summarySource = text;
        state.summaryHash = textHash;
        state.summaryTranslated = res.translatedText;
        state.summaryTargetLang = settings.targetLang;
        state.summaryRequestedEngine = settings.engine;
        state.summaryError = null;
      })
      .catch((error) => {
        if (disposed || !row.isConnected) return;
        state.summaryError = String(error?.message ?? error);
      })
      .finally(() => {
        state.summaryLoading = false;
        summaryRunning = Math.max(0, summaryRunning - 1);
        if (!disposed && row.isConnected) {
          syncCollapsedSummaryRender(row, getSettings());
        }
        drainSummaryQueue();
      });
  }
}

function scheduleCollapsedSummary(row, settings) {
  const header = getBubbleHeader(row);
  if (!header) return;
  syncCollapsedSummaryRender(row, settings);

  if (!settings.translateCollapsedSummary) return;
  if (isBubbleExpanded(row, header)) return;
  if (isBubbleThinking(row, header)) return;
  if (!isNearViewport(row)) return;

  const text = extractCollapsedSummaryText(header);
  if (!text) return;
  if (
    settings.skipAlreadyTarget &&
    looksLikeTargetLang(text, settings.targetLang)
  ) {
    return;
  }

  const state = getBubbleState(row);
  const textHash = hashText(text);
  if (
    state.summaryLoading ||
    state.summaryError ||
    (state.summaryTranslated &&
      state.summaryHash === textHash &&
      state.summaryTargetLang === settings.targetLang &&
      state.summaryRequestedEngine === settings.engine)
  ) {
    return;
  }

  if (!queuedSummaryRows.has(row)) {
    queuedSummaryRows.add(row);
    summaryQueue.push(row);
    drainSummaryQueue();
  }
}

function clickElementSafely(el) {
  if (!el || !el.isConnected) return;
  programmaticClick = true;
  try {
    el.click();
  } finally {
    programmaticClick = false;
  }
}

function attachUserCollapseTracker(row, state) {
  if (state.headerListenerAttached) return;
  const header = getBubbleHeader(row);
  if (!header) return;
  state.headerListenerAttached = true;
  header.addEventListener("click", () => {
    if (programmaticClick) return;
    if (header.getAttribute("aria-expanded") === "true") {
      state.userCollapsed = true;
    }
  });
}

function maybeAutoExpandRow(row, state, settings) {
  if (!settings.autoExpandReasoning) return;
  if (state.userCollapsed || state.autoExpandedOnce) return;
  const header = getBubbleHeader(row);
  if (!header || !header.hasAttribute("aria-expanded")) return;
  if (header.getAttribute("aria-expanded") === "true") {
    state.autoExpandedOnce = true;
    return;
  }
  const thinking = isBubbleThinking(row, header);
  if (!thinking && !state.eligibleForAutoExpand) return;
  state.autoExpandedOnce = true;
  clickElementSafely(header);
}

function scanLiveWorkRows(settings) {
  if (disposed || typeof document === "undefined") return;
  const liveButtons = new Set(
    document.querySelectorAll('button[class*="group/live-work"]'),
  );

  for (const prevBtn of [...knownLiveButtons]) {
    if (!prevBtn.isConnected || !liveButtons.has(prevBtn)) {
      cleanupLiveButton(prevBtn);
    }
  }

  for (const btn of liveButtons) {
    const text = extractLiveThoughtText(btn);
    const hasShine = Boolean(btn.querySelector(".live-tool-shine"));
    const isThinkingBtn =
      Boolean(text) ||
      (hasShine && THINKING_LABEL_RE.test((btn.textContent || "").trim()));

    if (
      settings.autoExpandReasoning &&
      isThinkingBtn &&
      btn.getAttribute("aria-expanded") === "false"
    ) {
      const state = getLiveState(btn);
      if (!state.autoExpandedOnce && !state.userDismissed) {
        state.autoExpandedOnce = true;
        clickElementSafely(btn);
        continue;
      }
    }

    if (!settings.streamTranslate || !settings.autoTranslate) {
      if (knownLiveButtons.has(btn)) cleanupLiveButton(btn);
      continue;
    }

    if (!text) {
      if (knownLiveButtons.has(btn)) cleanupLiveButton(btn);
      continue;
    }
    const state = getLiveState(btn);
    if (state.userDismissed) continue;
    if (
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      continue;
    }
    if (text !== state.lastObservedText) {
      state.lastObservedText = text;
      state.error = null;
      scheduleLiveStreamTick(btn, STREAM_THROTTLE_MS);
    }
    syncLiveBoxRender(btn, state, settings);
  }
}

function getStandaloneState(bodyEl) {
  let state = standaloneStates.get(bodyEl);
  if (!state) {
    state = {
      bodyEl,
      bar: null,
      session: null,
      sourceText: "",
      sourceHash: "",
      translatedText: "",
      pendingTail: "",
      usedEngine: "",
      usedFallback: false,
      requestedEngine: "",
      targetLang: "",
      showingTranslation: false,
      loading: false,
      error: null,
      streamActive: false,
      streamInflight: false,
      streamNeedsFollowup: false,
      streamNeedsFlush: false,
      streamTimer: null,
      autoTimer: null,
      lastObservedText: "",
      userStopped: false,
    };
    standaloneStates.set(bodyEl, state);
    knownStandaloneBodies.add(bodyEl);
  }
  return state;
}

function cleanupStandaloneBody(bodyEl) {
  const state = standaloneStates.get(bodyEl);
  if (!state) return;
  if (state.translatedText && state.sourceText) {
    const settings = getSettings();
    const committedSrc = state.pendingTail
      ? state.sourceText.slice(
          0,
          Math.max(0, state.sourceText.length - state.pendingTail.length),
        )
      : state.sourceText;
    recordStreamSnapshot(
      committedSrc,
      state.translatedText,
      settings,
      state.usedEngine,
      state.usedFallback,
    );
    if (!state.pendingTail) {
      translationClient.primeCache?.(state.sourceText, settings, {
        translatedText: state.translatedText,
        usedEngine: state.usedEngine,
        usedFallback: state.usedFallback,
      });
    }
  }
  if (state.streamTimer) {
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
  if (state.autoTimer) {
    clearTimeout(state.autoTimer);
    state.autoTimer = null;
  }
  if (state.bar) {
    state.bar.remove();
    state.bar = null;
  }
  if (bodyEl && bodyEl.isConnected) {
    bodyEl.removeAttribute("data-t3x-tt-mode");
    const res = bodyEl.querySelector(':scope > [data-t3x-tt="result"]');
    if (res) res.remove();
  }
  knownStandaloneBodies.delete(bodyEl);
}

function isStandaloneBodyLive(bodyEl) {
  if (!bodyEl || !bodyEl.isConnected) return false;
  // Walk up to the work-group / turn container (up to 6 levels) and check for active live-tool-shine.
  let cur = bodyEl.parentElement;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (cur.querySelector(".live-tool-shine")) return true;
    const prev = cur.previousElementSibling;
    if (prev && prev.querySelector?.(".live-tool-shine")) return true;
    cur = cur.parentElement;
  }
  return false;
}

function ensureStandaloneBar(bodyEl, state, settings) {
  let bar = state.bar;
  if (!bar || !bar.isConnected) {
    bar = document.createElement("div");
    bar.className = "t3x-tt-standalone-bar";
    bar.setAttribute("data-t3x-tt", "standalone-bar");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "t3x-tt-btn";
    btn.setAttribute("data-t3x-tt", "btn");
    btn.addEventListener("pointerdown", stopEvent);
    btn.addEventListener("mousedown", stopEvent);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onStandaloneButtonClick(bodyEl);
    });
    bar.appendChild(btn);
    bodyEl.insertAdjacentElement("beforebegin", bar);
    state.bar = bar;
  }
  const btn = bar.querySelector('[data-t3x-tt="btn"]');
  if (btn) {
    btn.removeAttribute("data-state");
    btn.removeAttribute("title");
    if (state.loading) {
      btn.textContent =
        state.loadingText || uiLabel("번역 중…", "Translating…", settings);
      btn.setAttribute("data-state", "loading");
    } else if (state.streamActive && isStandaloneBodyLive(bodyEl)) {
      btn.textContent = uiLabel("스트리밍 중", "Streaming", settings);
      btn.setAttribute("data-state", "streaming");
    } else if (state.error) {
      btn.textContent = uiLabel("재시도", "Retry", settings);
      btn.setAttribute("data-state", "error");
      btn.title = state.error;
    } else if (state.translatedText && state.showingTranslation) {
      btn.textContent = uiLabel("원문", "Original", settings);
      btn.setAttribute("data-state", "active");
    } else {
      btn.textContent = uiLabel("번역", "Translate", settings);
    }
  }
}

function syncStandaloneRender(bodyEl, state, settings) {
  if (!bodyEl || !bodyEl.isConnected) return;
  ensureStandaloneBar(bodyEl, state, settings);

  const existing = bodyEl.querySelector(':scope > [data-t3x-tt="result"]');
  const streamingNow = Boolean(state.streamActive && isStandaloneBodyLive(bodyEl));

  if (
    !state.error &&
    !streamingNow &&
    (!state.translatedText || !state.showingTranslation)
  ) {
    bodyEl.removeAttribute("data-t3x-tt-mode");
    if (existing) existing.hidden = true;
    return;
  }

  const container = ensureResultContainer(bodyEl);
  container.hidden = false;
  const badge = container.querySelector(".t3x-tt-badge");
  const toggleBtn = container.querySelector('[data-t3x-tt-action="toggle"]');
  const reBtn = container.querySelector('[data-t3x-tt-action="retranslate"]');
  const settingsBtn = container.querySelector('[data-t3x-tt-action="settings"]');
  const body = container.querySelector(".t3x-tt-body");
  const tail = container.querySelector(".t3x-tt-tail");

  toggleBtn.textContent = uiLabel("원문 보기", "Original", settings);
  reBtn.textContent = uiLabel("재번역", "Retry", settings);
  settingsBtn.textContent = uiLabel("설정", "Settings", settings);
  settingsBtn.hidden = typeof host.openSettings !== "function";

  toggleBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    state.streamActive = false;
    state.userStopped = true;
    state.error = null;
    state.showingTranslation = false;
    syncStandaloneRender(bodyEl, state, getSettings());
  };

  reBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    state.userStopped = false;
    state.session?.reset();
    runStandaloneTranslate(bodyEl, { force: true });
  };

  settingsBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    host.openSettings?.();
  };

  if (state.error) {
    bodyEl.setAttribute("data-t3x-tt-mode", "below");
    container.setAttribute("data-state", "error");
    badge.textContent = uiLabel("번역 실패", "Translation failed", settings);
    toggleBtn.textContent = uiLabel("닫기", "Dismiss", settings);
    body.textContent = state.error;
    if (tail) tail.hidden = true;
    return;
  }

  const engineName = formatEngineBadge(
    state.usedEngine,
    state.usedFallback,
    settings,
  );

  if (streamingNow) {
    container.setAttribute("data-state", "streaming");
    const streamTag = uiLabel("스트리밍 중", "Streaming", settings);
    badge.textContent = state.translatedText
      ? `${state.targetLang} · ${engineName} · ${streamTag}`
      : uiLabel("실시간 번역 대기 중…", "Waiting for first sentence…", settings);
    body.textContent = state.translatedText || "";
    const useReplace =
      settings.displayMode !== "below" && Boolean(state.translatedText);
    bodyEl.setAttribute("data-t3x-tt-mode", useReplace ? "replace" : "below");
    if (tail) {
      if (useReplace && state.pendingTail) {
        tail.hidden = false;
        tail.textContent = `${state.pendingTail} …`;
      } else {
        tail.hidden = true;
        tail.textContent = "";
      }
    }
    return;
  }

  container.removeAttribute("data-state");
  badge.textContent = `${state.targetLang} · ${engineName}`;
  body.textContent = state.translatedText;
  if (tail) {
    tail.hidden = true;
    tail.textContent = "";
  }
  bodyEl.setAttribute(
    "data-t3x-tt-mode",
    settings.displayMode === "below" ? "below" : "replace",
  );
}

function scheduleStandaloneStreamTick(bodyEl, delayMs, { flush = false } = {}) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const state = getStandaloneState(bodyEl);
  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    return;
  }
  if (state.streamTimer !== null) {
    if (!flush) return;
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
  state.streamTimer = setTimeout(() => {
    state.streamTimer = null;
    if (!disposed && bodyEl.isConnected) {
      runStandaloneStreamStep(bodyEl, { flush });
    }
  }, delayMs);
}

async function runStandaloneStreamStep(bodyEl, { flush = false } = {}) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const settings = getSettings();
  const state = getStandaloneState(bodyEl);
  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    return;
  }

  const sourceText = extractReasoningText(bodyEl);
  if (!sourceText) {
    if (flush) state.streamActive = false;
    syncStandaloneRender(bodyEl, state, getSettings());
    return;
  }

  if (!state.session) {
    state.session = createStreamSession(translationClient);
  }

  state.streamInflight = true;
  state.loading = Boolean(flush && !state.translatedText);
  state.error = null;
  syncStandaloneRender(bodyEl, state, settings);

  const paintStandaloneStream = createTokenPaintThrottle((partial) => {
    if (disposed || !bodyEl.isConnected || state.userStopped) return;
    state.translatedText = partial.translatedText;
    state.pendingTail = partial.pendingTail;
    state.usedEngine = partial.usedEngine;
    state.usedFallback = Boolean(partial.usedFallback);
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    syncStandaloneRender(bodyEl, state, getSettings());
  });

  try {
    const res = await state.session.step(sourceText, settings, {
      flush,
      onPartial: (partial) => paintStandaloneStream.push(partial),
    });
    paintStandaloneStream.cancel();
    if (disposed || !bodyEl.isConnected) return;
    state.sourceText = sourceText;
    state.sourceHash = flush ? hashText(sourceText) : "";
    state.translatedText = res.translatedText;
    state.pendingTail = res.pendingTail;
    state.usedEngine = res.usedEngine;
    state.usedFallback = Boolean(res.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.error = null;
    if (res.translatedText) {
      recordStreamSnapshot(
        res.pendingTail
          ? sourceText.slice(0, Math.max(0, sourceText.length - res.pendingTail.length))
          : sourceText,
        res.translatedText,
        settings,
        res.usedEngine,
        res.usedFallback,
      );
    }
    if (res.hasCommitted || flush) {
      state.showingTranslation = true;
    }
    if (flush) {
      state.streamActive = false;
      state.pendingTail = "";
    }
  } catch (error) {
    if (disposed || !bodyEl.isConnected) return;
    state.streamActive = false;
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintStandaloneStream.cancel();
    state.streamInflight = false;
    state.loading = false;
    if (!disposed && bodyEl.isConnected) {
      const nextFlush = state.streamNeedsFlush;
      const nextFollowup = state.streamNeedsFollowup;
      state.streamNeedsFlush = false;
      state.streamNeedsFollowup = false;
      syncStandaloneRender(bodyEl, state, getSettings());
      if (nextFlush) {
        scheduleStandaloneStreamTick(bodyEl, 80, { flush: true });
      } else if (nextFollowup && state.streamActive) {
        scheduleStandaloneStreamTick(bodyEl, STREAM_FOLLOWUP_MS, { flush: false });
      }
    }
  }
}

async function runStandaloneTranslate(bodyEl, { force = false } = {}) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const settings = getSettings();
  const state = getStandaloneState(bodyEl);
  if (state.loading) return;

  const sourceText = extractReasoningText(bodyEl);
  if (!sourceText) return;
  const sourceHash = hashText(sourceText);

  if (
    !force &&
    state.translatedText &&
    state.sourceHash === sourceHash &&
    state.targetLang === settings.targetLang &&
    state.requestedEngine === settings.engine
  ) {
    state.showingTranslation = true;
    state.error = null;
    syncStandaloneRender(bodyEl, state, settings);
    return;
  }

  state.loading = true;
  state.loadingText = "";
  state.error = null;
  syncStandaloneRender(bodyEl, state, settings);

  const paintStandaloneToken = createTokenPaintThrottle((partialText) => {
    if (disposed || !bodyEl.isConnected || state.userStopped) return;
    state.translatedText = partialText;
    state.usedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    syncStandaloneRender(bodyEl, state, getSettings());
  });

  try {
    const res = await translationClient.translate(sourceText, settings, {
      bypassCache: force,
      onProgress: (partialText) => paintStandaloneToken.push(partialText),
      onStatus: (status) => {
        if (disposed || !bodyEl.isConnected) return;
        if (status?.phase === "downloading") {
          const pairTag = status.pairKey
            ? ` (${String(status.pairKey).replace("->", "→")})`
            : "";
          state.loadingText = uiLabel(
            `모델 받는 중${pairTag} ${status.percent ?? 0}%…`,
            `Downloading${pairTag} ${status.percent ?? 0}%…`,
            getSettings(),
          );
          ensureStandaloneBar(bodyEl, state, getSettings());
        }
      },
    });
    paintStandaloneToken.cancel();
    if (disposed || !bodyEl.isConnected) return;
    state.sourceText = sourceText;
    state.sourceHash = sourceHash;
    state.translatedText = res.translatedText;
    state.usedEngine = res.usedEngine;
    state.usedFallback = Boolean(res.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
  } catch (error) {
    if (disposed || !bodyEl.isConnected) return;
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintStandaloneToken.cancel();
    state.loading = false;
    state.loadingText = "";
    if (!disposed && bodyEl.isConnected) {
      syncStandaloneRender(bodyEl, state, getSettings());
    }
  }
}

async function onStandaloneButtonClick(bodyEl) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const settings = getSettings();
  const state = getStandaloneState(bodyEl);
  if (state.loading) return;

  if (state.streamActive) {
    state.streamActive = false;
    state.userStopped = true;
    state.showingTranslation = false;
    syncStandaloneRender(bodyEl, state, settings);
    return;
  }

  if (settings.streamTranslate && isStandaloneBodyLive(bodyEl)) {
    state.userStopped = false;
    state.streamActive = true;
    state.error = null;
    await runStandaloneStreamStep(bodyEl, { flush: false });
    return;
  }

  const currentText = extractReasoningText(bodyEl);
  const currentHash = hashText(currentText);
  if (
    state.translatedText &&
    state.sourceHash === currentHash &&
    state.targetLang === settings.targetLang &&
    (state.showingTranslation || state.requestedEngine === settings.engine) &&
    !state.error
  ) {
    state.showingTranslation = !state.showingTranslation;
    syncStandaloneRender(bodyEl, state, settings);
    return;
  }

  await runStandaloneTranslate(bodyEl, { force: false });
}

function scanStandaloneReasoningBodies(settings) {
  if (disposed || typeof document === "undefined") return;
  const candidates = new Set();
  for (const el of document.querySelectorAll(
    "div.cursor-auto.ms-7.max-h-96.overflow-auto.select-text",
  )) {
    if (el.closest('div[data-v2-item-type="reasoning"]')) continue;
    candidates.add(el);
  }

  for (const prev of [...knownStandaloneBodies]) {
    if (!prev.isConnected || !candidates.has(prev)) {
      cleanupStandaloneBody(prev);
    }
  }

  for (const bodyEl of candidates) {
    const state = getStandaloneState(bodyEl);
    syncStandaloneRender(bodyEl, state, settings);

    const text = extractReasoningText(bodyEl);
    if (!text) continue;

    const live = isStandaloneBodyLive(bodyEl);
    if (live) {
      if (
        settings.streamTranslate &&
        (state.streamActive || (settings.autoTranslate && !state.userStopped))
      ) {
        if (
          !state.streamActive &&
          settings.skipAlreadyTarget &&
          looksLikeTargetLang(text, settings.targetLang)
        ) {
          continue;
        }
        state.streamActive = true;
        if (!state.error && text !== state.lastObservedText) {
          state.lastObservedText = text;
          scheduleStandaloneStreamTick(bodyEl, STREAM_THROTTLE_MS, {
            flush: false,
          });
        }
      }
      continue;
    }

    if (state.streamActive) {
      scheduleStandaloneStreamTick(bodyEl, 120, { flush: true });
      continue;
    }

    if (!settings.autoTranslate || state.userStopped) continue;
    if (
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      continue;
    }
    const textHash = hashText(text);
    if (
      state.loading ||
      state.error ||
      (state.translatedText &&
        state.sourceHash === textHash &&
        state.targetLang === settings.targetLang)
    ) {
      continue;
    }
    if (state.lastObservedText === text && state.autoTimer !== null) continue;
    state.lastObservedText = text;
    clearTimeout(state.autoTimer);
    state.autoTimer = setTimeout(() => {
      state.autoTimer = null;
      if (!disposed && bodyEl.isConnected) {
        runStandaloneTranslate(bodyEl, { force: false });
      }
    }, AUTO_SETTLE_MS);
  }
}

function hydrateRowFromCacheOrSnapshot(row, state, settings) {
  if (!settings.autoTranslate || state.translatedText || state.loading || state.error) {
    return;
  }
  const header = getBubbleHeader(row);
  if (!header || !isBubbleExpanded(row, header)) return;
  const detailsWrap = getDetailsWrap(row, header);
  const text = extractReasoningText(detailsWrap);
  if (!text) return;

  const hit = translationClient.peekCache?.(text, settings);
  if (hit) {
    state.sourceText = text;
    state.sourceHash = hashText(text);
    state.translatedText = hit.translatedText;
    state.usedEngine = hit.usedEngine;
    state.usedFallback = Boolean(hit.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    return;
  }

  const snap = findMatchingSnapshot(text, settings);
  if (snap) {
    state.sourceText = text;
    state.sourceHash = snap.exact ? hashText(text) : "";
    state.translatedText = snap.tr;
    state.streamPendingTail = snap.exact ? "" : snap.tail || "";
    state.usedEngine = snap.usedEngine;
    state.usedFallback = Boolean(snap.usedFallback);
    state.requestedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    // Immediately refresh remaining tail without waiting 700ms if only a prefix matched.
    if (!snap.exact) {
      enqueueAutoTranslate(row);
    }
  }
}

function scanReasoningRows() {
  if (disposed || typeof document === "undefined") return;
  const settings = getSettings();

  for (const prevRow of [...knownRows]) {
    if (!prevRow.isConnected) {
      const prevState = bubbleStates.get(prevRow);
      if (prevState?.autoTimer) {
        clearTimeout(prevState.autoTimer);
        prevState.autoTimer = null;
      }
      if (prevState?.streamTimer) {
        clearTimeout(prevState.streamTimer);
        prevState.streamTimer = null;
      }
      knownRows.delete(prevRow);
    }
  }

  // Process standalone bodies first so any unmounting s1 container records its snapshot
  // before newly mounted div[data-v2-item-type="reasoning"] rows hydrate from it.
  scanStandaloneReasoningBodies(settings);

  const rows = [...document.querySelectorAll('div[data-v2-item-type="reasoning"]')];

  // Identify newly mounted rows in this batch; if >=3 appear together (thread load/switch),
  // treat completed rows as history so auto-expand does not cause scroll jump storms.
  const newRows = rows.filter((row) => !bubbleStates.has(row));
  const isHistoryBatch =
    Date.now() - mountTime < 800 || newRows.length >= 3;

  for (const row of newRows) {
    const state = getBubbleState(row);
    const header = getBubbleHeader(row);
    state.eligibleForAutoExpand = !isHistoryBatch || isBubbleThinking(row, header);
  }

  for (const row of rows) {
    const state = getBubbleState(row);
    attachUserCollapseTracker(row, state);
    maybeAutoExpandRow(row, state, settings);
    attachBubbleButton(row);
    hydrateRowFromCacheOrSnapshot(row, state, settings);
    syncBubbleRender(row, settings);
    scheduleCollapsedSummary(row, settings);
    scheduleAutoTranslate(row, settings);
  }

  scanLiveWorkRows(settings);
}

function scheduleScan() {
  if (disposed) return;
  // Throttle rather than debounce so continuous token streaming does not starve DOM scanning.
  if (scanTimer !== null) {
    scanPending = true;
    return;
  }
  scanTimer = setTimeout(() => {
    scanTimer = null;
    scanPending = false;
    scanReasoningRows();
    if (scanPending && !disposed) {
      scanPending = false;
      scheduleScan();
    }
  }, SCAN_THROTTLE_MS);
}

function isOwnMutation(mutation) {
  if (mutation.type === "attributes") {
    if (
      mutation.attributeName === "data-t3x-tt-mode" ||
      mutation.attributeName === "data-t3x-tt-live" ||
      mutation.attributeName === "data-t3x-tt-summary" ||
      mutation.attributeName === "data-state"
    ) {
      return true;
    }
  }
  const target = mutation.target;
  const el = target?.nodeType === 1 ? target : target?.parentElement;
  if (el && el.closest?.("[data-t3x-tt]")) {
    return true;
  }
  return false;
}

function ensureObserver() {
  if (observer || disposed || typeof MutationObserver !== "function") return;
  if (!document.body) return;

  observer = new MutationObserver((mutations) => {
    let relevant = false;
    let hasAddedReasoning = false;
    for (const m of mutations) {
      if (isOwnMutation(m)) continue;
      relevant = true;
      if (m.type === "childList" && m.addedNodes.length > 0) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (
            node.matches?.('div[data-v2-item-type="reasoning"]') ||
            node.querySelector?.('div[data-v2-item-type="reasoning"]')
          ) {
            hasAddedReasoning = true;
            break;
          }
        }
      }
      if (hasAddedReasoning) break;
    }
    if (hasAddedReasoning) {
      // Hydrate newly mounted reasoning rows immediately before the next paint to prevent raw-text flash.
      scanReasoningRows();
    } else if (relevant) {
      scheduleScan();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-expanded", "aria-label", "data-v2-item-type"],
  });
  if (!scrollHandler && typeof window !== "undefined") {
    scrollHandler = () => {
      if (getSettings().translateCollapsedSummary) {
        scheduleScan();
      }
    };
    window.addEventListener("scroll", scrollHandler, true);
  }
  scanReasoningRows();
}

function ThoughtOverlay({ embedded }) {
  React.useEffect(() => {
    if (embedded) return;
    ensureObserver();
    scheduleScan();
  }, [embedded]);

  return null;
}

const offSettings = host.storage.subscribe("settings", () => {
  if (disposed) return;
  const settings = getSettings();
  for (const row of knownRows) {
    if (!row.isConnected) {
      knownRows.delete(row);
      continue;
    }
    syncBubbleRender(row, settings);
    syncCollapsedSummaryRender(row, settings);
  }
  scheduleScan();
});

function formatSingleDiagnostic(diag, settings) {
  if (!diag) return "";
  const target = diag.engine || diag.endpointUrl || "";
  switch (diag.code) {
    case "invalid-url":
      return uiLabel(
        `입력한 URL(${target}) 형식이 올바르지 않습니다. http:// 또는 https://로 시작하는 주소를 입력하세요.`,
        `Invalid URL (${target}). Enter a URL starting with http:// or https://.`,
        settings,
      );
    case "mixed-content":
      return uiLabel(
        `브라우저 보안 정책(Mixed Content)으로 평문 HTTP(${target})에 직접 연결할 수 없습니다. HTTPS 주소(예: tailscale serve)를 사용하거나 t3x-server 백엔드가 필요합니다.`,
        `Blocked by browser Mixed Content for plain HTTP (${target}). Use an HTTPS URL (e.g. tailscale serve) or run with the t3x-server backend.`,
        settings,
      );
    case "http-403":
      if (target === "Ollama") {
        return uiLabel(
          "Ollama가 브라우저 요청을 거부했습니다 (HTTP 403). OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* 설정 후 Ollama를 재시작하거나 t3x-server 백엔드가 필요합니다.",
          "Ollama rejected the browser request (HTTP 403). Set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* and restart Ollama, or run with t3x-server.",
          settings,
        );
      }
      return uiLabel(
        `${target} 서버가 브라우저 요청을 거부했습니다 (HTTP 403). 서버의 CORS/Origin 허용 설정을 확인하세요.`,
        `${target} rejected the browser request (HTTP 403). Check the server's CORS/Origin settings.`,
        settings,
      );
    case "non-json":
      return uiLabel(
        `${target}에서 모델 목록 JSON 대신 다른 응답(HTML 등)을 반환했습니다. OpenAI 호환 API 포트가 맞는지 확인하세요.`,
        `${target} returned non-JSON content (such as HTML) instead of a model list. Verify the OpenAI-compatible API port.`,
        settings,
      );
    case "http-error":
      return uiLabel(
        `${target} 서버가 HTTP ${diag.status ?? "error"} 오류를 반환했습니다.`,
        `${target} returned HTTP ${diag.status ?? "error"}.`,
        settings,
      );
    case "timeout":
      return uiLabel(
        `${target} 서버 응답이 시간 초과되었습니다.`,
        `${target} timed out while listing models.`,
        settings,
      );
    case "cors-or-offline":
      return uiLabel(
        `${target} 서버에 연결하지 못했습니다 (서버 미실행, 방화벽, 또는 브라우저 CORS 차단).`,
        `Could not reach ${target} (offline, firewall, or blocked by browser CORS).`,
        settings,
      );
    default:
      return "";
  }
}

function formatLocalScanDescription(localScan, settings) {
  if (localScan.loading) {
    return uiLabel(
      "실행 중인 로컬/사설 LLM 모델을 검색하는 중…",
      "Scanning local / private LLM models…",
      settings,
    );
  }

  const diags = Array.isArray(localScan.diagnostics) ? localScan.diagnostics : [];
  const customDiag = diags.find((d) => d && d.custom);

  if (localScan.models.length > 0) {
    const base = uiLabel(
      `감지된 엔진: ${localScan.detectedEngines.join(", ")} (${localScan.models.length}개 모델). 선택하면 아래 URL과 모델이 자동 입력됩니다.`,
      `Detected: ${localScan.detectedEngines.join(", ")} (${localScan.models.length} models). Selecting fills Endpoint URL and Model below.`,
      settings,
    );
    if (customDiag) {
      const note = formatSingleDiagnostic(customDiag, settings);
      return note ? `${base} ${note}` : base;
    }
    return base;
  }

  if (customDiag) {
    return formatSingleDiagnostic(customDiag, settings);
  }

  const ollama403 = diags.find(
    (d) => d && d.engine === "Ollama" && d.code === "http-403",
  );
  if (ollama403) {
    return formatSingleDiagnostic(ollama403, settings);
  }

  const nonJson = diags.find((d) => d && d.code === "non-json");
  if (nonJson) {
    return formatSingleDiagnostic(nonJson, settings);
  }

  if (localScan.via === "direct" && localScan.backendUnavailable) {
    return uiLabel(
      "감지된 모델이 없습니다. Ollama나 LM Studio를 실행한 뒤 다시 감지하거나 아래에 직접 입력하세요. (현재 브라우저 직접 연결 모드라 Ollama는 OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:*, LM Studio는 CORS 허용, 원격 서버는 HTTPS가 필요합니다.)",
      "No models detected. Start Ollama or LM Studio and click Refresh, or enter details manually below. (In direct browser mode, Ollama needs OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:*, LM Studio needs CORS enabled, and remote servers need HTTPS.)",
      settings,
    );
  }

  return uiLabel(
    "감지된 모델이 없습니다. Ollama나 LM Studio를 실행한 뒤 다시 감지하거나 아래에 직접 입력하세요.",
    "No local models detected. Start Ollama or LM Studio and click Refresh, or enter details manually below.",
    settings,
  );
}

function formatMb(bytes) {
  const n = Number(bytes) || 0;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBergamotDescription(status, settings, pivotModels = []) {
  const pairLabel = (status?.pairKey || "en->ko").replace("->", " → ");
  const extraPivots = (pivotModels || []).filter(
    (item) => item?.pairKey && item.pairKey !== status?.pairKey,
  );
  const pivotSummary =
    extraPivots.length > 0
      ? uiLabel(
          ` · 캐시된 출발어 중역 모델: ${extraPivots.map((m) => m.pairKey.replace("->", "→")).join(", ")}`,
          ` · Cached source pivot models: ${extraPivots.map((m) => m.pairKey.replace("->", "→")).join(", ")}`,
          settings,
        )
      : "";
  if (status && status.supported === false) {
    return uiLabel(
      `${pairLabel} 오프라인 모델은 아직 제공되지 않습니다. 중국어 간체(zh-CN) 등 지원 언어를 선택하거나 MyMemory · 로컬 LLM을 사용해 주세요.`,
      `An offline model for ${pairLabel} is not available yet. Select a supported language (such as zh-CN) or use MyMemory / Local LLM.`,
      settings,
    );
  }
  if (status?.downloading) {
    const progressPart =
      status.totalBytes > 0
        ? ` (${formatMb(status.downloadedBytes)} / ${formatMb(status.totalBytes)})`
        : "";
    return uiLabel(
      `${pairLabel} 오프라인 모델을 내려받는 중… ${status.percent ?? 0}%${progressPart}`,
      `Downloading ${pairLabel} offline model… ${status.percent ?? 0}%${progressPart}`,
      settings,
    );
  }
  if (status?.error) {
    return uiLabel(
      `${pairLabel} 모델 준비 실패: ${status.error}`,
      `Failed to prepare ${pairLabel} model: ${status.error}`,
      settings,
    );
  }
  if (status?.installed) {
    const sizePart = status.totalBytes > 0 ? ` · ${formatMb(status.totalBytes)}` : "";
    const verPart = status.version ? `v${status.version}` : "";
    const meta = [verPart, sizePart.replace(/^ · /, "")].filter(Boolean).join(" · ");
    return uiLabel(
      `${pairLabel} 오프라인 모델 설치됨${meta ? ` (${meta})` : ""}. 비영어 원문(한·일·중·유럽어 등 10개 언어)은 첫 번역 시 출발어→en 모델을 자동 캐시해 영어 중역으로 오프라인 번역합니다.${pivotSummary}`,
      `${pairLabel} offline model installed${meta ? ` (${meta})` : ""}. Non-English sources (10 languages including ko/ja/zh/EU) auto-cache source→en on first use for offline English-pivot translation.${pivotSummary}`,
      settings,
    );
  }
  return uiLabel(
    `${pairLabel} 모델이 설치되지 않았습니다. 최초 1회 jsDelivr CDN에서 Mozilla Bergamot 오프라인 모델을 내려받으며(약 48~52 MB · MPL-2.0), 비영어 원문은 필요 시 출발어→en 모델을 자동 캐시해 중역합니다.${pivotSummary}`,
    `${pairLabel} model is not installed yet. Downloads once from jsDelivr CDN (Mozilla Bergamot · ~48-52 MB · MPL-2.0); non-English sources auto-cache source→en on demand for offline pivot translation.${pivotSummary}`,
    settings,
  );
}

function Settings({ ui }) {
  host.useLang();
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const stored = host.storage.use("settings", DEFAULT_SETTINGS);
  const settings = normalizeSettings(stored);
  const [cacheMessage, setCacheMessage] = React.useState("");
  const [clearing, setClearing] = React.useState(false);
  const [bergamotStatus, setBergamotStatus] = React.useState({
    pairKey: resolveBergamotDefaultPair(settings.targetLang).pairKey,
    supported: true,
    installed: false,
    downloading: false,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    version: "",
    error: "",
  });
  const [bergamotBusy, setBergamotBusy] = React.useState(false);
  const [bergamotPivotModels, setBergamotPivotModels] = React.useState([]);
  const [localScan, setLocalScan] = React.useState({
    loading: false,
    models: [],
    detectedEngines: [],
    diagnostics: [],
    via: "",
    backendUnavailable: false,
    scanned: false,
  });

  const updateSettings = (patch) => {
    host.storage.set("settings", { ...settings, ...patch });
  };

  const runLocalModelScan = async (customEndpoint = settings.endpointUrl) => {
    setLocalScan((prev) => ({ ...prev, loading: true }));
    try {
      const res = await detectLocalModels(host, customEndpoint);
      if (!mountedRef.current) return;
      setLocalScan({
        loading: false,
        models: res.models || [],
        detectedEngines: res.detectedEngines || [],
        diagnostics: res.diagnostics || [],
        via: res.via || "",
        backendUnavailable: Boolean(res.backendUnavailable),
        scanned: true,
      });
    } catch {
      if (!mountedRef.current) return;
      setLocalScan({
        loading: false,
        models: [],
        detectedEngines: [],
        diagnostics: [],
        via: "",
        backendUnavailable: false,
        scanned: true,
      });
    }
  };

  const usesLocalLlm =
    settings.engine === "openai-compatible" ||
    settings.fallbackEngine === "openai-compatible";

  const usesBergamot =
    settings.engine === "bergamot" || settings.fallbackEngine === "bergamot";

  const refreshBergamotStatus = React.useCallback(async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    try {
      const [st, pivots] = await Promise.all([
        mgr.getModelStatus(settings.targetLang),
        typeof mgr.getInstalledPivotModels === "function"
          ? mgr.getInstalledPivotModels()
          : Promise.resolve([]),
      ]);
      if (!mountedRef.current) return;
      setBergamotStatus(st);
      setBergamotPivotModels(pivots || []);
    } catch {
      // Ignore cache probe failure
    }
  }, [settings.targetLang]);

  React.useEffect(() => {
    if (!usesBergamot) return;
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    let active = true;
    Promise.all([
      mgr.getModelStatus(settings.targetLang),
      typeof mgr.getInstalledPivotModels === "function"
        ? mgr.getInstalledPivotModels()
        : Promise.resolve([]),
    ])
      .then(([st, pivots]) => {
        if (active) {
          setBergamotStatus(st);
          setBergamotPivotModels(pivots || []);
        }
      })
      .catch(() => {});
    const targetPairKey = resolveBergamotDefaultPair(settings.targetLang).pairKey;
    const unsub = mgr.subscribe((pairKey, st) => {
      if (!active) return;
      if (pairKey === targetPairKey) {
        setBergamotStatus((prev) => ({
          pairKey,
          supported: prev.supported,
          installed: st.phase === "ready",
          downloading: st.phase === "downloading",
          percent: st.percent || 0,
          downloadedBytes: st.downloadedBytes || 0,
          totalBytes: st.totalBytes || 0,
          version: st.version || "",
          error: st.error || "",
        }));
      }
      if (pairKey.endsWith("->en") && (st.phase === "ready" || st.phase === "idle")) {
        mgr.getInstalledPivotModels?.().then((pivots) => {
          if (active) setBergamotPivotModels(pivots || []);
        }).catch(() => {});
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [usesBergamot, settings.targetLang]);

  const handleDownloadBergamot = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    setBergamotBusy(true);
    try {
      await mgr.downloadModelForTarget(settings.targetLang);
      if (mountedRef.current) await refreshBergamotStatus();
    } catch (error) {
      if (!mountedRef.current) return;
      setBergamotStatus((prev) => ({
        ...prev,
        downloading: false,
        error: String(error?.message ?? error),
      }));
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  const handleRemoveBergamot = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    setBergamotBusy(true);
    try {
      await mgr.removeModelForTarget(settings.targetLang);
      if (mountedRef.current) await refreshBergamotStatus();
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  const handleRemovePivotModels = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr || typeof mgr.removeModelPair !== "function") return;
    setBergamotBusy(true);
    try {
      const targetPairKey = resolveBergamotDefaultPair(settings.targetLang).pairKey;
      for (const item of bergamotPivotModels) {
        if (item?.pairKey && item.pairKey !== targetPairKey) {
          await mgr.removeModelPair(item.pairKey);
        }
      }
      if (mountedRef.current) await refreshBergamotStatus();
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  React.useEffect(() => {
    if (!usesLocalLlm) return;
    let active = true;
    setLocalScan((prev) => ({ ...prev, loading: true }));
    detectLocalModels(host, settings.endpointUrl)
      .then((res) => {
        if (!active) return;
        setLocalScan({
          loading: false,
          models: res.models || [],
          detectedEngines: res.detectedEngines || [],
          diagnostics: res.diagnostics || [],
          via: res.via || "",
          backendUnavailable: Boolean(res.backendUnavailable),
          scanned: true,
        });
      })
      .catch(() => {
        if (!active) return;
        setLocalScan({
          loading: false,
          models: [],
          detectedEngines: [],
          diagnostics: [],
          via: "",
          backendUnavailable: false,
          scanned: true,
        });
      });
    return () => {
      active = false;
    };
  }, [usesLocalLlm]);

  const handleClearCache = async () => {
    setClearing(true);
    setCacheMessage("");
    try {
      translationClient.clearMemoryCache();
      let serverCleared = 0;
      let serverSkipped = false;
      if (host.server?.call) {
        try {
          const res = await host.server.call("clearCache");
          serverCleared = res?.cleared ?? 0;
        } catch (err) {
          if (isServerUnavailableError(err)) {
            serverSkipped = true;
          } else {
            throw err;
          }
        }
      }
      if (!mountedRef.current) return;
      setCacheMessage(
        serverSkipped
          ? uiLabel(
              "메모리 번역 캐시를 비웠습니다.",
              "Cleared in-memory translation cache.",
              settings,
            )
          : uiLabel(
              `캐시를 비웠습니다 (서버 ${serverCleared}건 정리).`,
              `Cleared translation cache (${serverCleared} server entries).`,
              settings,
            ),
      );
    } catch (error) {
      if (!mountedRef.current) return;
      setCacheMessage(String(error?.message ?? error));
    } finally {
      if (mountedRef.current) setClearing(false);
    }
  };

  const currentLangItem =
    TARGET_LANGS.find((l) => l.id === settings.targetLang) || TARGET_LANGS[0];
  const engineLabel =
    ENGINE_LABELS[settings.engine] || ENGINE_LABELS.mymemory;
  const fallbackLabel =
    FALLBACK_ENGINE_LABELS[settings.fallbackEngine] ||
    FALLBACK_ENGINE_LABELS.none;
  const fallbackOptions = Object.entries(FALLBACK_ENGINE_LABELS).filter(
    ([id]) => id === "none" || id !== settings.engine,
  );
  let normalizedEndpoint = settings.endpointUrl;
  if (normalizedEndpoint) {
    try {
      normalizedEndpoint = resolveOpenAiChatUrl(normalizedEndpoint).toString();
    } catch {
      // Keep raw value if incomplete while user is typing
    }
  }
  const selectedLocalKey =
    normalizedEndpoint && settings.model
      ? `${normalizedEndpoint}::${settings.model}`
      : "";
  const matchedLocalModel = localScan.models.find(
    (m) => `${m.endpointUrl}::${m.model}` === selectedLocalKey,
  );
  const displayLabel =
    DISPLAY_MODES[settings.displayMode] || DISPLAY_MODES.replace;
  const uiLangLabel = UI_LANGS[settings.uiLang] || UI_LANGS.auto;

  return h(
    React.Fragment,
    null,
    h(
      ui.Section,
      { title: uiLabel("기본 동작", "Behavior", settings) },
      h(ui.Row, {
        title: uiLabel("플러그인 UI 언어", "Plugin UI language", settings),
        description: uiLabel(
          "버블 버튼과 이 설정 화면의 표시 언어를 선택합니다.",
          "Display language for the bubble button and this settings panel.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.uiLang,
            onValueChange: (v) => {
              if (v && VALID_UI_LANGS.has(v)) {
                updateSettings({ uiLang: v });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              uiLabel(uiLangLabel.ko, uiLangLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(UI_LANGS).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("자동 번역", "Auto translate", settings),
        description: uiLabel(
          "끄면 Thought 버블 끝의 버튼을 눌렀을 때만 번역합니다. 켜면 펼쳐진 버블이 끝날 때 자동으로 번역합니다.",
          "When off, translates only when clicking the button on a Thought bubble. When on, translates settled expanded bubbles automatically.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.autoTranslate,
          onCheckedChange: (checked) =>
            updateSettings({ autoTranslate: Boolean(checked) }),
          "aria-label": uiLabel("자동 번역", "Auto translate", settings),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "실시간 스트리밍 번역 (실험적)",
          "Streaming translation (Experimental)",
          settings,
        ),
        description: uiLabel(
          "추론(Thinking)이 진행되는 동안 완성된 문장·문단 단위로 증분 번역합니다. 수동 모드에서는 진행 중 버블의 번역 버튼을 누르면 추적하며, 자동 번역과 함께 켜면 진행 중 버블을 자동 추적합니다. (API 호출량이 늘어날 수 있습니다.)",
          "Incrementally translates completed sentences and paragraphs while Thinking is in progress. Click Translate on a streaming bubble in manual mode, or combine with Auto translate to follow active bubbles automatically. (May use more API calls.)",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.streamTranslate,
          onCheckedChange: (checked) =>
            updateSettings({ streamTranslate: Boolean(checked) }),
          "aria-label": uiLabel(
            "실시간 스트리밍 번역 (실험적)",
            "Streaming translation (Experimental)",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "접힌 버블 1줄 요약 번역",
          "Translate collapsed bubble summaries",
          settings,
        ),
        description: uiLabel(
          "접혀 있는 Thought 버블을 펼치지 않아도 헤더의 1줄 요약을 화면에 보이는 항목부터 번역합니다.",
          "Translates the 1-line summary shown on collapsed Thought bubble headers (visible viewport first) without expanding them.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.translateCollapsedSummary,
          onCheckedChange: (checked) =>
            updateSettings({ translateCollapsedSummary: Boolean(checked) }),
          "aria-label": uiLabel(
            "접힌 버블 1줄 요약 번역",
            "Translate collapsed bubble summaries",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "새 추론 버블 자동 펼치기 (실험적)",
          "Auto-expand new reasoning bubbles (Experimental)",
          settings,
        ),
        description: uiLabel(
          "새로 생성되는 Thinking / Thought 버블을 기본으로 펼칩니다. 과거 대화 버블은 건드리지 않아 스크롤 폭주를 방지하며, 직접 접은 버블은 다시 펼치지 않습니다.",
          "Automatically expands newly created Thinking / Thought bubbles. Existing history rows are left collapsed to avoid scroll jumps, and manually collapsed bubbles stay collapsed.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.autoExpandReasoning,
          onCheckedChange: (checked) =>
            updateSettings({ autoExpandReasoning: Boolean(checked) }),
          "aria-label": uiLabel(
            "새 추론 버블 자동 펼치기 (실험적)",
            "Auto-expand new reasoning bubbles (Experimental)",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel("표시 방식", "Display mode", settings),
        description: uiLabel(
          "번역 결과를 원문 대신 보여줄지, 원문 아래에 함께 붙일지 선택합니다.",
          "Choose whether translations replace the original block or appear below it.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.displayMode,
            onValueChange: (v) => {
              if (v && VALID_DISPLAY_MODES.has(v)) {
                updateSettings({ displayMode: v });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              uiLabel(displayLabel.ko, displayLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(DISPLAY_MODES).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("목표 언어", "Target language", settings),
        description: uiLabel(
          "Thought 버블을 번역할 대상 언어입니다.",
          "Target language for translated Thought bubbles.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.targetLang,
            onValueChange: (v) => {
              if (v) updateSettings({ targetLang: v });
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              uiLabel(currentLangItem.ko, currentLangItem.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            TARGET_LANGS.map((item) =>
              h(
                ui.SelectItem,
                { key: item.id, value: item.id },
                uiLabel(item.ko, item.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel(
          "이미 목표 언어면 자동 번역 건너뛰기",
          "Skip auto-translation when already in target language",
          settings,
        ),
        description: uiLabel(
          "한국어 등 목표 언어로 작성된 추론은 불필요하게 재번역하지 않습니다.",
          "Avoids redundant translation requests if reasoning is already in the target language.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.skipAlreadyTarget,
          onCheckedChange: (checked) =>
            updateSettings({ skipAlreadyTarget: Boolean(checked) }),
          "aria-label": uiLabel(
            "이미 목표 언어면 자동 번역 건너뛰기",
            "Skip auto-translation when already in target language",
            settings,
          ),
        }),
      }),
    ),

    h(
      ui.Section,
      { title: uiLabel("번역 엔진", "Translation engine", settings) },
      h(ui.Row, {
        title: uiLabel("기본 엔진", "Engine", settings),
        description: uiLabel(
          "MyMemory는 설정 없이 바로 동작합니다(원문이 외부 API로 전송). 오프라인 로컬 번역기(Firefox Bergamot)나 로컬 LLM을 선택하면 원문을 외부로 보내지 않고 번역합니다.",
          "MyMemory works out of the box (sends thought text externally). Choose Offline Local NMT (Firefox Bergamot) or Local LLM to keep translations fully local.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.engine,
            onValueChange: (v) => {
              if (v && VALID_ENGINES.has(v)) updateSettings({ engine: v });
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-72" },
            h(
              ui.SelectValue,
              null,
              uiLabel(engineLabel.ko, engineLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(ENGINE_LABELS).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("폴백 엔진", "Fallback engine", settings),
        description: uiLabel(
          "기본 엔진이 연결 실패·CORS 차단·한도 초과 등으로 실패했을 때만 시도할 예비 엔진을 선택합니다. 기본값(사용 안 함)에서는 로컬 원문이 외부로 자동 전송되지 않습니다.",
          "Optional backup engine tried only when the primary engine fails (offline, CORS, quota, etc.). Disabled by default so local thought text is never sent externally without consent.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.fallbackEngine,
            onValueChange: (v) => {
              if (v && VALID_FALLBACK_ENGINES.has(v)) {
                updateSettings({
                  fallbackEngine: v === settings.engine ? "none" : v,
                });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-72" },
            h(
              ui.SelectValue,
              null,
              uiLabel(fallbackLabel.ko, fallbackLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            fallbackOptions.map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      usesBergamot
        ? h(ui.Row, {
            title: uiLabel(
              "오프라인 모델 (Firefox Bergamot)",
              "Offline model (Firefox Bergamot)",
              settings,
            ),
            description: formatBergamotDescription(
              bergamotStatus,
              settings,
              bergamotPivotModels,
            ),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              bergamotPivotModels.some(
                (m) => m?.pairKey && m.pairKey !== bergamotStatus.pairKey,
              )
                ? h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: bergamotBusy || bergamotStatus.downloading,
                      onClick: handleRemovePivotModels,
                    },
                    uiLabel("중역 캐시 삭제", "Clear pivot models", settings),
                  )
                : null,
              bergamotStatus.installed
                ? h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: bergamotBusy || bergamotStatus.downloading,
                      onClick: handleRemoveBergamot,
                    },
                    uiLabel("모델 삭제", "Remove model", settings),
                  )
                : h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled:
                        bergamotBusy ||
                        bergamotStatus.downloading ||
                        bergamotStatus.supported === false,
                      onClick: handleDownloadBergamot,
                    },
                    bergamotStatus.supported === false
                      ? uiLabel("미지원 언어", "Unsupported", settings)
                      : bergamotStatus.downloading
                        ? uiLabel(
                            `받는 중 ${bergamotStatus.percent ?? 0}%…`,
                            `Downloading ${bergamotStatus.percent ?? 0}%…`,
                            settings,
                          )
                        : uiLabel("모델 내려받기", "Download model", settings),
                  ),
            ),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("감지된 로컬 모델", "Detected local models", settings),
            description: formatLocalScanDescription(localScan, settings),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              h(
                ui.Select,
                {
                  value: matchedLocalModel
                    ? `${matchedLocalModel.endpointUrl}::${matchedLocalModel.model}`
                    : "__none__",
                  disabled: localScan.loading || localScan.models.length === 0,
                  onValueChange: (v) => {
                    const hit = localScan.models.find(
                      (m) => `${m.endpointUrl}::${m.model}` === v,
                    );
                    if (hit) {
                      updateSettings({
                        endpointUrl: hit.endpointUrl,
                        model: hit.model,
                      });
                    }
                  },
                },
                h(
                  ui.SelectTrigger,
                  { size: "sm", className: "w-56" },
                  h(
                    ui.SelectValue,
                    null,
                    localScan.loading
                      ? uiLabel("감지 중…", "Scanning…", settings)
                      : localScan.models.length === 0
                        ? uiLabel("감지된 모델이 없습니다.", "No models detected.", settings)
                        : matchedLocalModel
                          ? matchedLocalModel.label
                          : uiLabel("로컬 모델 선택…", "Select local model…", settings),
                  ),
                ),
                h(
                  ui.SelectPopup,
                  { align: "end", alignItemWithTrigger: false },
                  localScan.models.length === 0
                    ? h(
                        ui.SelectItem,
                        { value: "__none__", disabled: true },
                        uiLabel("감지된 모델이 없습니다.", "No models detected.", settings),
                      )
                    : localScan.models.map((m) => {
                        const val = `${m.endpointUrl}::${m.model}`;
                        return h(ui.SelectItem, { key: val, value: val }, m.label);
                      }),
                ),
              ),
              h(
                ui.Button,
                {
                  size: "xs",
                  variant: "outline",
                  disabled: localScan.loading,
                  onClick: () => runLocalModelScan(settings.endpointUrl),
                },
                localScan.loading
                  ? uiLabel("검색 중…", "Scanning…", settings)
                  : uiLabel("다시 감지", "Refresh", settings),
              ),
            ),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("엔드포인트 URL", "Endpoint URL", settings),
            description: uiLabel(
              "로컬/테일넷 서버 주소(베이스 URL만 입력해도 자동 인식). 입력 후 위 '다시 감지'를 누르면 해당 서버의 모델 목록을 불러옵니다.",
              "Local or private/Tailnet server URL (base URL is auto-resolved). Enter a URL and click Refresh above to list its models.",
              settings,
            ),
            control: h(ui.Input, {
              size: "sm",
              className: "w-full sm:w-72",
              value: settings.endpointUrl,
              placeholder: "http://127.0.0.1:11434 또는 https://your-host.ts.net:8443",
              onChange: (e) => updateSettings({ endpointUrl: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === "Enter") {
                  runLocalModelScan(e.currentTarget.value);
                }
              },
            }),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("모델 이름", "Model", settings),
            description: uiLabel(
              "로컬 서버에 로드된 모델 이름",
              "Model ID installed on your local server",
              settings,
            ),
            control: h(ui.Input, {
              size: "sm",
              className: "w-full sm:w-60",
              value: settings.model,
              placeholder: "qwen2.5:7b",
              onChange: (e) => updateSettings({ model: e.target.value }),
            }),
          })
        : null,
    ),

    h(
      ui.Section,
      { title: uiLabel("캐시 및 관리", "Cache & maintenance", settings) },
      h(ui.Row, {
        title: uiLabel("번역 캐시 비우기", "Clear translation cache", settings),
        description:
          cacheMessage ||
          uiLabel(
            "메모리와 로컬 디스크 캐시에 저장된 번역 결과를 모두 삭제합니다.",
            "Removes cached translations from memory and local disk.",
            settings,
          ),
        control: h(
          ui.Button,
          {
            size: "xs",
            variant: "outline",
            disabled: clearing,
            onClick: handleClearCache,
          },
          clearing
            ? uiLabel("비우는 중…", "Clearing…", settings)
            : uiLabel("캐시 비우기", "Clear cache", settings),
        ),
      }),
    ),
  );
}

host.register("chat.overlay", ThoughtOverlay);
host.settings(Settings);

if (typeof document !== "undefined" && document.body) {
  ensureObserver();
}

return () => {
  disposed = true;
  translationClient.dispose?.();
  offSettings?.();
  observer?.disconnect();
  observer = null;
  if (scrollHandler && typeof window !== "undefined") {
    window.removeEventListener("scroll", scrollHandler, true);
    scrollHandler = null;
  }
  clearTimeout(scanTimer);
  scanTimer = null;
  scanPending = false;
  autoQueue.length = 0;
  queuedRows.clear();
  summaryQueue.length = 0;
  queuedSummaryRows.clear();

  for (const row of knownRows) {
    const state = bubbleStates.get(row);
    if (state?.autoTimer) {
      clearTimeout(state.autoTimer);
      state.autoTimer = null;
    }
    if (state?.streamTimer) {
      clearTimeout(state.streamTimer);
      state.streamTimer = null;
    }
  }
  knownRows.clear();

  for (const btn of [...knownLiveButtons]) {
    cleanupLiveButton(btn);
  }
  knownLiveButtons.clear();

  for (const bodyEl of [...knownStandaloneBodies]) {
    cleanupStandaloneBody(bodyEl);
  }
  knownStandaloneBodies.clear();

  if (typeof document !== "undefined") {
    for (const el of document.querySelectorAll("[data-t3x-tt]")) {
      el.remove();
    }
    for (const el of document.querySelectorAll("[data-t3x-tt-mode]")) {
      el.removeAttribute("data-t3x-tt-mode");
    }
    for (const el of document.querySelectorAll("[data-t3x-tt-live]")) {
      el.removeAttribute("data-t3x-tt-live");
    }
    for (const el of document.querySelectorAll("[data-t3x-tt-summary]")) {
      el.removeAttribute("data-t3x-tt-summary");
    }
  }
};
