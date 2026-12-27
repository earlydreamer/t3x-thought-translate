// UI integration & DOM lifecycle orchestration for t3x-thought-translate.
// Loaded last in `entries.web` inside `function (host) { ... }`. Do NOT use import/export.

const MAX_AUTO_CONCURRENCY = 2;
const AUTO_SETTLE_MS = 700;
const STREAM_THROTTLE_MS = 250;
const STREAM_FOLLOWUP_MS = 120;
const SCAN_THROTTLE_MS = 120;
const LIVE_HEADING_SETTLE_MS = 450;

const translationClient = createTranslationClient(host);
const bubbleStates = new WeakMap();
const knownRows = new Set();
const liveStates = new WeakMap();
const knownLiveButtons = new Set();
const standaloneStates = new WeakMap();
const knownStandaloneBodies = new Set();
const observedDocuments = new Map();

let disposed = false;
let scanTimer = null;
let scanPending = false;
const mountTime = Date.now();
let programmaticClick = false;
let autoRunning = 0;
const autoQueue = [];
const queuedRows = new Set();
const summaryQueue = [];
const queuedSummaryRows = new Set();
let summaryRunning = 0;
const slotWarmupInflight = new Map();

function getSettings() {
  return normalizeSettings(host.storage.get("settings", DEFAULT_SETTINGS));
}

function maybeWarmupLocalSlots(settings) {
  const s = normalizeSettings(settings);
  if (
    s.engine !== "openai-compatible" ||
    s.localLlmConcurrencyMode !== "auto" ||
    !s.endpointUrl
  ) {
    return;
  }
  const info = translationClient.getCachedLocalConcurrency?.(s);
  if (info?.detectedSlots != null || info?.source !== "none") {
    return;
  }
  const key = `${s.endpointUrl}|${s.model}`;
  if (slotWarmupInflight.has(key)) return;
  const p = Promise.resolve()
    .then(() => translationClient.resolveLocalConcurrency?.(s))
    .then(() => {
      if (!disposed) {
        drainAutoQueue();
        drainSummaryQueue();
      }
    })
    .catch(() => {})
    .finally(() => {
      if (slotWarmupInflight.get(key) === p) {
        slotWarmupInflight.delete(key);
      }
    });
  slotWarmupInflight.set(key, p);
}

function getAutoQueueConcurrency(settings) {
  const s = normalizeSettings(settings);
  const info = translationClient.getCachedLocalConcurrency?.(s);
  return Math.max(1, Number(info?.queueConcurrency) || MAX_AUTO_CONCURRENCY);
}

// Inject newly completed paragraphs into an active parallel stream session without premature flush
// (진행 중 병렬 스트림 세션에 새 완성 문단만 안전 투입 — 성급한 flush 금지).
function scheduleParallelStreamFeed(
  state,
  { isTargetAlive, isStopped, getSession, extractText },
) {
  const latestSettings = getSettings();
  const session = getSession();
  if (!session?.canAcceptParallel?.(latestSettings) || state.parallelFeedTimer) {
    return;
  }
  state.parallelFeedTimer = setTimeout(() => {
    state.parallelFeedTimer = null;
    if (
      disposed ||
      !isTargetAlive() ||
      isStopped() ||
      !(state.streamInflight ?? state.inflight)
    ) {
      return;
    }
    const latestText = extractText();
    if (!latestText) return;
    getSession()?.pushInput?.(latestText, getSettings(), { flush: false });
  }, STREAM_THROTTLE_MS);
}

