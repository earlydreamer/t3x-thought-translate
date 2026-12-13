// Offline lightweight GGUF LLM translation engine (wllama v4 WASM/WebGPU) for t3x-thought-translate.
// Executed inside `new Function("host", code)` after bergamot.js and before translators.js — do NOT use import/export.

const WLLAMA_CACHE_NAME = "t3x-thought-translate-wllama-v1";
const WLLAMA_CACHE_ORIGIN = "https://t3x-wllama.local";
const WLLAMA_CDN_BASES = Object.freeze([
  "https://cdn.jsdelivr.net/npm/",
  "https://fastly.jsdelivr.net/npm/",
]);

const WLLAMA_RUNTIME = Object.freeze({
  pkg: "@wllama/wllama@4.0.0",
  jsPath: "esm/index.min.js",
  jsSha256: "f022676cfcef2f631c86746f0dc5ba422f33cdc3f734286d6d23b492f904e5bf",
  jsSize: 119_399,
  wasmPath: "esm/wasm/wllama.wasm",
  wasmSha256: "b012436a101ede8c877f2d26644c3181429d4fb8da4fd90c356110d86bfd74a6",
  wasmSize: 10_838_652,
});

// Supported target languages for PLaMo 3 Translate 0.8B within VALID_TARGET_LANGS (22 of 25).
const PLAMO3_SUPPORTED_TARGETS = Object.freeze([
  "ar", "bn", "de", "en", "es", "fa", "fr", "hi", "id", "it", "ja",
  "ko", "mr", "pl", "ru", "ta", "te", "th", "ur", "vi", "zh-CN", "zh-TW",
]);

// Hy-MT3-1.8B supports 102 languages including all 25 plugin target languages.
const HYMT3_SUPPORTED_TARGETS = Object.freeze([
  "ko", "en", "ja", "zh-CN", "zh-TW", "es", "fr", "de", "it", "pt", "ru", "pl",
  "uk", "tr", "vi", "th", "id", "ar", "fa", "hi", "bn", "mr", "ta", "te", "ur",
]);

const WLLAMA_TARGET_ENGLISH_NAMES = Object.freeze({
  ko: "Korean",
  en: "English",
  ja: "Japanese",
  "zh-CN": "Simplified Chinese",
  "zh-TW": "Traditional Chinese",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  ru: "Russian",
  pl: "Polish",
  uk: "Ukrainian",
  tr: "Turkish",
  vi: "Vietnamese",
  th: "Thai",
  id: "Indonesian",
  ar: "Arabic",
  fa: "Persian",
  hi: "Hindi",
  bn: "Bengali",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  ur: "Urdu",
});

// Pinned official Hugging Face commit SHAs + LFS sizes/SHA-256 metadata for supply-chain safety
// (공식 Hugging Face 커밋 SHA·바이트 크기·LFS 해시 고정으로 공급망 변조 방지).
const WLLAMA_MODELS = Object.freeze({
  "plamo-3-translate-0.8b-q3": Object.freeze({
    id: "plamo-3-translate-0.8b-q3",
    family: "plamo3",
    name: "PLaMo 3 Translate 0.8B (Q3_K_M · Ultra-light)",
    repo: "pfnet/plamo-3-translate-0.8b-GGUF",
    commit: "437115d67f543bcf630eac1cdc0735f8cdee4b2e",
    file: "plamo-3-translate-0.8b-Q3_K_M.gguf",
    url: "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/437115d67f543bcf630eac1cdc0735f8cdee4b2e/plamo-3-translate-0.8b-Q3_K_M.gguf",
    size: 486_385_856,
    sha256: "6c64dd53a367966ec00a7335ff34bb77ad5a893b6fbc7bf9ae51f7241e0dbfbe",
    license: "PLaMo Community License",
    licenseNoteKo: "개인·비상업 무료 (연매출 10억 엔 이하 상업 이용 시 사전 등록 무료)",
    licenseNoteEn: "Free for personal/non-commercial use (free commercial use <= 1B JPY with registration)",
    supportedTargets: PLAMO3_SUPPORTED_TARGETS,
    nCtx: 6144,
    maxChunkChars: 900,
  }),
  "plamo-3-translate-0.8b-q2": Object.freeze({
    id: "plamo-3-translate-0.8b-q2",
    family: "plamo3",
    name: "PLaMo 3 Translate 0.8B (Q2_K · Fastest)",
    repo: "pfnet/plamo-3-translate-0.8b-GGUF",
    commit: "437115d67f543bcf630eac1cdc0735f8cdee4b2e",
    file: "plamo-3-translate-0.8b-Q2_K.gguf",
    url: "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/437115d67f543bcf630eac1cdc0735f8cdee4b2e/plamo-3-translate-0.8b-Q2_K.gguf",
    size: 410_138_816,
    sha256: "97f0fd4a68d3d8eda39b018fd2f1ce2c58a6f86fad7dafd6d8b17cbdfab60709",
    license: "PLaMo Community License",
    licenseNoteKo: "개인·비상업 무료 (연매출 10억 엔 이하 상업 이용 시 사전 등록 무료)",
    licenseNoteEn: "Free for personal/non-commercial use (free commercial use <= 1B JPY with registration)",
    supportedTargets: PLAMO3_SUPPORTED_TARGETS,
    nCtx: 6144,
    maxChunkChars: 900,
  }),
  "plamo-3-translate-0.8b-q4": Object.freeze({
    id: "plamo-3-translate-0.8b-q4",
    family: "plamo3",
    name: "PLaMo 3 Translate 0.8B (Q4_K_M)",
    repo: "pfnet/plamo-3-translate-0.8b-GGUF",
    commit: "437115d67f543bcf630eac1cdc0735f8cdee4b2e",
    file: "plamo-3-translate-0.8b-Q4_K_M.gguf",
    url: "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/437115d67f543bcf630eac1cdc0735f8cdee4b2e/plamo-3-translate-0.8b-Q4_K_M.gguf",
    size: 573_126_848,
    sha256: "70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6",
    license: "PLaMo Community License",
    licenseNoteKo: "개인·비상업 무료 (연매출 10억 엔 이하 상업 이용 시 사전 등록 무료)",
    licenseNoteEn: "Free for personal/non-commercial use (free commercial use <= 1B JPY with registration)",
    supportedTargets: PLAMO3_SUPPORTED_TARGETS,
    nCtx: 6144,
    maxChunkChars: 900,
  }),
  "hy-mt3-1.8b-q4": Object.freeze({
    id: "hy-mt3-1.8b-q4",
    family: "hymt3",
    name: "Hy-MT3 1.8B (Q4_K_M · 102 langs · Apache-2.0)",
    repo: "tencent/Hy-MT3-1.8B-GGUF",
    commit: "02969629feae5b30a9c084179517a5de188f8862",
    file: "Hy-MT3-1.8B-Q4_K_M.gguf",
    url: "https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/02969629feae5b30a9c084179517a5de188f8862/Hy-MT3-1.8B-Q4_K_M.gguf",
    size: 1_348_432_160,
    sha256: "bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942",
    license: "Apache-2.0",
    licenseNoteKo: "Apache-2.0 (상업적 이용 포함 자유)",
    licenseNoteEn: "Apache-2.0 (permissive open-source license)",
    supportedTargets: HYMT3_SUPPORTED_TARGETS,
    nCtx: 4608,
    maxChunkChars: 750,
  }),
});

