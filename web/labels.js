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
