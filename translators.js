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
const VALID_TARGET_LANGS = new Set([
  "ko", "en", "ja", "zh-CN", "zh-TW", "es", "fr", "de", "it", "pt", "ru", "pl",
  "uk", "tr", "vi", "th", "id", "ar", "fa", "hi", "bn", "mr", "ta", "te", "ur",
]);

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
      reject(new Error(message));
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

function looksLikeTargetLang(text, targetLang) {
  if (typeof text !== "string" || !text.trim()) return false;
  const lang = String(targetLang || "").toLowerCase();
  const baseLang = lang.split("-")[0];

  const counts = countScriptCharacters(text);
  const total =
    counts.latin +
    counts.hangul +
    counts.kana +
    counts.hanzi +
    counts.cyrillic +
    counts.arabic +
    counts.devanagari +
    counts.bengali +
    counts.tamil +
    counts.telugu +
    counts.thai;
  if (total === 0) return false;

  if (baseLang === "ko") return counts.hangul / total >= 0.35;
  if (baseLang === "ja") return counts.kana / total >= 0.2;
  if (baseLang === "zh") return counts.hanzi / total >= 0.35 && counts.hangul / total < 0.05;
  if (baseLang === "ru" || baseLang === "uk") return counts.cyrillic / total >= 0.35;
  if (baseLang === "ar" || baseLang === "fa" || baseLang === "ur") return counts.arabic / total >= 0.35;
  if (baseLang === "hi" || baseLang === "mr") return counts.devanagari / total >= 0.35;
  if (baseLang === "bn") return counts.bengali / total >= 0.35;
  if (baseLang === "ta") return counts.tamil / total >= 0.35;
  if (baseLang === "te") return counts.telugu / total >= 0.35;
  if (baseLang === "th") return counts.thai / total >= 0.35;
  if (LATIN_SCRIPT_LANG_SET.has(baseLang) && counts.latin / total >= 0.7) {
    const clean = stripNonProseForLangDetect(text);
    const words = clean.toLowerCase().match(/[a-z\u00c0-\u024f]+/g) || [];
    if (words.length < 4) return false;
    return detectLatinDocumentLanguage(text) === baseLang;
  }
  return false;
}

// `bergamot.js`와 `translators.js`는 같은 new Function 스코프에서 합쳐지므로
// 이 함수들을 양쪽에서 함께 쓸 수 있다.
function stripNonProseForLangDetect(text) {
  return String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\bXCODE\d+X\b/gi, " ")
    .replace(/\b[a-z]{2,3}(?:-[a-z]{2,4})?\s*(?:->|→|↔|<-|\|)\s*[a-z]{2,3}(?:-[a-z]{2,4})?\b/gi, " ")
    .replace(/\b[a-z0-9_-]+\.(?:js|mjs|cjs|ts|tsx|json|md|css|html|wasm|bin|zip|com|net|org|io|dev|local)\b/gi, " ")
    .replace(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, " ")
    .replace(/\b[a-z0-9]+_[a-z0-9_]+\b/gi, " ");
}

function countScriptCharacters(text) {
  const clean = stripNonProseForLangDetect(text);
  const counts = {
    latin: 0,
    hangul: 0,
    kana: 0,
    hanzi: 0,
    cyrillic: 0,
    arabic: 0,
    devanagari: 0,
    bengali: 0,
    tamil: 0,
    telugu: 0,
    thai: 0,
  };
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean.charCodeAt(i);
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3131 && c <= 0x318e)) {
      counts.hangul += 1;
    } else if ((c >= 0x3040 && c <= 0x309f) || (c >= 0x30a0 && c <= 0x30ff)) {
      counts.kana += 1;
    } else if (c >= 0x4e00 && c <= 0x9fff) {
      counts.hanzi += 1;
    } else if (c >= 0x0400 && c <= 0x04ff) {
      counts.cyrillic += 1;
    } else if (c >= 0x0600 && c <= 0x06ff) {
      counts.arabic += 1;
    } else if (c >= 0x0900 && c <= 0x097f) {
      counts.devanagari += 1;
    } else if (c >= 0x0980 && c <= 0x09ff) {
      counts.bengali += 1;
    } else if (c >= 0x0b80 && c <= 0x0bff) {
      counts.tamil += 1;
    } else if (c >= 0x0c00 && c <= 0x0c7f) {
      counts.telugu += 1;
    } else if (c >= 0x0e00 && c <= 0x0e7f) {
      counts.thai += 1;
    } else if (
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 0x00c0 && c <= 0x024f && c !== 0x00d7 && c !== 0x00f7)
    ) {
      counts.latin += 1;
    }
  }
  return counts;
}