const DEFAULT_WLLAMA_MODEL_ID = "plamo-3-translate-0.8b-q3";
const VALID_WLLAMA_MODELS = new Set(Object.keys(WLLAMA_MODELS));
const WLLAMA_MAX_CONCURRENT = 3;
const WLLAMA_MIN_RETRY_CHUNK_CHARS = 160;
const WLLAMA_MAX_SPLIT_DEPTH = 4;
const WLLAMA_IDLE_UNLOAD_MS = 10 * 60 * 1000;
const WLLAMA_INFERENCE_TIMEOUT_MS = 180_000;

function getWllamaModelSpec(modelId) {
  const id = typeof modelId === "string" ? modelId.trim() : "";
  return WLLAMA_MODELS[id] || WLLAMA_MODELS[DEFAULT_WLLAMA_MODEL_ID];
}

function resolveWllamaModelId(modelId) {
  const id = typeof modelId === "string" ? modelId.trim() : "";
  return VALID_WLLAMA_MODELS.has(id) ? id : DEFAULT_WLLAMA_MODEL_ID;
}

function isWllamaTargetSupported(modelId, targetLang) {
  const spec = getWllamaModelSpec(modelId);
  const lang = typeof targetLang === "string" ? targetLang.trim() : "";
  return spec.supportedTargets.includes(lang);
}

// Convert plugin target language codes to PLaMo 3 PFML language codes (zh-CN -> zh-hans, zh-TW -> zh-hant).
function toPlamoLangCode(targetLang) {
  const raw = String(targetLang || "").trim();
  const lower = raw.toLowerCase();
  if (lower === "zh-cn" || lower === "zh-hans" || lower === "zh") return "zh-hans";
  if (lower === "zh-tw" || lower === "zh-hant" || lower === "zh-hk" || lower === "zh-mo") {
    return "zh-hant";
  }
  return lower.split("-")[0] || "ko";
}

function toWllamaEnglishLangName(targetLang) {
  const key = String(targetLang || "").trim();
  return WLLAMA_TARGET_ENGLISH_NAMES[key] || key || "Korean";
}

// Build model-specific prompt payload using each model family's official format
// (모델별 공식 프롬프트 규격 적용 — PLaMo3 시스템 지시문·예약 토큰 이스케이프 / Hy-MT3 raw 채팅 토큰).
function buildWllamaTranslationRequest(
  spec,
  text,
  targetLang,
  { maxConcurrent = WLLAMA_MAX_CONCURRENT } = {},
) {
  const input = typeof text === "string" ? text : String(text ?? "");
  const slots = Math.max(1, Number(maxConcurrent) || WLLAMA_MAX_CONCURRENT);
  const perSlotCtx = Math.floor((Number(spec?.nCtx) || 4096) / slots);
  const perSlotOutputCap = Math.min(2048, Math.max(256, Math.floor(perSlotCtx * 0.65)));
  const maxTokens = Math.min(
    perSlotOutputCap,
    Math.max(256, Math.ceil(input.length * 1.8)),
  );
  if (spec.family === "plamo3") {
    // PLaMo 3 chat_template.jinja throws if input contains `<|plamo:` reserved tokens.
    const safeInput = input.replace(/<\|plamo:/g, "<\\|plamo:");
    const plamoLang = toPlamoLangCode(targetLang);
    return {
      mode: "chat",
      messages: [
        {
          role: "system",
          content: `[plamo-translate]\ntarget_lang=${plamoLang}\n---`,
        },
        {
          role: "user",
          content: safeInput,
        },
      ],
      params: {
        temperature: 0,
        max_tokens: maxTokens,
      },
    };
  }

  // Hy-MT3 official prompt uses full English target language name and no system prompt.
  const targetName = toWllamaEnglishLangName(targetLang);
  const userPrompt =
    `Translate the following text into ${targetName}. ` +
    `Note that you should only output the translated result without any additional explanation:\n\n` +
    input;
  const rawPrompt = `<｜hy_begin▁of▁sentence｜><｜hy_User｜>${userPrompt}<｜hy_Assistant｜>`;
  return {
    mode: "raw",
    prompt: rawPrompt,
    params: {
      temperature: 0.1,
      top_p: 0.6,
      top_k: 20,
      penalty_repeat: 1.05,
      max_tokens: maxTokens,
      stop: ["<｜hy_place▁holder▁no▁2｜>", "<｜hy_place▁holder▁no▁8｜>"],
    },
  };
}

function isWllamaContextExceededError(err) {
  if (err?.code === "ERR_WLLAMA_CONTEXT_EXCEEDED") return true;
  const msg = String(err?.message ?? err ?? "");
  return /context size has been exceeded|exceeds the available context size|exceed_context_size|kv cache.*full/i.test(
    msg,
  );
}

function splitWllamaSegmentForRetry(text, minChunkChars = WLLAMA_MIN_RETRY_CHUNK_CHARS) {
  const str = typeof text === "string" ? text : String(text ?? "");
  if (str.length <= Math.max(1, minChunkChars)) return null;
  const targetMax = Math.max(Math.floor(minChunkChars / 2), Math.floor(str.length / 2));
  const parts = splitTextSegments(str, targetMax);
  if (parts.length >= 2 && parts.every((p) => p.chunk.length < str.length)) {
    return parts;
  }
  const mid = Math.floor(str.length / 2);
  return [
    { chunk: str.slice(0, mid), sepAfter: "" },
    { chunk: str.slice(mid), sepAfter: "" },
  ];
}

function makeWllamaCacheKey(relPath) {
  return `${WLLAMA_CACHE_ORIGIN}/${String(relPath || "").replace(/^\/+/, "")}`;
}

function extractWllamaStreamDelta(chunk, mode) {
  if (!chunk || typeof chunk !== "object") return "";
  if (mode === "chat") {
    const delta = chunk.choices?.[0]?.delta?.content;
    if (typeof delta === "string") return delta;
    const msg = chunk.choices?.[0]?.message?.content;
    if (typeof msg === "string") return msg;
    return "";
  }
  const text = chunk.choices?.[0]?.text;
  if (typeof text === "string") return text;
  if (typeof chunk.content === "string") return chunk.content;
  return "";
}

function extractWllamaFinalText(res, mode) {
  if (!res || typeof res !== "object") return "";
  if (mode === "chat") {
    const content = res.choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
  }
  const text = res.choices?.[0]?.text;
  if (typeof text === "string") return text;
  if (typeof res.content === "string") return res.content;
  return "";
}

function cleanWllamaOutput(rawText, spec) {
  let out = typeof rawText === "string" ? rawText : String(rawText ?? "");
  if (spec?.family === "hymt3") {
    out = out
      .replace(/<｜hy_place▁holder▁no▁2｜>[\s\S]*$/g, "")
      .replace(/<｜hy_place▁holder▁no▁8｜>[\s\S]*$/g, "");
  }
  return stripThinkPrefix(out).trim();
}

