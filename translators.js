// Client-side translation layer for t3x-thought-translate.
// Executed inside `new Function("host", code)` together with web.js — do NOT use import/export.

const DEFAULT_SETTINGS = Object.freeze({
  uiLang: "auto", // "auto" | "ko" | "en"
  engine: "mymemory", // "mymemory" | "bergamot" | "openai-compatible"
  fallbackEngine: "none", // "none" | "mymemory" | "bergamot" | "openai-compatible"
  targetLang: "ko", // "ko" | "en" | "ja" | "zh-CN"
  autoTranslate: false, // Manual button click by default
  streamTranslate: false, // Experimental: incremental translation while Thinking
  translateCollapsedSummary: false, // Translate 1-line preview on collapsed Thought headers
  autoExpandReasoning: false, // Auto-expand newly created Thinking / Thought bubbles
  displayMode: "replace", // "replace" | "below"
  skipAlreadyTarget: true,
  endpointUrl: "",
  model: "",
  localLlmConcurrencyMode: "auto", // "auto" | "manual"
  localLlmConcurrency: DEFAULT_LOCAL_LLM_CONCURRENCY,
  glossaryEnabled: true, // Enable terminology glossary for offline NMT & local/private LLM
  glossaryBuiltinPreset: true, // Include curated built-in technical terminology preset
  glossaryCustomText: "", // Legacy single-slot custom glossary (migrated to glossaryCustomByLang)
  glossaryCustomByLang: Object.freeze({}), // Per-target-language custom glossaries (`{ ko: "...", ja: "..." }`)
});

const VALID_UI_LANGS = new Set(["auto", "ko", "en"]);
const VALID_ENGINES = new Set(["mymemory", "bergamot", "openai-compatible"]);
const VALID_FALLBACK_ENGINES = new Set([
  "none",
  "mymemory",
  "bergamot",
  "openai-compatible",
]);
const VALID_DISPLAY_MODES = new Set(["replace", "below"]);
const VALID_CONCURRENCY_MODES = new Set(["auto", "manual"]);
const LOCAL_LLM_PARALLEL_MIN_CHARS = 450;

// Legacy alias kept for tests and callers expecting the client function name.
const detectMyMemorySourceLangClient = detectMyMemorySourceLang;

function withTimeout(promise, ms, message, controller = null) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (controller) {
        try {
          controller.abort();
        } catch {
          // Ignore abort errors
        }
      }
      reject(createCodedError(Error, "ERR_TIMEOUT", message));
    }, ms);
  });
  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function raceWithAbort(promise, signal) {
  const safePromise = Promise.resolve(promise);
  safePromise.catch(() => {});
  if (!signal) return safePromise;
  if (signal.aborted) {
    const abortErr = new Error("Request aborted.");
    abortErr.name = "AbortError";
    return Promise.reject(abortErr);
  }
  if (typeof signal.addEventListener !== "function") {
    return safePromise;
  }
  let onAbort = null;
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => {
      const abortErr = new Error("Request aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([safePromise, abortPromise]).finally(() => {
    if (onAbort && typeof signal.removeEventListener === "function") {
      signal.removeEventListener("abort", onAbort);
    }
  });
}

async function fetchWithTimeout(
  fetchImpl,
  url,
  init = {},
  timeoutMs = 15000,
  message = "Request timed out.",
) {
  const callerSignal = init?.signal || null;
  if (callerSignal?.aborted) {
    const abortErr = new Error("Request aborted.");
    abortErr.name = "AbortError";
    throw abortErr;
  }
  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  let onCallerAbort = null;
  if (
    controller &&
    callerSignal &&
    typeof callerSignal.addEventListener === "function"
  ) {
    onCallerAbort = () => {
      try {
        controller.abort(callerSignal.reason);
      } catch {
        // Ignore abort errors
      }
    };
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }
  const reqInit = controller ? { ...init, signal: controller.signal } : init;
  try {
    const raced = raceWithAbort(fetchImpl(url, reqInit), callerSignal);
    return await withTimeout(raced, timeoutMs, message, controller);
  } finally {
    if (onCallerAbort && callerSignal?.removeEventListener) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

async function readJsonWithTimeout(
  res,
  timeoutMs = 10000,
  message = "Reading JSON response timed out.",
  signal = null,
) {
  const jsonPromise = Promise.resolve().then(() => res.json());
  jsonPromise.catch(() => {});
  return withTimeout(raceWithAbort(jsonPromise, signal), timeoutMs, message);
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const engine = VALID_ENGINES.has(src.engine)
    ? src.engine
    : DEFAULT_SETTINGS.engine;
  const rawFallback = VALID_FALLBACK_ENGINES.has(src.fallbackEngine)
    ? src.fallbackEngine
    : DEFAULT_SETTINGS.fallbackEngine;
  const fallbackEngine = rawFallback === engine ? "none" : rawFallback;
  const normalizedTargetLang =
    typeof src.targetLang === "string" &&
    VALID_TARGET_LANGS.has(src.targetLang.trim())
      ? src.targetLang.trim()
      : DEFAULT_SETTINGS.targetLang;
  const legacyCustomText =
    typeof src.glossaryCustomText === "string"
      ? src.glossaryCustomText.slice(0, MAX_GLOSSARY_TEXT_CHARS)
      : DEFAULT_SETTINGS.glossaryCustomText;
  const glossaryCustomByLang =
    typeof normalizeCustomGlossaryByLang === "function"
      ? normalizeCustomGlossaryByLang(src.glossaryCustomByLang)
      : {};
  if (
    Object.keys(glossaryCustomByLang).length === 0 &&
    legacyCustomText.trim()
  ) {
    glossaryCustomByLang[normalizedTargetLang] = legacyCustomText;
  }
  return {
    uiLang: VALID_UI_LANGS.has(src.uiLang) ? src.uiLang : DEFAULT_SETTINGS.uiLang,
    engine,
    fallbackEngine,
    targetLang: normalizedTargetLang,
    autoTranslate:
      typeof src.autoTranslate === "boolean"
        ? src.autoTranslate
        : DEFAULT_SETTINGS.autoTranslate,
    streamTranslate:
      typeof src.streamTranslate === "boolean"
        ? src.streamTranslate
        : DEFAULT_SETTINGS.streamTranslate,
    translateCollapsedSummary:
      typeof src.translateCollapsedSummary === "boolean"
        ? src.translateCollapsedSummary
        : DEFAULT_SETTINGS.translateCollapsedSummary,
    autoExpandReasoning:
      typeof src.autoExpandReasoning === "boolean"
        ? src.autoExpandReasoning
        : DEFAULT_SETTINGS.autoExpandReasoning,
    displayMode: VALID_DISPLAY_MODES.has(src.displayMode)
      ? src.displayMode
      : DEFAULT_SETTINGS.displayMode,
    skipAlreadyTarget:
      typeof src.skipAlreadyTarget === "boolean"
        ? src.skipAlreadyTarget
        : DEFAULT_SETTINGS.skipAlreadyTarget,
    endpointUrl:
      typeof src.endpointUrl === "string"
        ? src.endpointUrl.trim()
        : DEFAULT_SETTINGS.endpointUrl,
    model:
      typeof src.model === "string"
        ? src.model.trim()
        : DEFAULT_SETTINGS.model,
    localLlmConcurrencyMode: VALID_CONCURRENCY_MODES.has(
      src.localLlmConcurrencyMode,
    )
      ? src.localLlmConcurrencyMode
      : DEFAULT_SETTINGS.localLlmConcurrencyMode,
    localLlmConcurrency: clampLocalLlmConcurrency(
      src.localLlmConcurrency,
      DEFAULT_SETTINGS.localLlmConcurrency,
    ),
    glossaryEnabled:
      typeof src.glossaryEnabled === "boolean"
        ? src.glossaryEnabled
        : DEFAULT_SETTINGS.glossaryEnabled,
    glossaryBuiltinPreset:
      typeof src.glossaryBuiltinPreset === "boolean"
        ? src.glossaryBuiltinPreset
        : DEFAULT_SETTINGS.glossaryBuiltinPreset,
    glossaryCustomText: glossaryCustomByLang[normalizedTargetLang] || "",
    glossaryCustomByLang,
  };
}

function hashText(text) {
  const str = typeof text === "string" ? text : String(text ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${str.length}:${(h >>> 0).toString(16).padStart(8, "0")}`;
}

function isLocalHostname(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

function isSecureBrowserContext() {
  if (typeof globalThis === "undefined") return false;
  if (globalThis.isSecureContext === true) return true;
  const proto = String(globalThis.location?.protocol || "").toLowerCase();
  return proto === "https:" || proto === "t3code:";
}

function isMixedContentUrl(rawUrl, secureContext = isSecureBrowserContext()) {
  if (!secureContext) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" && !isLocalHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function isServerUnavailableError(error) {
  const msg = String(error?.message ?? error ?? "");
  return (
    msg.includes("T3 后台还没准备好") ||
    msg.includes("host.server.call missing") ||
    msg.includes("Background translation server is unavailable") ||
    msg.includes("ENOENT") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("rpc.pipe")
  );
}

async function translateWithMyMemoryDirect(
  text,
  settings,
  { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {},
) {
  if (typeof fetchImpl !== "function") {
    throw createCodedError(
      Error,
      "ERR_FETCH_UNAVAILABLE",
      "fetch is unavailable for direct MyMemory translation.",
    );
  }
  const targetLang = settings.targetLang;
  const srcLang = detectMyMemorySourceLang(text, targetLang);
  const langpair = `${srcLang}|${targetLang}`;
  const segments = splitTextSegments(text, 420);
  const out = [];
  for (const seg of segments) {
    if (!seg.chunk.trim()) {
      out.push(seg.chunk + seg.sepAfter);
      continue;
    }
    const url =
      `https://api.mymemory.translated.net/get` +
      `?q=${encodeURIComponent(seg.chunk)}` +
      `&langpair=${encodeURIComponent(langpair)}`;
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      },
      timeoutMs,
      "Direct MyMemory request timed out.",
    );
    if (!res.ok) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `MyMemory returned HTTP ${res.status}`,
        { status: res.status },
      );
    }
    const data = await res.json();
    if (data?.quotaFinished === true) {
      throw createCodedError(
        Error,
        "ERR_MYMEMORY_QUOTA_EXCEEDED",
        "MyMemory daily free quota finished. Switch engine to OpenAI-compatible (Ollama/OpenAI) in settings.",
      );
    }
    if (Number(data?.responseStatus) !== 200) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_STATUS",
        typeof data?.responseDetails === "string" && data.responseDetails.trim()
          ? `MyMemory error: ${data.responseDetails.trim()}`
          : `MyMemory returned status ${data?.responseStatus ?? "unknown"}`,
        { responseStatus: data?.responseStatus },
      );
    }
    const translatedChunk = data?.responseData?.translatedText;
    if (typeof translatedChunk !== "string" || !translatedChunk.trim()) {
      throw createCodedError(
        Error,
        "ERR_EMPTY_RESPONSE",
        "MyMemory returned an empty translation.",
      );
    }
    out.push(translatedChunk + seg.sepAfter);
  }
  return out.join("");
}

// Cancel the underlying stream immediately when AbortController fires so timed-out local LLM
// generations cannot keep streaming stale deltas (타임아웃 시 SSE 스트림 즉시 중단 및 stale 델타 차단).
async function readOpenAiSseStream(res, onDelta, { signal = null, family = "generic" } = {}) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let rawAccum = "";
  let lastEmitted = "";

  const onAbort = () => {
    try {
      reader.cancel(signal?.reason).catch(() => {});
    } catch {
      // Ignore cancel error
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else if (typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const processLine = (line) => {
    if (signal?.aborted) return;
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    const piece = extractOpenAiDeltaText(parsed);
    if (!piece) return;
    rawAccum += piece;
    const clean = cleanLocalLlmOutput(rawAccum, family, { trim: false });
    if (clean && clean !== lastEmitted && !signal?.aborted) {
      lastEmitted = clean;
      try {
        onDelta(clean);
      } catch {
        // Ignore UI callback errors while reading SSE stream
      }
    }
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done || signal?.aborted) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        processLine(line);
      }
    }
    if (!signal?.aborted) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }
    }
  } finally {
    if (signal && typeof signal.removeEventListener === "function") {
      signal.removeEventListener("abort", onAbort);
    }
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release errors
    }
  }

  return cleanLocalLlmOutput(rawAccum, family);
}

async function readOllamaNdjsonStream(res, onDelta, { signal = null, family = "generic" } = {}) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let rawAccum = "";
  let lastEmitted = "";

  const onAbort = () => {
    try {
      reader.cancel(signal?.reason).catch(() => {});
    } catch {
      // Ignore cancel error
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else if (typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const processLine = (line) => {
    if (signal?.aborted) return;
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (typeof parsed?.error === "string" && parsed.error.trim()) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `Ollama stream error: ${parsed.error.trim()}`,
      );
    }
    const piece =
      typeof parsed?.response === "string"
        ? parsed.response
        : typeof parsed?.message?.content === "string"
          ? parsed.message.content
          : "";
    if (!piece) return;
    rawAccum += piece;
    const clean = cleanLocalLlmOutput(rawAccum, family, { trim: false });
    if (clean && clean !== lastEmitted && !signal?.aborted) {
      lastEmitted = clean;
      try {
        onDelta(clean);
      } catch {
        // Ignore UI callback errors while reading NDJSON stream
      }
    }
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done || signal?.aborted) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        processLine(line);
      }
    }
    if (!signal?.aborted) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
        }
      }
    }
  } finally {
    if (signal && typeof signal.removeEventListener === "function") {
      signal.removeEventListener("abort", onAbort);
    }
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release errors
    }
  }

  return cleanLocalLlmOutput(rawAccum, family);
}

