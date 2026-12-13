// Client-side translation layer for t3x-thought-translate.
// Executed inside `new Function("host", code)` together with web.js — do NOT use import/export.

const DEFAULT_SETTINGS = Object.freeze({
  uiLang: "auto", // "auto" | "ko" | "en"
  engine: "mymemory", // "mymemory" | "bergamot" | "wllama" | "openai-compatible"
  fallbackEngine: "none", // "none" | "mymemory" | "bergamot" | "wllama" | "openai-compatible"
  targetLang: "ko", // "ko" | "en" | "ja" | "zh-CN"
  autoTranslate: false, // Manual button click by default
  streamTranslate: false, // Experimental: incremental translation while Thinking
  translateCollapsedSummary: false, // Translate 1-line preview on collapsed Thought headers
  autoExpandReasoning: false, // Auto-expand newly created Thinking / Thought bubbles
  displayMode: "replace", // "replace" | "below"
  skipAlreadyTarget: true,
  endpointUrl: "",
  model: "",
  wllamaModel: "plamo-3-translate-0.8b-q3",
});

const VALID_UI_LANGS = new Set(["auto", "ko", "en"]);
const VALID_ENGINES = new Set(["mymemory", "bergamot", "wllama", "openai-compatible"]);
const VALID_FALLBACK_ENGINES = new Set([
  "none",
  "mymemory",
  "bergamot",
  "wllama",
  "openai-compatible",
]);
const VALID_DISPLAY_MODES = new Set(["replace", "below"]);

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