// Wrap verified self-contained wllama ESM bundle into a CSP-safe IIFE (no eval / no new Function / no blob script-src)
// (SHA-256 검증된 wllama 단일 ESM 번들을 eval·new Function 없이 인라인 스크립트용 IIFE로 변환).
function wrapWllamaBundleAsIife(jsText, slotKey) {
  const src = typeof jsText === "string" ? jsText : "";
  const exportRe = /\bexport\s*\{([\s\S]*?)\}\s*;?\s*$/;
  const match = src.match(exportRe);
  if (!match) {
    throw createCodedError(
      Error,
      "ERR_WLLAMA_RUNTIME_LOAD",
      "wllama runtime bundle is missing expected trailing export block.",
    );
  }
  const body = src.slice(0, match.index);
  const exportsList = match[1].trim();
  const safeSlot = JSON.stringify(String(slotKey));
  return `(function(){${body}\nglobalThis[${safeSlot}]={${exportsList}};})();`;
}

function loadWllamaModuleViaInlineScript(jsText) {
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw createCodedError(
      Error,
      "ERR_WLLAMA_RUNTIME_LOAD",
      "DOM document is unavailable to load wllama runtime script.",
    );
  }
  const slotKey = `__t3xWllamaMod_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const iifeSource = wrapWllamaBundleAsIife(jsText, slotKey);
  const scriptEl = document.createElement("script");
  scriptEl.textContent = iifeSource;
  const hostEl = document.head || document.documentElement || document.body;
  if (!hostEl || typeof hostEl.appendChild !== "function") {
    throw createCodedError(
      Error,
      "ERR_WLLAMA_RUNTIME_LOAD",
      "Document mount root is unavailable for wllama runtime script.",
    );
  }
  try {
    hostEl.appendChild(scriptEl);
    const mod = globalThis[slotKey];
    if (!mod || typeof mod.Wllama !== "function") {
      throw createCodedError(
        Error,
        "ERR_WLLAMA_RUNTIME_LOAD",
        "Loaded wllama runtime module does not export Wllama.",
      );
    }
    return mod;
  } finally {
    try {
      delete globalThis[slotKey];
    } catch {
      globalThis[slotKey] = undefined;
    }
    try {
      scriptEl.remove();
    } catch {
      // Ignore cleanup errors
    }
  }
}

function isAllowedHfCdnUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol !== "https:") return false;
    const h = parsed.hostname.toLowerCase();
    return (
      h === "huggingface.co" ||
      h.endsWith(".huggingface.co") ||
      h === "hf.co" ||
      h.endsWith(".hf.co")
    );
  } catch {
    return false;
  }
}

// Fallback HF 302 resolver using an isolated sandboxed iframe (sandbox="allow-scripts", no same-origin).
// Subframe requests are untouched by T3 Code desktop's main-frame Origin-stripping policy, so Hugging Face
// echoes ACAO: null and resolves to the signed *.hf.co CDN URL (which serves ACAO: * even without Origin).
// (t3x-server 미기동 시 격리 샌드박스 서브프레임으로 HF 302 서명 CDN URL만 안전하게 해석).
function resolveHfRedirectViaSandboxedIframe(
  canonicalUrl,
  { timeoutMs = 15_000, signal = null } = {},
) {
  if (
    typeof document === "undefined" ||
    typeof window === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return Promise.resolve("");
  }
  const mountRoot = document.body || document.documentElement;
  if (!mountRoot || typeof mountRoot.appendChild !== "function") {
    return Promise.resolve("");
  }
  if (signal?.aborted) {
    return Promise.reject(
      createCodedError(Error, "ERR_WLLAMA_ABORTED", "GGUF model download was cancelled."),
    );
  }

  return new Promise((resolve, reject) => {
    const nonce = `t3x_hf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.display = "none";

    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      window.removeEventListener("message", onMessage);
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
      try {
        iframe.remove();
      } catch {
        // Ignore DOM cleanup errors
      }
    };

    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      finishReject(
        createCodedError(Error, "ERR_WLLAMA_ABORTED", "GGUF model download was cancelled."),
      );
    };

    const onMessage = (ev) => {
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data;
      if (!data || data.nonce !== nonce) return;
      if (data.ok && typeof data.url === "string" && isAllowedHfCdnUrl(data.url)) {
        finishResolve(data.url);
      } else {
        finishResolve("");
      }
    };

    window.addEventListener("message", onMessage);
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    timer = setTimeout(() => finishResolve(""), timeoutMs);

    const closeScript = "<" + "/script>";
    iframe.srcdoc =
      `<script>(async()=>{try{` +
      `const r=await fetch(${JSON.stringify(canonicalUrl)},{method:"HEAD"});` +
      `parent.postMessage({nonce:${JSON.stringify(nonce)},ok:r.ok,url:r.url},"*");` +
      `}catch(e){` +
      `parent.postMessage({nonce:${JSON.stringify(nonce)},ok:false,err:String(e)},"*");` +
      `}})();${closeScript}`;
    mountRoot.appendChild(iframe);
  });
}