function getBubbleState(row) {
  let state = bubbleStates.get(row);
  if (!state) {
    state = {
      row,
      sourceText: "",
      sourceHash: "",
      translatedText: "",
      committedTranslatedText: "",
      committedSourceText: "",
      usedEngine: "",
      usedFallback: false,
      requestedEngine: "",
      targetLang: "",
      showingTranslation: false,
      loading: false,
      loadingOwner: null,
      streamLoadingOwner: null,
      loadingText: "",
      error: null,
      autoTimer: null,
      lastObservedText: "",
      streamSession: null,
      streamActive: false,
      streamInflight: false,
      streamNeedsFollowup: false,
      streamNeedsFlush: false,
      streamTimer: null,
      parallelFeedTimer: null,
      streamPendingTail: "",
      streamRunGen: 0,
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

function syncButtonAppearance(btn, state, isLiveStreaming, settings) {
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

  if (isLiveStreaming) {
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

function updateButtonAppearance(row, state, settings) {
  const header = getBubbleHeader(row);
  const btn = header?.querySelector(':scope > [data-t3x-tt="btn"]');
  syncButtonAppearance(
    btn,
    state,
    Boolean(state.streamActive && isBubbleThinking(row, header)),
    settings,
  );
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
  renderResultBox(container, {
    settings,
    state,
    streamingNow,
    pendingTail: state.streamPendingTail,
    allowRetrySettings: true,
    onToggle: () => {
      stopStreamForBubble(state, { userStopped: true });
      state.error = null;
      state.showingTranslation = false;
      syncBubbleRender(row, getSettings());
    },
    onRetry: () => {
      stopStreamForBubble(state, { userStopped: false, clearCommitted: true });
      state.streamSession?.reset();
      runTranslation(row, { force: true });
    },
    onSettings: () => host.openSettings?.(),
    applyMode: (mode) => detailsWrap.setAttribute("data-t3x-tt-mode", mode),
  });
}

async function runTranslation(row, { force = false } = {}) {
  if (disposed || !row || !row.isConnected) return;
  const settings = getSettings();
  maybeWarmupLocalSlots(settings);
  const state = getBubbleState(row);
  if (state.loading) return;
  stopStreamForBubble(state, {
    userStopped: false,
    clearCommitted: true,
    bumpGen: true,
  });
  const startGen = state.streamRunGen || 0;

  let header = getBubbleHeader(row);
  if (!header) return;
  const toggle = getBubbleToggle(row, header) || header;

  if (
    toggle.hasAttribute?.("aria-expanded") &&
    toggle.getAttribute("aria-expanded") !== "true"
  ) {
    const expandToken = {};
    state.loading = true;
    state.loadingOwner = expandToken;
    updateButtonAppearance(row, state, settings);
    clickElementSafely(toggle);
    const loaded = await waitForBubbleContent(row);
    if (state.loadingOwner === expandToken) {
      state.loading = false;
      state.loadingOwner = null;
    }
    if (disposed || !row.isConnected || (state.streamRunGen || 0) !== startGen) {
      return;
    }
    if (!loaded) {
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
    if (!state.loadingOwner) state.loading = false;
    state.error = uiLabel(
      "번역할 추론 텍스트가 아직 없습니다.",
      "No reasoning text available to translate yet.",
      settings,
    );
    syncBubbleRender(row, settings);
    return;
  }

  await executeBubbleTranslate({
    state,
    sourceText,
    settings,
    force,
    translationClient,
    isAlive: () => !disposed && row.isConnected,
    getLatestSettings: getSettings,
    syncRender: (s) => syncBubbleRender(row, s),
    onDownloadStatus: () => updateButtonAppearance(row, state, getSettings()),
  });
}

function clearStreamRuntimeState(
  state,
  { clearCommitted = false, bumpGen = true } = {},
) {
  if (!state) return;
  if (
    state.streamLoadingOwner &&
    state.loadingOwner === state.streamLoadingOwner
  ) {
    state.loading = false;
    state.loadingOwner = null;
  }
  state.streamLoadingOwner = null;
  if (bumpGen) {
    state.streamRunGen = (state.streamRunGen || 0) + 1;
  }
  state.streamActive = false;
  state.streamNeedsFollowup = false;
  state.streamNeedsFlush = false;
  if ("streamPendingTail" in state) state.streamPendingTail = "";
  if ("pendingTail" in state) state.pendingTail = "";
  if (clearCommitted) {
    state.committedTranslatedText = "";
    state.committedSourceText = "";
  }
  if (state.streamTimer) {
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
  if (state.parallelFeedTimer) {
    clearTimeout(state.parallelFeedTimer);
    state.parallelFeedTimer = null;
  }
}

function stopStreamForBubble(
  state,
  { userStopped = false, clearCommitted = userStopped, bumpGen = true } = {},
) {
  if (!state) return;
  clearStreamRuntimeState(state, { clearCommitted, bumpGen });
  if (userStopped) state.userStoppedStream = true;
}

function stopStreamForStandalone(
  state,
  { userStopped = false, clearCommitted = userStopped, bumpGen = true } = {},
) {
  if (!state) return;
  clearStreamRuntimeState(state, { clearCommitted, bumpGen });
  if (userStopped) state.userStopped = true;
}

function scheduleStreamTick(row, delayMs, { flush = false } = {}) {
  if (disposed || !row || !row.isConnected) return;
  const state = getBubbleState(row);
  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    scheduleParallelStreamFeed(state, {
      isTargetAlive: () => row.isConnected,
      isStopped: () => state.userStoppedStream,
      getSession: () => state.streamSession,
      extractText: () => {
        const hdr = getBubbleHeader(row);
        const wrap = getDetailsWrap(row, hdr);
        return extractReasoningText(wrap);
      },
    });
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
  if (state.userStoppedStream) return;
  if (state.loading) {
    if (flush && state.streamActive) {
      state.streamNeedsFlush = true;
    }
    return;
  }
  const startGen = state.streamRunGen || 0;

  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    return;
  }

  let header = getBubbleHeader(row);
  if (!header) return;
  const toggle = getBubbleToggle(row, header) || header;

  if (
    toggle.hasAttribute?.("aria-expanded") &&
    toggle.getAttribute("aria-expanded") !== "true"
  ) {
    const expandToken = {};
    state.loading = true;
    state.loadingOwner = expandToken;
    state.streamLoadingOwner = expandToken;
    updateButtonAppearance(row, state, settings);
    clickElementSafely(toggle);
    const loaded = await waitForBubbleContent(row);
    if (state.loadingOwner === expandToken) {
      state.loading = false;
      state.loadingOwner = null;
    }
    if (state.streamLoadingOwner === expandToken) {
      state.streamLoadingOwner = null;
    }
    if (
      disposed ||
      !row.isConnected ||
      state.userStoppedStream ||
      (state.streamRunGen || 0) !== startGen
    ) {
      return;
    }
    if (!loaded) {
      stopStreamForBubble(state);
      syncBubbleRender(row, getSettings());
      return;
    }
  }

  header = getBubbleHeader(row);
  const detailsWrap = getDetailsWrap(row, header);
  const sourceText = extractReasoningText(detailsWrap);
  if (!sourceText) {
    if ((state.streamRunGen || 0) !== startGen) return;
    if (!state.loadingOwner) state.loading = false;
    if (flush) stopStreamForBubble(state);
    syncBubbleRender(row, getSettings());
    return;
  }

  await executeBubbleStreamStep({
    state,
    sourceText,
    settings,
    flush,
    translationClient,
    isAlive: () => !disposed && row.isConnected,
    isUserStopped: () => state.userStoppedStream,
    getLatestSettings: getSettings,
    syncRender: (s) => syncBubbleRender(row, s),
    onFlushDone: () =>
      stopStreamForBubble(state, {
        userStopped: false,
        clearCommitted: false,
        bumpGen: false,
      }),
    onStopStream: () =>
      stopStreamForBubble(state, {
        userStopped: false,
        clearCommitted: true,
        bumpGen: true,
      }),
    onRescheduleFlush: () => scheduleStreamTick(row, 80, { flush: true }),
    onRescheduleFollowup: () =>
      scheduleStreamTick(row, STREAM_FOLLOWUP_MS, { flush: false }),
    recordSnapshots: true,
    setPendingTail: (tail) => {
      state.streamPendingTail = tail;
    },
  });
}

async function onTranslateButtonClick(row) {
  if (disposed || !row || !row.isConnected) return;
  const settings = getSettings();
  const state = getBubbleState(row);

  const header = getBubbleHeader(row);
  if (!header) return;

  if (state.streamActive) {
    stopStreamForBubble(state, { userStopped: true });
    state.showingTranslation = false;
    syncBubbleRender(row, settings);
    return;
  }

  if (state.loading) return;

  if (settings.streamTranslate && isBubbleThinking(row, header)) {
    const settingsChanged =
      (state.targetLang && state.targetLang !== settings.targetLang) ||
      (state.requestedEngine && state.requestedEngine !== settings.engine);
    if (settingsChanged) {
      state.translatedText = "";
      state.committedTranslatedText = "";
      state.committedSourceText = "";
      state.streamPendingTail = "";
      state.streamSession?.reset();
    }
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
    const targetDoc = row.ownerDocument || header.ownerDocument || document;
    btn = targetDoc.createElement("button");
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
  maybeWarmupLocalSlots(getSettings());
  while (
    autoRunning < getAutoQueueConcurrency(getSettings()) &&
    autoQueue.length > 0 &&
    !disposed
  ) {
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

  if (thinking) {
    if (!settings.streamTranslate || state.loading) return;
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

  if (state.streamActive) {
    scheduleStreamTick(row, 150, { flush: true });
    return;
  }

  if (!settings.autoTranslate || state.userStoppedStream) {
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
      lastCommittedSource: "",
      sourceKind: "clamp",
      inflight: false,
      needsFollowup: false,
      timer: null,
      settleTimer: null,
      parallelFeedTimer: null,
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
  if (state.settleTimer) {
    clearTimeout(state.settleTimer);
    state.settleTimer = null;
  }
  if (state.parallelFeedTimer) {
    clearTimeout(state.parallelFeedTimer);
    state.parallelFeedTimer = null;
  }
  if (state.box) {
    state.box.remove();
    state.box = null;
  }
  if (btn && btn.isConnected) {
    btn.removeAttribute("data-t3x-tt-live");
  }
  state.session?.reset?.();
  liveStates.delete(btn);
  knownLiveButtons.delete(btn);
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
    box = createResultContainerElement({
      attrValue: "live-result",
      className: "t3x-tt-result t3x-tt-live-result",
      allowRetrySettings: false,
      doc: btn.ownerDocument || null,
    });
    btn.insertAdjacentElement("afterend", box);
    state.box = box;
  }

  renderResultBox(box, {
    settings,
    state,
    streamingNow: true,
    pendingTail: state.pendingTail,
    allowRetrySettings: false,
    onToggle: () => {
      state.userDismissed = true;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      if (state.settleTimer) {
        clearTimeout(state.settleTimer);
        state.settleTimer = null;
      }
      if (state.parallelFeedTimer) {
        clearTimeout(state.parallelFeedTimer);
        state.parallelFeedTimer = null;
      }
      syncLiveBoxRender(btn, state, getSettings());
    },
    applyMode: (mode) => {
      if (mode === "replace" && state.sourceKind === "clamp") {
        btn.setAttribute("data-t3x-tt-live", "replace");
      } else {
        btn.removeAttribute("data-t3x-tt-live");
      }
    },
  });
}

function scheduleLiveHeadingFlush(btn, expectedText) {
  if (disposed || !btn || !btn.isConnected) return;
  const state = getLiveState(btn);
  if (state.settleTimer) {
    clearTimeout(state.settleTimer);
    state.settleTimer = null;
  }
  state.settleTimer = setTimeout(() => {
    state.settleTimer = null;
    if (disposed || !btn.isConnected || liveStates.get(btn) !== state) return;
    if (state.inflight || state.userDismissed) return;
    const currentText = extractLiveThoughtText(btn);
    if (currentText && currentText === expectedText) {
      runLiveStreamStep(btn, { flush: true });
    }
  }, LIVE_HEADING_SETTLE_MS);
}

function scheduleLiveStreamTick(btn, delayMs) {
  if (disposed || !btn || !btn.isConnected) return;
  const state = getLiveState(btn);
  if (state.inflight) {
    state.needsFollowup = true;
    scheduleParallelStreamFeed(state, {
      isTargetAlive: () => btn.isConnected,
      isStopped: () => state.userDismissed,
      getSession: () => state.session,
      extractText: () => extractLiveThoughtText(btn),
    });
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

async function runLiveStreamStep(btn, { flush = false } = {}) {
  if (disposed || !btn || !btn.isConnected) return;
  const settings = getSettings();
  const state = getLiveState(btn);
  if (state.inflight || state.userDismissed) return;
  if (!settings.streamTranslate || !settings.autoTranslate) return;

  const sourceText = extractLiveThoughtText(btn);
  if (!sourceText) return;
  if (
    !state.translatedText &&
    settings.skipAlreadyTarget &&
    looksLikeTargetLang(sourceText, settings.targetLang)
  ) {
    return;
  }

  if (!state.session) {
    state.session = createStreamSession(translationClient);
  }

  if (state.settleTimer) {
    clearTimeout(state.settleTimer);
    state.settleTimer = null;
  }

  state.inflight = true;
  state.error = null;
  const paintLiveToken = createTokenPaintThrottle((partial) => {
    if (
      disposed ||
      !btn.isConnected ||
      state.userDismissed ||
      liveStates.get(btn) !== state
    ) {
      return;
    }
    state.translatedText = partial.translatedText;
    state.pendingTail = partial.pendingTail;
    state.usedEngine = partial.usedEngine;
    state.usedFallback = Boolean(partial.usedFallback);
    state.targetLang = settings.targetLang;
    if (partial.committedSource) {
      state.lastCommittedSource = partial.committedSource;
    }
    state.error = null;
    syncLiveBoxRender(btn, state, getSettings());
  });
  try {
    const res = await state.session.step(sourceText, settings, {
      flush,
      onPartial: (partial) => paintLiveToken.push(partial),
    });
    paintLiveToken.cancel();
    if (
      disposed ||
      !btn.isConnected ||
      state.userDismissed ||
      liveStates.get(btn) !== state
    ) {
      return;
    }
    if (res.hasCommitted || (flush && res.translatedText)) {
      state.translatedText = res.translatedText;
      state.pendingTail = res.pendingTail;
      state.usedEngine = res.usedEngine;
      state.usedFallback = Boolean(res.usedFallback);
      state.targetLang = settings.targetLang;
      state.lastCommittedSource = res.committedSource || sourceText;
      state.error = null;
    } else if (
      state.translatedText &&
      !sourceText.startsWith(state.lastCommittedSource || "")
    ) {
      // Clear stale translation when liveThoughtLine swaps to a new heading (헤딩 교체 시 이전 번역 제거).
      state.translatedText = "";
      state.pendingTail = "";
      state.lastCommittedSource = "";
    }
  } catch (error) {
    if (
      disposed ||
      !btn.isConnected ||
      state.userDismissed ||
      liveStates.get(btn) !== state
    ) {
      return;
    }
    state.error = formatTranslationError(error, settings);
  } finally {
    paintLiveToken.cancel();
    state.inflight = false;
    if (!disposed && btn.isConnected && liveStates.get(btn) === state) {
      const followup = state.needsFollowup;
      state.needsFollowup = false;
      syncLiveBoxRender(btn, state, getSettings());
      if (followup && !state.userDismissed) {
        scheduleLiveStreamTick(btn, STREAM_FOLLOWUP_MS);
      } else if (
        !flush &&
        !state.userDismissed &&
        (state.pendingTail || !state.translatedText) &&
        sourceText.length <= 400
      ) {
        scheduleLiveHeadingFlush(btn, sourceText);
      }
    }
  }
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
    const targetDoc = row.ownerDocument || header.ownerDocument || document;
    summaryEl = targetDoc.createElement("span");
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
  maybeWarmupLocalSlots(getSettings());
  while (
    summaryRunning < getAutoQueueConcurrency(getSettings()) &&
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
  const toggle = getBubbleToggle(row, header) || header;
  state.headerListenerAttached = true;
  toggle.addEventListener("click", () => {
    if (programmaticClick) return;
    if (toggle.getAttribute?.("aria-expanded") === "true") {
      state.userCollapsed = true;
    }
  });
}

function maybeAutoExpandRow(row, state, settings) {
  if (!settings.autoExpandReasoning) return;
  if (state.userCollapsed || state.autoExpandedOnce) return;
  const header = getBubbleHeader(row);
  if (!header) return;
  const toggle = getBubbleToggle(row, header) || header;
  if (!toggle.hasAttribute?.("aria-expanded")) return;
  if (toggle.getAttribute("aria-expanded") === "true") {
    state.autoExpandedOnce = true;
    return;
  }
  const thinking = isBubbleThinking(row, header);
  if (!thinking && !state.eligibleForAutoExpand) return;
  state.autoExpandedOnce = true;
  clickElementSafely(toggle);
}

function scanLiveWorkRows(settings, docs = getActiveDocuments()) {
  if (disposed || docs.length === 0) return;
  const liveButtons = new Set();
  for (const doc of docs) {
    for (const btn of doc.querySelectorAll('button[class*="group/live-work"]')) {
      liveButtons.add(btn);
    }
  }

  for (const prevBtn of [...knownLiveButtons]) {
    if (!prevBtn.isConnected || !liveButtons.has(prevBtn)) {
      cleanupLiveButton(prevBtn);
    }
  }

  for (const btn of liveButtons) {
    const liveSource = getLiveThoughtSource(btn);
    const text = liveSource?.text || "";
    const isLive = hasLiveActivityIndicator(btn);
    const labelText = (extractTextFromHidden(btn) || "").trim();
    const isThinkingBtn =
      Boolean(text) || (isLive && THINKING_LABEL_RE.test(labelText));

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
    state.sourceKind = liveSource.kind;
    if (state.userDismissed) continue;
    if (
      !state.translatedText &&
      settings.skipAlreadyTarget &&
      looksLikeTargetLang(text, settings.targetLang)
    ) {
      continue;
    }
    if (text !== state.lastObservedText) {
      if (state.settleTimer) {
        clearTimeout(state.settleTimer);
        state.settleTimer = null;
      }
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
      streamSession: null,
      sourceText: "",
      sourceHash: "",
      translatedText: "",
      committedTranslatedText: "",
      committedSourceText: "",
      pendingTail: "",
      usedEngine: "",
      usedFallback: false,
      requestedEngine: "",
      targetLang: "",
      showingTranslation: false,
      loading: false,
      loadingOwner: null,
      streamLoadingOwner: null,
      loadingText: "",
      error: null,
      streamActive: false,
      streamInflight: false,
      streamNeedsFollowup: false,
      streamNeedsFlush: false,
      streamTimer: null,
      parallelFeedTimer: null,
      autoTimer: null,
      lastObservedText: "",
      streamRunGen: 0,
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
  const settings = getSettings();
  if (state.committedTranslatedText && state.committedSourceText) {
    recordStreamSnapshot(
      state.committedSourceText,
      state.committedTranslatedText,
      settings,
      state.usedEngine,
      state.usedFallback,
    );
  }
  if (
    !state.streamInflight &&
    !state.loading &&
    !state.pendingTail &&
    state.sourceHash &&
    state.translatedText &&
    state.sourceText
  ) {
    translationClient.primeCache?.(state.sourceText, settings, {
      translatedText: state.translatedText,
      usedEngine: state.usedEngine,
      usedFallback: state.usedFallback,
    });
  }
  if (state.streamTimer) {
    clearTimeout(state.streamTimer);
    state.streamTimer = null;
  }
  if (state.parallelFeedTimer) {
    clearTimeout(state.parallelFeedTimer);
    state.parallelFeedTimer = null;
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
  state.streamRunGen = (state.streamRunGen || 0) + 1;
  state.streamSession?.reset?.();
  standaloneStates.delete(bodyEl);
  knownStandaloneBodies.delete(bodyEl);
}

function ensureStandaloneBar(bodyEl, state, settings) {
  let bar = state.bar;
  if (!bar || !bar.isConnected) {
    const targetDoc = bodyEl.ownerDocument || document;
    bar = targetDoc.createElement("div");
    bar.className = "t3x-tt-standalone-bar";
    bar.setAttribute("data-t3x-tt", "standalone-bar");
    const btn = targetDoc.createElement("button");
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
  syncButtonAppearance(
    btn,
    state,
    Boolean(state.streamActive && isStandaloneBodyLive(bodyEl)),
    settings,
  );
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
  renderResultBox(container, {
    settings,
    state,
    streamingNow,
    pendingTail: state.pendingTail,
    allowRetrySettings: true,
    onToggle: () => {
      stopStreamForStandalone(state, { userStopped: true });
      state.error = null;
      state.showingTranslation = false;
      syncStandaloneRender(bodyEl, state, getSettings());
    },
    onRetry: () => {
      stopStreamForStandalone(state, { userStopped: false, clearCommitted: true });
      state.userStopped = false;
      state.streamSession?.reset();
      runStandaloneTranslate(bodyEl, { force: true });
    },
    onSettings: () => host.openSettings?.(),
    applyMode: (mode) => bodyEl.setAttribute("data-t3x-tt-mode", mode),
  });
}

function scheduleStandaloneStreamTick(bodyEl, delayMs, { flush = false } = {}) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const state = getStandaloneState(bodyEl);
  if (state.streamInflight) {
    state.streamNeedsFollowup = true;
    if (flush) state.streamNeedsFlush = true;
    scheduleParallelStreamFeed(state, {
      isTargetAlive: () => bodyEl.isConnected,
      isStopped: () => state.userStopped,
      getSession: () => state.streamSession,
      extractText: () => extractReasoningText(bodyEl),
    });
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
  if (state.userStopped || state.loading) return;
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

  await executeBubbleStreamStep({
    state,
    sourceText,
    settings,
    flush,
    translationClient,
    isAlive: () =>
      !disposed &&
      bodyEl.isConnected &&
      standaloneStates.get(bodyEl) === state,
    isUserStopped: () => state.userStopped,
    getLatestSettings: getSettings,
    syncRender: (s) => syncStandaloneRender(bodyEl, state, s),
    onFlushDone: () =>
      stopStreamForStandalone(state, {
        userStopped: false,
        clearCommitted: false,
        bumpGen: false,
      }),
    onStopStream: () =>
      stopStreamForStandalone(state, {
        userStopped: false,
        clearCommitted: true,
        bumpGen: true,
      }),
    onRescheduleFlush: () =>
      scheduleStandaloneStreamTick(bodyEl, 80, { flush: true }),
    onRescheduleFollowup: () =>
      scheduleStandaloneStreamTick(bodyEl, STREAM_FOLLOWUP_MS, { flush: false }),
    recordSnapshots: true,
    setPendingTail: (tail) => {
      state.pendingTail = tail;
    },
  });
}

async function runStandaloneTranslate(bodyEl, { force = false } = {}) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const settings = getSettings();
  maybeWarmupLocalSlots(settings);
  const state = getStandaloneState(bodyEl);
  if (state.loading) return;
  stopStreamForStandalone(state, {
    userStopped: false,
    clearCommitted: true,
    bumpGen: true,
  });

  const sourceText = extractReasoningText(bodyEl);
  if (!sourceText) return;

  await executeBubbleTranslate({
    state,
    sourceText,
    settings,
    force,
    translationClient,
    isAlive: () =>
      !disposed &&
      bodyEl.isConnected &&
      standaloneStates.get(bodyEl) === state,
    getLatestSettings: getSettings,
    syncRender: (s) => syncStandaloneRender(bodyEl, state, s),
    onDownloadStatus: () => ensureStandaloneBar(bodyEl, state, getSettings()),
  });
}

async function onStandaloneButtonClick(bodyEl) {
  if (disposed || !bodyEl || !bodyEl.isConnected) return;
  const settings = getSettings();
  const state = getStandaloneState(bodyEl);

  if (state.streamActive) {
    stopStreamForStandalone(state, { userStopped: true });
    state.showingTranslation = false;
    syncStandaloneRender(bodyEl, state, settings);
    return;
  }

  if (state.loading) return;

  if (settings.streamTranslate && isStandaloneBodyLive(bodyEl)) {
    const settingsChanged =
      (state.targetLang && state.targetLang !== settings.targetLang) ||
      (state.requestedEngine && state.requestedEngine !== settings.engine);
    if (settingsChanged) {
      state.translatedText = "";
      state.committedTranslatedText = "";
      state.committedSourceText = "";
      state.pendingTail = "";
      state.streamSession?.reset();
    }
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

  state.userStopped = false;
  await runStandaloneTranslate(bodyEl, { force: false });
}

// Detect standalone s1 reasoning bodies rendered outside div[data-v2-item-type="reasoning"]
// when a turn emits pure reasoning without tool calls (도구 호출 없는 단독 s1 추론 본문 감지).
function scanStandaloneReasoningBodies(settings, docs = getActiveDocuments()) {
  if (disposed || docs.length === 0) return;
  const candidates = new Set();
  for (const doc of docs) {
    for (const el of doc.querySelectorAll(
      "div.cursor-auto.ms-7.max-h-96.overflow-auto.select-text",
    )) {
      if (el.closest?.('div[data-v2-item-type="reasoning"]')) continue;
      candidates.add(el);
    }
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
      if (state.loading) continue;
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

// Synchronously hydrate from memory cache or streaming snapshot before first paint
// to prevent raw-text flash across s1 -> reasoning row remounts (마운트 교체 시 원문 깜빡임 방지).
function hydrateRowFromCacheOrSnapshot(row, state, settings) {
  if (
    !settings.autoTranslate ||
    state.userStoppedStream ||
    state.translatedText ||
    state.loading ||
    state.error
  ) {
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

function getActiveDocuments() {
  const docs = [];
  if (typeof document !== "undefined") docs.push(document);
  for (const doc of observedDocuments.keys()) {
    if (doc && !docs.includes(doc)) docs.push(doc);
  }
  return docs;
}

function scanReasoningRows() {
  if (disposed) return;
  const docs = getActiveDocuments();
  if (docs.length === 0) return;
  const settings = getSettings();

  // Prune detached rows and cancel any pending timers to avoid timer/reference leaks
  // across thread switches (스레드 전환 시 분리된 DOM 행의 타이머와 참조 정리).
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
      if (prevState?.parallelFeedTimer) {
        clearTimeout(prevState.parallelFeedTimer);
        prevState.parallelFeedTimer = null;
      }
      knownRows.delete(prevRow);
    }
  }

  // Process standalone bodies first so any unmounting s1 container records its snapshot
  // before newly mounted div[data-v2-item-type="reasoning"] rows hydrate from it.
  scanStandaloneReasoningBodies(settings, docs);

  const rows = [];
  for (const doc of docs) {
    rows.push(...doc.querySelectorAll('div[data-v2-item-type="reasoning"]'));
  }

  const newRows = rows.filter((row) => !bubbleStates.has(row));
  const isHistoryBatch =
    Date.now() - mountTime < 800 || newRows.length >= 3;

  for (const row of newRows) {
    const state = getBubbleState(row);
    const header = getBubbleHeader(row);
    state.eligibleForAutoExpand =
      !isHistoryBatch || isBubbleThinking(row, header);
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

  scanLiveWorkRows(settings, docs);
}

function scheduleScan() {
  if (disposed) return;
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

function cleanupDomForDocument(doc) {
  if (!doc) return;
  for (const el of doc.querySelectorAll("[data-t3x-tt]")) {
    el.remove();
  }
  for (const el of doc.querySelectorAll("[data-t3x-tt-mode]")) {
    el.removeAttribute("data-t3x-tt-mode");
  }
  for (const el of doc.querySelectorAll("[data-t3x-tt-live]")) {
    el.removeAttribute("data-t3x-tt-live");
  }
  for (const el of doc.querySelectorAll("[data-t3x-tt-summary]")) {
    el.removeAttribute("data-t3x-tt-summary");
  }
}

function unobserveDocument(doc, { cleanupDom = false } = {}) {
  const entry = observedDocuments.get(doc);
  if (entry) {
    entry.observer?.disconnect();
    const view =
      doc?.defaultView ||
      (entry.isMain && typeof window !== "undefined" ? window : null);
    if (entry.scrollHandler && view?.removeEventListener) {
      view.removeEventListener("scroll", entry.scrollHandler, true);
    }
    if (entry.pagehideHandler && view?.removeEventListener) {
      view.removeEventListener("pagehide", entry.pagehideHandler);
    }
    observedDocuments.delete(doc);
  }

  if (cleanupDom && doc) {
    for (const row of [...knownRows]) {
      if (row.ownerDocument === doc) {
        const state = bubbleStates.get(row);
        if (state?.autoTimer) {
          clearTimeout(state.autoTimer);
          state.autoTimer = null;
        }
        if (state?.streamTimer) {
          clearTimeout(state.streamTimer);
          state.streamTimer = null;
        }
        if (state?.parallelFeedTimer) {
          clearTimeout(state.parallelFeedTimer);
          state.parallelFeedTimer = null;
        }
        knownRows.delete(row);
      }
    }
    for (const btn of [...knownLiveButtons]) {
      if (btn.ownerDocument === doc) {
        cleanupLiveButton(btn);
      }
    }
    for (const bodyEl of [...knownStandaloneBodies]) {
      if (bodyEl.ownerDocument === doc) {
        cleanupStandaloneBody(bodyEl);
      }
    }
    cleanupDomForDocument(doc);
  }
}

function ensureObserverForDocument(doc) {
  if (!doc || disposed || !doc.body) return;
  if (observedDocuments.has(doc)) return;

  const isMain = typeof document !== "undefined" && doc === document;
  const view =
    doc.defaultView || (isMain && typeof window !== "undefined" ? window : null);
  const MO =
    view?.MutationObserver ||
    (typeof MutationObserver === "function" ? MutationObserver : null);
  if (typeof MO !== "function") return;

  const docObserver = new MO((mutations) => {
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
      scanReasoningRows();
    } else if (relevant) {
      scheduleScan();
    }
  });

  docObserver.observe(doc.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "aria-expanded",
      "aria-label",
      "data-v2-item-type",
      "data-streaming",
    ],
  });

  let scrollHandler = null;
  if (view?.addEventListener) {
    scrollHandler = () => {
      if (getSettings().translateCollapsedSummary) {
        scheduleScan();
      }
    };
    view.addEventListener("scroll", scrollHandler, true);
  }

  let pagehideHandler = null;
  if (!isMain && view?.addEventListener) {
    pagehideHandler = () => {
      unobserveDocument(doc, { cleanupDom: true });
    };
    view.addEventListener("pagehide", pagehideHandler);
  }

  observedDocuments.set(doc, {
    observer: docObserver,
    scrollHandler,
    pagehideHandler,
    isMain,
  });
  scanReasoningRows();
}

function ensureObserver() {
  if (typeof document !== "undefined") {
    ensureObserverForDocument(document);
  }
}

function ThoughtOverlay({ embedded }) {
  React.useEffect(() => {
    if (embedded) return;
    ensureObserver();
    scheduleScan();
  }, [embedded]);

  return null;
}

// Mounts inside both main windows and popout threads (`chat.header`), registering each ownerDocument.
// (팝아웃 창에서는 chat.overlay가 마운트되지 않으므로 chat.header 브릿지로 문서 관찰 등록).
function ChatHeaderDocumentBridge() {
  const ref =
    typeof React.useRef === "function" ? React.useRef(null) : { current: null };
  React.useEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (doc && doc.body) {
      ensureObserverForDocument(doc);
      scheduleScan();
    }
  }, []);
  return React.createElement("span", {
    ref: (el) => {
      ref.current = el;
      const doc = el?.ownerDocument;
      if (doc && doc.body && !observedDocuments.has(doc)) {
        ensureObserverForDocument(doc);
        scheduleScan();
      }
    },
    hidden: true,
    "data-t3x-tt-bridge": "header",
  });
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
  drainAutoQueue();
  drainSummaryQueue();
  scheduleScan();
});

host.register("chat.overlay", ThoughtOverlay);
try {
  host.register("chat.header", ChatHeaderDocumentBridge);
} catch {
  // Ignore on minimal test mocks that only accept chat.overlay.
}
host.settings(Settings);

if (typeof document !== "undefined" && document.body) {
  ensureObserver();
}

return () => {
  disposed = true;
  translationClient.dispose?.();
  offSettings?.();
  for (const doc of [...observedDocuments.keys()]) {
    unobserveDocument(doc, { cleanupDom: true });
  }
  clearTimeout(scanTimer);
  scanTimer = null;
  scanPending = false;
  autoQueue.length = 0;
  queuedRows.clear();
  summaryQueue.length = 0;
  queuedSummaryRows.clear();
  slotWarmupInflight.clear();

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
    if (state?.parallelFeedTimer) {
      clearTimeout(state.parallelFeedTimer);
      state.parallelFeedTimer = null;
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
    cleanupDomForDocument(document);
  }
};