const LATIN_LANG_STOPWORDS = Object.freeze({
  en: new Set([
    "the", "and", "is", "are", "to", "of", "that", "this", "with", "for",
    "from", "not", "should", "would", "will", "can", "have", "has", "was",
    "were", "been", "be", "it", "we", "they", "which", "need", "use",
    "but", "or", "if", "then", "just", "now", "when", "what", "how", "why",
    "because", "about", "into", "only", "some", "more", "here", "there",
    "their", "your", "our", "its", "let", "make", "check", "file", "line",
  ]),
  de: new Set([
    "der", "das", "und", "ist", "nicht", "ein", "eine", "einem", "einen",
    "einer", "mit", "für", "auf", "dem", "des", "sich", "auch", "werden",
    "wird", "sind", "aber", "oder", "wenn", "dass", "wir", "ich", "muss",
    "können", "diese", "dieser", "haben", "nach", "über",
  ]),
  es: new Set([
    "el", "la", "los", "las", "que", "es", "por", "para", "una", "uno",
    "como", "pero", "más", "esto", "esta", "está", "muy", "sobre", "entre",
    "también", "puede", "debe", "porque", "cuando", "donde", "hacer",
    "tiene", "están", "desde", "todo", "todos",
  ]),
  fr: new Set([
    "le", "la", "les", "des", "que", "qui", "dans", "pour", "avec", "une",
    "sur", "pas", "plus", "mais", "est", "sont", "cette", "nous", "vous",
    "comme", "tout", "faire", "être", "aussi", "peut", "aux", "donc",
    "très", "alors", "entre", "sans", "ceci",
  ]),
  it: new Set([
    "il", "lo", "la", "gli", "che", "non", "per", "una", "sono", "della",
    "delle", "degli", "anche", "come", "più", "questo", "questa", "essere",
    "può", "tutto", "nel", "nella", "sul", "quindi", "perché", "quando",
    "sempre", "molto", "dopo", "è", "dei", "dalla", "dalle", "dal", "alla",
    "alle", "nei", "nelle", "sulla", "sulle", "ogni", "così", "senza",
    "tutti", "tutte", "questi", "queste", "devo", "posso", "oppure",
    "inoltre", "prima", "poi", "mentre", "ancora",
  ]),
  pt: new Set([
    "que", "não", "para", "uma", "mais", "como", "mas", "dos", "das",
    "isso", "isto", "esta", "este", "são", "está", "também", "pode",
    "entre", "sobre", "pelo", "pela", "muito", "fazer", "quando", "precisa",
    "porque", "ainda", "depois", "agora", "você", "apenas", "sem", "já",
    "após", "então", "pois", "até", "estão", "foram", "será", "deve", "devo",
    "preciso", "aqui", "onde", "cada", "mesmo", "mesma", "outro", "outra",
    "tudo", "todos", "todas", "numa", "pelos", "pelas", "deste", "desta",
    "nesse", "nessa", "disso", "nisso", "há", "só", "vou",
  ]),
});

const LATIN_SCRIPT_LANGS = Object.freeze(["en", "de", "es", "fr", "it", "pt"]);
const LATIN_SCRIPT_LANG_SET = new Set(LATIN_SCRIPT_LANGS);

function isLatinStopwordListLine(line) {
  const words = String(line ?? "").toLowerCase().match(/[a-z\u00c0-\u024f]+/g) || [];
  if (words.length < 4) return false;
  let hits = 0;
  for (const word of words) {
    if (LATIN_SCRIPT_LANGS.some((lang) => LATIN_LANG_STOPWORDS[lang].has(word))) {
      hits += 1;
    }
  }
  return hits / words.length >= 0.8;
}