async function translateWithOpenAiDirect(
  text,
  settings,
  { fetchImpl = globalThis.fetch, timeoutMs = 45000, onDelta = null } = {},
) {
  if (typeof fetchImpl !== "function") {
    throw createCodedError(
      Error,
      "ERR_FETCH_UNAVAILABLE",
      "fetch is unavailable for direct OpenAI-compatible translation.",
    );
  }
  const model = typeof settings.model === "string" ? settings.model.trim() : "";
  if (!model) {
    throw createCodedError(
      TypeError,
      "ERR_MISSING_MODEL",
      "model is required for openai-compatible engine.",
    );
  }

  const wantStream = typeof onDelta === "function";
  const activeGlossary =
    typeof resolveActiveGlossaryEntries === "function"
      ? resolveActiveGlossaryEntries(settings, { engine: "openai-compatible" })
      : [];
  const payload = buildOpenAiTranslationPayload(model, text, settings.targetLang, {
    endpointUrl: settings.endpointUrl,
    stream: wantStream,
    glossary: activeGlossary,
  });
  let activeUrl = new URL(payload.url);
  const deadlineAt = Date.now() + timeoutMs;
  const getRemainingTimeoutMs = (message) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      throw createCodedError(Error, "ERR_TIMEOUT", message);
    }
    return remaining;
  };

  const sendPost = async (targetUrl, bodyObj) => {
    const parsedTarget = new URL(targetUrl);
    const headers = { "Content-Type": "application/json" };
    if (wantStream) {
      headers.Accept = "text/event-stream, application/x-ndjson, application/json";
    }
    try {
      return await fetchWithTimeout(
        fetchImpl,
        targetUrl,
        {
          method: "POST",
          headers,
          body: JSON.stringify(bodyObj),
        },
        getRemainingTimeoutMs("Local/private LLM endpoint timed out."),
        "Local/private LLM endpoint timed out.",
      );
    } catch (error) {
      if (error instanceof TypeError || /failed to fetch/i.test(String(error?.message ?? ""))) {
        if (isMixedContentUrl(targetUrl)) {
          throw createCodedError(
            Error,
            "ERR_MIXED_CONTENT",
            `Blocked by browser Mixed Content policy for plain HTTP (${parsedTarget.origin}). ` +
              `Use an HTTPS URL (e.g. via tailscale serve) or ensure the t3x-server backend is active.`,
            { cause: error },
          );
        }
        if (isLocalHostname(parsedTarget.hostname)) {
          throw createCodedError(
            Error,
            "ERR_NETWORK_UNREACHABLE",
            `Could not reach ${parsedTarget.origin} (server offline or blocked by CORS). ` +
              `Make sure the local server is running and allows CORS (for Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:*).`,
            { cause: error },
          );
        }
        throw createCodedError(
          Error,
          "ERR_NETWORK_UNREACHABLE",
          `Could not reach ${parsedTarget.origin} (network error or blocked by browser CORS).`,
          { cause: error },
        );
      }
      throw error;
    }
  };

  let res;
  let usedChatFallback = false;
  if (payload.protocol === "ollama-generate-raw") {
    res = await sendPost(payload.url, payload.body);
    if (res.status === 404 && payload.fallbackChatUrl) {
      usedChatFallback = true;
      activeUrl = new URL(payload.fallbackChatUrl);
      res = await sendPost(payload.fallbackChatUrl, payload.fallbackChatBody);
    }
  } else if (payload.tryThinkingSuppress) {
    // Disable thinking/CoT tokens on reasoning-capable local models (llama.cpp/vLLM + LM Studio/Ollama) for fast translation.
    res = await sendPost(payload.url, {
      ...payload.body,
      chat_template_kwargs: { enable_thinking: false },
      reasoning_effort: "none",
    });
    if (res.status === 400 || res.status === 422) {
      res = await sendPost(payload.url, payload.body);
    }
  } else {
    res = await sendPost(payload.url, payload.body);
  }

  if (res.status === 403 && isLocalHostname(activeUrl.hostname)) {
    throw createCodedError(
      Error,
      "ERR_UPSTREAM_HTTP",
      `Local server ${activeUrl.origin} rejected the browser request (HTTP 403). ` +
        `For Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* and restart Ollama.`,
      { status: res.status },
    );
  }
  if (!res.ok) {
    throw createCodedError(
      Error,
      "ERR_UPSTREAM_HTTP",
      `OpenAI-compatible endpoint returned HTTP ${res.status}`,
      { status: res.status },
    );
  }

  const contentType = String(res.headers?.get?.("content-type") || "").toLowerCase();
  if (
    wantStream &&
    contentType.includes("text/event-stream") &&
    res.body &&
    typeof res.body.getReader === "function"
  ) {
    const streamController =
      typeof AbortController === "function" ? new AbortController() : null;
    const streamed = await withTimeout(
      readOpenAiSseStream(res, onDelta, {
        signal: streamController?.signal,
        family: payload.family,
      }),
      getRemainingTimeoutMs("Local/private LLM stream timed out."),
      "Local/private LLM stream timed out.",
      streamController,
    );
    if (!streamed) {
      throw createCodedError(
        Error,
        "ERR_EMPTY_RESPONSE",
        "OpenAI-compatible endpoint returned empty stream.",
      );
    }
    return streamed;
  }

  if (
    wantStream &&
    payload.protocol === "ollama-generate-raw" &&
    !usedChatFallback &&
    res.body &&
    typeof res.body.getReader === "function" &&
    (contentType.includes("ndjson") || contentType.includes("stream"))
  ) {
    const streamController =
      typeof AbortController === "function" ? new AbortController() : null;
    const streamed = await withTimeout(
      readOllamaNdjsonStream(res, onDelta, {
        signal: streamController?.signal,
        family: payload.family,
      }),
      getRemainingTimeoutMs("Local/private LLM stream timed out."),
      "Local/private LLM stream timed out.",
      streamController,
    );
    if (!streamed) {
      throw createCodedError(
        Error,
        "ERR_EMPTY_RESPONSE",
        "Ollama endpoint returned empty stream.",
      );
    }
    return streamed;
  }

  const data = await readJsonWithTimeout(
    res,
    getRemainingTimeoutMs("Local/private LLM endpoint timed out."),
    "Local/private LLM endpoint timed out.",
  );
  const rawOutput =
    payload.protocol === "ollama-generate-raw" && !usedChatFallback
      ? typeof data?.response === "string"
        ? data.response
        : extractOpenAiContent(data)
      : extractOpenAiContent(data);
  const translated = cleanLocalLlmOutput(rawOutput, payload.family);
  if (!translated) {
    throw createCodedError(
      Error,
      "ERR_EMPTY_RESPONSE",
      "OpenAI-compatible endpoint returned empty content.",
    );
  }
  if (wantStream) {
    try {
      onDelta(translated);
    } catch {
      // Ignore UI callback error
    }
  }
  return translated;
}

// Unified engine adapter registry — add future local/remote engines here.
const ENGINE_ADAPTERS = Object.freeze({
  mymemory: Object.freeze({
    id: "mymemory",
    directTranslate: translateWithMyMemoryDirect,
  }),
  bergamot: Object.freeze({
    id: "bergamot",
    clientOnly: true,
  }),
  "openai-compatible": Object.freeze({
    id: "openai-compatible",
    directTranslate: translateWithOpenAiDirect,
  }),
});

