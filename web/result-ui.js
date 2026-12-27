// Shared result container renderer, snapshot cache, and translation execution runners.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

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

function createResultContainerElement({
  attrValue = "result",
  className = "t3x-tt-result",
  allowRetrySettings = true,
  doc = null,
} = {}) {
  const targetDoc = doc || document;
  const container = targetDoc.createElement("div");
  container.className = className;
  container.setAttribute("data-t3x-tt", attrValue);

  const meta = targetDoc.createElement("div");
  meta.className = "t3x-tt-meta";
  meta.setAttribute("data-t3x-tt", "meta");

  const badge = targetDoc.createElement("span");
  badge.className = "t3x-tt-badge";
  meta.appendChild(badge);

  const actions = targetDoc.createElement("span");
  actions.className = "t3x-tt-actions";

  const makeActionBtn = (role) => {
    const b = targetDoc.createElement("button");
    b.type = "button";
    b.className = "t3x-tt-action";
    b.setAttribute("data-t3x-tt-action", role);
    b.addEventListener("pointerdown", stopEvent);
    b.addEventListener("mousedown", stopEvent);
    return b;
  };

  actions.appendChild(makeActionBtn("toggle"));
  if (allowRetrySettings) {
    actions.appendChild(makeActionBtn("retranslate"));
    actions.appendChild(makeActionBtn("settings"));
  }
  meta.appendChild(actions);

  const body = targetDoc.createElement("div");
  body.className = "t3x-tt-body";

  const tail = targetDoc.createElement("div");
  tail.className = "t3x-tt-tail";
  tail.hidden = true;

  container.appendChild(meta);
  container.appendChild(body);
  container.appendChild(tail);
  container.addEventListener("click", stopEvent);
  container.addEventListener("pointerdown", stopEvent);
  container.addEventListener("mousedown", stopEvent);

  return container;
}

function ensureResultContainer(detailsWrap) {
  let container = detailsWrap.querySelector(':scope > [data-t3x-tt="result"]');
  if (container) return container;
  container = createResultContainerElement({
    attrValue: "result",
    className: "t3x-tt-result",
    allowRetrySettings: true,
    doc: detailsWrap.ownerDocument || null,
  });
  detailsWrap.appendChild(container);
  return container;
}