// Score one already-cleaned text against every Latin-script stopword list. bestLang is
// the strongest candidate (non-English only when it beats English); foreignScore is the
// strongest non-English score regardless of English.
function scoreLatinStopwords(cleaned) {
  const lower = cleaned.toLowerCase();
  const words = lower.match(/[a-z\u00c0-\u024f]+/g) || [];
  const pts = { en: 0, de: 0, es: 0, fr: 0, it: 0, pt: 0 };
  for (const w of words) {
    for (const lang of LATIN_SCRIPT_LANGS) {
      if (LATIN_LANG_STOPWORDS[lang].has(w)) {
        pts[lang] += 1;
      }
    }
  }

  // Distinct orthographic markers boost accuracy for European languages.
  if (/[ßäöü]/.test(lower)) pts.de += 2;
  if (/[ñ¿¡]/.test(lower)) pts.es += 2;
  if (/[ãõ]/.test(lower)) pts.pt += 2;
  if (/[œæêîôù]/.test(lower)) pts.fr += 1.5;
  if (/[ìò]/.test(lower)) pts.it += 1.5;

  let foreignLang = "de";
  let foreignScore = pts.de;
  for (const lang of ["es", "fr", "it", "pt"]) {
    if (pts[lang] > foreignScore) {
      foreignLang = lang;
      foreignScore = pts[lang];
    }
  }
  const foreignWins = foreignScore > pts.en;
  return {
    words,
    pts,
    foreignScore,
    bestLang: foreignWins ? foreignLang : "en",
    bestScore: foreignWins ? foreignScore : pts.en,
  };
}

function detectLatinSubLanguage(cleanText) {
  const cleaned = stripNonProseForLangDetect(cleanText);
  if (isLatinStopwordListLine(cleaned)) return "en";
  const { words, pts, bestLang, bestScore } = scoreLatinStopwords(cleaned);
  if (words.length < 4) return "en";
  if (bestLang === "en") return "en";
  const density = bestScore / words.length;
  // Technical prose carries many identifiers that match no stopword list, so a text with
  // almost no English evidence may be less dense than ordinary prose.
  const minDensity = pts.en <= 1 && bestScore >= 6 ? 0.08 : 0.12;
  if (bestScore >= 4 && bestScore >= pts.en * 2 + 2 && density >= minDensity) {
    return bestLang;
  }
  return "en";
}

// Vote of one prose line: its language, or "" when the line is too short or neutral to say
// anything. Such a line abstains instead of counting as English.
function classifyLatinLine(line) {
  const lang = detectLatinSubLanguage(line);
  if (lang !== "en") return lang;
  const { pts, foreignScore } = scoreLatinStopwords(stripNonProseForLangDetect(line));
  if (pts.en < 2 && foreignScore < 4) return "";
  return "en";
}

// Latin-script languages are close enough that a stray quoted phrase or language code
// can win a single line. Decide them per document instead: a non-English Latin language
// must win both whole-document scoring and a majority of the lines that voted.
function detectLatinDocumentLanguage(text) {
  const cleaned = stripNonProseForLangDetect(text);
  const votes = { en: 0, de: 0, es: 0, fr: 0, it: 0, pt: 0 };
  const proseLines = [];
  let decided = 0;
  for (const rawLine of cleaned.split(/\r?\n+/)) {
    const line = rawLine.trim();
    if (line.length < 10 || isLatinStopwordListLine(line)) continue;
    const words = line.toLowerCase().match(/[a-z\u00c0-\u024f]+/g) || [];
    if (words.length < 4) continue;
    proseLines.push(line);
    const vote = classifyLatinLine(line);
    if (!vote) continue;
    votes[vote] += 1;
    decided += 1;
  }
  if (proseLines.length === 0) return "en";
  const wholeWinner = detectLatinSubLanguage(proseLines.join(" "));
  if (wholeWinner === "en") return "en";
  return (decided > 0 ? votes[wholeWinner] * 2 > decided : true) ? wholeWinner : "en";
}

