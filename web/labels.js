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

const RECOMMENDED_OLLAMA_LABELS = {
  "plamo-3-translate-0.8b-q4": {
    ko: "PLaMo 3 0.8B (Q4 · 547 MB · 추천)",
    en: "PLaMo 3 0.8B (Q4 · 547 MB · Recommended)",
  },
  "plamo-3-translate-0.8b-q3": {
    ko: "PLaMo 3 0.8B (Q3 · 464 MB · 초경량)",
    en: "PLaMo 3 0.8B (Q3 · 464 MB · Ultra-light)",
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
  if (error?.code === "ERR_MYMEMORY_QUOTA_EXCEEDED") {
    return uiLabel(
      "MyMemory 일일 무료 번역 한도를 초과했습니다. 설정에서 로컬 LLM 또는 오프라인 Bergamot 엔진으로 전환해 주세요.",
      "MyMemory daily free quota finished. Switch engine to Local LLM or offline Bergamot in settings.",
      settings,
    );
  }
  if (error?.code === "ERR_OLLAMA_UNSUPPORTED_MODEL") {
    return uiLabel(
      "허용된 추천 Ollama 번역 모델 목록에 없는 모델입니다.",
      "Requested model is not in the recommended Ollama translation allowlist.",
      settings,
    );
  }
  if (error?.code === "ERR_OLLAMA_ABORTED") {
    return uiLabel(
      "Ollama 모델 다운로드가 취소되었습니다.",
      "Ollama model download was cancelled.",
      settings,
    );
  }
  if (error?.code === "ERR_OLLAMA_PULL_FAILED") {
    return uiLabel(
      `Ollama 모델 내려받기에 실패했습니다: ${error?.message || "unknown error"}`,
      `Failed to pull Ollama model: ${error?.message || "unknown error"}`,
      settings,
    );
  }
  if (error?.code === "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED") {
    return uiLabel(
      "현재 LM Studio 버전에서는 원클릭 다운로드를 지원하지 않습니다. 터미널에서 `lms get` 명령을 사용하거나 LM Studio 0.4+로 업데이트해 주세요.",
      "This LM Studio version does not support one-click downloads. Use `lms get` in a terminal or update to LM Studio 0.4+.",
      settings,
    );
  }
  if (error?.code === "ERR_LMSTUDIO_DOWNLOAD_FAILED") {
    return uiLabel(
      `LM Studio 모델 내려받기에 실패했습니다: ${error?.message || "unknown error"}`,
      `Failed to download LM Studio model: ${error?.message || "unknown error"}`,
      settings,
    );
  }
  if (error?.code === "ERR_LMSTUDIO_ABORTED") {
    return uiLabel(
      "LM Studio 모델 다운로드가 취소되었습니다.",
      "LM Studio model download was cancelled.",
      settings,
    );
  }
  if (error?.code === "ERR_LMSTUDIO_JOB_NOT_FOUND") {
    return uiLabel(
      "LM Studio 다운로드 작업을 찾을 수 없습니다. LM Studio가 재시작되었거나 작업이 만료되었으니 다시 시도해 주세요.",
      "LM Studio download job was not found. LM Studio may have restarted or the job expired; please try again.",
      settings,
    );
  }
  if (error?.code === "ERR_LMSTUDIO_STATUS_FAILED") {
    return uiLabel(
      `LM Studio 다운로드 상태 확인에 실패했습니다: ${error?.message || "unknown error"}`,
      `Failed to check LM Studio download status: ${error?.message || "unknown error"}`,
      settings,
    );
  }
  if (error?.code === "ERR_GLOSSARY_FILE_TOO_LARGE") {
    return uiLabel(
      "로컬 사용자 사전 파일(glossary.tsv)이 최대 크기(128 KB)를 초과했습니다.",
      "Local custom glossary file (glossary.tsv) exceeds the 128 KB limit.",
      settings,
    );
  }
  if (
    error?.code === "ERR_TIMEOUT" ||
    error?.name === "TimeoutError" ||
    /aborted due to timeout/i.test(String(error?.message || ""))
  ) {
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

  if (
    localScan.models.length === 0 &&
    Array.isArray(localScan.detectedEngines) &&
    localScan.detectedEngines.length > 0
  ) {
    const base = uiLabel(
      `감지된 엔진: ${localScan.detectedEngines.join(", ")} (사용 가능한 모델 0개). 아래 추천 경량 번역 모델을 내려받거나 서버에 모델을 추가한 뒤 '다시 감지'를 누르세요.`,
      `Detected: ${localScan.detectedEngines.join(", ")} (0 models available). Download a recommended lightweight translation model below or add one to your server and click Refresh.`,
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
      "감지된 모델이 없습니다. Ollama나 LM Studio 서버를 실행한 뒤 다시 감지하거나 아래에 직접 입력하세요. (현재 브라우저 직접 연결 모드입니다. LM Studio: Developer → Server Settings → Enable CORS 켜기, Ollama: OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* 설정 후 재시작, 또는 T3 Code 재시작이 필요합니다.)",
      "No models detected. Start Ollama or LM Studio and click Refresh, or enter details manually below. (In direct browser mode: enable LM Studio Developer → Server Settings → Enable CORS, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* for Ollama, or restart T3 Code.)",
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

function formatRecommendedLocalDescription(
  spec,
  pullState,
  installed,
  settings,
  {
    mode = "ollama",
    ollamaCorsBlocked = false,
    backendUnavailable = false,
    lmStudioDownloadSupported = true,
    canAutoDownload = true,
  } = {},
) {
  const modelName = spec?.name || "Local Translation Model";
  const licenseNote = spec
    ? uiLabel(spec.licenseNoteKo, spec.licenseNoteEn, settings)
    : "";
  const vramNote = uiLabel(
    "이미 다른 대형 모델을 로컬 서버에 올려 작업 중이라면 메모리/VRAM 여유를 확인하세요.",
    "If another large model is loaded on your local server, ensure enough memory/VRAM headroom to avoid swapping.",
    settings,
  );
  const sizePart = spec?.sizeBytes ? formatMb(spec.sizeBytes) : "";
  const isTargetPull = pullState?.modelId === spec?.id;
  const targetLangKey = settings?.targetLang || "ko";
  const targetSupported =
    !Array.isArray(spec?.supportedTargets) ||
    spec.supportedTargets.includes(targetLangKey);
  const targetWarning = !targetSupported
    ? uiLabel(
        ` ⚠ 현재 목표 언어(${targetLangKey})는 미지원이므로 Hy-MT3 1.8B를 권장합니다.`,
        ` ⚠ Current target language (${targetLangKey}) is unsupported; Hy-MT3 1.8B is recommended.`,
        settings,
      )
    : "";

  if (pullState?.busy && isTargetPull) {
    if (pullState.status === "verifying") {
      return uiLabel(
        `${modelName} 설치 완료, 모델 목록 확인 중…`,
        `${modelName} installed, verifying model list…`,
        settings,
      );
    }
    if (pullState.status === "paused") {
      return uiLabel(
        `${modelName} 다운로드가 LM Studio에서 일시정지되었습니다. LM Studio에서 재개하거나 취소를 누르세요.`,
        `Download of ${modelName} is paused in LM Studio. Resume in LM Studio or click Cancel.`,
        settings,
      );
    }
    if (
      mode === "ollama" &&
      (pullState.status === "backend-pulling" || pullState.percent === null)
    ) {
      return uiLabel(
        `${modelName}을(를) 로컬 백엔드(Ollama)로 내려받는 중… 완료까지 잠시 기다려 주세요.`,
        `Pulling ${modelName} via local backend (Ollama)… please wait.`,
        settings,
      );
    }
    const progressPart =
      pullState.total > 0
        ? ` (${formatMb(pullState.completed)} / ${formatMb(pullState.total)})`
        : "";
    if (mode === "lmstudio") {
      const pctPart =
        pullState.percent !== null && pullState.percent !== undefined
          ? ` ${pullState.percent}%`
          : "";
      return uiLabel(
        `${modelName}을(를) LM Studio로 내려받는 중…${pctPart}${progressPart}`,
        `Downloading ${modelName} into LM Studio…${pctPart}${progressPart}`,
        settings,
      );
    }
    return uiLabel(
      `${modelName} 내려받는 중… ${pullState.percent ?? 0}%${progressPart}`,
      `Pulling ${modelName}… ${pullState.percent ?? 0}%${progressPart}`,
      settings,
    );
  }

  if (pullState?.error && isTargetPull) {
    return uiLabel(
      `${modelName} 준비 실패: ${pullState.error}`,
      `Failed to prepare ${modelName}: ${pullState.error}`,
      settings,
    );
  }

  if (installed) {
    return uiLabel(
      `${modelName} 설치됨${sizePart ? ` (${sizePart})` : ""}. 번역 시 공식 번역 프롬프트가 자동 적용됩니다. 라이선스: ${licenseNote} (${vramNote})${targetWarning}`,
      `${modelName} installed${sizePart ? ` (${sizePart})` : ""}. Uses its official translation prompt automatically. License: ${licenseNote} (${vramNote})${targetWarning}`,
      settings,
    );
  }

  if (mode === "preview") {
    return uiLabel(
      `${modelName}${sizePart ? ` (${sizePart})` : ""}. Ollama나 LM Studio를 실행한 뒤 '다시 감지'를 누르면 여기서 바로 내려받아 사용할 수 있습니다. (Ollama: \`ollama pull ${spec?.ollamaModel || ""}\` / LM Studio: \`lms get ${spec?.lmStudioCliModel || ""}\`) 라이선스: ${licenseNote}${targetWarning}`,
      `${modelName}${sizePart ? ` (${sizePart})` : ""}. Start Ollama or LM Studio and click Refresh to download and use it here. (Ollama: \`ollama pull ${spec?.ollamaModel || ""}\` / LM Studio: \`lms get ${spec?.lmStudioCliModel || ""}\`) License: ${licenseNote}${targetWarning}`,
      settings,
    );
  }

  if (mode === "lmstudio") {
    if (!lmStudioDownloadSupported) {
      return uiLabel(
        `${modelName}${sizePart ? ` (${sizePart})` : ""}. 현재 LM Studio 버전에서는 원클릭 다운로드를 지원하지 않습니다. 터미널에서 \`lms get ${spec?.lmStudioCliModel || ""}\` 를 실행한 뒤 '다시 감지'를 누르세요. 라이선스: ${licenseNote}${targetWarning}`,
        `${modelName}${sizePart ? ` (${sizePart})` : ""}. This LM Studio version does not support one-click downloads. Run \`lms get ${spec?.lmStudioCliModel || ""}\` in a terminal and click Refresh. License: ${licenseNote}${targetWarning}`,
        settings,
      );
    }
    if (!canAutoDownload) {
      return uiLabel(
        `${modelName}${sizePart ? ` (${sizePart})` : ""}. LM Studio CORS 차단으로 자동 내려받기가 불가합니다. 터미널에서 \`lms get ${spec?.lmStudioCliModel || ""}\` 를 실행하거나 Enable CORS 설정 후 다시 감지하세요. 라이선스: ${licenseNote}${targetWarning}`,
        `${modelName}${sizePart ? ` (${sizePart})` : ""}. Direct download is blocked by LM Studio CORS. Run \`lms get ${spec?.lmStudioCliModel || ""}\` in a terminal or enable CORS and click Refresh. License: ${licenseNote}${targetWarning}`,
        settings,
      );
    }
    return uiLabel(
      `${modelName} 미설치${sizePart ? ` (${sizePart})` : ""}. 내려받기를 누르면 LM Studio(0.4+)에 자동 다운로드하고 번역 시 공식 프롬프트를 적용합니다. 라이선스: ${licenseNote} (${vramNote})${targetWarning}`,
      `${modelName} is not installed yet${sizePart ? ` (${sizePart})` : ""}. Click Download & use to install into LM Studio (0.4+) with its official translation prompt. License: ${licenseNote} (${vramNote})${targetWarning}`,
      settings,
    );
  }

  if (ollamaCorsBlocked && backendUnavailable) {
    return uiLabel(
      `${modelName}${sizePart ? ` (${sizePart})` : ""}. Ollama CORS 차단으로 자동 내려받기가 불가합니다. 터미널에서 \`ollama pull ${spec?.ollamaModel || ""}\` 를 실행하거나 OLLAMA_ORIGINS 설정 후 다시 감지하세요.${targetWarning}`,
      `${modelName}${sizePart ? ` (${sizePart})` : ""}. Direct pull is blocked by Ollama CORS. Run \`ollama pull ${spec?.ollamaModel || ""}\` in a terminal or configure OLLAMA_ORIGINS and click Refresh.${targetWarning}`,
      settings,
    );
  }

  return uiLabel(
    `${modelName} 미설치${sizePart ? ` (${sizePart})` : ""}. 내려받기를 누르면 로컬 Ollama에 자동 설치하고 번역 시 공식 프롬프트를 적용합니다. 라이선스: ${licenseNote} (${vramNote})${targetWarning}`,
    `${modelName} is not installed yet${sizePart ? ` (${sizePart})` : ""}. Click Pull & use to download into local Ollama with its official translation prompt. License: ${licenseNote} (${vramNote})${targetWarning}`,
    settings,
  );
}

function formatRecommendedOllamaDescription(
  spec,
  pullState,
  installed,
  settings,
  ollamaCorsBlocked = false,
  backendUnavailable = false,
) {
  return formatRecommendedLocalDescription(spec, pullState, installed, settings, {
    mode: "ollama",
    ollamaCorsBlocked,
    backendUnavailable,
  });
}

function formatLocalSlotDescription(slotInfo, settings) {
  if (settings?.localLlmConcurrencyMode === "manual") {
    const n = clampLocalLlmConcurrency(settings.localLlmConcurrency);
    const detectedNote =
      slotInfo?.slots >= 1
        ? uiLabel(
            ` (서버 감지 슬롯: ${slotInfo.slots}개)`,
            ` (server reported: ${slotInfo.slots} slots)`,
            settings,
          )
        : "";
    return uiLabel(
      `수동 설정 · 로컬 LLM 동시 요청 수를 ${n}개(직렬은 1)로 직접 지정했습니다. 단일 긴 버블과 여러 버블을 최대 ${n}개까지 병렬 번역합니다.${detectedNote}`,
      `Manual mode · Concurrency fixed to ${n} (1 = serial). Translates long bubbles and multiple bubbles in parallel up to ${n} slots.${detectedNote}`,
      settings,
    );
  }

  if (slotInfo?.loading) {
    return uiLabel(
      "서버의 활성 슬롯 수를 확인하는 중…",
      "Checking active server slots…",
      settings,
    );
  }

  if (slotInfo?.slots >= 1) {
    const engineName = slotInfo.engine || "Local LLM";
    const modelNote = slotInfo.loadedModel ? ` (${slotInfo.loadedModel})` : "";
    return uiLabel(
      `자동 연동 중 · ${engineName} 활성 슬롯 ${slotInfo.slots}개 감지${modelNote}. 단일 긴 버블과 여러 버블을 최대 ${slotInfo.slots}개까지 병렬 번역합니다.`,
      `Auto-synced · Detected ${slotInfo.slots} active slots on ${engineName}${modelNote}. Translates long bubbles and multiple bubbles in parallel up to ${slotInfo.slots}.`,
      settings,
    );
  }

  if (
    slotInfo?.reason === "model-not-loaded" ||
    slotInfo?.reason === "target-model-not-loaded"
  ) {
    return uiLabel(
      "자동 모드 · LM Studio에 선택 모델이 아직 로드되지 않아 슬롯 수를 확인할 수 없습니다. 임의 추정 없이 기본 직렬로 동작하며, 첫 번역으로 모델이 로드되면 활성 슬롯을 자동으로 다시 읽어 연동합니다.",
      "Auto mode · Selected model is not loaded in LM Studio yet, so slots cannot be read. Running conservatively in serial without guessing; active slots will auto-sync after the first translation loads the model.",
      settings,
    );
  }

  if (slotInfo?.reason === "ollama-no-slot-api") {
    return uiLabel(
      "자동 모드 · Ollama는 활성 슬롯 수 조회 API를 제공하지 않아 임의 변경 없이 기본 직렬로 유지합니다. OLLAMA_NUM_PARALLEL을 높여 실행했다면 토글을 꺼 수동으로 슬롯 수를 지정하세요.",
      "Auto mode · Ollama does not expose active slot counts via API, so translation stays serial without guessing. Turn off auto-sync to set slots manually if you raised OLLAMA_NUM_PARALLEL.",
      settings,
    );
  }

  if (slotInfo?.reason === "none" || !settings?.endpointUrl) {
    return uiLabel(
      "자동 모드 · 엔드포인트 URL을 설정하면 서버 활성 슬롯을 읽어 연동합니다.",
      "Auto mode · Set an Endpoint URL above to read and sync active server slots.",
      settings,
    );
  }

  return uiLabel(
    "자동 모드 · 이 서버가 활성 슬롯 수를 보고하지 않아 임의 변경 없이 기본 직렬로 유지합니다. 서버가 병렬 슬롯을 지원한다면 토글을 꺼 수동으로 지정하세요.",
    "Auto mode · Server does not report active slot count, so translation stays serial without guessing. Turn off auto-sync to set slots manually if supported.",
    settings,
  );
}

function formatGlossaryOverviewDescription(
  settings,
  {
    activeCount = 0,
    builtinCount = 0,
    builtinCoreCount = 0,
    builtinLlmCount = 0,
    customCount = 0,
    excludedCount = 0,
  } = {},
) {
  const usesGlossaryEngine =
    settings?.engine === "bergamot" ||
    settings?.engine === "openai-compatible" ||
    settings?.fallbackEngine === "bergamot" ||
    settings?.fallbackEngine === "openai-compatible";

  if (!usesGlossaryEngine) {
    return uiLabel(
      "오프라인 Bergamot(플레이스홀더·한국어 조사 보정)과 로컬/사설 LLM(PLaMo 3 · Hy-MT3 · 일반 LLM 동적 프롬프트 주입)에 적용됩니다. 현재 MyMemory 단독 모드에서는 사용되지 않습니다.",
      "Applies to Offline Bergamot (placeholder masking + Korean particle fix) and Local/Private LLM (dynamic prompt injection for PLaMo 3, Hy-MT3, and generic models). Unused in MyMemory-only mode.",
      settings,
    );
  }

  if (settings?.glossaryEnabled === false) {
    return uiLabel(
      "꺼짐 · 기술 용어 사전을 참조하지 않고 번역 엔진 기본 출력만 사용합니다.",
      "Off · Translates without terminology glossary rules.",
      settings,
    );
  }

  const builtinDetailKo =
    builtinLlmCount > 0
      ? `내장 ${builtinCount} (공통 ${builtinCoreCount} + LLM ${builtinLlmCount})`
      : `내장 ${builtinCount}`;
  const builtinDetailEn =
    builtinLlmCount > 0
      ? `${builtinCount} built-in (${builtinCoreCount} core + ${builtinLlmCount} LLM)`
      : `${builtinCount} built-in`;
  const exclKo = excludedCount > 0 ? ` · 제외 ${excludedCount}` : "";
  const exclEn = excludedCount > 0 ? `, ${excludedCount} excluded` : "";
  return uiLabel(
    `적용 중 · 활성 용어 ${activeCount}개 (${builtinDetailKo} · 사용자 ${customCount}${exclKo}). 오프라인 Bergamot과 로컬 LLM(PLaMo 3 · Hy-MT3 · 일반)에 자동 반영됩니다.`,
    `Active · ${activeCount} terms (${builtinDetailEn}, ${customCount} custom${exclEn}). Applied automatically to Offline Bergamot and Local LLM (PLaMo 3, Hy-MT3, generic).`,
    settings,
  );
}