function createTranslationClient(
  host,
  { maxEntries = 300, bergamotManager = null } = {},
) {
  const memoryCache = new Map();
  const inflight = new Map();
  const slotProbeCache = new Map();
  const slotProbeInflight = new Map();
  const jitRefreshedKeys = new Map();
  const DIRECT_STREAM_BLOCK_TTL_MS = 60_000;
  const directStreamBlocked = new Map();
  let activeLocalRequests = 0;
  const localWaiters = [];
  let cacheGeneration = 0;
  const bergamot =
    bergamotManager ||
    (typeof createBergamotManager === "function" ? createBergamotManager() : null);

  function makeSlotCacheKey(endpointUrl, model) {
    const rawUrl = typeof endpointUrl === "string" ? endpointUrl.trim() : "";
    if (!rawUrl) return "";
    let endpointKey = rawUrl;
    try {
      endpointKey = resolveOpenAiChatUrl(rawUrl, "endpointUrl");
    } catch {
      // Keep trimmed URL when incomplete
    }
    const modelKey =
      typeof model === "string" ? model.trim().toLowerCase() : "";
    return `${endpointKey}|${modelKey}`;
  }

  function getDirectOriginKey(endpointUrl) {
    const raw = typeof endpointUrl === "string" ? endpointUrl.trim() : "";
    if (!raw) return "";
    try {
      return resolveServerOriginUrl(raw).toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  }

  function isDirectStreamBlocked(endpointUrl) {
    const originKey = getDirectOriginKey(endpointUrl);
    if (!originKey) return false;
    const expiresAt = directStreamBlocked.get(originKey) || 0;
    if (expiresAt > Date.now()) return true;
    if (expiresAt > 0) directStreamBlocked.delete(originKey);
    return false;
  }

  function markDirectStreamBlocked(endpointUrl) {
    const originKey = getDirectOriginKey(endpointUrl);
    if (!originKey) return;
    directStreamBlocked.set(originKey, Date.now() + DIRECT_STREAM_BLOCK_TTL_MS);
  }

  function isDirectStreamCorsOrNetworkBlock(err) {
    const code = err?.code;
    return (
      code === "ERR_NETWORK_UNREACHABLE" ||
      code === "ERR_MIXED_CONTENT" ||
      (code === "ERR_UPSTREAM_HTTP" && err?.status === 403)
    );
  }

  function getSlotCacheTtlMs(info) {
    if (info?.slots != null) return 30_000;
    if (
      info?.reason === "model-not-loaded" ||
      info?.reason === "target-model-not-loaded"
    ) {
      return 8_000;
    }
    return 60_000;
  }

  function normalizeSlotProbeInfo(info) {
    if (!info || typeof info !== "object") return null;
    const slots = parsePositiveSlotCount(info.slots);
    return {
      slots,
      source: typeof info.source === "string" ? info.source : "unsupported",
      engine: typeof info.engine === "string" ? info.engine : "",
      loadedModel:
        typeof info.loadedModel === "string" ? info.loadedModel : "",
      reason:
        typeof info.reason === "string"
          ? info.reason
          : slots
            ? "detected"
            : "server-not-reported",
    };
  }

  function readSlotCacheEntry(key) {
    if (!key) return null;
    const entry = slotProbeCache.get(key);
    if (!entry) return null;
    return {
      info: entry.info,
      stale: Date.now() > entry.expiresAt,
    };
  }

  function primeLocalSlotInfo(endpointUrl, model, info) {
    const key = makeSlotCacheKey(endpointUrl, model);
    if (!key) return;
    const normalized = normalizeSlotProbeInfo(info);
    if (!normalized) return;
    slotProbeCache.set(key, {
      info: normalized,
      expiresAt: Date.now() + getSlotCacheTtlMs(normalized),
    });
  }

  async function probeLocalServerSlots(
    endpointUrl,
    model,
    { forceRefresh = false } = {},
  ) {
    const rawUrl = typeof endpointUrl === "string" ? endpointUrl.trim() : "";
    const rawModel = typeof model === "string" ? model.trim() : "";
    if (!rawUrl) {
      return {
        slots: null,
        source: "none",
        engine: "",
        loadedModel: "",
        reason: "none",
      };
    }
    const key = makeSlotCacheKey(rawUrl, rawModel);
    if (!forceRefresh && key) {
      const cachedEntry = readSlotCacheEntry(key);
      if (cachedEntry && !cachedEntry.stale) {
        return cachedEntry.info;
      }
    }
    if (isOllamaEndpointUrl(rawUrl)) {
      const info = {
        slots: null,
        source: "unsupported",
        engine: "Ollama",
        loadedModel: "",
        reason: "ollama-no-slot-api",
      };
      primeLocalSlotInfo(rawUrl, rawModel, info);
      return info;
    }
    if (key && slotProbeInflight.has(key)) {
      return slotProbeInflight.get(key);
    }
    const probePromise = detectLocalServerSlots(host, rawUrl, rawModel)
      .then((res) => {
        const normalized = normalizeSlotProbeInfo(res) || {
          slots: null,
          source: "unsupported",
          engine: "",
          loadedModel: "",
          reason: "server-not-reported",
        };
        primeLocalSlotInfo(rawUrl, rawModel, normalized);
        return normalized;
      })
      .finally(() => {
        if (key && slotProbeInflight.get(key) === probePromise) {
          slotProbeInflight.delete(key);
        }
      });
    if (key) {
      slotProbeInflight.set(key, probePromise);
    }
    return probePromise;
  }

  function buildConcurrencyResult(settings, cached) {
    const s = normalizeSettings(settings);
    if (s.engine !== "openai-compatible") {
      return {
        mode: s.localLlmConcurrencyMode,
        effectiveSlots: 1,
        queueConcurrency: 2,
        detectedSlots: null,
        source: "none",
        engine: "",
        loadedModel: "",
        reason: "not-local-llm",
      };
    }
    const detectedSlots = cached?.slots ?? null;
    if (s.localLlmConcurrencyMode === "manual") {
      const k = clampLocalLlmConcurrency(s.localLlmConcurrency);
      return {
        mode: "manual",
        effectiveSlots: k,
        queueConcurrency: k,
        detectedSlots,
        source: cached?.source || "none",
        engine: cached?.engine || "",
        loadedModel: cached?.loadedModel || "",
        reason: "manual",
      };
    }
    if (detectedSlots !== null && detectedSlots >= 1) {
      return {
        mode: "auto",
        effectiveSlots: detectedSlots,
        queueConcurrency: detectedSlots,
        detectedSlots,
        source: cached?.source || "unsupported",
        engine: cached?.engine || "",
        loadedModel: cached?.loadedModel || "",
        reason: "detected",
      };
    }
    return {
      mode: "auto",
      effectiveSlots: 1,
      queueConcurrency: 2,
      detectedSlots: null,
      source: cached?.source || "none",
      engine: cached?.engine || "",
      loadedModel: "",
      reason:
        cached?.reason || (s.endpointUrl ? "server-not-reported" : "none"),
    };
  }

  function getCachedLocalConcurrency(rawSettings) {
    const s = normalizeSettings(rawSettings);
    const key = makeSlotCacheKey(s.endpointUrl, s.model);
    const cachedEntry = key ? readSlotCacheEntry(key) : null;
    if (
      cachedEntry?.stale &&
      s.engine === "openai-compatible" &&
      s.localLlmConcurrencyMode === "auto" &&
      s.endpointUrl &&
      key &&
      !slotProbeInflight.has(key)
    ) {
      const now = Date.now();
      const lastRefresh = jitRefreshedKeys.get(key) || 0;
      if (now - lastRefresh >= 5000) {
        jitRefreshedKeys.set(key, now);
        Promise.resolve()
          .then(() =>
            probeLocalServerSlots(s.endpointUrl, s.model, {
              forceRefresh: true,
            }),
          )
          .catch(() => {});
      }
    }
    return buildConcurrencyResult(s, cachedEntry ? cachedEntry.info : null);
  }

  async function resolveLocalConcurrency(
    rawSettings,
    { forceRefresh = false } = {},
  ) {
    const s = normalizeSettings(rawSettings);
    if (s.engine !== "openai-compatible" || !s.endpointUrl) {
      return buildConcurrencyResult(s, null);
    }
    const key = makeSlotCacheKey(s.endpointUrl, s.model);
    if (s.localLlmConcurrencyMode === "manual" && !forceRefresh) {
      const cachedEntry = key ? readSlotCacheEntry(key) : null;
      return buildConcurrencyResult(s, cachedEntry ? cachedEntry.info : null);
    }
    const info = await probeLocalServerSlots(s.endpointUrl, s.model, {
      forceRefresh,
    });
    return buildConcurrencyResult(s, info);
  }

  function maybeTriggerBackgroundSlotProbe(settings) {
    const s = normalizeSettings(settings);
    if (
      s.engine !== "openai-compatible" ||
      s.localLlmConcurrencyMode !== "auto" ||
      !s.endpointUrl
    ) {
      return;
    }
    const key = makeSlotCacheKey(s.endpointUrl, s.model);
    if (!key) return;
    const entry = readSlotCacheEntry(key);
    const shouldRefresh =
      !entry ||
      entry.stale ||
      (entry.info.slots === null && entry.info.source === "lmstudio-v1");
    if (!shouldRefresh) {
      return;
    }
    const now = Date.now();
    const lastRefresh = jitRefreshedKeys.get(key) || 0;
    if (now - lastRefresh < 5000) return;
    jitRefreshedKeys.set(key, now);
    Promise.resolve()
      .then(() =>
        probeLocalServerSlots(s.endpointUrl, s.model, { forceRefresh: true }),
      )
      .catch(() => {});
  }

  async function withLocalConcurrencyLimit(settings, fn) {
    const conc = getCachedLocalConcurrency(settings);
    const shouldGate =
      conc.mode === "manual" ||
      (conc.mode === "auto" && conc.detectedSlots !== null);
    if (!shouldGate) {
      return fn();
    }
    const limit = Math.max(1, conc.effectiveSlots || 1);
    while (activeLocalRequests >= limit) {
      await new Promise((resolve) => {
        localWaiters.push(resolve);
      });
    }
    activeLocalRequests += 1;
    try {
      return await fn();
    } finally {
      activeLocalRequests = Math.max(0, activeLocalRequests - 1);
      const waiters = localWaiters.splice(0, localWaiters.length);
      for (const wake of waiters) wake();
    }
  }

  function makeCacheKey(text, settings) {
    const usesEndpoint =
      settings.engine === "openai-compatible" ||
      settings.fallbackEngine === "openai-compatible";
    const endpointKey = usesEndpoint ? settings.endpointUrl : "";
    const modelKey = usesEndpoint ? settings.model : "";
    const usesGlossary =
      settings.engine === "bergamot" ||
      settings.fallbackEngine === "bergamot" ||
      usesEndpoint;
    const glossaryKey =
      usesGlossary &&
      settings.glossaryEnabled !== false &&
      typeof resolveActiveGlossaryEntries === "function" &&
      typeof serializeGlossaryEntries === "function"
        ? hashText(
            serializeGlossaryEntries(
              resolveActiveGlossaryEntries(settings, {
                includeLlmExtended: usesEndpoint,
              }),
            ),
          )
        : "g0";
    return [
      settings.engine,
      settings.fallbackEngine,
      settings.targetLang,
      endpointKey,
      modelKey,
      glossaryKey,
      hashText(text),
    ].join(":");
  }

  function getCached(key) {
    if (!memoryCache.has(key)) return null;
    const entry = memoryCache.get(key);
    memoryCache.delete(key);
    memoryCache.set(key, entry);
    return entry;
  }

  function setCached(key, value) {
    if (memoryCache.has(key)) {
      memoryCache.delete(key);
    } else if (memoryCache.size >= maxEntries) {
      const oldest = memoryCache.keys().next().value;
      memoryCache.delete(oldest);
    }
    memoryCache.set(key, value);
  }

  async function executeSingleEngine(
    text,
    settings,
    engineId,
    { onProgress = null, onStatus = null } = {},
  ) {
    const adapter =
      ENGINE_ADAPTERS[engineId] || ENGINE_ADAPTERS[DEFAULT_SETTINGS.engine];

    if (adapter.id === "bergamot") {
      if (!bergamot || typeof bergamot.translate !== "function") {
        throw createCodedError(
          Error,
          "ERR_ENGINE_UNAVAILABLE",
          "Offline Firefox Bergamot engine is unavailable in this runtime.",
        );
      }
      const translatedText = await bergamot.translate(text, settings, {
        onStatus,
      });
      return {
        translatedText,
        usedEngine: adapter.id,
        cached: false,
      };
    }

    const executeEndpoint = async () => {
      const hasBackendRpc = Boolean(
        host?.server && typeof host.server.call === "function",
      );
      const rpcTimeoutMs =
        adapter.id === "openai-compatible"
          ? 50_000
          : adapter.id === "mymemory"
            ? Math.max(
                25_000,
                Math.min(90_000, Math.ceil(Math.max(1, text.length) / 350) * 15_000),
              )
            : 25_000;
      const rpcTimeoutSec = Math.round(rpcTimeoutMs / 1000);

      const callBackendTranslate = async () => {
        const rpcParams = {
          text,
          engine: adapter.id,
          targetLang: settings.targetLang,
          endpointUrl: settings.endpointUrl,
          model: settings.model,
        };
        if (
          adapter.id === "openai-compatible" &&
          typeof resolveActiveGlossaryEntries === "function" &&
          typeof matchGlossaryEntries === "function"
        ) {
          const matchedGlossary = matchGlossaryEntries(
            text,
            resolveActiveGlossaryEntries(settings, { engine: "openai-compatible" }),
            { maxMatches: MAX_GLOSSARY_LLM_MATCHES },
          );
          if (matchedGlossary.length > 0) {
            rpcParams.glossary = matchedGlossary;
          }
        }
        const res = await withTimeout(
          host.server.call("translate", rpcParams),
          rpcTimeoutMs,
          `Background translation server timed out after ${rpcTimeoutSec}s.`,
        );
        if (!res || typeof res.translatedText !== "string") {
          throw createCodedError(
            Error,
            "ERR_INVALID_SERVER_RESPONSE",
            "Translation server returned an invalid response.",
          );
        }
        return {
          translatedText: res.translatedText,
          usedEngine: res.usedEngine || adapter.id,
          cached: Boolean(res.cached),
        };
      };

      const preferDirectStream =
        typeof onProgress === "function" &&
        adapter.id === "openai-compatible" &&
        typeof adapter.directTranslate === "function" &&
        !(hasBackendRpc && isDirectStreamBlocked(settings.endpointUrl));

      // When token-level progress is requested for OpenAI-compatible local LLMs,
      // try direct SSE streaming first for low-latency first-token rendering,
      // falling back to backend RPC if direct browser fetch is blocked.
      if (preferDirectStream) {
        try {
          const translatedText = await adapter.directTranslate(text, settings, {
            onDelta: onProgress,
          });
          return {
            translatedText,
            usedEngine: adapter.id,
            cached: false,
          };
        } catch (directError) {
          if (!hasBackendRpc) {
            throw directError;
          }
          try {
            const rpcRes = await callBackendTranslate();
            if (!rpcRes.cached && isDirectStreamCorsOrNetworkBlock(directError)) {
              markDirectStreamBlocked(settings.endpointUrl);
            }
            return rpcRes;
          } catch (rpcError) {
            throw isServerUnavailableError(rpcError) ? directError : rpcError;
          }
        }
      }

      // 1. Prefer backend server.mjs when available (provides disk LRU cache and no browser CORS limits).
      if (hasBackendRpc) {
        try {
          return await callBackendTranslate();
        } catch (error) {
          if (!isServerUnavailableError(error)) {
            throw error;
          }
          // Fall through to direct renderer adapter when backend rpc.pipe is unavailable.
        }
      }

      // 2. Direct renderer fallback (works on stock upstream host even without rpc.pipe or in browser).
      if (typeof adapter.directTranslate === "function") {
        const translatedText = await adapter.directTranslate(text, settings, {
          onDelta: onProgress,
        });
        return {
          translatedText,
          usedEngine: adapter.id,
          cached: false,
        };
      }

      throw createCodedError(
        Error,
        "ERR_ENGINE_UNAVAILABLE",
        `Translation engine '${adapter.id}' is unavailable in this runtime.`,
      );
    };

    if (adapter.id === "openai-compatible") {
      const result = await withLocalConcurrencyLimit(settings, executeEndpoint);
      maybeTriggerBackgroundSlotProbe(settings);
      return result;
    }

    return executeEndpoint();
  }

  // Fallback runs only when fallbackEngine is explicitly configured by the user (사용자 명시 설정 시에만 폴백 엔진 실행).
  async function executeTranslate(
    text,
    settings,
    {
      onProgress = null,
      onStatus = null,
      bypassCache = false,
      bypassSegmentSplit = false,
    } = {},
  ) {
    try {
      if (
        !bypassSegmentSplit &&
        settings.engine === "openai-compatible" &&
        text.length >= LOCAL_LLM_PARALLEL_MIN_CHARS
      ) {
        const conc = await resolveLocalConcurrency(settings);
        if (conc.effectiveSlots > 1) {
          const segments = splitParallelLocalSegments(text, {
            maxSegments: Math.min(
              conc.effectiveSlots * 2,
              MAX_LOCAL_LLM_CONCURRENCY,
            ),
            targetChunkChars: 520,
            minChunkChars: 60,
          });
          const nonEmptyIndices = [];
          for (let i = 0; i < segments.length; i += 1) {
            if (segments[i].chunk.trim()) nonEmptyIndices.push(i);
          }
          if (nonEmptyIndices.length >= 2) {
            const segmentResults = segments.map((s) =>
              s.chunk.trim() ? null : s.chunk,
            );
            const segmentPartials = new Array(segments.length).fill("");
            let aborted = false;
            let usedFallback = false;

            const emitOrderedProgress = () => {
              if (aborted || typeof onProgress !== "function") return;
              let out = "";
              for (let i = 0; i < segments.length; i += 1) {
                if (segmentResults[i] !== null) {
                  out += segmentResults[i] + segments[i].sepAfter;
                } else {
                  if (segmentPartials[i]) {
                    out += segmentPartials[i];
                  }
                  break;
                }
              }
              if (out) {
                try {
                  onProgress(out);
                } catch {
                  // Ignore UI callback error
                }
              }
            };

            const limit = Math.min(conc.effectiveSlots, nonEmptyIndices.length);
            let cursor = 0;
            const worker = async () => {
              while (!aborted) {
                const idxPos = cursor;
                cursor += 1;
                if (idxPos >= nonEmptyIndices.length) break;
                const segIdx = nonEmptyIndices[idxPos];
                const rawSeg = segments[segIdx].chunk;
                const leadMatch = rawSeg.match(/^(\s*)/);
                const trailMatch = rawSeg.match(/(\s*)$/);
                const lead = leadMatch ? leadMatch[1] : "";
                const trail = trailMatch ? trailMatch[1] : "";
                const core = rawSeg.trim();

                const segKey = makeCacheKey(core, settings);
                const hit = !bypassCache ? getCached(segKey) : null;
                let translatedCore;
                if (hit && hit.usedEngine === "openai-compatible") {
                  translatedCore = hit.translatedText;
                  usedFallback = usedFallback || Boolean(hit.usedFallback);
                } else {
                  const res = await executeSingleEngine(
                    core,
                    settings,
                    "openai-compatible",
                    {
                      onStatus,
                      onProgress:
                        typeof onProgress === "function"
                          ? (partial) => {
                              if (aborted) return;
                              segmentPartials[segIdx] = lead + partial;
                              emitOrderedProgress();
                            }
                          : null,
                    },
                  );
                  translatedCore = res.translatedText;
                  setCached(segKey, {
                    translatedText: translatedCore,
                    usedEngine: res.usedEngine,
                    usedFallback: false,
                  });
                }
                if (aborted) return;
                segmentResults[segIdx] = lead + translatedCore + trail;
                segmentPartials[segIdx] = "";
                emitOrderedProgress();
              }
            };

            try {
              await Promise.all(
                Array.from({ length: limit }, () =>
                  worker().catch((err) => {
                    aborted = true;
                    throw err;
                  }),
                ),
              );
            } catch (segErr) {
              aborted = true;
              throw segErr;
            }

            const joined = segments
              .map((s, i) => (segmentResults[i] ?? "") + s.sepAfter)
              .join("");
            return {
              translatedText: joined,
              usedEngine: "openai-compatible",
              cached: false,
              usedFallback,
            };
          }
        }
      }

      const primary = await executeSingleEngine(text, settings, settings.engine, {
        onProgress,
        onStatus,
      });
      return {
        ...primary,
        usedFallback: false,
      };
    } catch (primaryError) {
      const fb = settings.fallbackEngine;
      if (!fb || fb === "none" || fb === settings.engine) {
        throw primaryError;
      }
      try {
        const fallback = await executeSingleEngine(text, settings, fb, {
          onProgress,
          onStatus,
        });
        return {
          ...fallback,
          usedFallback: true,
        };
      } catch (fallbackError) {
        const primaryMsg = String(primaryError?.message ?? primaryError);
        const fallbackMsg = String(fallbackError?.message ?? fallbackError);
        const combined = new Error(
          `All configured translation engines failed. (${settings.engine}: ${primaryMsg} | fallback ${fb}: ${fallbackMsg})`,
        );
        combined.code = "ALL_ENGINES_FAILED";
        combined.primaryEngine = settings.engine;
        combined.primaryError = primaryMsg;
        combined.fallbackEngine = fb;
        combined.fallbackError = fallbackMsg;
        throw combined;
      }
    }
  }

  async function translate(
    text,
    rawSettings,
    {
      bypassCache = false,
      onProgress = null,
      onStatus = null,
      bypassSegmentSplit = false,
    } = {},
  ) {
    const sourceText = typeof text === "string" ? text : String(text ?? "");
    if (!sourceText.trim()) {
      return {
        translatedText: sourceText,
        usedEngine: "none",
        cached: true,
        usedFallback: false,
      };
    }

    const settings = normalizeSettings(rawSettings);
    const key = makeCacheKey(sourceText, settings);

    if (!bypassCache) {
      const hit = getCached(key);
      if (hit) {
        return {
          translatedText: hit.translatedText,
          usedEngine: hit.usedEngine,
          cached: true,
          usedFallback: Boolean(hit.usedFallback),
        };
      }
      if (inflight.has(key)) {
        return inflight.get(key);
      }
    }

    const genAtStart = cacheGeneration;
    const promise = executeTranslate(sourceText, settings, {
      onProgress,
      onStatus,
      bypassCache,
      bypassSegmentSplit,
    })
      .then((res) => {
        if (genAtStart === cacheGeneration) {
          setCached(key, {
            translatedText: res.translatedText,
            usedEngine: res.usedEngine,
            usedFallback: Boolean(res.usedFallback),
          });
        }
        return res;
      })
      .finally(() => {
        if (inflight.get(key) === promise) {
          inflight.delete(key);
        }
      });

    if (!bypassCache) {
      inflight.set(key, promise);
    }
    return promise;
  }

  function peekCache(text, rawSettings) {
    const sourceText = typeof text === "string" ? text : String(text ?? "");
    if (!sourceText.trim()) return null;
    const settings = normalizeSettings(rawSettings);
    const key = makeCacheKey(sourceText, settings);
    const hit = getCached(key);
    if (!hit) return null;
    return {
      translatedText: hit.translatedText,
      usedEngine: hit.usedEngine,
      usedFallback: Boolean(hit.usedFallback),
      cached: true,
    };
  }

  function primeCache(
    text,
    rawSettings,
    { translatedText, usedEngine, usedFallback = false },
  ) {
    const sourceText = typeof text === "string" ? text : String(text ?? "");
    if (!sourceText.trim() || !translatedText) return;
    const settings = normalizeSettings(rawSettings);
    const key = makeCacheKey(sourceText, settings);
    setCached(key, {
      translatedText,
      usedEngine: usedEngine || settings.engine,
      usedFallback: Boolean(usedFallback),
    });
  }

  function clearMemoryCache() {
    cacheGeneration += 1;
    memoryCache.clear();
    directStreamBlocked.clear();
  }

  return {
    translate,
    peekCache,
    primeCache,
    clearMemoryCache,
    clearDirectStreamBlock: () => directStreamBlocked.clear(),
    getMemoryCacheSize: () => memoryCache.size,
    getBergamotManager: () => bergamot,
    resolveLocalConcurrency,
    getCachedLocalConcurrency,
    primeLocalSlotInfo,
    probeLocalServerSlots,
    dispose: () => {
      if (bergamot && typeof bergamot.dispose === "function") {
        bergamot.dispose();
      }
    },
  };
}

const LOCAL_MODEL_PROBES = Object.freeze([
  Object.freeze({
    engine: "Ollama",
    probeUrl: `${LOCAL_OLLAMA_BASE_URL}/api/tags`,
    endpointUrl: LOCAL_OLLAMA_CHAT_URL,
    kind: "ollama",
  }),
  Object.freeze({
    engine: "LM Studio",
    probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models`,
    endpointUrl: LOCAL_LM_STUDIO_CHAT_URL,
    kind: "lmstudio-v1",
    candidates: Object.freeze([
      Object.freeze({
        probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models`,
        kind: "lmstudio-v1",
      }),
      Object.freeze({
        probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v0/models`,
        kind: "lmstudio-v0",
      }),
      Object.freeze({
        probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/v1/models`,
        kind: "openai",
      }),
    ]),
  }),
]);