function detectTextLanguage(text) {
  const clean = stripNonProseForLangDetect(text);
  const counts = countScriptCharacters(clean);
  const total = Object.keys(counts).reduce((sum, key) => sum + counts[key], 0);
  if (total === 0) {
    return { lang: "en", total: 0, confidence: 0, mixed: false, scores: {} };
  }
  const ratio = (value) => value / total;
  // Brief Japanese kana quote inside Chinese Hanzi prose (e.g. a single particle) must not flip zh->ja.
  const isMinorKanaQuoteInHanzi =
    counts.hanzi > 0 &&
    counts.kana > 0 &&
    counts.kana < 4 &&
    counts.kana / (counts.kana + counts.hanzi) < 0.08;
  const scores = {
    en: ratio(counts.latin),
    ko: ratio(counts.hangul),
    ja:
      counts.kana > 0
        ? isMinorKanaQuoteInHanzi
          ? ratio(counts.kana)
          : ratio(counts.kana + counts.hanzi)
        : 0,
    zh: counts.kana === 0 || isMinorKanaQuoteInHanzi ? ratio(counts.hanzi) : 0,
    ru: ratio(counts.cyrillic),
    ar: ratio(counts.arabic),
    hi: ratio(counts.devanagari),
    bn: ratio(counts.bengali),
    ta: ratio(counts.tamil),
    te: ratio(counts.telugu),
    th: ratio(counts.thai),
  };
  const ranked = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
  let lang = ranked[0];
  const confidence = scores[lang];
  const secondary = ranked[1];
  const mixed = Boolean(secondary) && scores[secondary] >= 0.15 && confidence < 0.85;
  if (lang === "en") {
    lang = detectLatinSubLanguage(clean);
  }
  return {
    lang,
    total,
    confidence,
    mixed,
    secondaryLang: secondary || "",
    secondaryRatio: secondary ? scores[secondary] : 0,
    scores,
  };
}

function toMyMemoryLangCode(lang, targetLang) {
  const code = String(lang || "en").toLowerCase();
  const target = String(targetLang || "").toLowerCase();
  if (code === "zh") return target.startsWith("zh-tw") || target.startsWith("zh-hant") ? "zh-TW" : "zh-CN";
  return code;
}

function splitLongPieceClient(piece, maxChars) {
  if (piece.length <= maxChars) return [{ chunk: piece, sepAfter: "" }];
  const segments = [];
  let cursor = 0;
  while (cursor < piece.length) {
    if (piece.length - cursor <= maxChars) {
      segments.push({ chunk: piece.slice(cursor), sepAfter: "" });
      break;
    }
    const slice = piece.slice(cursor, cursor + maxChars);
    let splitAt = -1;
    const lastNewline = slice.lastIndexOf("\n");
    if (lastNewline >= Math.floor(maxChars * 0.4)) {
      splitAt = lastNewline;
    } else {
      const sentenceMatches = [...slice.matchAll(/[.!?]\s+/g)];
      const lastSentence = sentenceMatches.at(-1);
      if (lastSentence && lastSentence.index >= Math.floor(maxChars * 0.4)) {
        splitAt = lastSentence.index + 1;
      } else {
        const lastSpace = slice.lastIndexOf(" ");
        if (lastSpace >= Math.floor(maxChars * 0.4)) {
          splitAt = lastSpace;
        }
      }
    }
    if (splitAt <= 0) {
      segments.push({ chunk: slice, sepAfter: "" });
      cursor += maxChars;
    } else {
      const sepStart = cursor + splitAt;
      const sepMatch = piece.slice(sepStart).match(/^(\s+)/);
      const sep = sepMatch ? sepMatch[1] : "";
      segments.push({
        chunk: piece.slice(cursor, sepStart),
        sepAfter: sep,
      });
      cursor = sepStart + sep.length;
    }
  }
  return segments;
}

function splitTextSegmentsClient(text, maxChars = 420) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];
  if (input.length <= maxChars) return [{ chunk: input, sepAfter: "" }];

  const parts = input.split(/(\n{2,})/);
  const tokens = [];
  for (let i = 0; i < parts.length; i += 2) {
    tokens.push({ text: parts[i] ?? "", sep: parts[i + 1] ?? "" });
  }

  const out = [];
  let current = "";
  for (const token of tokens) {
    if (!token.text && !token.sep) continue;
    if (token.text.length > maxChars) {
      if (current) {
        out.push({ chunk: current, sepAfter: "\n\n" });
        current = "";
      }
      const sub = splitLongPieceClient(token.text, maxChars);
      for (let j = 0; j < sub.length; j += 1) {
        const isLast = j === sub.length - 1;
        out.push({
          chunk: sub[j].chunk,
          sepAfter: isLast ? token.sep : sub[j].sepAfter,
        });
      }
      continue;
    }
    const candidate = current ? `${current}\n\n${token.text}` : token.text;
    if (candidate.length > maxChars && current) {
      out.push({ chunk: current, sepAfter: "\n\n" });
      current = token.text;
    } else {
      current = candidate;
    }
  }
  if (current) {
    out.push({ chunk: current, sepAfter: "" });
  }
  return out;
}