function createWllamaManager({
  fetchImpl = globalThis.fetch,
  cachesImpl = typeof caches !== "undefined" ? caches : null,
  cryptoImpl = typeof crypto !== "undefined" ? crypto : null,
  importRuntimeImpl = null,
  createWllamaImpl = null,
  resolveDownloadUrlImpl = null,
  nowImpl = () => Date.now(),
  maxConcurrent = WLLAMA_MAX_CONCURRENT,
  idleUnloadMs = WLLAMA_IDLE_UNLOAD_MS,
  inferenceTimeoutMs = WLLAMA_INFERENCE_TIMEOUT_MS,
} = {}) {
  const effectiveMaxConcurrent = Math.max(
    1,
    Math.min(4, Number(maxConcurrent) || WLLAMA_MAX_CONCURRENT),
  );
  const listeners = new Set();
  const modelStatus = new Map();
  const activeDownloads = new Map(); // modelId -> { promise, controller }
  let runtimeCachePromise = null;
  let runtimeModulePromise = null;
  let runtimeBlobUrls = [];
  let activeInstance = null; // { modelId, wllama, lastUsedAt, busyCount, runtimeBackend, lastTokPerSec }
  let switching = false;
  let exclusiveActive = false;
  const slotWaiters = [];
  const drainWaiters = [];
  let idleTimer = null;
  let disposed = false;

  function notifySlotWaiters() {
    while (slotWaiters.length > 0) {
      const resolve = slotWaiters.shift();
      try {
        resolve();
      } catch {
        // Ignore waiter callback errors
      }
    }
  }

  function notifyDrainWaiters() {
    if (!disposed && activeInstance && activeInstance.busyCount > 0) return;
    while (drainWaiters.length > 0) {
      const resolve = drainWaiters.shift();
      try {
        resolve();
      } catch {
        // Ignore drain waiter callback errors
      }
    }
  }

  function emit(modelId, state) {
    const isActive = activeInstance?.modelId === modelId;
    const enriched = {
      ...state,
      runtimeBackend:
        state.runtimeBackend !== undefined
          ? state.runtimeBackend
          : isActive
            ? activeInstance.runtimeBackend || ""
            : "",
      lastTokPerSec:
        state.lastTokPerSec !== undefined
          ? state.lastTokPerSec
          : isActive
            ? activeInstance.lastTokPerSec || 0
            : 0,
    };
    modelStatus.set(modelId, enriched);
    for (const fn of listeners) {
      try {
        fn(modelId, enriched);
      } catch {
        // Ignore subscriber UI error
      }
    }
  }

  function subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  async function openRuntimeCache() {
    if (!cachesImpl || typeof cachesImpl.open !== "function") return null;
    if (!runtimeCachePromise) {
      runtimeCachePromise = cachesImpl.open(WLLAMA_CACHE_NAME).catch(() => null);
    }
    return runtimeCachePromise;
  }

  async function computeSha256Hex(buffer) {
    const subtle = cryptoImpl?.subtle;
    if (!subtle || typeof subtle.digest !== "function") {
      throw createCodedError(
        Error,
        "ERR_CRYPTO_UNAVAILABLE",
        "Web Crypto API is unavailable for wllama runtime integrity verification.",
      );
    }
    const digest = await subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  async function verifyRuntimeIntegrity(buffer, expectedSha256, label) {
    if (!expectedSha256) return;
    const actual = await computeSha256Hex(buffer);
    if (actual !== expectedSha256.toLowerCase()) {
      throw createCodedError(
        Error,
        "ERR_INTEGRITY_MISMATCH",
        `Integrity check failed for ${label} (expected ${expectedSha256.slice(0, 12)}, got ${actual.slice(0, 12)}).`,
        { label, expectedSha256, actualSha256: actual },
      );
    }
  }

  async function fetchRuntimeBuffer(relUrl, { expectedSha256 = "", label = relUrl } = {}) {
    if (typeof fetchImpl !== "function") {
      throw createCodedError(
        Error,
        "ERR_FETCH_UNAVAILABLE",
        "fetch API is unavailable to download wllama runtime.",
      );
    }
    let lastError = null;
    for (const base of WLLAMA_CDN_BASES) {
      const fullUrl = `${base}${relUrl}`;
      try {
        const res = await fetchImpl(fullUrl, { method: "GET" });
        if (!res.ok) {
          lastError = createCodedError(
            Error,
            "ERR_UPSTREAM_HTTP",
            `CDN returned HTTP ${res.status} for ${label}`,
            { status: res.status },
          );
          continue;
        }
        const buf = await res.arrayBuffer();
        await verifyRuntimeIntegrity(buf, expectedSha256, label);
        return buf;
      } catch (err) {
        if (
          err?.code === "ERR_INTEGRITY_MISMATCH" ||
          err?.code === "ERR_CRYPTO_UNAVAILABLE"
        ) {
          throw err;
        }
        lastError = err;
      }
    }
    throw (
      lastError ||
      createCodedError(
        Error,
        "ERR_WLLAMA_RUNTIME_LOAD",
        `Failed to fetch ${label} from CDN.`,
      )
    );
  }

  async function getCachedRuntimeAsset(cacheKey, relUrl, { expectedSha256, contentType, label }) {
    const cache = await openRuntimeCache();
    if (cache) {
      try {
        const hit = await cache.match(makeWllamaCacheKey(cacheKey));
        if (hit) {
          const buf = await hit.arrayBuffer();
          if (buf.byteLength > 0) {
            try {
              await verifyRuntimeIntegrity(buf, expectedSha256, label);
              return buf;
            } catch (verifyErr) {
              if (verifyErr?.code === "ERR_CRYPTO_UNAVAILABLE") throw verifyErr;
              // Cached entry corrupted — delete and re-fetch below.
              await cache.delete(makeWllamaCacheKey(cacheKey)).catch(() => {});
            }
          }
        }
      } catch (err) {
        if (err?.code === "ERR_CRYPTO_UNAVAILABLE") throw err;
      }
    }

    const buf = await fetchRuntimeBuffer(relUrl, { expectedSha256, label });
    if (cache && typeof Response === "function") {
      try {
        await cache.put(
          makeWllamaCacheKey(cacheKey),
          new Response(buf.slice(0), {
            headers: { "Content-Type": contentType },
          }),
        );
      } catch {
        // Ignore cache write quota errors
      }
    }
    return buf;
  }

  // Load and SHA-256 verify @wllama/wllama@4.0.0 JS + WASM once per manager lifecycle
  // (런타임 JS·WASM fail-closed SHA-256 검증 후 Blob URL로 동적 임포트).
  async function ensureRuntimeModule() {
    if (runtimeModulePromise) return runtimeModulePromise;

    runtimeModulePromise = (async () => {
      if (typeof importRuntimeImpl === "function") {
        const mod = await importRuntimeImpl();
        return {
          Wllama: mod.Wllama,
          CacheManager: mod.CacheManager,
          ModelManager: mod.ModelManager,
          wasmUrl: mod.wasmUrl || "blob:mock-wllama-wasm",
        };
      }

      const [jsBuf, wasmBuf] = await Promise.all([
        getCachedRuntimeAsset(
          `runtime/${WLLAMA_RUNTIME.pkg}/${WLLAMA_RUNTIME.jsPath}`,
          `${WLLAMA_RUNTIME.pkg}/${WLLAMA_RUNTIME.jsPath}`,
          {
            expectedSha256: WLLAMA_RUNTIME.jsSha256,
            contentType: "application/javascript; charset=utf-8",
            label: "wllama runtime JS",
          },
        ),
        getCachedRuntimeAsset(
          `runtime/${WLLAMA_RUNTIME.pkg}/${WLLAMA_RUNTIME.wasmPath}`,
          `${WLLAMA_RUNTIME.pkg}/${WLLAMA_RUNTIME.wasmPath}`,
          {
            expectedSha256: WLLAMA_RUNTIME.wasmSha256,
            contentType: "application/wasm",
            label: "wllama runtime WASM",
          },
        ),
      ]);

      if (typeof Blob !== "function" || typeof URL?.createObjectURL !== "function") {
        throw createCodedError(
          Error,
          "ERR_WLLAMA_RUNTIME_LOAD",
          "Browser Blob/URL APIs are unavailable to load wllama runtime.",
        );
      }

      const jsText =
        typeof TextDecoder === "function"
          ? new TextDecoder("utf-8").decode(jsBuf)
          : Buffer.from(jsBuf).toString("utf8");
      const wasmBlobUrl = URL.createObjectURL(
        new Blob([wasmBuf], { type: "application/wasm" }),
      );
      runtimeBlobUrls.push(wasmBlobUrl);

      const mod = loadWllamaModuleViaInlineScript(jsText);
      return {
        Wllama: mod.Wllama,
        CacheManager: mod.CacheManager,
        ModelManager: mod.ModelManager,
        wasmUrl: wasmBlobUrl,
      };
    })().catch((err) => {
      runtimeModulePromise = null;
      throw err;
    });

    return runtimeModulePromise;
  }

  async function instantiateWllama() {
    const rt = await ensureRuntimeModule();
    if (typeof createWllamaImpl === "function") {
      return createWllamaImpl(rt);
    }
    return new rt.Wllama(
      { default: rt.wasmUrl },
      {
        suppressNativeLog: true,
        allowOffline: true,
      },
    );
  }

  async function inspectCachedModel(spec) {
    // Check if an existing active instance already holds the model or inspect CacheManager via a lightweight probe.
    let probe = activeInstance?.wllama || null;
    let ownsProbe = false;
    if (!probe) {
      // Only load runtime if already cached or if explicitly probing via injected runtime.
      const hasRuntimeCached =
        typeof importRuntimeImpl === "function" ||
        Boolean(runtimeModulePromise) ||
        (await (async () => {
          const cache = await openRuntimeCache();
          if (!cache) return false;
          try {
            const hit = await cache.match(
              makeWllamaCacheKey(`runtime/${WLLAMA_RUNTIME.pkg}/${WLLAMA_RUNTIME.jsPath}`),
            );
            return Boolean(hit);
          } catch {
            return false;
          }
        })());
      if (!hasRuntimeCached) {
        return { installed: false, cachedBytes: 0 };
      }
      probe = await instantiateWllama();
      ownsProbe = true;
    }

    try {
      const cm = probe.cacheManager;
      if (!cm || typeof cm.list !== "function") {
        return { installed: false, cachedBytes: 0 };
      }
      const entries = await cm.list();
      const targetName =
        typeof cm.getNameFromURL === "function"
          ? await cm.getNameFromURL(spec.url)
          : null;
      const match = (entries || []).find(
        (e) =>
          e &&
          ((targetName && e.name === targetName) ||
            e.metadata?.originalURL === spec.url ||
            (typeof e.name === "string" && e.name.endsWith(`_${spec.file}`))),
      );
      if (!match) return { installed: false, cachedBytes: 0 };
      const expectedSize = match.metadata?.originalSize || spec.size;
      const complete =
        Number(match.size) > 0 &&
        Number(expectedSize) > 0 &&
        Number(match.size) === Number(expectedSize);
      return {
        installed: complete,
        cachedBytes: Number(match.size) || 0,
        cacheEntryName: match.name,
      };
    } catch {
      return { installed: false, cachedBytes: 0 };
    } finally {
      if (ownsProbe && typeof probe.exit === "function") {
        await probe.exit().catch(() => {});
      }
    }
  }

  async function getModelStatus(modelId, targetLang = "ko") {
    const id = resolveWllamaModelId(modelId);
    const spec = getWllamaModelSpec(id);
    const langSupported = isWllamaTargetSupported(id, targetLang);
    const live = modelStatus.get(id);
    const isLoaded = activeInstance?.modelId === id;
    const runtimeBackend = isLoaded ? activeInstance.runtimeBackend || "" : "";
    const lastTokPerSec = isLoaded ? activeInstance.lastTokPerSec || 0 : 0;
    if (live && live.phase === "downloading") {
      return {
        modelId: id,
        name: spec.name,
        license: spec.license,
        supported: langSupported,
        installed: false,
        downloading: true,
        percent: live.percent || 0,
        downloadedBytes: live.downloadedBytes || 0,
        totalBytes: live.totalBytes || spec.size,
        loaded: isLoaded,
        runtimeBackend,
        lastTokPerSec,
        error: "",
      };
    }
    const cached = await inspectCachedModel(spec);
    return {
      modelId: id,
      name: spec.name,
      license: spec.license,
      supported: langSupported,
      installed: cached.installed,
      downloading: false,
      percent: cached.installed ? 100 : 0,
      downloadedBytes: cached.installed ? spec.size : cached.cachedBytes,
      totalBytes: spec.size,
      loaded: isLoaded,
      runtimeBackend,
      lastTokPerSec,
      error: live?.phase === "error" ? live.error || "" : "",
    };
  }

  async function downloadModel(modelId, { onStatus = null } = {}) {
    const id = resolveWllamaModelId(modelId);
    const spec = getWllamaModelSpec(id);
    const existing = activeDownloads.get(id);
    if (existing) {
      return existing.promise;
    }

    const controller =
      typeof AbortController === "function" ? new AbortController() : null;

    const report = (st) => {
      emit(id, st);
      if (typeof onStatus === "function") {
        try {
          onStatus({ ...st, modelId: id, pairKey: spec.name });
        } catch {
          // Ignore status callback errors
        }
      }
    };

    const promise = (async () => {
      report({
        phase: "downloading",
        percent: 0,
        downloadedBytes: 0,
        totalBytes: spec.size,
        error: "",
      });

      const wllama = await instantiateWllama();
      try {
        const cm = wllama.cacheManager;
        const mm = wllama.modelManager;
        const progressCallback = ({ loaded = 0, total = spec.size } = {}) => {
          const denom = total > 0 ? total : spec.size;
          const pct = denom > 0 ? Math.min(99, Math.round((loaded / denom) * 100)) : 0;
          report({
            phase: "downloading",
            percent: pct,
            downloadedBytes: loaded,
            totalBytes: denom,
            error: "",
          });
        };

        // Resolve Hugging Face 302 redirect (1st: backend RPC, 2nd: isolated sandboxed iframe)
        // so Electron's main-frame Origin-stripping policy does not trigger a hop-1 CORS block,
        // then write into OPFS under the canonical spec.url cache key
        // (1차 백엔드 RPC · 2차 격리 서브프레임으로 HF 302 서명 CDN URL 해석 후 고정 키로 OPFS 저장).
        let resolvedDirectUrl = "";
        if (typeof resolveDownloadUrlImpl === "function") {
          try {
            const resolved = await resolveDownloadUrlImpl(spec.id);
            const candidate =
              typeof resolved === "string"
                ? resolved.trim()
                : typeof resolved?.downloadUrl === "string"
                  ? resolved.downloadUrl.trim()
                  : "";
            if (candidate && isAllowedHfCdnUrl(candidate)) {
              resolvedDirectUrl = candidate;
            }
          } catch {
            // Fall through to sandboxed subframe resolver below
          }
        }
        if (!resolvedDirectUrl) {
          try {
            const iframeResolved = await resolveHfRedirectViaSandboxedIframe(spec.url, {
              signal: controller?.signal,
            });
            if (iframeResolved && isAllowedHfCdnUrl(iframeResolved)) {
              resolvedDirectUrl = iframeResolved;
            }
          } catch (iframeErr) {
            if (iframeErr?.code === "ERR_WLLAMA_ABORTED") throw iframeErr;
          }
        }

        if (
          resolvedDirectUrl &&
          resolvedDirectUrl !== spec.url &&
          cm &&
          typeof cm.write === "function" &&
          typeof cm.getNameFromURL === "function" &&
          typeof fetchImpl === "function"
        ) {
          const res = await fetchImpl(resolvedDirectUrl, {
            method: "GET",
            signal: controller?.signal,
          });
          if (!res.ok || !res.body) {
            throw createCodedError(
              Error,
              "ERR_UPSTREAM_HTTP",
              `CDN returned HTTP ${res.status} for ${spec.file}`,
              { status: res.status },
            );
          }
          const headerLen = parseInt(res.headers?.get?.("content-length") || "0", 10);
          const totalBytes = headerLen > 0 ? headerLen : spec.size;
          let loadedBytes = 0;
          let lastReportAt = 0;
          let streamToWrite = res.body;
          if (typeof TransformStream === "function" && typeof res.body.pipeThrough === "function") {
            const tracker = new TransformStream({
              transform(chunk, ctrl) {
                loadedBytes += chunk.byteLength;
                const now = nowImpl();
                if (now - lastReportAt >= 100 || loadedBytes >= totalBytes) {
                  lastReportAt = now;
                  progressCallback({ loaded: loadedBytes, total: totalBytes });
                }
                ctrl.enqueue(chunk);
              },
            });
            streamToWrite = res.body.pipeThrough(tracker);
          }
          const cacheName = await cm.getNameFromURL(spec.url);
          const rawEtag = res.headers?.get?.("etag") || "";
          const cleanEtag = rawEtag.replace(/^W\//i, "").replace(/^"|"$/g, "");
          try {
            await cm.write(cacheName, streamToWrite, {
              originalURL: spec.url,
              originalSize: totalBytes,
              etag: cleanEtag || spec.sha256,
              sha256: spec.sha256,
            });
          } catch (writeErr) {
            await cm.delete?.(spec.url).catch(() => {});
            throw writeErr;
          }
          if (loadedBytes > 0 && spec.size > 0 && loadedBytes !== spec.size) {
            await cm.delete?.(spec.url).catch(() => {});
            throw createCodedError(
              Error,
              "ERR_INTEGRITY_MISMATCH",
              `Downloaded GGUF size mismatch for ${spec.file} (expected ${spec.size}, got ${loadedBytes}).`,
            );
          }
        } else if (mm && typeof mm.downloadModel === "function") {
          await mm.downloadModel(spec.url, {
            progressCallback,
            signal: controller?.signal,
            connections: 4,
          });
        } else if (cm && typeof cm.download === "function") {
          await cm.download(spec.url, {
            progressCallback,
            signal: controller?.signal,
            connections: 4,
          });
        } else {
          throw createCodedError(
            Error,
            "ERR_WLLAMA_DOWNLOAD_FAILED",
            "wllama runtime does not expose downloadModel/cacheManager.download.",
          );
        }

        // Verify downloaded byte size matches pinned Hugging Face LFS size.
        if (cm && typeof cm.getNameFromURL === "function" && typeof cm.getSize === "function") {
          const cacheName = await cm.getNameFromURL(spec.url);
          const actualSize = await cm.getSize(cacheName);
          if (actualSize > 0 && spec.size > 0 && actualSize !== spec.size) {
            await cm.delete?.(spec.url).catch(() => {});
            throw createCodedError(
              Error,
              "ERR_INTEGRITY_MISMATCH",
              `Downloaded GGUF size mismatch for ${spec.file} (expected ${spec.size}, got ${actualSize}).`,
            );
          }
        }

        report({
          phase: "ready",
          percent: 100,
          downloadedBytes: spec.size,
          totalBytes: spec.size,
          error: "",
        });
      } catch (err) {
        if (controller?.signal?.aborted || err?.name === "AbortError" || err?.name === "WllamaAbortError") {
          const abortErr = createCodedError(
            Error,
            "ERR_WLLAMA_ABORTED",
            "GGUF model download was cancelled.",
            { cause: err },
          );
          report({
            phase: "idle",
            percent: 0,
            downloadedBytes: 0,
            totalBytes: spec.size,
            error: "",
          });
          throw abortErr;
        }
        const wrapped = err?.code
          ? err
          : createCodedError(
              Error,
              "ERR_WLLAMA_DOWNLOAD_FAILED",
              `Failed to download GGUF model ${spec.name}: ${String(err?.message ?? err)}`,
              { cause: err },
            );
        report({
          phase: "error",
          percent: 0,
          downloadedBytes: 0,
          totalBytes: spec.size,
          error: String(wrapped.message),
        });
        throw wrapped;
      } finally {
        if (typeof wllama.exit === "function") {
          await wllama.exit().catch(() => {});
        }
      }
    })().finally(() => {
      if (activeDownloads.get(id)?.promise === promise) {
        activeDownloads.delete(id);
      }
    });

    activeDownloads.set(id, { promise, controller });
    return promise;
  }

  function cancelDownload(modelId) {
    const id = resolveWllamaModelId(modelId);
    const active = activeDownloads.get(id);
    if (active?.controller) {
      try {
        active.controller.abort();
      } catch {
        // Ignore abort error
      }
    }
  }

  async function unloadActiveInstance() {
    if (!activeInstance) return;
    const inst = activeInstance;
    activeInstance = null;
    if (typeof inst.wllama?.exit === "function") {
      await inst.wllama.exit().catch(() => {});
    }
  }

  function scheduleIdleUnload() {
    if (idleTimer !== null) clearTimeout(idleTimer);
    if (!activeInstance || idleUnloadMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!activeInstance || activeInstance.busyCount > 0 || switching || exclusiveActive) return;
      if (nowImpl() - activeInstance.lastUsedAt >= idleUnloadMs) {
        unloadActiveInstance().catch(() => {});
      } else {
        scheduleIdleUnload();
      }
    }, Math.max(1000, idleUnloadMs));
  }

  async function removeModel(modelId) {
    const id = resolveWllamaModelId(modelId);
    const spec = getWllamaModelSpec(id);
    cancelDownload(id);
    if (
      activeInstance &&
      activeInstance.modelId === id &&
      activeInstance.busyCount === 0 &&
      !switching &&
      !exclusiveActive
    ) {
      await unloadActiveInstance();
    }
    const probe = activeInstance?.wllama || (await instantiateWllama());
    const ownsProbe = probe !== activeInstance?.wllama;
    try {
      const cm = probe.cacheManager;
      if (cm && typeof cm.delete === "function") {
        await cm.delete(spec.url);
      } else if (cm && typeof cm.deleteMany === "function") {
        await cm.deleteMany(
          (e) =>
            e?.metadata?.originalURL === spec.url ||
            (typeof e?.name === "string" && e.name.endsWith(`_${spec.file}`)),
        );
      }
    } finally {
      if (ownsProbe && typeof probe.exit === "function") {
        await probe.exit().catch(() => {});
      }
    }
    emit(id, {
      phase: "idle",
      percent: 0,
      downloadedBytes: 0,
      totalBytes: spec.size,
      runtimeBackend: "",
      lastTokPerSec: 0,
      error: "",
    });
  }

  async function ensureModelLoaded(spec, { onStatus = null } = {}) {
    if (activeInstance && activeInstance.modelId === spec.id) {
      activeInstance.lastUsedAt = nowImpl();
      return activeInstance;
    }

    // Ensure model is cached first so progress UI and size verification run cleanly.
    const cached = await inspectCachedModel(spec);
    if (!cached.installed) {
      await downloadModel(spec.id, { onStatus });
    }

    if (activeInstance && activeInstance.modelId !== spec.id) {
      await unloadActiveInstance();
    }

    const wllama = await instantiateWllama();
    try {
      const loadParams = {
        n_ctx: spec.nCtx,
        n_parallel: effectiveMaxConcurrent,
        cont_batching: true,
        kv_unified: true,
        cache_idle_slots: false,
        n_batch: 512,
        useCache: true,
        progressCallback: ({ loaded = 0, total = spec.size } = {}) => {
          if (typeof onStatus !== "function") return;
          const denom = total > 0 ? total : spec.size;
          const pct = denom > 0 ? Math.min(99, Math.round((loaded / denom) * 100)) : 0;
          try {
            onStatus({
              phase: "downloading",
              modelId: spec.id,
              pairKey: spec.name,
              percent: pct,
              downloadedBytes: loaded,
              totalBytes: denom,
            });
          } catch {
            // Ignore UI status callback error
          }
        },
      };
      if (spec.family === "plamo3") {
        loadParams.swa_full = true;
      }
      await wllama.loadModelFromUrl(spec.url, loadParams);
    } catch (err) {
      if (typeof wllama.exit === "function") {
        await wllama.exit().catch(() => {});
      }
      throw err?.code
        ? err
        : createCodedError(
            Error,
            "ERR_WLLAMA_INFERENCE_FAILED",
            `Failed to load GGUF model ${spec.name}: ${String(err?.message ?? err)}`,
            { cause: err },
          );
    }

    const webgpu =
      typeof wllama.isSupportWebGPU === "function"
        ? Boolean(wllama.isSupportWebGPU())
        : false;
    const multithread =
      typeof wllama.isMultithread === "function"
        ? Boolean(wllama.isMultithread())
        : false;
    const threads =
      typeof wllama.getNumThreads === "function"
        ? Number(wllama.getNumThreads()) || 1
        : 1;
    const runtimeBackend = webgpu
      ? "WebGPU"
      : multithread
        ? `CPU ${threads}T`
        : "CPU 1T";

    activeInstance = {
      modelId: spec.id,
      wllama,
      lastUsedAt: nowImpl(),
      busyCount: 0,
      runtimeBackend,
      lastTokPerSec: 0,
    };
    emit(spec.id, {
      phase: "ready",
      percent: 100,
      downloadedBytes: spec.size,
      totalBytes: spec.size,
      runtimeBackend,
      lastTokPerSec: 0,
      error: "",
    });
    return activeInstance;
  }

  async function runSingleSegment(
    inst,
    spec,
    segmentText,
    targetLang,
    { onDelta = null, maxConcurrent = effectiveMaxConcurrent } = {},
  ) {
    const req = buildWllamaTranslationRequest(spec, segmentText, targetLang, {
      maxConcurrent,
    });
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    const wantStream = typeof onDelta === "function";
    const startedAt = nowImpl();
    let accum = "";
    let lastEmitted = "";
    let streamChunks = 0;
    let completionTokens = 0;

    const handleChunk = (chunk) => {
      if (controller?.signal?.aborted) return;
      const piece = extractWllamaStreamDelta(chunk, req.mode);
      if (!piece) return;
      streamChunks += 1;
      accum += piece;
      const cleaned = cleanWllamaOutput(accum, spec);
      if (cleaned && cleaned !== lastEmitted) {
        lastEmitted = cleaned;
        try {
          onDelta(cleaned);
        } catch {
          // Ignore UI callback errors
        }
      }
    };

    const runCall = async () => {
      if (req.mode === "chat" && typeof inst.wllama.createChatCompletion === "function") {
        if (wantStream) {
          const maybeIter = await inst.wllama.createChatCompletion({
            messages: req.messages,
            ...req.params,
            stream: true,
            abortSignal: controller?.signal,
            onData: handleChunk,
          });
          if (maybeIter && typeof maybeIter[Symbol.asyncIterator] === "function") {
            for await (const chunk of maybeIter) {
              handleChunk(chunk);
            }
          }
          return cleanWllamaOutput(accum, spec);
        }
        const res = await inst.wllama.createChatCompletion({
          messages: req.messages,
          ...req.params,
          stream: false,
          abortSignal: controller?.signal,
        });
        completionTokens = Number(res?.usage?.completion_tokens) || 0;
        return cleanWllamaOutput(extractWllamaFinalText(res, "chat"), spec);
      }

      if (typeof inst.wllama.createCompletion === "function") {
        if (wantStream) {
          const maybeIter = await inst.wllama.createCompletion({
            prompt: req.prompt,
            ...req.params,
            stream: true,
            abortSignal: controller?.signal,
            onData: handleChunk,
          });
          if (maybeIter && typeof maybeIter[Symbol.asyncIterator] === "function") {
            for await (const chunk of maybeIter) {
              handleChunk(chunk);
            }
          }
          return cleanWllamaOutput(accum, spec);
        }
        const res = await inst.wllama.createCompletion({
          prompt: req.prompt,
          ...req.params,
          stream: false,
          abortSignal: controller?.signal,
        });
        completionTokens = Number(res?.usage?.completion_tokens) || 0;
        return cleanWllamaOutput(extractWllamaFinalText(res, "raw"), spec);
      }

      throw createCodedError(
        Error,
        "ERR_WLLAMA_INFERENCE_FAILED",
        "wllama instance does not expose completion APIs.",
      );
    };

    let timer = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          if (controller) {
            try {
              controller.abort();
            } catch {
              // Ignore abort errors
            }
          }
          reject(
            createCodedError(
              Error,
              "ERR_TIMEOUT",
              `Offline GGUF translation timed out after ${Math.round(inferenceTimeoutMs / 1000)}s.`,
            ),
          );
        }, inferenceTimeoutMs);
      });
      const translated = await Promise.race([runCall(), timeoutPromise]);
      if (!translated) {
        throw createCodedError(
          Error,
          "ERR_EMPTY_RESPONSE",
          `Offline GGUF model ${spec.name} returned empty output.`,
        );
      }
      const elapsedMs = Math.max(1, nowImpl() - startedAt);
      const tokenCount = streamChunks || completionTokens;
      if (tokenCount > 0) {
        inst.lastTokPerSec = Number((tokenCount / (elapsedMs / 1000)).toFixed(1));
        emit(spec.id, {
          phase: "ready",
          percent: 100,
          downloadedBytes: spec.size,
          totalBytes: spec.size,
          runtimeBackend: inst.runtimeBackend,
          lastTokPerSec: inst.lastTokPerSec,
          error: "",
        });
      }
      return translated;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  // Acquire an execution slot for `spec` with up to `effectiveMaxConcurrent` concurrent requests
  // on the same loaded model (continuous batching), while draining and locking during model switches
  // or exclusive context-overflow recovery
  // (동일 모델 최대 3슬롯 연속 배치 병렬 실행, 모델 전환 드레인 및 컨텍스트 초과 시 단독 슬롯 락 보장).
  async function acquireModelSlot(spec, { onStatus = null, exclusive = false } = {}) {
    while (true) {
      if (disposed) {
        throw createCodedError(
          Error,
          "ERR_ENGINE_UNAVAILABLE",
          "Offline GGUF translation manager has been disposed.",
        );
      }

      if (
        !switching &&
        !exclusiveActive &&
        activeInstance &&
        activeInstance.modelId === spec.id
      ) {
        if (exclusive) {
          if (activeInstance.busyCount === 0) {
            exclusiveActive = true;
            activeInstance.busyCount = 1;
            activeInstance.lastUsedAt = nowImpl();
            return activeInstance;
          }
        } else if (activeInstance.busyCount < effectiveMaxConcurrent) {
          activeInstance.busyCount += 1;
          activeInstance.lastUsedAt = nowImpl();
          return activeInstance;
        }
      }

      if (
        switching ||
        exclusiveActive ||
        (activeInstance &&
          activeInstance.modelId === spec.id &&
          (exclusive
            ? activeInstance.busyCount > 0
            : activeInstance.busyCount >= effectiveMaxConcurrent))
      ) {
        await new Promise((resolve) => slotWaiters.push(resolve));
        continue;
      }

      switching = true;
      try {
        if (activeInstance && activeInstance.modelId !== spec.id) {
          while (activeInstance && activeInstance.busyCount > 0 && !disposed) {
            await new Promise((resolve) => drainWaiters.push(resolve));
          }
          if (disposed) {
            throw createCodedError(
              Error,
              "ERR_ENGINE_UNAVAILABLE",
              "Offline GGUF translation manager has been disposed.",
            );
          }
          await unloadActiveInstance();
        }
        if (!activeInstance) {
          await ensureModelLoaded(spec, { onStatus });
        }
      } finally {
        switching = false;
        notifySlotWaiters();
      }
    }
  }

  function releaseModelSlot(inst, { exclusive = false } = {}) {
    if (exclusive) {
      exclusiveActive = false;
    }
    if (inst) {
      inst.busyCount = Math.max(0, inst.busyCount - 1);
      inst.lastUsedAt = nowImpl();
    }
    if (!inst || inst.busyCount === 0) {
      notifyDrainWaiters();
    }
    notifySlotWaiters();
    scheduleIdleUnload();
  }

  async function translate(text, settings, { onProgress = null, onStatus = null } = {}) {
    if (disposed) {
      throw createCodedError(
        Error,
        "ERR_ENGINE_UNAVAILABLE",
        "Offline GGUF translation manager has been disposed.",
      );
    }
    const sourceText = typeof text === "string" ? text : String(text ?? "");
    if (!sourceText.trim()) return sourceText;

    const modelId = resolveWllamaModelId(settings?.wllamaModel);
    const spec = getWllamaModelSpec(modelId);
    const targetLang = settings?.targetLang || "ko";

    if (!isWllamaTargetSupported(modelId, targetLang)) {
      throw createCodedError(
        RangeError,
        "ERR_WLLAMA_UNSUPPORTED_LANG",
        `Offline GGUF model ${spec.name} does not support target language '${targetLang}'.`,
        { modelId: spec.id, targetLang },
      );
    }

    const runSoloSplitAndRetry = async (
      soloInst,
      piece,
      { onDelta = null, depth = 0, initialErr = null } = {},
    ) => {
      if (depth < WLLAMA_MAX_SPLIT_DEPTH) {
        const subParts = splitWllamaSegmentForRetry(piece);
        if (subParts && subParts.length >= 2) {
          const subOut = [];
          let localCommitted = "";
          for (const sub of subParts) {
            if (!sub.chunk.trim()) {
              const rawSub = sub.chunk + sub.sepAfter;
              subOut.push(rawSub);
              localCommitted += rawSub;
              continue;
            }
            const subOnDelta =
              typeof onDelta === "function"
                ? (partialSub) => onDelta(localCommitted + partialSub)
                : null;
            let translatedSub;
            try {
              translatedSub = await runSingleSegment(soloInst, spec, sub.chunk, targetLang, {
                onDelta: subOnDelta,
                maxConcurrent: 1,
              });
            } catch (subErr) {
              if (!isWllamaContextExceededError(subErr)) throw subErr;
              translatedSub = await runSoloSplitAndRetry(soloInst, sub.chunk, {
                onDelta: subOnDelta,
                depth: depth + 1,
                initialErr: subErr,
              });
            }
            const finalizedSub = translatedSub + sub.sepAfter;
            subOut.push(finalizedSub);
            localCommitted += finalizedSub;
          }
          return subOut.join("");
        }
      }
      const rootErr = initialErr || new Error("Context size has been exceeded.");
      throw createCodedError(
        RangeError,
        "ERR_WLLAMA_CONTEXT_EXCEEDED",
        `Offline GGUF context window was exceeded for ${spec.name}: ${String(rootErr?.message ?? rootErr)}`,
        { cause: rootErr, modelId: spec.id, nCtx: spec.nCtx },
      );
    };

    let inst = await acquireModelSlot(spec, { onStatus });
    try {
      const segments = splitTextSegments(sourceText, spec.maxChunkChars);
      const out = [];
      let committedPrefix = "";

      for (const seg of segments) {
        if (!seg.chunk.trim()) {
          const rawPiece = seg.chunk + seg.sepAfter;
          out.push(rawPiece);
          committedPrefix += rawPiece;
          continue;
        }
        if (!inst) {
          inst = await acquireModelSlot(spec, { onStatus });
        }
        const segOnDelta =
          typeof onProgress === "function"
            ? (partialSeg) => {
                onProgress(committedPrefix + partialSeg);
              }
            : null;
        let translatedSeg;
        try {
          translatedSeg = await runSingleSegment(inst, spec, seg.chunk, targetLang, {
            onDelta: segOnDelta,
          });
        } catch (err) {
          if (!isWllamaContextExceededError(err)) {
            throw err;
          }
          // Release the shared slot BEFORE waiting for an exclusive slot to prevent deadlocks
          // when multiple parallel slots hit KV overflow concurrently
          // (병렬 슬롯 동시 초과 시 데드락 방지를 위해 공유 슬롯을 먼저 반납한 뒤 단독 슬롯 획득).
          releaseModelSlot(inst);
          inst = null;
          const soloInst = await acquireModelSlot(spec, { onStatus, exclusive: true });
          try {
            if (seg.chunk.length <= WLLAMA_MIN_RETRY_CHUNK_CHARS) {
              try {
                translatedSeg = await runSingleSegment(soloInst, spec, seg.chunk, targetLang, {
                  onDelta: segOnDelta,
                  maxConcurrent: 1,
                });
              } catch (soloErr) {
                if (!isWllamaContextExceededError(soloErr)) throw soloErr;
                translatedSeg = await runSoloSplitAndRetry(soloInst, seg.chunk, {
                  onDelta: segOnDelta,
                  depth: 0,
                  initialErr: soloErr,
                });
              }
            } else {
              translatedSeg = await runSoloSplitAndRetry(soloInst, seg.chunk, {
                onDelta: segOnDelta,
                depth: 0,
                initialErr: err,
              });
            }
          } finally {
            releaseModelSlot(soloInst, { exclusive: true });
          }
        }
        const finalized = translatedSeg + seg.sepAfter;
        out.push(finalized);
        committedPrefix += finalized;
      }

      return out.join("");
    } finally {
      if (inst) {
        releaseModelSlot(inst);
      }
    }
  }

  function dispose() {
    disposed = true;
    exclusiveActive = false;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    for (const id of activeDownloads.keys()) {
      cancelDownload(id);
    }
    activeDownloads.clear();
    notifyDrainWaiters();
    notifySlotWaiters();
    unloadActiveInstance().catch(() => {});
    for (const url of runtimeBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke error
      }
    }
    runtimeBlobUrls = [];
    runtimeModulePromise = null;
    listeners.clear();
  }

  return {
    getModelStatus,
    downloadModel,
    cancelDownload,
    removeModel,
    translate,
    subscribe,
    dispose,
    getActiveModelId: () => activeInstance?.modelId || null,
  };
}