function hasExpectedProbePayloadClient(kind, data) {
  if (!data || typeof data !== "object") return false;
  if (kind === "ollama" || kind === "lmstudio-v1") {
    return Array.isArray(data.models);
  }
  return Array.isArray(data.data);
}

async function detectLocalModelsDirect(
  customEndpointUrl = "",
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = 2500,
    secureContext = isSecureBrowserContext(),
  } = {},
) {
  if (typeof fetchImpl !== "function") {
    return {
      models: [],
      detectedEngines: [],
      via: "direct",
      diagnostics: [
        {
          engine: "runtime",
          custom: false,
          code: "no-fetch",
          message: "fetch API is unavailable",
        },
      ],
      capabilities: { lmStudioDownload: false },
    };
  }

  const probes = [];
  const diagnostics = [];
  const trimmedCustom =
    typeof customEndpointUrl === "string" ? customEndpointUrl.trim() : "";

  if (trimmedCustom) {
    try {
      const chatUrlStr = resolveOpenAiChatUrl(trimmedCustom, "endpointUrl");
      const chatUrl = new URL(chatUrlStr);
      const modelsUrl = resolveOpenAiModelsUrl(trimmedCustom);
      const exists = LOCAL_MODEL_PROBES.some(
        (p) => p.endpointUrl.toLowerCase() === chatUrlStr.toLowerCase(),
      );
      if (!exists) {
        probes.push({
          engine: chatUrl.host,
          probeUrl: modelsUrl,
          endpointUrl: chatUrlStr,
          kind: "openai",
          custom: true,
        });
      }
    } catch (error) {
      diagnostics.push({
        engine: trimmedCustom,
        probeUrl: trimmedCustom,
        endpointUrl: trimmedCustom,
        custom: true,
        code: "invalid-url",
        message: String(error?.message ?? error),
      });
    }
  }
  for (const p of LOCAL_MODEL_PROBES) {
    probes.push({ ...p, custom: false });
  }

  const probeTimeoutMs = Math.min(Number(timeoutMs) || 2500, 1500);
  const settled = await Promise.allSettled(
    probes.map(async (probe) => {
      const candidates =
        Array.isArray(probe.candidates) && probe.candidates.length > 0
          ? probe.candidates
          : [{ probeUrl: probe.probeUrl, kind: probe.kind }];

      for (let i = 0; i < candidates.length; i += 1) {
        const cand = candidates[i];
        const hasNext = i < candidates.length - 1;
        let res;
        try {
          res = await fetchWithTimeout(
            fetchImpl,
            cand.probeUrl,
            {
              method: "GET",
              headers: { Accept: "application/json" },
            },
            probeTimeoutMs,
            `${probe.engine} probe timed out`,
          );
        } catch (error) {
          const msg = String(error?.message ?? error);
          const isTimeout =
            error?.code === "ERR_TIMEOUT" ||
            error?.name === "TimeoutError" ||
            /timed out/i.test(msg);
          if (isTimeout && hasNext) {
            continue;
          }
          let code = "cors-or-offline";
          if (isTimeout) {
            code = "timeout";
          } else if (isMixedContentUrl(cand.probeUrl, secureContext)) {
            code = "mixed-content";
          }
          diagnostics.push({
            engine: probe.engine,
            probeUrl: cand.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code,
            message: msg,
          });
          return null;
        }

        if (!res.ok) {
          if (
            res.status !== 403 &&
            (res.status === 404 || res.status === 405 || res.status >= 500) &&
            hasNext
          ) {
            continue;
          }
          diagnostics.push({
            engine: probe.engine,
            probeUrl: cand.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: res.status === 403 ? "http-403" : "http-error",
            status: res.status,
          });
          return null;
        }

        let data;
        try {
          data = await readJsonWithTimeout(
            res,
            probeTimeoutMs,
            `${probe.engine} probe timed out`,
          );
        } catch (jsonErr) {
          if (hasNext) {
            continue;
          }
          diagnostics.push({
            engine: probe.engine,
            probeUrl: cand.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: jsonErr?.code === "ERR_TIMEOUT" ? "timeout" : "non-json",
            ...(jsonErr?.code === "ERR_TIMEOUT"
              ? { message: String(jsonErr?.message ?? jsonErr) }
              : {}),
          });
          return null;
        }

        if (!hasExpectedProbePayloadClient(cand.kind, data)) {
          if (hasNext) {
            continue;
          }
          diagnostics.push({
            engine: probe.engine,
            probeUrl: cand.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: "non-json",
          });
          return null;
        }

        return {
          engine: probe.engine,
          endpointUrl: probe.endpointUrl,
          kind: cand.kind,
          entries: parseProbeModelEntries({ ...probe, kind: cand.kind }, data),
        };
      }
      return null;
    }),
  );

  const results = settled.map((s) => (s.status === "fulfilled" ? s.value : null));

  const detectedEngines = [];
  const models = [];
  const seen = new Set();
  let lmStudioDownload = false;

  for (const item of results) {
    if (!item) continue;
    detectedEngines.push(item.engine);
    if (item.engine === "LM Studio" && item.kind === "lmstudio-v1") {
      lmStudioDownload = true;
    }
    for (const entry of item.entries) {
      const key = `${item.endpointUrl}|${entry.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      models.push({
        engine: item.engine,
        endpointUrl: item.endpointUrl,
        model: entry.model,
        label: `${item.engine} · ${entry.model}`,
        ...(entry.quantization ? { quantization: entry.quantization } : {}),
        ...(entry.loaded ? { loaded: true } : {}),
        ...(entry.parallelSlots ? { parallelSlots: entry.parallelSlots } : {}),
      });
    }
  }

  return {
    models,
    detectedEngines,
    via: "direct",
    diagnostics,
    capabilities: { lmStudioDownload },
  };
}

async function detectLocalModels(host, customEndpointUrl = "", options = {}) {
  let backendUnavailable = false;
  if (host?.server && typeof host.server.call === "function") {
    try {
      const res = await withTimeout(
        host.server.call("detectLocalModels", {
          endpointUrl: customEndpointUrl,
        }),
        6500,
        "Local model detection timed out.",
      );
      if (res && Array.isArray(res.models)) {
        return {
          models: res.models,
          detectedEngines: Array.isArray(res.detectedEngines)
            ? res.detectedEngines
            : [],
          via: "server",
          backendUnavailable: false,
          diagnostics: Array.isArray(res.diagnostics) ? res.diagnostics : [],
          capabilities:
            res.capabilities && typeof res.capabilities === "object"
              ? { lmStudioDownload: Boolean(res.capabilities.lmStudioDownload) }
              : { lmStudioDownload: false },
        };
      }
    } catch {
      backendUnavailable = true;
    }
  } else {
    backendUnavailable = true;
  }
  const direct = await detectLocalModelsDirect(customEndpointUrl, options);
  return {
    ...direct,
    backendUnavailable,
  };
}

async function detectLocalServerSlotsDirect(
  endpointUrl = "",
  model = "",
  { fetchImpl = globalThis.fetch, timeoutMs = 1200 } = {},
) {
  const rawUrl = typeof endpointUrl === "string" ? endpointUrl.trim() : "";
  const targetModel = typeof model === "string" ? model.trim() : "";
  if (!rawUrl) {
    return {
      slots: null,
      source: "none",
      engine: "",
      loadedModel: "",
      reason: "none",
      via: "direct",
    };
  }

  let origin;
  try {
    origin = resolveServerOriginUrl(rawUrl);
  } catch {
    return {
      slots: null,
      source: "none",
      engine: "",
      loadedModel: "",
      reason: "invalid-url",
      via: "direct",
    };
  }

  if (isOllamaEndpointUrl(rawUrl)) {
    return {
      slots: null,
      source: "unsupported",
      engine: "Ollama",
      loadedModel: "",
      reason: "ollama-no-slot-api",
      via: "direct",
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      slots: null,
      source: "unsupported",
      engine: "",
      loadedModel: "",
      reason: "server-not-reported",
      via: "direct",
    };
  }

  const probeTimeoutMs = Math.min(Number(timeoutMs) || 1200, 1500);
  const fetchSlotJson = async (targetUrl, label) => {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        targetUrl,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
        probeTimeoutMs,
        `${label} probe timed out`,
      );
      if (!res.ok) return { ok: false, status: res.status, data: null };
      const data = await readJsonWithTimeout(
        res,
        probeTimeoutMs,
        `${label} probe timed out`,
      );
      return { ok: true, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  };

  const lms = await fetchSlotJson(`${origin}/api/v1/models`, "LM Studio slots");
  if (
    lms.ok &&
    lms.data &&
    typeof lms.data === "object" &&
    Array.isArray(lms.data.models)
  ) {
    const info = extractLmStudioParallelSlots(lms.data, targetModel);
    if (info.slots !== null) {
      return {
        slots: info.slots,
        source: "lmstudio-v1",
        engine: "LM Studio",
        loadedModel: info.loadedModel,
        reason: "detected",
        via: "direct",
      };
    }
    return {
      slots: null,
      source: "lmstudio-v1",
      engine: "LM Studio",
      loadedModel: info.loadedModel,
      reason:
        info.loadedCount === 0
          ? "model-not-loaded"
          : info.matchedLoadedModel
            ? "server-not-reported"
            : "target-model-not-loaded",
      via: "direct",
    };
  }

  const propsRes = await fetchSlotJson(`${origin}/props`, "llama.cpp props");
  if (propsRes.ok && propsRes.data) {
    const slots = extractLlamaCppSlotsFromProps(propsRes.data);
    if (slots !== null) {
      return {
        slots,
        source: "llamacpp-props",
        engine: "llama.cpp",
        loadedModel: "",
        reason: "detected",
        via: "direct",
      };
    }
  }

  const slotsRes = await fetchSlotJson(`${origin}/slots`, "llama.cpp slots");
  if (slotsRes.ok && slotsRes.data) {
    const slots = extractLlamaCppSlotsFromSlotsList(slotsRes.data);
    if (slots !== null) {
      return {
        slots,
        source: "llamacpp-slots",
        engine: "llama.cpp",
        loadedModel: "",
        reason: "detected",
        via: "direct",
      };
    }
  }

  return {
    slots: null,
    source: "unsupported",
    engine: "",
    loadedModel: "",
    reason: "server-not-reported",
    via: "direct",
  };
}

async function detectLocalServerSlots(
  host,
  endpointUrl = "",
  model = "",
  options = {},
) {
  if (host?.server && typeof host.server.call === "function") {
    try {
      const res = await withTimeout(
        host.server.call("detectLocalServerSlots", { endpointUrl, model }),
        5500,
        "Local server slot detection timed out.",
      );
      if (
        res &&
        typeof res === "object" &&
        typeof res.reason === "string" &&
        "slots" in res
      ) {
        return res;
      }
    } catch {
      // Fall through to direct slot probe when backend RPC is unavailable or older.
    }
  }
  return detectLocalServerSlotsDirect(endpointUrl, model, options);
}

function getOllamaInstallInfo(platformHint = "") {
  const hint =
    String(
      platformHint ||
        (typeof navigator !== "undefined"
          ? navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ""
          : ""),
    ).trim();
  if (/mac/i.test(hint)) {
    return {
      os: "macos",
      command: "brew install ollama",
      downloadUrl: "https://ollama.com/download",
    };
  }
  if (/linux/i.test(hint) && !/android/i.test(hint)) {
    return {
      os: "linux",
      command: "curl -fsSL https://ollama.com/install.sh | sh",
      downloadUrl: "https://ollama.com/download",
    };
  }
  return {
    os: "windows",
    command: "winget install Ollama.Ollama",
    downloadUrl: "https://ollama.com/download",
  };
}

// Pull an allowlisted translation model from local Ollama (direct NDJSON stream first, backend RPC fallback on 403/CORS)
// (로컬 Ollama 허용 모델 내려받기 — 1차 direct NDJSON 진행률 스트리밍, 403/CORS 차단 시 백엔드 RPC 폴백).
async function pullRecommendedOllamaModel(
  host,
  modelId,
  { fetchImpl = globalThis.fetch, onProgress = null, signal = null } = {},
) {
  const spec = getRecommendedOllamaModel(modelId);
  if (!spec) {
    throw createCodedError(
      RangeError,
      "ERR_OLLAMA_UNSUPPORTED_MODEL",
      "Requested model is not in the recommended Ollama allowlist.",
    );
  }
  if (signal?.aborted) {
    throw createCodedError(
      Error,
      "ERR_OLLAMA_ABORTED",
      "Ollama model download was cancelled.",
    );
  }

  let directFailure = null;
  if (typeof fetchImpl === "function") {
    try {
      const res = await fetchImpl(`${LOCAL_OLLAMA_BASE_URL}/api/pull`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: spec.ollamaModel, stream: true }),
        ...(signal ? { signal } : {}),
      });
      if (res.status === 403) {
        directFailure = createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `Local server ${LOCAL_OLLAMA_BASE_URL} rejected the browser request (HTTP 403). ` +
            `For Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* and restart Ollama.`,
          { status: 403 },
        );
      } else if (!res.ok) {
        throw createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `Ollama pull returned HTTP ${res.status} for ${spec.ollamaModel}`,
          { status: res.status },
        );
      } else if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let lastStatus = "success";

        const onAbort = () => {
          try {
            reader.cancel(signal?.reason).catch(() => {});
          } catch {
            // Ignore cancel error
          }
        };
        if (signal && typeof signal.addEventListener === "function") {
          signal.addEventListener("abort", onAbort, { once: true });
        }

        const handlePullLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let parsed;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            return;
          }
          if (typeof parsed?.error === "string" && parsed.error.trim()) {
            throw createCodedError(
              Error,
              "ERR_OLLAMA_PULL_FAILED",
              `Ollama pull failed for ${spec.ollamaModel}: ${parsed.error.trim()}`,
            );
          }
          const completed = Number(parsed?.completed) || 0;
          const total = Number(parsed?.total) || spec.sizeBytes || 0;
          const percent =
            total > 0 && completed > 0
              ? Math.min(100, Math.round((completed / total) * 100))
              : null;
          lastStatus = typeof parsed?.status === "string" ? parsed.status : lastStatus;
          if (typeof onProgress === "function") {
            try {
              onProgress({ status: lastStatus, completed, total, percent });
            } catch {
              // Ignore UI progress error
            }
          }
        };

        let streamFinished = false;
        try {
          while (true) {
            if (signal?.aborted) {
              throw createCodedError(
                Error,
                "ERR_OLLAMA_ABORTED",
                "Ollama model download was cancelled.",
              );
            }
            const { value, done } = await reader.read();
            if (done) {
              streamFinished = true;
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            let nlIdx;
            while ((nlIdx = buffer.indexOf("\n")) >= 0) {
              const line = buffer.slice(0, nlIdx);
              buffer = buffer.slice(nlIdx + 1);
              handlePullLine(line);
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const line of buffer.split(/\r?\n/)) {
              handlePullLine(line);
            }
          }
        } finally {
          if (signal && typeof signal.removeEventListener === "function") {
            signal.removeEventListener("abort", onAbort);
          }
          if (signal?.aborted || !streamFinished) {
            await reader.cancel().catch(() => {});
          }
          try {
            reader.releaseLock?.();
          } catch {
            // Ignore release error
          }
        }

        if (signal?.aborted) {
          throw createCodedError(
            Error,
            "ERR_OLLAMA_ABORTED",
            "Ollama model download was cancelled.",
          );
        }
        return {
          ok: true,
          modelId: spec.id,
          model: spec.ollamaModel,
          endpointUrl: LOCAL_OLLAMA_CHAT_URL,
          status: lastStatus,
          via: "direct",
        };
      } else {
        const data = await res.json();
        if (typeof data?.error === "string" && data.error.trim()) {
          throw createCodedError(
            Error,
            "ERR_OLLAMA_PULL_FAILED",
            `Ollama pull failed for ${spec.ollamaModel}: ${data.error.trim()}`,
          );
        }
        return {
          ok: true,
          modelId: spec.id,
          model: spec.ollamaModel,
          endpointUrl: LOCAL_OLLAMA_CHAT_URL,
          status: typeof data?.status === "string" ? data.status : "success",
          via: "direct",
        };
      }
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError" || err?.code === "ERR_OLLAMA_ABORTED") {
        throw createCodedError(
          Error,
          "ERR_OLLAMA_ABORTED",
          "Ollama model download was cancelled.",
          { cause: err },
        );
      }
      if (err instanceof TypeError || /failed to fetch/i.test(String(err?.message ?? ""))) {
        directFailure = createCodedError(
          Error,
          "ERR_NETWORK_UNREACHABLE",
          `Could not reach ${LOCAL_OLLAMA_BASE_URL} (server offline or blocked by CORS). ` +
            `For Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* and restart Ollama.`,
          { cause: err },
        );
      } else {
        throw err;
      }
    }
  } else {
    directFailure = createCodedError(
      Error,
      "ERR_FETCH_UNAVAILABLE",
      "fetch is unavailable for direct Ollama model pull.",
    );
  }

  if (host?.server && typeof host.server.call === "function") {
    if (signal?.aborted) {
      throw createCodedError(
        Error,
        "ERR_OLLAMA_ABORTED",
        "Ollama model download was cancelled.",
      );
    }
    if (typeof onProgress === "function") {
      try {
        onProgress({
          status: "backend-pulling",
          completed: 0,
          total: spec.sizeBytes,
          percent: null,
        });
      } catch {
        // Ignore UI callback error
      }
    }
    try {
      const res = await raceWithAbort(
        host.server.call("pullOllamaModel", { modelId: spec.id }),
        signal,
      );
      return {
        ...res,
        via: "server",
      };
    } catch (rpcErr) {
      if (signal?.aborted || rpcErr?.name === "AbortError") {
        throw createCodedError(
          Error,
          "ERR_OLLAMA_ABORTED",
          "Ollama model download was cancelled.",
          { cause: rpcErr },
        );
      }
      if (!isServerUnavailableError(rpcErr)) {
        throw rpcErr;
      }
    }
  }

  throw directFailure;
}

async function deleteRecommendedOllamaModel(
  host,
  modelId,
  { fetchImpl = globalThis.fetch } = {},
) {
  const spec = getRecommendedOllamaModel(modelId);
  if (!spec) {
    throw createCodedError(
      RangeError,
      "ERR_OLLAMA_UNSUPPORTED_MODEL",
      "Requested model is not in the recommended Ollama allowlist.",
    );
  }

  if (host?.server && typeof host.server.call === "function") {
    try {
      return await host.server.call("deleteOllamaModel", { modelId: spec.id });
    } catch (rpcErr) {
      if (!isServerUnavailableError(rpcErr)) {
        throw rpcErr;
      }
    }
  }

  if (typeof fetchImpl !== "function") {
    throw createCodedError(
      Error,
      "ERR_FETCH_UNAVAILABLE",
      "fetch is unavailable for direct Ollama model deletion.",
    );
  }

  let res;
  try {
    res = await fetchWithTimeout(
      fetchImpl,
      `${LOCAL_OLLAMA_BASE_URL}/api/delete`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: spec.ollamaModel }),
      },
      15000,
      "Ollama delete request timed out.",
    );
  } catch (err) {
    if (err instanceof TypeError || /failed to fetch/i.test(String(err?.message ?? ""))) {
      throw createCodedError(
        Error,
        "ERR_NETWORK_UNREACHABLE",
        `Could not reach ${LOCAL_OLLAMA_BASE_URL} (server offline or blocked by CORS).`,
        { cause: err },
      );
    }
    throw err;
  }

  if (res.status === 404) {
    return { ok: true, deleted: false, modelId: spec.id, model: spec.ollamaModel };
  }
  if (res.status === 403) {
    throw createCodedError(
      Error,
      "ERR_UPSTREAM_HTTP",
      `Local server ${LOCAL_OLLAMA_BASE_URL} rejected the browser request (HTTP 403).`,
      { status: 403 },
    );
  }
  if (!res.ok) {
    throw createCodedError(
      Error,
      "ERR_UPSTREAM_HTTP",
      `Ollama delete returned HTTP ${res.status} for ${spec.ollamaModel}`,
      { status: res.status },
    );
  }
  return { ok: true, deleted: true, modelId: spec.id, model: spec.ollamaModel };
}

function waitForPollInterval(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(
      createCodedError(
        Error,
        "ERR_LMSTUDIO_ABORTED",
        "LM Studio model download was cancelled.",
      ),
    );
  }
  if (!Number.isFinite(ms) || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        createCodedError(
          Error,
          "ERR_LMSTUDIO_ABORTED",
          "LM Studio model download was cancelled.",
        ),
      );
    };
    const timer = setTimeout(() => {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
      resolve();
    }, ms);
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

const ACTIVE_LMSTUDIO_DOWNLOAD_STATUSES = new Set([
  "downloading",
  "paused",
  "completed",
  "already_downloaded",
  "starting",
  "queued",
]);

// Download an allowlisted lightweight translation model into local LM Studio 0.4+
// (LM Studio 0.4+ 네이티브 REST API를 통한 추천 경량 모델 다운로드 — direct 우선, CORS/네트워크 실패 시 백엔드 RPC 폴백).
async function downloadRecommendedLmStudioModel(
  host,
  modelId,
  {
    fetchImpl = globalThis.fetch,
    onProgress = null,
    signal = null,
    pollIntervalMs = 800,
    maxPollMs = 900_000,
    requestTimeoutMs = 30_000,
  } = {},
) {
  const spec = getRecommendedOllamaModel(modelId);
  if (!spec) {
    throw createCodedError(
      RangeError,
      "ERR_OLLAMA_UNSUPPORTED_MODEL",
      "Requested model is not in the recommended translation allowlist.",
    );
  }
  const checkAborted = () => {
    if (signal?.aborted) {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_ABORTED",
        "LM Studio model download was cancelled.",
      );
    }
  };
  checkAborted();

  let via = "";
  let initial = null;
  let directFailure = null;

  if (typeof fetchImpl === "function") {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models/download`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: spec.lmStudioModel,
            quantization: spec.lmStudioQuantization,
          }),
          ...(signal ? { signal } : {}),
        },
        requestTimeoutMs,
        "LM Studio download start request timed out.",
      );
      checkAborted();
      if (res.status === 404 || res.status === 405) {
        throw createCodedError(
          Error,
          "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED",
          `LM Studio native download API is unavailable on ${LOCAL_LM_STUDIO_BASE_URL} (HTTP ${res.status}).`,
          { status: res.status },
        );
      }
      if (res.status === 403) {
        directFailure = createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `Local server ${LOCAL_LM_STUDIO_BASE_URL} rejected the browser request (HTTP 403).`,
          { status: 403 },
        );
      } else if (!res.ok) {
        throw createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `LM Studio download returned HTTP ${res.status} for ${spec.id}`,
          { status: res.status },
        );
      } else {
        const data = await readJsonWithTimeout(
          res,
          Math.min(requestTimeoutMs, 10_000),
          "LM Studio download response timed out.",
          signal,
        );
        checkAborted();
        const dlStatus =
          typeof data?.status === "string" ? data.status.trim() : "";
        if (
          dlStatus === "failed" ||
          (typeof data?.error === "string" && data.error.trim())
        ) {
          const detail =
            (typeof data?.error === "string" && data.error.trim()) ||
            "download failed";
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_DOWNLOAD_FAILED",
            `LM Studio download failed for ${spec.id}: ${detail}`,
          );
        }
        via = "direct";
        initial = {
          modelId: spec.id,
          jobId: typeof data?.job_id === "string" ? data.job_id : "",
          status: dlStatus || "downloading",
          totalSizeBytes: Number(data?.total_size_bytes) || spec.sizeBytes,
          endpointUrl: LOCAL_LM_STUDIO_CHAT_URL,
        };
      }
    } catch (err) {
      if (
        signal?.aborted ||
        err?.name === "AbortError" ||
        err?.code === "ERR_LMSTUDIO_ABORTED"
      ) {
        throw createCodedError(
          Error,
          "ERR_LMSTUDIO_ABORTED",
          "LM Studio model download was cancelled.",
          { cause: err },
        );
      }
      if (
        err?.code === "ERR_TIMEOUT" ||
        err instanceof TypeError ||
        /failed to fetch/i.test(String(err?.message ?? ""))
      ) {
        directFailure = createCodedError(
          Error,
          err?.code === "ERR_TIMEOUT" ? "ERR_TIMEOUT" : "ERR_NETWORK_UNREACHABLE",
          err?.code === "ERR_TIMEOUT"
            ? String(err?.message || "LM Studio download start request timed out.")
            : `Could not reach ${LOCAL_LM_STUDIO_BASE_URL} (server offline or blocked by CORS).`,
          { cause: err },
        );
      } else {
        throw err;
      }
    }
  } else {
    directFailure = createCodedError(
      Error,
      "ERR_FETCH_UNAVAILABLE",
      "fetch is unavailable for direct LM Studio model download.",
    );
  }

  checkAborted();

  if (!initial) {
    if (host?.server && typeof host.server.call === "function") {
      try {
        initial = await withTimeout(
          raceWithAbort(
            host.server.call("downloadLmStudioModel", {
              modelId: spec.id,
            }),
            signal,
          ),
          35_000,
          "LM Studio download RPC timed out.",
        );
        checkAborted();
        via = "server";
      } catch (rpcErr) {
        if (
          signal?.aborted ||
          rpcErr?.name === "AbortError" ||
          rpcErr?.code === "ERR_LMSTUDIO_ABORTED"
        ) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_ABORTED",
            "LM Studio model download was cancelled.",
            { cause: rpcErr },
          );
        }
        if (!isServerUnavailableError(rpcErr)) {
          throw rpcErr;
        }
      }
    }
    if (!initial) {
      throw directFailure;
    }
  }

  checkAborted();
  const initStatus = String(initial.status || "").trim();
  const emitProgress = (payload) => {
    if (signal?.aborted) return;
    if (typeof onProgress === "function") {
      try {
        onProgress(payload);
      } catch {
        // Ignore UI callback error
      }
    }
  };

  if (initStatus === "already_downloaded" || initStatus === "completed") {
    emitProgress({
      status: initStatus,
      completed: spec.sizeBytes,
      total: spec.sizeBytes,
      percent: 100,
      via,
    });
    checkAborted();
    return {
      ok: true,
      modelId: spec.id,
      status: initStatus,
      endpointUrl: initial.endpointUrl || LOCAL_LM_STUDIO_CHAT_URL,
      jobId: initial.jobId || "",
      via,
    };
  }

  const jobId = String(initial.jobId || "").trim();
  if (
    !jobId ||
    jobId === "." ||
    jobId === ".." ||
    jobId.includes("..") ||
    !/^[a-zA-Z0-9._:-]{1,128}$/.test(jobId)
  ) {
    throw createCodedError(
      Error,
      "ERR_LMSTUDIO_DOWNLOAD_FAILED",
      `LM Studio download returned an invalid jobId for ${spec.id}.`,
    );
  }

  const totalFallback = Number(initial.totalSizeBytes) || spec.sizeBytes;
  emitProgress({
    status: initStatus || "downloading",
    completed: 0,
    total: totalFallback,
    percent: 0,
    via,
  });

  const startMs = Date.now();
  let nextPollMs = pollIntervalMs;
  while (true) {
    checkAborted();
    if (Date.now() - startMs > maxPollMs) {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_FAILED",
        `LM Studio download timed out for ${spec.id}.`,
      );
    }

    await waitForPollInterval(nextPollMs, signal);
    checkAborted();

    let statusData;
    if (via === "direct") {
      try {
        const res = await fetchWithTimeout(
          fetchImpl,
          `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models/download/status/${encodeURIComponent(jobId)}`,
          {
            method: "GET",
            headers: { Accept: "application/json" },
            ...(signal ? { signal } : {}),
          },
          Math.min(requestTimeoutMs, 10_000),
          "LM Studio download status request timed out.",
        );
        checkAborted();
        if (res.status === 404) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_JOB_NOT_FOUND",
            `LM Studio download job not found: ${jobId}.`,
            { status: 404 },
          );
        }
        if (res.status === 405) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED",
            `LM Studio download status API returned HTTP ${res.status} for job ${jobId}.`,
            { status: res.status },
          );
        }
        if (!res.ok) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_STATUS_FAILED",
            `LM Studio download status returned HTTP ${res.status} for job ${jobId}`,
            { status: res.status },
          );
        }
        statusData = await readJsonWithTimeout(
          res,
          Math.min(requestTimeoutMs, 10_000),
          "LM Studio download status JSON timed out.",
          signal,
        );
        checkAborted();
      } catch (err) {
        if (
          signal?.aborted ||
          err?.name === "AbortError" ||
          err?.code === "ERR_LMSTUDIO_ABORTED"
        ) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_ABORTED",
            "LM Studio model download was cancelled.",
            { cause: err },
          );
        }
        if (
          err?.code === "ERR_LMSTUDIO_JOB_NOT_FOUND" ||
          err?.code === "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED" ||
          err?.code === "ERR_LMSTUDIO_STATUS_FAILED"
        ) {
          throw err;
        }
        throw createCodedError(
          Error,
          "ERR_LMSTUDIO_STATUS_FAILED",
          `Failed to check LM Studio download status: ${String(err?.message ?? err)}`,
          { cause: err, ...(err?.status ? { status: err.status } : {}) },
        );
      }
    } else {
      try {
        statusData = await withTimeout(
          raceWithAbort(
            host.server.call("getLmStudioDownloadStatus", { jobId }),
            signal,
          ),
          15_000,
          "LM Studio download status RPC timed out.",
        );
        checkAborted();
      } catch (err) {
        if (
          signal?.aborted ||
          err?.name === "AbortError" ||
          err?.code === "ERR_LMSTUDIO_ABORTED"
        ) {
          throw createCodedError(
            Error,
            "ERR_LMSTUDIO_ABORTED",
            "LM Studio model download was cancelled.",
            { cause: err },
          );
        }
        if (
          err?.code === "ERR_LMSTUDIO_JOB_NOT_FOUND" ||
          err?.code === "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED" ||
          err?.code === "ERR_LMSTUDIO_STATUS_FAILED"
        ) {
          throw err;
        }
        throw createCodedError(
          Error,
          "ERR_LMSTUDIO_STATUS_FAILED",
          `Failed to check LM Studio download status via backend: ${String(err?.message ?? err)}`,
          { cause: err, ...(err?.status ? { status: err.status } : {}) },
        );
      }
    }

    const st = String(statusData?.status || "downloading").trim();
    if (st === "canceled" || st === "cancelled") {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_ABORTED",
        "LM Studio model download was cancelled.",
      );
    }
    if (st === "failed") {
      const detail =
        (typeof statusData?.error === "string" && statusData.error.trim()) ||
        "download failed";
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_FAILED",
        `LM Studio download failed for ${spec.id}: ${detail}`,
      );
    }
    if (!ACTIVE_LMSTUDIO_DOWNLOAD_STATUSES.has(st)) {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_FAILED",
        `LM Studio download returned unexpected status "${st}" for ${spec.id}.`,
      );
    }

    const downloaded =
      Number(statusData?.downloadedBytes ?? statusData?.downloaded_bytes) || 0;
    const total =
      Number(statusData?.totalSizeBytes ?? statusData?.total_size_bytes) ||
      totalFallback ||
      0;
    const bytesPerSecond =
      Number(statusData?.bytesPerSecond ?? statusData?.bytes_per_second) || 0;
    const percent =
      st === "completed" || st === "already_downloaded"
        ? 100
        : total > 0 && downloaded > 0
          ? Math.min(100, Math.round((downloaded / total) * 100))
          : 0;

    emitProgress({
      status: st,
      completed: downloaded,
      total,
      percent,
      bytesPerSecond,
      via,
    });

    if (st === "completed" || st === "already_downloaded") {
      checkAborted();
      return {
        ok: true,
        modelId: spec.id,
        status: st,
        endpointUrl: initial.endpointUrl || LOCAL_LM_STUDIO_CHAT_URL,
        jobId,
        via,
      };
    }

    nextPollMs =
      st === "paused" && pollIntervalMs > 0
        ? Math.min(Math.max(pollIntervalMs * 2, 1000), 5000)
        : pollIntervalMs;
  }
}