function detectMyMemorySourceLangClient(text, targetLang) {
  const info = detectTextLanguage(text);
  if (info.total < 8 || info.confidence < 0.3) return "autodetect";
  const lang = LATIN_SCRIPT_LANG_SET.has(info.lang)
    ? detectLatinDocumentLanguage(text)
    : info.lang;
  return toMyMemoryLangCode(lang, targetLang);
}

function isBlockedAddressHostClient(hostname) {
  const h = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "0.0.0.0" || h === "::") return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
  return false;
}

function assertHttpUrlClient(rawUrl, label = "endpointUrl") {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error(`${label} is required.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http or https.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain credentials.`);
  }
  if (isBlockedAddressHostClient(parsed.hostname)) {
    throw new Error(`${label} cannot target link-local or unspecified addresses.`);
  }
  return parsed;
}

function resolveOpenAiChatUrl(rawUrl, label = "endpointUrl") {
  const parsed = assertHttpUrlClient(rawUrl, label);
  const p = parsed.pathname.replace(/\/+$/, "");
  if (!p || p === "/") {
    parsed.pathname = "/v1/chat/completions";
  } else if (/\/v1$/i.test(p)) {
    parsed.pathname = `${p}/chat/completions`;
  }
  return parsed;
}

function resolveOpenAiModelsUrl(rawUrl) {
  const parsed = assertHttpUrlClient(rawUrl, "endpointUrl");
  const p = parsed.pathname.replace(/\/+$/, "");
  if (!p || p === "/") {
    parsed.pathname = "/v1/models";
  } else if (/\/chat\/completions$/i.test(p)) {
    parsed.pathname = p.replace(/\/chat\/completions$/i, "/models");
  } else if (/\/v1$/i.test(p)) {
    parsed.pathname = `${p}/models`;
  } else {
    parsed.pathname = `${p}/models`;
  }
  return parsed.toString();
}