async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = 15000, message = "Request timed out.") {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const reqInit = controller ? { ...init, signal: controller.signal } : init;
  return withTimeout(fetchImpl(url, reqInit), timeoutMs, message, controller);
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
  return {
    uiLang: VALID_UI_LANGS.has(src.uiLang) ? src.uiLang : DEFAULT_SETTINGS.uiLang,
    engine,
    fallbackEngine,
    targetLang:
      typeof src.targetLang === "string" &&
      VALID_TARGET_LANGS.has(src.targetLang.trim())
        ? src.targetLang.trim()
        : DEFAULT_SETTINGS.targetLang,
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
    wllamaModel:
      typeof resolveWllamaModelId === "function"
        ? resolveWllamaModelId(src.wllamaModel)
        : typeof src.wllamaModel === "string" && src.wllamaModel.trim()
          ? src.wllamaModel.trim()
          : DEFAULT_SETTINGS.wllamaModel,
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
async function readOpenAiSseStream(res, onDelta, { signal = null } = {}) {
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
    const clean = stripThinkPrefix(rawAccum);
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

  return stripThinkPrefix(rawAccum).trim();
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
  const parsedUrl = new URL(resolveOpenAiChatUrl(settings.endpointUrl, "endpointUrl"));
  const model = typeof settings.model === "string" ? settings.model.trim() : "";
  if (!model) {
    throw createCodedError(
      TypeError,
      "ERR_MISSING_MODEL",
      "model is required for openai-compatible engine.",
    );
  }

  const wantStream = typeof onDelta === "function";
  const headers = { "Content-Type": "application/json" };
  if (wantStream) {
    headers.Accept = "text/event-stream, application/json";
  }
  const baseBody = {
    model,
    temperature: 0.1,
    ...(wantStream ? { stream: true } : {}),
    messages: [
      {
        role: "system",
        content:
          `Translate the following reasoning/thought text into ${settings.targetLang}. ` +
          `Preserve file paths, CLI commands, code identifiers, error messages, and Markdown formatting verbatim. ` +
          `Output only the translated text with no extra commentary.`,
      },
      {
        role: "user",
        content: text,
      },
    ],
  };

  const sendPost = async (bodyObj) => {
    try {
      return await fetchWithTimeout(
        fetchImpl,
        parsedUrl.toString(),
        {
          method: "POST",
          headers,
          body: JSON.stringify(bodyObj),
        },
        timeoutMs,
        "Local/private LLM endpoint timed out.",
      );
    } catch (error) {
      if (error instanceof TypeError || /failed to fetch/i.test(String(error?.message ?? ""))) {
        if (isMixedContentUrl(parsedUrl.toString())) {
          throw createCodedError(
            Error,
            "ERR_MIXED_CONTENT",
            `Blocked by browser Mixed Content policy for plain HTTP (${parsedUrl.origin}). ` +
              `Use an HTTPS URL (e.g. via tailscale serve) or ensure the t3x-server backend is active.`,
            { cause: error },
          );
        }
        if (isLocalHostname(parsedUrl.hostname)) {
          throw createCodedError(
            Error,
            "ERR_NETWORK_UNREACHABLE",
            `Could not reach ${parsedUrl.origin} (server offline or blocked by CORS). ` +
              `Make sure the local server is running and allows CORS (for Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:*).`,
            { cause: error },
          );
        }
        throw createCodedError(
          Error,
          "ERR_NETWORK_UNREACHABLE",
          `Could not reach ${parsedUrl.origin} (network error or blocked by browser CORS).`,
          { cause: error },
        );
      }
      throw error;
    }
  };

  // Disable thinking/CoT tokens on reasoning-capable local models (llama.cpp/vLLM + LM Studio/Ollama) for fast translation.
  let res = await sendPost({
    ...baseBody,
    chat_template_kwargs: { enable_thinking: false },
    reasoning_effort: "none",
  });
  if (res.status === 400 || res.status === 422) {
    res = await sendPost(baseBody);
  }

  if (res.status === 403 && isLocalHostname(parsedUrl.hostname)) {
    throw createCodedError(
      Error,
      "ERR_UPSTREAM_HTTP",
      `Local server ${parsedUrl.origin} rejected the browser request (HTTP 403). ` +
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
      readOpenAiSseStream(res, onDelta, { signal: streamController?.signal }),
      timeoutMs,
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

  const data = await res.json();
  const translated = extractOpenAiContent(data);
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
  wllama: Object.freeze({
    id: "wllama",
    clientOnly: true,
  }),
  "openai-compatible": Object.freeze({
    id: "openai-compatible",
    directTranslate: translateWithOpenAiDirect,
  }),
});

function createTranslationClient(
  host,
  { maxEntries = 300, bergamotManager = null, wllamaManager = null } = {},
) {
  const memoryCache = new Map();
  const inflight = new Map();
  let cacheGeneration = 0;
  const bergamot =
    bergamotManager ||
    (typeof createBergamotManager === "function" ? createBergamotManager() : null);
  const wllama =
    wllamaManager ||
    (typeof createWllamaManager === "function"
      ? createWllamaManager({
          resolveDownloadUrlImpl:
            host?.server && typeof host.server.call === "function"
              ? (modelId) =>
                  withTimeout(
                    host.server.call("resolveWllamaDownloadUrl", { modelId }),
                    15000,
                    "Resolving offline model download URL timed out.",
                  )
              : null,
        })
      : null);

  function makeCacheKey(text, settings) {
    const usesEndpoint =
      settings.engine === "openai-compatible" ||
      settings.fallbackEngine === "openai-compatible";
    const usesWllama =
      settings.engine === "wllama" || settings.fallbackEngine === "wllama";
    const endpointKey = usesEndpoint ? settings.endpointUrl : "";
    const modelKey = usesEndpoint
      ? settings.model
      : usesWllama
        ? settings.wllamaModel
        : "";
    const extraWllamaKey = usesEndpoint && usesWllama ? settings.wllamaModel : "";
    return [
      settings.engine,
      settings.fallbackEngine,
      settings.targetLang,
      endpointKey,
      modelKey,
      extraWllamaKey,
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

    if (adapter.id === "wllama") {
      if (!wllama || typeof wllama.translate !== "function") {
        throw createCodedError(
          Error,
          "ERR_ENGINE_UNAVAILABLE",
          "Offline GGUF LLM (wllama) engine is unavailable in this runtime.",
        );
      }
      const translatedText = await wllama.translate(text, settings, {
        onProgress,
        onStatus,
      });
      return {
        translatedText,
        usedEngine: adapter.id,
        cached: false,
      };
    }

    const preferDirectStream =
      typeof onProgress === "function" &&
      adapter.id === "openai-compatible" &&
      typeof adapter.directTranslate === "function";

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
        if (!(host?.server && typeof host.server.call === "function")) {
          throw directError;
        }
        try {
          const res = await withTimeout(
            host.server.call("translate", {
              text,
              engine: adapter.id,
              targetLang: settings.targetLang,
              endpointUrl: settings.endpointUrl,
              model: settings.model,
            }),
            25000,
            "Background translation server timed out after 25s.",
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
        } catch (rpcError) {
          throw isServerUnavailableError(rpcError) ? directError : rpcError;
        }
      }
    }

    // 1. Prefer backend server.mjs when available (provides disk LRU cache and no browser CORS limits).
    if (host?.server && typeof host.server.call === "function") {
      try {
        const res = await withTimeout(
          host.server.call("translate", {
            text,
            engine: adapter.id,
            targetLang: settings.targetLang,
            endpointUrl: settings.endpointUrl,
            model: settings.model,
          }),
          25000,
          "Background translation server timed out after 25s.",
        );
        if (!res || typeof res.translatedText !== "string") {
          throw new Error("Translation server returned an invalid response.");
        }
        return {
          translatedText: res.translatedText,
          usedEngine: res.usedEngine || adapter.id,
          cached: Boolean(res.cached),
        };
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
  }

  // Fallback runs only when fallbackEngine is explicitly configured by the user (사용자 명시 설정 시에만 폴백 엔진 실행).
  async function executeTranslate(
    text,
    settings,
    { onProgress = null, onStatus = null } = {},
  ) {
    try {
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
    { bypassCache = false, onProgress = null, onStatus = null } = {},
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
  }

  return {
    translate,
    peekCache,
    primeCache,
    clearMemoryCache,
    getMemoryCacheSize: () => memoryCache.size,
    getBergamotManager: () => bergamot,
    getWllamaManager: () => wllama,
    dispose: () => {
      if (bergamot && typeof bergamot.dispose === "function") {
        bergamot.dispose();
      }
      if (wllama && typeof wllama.dispose === "function") {
        wllama.dispose();
      }
    },
  };
}

const LOCAL_MODEL_PROBES = Object.freeze([
  Object.freeze({
    engine: "Ollama",
    probeUrl: "http://127.0.0.1:11434/api/tags",
    endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
    kind: "ollama",
  }),
  Object.freeze({
    engine: "LM Studio",
    probeUrl: "http://127.0.0.1:1234/v1/models",
    endpointUrl: "http://127.0.0.1:1234/v1/chat/completions",
    kind: "openai",
  }),
]);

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

  const results = await Promise.all(
    probes.map(async (probe) => {
      try {
        const res = await fetchWithTimeout(
          fetchImpl,
          probe.probeUrl,
          {
            method: "GET",
            headers: { Accept: "application/json" },
          },
          timeoutMs,
          `${probe.engine} probe timed out`,
        );
        if (!res.ok) {
          diagnostics.push({
            engine: probe.engine,
            probeUrl: probe.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: res.status === 403 ? "http-403" : "http-error",
            status: res.status,
          });
          return null;
        }
        let data;
        try {
          data = await res.json();
        } catch {
          diagnostics.push({
            engine: probe.engine,
            probeUrl: probe.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: "non-json",
          });
          return null;
        }
        return {
          engine: probe.engine,
          endpointUrl: probe.endpointUrl,
          models: parseProbeModels(probe, data),
        };
      } catch (error) {
        const msg = String(error?.message ?? error);
        let code = "cors-or-offline";
        if (/timed out/i.test(msg)) {
          code = "timeout";
        } else if (isMixedContentUrl(probe.probeUrl, secureContext)) {
          code = "mixed-content";
        }
        diagnostics.push({
          engine: probe.engine,
          probeUrl: probe.probeUrl,
          endpointUrl: probe.endpointUrl,
          custom: Boolean(probe.custom),
          code,
          message: msg,
        });
        return null;
      }
    }),
  );

  const detectedEngines = [];
  const models = [];
  const seen = new Set();

  for (const item of results) {
    if (!item) continue;
    detectedEngines.push(item.engine);
    for (const model of item.models) {
      const key = `${item.endpointUrl}|${model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      models.push({
        engine: item.engine,
        endpointUrl: item.endpointUrl,
        model,
        label: `${item.engine} · ${model}`,
      });
    }
  }

  return { models, detectedEngines, via: "direct", diagnostics };
}

async function detectLocalModels(host, customEndpointUrl = "", options = {}) {
  let backendUnavailable = false;
  if (host?.server && typeof host.server.call === "function") {
    try {
      const res = await withTimeout(
        host.server.call("detectLocalModels", {
          endpointUrl: customEndpointUrl,
        }),
        4000,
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

function findStreamCommitBoundary(text) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return { committed: "", sep: "", tail: "" };

  // Avoid splitting inside an unclosed fenced code block (```).
  const fenceMatches = [...input.matchAll(/```/g)];
  let searchEnd = input.length;
  if (fenceMatches.length % 2 === 1) {
    searchEnd = fenceMatches[fenceMatches.length - 1].index;
  }

  const searchable = input.slice(0, searchEnd);
  if (!searchable) {
    return { committed: "", sep: "", tail: input };
  }

  let cut = -1;
  let sepLen = 0;

  const paraMatches = [...searchable.matchAll(/\n{2,}/g)];
  if (paraMatches.length > 0) {
    const last = paraMatches[paraMatches.length - 1];
    if (searchable.slice(0, last.index).trim().length > 0) {
      cut = last.index;
      sepLen = last[0].length;
    }
  }

  const afterPara = cut >= 0 ? cut + sepLen : 0;
  const remainder = searchable.slice(afterPara);
  const lineMatches = [...remainder.matchAll(/\n+/g)];
  if (lineMatches.length > 0) {
    const lastLine = lineMatches[lineMatches.length - 1];
    if (remainder.slice(0, lastLine.index).trim().length >= 16) {
      cut = afterPara + lastLine.index;
      sepLen = lastLine[0].length;
    }
  }

  const afterLine = cut >= 0 ? cut + sepLen : 0;
  const lineRem = searchable.slice(afterLine);
  const sentenceMatches = [...lineRem.matchAll(/([.!?。！？])([ \t]+|$)/g)];
  for (let i = sentenceMatches.length - 1; i >= 0; i -= 1) {
    const m = sentenceMatches[i];
    const endPos = m.index + m[1].length;
    const before = lineRem.slice(0, endPos);
    const minLen = m[2].length > 0 ? 16 : 20;
    if (
      before.trim().length >= minLen &&
      !/\b(?:e\.g|i\.e|vs|etc|Mr|Ms|Dr)\.$/i.test(before)
    ) {
      cut = afterLine + endPos;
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

// Commit only complete sentences/paragraphs and lock translated prefixes so streaming updates
// never re-translate already finalized text (완결된 문장·문단 단위 점진 커밋으로 중복 번역 방지).
function createStreamSession(translationClient) {
  let lockedPrefix = "";
  let chunks = [];
  let settingsSig = "";
  let lastUsedEngine = "";
  let lastUsedFallback = false;

  function makeSig(settings) {
    const s = normalizeSettings(settings);
    return `${s.engine}|${s.fallbackEngine}|${s.targetLang}|${s.endpointUrl}|${s.model}|${s.wllamaModel}`;
  }

  function reset() {
    lockedPrefix = "";
    chunks = [];
    lastUsedEngine = "";
    lastUsedFallback = false;
  }

  async function step(
    fullText,
    rawSettings,
    { flush = false, bypassCache = false, onPartial = null } = {},
  ) {
    const input = typeof fullText === "string" ? fullText : String(fullText ?? "");
    const settings = normalizeSettings(rawSettings);
    const sig = makeSig(settings);

    if (sig !== settingsSig) {
      settingsSig = sig;
      reset();
    }

    if (lockedPrefix && !input.startsWith(lockedPrefix)) {
      reset();
    }

    const delta = input.slice(lockedPrefix.length);
    let newChunkRaw = "";
    let newChunkSep = "";
    let tail = "";

    if (flush) {
      newChunkRaw = delta;
      newChunkSep = "";
      tail = "";
    } else {
      const split = findStreamCommitBoundary(delta);
      newChunkRaw = split.committed;
      newChunkSep = split.sep;
      tail = split.tail;
    }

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
        onProgress:
          typeof onPartial === "function"
            ? (partialChunk) => {
                onPartial({
                  translatedText: baseTranslated + joinPrefix + partialChunk,
                  pendingTail: tail,
                  usedEngine: lastUsedEngine || settings.engine,
                  usedFallback: lastUsedFallback,
                });
              }
            : null,
      });
      chunks.push({
        raw: newChunkRaw,
        sep: newChunkSep,
        translated: joinPrefix + res.translatedText + trailingSep,
        usedEngine: res.usedEngine,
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
        translated: newChunkRaw,
        usedEngine: lastUsedEngine || "none",
      });
      lockedPrefix += newChunkRaw + newChunkSep;
    }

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
      hasCommitted: chunks.some((c) => c.raw.trim().length > 0),
      completed: Boolean(flush),
      usedEngine: lastUsedEngine || settings.engine,
      usedFallback: lastUsedFallback,
      committedLength: lockedPrefix.length,
    };
  }

  return {
    step,
    reset,
    getCommittedLength: () => lockedPrefix.length,
  };
}
