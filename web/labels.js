// Localized UI labels and status formatting helpers for t3x-thought-translate.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

const ENGINE_LABELS = {
  mymemory: {
    ko: "MyMemory (무료 공개 번역 API · 기본)",
    en: "MyMemory (Free Public API · Default)",
  },
  bergamot: {
    ko: "오프라인 로컬 번역기 (Firefox Bergamot · WASM)",
    en: "Offline Local NMT (Firefox Bergamot · WASM)",
  },
  wllama: {
    ko: "오프라인 경량 LLM (wllama · PLaMo 3 / Hy-MT3)",
    en: "Offline Lightweight LLM (wllama · PLaMo 3 / Hy-MT3)",
  },
  "openai-compatible": {
    ko: "로컬 / 사설 LLM (Ollama · LM Studio · llama.cpp)",
    en: "Local / Private LLM (Ollama · LM Studio · llama.cpp)",
  },
};

const ENGINE_SHORT_NAMES = {
  mymemory: "MyMemory",
  bergamot: "Bergamot",
  wllama: "Offline LLM",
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
  wllama: {
    ko: "오프라인 경량 LLM (wllama · GGUF)",
    en: "Offline Lightweight LLM (wllama · GGUF)",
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

const WLLAMA_MODEL_LABELS = {
  "plamo-3-translate-0.8b-q3": {
    ko: "PLaMo 3 0.8B (Q3 · 464 MB · 추천)",
    en: "PLaMo 3 0.8B (Q3 · 464 MB · Recommended)",
  },
  "plamo-3-translate-0.8b-q2": {
    ko: "PLaMo 3 0.8B (Q2 · 391 MB · 초경량)",
    en: "PLaMo 3 0.8B (Q2 · 391 MB · Fastest)",
  },
  "plamo-3-translate-0.8b-q4": {
    ko: "PLaMo 3 0.8B (Q4 · 547 MB · 균형)",
    en: "PLaMo 3 0.8B (Q4 · 547 MB · Balanced)",
  },
  "hy-mt3-1.8b-q4": {
    ko: "Hy-MT3 1.8B (Q4 · 1.29 GB · 102언어)",
    en: "Hy-MT3 1.8B (Q4 · 1.29 GB · 102 langs)",
  },
};

// Keep language selector entries in each language's native endonym (각 언어의 자국어 표기 유지).
const TARGET_LANGS = [
  { id: "ko", label: "한국어 (ko)" },
  { id: "en", label: "English (en)" },
  { id: "ja", label: "日本語 (ja)" },
  { id: "zh-CN", label: "简体中文 (zh-CN)" },
  { id: "zh-TW", label: "繁體中文 (zh-TW)" },
  { id: "es", label: "Español (es)" },
  { id: "fr", label: "Français (fr)" },
  { id: "de", label: "Deutsch (de)" },
  { id: "it", label: "Italiano (it)" },
  { id: "pt", label: "Português (pt)" },
  { id: "ru", label: "Русский (ru)" },
  { id: "pl", label: "Polski (pl)" },
  { id: "uk", label: "Українська (uk)" },
  { id: "tr", label: "Türkçe (tr)" },
  { id: "vi", label: "Tiếng Việt (vi)" },
  { id: "th", label: "ไทย (th)" },
  { id: "id", label: "Bahasa Indonesia (id)" },
  { id: "ar", label: "العربية (ar)" },
  { id: "fa", label: "فارسی (fa)" },
  { id: "hi", label: "हिन्दी (hi)" },
  { id: "bn", label: "বাংলা (bn)" },
  { id: "mr", label: "मराठी (mr)" },
  { id: "ta", label: "தமிழ் (ta)" },
  { id: "te", label: "తెలుగు (te)" },
  { id: "ur", label: "اردو (ur)" },
];

const DISPLAY_MODES = {
  replace: { ko: "원문 대체 (토글 가능)", en: "Replace original (toggleable)" },
  below: { ko: "원문 아래 병기", en: "Show below original" },
};

const UI_LANGS = {
  auto: { ko: "자동 (T3 / 브라우저 언어)", en: "Auto (T3 / browser language)" },
  ko: { ko: "한국어", en: "한국어" },
  en: { ko: "English", en: "English" },
};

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

// Presentation-layer localization: map machine-readable error codes to UI locale messages
// (내부 영문/코드 예외를 사용자 UI 로케일 문구로 변환).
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
  if (error?.code === "ERR_BERGAMOT_UNSUPPORTED_PAIR") {
    const pair =
      error.fromLang && error.toLang
        ? `${error.fromLang}->${error.toLang}`
        : String(error?.message ?? "").replace(/^Unsupported language pair:\s*/, "");
    return uiLabel(
      `오프라인 모델 미지원 언어 쌍입니다. (${pair}) 폴백 엔진이나 로컬 LLM을 설정해 사용해 주세요.`,
      `Offline Bergamot does not support this language pair. (${pair}) Configure a fallback engine or Local LLM in settings.`,
      settings,
    );
  }
  if (error?.code === "ERR_WLLAMA_UNSUPPORTED_LANG") {
    const lang = error.targetLang || settings?.targetLang || "";
    return uiLabel(
      `선택한 오프라인 GGUF 모델은 목표 언어(${lang})를 지원하지 않습니다. Hy-MT3 1.8B(102개 언어)로 변경하거나 폴백 엔진을 설정해 주세요.`,
      `Selected offline GGUF model does not support target language (${lang}). Switch to Hy-MT3 1.8B (102 languages) or configure a fallback engine.`,
      settings,
    );
  }
  if (error?.code === "ERR_WLLAMA_CONTEXT_EXCEEDED") {
    return uiLabel(
      "오프라인 GGUF 모델의 컨텍스트 한도를 초과해 일부 텍스트를 번역하지 못했습니다. 잠시 후 재번역하거나 설정에서 로컬 LLM 또는 다른 엔진을 사용해 주세요.",
      "Offline GGUF model context limit was exceeded for this text. Retry in a moment or switch to another engine in settings.",
      settings,
    );
  }
  if (error?.code === "ERR_WLLAMA_ABORTED") {
    return uiLabel(
      "오프라인 GGUF 모델 다운로드가 취소되었습니다.",
      "Offline GGUF model download was cancelled.",
      settings,
    );
  }
  if (error?.code === "ERR_WLLAMA_RUNTIME_LOAD" || error?.code === "ERR_WLLAMA_DOWNLOAD_FAILED") {
    return uiLabel(
      `오프라인 GGUF 모델/런타임 준비에 실패했습니다: ${error?.message || "unknown error"}`,
      `Failed to prepare offline GGUF runtime/model: ${error?.message || "unknown error"}`,
      settings,
    );
  }
  if (error?.code === "ERR_MYMEMORY_QUOTA_EXCEEDED") {
    return uiLabel(
      "MyMemory 일일 무료 번역 한도를 초과했습니다. 설정에서 로컬 LLM 또는 오프라인 Bergamot 엔진으로 전환해 주세요.",
      "MyMemory daily free quota finished. Switch engine to Local LLM or offline Bergamot in settings.",
      settings,
    );
  }
  if (error?.code === "ERR_TIMEOUT") {
    return uiLabel(
      `번역 요청 시간이 초과되었습니다. (${error?.message || "timeout"})`,
      String(error?.message || "Translation request timed out."),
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

function formatWllamaDescription(status, settings) {
  const spec =
    typeof getWllamaModelSpec === "function"
      ? getWllamaModelSpec(status?.modelId || settings?.wllamaModel)
      : null;
  const modelName = status?.name || spec?.name || "Offline GGUF";
  const licenseNote = spec
    ? uiLabel(spec.licenseNoteKo, spec.licenseNoteEn, settings)
    : status?.license || "";

  if (status && status.supported === false) {
    return uiLabel(
      `${modelName}은 현재 목표 언어(${settings?.targetLang || ""})를 지원하지 않습니다. 102개 언어를 지원하는 Hy-MT3 1.8B 모델을 선택하거나 목표 언어를 변경해 주세요.`,
      `${modelName} does not support target language (${settings?.targetLang || ""}). Switch to Hy-MT3 1.8B (102 languages) or choose another target language.`,
      settings,
    );
  }
  if (status?.downloading) {
    const progressPart =
      status.totalBytes > 0
        ? ` (${formatMb(status.downloadedBytes)} / ${formatMb(status.totalBytes)})`
        : "";
    return uiLabel(
      `${modelName} 내려받는 중… ${status.percent ?? 0}%${progressPart} (중단 시 이어받기 지원)`,
      `Downloading ${modelName}… ${status.percent ?? 0}%${progressPart} (resumable)`,
      settings,
    );
  }
  if (status?.error) {
    return uiLabel(
      `${modelName} 준비 실패: ${status.error}`,
      `Failed to prepare ${modelName}: ${status.error}`,
      settings,
    );
  }
  if (status?.installed) {
    const sizePart = status.totalBytes > 0 ? formatMb(status.totalBytes) : "";
    const backendPart =
      status.loaded && status.runtimeBackend ? ` · ${status.runtimeBackend}` : "";
    const speedPart =
      status.loaded && status.lastTokPerSec > 0
        ? ` ~${status.lastTokPerSec} tok/s`
        : "";
    const loadedTag = status.loaded
      ? uiLabel(
          ` · 메모리 로드됨${backendPart}${speedPart}`,
          ` · loaded${backendPart}${speedPart}`,
          settings,
        )
      : "";
    return uiLabel(
      `${modelName} 설치됨 (${sizePart}${loadedTag}). 원문을 외부로 전송하지 않고 브라우저 내 WASM/WebGPU에서 직접 실시간 스트리밍 번역합니다. 라이선스: ${licenseNote}`,
      `${modelName} installed (${sizePart}${loadedTag}). Runs locally in-browser via wllama WASM/WebGPU with streaming and zero external data transfer. License: ${licenseNote}`,
      settings,
    );
  }
  const sizePart = status?.totalBytes > 0 ? formatMb(status.totalBytes) : "";
  return uiLabel(
    `${modelName} 미설치. 내려받기를 누르거나 첫 번역 시 Hugging Face에서 GGUF 모델(${sizePart})과 wllama 런타임(~11 MB)을 1회 받아 브라우저 OPFS에 캐시합니다. 라이선스: ${licenseNote}`,
    `${modelName} is not downloaded yet. Downloads the pinned GGUF (${sizePart}) from Hugging Face and wllama runtime (~11 MB) once into browser OPFS cache. License: ${licenseNote}`,
    settings,
  );
}