function extractOpenAiContentClient(data) {
  const content = data?.choices?.[0]?.message?.content;
  let text = "";
  if (typeof content === "string") {
    text = content.trim();
  } else if (Array.isArray(content)) {
    text = content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return text.replace(/^<think>[\s\S]*?<\/think>\s*/i, "").trim();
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
    throw new Error("fetch is unavailable for direct MyMemory translation.");
  }
  const targetLang = settings.targetLang;
  const srcLang = detectMyMemorySourceLangClient(text, targetLang);
  const langpair = `${srcLang}|${targetLang}`;
  const segments = splitTextSegmentsClient(text, 420);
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
      throw new Error(`MyMemory returned HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data?.quotaFinished === true) {
      throw new Error(
        "MyMemory daily free quota finished. Switch engine to OpenAI-compatible (Ollama/OpenAI) in settings.",
      );
    }
    if (Number(data?.responseStatus) !== 200) {
      throw new Error(
        typeof data?.responseDetails === "string" && data.responseDetails.trim()
          ? `MyMemory error: ${data.responseDetails.trim()}`
          : `MyMemory returned status ${data?.responseStatus ?? "unknown"}`,
      );
    }
    const translatedChunk = data?.responseData?.translatedText;
    if (typeof translatedChunk !== "string" || !translatedChunk.trim()) {
      throw new Error("MyMemory returned an empty translation.");
    }
    out.push(translatedChunk + seg.sepAfter);
  }
  return out.join("");
}

function stripThinkPrefix(raw) {
  const str = typeof raw === "string" ? raw : "";
  if (/^\s*<think>/i.test(str)) {
    const endMatch = str.match(/<\/think>\s*/i);
    if (!endMatch) return "";
    return str.slice(endMatch.index + endMatch[0].length).trimStart();
  }
  return str.replace(/^<think>[\s\S]*?<\/think>\s*/i, "");
}

function extractOpenAiDeltaText(chunk) {
  const delta = chunk?.choices?.[0]?.delta?.content;
  if (typeof delta === "string") return delta;
  if (Array.isArray(delta)) {
    return delta
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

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
    throw new Error("fetch is unavailable for direct OpenAI-compatible translation.");
  }
  const parsedUrl = resolveOpenAiChatUrl(settings.endpointUrl, "endpointUrl");
  const model = typeof settings.model === "string" ? settings.model.trim() : "";
  if (!model) {
    throw new Error("model is required for openai-compatible engine.");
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
          throw new Error(
            `Blocked by browser Mixed Content policy for plain HTTP (${parsedUrl.origin}). ` +
              `Use an HTTPS URL (e.g. via tailscale serve) or ensure the t3x-server backend is active.`,
          );
        }
        if (isLocalHostname(parsedUrl.hostname)) {
          throw new Error(
            `Could not reach ${parsedUrl.origin} (server offline or blocked by CORS). ` +
              `Make sure the local server is running and allows CORS (for Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:*).`,
          );
        }
        throw new Error(
          `Could not reach ${parsedUrl.origin} (network error or blocked by browser CORS).`,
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
    throw new Error(
      `Local server ${parsedUrl.origin} rejected the browser request (HTTP 403). ` +
        `For Ollama, set OLLAMA_ORIGINS=t3code://app,http://127.0.0.1:* and restart Ollama.`,
    );
  }
  if (!res.ok) {
    throw new Error(`OpenAI-compatible endpoint returned HTTP ${res.status}`);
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
      throw new Error("OpenAI-compatible endpoint returned empty stream.");
    }
    return streamed;
  }

  const data = await res.json();
  const translated = extractOpenAiContentClient(data);
  if (!translated) {
    throw new Error("OpenAI-compatible endpoint returned empty content.");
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
  let cacheGeneration = 0;
  const bergamot =
    bergamotManager ||
    (typeof createBergamotManager === "function" ? createBergamotManager() : null);

  function makeCacheKey(text, settings) {
    const usesEndpoint =
      settings.engine === "openai-compatible" ||
      settings.fallbackEngine === "openai-compatible";
    const endpointKey = usesEndpoint ? settings.endpointUrl : "";
    const modelKey = usesEndpoint ? settings.model : "";
    return [
      settings.engine,
      settings.fallbackEngine,
      settings.targetLang,
      endpointKey,
      modelKey,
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
        throw new Error(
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
            throw new Error("Translation server returned an invalid response.");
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

    throw new Error(`Translation engine '${adapter.id}' is unavailable in this runtime.`);
  }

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

function parseProbeModels(probe, data) {
  if (probe.kind === "ollama") {
    const list = Array.isArray(data?.models) ? data.models : [];
    return list
      .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
      .filter(Boolean);
  }
  const list = Array.isArray(data?.data) ? data.data : [];
  return list
    .filter((item) => item?.meta?.llamaswap?.type !== "alias")
    .map((item) => (typeof item?.id === "string" ? item.id.trim() : ""))
    .filter(Boolean);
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
    };
  }

  const probes = [];
  const diagnostics = [];
  const trimmedCustom =
    typeof customEndpointUrl === "string" ? customEndpointUrl.trim() : "";

  if (trimmedCustom) {
    try {
      const chatUrl = resolveOpenAiChatUrl(trimmedCustom, "endpointUrl");
      const modelsUrl = resolveOpenAiModelsUrl(trimmedCustom);
      const exists = LOCAL_MODEL_PROBES.some(
        (p) => p.endpointUrl.toLowerCase() === chatUrl.toString().toLowerCase(),
      );
      if (!exists) {
        probes.push({
          engine: chatUrl.host,
          probeUrl: modelsUrl,
          endpointUrl: chatUrl.toString(),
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

function createStreamSession(translationClient) {
  let lockedPrefix = "";
  let chunks = [];
  let settingsSig = "";
  let lastUsedEngine = "";
  let lastUsedFallback = false;

  function makeSig(settings) {
    const s = normalizeSettings(settings);
    return `${s.engine}|${s.fallbackEngine}|${s.targetLang}|${s.endpointUrl}|${s.model}`;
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