function findStreamCommitBoundary(text) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return { committed: "", sep: "", tail: "" };

  // Track fenced code blocks (` ``` ` / `~~~` / extended backticks) so neither open nor closed
  // fences are split across incremental streaming commits (열린·닫힌 코드 펜스 내부 분할 전면 차단).
  const fenceRanges = computeFencedCodeRanges(input);
  const openFence = fenceRanges.find((r) => !r.closed);
  const searchEnd = openFence ? openFence.start : input.length;
  const isInsideFence = (pos) =>
    fenceRanges.some((r) => r.closed && pos > r.start && pos < r.end);

  const searchable = input.slice(0, searchEnd);
  if (!searchable) {
    return { committed: "", sep: "", tail: input };
  }

  let cut = -1;
  let sepLen = 0;

  const paraMatches = [...searchable.matchAll(/(?:\r?\n){2,}/g)];
  for (let i = paraMatches.length - 1; i >= 0; i -= 1) {
    const m = paraMatches[i];
    if (isInsideFence(m.index)) continue;
    if (searchable.slice(0, m.index).trim().length > 0) {
      cut = m.index;
      sepLen = m[0].length;
      break;
    }
  }

  const afterPara = cut >= 0 ? cut + sepLen : 0;
  const remainder = searchable.slice(afterPara);
  const lineMatches = [...remainder.matchAll(/(?:\r?\n)+/g)];
  for (let i = lineMatches.length - 1; i >= 0; i -= 1) {
    const m = lineMatches[i];
    const absPos = afterPara + m.index;
    if (isInsideFence(absPos)) continue;
    const endsClosedFence = fenceRanges.some(
      (r) => r.closed && r.end === absPos,
    );
    if (endsClosedFence || remainder.slice(0, m.index).trim().length >= 16) {
      cut = absPos;
      sepLen = m[0].length;
      break;
    }
  }

  const afterLine = cut >= 0 ? cut + sepLen : 0;
  const lineRem = searchable.slice(afterLine);
  const sentenceMatches = [...lineRem.matchAll(/([.!?。！？])([ \t]+|$)/g)];
  for (let i = sentenceMatches.length - 1; i >= 0; i -= 1) {
    const m = sentenceMatches[i];
    const endPos = m.index + m[1].length;
    const absEnd = afterLine + endPos;
    if (isInsideFence(absEnd)) continue;
    const before = lineRem.slice(0, endPos);
    const minLen = m[2].length > 0 ? 16 : 20;
    if (
      before.trim().length >= minLen &&
      !/\b(?:e\.g|i\.e|vs|etc|Mr|Ms|Dr)\.$/i.test(before)
    ) {
      cut = absEnd;
      sepLen = m[2].length;
      break;
    }
  }

  if (cut < 0) {
    return { committed: "", sep: "", tail: input };
  }

  return {
    committed: input.slice(0, cut),
    sep: input.slice(cut, cut + sepLen),
    tail: input.slice(cut + sepLen),
  };
}