function renderResultBox(
  container,
  {
    settings,
    state,
    streamingNow = false,
    pendingTail = "",
    allowRetrySettings = true,
    onToggle,
    onRetry = null,
    onSettings = null,
    applyMode,
  },
) {
  container.hidden = false;

  const badge = container.querySelector(".t3x-tt-badge");
  const toggleBtn = container.querySelector('[data-t3x-tt-action="toggle"]');
  const reBtn = container.querySelector('[data-t3x-tt-action="retranslate"]');
  const settingsBtn = container.querySelector('[data-t3x-tt-action="settings"]');
  const body = container.querySelector(".t3x-tt-body");
  const tail = container.querySelector(".t3x-tt-tail");

  toggleBtn.textContent = uiLabel("원문 보기", "Original", settings);
  toggleBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  };

  if (allowRetrySettings && reBtn) {
    reBtn.textContent = uiLabel("재번역", "Retry", settings);
    reBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRetry?.();
    };
  }
  if (allowRetrySettings && settingsBtn) {
    settingsBtn.textContent = uiLabel("설정", "Settings", settings);
    settingsBtn.hidden = typeof host.openSettings !== "function";
    settingsBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      onSettings?.();
    };
  }

  if (state.error) {
    applyMode?.("below");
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
    applyMode?.(useReplace ? "replace" : "below");

    if (tail) {
      if (useReplace && pendingTail) {
        tail.hidden = false;
        tail.textContent = `${pendingTail} …`;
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
  applyMode?.(settings.displayMode === "below" ? "below" : "replace");
}

function formatDownloadLoadingText(status, settings) {
  const pairTag = status.pairKey
    ? ` (${String(status.pairKey).replace("->", "→")})`
    : "";
  return uiLabel(
    `모델 받는 중${pairTag} ${status.percent ?? 0}%…`,
    `Downloading${pairTag} ${status.percent ?? 0}%…`,
    settings,
  );
}

async function executeBubbleTranslate({
  state,
  sourceText,
  settings,
  force = false,
  translationClient,
  isAlive,
  getLatestSettings,
  syncRender,
  onDownloadStatus = null,
}) {
  const sourceHash = hashText(sourceText);
  if (
    !force &&
    state.translatedText &&
    state.sourceHash === sourceHash &&
    state.targetLang === settings.targetLang &&
    state.requestedEngine === settings.engine
  ) {
    state.loading = false;
    state.loadingOwner = null;
    state.error = null;
    state.showingTranslation = true;
    syncRender(settings);
    return;
  }

  const loadingToken = {};
  state.loading = true;
  state.loadingOwner = loadingToken;
  state.loadingText = "";
  state.error = null;
  syncRender(settings);

  const paintToken = createTokenPaintThrottle((partialText) => {
    if (!isAlive()) return;
    state.translatedText = partialText;
    state.usedEngine = settings.engine;
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    syncRender(getLatestSettings());
  });

  try {
    const res = await translationClient.translate(sourceText, settings, {
      bypassCache: force,
      onProgress: (partialText) => paintToken.push(partialText),
      onStatus: (status) => {
        if (!isAlive()) return;
        if (status?.phase === "downloading") {
          state.loadingText = formatDownloadLoadingText(status, getLatestSettings());
          onDownloadStatus?.();
        }
      },
    });
    paintToken.cancel();
    if (!isAlive()) return;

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
    if (!isAlive()) return;
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintToken.cancel();
    if (state.loadingOwner === loadingToken) {
      state.loading = false;
      state.loadingOwner = null;
      state.loadingText = "";
    }
    if (isAlive()) {
      syncRender(getLatestSettings());
    }
  }
}

async function executeBubbleStreamStep({
  state,
  sourceText,
  settings,
  flush = false,
  translationClient,
  isAlive,
  isUserStopped,
  getLatestSettings,
  syncRender,
  onFlushDone,
  onStopStream = null,
  onRescheduleFlush,
  onRescheduleFollowup,
  recordSnapshots = true,
  setPendingTail,
}) {
  if (!state.streamSession) {
    state.streamSession = createStreamSession(translationClient);
  }

  const startGen = state.streamRunGen || 0;
  const isAbortedRun = () =>
    isUserStopped() || (state.streamRunGen || 0) !== startGen;

  const ownedLoading = Boolean(flush && !state.translatedText);
  const loadingToken = ownedLoading ? {} : null;
  state.streamInflight = true;
  if (loadingToken) {
    state.loading = true;
    state.loadingOwner = loadingToken;
    state.streamLoadingOwner = loadingToken;
  }
  const releaseOwnedLoading = () => {
    if (loadingToken && state.loadingOwner === loadingToken) {
      state.loading = false;
      state.loadingOwner = null;
    }
    if (loadingToken && state.streamLoadingOwner === loadingToken) {
      state.streamLoadingOwner = null;
    }
  };
  state.error = null;
  syncRender(settings);

  const paintStreamToken = createTokenPaintThrottle((partial) => {
    if (!isAlive() || isAbortedRun()) return;
    state.translatedText = partial.translatedText;
    setPendingTail(partial.pendingTail);
    state.usedEngine = partial.usedEngine;
    state.usedFallback = Boolean(partial.usedFallback);
    state.targetLang = settings.targetLang;
    state.showingTranslation = true;
    state.error = null;
    if (typeof partial.committedText === "string") {
      state.committedTranslatedText = partial.committedText;
      state.committedSourceText = partial.committedSource || "";
    }
    if (recordSnapshots && partial.committedSource && partial.committedText) {
      recordStreamSnapshot(
        partial.committedSource,
        partial.committedText,
        settings,
        partial.usedEngine,
        partial.usedFallback,
      );
    }
    syncRender(getLatestSettings());
  });

  try {
    const res = await state.streamSession.step(sourceText, settings, {
      flush,
      onPartial: (partial) => paintStreamToken.push(partial),
    });
    paintStreamToken.cancel();
    if (!isAlive() || isAbortedRun()) return;

    const effectiveSource =
      typeof res.sourceText === "string" && res.sourceText
        ? res.sourceText
        : sourceText;
    const committedSource =
      typeof res.committedSource === "string"
        ? res.committedSource
        : res.pendingTail
          ? effectiveSource.slice(
              0,
              Math.max(0, effectiveSource.length - res.pendingTail.length),
            )
          : effectiveSource;

    const keepHydrated = Boolean(
      !flush && !res.hasCommitted && state.translatedText && state.showingTranslation,
    );

    state.sourceText = effectiveSource;
    state.sourceHash = flush ? hashText(effectiveSource) : "";
    if (!keepHydrated) {
      state.translatedText = res.translatedText;
      state.committedTranslatedText = res.translatedText || "";
      state.committedSourceText = res.translatedText ? committedSource : "";
      setPendingTail(res.pendingTail);
      state.usedEngine = res.usedEngine;
      state.usedFallback = Boolean(res.usedFallback);
      state.requestedEngine = settings.engine;
      state.targetLang = settings.targetLang;
    }
    state.error = null;

    if (recordSnapshots && !keepHydrated && res.translatedText && committedSource) {
      recordStreamSnapshot(
        committedSource,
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
      onFlushDone?.();
    }
  } catch (error) {
    if (!isAlive() || isAbortedRun()) return;
    releaseOwnedLoading();
    if (onStopStream) {
      onStopStream();
    } else {
      state.streamActive = false;
      state.streamNeedsFollowup = false;
      state.streamNeedsFlush = false;
      setPendingTail?.("");
      if (state.streamTimer) {
        clearTimeout(state.streamTimer);
        state.streamTimer = null;
      }
    }
    state.error = formatTranslationError(error, settings);
    state.showingTranslation = false;
  } finally {
    paintStreamToken.cancel();
    state.streamInflight = false;
    if (
      loadingToken &&
      state.loadingOwner === loadingToken &&
      (state.streamRunGen || 0) === startGen
    ) {
      releaseOwnedLoading();
    }
    if (isAlive()) {
      const nextFlush = state.streamNeedsFlush;
      const nextFollowup = state.streamNeedsFollowup;
      state.streamNeedsFlush = false;
      state.streamNeedsFollowup = false;
      syncRender(getLatestSettings());
      if (!isUserStopped()) {
        if (nextFlush) {
          onRescheduleFlush?.();
        } else if (nextFollowup && state.streamActive) {
          onRescheduleFollowup?.();
        }
      }
    }
  }
}