function isIncompleteFlushUnit(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return false;
  const fences = computeFencedCodeRanges(trimmed);
  if (fences.some((r) => !r.closed)) {
    return true;
  }
  if (fences.length > 0 && fences[fences.length - 1].end === trimmed.length) {
    return false;
  }
  const strippedTail = trimmed.replace(/["'”’)\]*_]+$/g, "").trimEnd();
  if (!strippedTail) return false;
  if (/\b(?:e\.g|i\.e|vs|etc|Mr|Ms|Dr)\.$/i.test(strippedTail)) {
    return true;
  }
  return !/[.!?。！？]$/.test(strippedTail);
}

function splitFlushIncompleteBoundary(delta) {
  const input = typeof delta === "string" ? delta : String(delta ?? "");
  if (!input.trim()) return null;
  const wsMatch = input.match(/(\s+)$/);
  const trailingWs = wsMatch ? wsMatch[1] : "";
  const trimmedEnd = trailingWs
    ? input.slice(0, input.length - trailingWs.length)
    : input;

  const boundary = findStreamCommitBoundary(trimmedEnd);
  if (boundary.committed.trim() && boundary.tail.trim()) {
    if (isIncompleteFlushUnit(boundary.tail)) {
      return {
        committed: boundary.committed,
        sep: boundary.sep,
        tail: boundary.tail + trailingWs,
      };
    }
    return null;
  }

  // Fallback when a closed code fence precedes an incomplete fragment without a normal
  // commit boundary (e.g. very short prefix before the fence or trailing newline):
  // keep everything up to the last closed fence locked and isolate only the trailing prose.
  if (isIncompleteFlushUnit(trimmedEnd)) {
    const fences = computeFencedCodeRanges(trimmedEnd).filter((r) => r.closed);
    if (fences.length > 0) {
      const lastFenceEnd = fences[fences.length - 1].end;
      const afterFence = trimmedEnd.slice(lastFenceEnd);
      const sepMatch = afterFence.match(/^(\s+)/);
      if (sepMatch && afterFence.slice(sepMatch[1].length).trim()) {
        const sep = sepMatch[1];
        const tail = afterFence.slice(sep.length) + trailingWs;
        if (isIncompleteFlushUnit(tail)) {
          return {
            committed: trimmedEnd.slice(0, lastFenceEnd),
            sep,
            tail,
          };
        }
      }
    }
  }
  return null;
}

// Extract one or more completed commit units for serial or parallel streaming dispatch
// (단일/병렬 스트리밍 디스패치를 위한 완결 커밋 단위 추출).
function extractStreamCommitUnits(
  delta,
  {
    flush = false,
    maxUnits = 1,
    maxChunkChars = 380,
    minChunkChars = 60,
  } = {},
) {
  const input = typeof delta === "string" ? delta : String(delta ?? "");
  if (!input) return { units: [], tail: "" };

  const split = flush
    ? { committed: input, sep: "", tail: "" }
    : findStreamCommitBoundary(input);

  if (!split.committed && !split.sep) {
    return { units: [], tail: split.tail };
  }

  if (maxUnits <= 1 || !split.committed.trim()) {
    return {
      units: [{ raw: split.committed, sep: split.sep }],
      tail: split.tail,
    };
  }

  let workingCommitted = split.committed;
  let workingSep = split.sep;
  let trailingFlushUnit = null;

  if (flush && input.trim()) {
    const flushSplit = splitFlushIncompleteBoundary(input);
    if (flushSplit) {
      workingCommitted = flushSplit.committed;
      workingSep = flushSplit.sep;
      trailingFlushUnit = { raw: flushSplit.tail, sep: "" };
    } else if (isIncompleteFlushUnit(input)) {
      return {
        units: [{ raw: input, sep: "" }],
        tail: "",
      };
    }
  }

  const cap = Math.max(clampLocalLlmConcurrency(maxUnits, 1) * 2, 4);
  const segs = splitParallelLocalSegments(workingCommitted, {
    maxSegments: cap,
    targetChunkChars: maxChunkChars,
    minChunkChars,
  });
  if (segs.length === 0) {
    const units = [{ raw: workingCommitted, sep: workingSep }];
    if (trailingFlushUnit) units.push(trailingFlushUnit);
    return {
      units,
      tail: split.tail,
    };
  }

  const units = segs.map((s, idx) => ({
    raw: s.chunk,
    sep: idx === segs.length - 1 ? s.sepAfter + workingSep : s.sepAfter,
  }));
  if (trailingFlushUnit) {
    units.push(trailingFlushUnit);
  }
  return { units, tail: split.tail };
}

// Commit only complete sentences/paragraphs and lock translated prefixes so streaming updates
// never re-translate already finalized text (완결된 문장·문단 단위 점진 커밋으로 중복 번역 방지).
function createStreamSession(translationClient) {
  let lockedPrefix = "";
  let chunks = [];
  let settingsSig = "";
  let lastUsedEngine = "";
  let lastUsedFallback = false;
  let activeConcurrency = 1;
  let activeSettings = null;
  let activeBypassCache = false;
  let activeOnPartial = null;
  let activeFlush = false;
  let pendingTail = "";
  let sessionGen = 0;
  let activeWorkers = 0;
  let runningPromise = null;
  let fatalError = null;
  const waiters = [];

  function notifyWaiters() {
    const copy = waiters.splice(0, waiters.length);
    for (const fn of copy) fn();
  }

  function makeSig(settings) {
    const s = normalizeSettings(settings);
    return `${s.engine}|${s.fallbackEngine}|${s.targetLang}|${s.endpointUrl}|${s.model}`;
  }

  function reset() {
    sessionGen += 1;
    lockedPrefix = "";
    chunks = [];
    lastUsedEngine = "";
    lastUsedFallback = false;
    activeConcurrency = 1;
    activeSettings = null;
    activeBypassCache = false;
    activeOnPartial = null;
    activeFlush = false;
    pendingTail = "";
    activeWorkers = 0;
    runningPromise = null;
    fatalError = null;
    notifyWaiters();
  }

  function findNonEmptyPrevChunk(beforeIndex) {
    for (let i = beforeIndex - 1; i >= 0; i -= 1) {
      if (chunks[i].raw.trim()) return chunks[i];
    }
    return null;
  }

  function hasPendingIncompleteFlush() {
    return chunks.some((c) => c.flushedIncomplete && c.status !== "done");
  }

  function rollbackIncompleteFlushIfNeeded(input) {
    if (input.length <= lockedPrefix.length) return false;
    if (hasPendingIncompleteFlush()) return false;
    let lastNonEmptyIdx = -1;
    for (let i = chunks.length - 1; i >= 0; i -= 1) {
      if (chunks[i].raw.trim()) {
        lastNonEmptyIdx = i;
        break;
      }
    }
    if (
      lastNonEmptyIdx >= 0 &&
      chunks[lastNonEmptyIdx].status === "done" &&
      chunks[lastNonEmptyIdx].flushedIncomplete
    ) {
      chunks.length = lastNonEmptyIdx;
      lockedPrefix = chunks.map((c) => c.raw + c.sep).join("");
      return true;
    }
    return false;
  }

  function enqueueUnits(units, tail, { flush = false } = {}) {
    let lastNonEmptyIdx = -1;
    for (let i = units.length - 1; i >= 0; i -= 1) {
      if (units[i].raw.trim()) {
        lastNonEmptyIdx = i;
        break;
      }
    }
    for (let i = 0; i < units.length; i += 1) {
      const unit = units[i];
      const isLastNonEmptyUnit = i === lastNonEmptyIdx;
      if (unit.raw.trim()) {
        const leadingMatch = unit.raw.match(/^(\s*)/);
        const leadingSep = leadingMatch ? leadingMatch[1] : "";
        const trailingMatch = unit.raw.match(/(\s*)$/);
        const trailingSep = trailingMatch ? trailingMatch[1] : "";
        const coreText = unit.raw.trim();
        const idx = chunks.length;
        const prev = idx > 0 ? chunks[idx - 1] : null;
        const hasNonEmptyPrev = Boolean(findNonEmptyPrevChunk(idx));
        const needsBridgeSpace =
          hasNonEmptyPrev &&
          !leadingSep &&
          prev &&
          !/\s$/.test(prev.raw + prev.sep);
        const joinPrefix = needsBridgeSpace ? " " : leadingSep;
        chunks.push({
          raw: unit.raw,
          sep: unit.sep,
          joinPrefix,
          trailingSep,
          coreText,
          status: "queued",
          translated: "",
          partial: "",
          usedEngine: "",
          flushedIncomplete: Boolean(
            flush && isLastNonEmptyUnit && isIncompleteFlushUnit(unit.raw),
          ),
        });
      } else if (unit.raw || unit.sep) {
        chunks.push({
          raw: unit.raw,
          sep: unit.sep,
          joinPrefix: "",
          trailingSep: "",
          coreText: "",
          status: "done",
          translated: unit.raw,
          partial: "",
          usedEngine: lastUsedEngine || "none",
          flushedIncomplete: false,
        });
      }
      lockedPrefix += unit.raw + unit.sep;
    }
    pendingTail = tail;
  }

  function composeState() {
    let committedText = "";
    let committedSource = "";
    let partialText = "";
    let allDone = true;
    const hasCommitted = chunks.some((c) => c.raw.trim().length > 0);

    for (let i = 0; i < chunks.length; i += 1) {
      const c = chunks[i];
      if (c.status === "done") {
        committedText += c.translated + c.sep;
        committedSource += c.raw + c.sep;
      } else {
        allDone = false;
        if (!partialText && c.status === "running" && c.partial) {
          partialText = committedText + c.joinPrefix + c.partial;
        }
        break;
      }
    }

    return {
      translatedText: partialText || committedText,
      committedText,
      committedSource,
      pendingTail,
      hasCommitted,
      allDone,
    };
  }

  function launchAvailableWorkers(gen) {
    if (gen !== sessionGen || fatalError) return;
    while (activeWorkers < activeConcurrency) {
      const nextChunk = chunks.find((c) => c.status === "queued");
      if (!nextChunk) break;
      nextChunk.status = "running";
      activeWorkers += 1;
      const settingsSnapshot = activeSettings;
      const bypass = activeBypassCache;

      Promise.resolve()
        .then(() =>
          translationClient.translate(nextChunk.coreText, settingsSnapshot, {
            bypassCache: bypass,
            bypassSegmentSplit: true,
            onProgress: (partialChunk) => {
              if (gen !== sessionGen || fatalError) return;
              nextChunk.partial = partialChunk;
              if (typeof activeOnPartial === "function") {
                const composed = composeState();
                activeOnPartial({
                  translatedText: composed.translatedText,
                  pendingTail: composed.pendingTail,
                  committedText: composed.committedText,
                  committedSource: composed.committedSource,
                  usedEngine: lastUsedEngine || settingsSnapshot.engine,
                  usedFallback: lastUsedFallback,
                });
              }
            },
          }),
        )
        .then((res) => {
          if (gen !== sessionGen || fatalError) return;
          nextChunk.status = "done";
          nextChunk.partial = "";
          nextChunk.translated =
            nextChunk.joinPrefix + res.translatedText + nextChunk.trailingSep;
          nextChunk.usedEngine = res.usedEngine;
          if (res.usedEngine && res.usedEngine !== "none") {
            lastUsedEngine = res.usedEngine;
            lastUsedFallback = Boolean(res.usedFallback);
          }
          if (typeof activeOnPartial === "function") {
            const composed = composeState();
            if (composed.translatedText) {
              activeOnPartial({
                translatedText: composed.translatedText,
                pendingTail: composed.pendingTail,
                committedText: composed.committedText,
                committedSource: composed.committedSource,
                usedEngine: lastUsedEngine || settingsSnapshot.engine,
                usedFallback: lastUsedFallback,
              });
            }
          }
        })
        .catch((err) => {
          if (gen !== sessionGen) return;
          if (!fatalError) fatalError = err;
        })
        .finally(() => {
          if (gen === sessionGen) {
            activeWorkers = Math.max(0, activeWorkers - 1);
            if (!fatalError) {
              launchAvailableWorkers(gen);
            }
          }
          notifyWaiters();
        });
    }
  }

  function canAcceptParallel(rawSettings) {
    if (
      !runningPromise ||
      fatalError ||
      activeFlush ||
      activeConcurrency <= 1 ||
      hasPendingIncompleteFlush()
    ) {
      return false;
    }
    const settings = normalizeSettings(rawSettings);
    if (settings.engine !== "openai-compatible") return false;
    const conc = translationClient.getCachedLocalConcurrency?.(settings);
    return (conc?.effectiveSlots || 1) > 1;
  }

  function pushInput(
    fullText,
    rawSettings,
    { flush = false, onPartial = null } = {},
  ) {
    if (
      !runningPromise ||
      fatalError ||
      activeFlush ||
      activeConcurrency <= 1 ||
      hasPendingIncompleteFlush()
    ) {
      return false;
    }
    const input =
      typeof fullText === "string" ? fullText : String(fullText ?? "");
    const settings = normalizeSettings(rawSettings);
    if (makeSig(settings) !== settingsSig) return false;
    if (lockedPrefix && !input.startsWith(lockedPrefix)) return false;

    rollbackIncompleteFlushIfNeeded(input);
    const delta = input.slice(lockedPrefix.length);
    if (!delta) return false;

    const { units, tail } = extractStreamCommitUnits(delta, {
      flush,
      maxUnits: activeConcurrency,
    });
    if (units.length === 0) {
      pendingTail = tail;
      return false;
    }

    if (typeof onPartial === "function") {
      activeOnPartial = onPartial;
    }
    enqueueUnits(units, tail, { flush });
    launchAvailableWorkers(sessionGen);
    return true;
  }

  async function step(
    fullText,
    rawSettings,
    { flush = false, bypassCache = false, onPartial = null, concurrency = null } = {},
  ) {
    const input =
      typeof fullText === "string" ? fullText : String(fullText ?? "");
    const settings = normalizeSettings(rawSettings);
    const sig = makeSig(settings);

    let effectiveConcurrency = 1;
    if (typeof concurrency === "number" && Number.isFinite(concurrency)) {
      effectiveConcurrency = clampLocalLlmConcurrency(concurrency, 1);
    } else if (settings.engine === "openai-compatible") {
      const conc = await translationClient.resolveLocalConcurrency?.(settings);
      effectiveConcurrency = clampLocalLlmConcurrency(
        conc?.effectiveSlots,
        1,
      );
    }

    while (runningPromise) {
      await runningPromise.catch(() => {});
    }

    if (sig !== settingsSig) {
      settingsSig = sig;
      reset();
    }

    if (lockedPrefix && !input.startsWith(lockedPrefix)) {
      reset();
    }

    // Roll back a prematurely flushed incomplete fragment (including trailing whitespace-only
    // suffix chunks) when the stream resumes and appends more text.
    rollbackIncompleteFlushIfNeeded(input);

    // Preserve exact serial path when concurrency is 1, while locking the session
    // and checking sessionGen so reset() discards stale in-flight chunks cleanly.
    if (effectiveConcurrency <= 1) {
      const gen = sessionGen;
      const delta = input.slice(lockedPrefix.length);
      const serialUnits = [];
      let tail = "";

      if (flush) {
        const flushSplit = splitFlushIncompleteBoundary(delta);
        if (flushSplit) {
          serialUnits.push({
            raw: flushSplit.committed,
            sep: flushSplit.sep,
            pendingTailAfter: flushSplit.tail,
            flushedIncomplete: false,
          });
          serialUnits.push({
            raw: flushSplit.tail,
            sep: "",
            pendingTailAfter: "",
            flushedIncomplete: true,
          });
        } else if (delta) {
          serialUnits.push({
            raw: delta,
            sep: "",
            pendingTailAfter: "",
            flushedIncomplete: isIncompleteFlushUnit(delta),
          });
        }
        tail = "";
      } else {
        const split = findStreamCommitBoundary(delta);
        if (split.committed || split.sep) {
          serialUnits.push({
            raw: split.committed,
            sep: split.sep,
            pendingTailAfter: split.tail,
            flushedIncomplete: false,
          });
        }
        tail = split.tail;
      }

      if (serialUnits.length > 0) {
        let runSettled = false;
        let runPromise = null;
        activeConcurrency = 1;
        activeFlush = Boolean(flush);
        runPromise = (async () => {
          try {
            for (const unit of serialUnits) {
              if (gen !== sessionGen) return;
              const newChunkRaw = unit.raw;
              const newChunkSep = unit.sep;
              if (newChunkRaw.trim()) {
                const leadingMatch = newChunkRaw.match(/^(\s*)/);
                const leadingSep = leadingMatch ? leadingMatch[1] : "";
                const trailingMatch = newChunkRaw.match(/(\s*)$/);
                const trailingSep = trailingMatch ? trailingMatch[1] : "";
                const coreText = newChunkRaw.trim();
                const baseTranslated = chunks.map((c) => c.translated + c.sep).join("");
                const needsBridgeSpace =
                  Boolean(baseTranslated) &&
                  !leadingSep &&
                  !/\s$/.test(baseTranslated);
                const joinPrefix = needsBridgeSpace ? " " : leadingSep;
                const res = await translationClient.translate(coreText, settings, {
                  bypassCache,
                  bypassSegmentSplit: true,
                  onProgress:
                    typeof onPartial === "function"
                      ? (partialChunk) => {
                          if (gen !== sessionGen) return;
                          onPartial({
                            translatedText: baseTranslated + joinPrefix + partialChunk,
                            pendingTail: unit.pendingTailAfter,
                            committedText: baseTranslated,
                            committedSource: lockedPrefix,
                            usedEngine: lastUsedEngine || settings.engine,
                            usedFallback: lastUsedFallback,
                          });
                        }
                      : null,
                });
                if (gen !== sessionGen) return;
                chunks.push({
                  raw: newChunkRaw,
                  sep: newChunkSep,
                  joinPrefix,
                  trailingSep,
                  coreText,
                  status: "done",
                  translated: joinPrefix + res.translatedText + trailingSep,
                  partial: "",
                  usedEngine: res.usedEngine,
                  flushedIncomplete: Boolean(unit.flushedIncomplete),
                });
                lockedPrefix += newChunkRaw + newChunkSep;
                if (res.usedEngine && res.usedEngine !== "none") {
                  lastUsedEngine = res.usedEngine;
                  lastUsedFallback = Boolean(res.usedFallback);
                }
              } else if (newChunkRaw || newChunkSep) {
                chunks.push({
                  raw: newChunkRaw,
                  sep: newChunkSep,
                  joinPrefix: "",
                  trailingSep: "",
                  coreText: "",
                  status: "done",
                  translated: newChunkRaw,
                  partial: "",
                  usedEngine: lastUsedEngine || "none",
                  flushedIncomplete: false,
                });
                lockedPrefix += newChunkRaw + newChunkSep;
              }
            }
          } finally {
            runSettled = true;
            if (runningPromise === runPromise) {
              runningPromise = null;
              activeFlush = false;
            }
          }
        })();

        if (!runSettled) {
          runningPromise = runPromise;
        } else {
          activeFlush = false;
        }
        await runPromise;
      }

      if (gen !== sessionGen) {
        return {
          translatedText: "",
          pendingTail: "",
          committedSource: "",
          sourceText: "",
          hasCommitted: false,
          completed: false,
          usedEngine: settings.engine,
          usedFallback: false,
          committedLength: 0,
        };
      }

      pendingTail = tail;
      const fullTranslated = chunks.map((c) => c.translated + c.sep).join("");
      if (fullTranslated.trim() && (flush || !tail.trim())) {
        translationClient.primeCache?.(input, settings, {
          translatedText: fullTranslated,
          usedEngine: lastUsedEngine || settings.engine,
          usedFallback: lastUsedFallback,
        });
      }

      return {
        translatedText: fullTranslated,
        pendingTail: tail,
        committedSource: lockedPrefix,
        sourceText: lockedPrefix + tail,
        hasCommitted: chunks.some((c) => c.raw.trim().length > 0),
        completed: Boolean(flush),
        usedEngine: lastUsedEngine || settings.engine,
        usedFallback: lastUsedFallback,
        committedLength: lockedPrefix.length,
      };
    }

    const delta = input.slice(lockedPrefix.length);
    const { units, tail } = extractStreamCommitUnits(delta, {
      flush,
      maxUnits: effectiveConcurrency,
    });
    enqueueUnits(units, tail, { flush });

    if (!chunks.some((c) => c.status !== "done")) {
      const fullTranslated = chunks.map((c) => c.translated + c.sep).join("");
      if (fullTranslated.trim() && (flush || !pendingTail.trim())) {
        translationClient.primeCache?.(lockedPrefix + pendingTail, settings, {
          translatedText: fullTranslated,
          usedEngine: lastUsedEngine || settings.engine,
          usedFallback: lastUsedFallback,
        });
      }
      return {
        translatedText: fullTranslated,
        pendingTail,
        committedSource: lockedPrefix,
        sourceText: lockedPrefix + pendingTail,
        hasCommitted: chunks.some((c) => c.raw.trim().length > 0),
        completed: Boolean(flush),
        usedEngine: lastUsedEngine || settings.engine,
        usedFallback: lastUsedFallback,
        committedLength: lockedPrefix.length,
      };
    }

    const gen = sessionGen;
    activeConcurrency = effectiveConcurrency;
    activeSettings = settings;
    activeBypassCache = bypassCache;
    activeOnPartial = onPartial;
    activeFlush = Boolean(flush);
    fatalError = null;

    const runPromise = (async () => {
      try {
        launchAvailableWorkers(gen);
        while (
          gen === sessionGen &&
          !fatalError &&
          (activeWorkers > 0 || chunks.some((c) => c.status === "queued"))
        ) {
          await new Promise((resolve) => waiters.push(resolve));
        }
        if (gen === sessionGen && fatalError) {
          const err = fatalError;
          sessionGen += 1;
          activeWorkers = 0;
          fatalError = null;
          // Trim any non-contiguous tail so lockedPrefix matches committed done prefix cleanly.
          const contiguousDone = [];
          for (const c of chunks) {
            if (c.status === "done") {
              contiguousDone.push(c);
            } else {
              break;
            }
          }
          chunks = contiguousDone;
          lockedPrefix = chunks.map((c) => c.raw + c.sep).join("");
          pendingTail = input.slice(lockedPrefix.length);
          throw err;
        }
      } finally {
        if (runningPromise === runPromise) {
          runningPromise = null;
          activeOnPartial = null;
          activeFlush = false;
        }
      }
    })();

    runningPromise = runPromise;
    await runPromise;

    if (gen !== sessionGen) {
      return {
        translatedText: "",
        pendingTail: "",
        committedSource: "",
        sourceText: "",
        hasCommitted: false,
        completed: false,
        usedEngine: settings.engine,
        usedFallback: false,
        committedLength: 0,
      };
    }

    const fullTranslated = chunks.map((c) => c.translated + c.sep).join("");
    if (fullTranslated.trim() && (flush || !pendingTail.trim())) {
      translationClient.primeCache?.(lockedPrefix + pendingTail, settings, {
        translatedText: fullTranslated,
        usedEngine: lastUsedEngine || settings.engine,
        usedFallback: lastUsedFallback,
      });
    }

    return {
      translatedText: fullTranslated,
      pendingTail,
      committedSource: lockedPrefix,
      sourceText: lockedPrefix + pendingTail,
      hasCommitted: chunks.some((c) => c.raw.trim().length > 0),
      completed: Boolean(flush),
      usedEngine: lastUsedEngine || settings.engine,
      usedFallback: lastUsedFallback,
      committedLength: lockedPrefix.length,
    };
  }

  return {
    step,
    pushInput,
    canAcceptParallel,
    reset,
    getCommittedLength: () => lockedPrefix.length,
  };
}

async function readCustomGlossaryFileClient(
  host,
  { targetLang = "", ensureFile = false, initialText = "" } = {},
) {
  if (!host?.server || typeof host.server.call !== "function") {
    return { ok: false, available: false, reason: "server-unavailable", filePath: "", text: "", targetLang };
  }
  try {
    return await withTimeout(
      host.server.call("readCustomGlossaryFile", { targetLang, ensureFile, initialText }),
      5000,
      "Reading custom glossary file timed out.",
    );
  } catch (error) {
    if (isServerUnavailableError(error)) {
      return { ok: false, available: false, reason: "server-unavailable", filePath: "", text: "", targetLang };
    }
    throw error;
  }
}

async function writeCustomGlossaryFileClient(host, text, { targetLang = "" } = {}) {
  if (!host?.server || typeof host.server.call !== "function") {
    return { ok: false, available: false, reason: "server-unavailable", filePath: "", targetLang };
  }
  try {
    return await withTimeout(
      host.server.call("writeCustomGlossaryFile", { targetLang, text: String(text ?? "") }),
      5000,
      "Writing custom glossary file timed out.",
    );
  } catch (error) {
    if (isServerUnavailableError(error)) {
      return { ok: false, available: false, reason: "server-unavailable", filePath: "", targetLang };
    }
    throw error;
  }
}

async function openCustomGlossaryFileClient(
  host,
  { targetLang = "", reveal = false, initialText = "" } = {},
) {
  if (!host?.server || typeof host.server.call !== "function") {
    return { ok: false, available: false, reason: "server-unavailable", filePath: "", targetLang };
  }
  try {
    return await withTimeout(
      host.server.call("openCustomGlossaryFile", { targetLang, reveal, initialText }),
      5000,
      "Opening custom glossary file timed out.",
    );
  } catch (error) {
    if (isServerUnavailableError(error)) {
      return { ok: false, available: false, reason: "server-unavailable", filePath: "", targetLang };
    }
    throw error;
  }
}
