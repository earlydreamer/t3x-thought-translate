// Shared pure utilities for t3x-thought-translate (client & server).
// Loaded first inside `new Function("host", ...)` for web entries and synced into server.mjs.
// Do NOT use ES module import/export syntax here.

// Build a standard Error instance with a stable machine-readable code.
// UI and CLI presentation layers map error.code to user-facing locale strings.
function createCodedError(Ctor, code, message, extra = null) {
  const err = new Ctor(message);
  err.code = code;
  if (extra && typeof extra === "object") {
    Object.assign(err, extra);
  }
  return err;
}

const VALID_TARGET_LANGS = new Set([
  "ko", "en", "ja", "zh-CN", "zh-TW", "es", "fr", "de", "it", "pt", "ru", "pl",
  "uk", "tr", "vi", "th", "id", "ar", "fa", "hi", "bn", "mr", "ta", "te", "ur",
]);

function isValidTargetLang(targetLang) {
  return typeof targetLang === "string" && VALID_TARGET_LANGS.has(targetLang.trim());
}

// Security: reject link-local and unspecified hosts to prevent SSRF metadata probes (SSRF·링크로컬 메타데이터 주소 차단)
function isBlockedAddressHost(hostname) {
  const h = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "");
  if (!h) return true;
  if (
    h === "::" ||
    h === "fd00:ec2::254" ||
    /^0(?:\.\d{1,3}){3}$/.test(h) ||
    /^64:ff9b(?::1)?::(?:[0-9a-f]{1,4})?$/.test(h)
  ) {
    return true;
  }
  if (/^169\.254\./.test(h)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
  const v4DottedMatch = h.match(
    /^(?:::ffff:(?:0:)?|(?:0+:){5}ffff:|(?:0+:){4}ffff:0:|64:ff9b(?::1)?::|::)(\d{1,3}(?:\.\d{1,3}){3})$/,
  );
  if (v4DottedMatch) {
    return isBlockedAddressHost(v4DottedMatch[1]);
  }
  const v4HexMatch = h.match(
    /^(?:::ffff:(?:0:)?|(?:0+:){5}ffff:|(?:0+:){4}ffff:0:|64:ff9b(?::1)?::|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
  );
  if (v4HexMatch) {
    const hi = parseInt(v4HexMatch[1], 16);
    const lo = parseInt(v4HexMatch[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedAddressHost(ipv4);
  }
  return false;
}

// Security: validate endpoint URL scheme, forbid embedded credentials, and enforce host guardrails (URL 스킴·자격 증명·호스트 검증)
function assertHttpUrl(rawUrl, label = "endpointUrl") {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw createCodedError(TypeError, "ERR_INVALID_ARG_VALUE", `${label} is required.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (cause) {
    throw createCodedError(TypeError, "ERR_INVALID_URL", `${label} is not a valid URL.`, { cause });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw createCodedError(RangeError, "ERR_INVALID_URL_SCHEME", `${label} must use http or https.`);
  }
  if (parsed.username || parsed.password) {
    throw createCodedError(RangeError, "ERR_URL_CREDENTIALS_FORBIDDEN", `${label} must not contain credentials.`);
  }
  if (isBlockedAddressHost(parsed.hostname)) {
    throw createCodedError(
      RangeError,
      "ERR_URL_HOST_FORBIDDEN",
      `${label} cannot target link-local or unspecified addresses.`,
    );
  }
  return parsed.toString();
}

const MIN_LOCAL_LLM_CONCURRENCY = 1;
const MAX_LOCAL_LLM_CONCURRENCY = 16;
const DEFAULT_LOCAL_LLM_CONCURRENCY = 2;

function clampLocalLlmConcurrency(
  value,
  fallback = DEFAULT_LOCAL_LLM_CONCURRENCY,
) {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(num)) {
    return fallback;
  }
  const truncated = Math.trunc(num);
  if (truncated < MIN_LOCAL_LLM_CONCURRENCY) return MIN_LOCAL_LLM_CONCURRENCY;
  if (truncated > MAX_LOCAL_LLM_CONCURRENCY) return MAX_LOCAL_LLM_CONCURRENCY;
  return truncated;
}

function parsePositiveSlotCount(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return clampLocalLlmConcurrency(value, 1);
  }
  return null;
}

function resolveServerOriginUrl(rawUrl) {
  const normalized = assertHttpUrl(rawUrl, "endpointUrl");
  return new URL(normalized).origin;
}

function resolveOpenAiChatUrl(rawUrl, label = "endpointUrl") {
  const normalized = assertHttpUrl(rawUrl, label);
  const parsed = new URL(normalized);
  const p = parsed.pathname.replace(/\/+$/, "");
  if (!p || p === "/") {
    parsed.pathname = "/v1/chat/completions";
  } else if (/\/v1$/i.test(p)) {
    parsed.pathname = `${p}/chat/completions`;
  }
  return parsed.toString();
}

function resolveOpenAiModelsUrl(rawUrl) {
  const parsed = new URL(assertHttpUrl(rawUrl, "endpointUrl"));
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

function extractOpenAiContent(data) {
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

function parseProbeModelEntries(probe, data) {
  const kind = probe?.kind || "openai";
  if (kind === "ollama") {
    const list = Array.isArray(data?.models) ? data.models : [];
    return list
      .map((item) => ({
        model: typeof item?.name === "string" ? item.name.trim() : "",
        quantization: "",
      }))
      .filter((entry) => Boolean(entry.model));
  }
  if (kind === "lmstudio-v1") {
    const list = Array.isArray(data?.models) ? data.models : [];
    return list
      .filter((item) => !/^(?:embed|decision)/i.test(String(item?.type ?? "")))
      .map((item) => {
        const variantMatch =
          typeof item?.selected_variant === "string"
            ? item.selected_variant.trim().match(/@([a-z0-9_]+)/i)
            : null;
        const quantization = (
          variantMatch?.[1] ||
          (typeof item?.quantization?.name === "string"
            ? item.quantization.name.trim()
            : "")
        ).trim();
        const loadedInstances = Array.isArray(item?.loaded_instances)
          ? item.loaded_instances.filter((inst) => inst && typeof inst === "object")
          : [];
        let firstValidParallel = null;
        for (const inst of loadedInstances) {
          const parallel = parsePositiveSlotCount(inst?.config?.parallel);
          if (parallel !== null) {
            firstValidParallel = parallel;
            break;
          }
        }
        return {
          model: typeof item?.key === "string" ? item.key.trim() : "",
          quantization,
          ...(loadedInstances.length > 0 ? { loaded: true } : {}),
          ...(firstValidParallel ? { parallelSlots: firstValidParallel } : {}),
        };
      })
      .filter((entry) => Boolean(entry.model));
  }
  if (kind === "lmstudio-v0") {
    const list = Array.isArray(data?.data) ? data.data : [];
    return list
      .filter((item) => !/^(?:embed|decision)/i.test(String(item?.type ?? "")))
      .map((item) => ({
        model: typeof item?.id === "string" ? item.id.trim() : "",
        quantization:
          typeof item?.quantization === "string"
            ? item.quantization.trim()
            : "",
      }))
      .filter((entry) => Boolean(entry.model));
  }
  const list = Array.isArray(data?.data) ? data.data : [];
  return list
    .filter(
      (item) =>
        item?.meta?.llamaswap?.type !== "alias" &&
        !/^(?:embed|decision)/i.test(String(item?.type ?? "")),
    )
    .map((item) => ({
      model: typeof item?.id === "string" ? item.id.trim() : "",
      quantization: "",
    }))
    .filter((entry) => Boolean(entry.model));
}

function parseProbeModels(probe, data) {
  return parseProbeModelEntries(probe, data).map((entry) => entry.model);
}

function splitLongPiece(piece, maxChars) {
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
      const sentenceMatches = [...slice.matchAll(/[.!?]\s+|[。！？]\s*/g)];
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

function splitTextSegments(text, maxChars = 1800) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];
  if (input.length <= maxChars) return [{ chunk: input, sepAfter: "" }];

  const parts = input.split(/((?:\r?\n){2,})/);
  const tokens = [];
  for (let i = 0; i < parts.length; i += 2) {
    tokens.push({
      text: parts[i] ?? "",
      sep: parts[i + 1] ?? "",
    });
  }

  const out = [];
  let current = "";
  let pendingSep = "";
  let hasCurrent = false;

  for (const token of tokens) {
    if (!token.text && !token.sep) continue;

    if (token.text.length > maxChars) {
      if (hasCurrent) {
        out.push({ chunk: current, sepAfter: pendingSep });
        current = "";
        pendingSep = "";
        hasCurrent = false;
      }
      const sub = splitLongPiece(token.text, maxChars);
      for (let j = 0; j < sub.length; j += 1) {
        const isLast = j === sub.length - 1;
        out.push({
          chunk: sub[j].chunk,
          sepAfter: isLast ? token.sep : sub[j].sepAfter,
        });
      }
      continue;
    }

    if (!hasCurrent) {
      current = token.text;
      pendingSep = token.sep;
      hasCurrent = true;
    } else {
      const candidate = current + pendingSep + token.text;
      if (candidate.length > maxChars) {
        out.push({ chunk: current, sepAfter: pendingSep });
        current = token.text;
        pendingSep = token.sep;
      } else {
        current = candidate;
        pendingSep = token.sep;
      }
    }
  }

  if (hasCurrent) {
    out.push({ chunk: current, sepAfter: pendingSep });
  }

  return out;
}

function splitTextChunks(text, maxChars = 1800) {
  return splitTextSegments(text, maxChars).map((s) => s.chunk);
}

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
  const enDensity = pts.en / words.length;
  // Scale English tolerance with document length so long European-language technical
  // prose with a few English terms does not fall back to "en" (장문 유럽어 기술 문서 오판 방지).
  const minDensity =
    (pts.en <= 1 || (enDensity <= 0.02 && bestScore >= pts.en * 4)) &&
    bestScore >= 6
      ? 0.08
      : 0.12;
  if (bestScore >= 4 && bestScore >= pts.en * 2 + 2 && density >= minDensity) {
    return bestLang;
  }
  return "en";
}

// Abstain on short neutral lines without English anchors so sparse technical bullets
// do not outvote authentic foreign paragraphs (짧은 중립 줄 기권으로 라틴 유럽어 오판 방지).
function classifyLatinLine(line) {
  const lang = detectLatinSubLanguage(line);
  if (lang !== "en") return lang;
  const { pts, foreignScore } = scoreLatinStopwords(stripNonProseForLangDetect(line));
  // A line with zero English stopwords must never vote "en" (영어 불용어 0개 줄의 영어 투표 차단).
  if (pts.en < 2 && (foreignScore < 4 || pts.en === 0)) return "";
  return "en";
}

// Vote across prose lines rather than averaging raw scores so mixed technical headings
// do not drag Spanish/Italian/Portuguese reasoning back to English (문단 단위 다수결로 라틴 문서 판정).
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
  // Brief Japanese kana quote inside Chinese Hanzi prose must not flip zh->ja (한자 문맥 내 짧은 가나 인용 오판 방지).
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

function detectMyMemorySourceLang(text, targetLang) {
  const info = detectTextLanguage(text);
  if (info.total < 8 || info.confidence < 0.3) return "autodetect";
  const lang = LATIN_SCRIPT_LANG_SET.has(info.lang)
    ? detectLatinDocumentLanguage(text)
    : info.lang;
  return toMyMemoryLangCode(lang, targetLang);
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

const LOCAL_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const LOCAL_OLLAMA_CHAT_URL = "http://127.0.0.1:11434/v1/chat/completions";
const LOCAL_LM_STUDIO_BASE_URL = "http://127.0.0.1:1234";
const LOCAL_LM_STUDIO_CHAT_URL = "http://127.0.0.1:1234/v1/chat/completions";

const PLAMO3_TARGET_LANGS = Object.freeze([
  "ar", "bn", "de", "en", "es", "fa", "fr", "hi", "id", "it", "ja",
  "ko", "mr", "pl", "ru", "ta", "te", "th", "ur", "vi", "zh-CN", "zh-TW",
]);

const LOCAL_LLM_TARGET_ENGLISH_NAMES = Object.freeze({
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

// Allowlist of lightweight local translation models for one-click Ollama/LM Studio install
// (로컬 Ollama·LM Studio 원클릭 내려받기용 경량 번역 모델 허용 목록).
const RECOMMENDED_OLLAMA_MODELS = Object.freeze([
  Object.freeze({
    id: "plamo-3-translate-0.8b-q4",
    ollamaModel: "hf.co/pfnet/plamo-3-translate-0.8b-GGUF:Q4_K_M",
    lmStudioModel: "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF",
    lmStudioQuantization: "Q4_K_M",
    lmStudioCliModel: "pfnet/plamo-3-translate-0.8b-GGUF@Q4_K_M",
    lmStudioKeyHints: Object.freeze(["plamo-3-translate-0.8b"]),
    family: "plamo3",
    name: "PLaMo 3 Translate 0.8B (Q4_K_M)",
    sizeBytes: 573_126_848,
    recommended: true,
    license: "PLaMo Community License",
    licenseNoteKo: "개인·비상업 무료 (연매출 10억 엔 이하 상업 이용 시 사전 등록 무료)",
    licenseNoteEn: "Free for personal/non-commercial use (free commercial use <= 1B JPY with registration)",
    supportedTargets: PLAMO3_TARGET_LANGS,
  }),
  Object.freeze({
    id: "plamo-3-translate-0.8b-q3",
    ollamaModel: "hf.co/pfnet/plamo-3-translate-0.8b-GGUF:Q3_K_M",
    lmStudioModel: "https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF",
    lmStudioQuantization: "Q3_K_M",
    lmStudioCliModel: "pfnet/plamo-3-translate-0.8b-GGUF@Q3_K_M",
    lmStudioKeyHints: Object.freeze(["plamo-3-translate-0.8b"]),
    family: "plamo3",
    name: "PLaMo 3 Translate 0.8B (Q3_K_M · Ultra-light)",
    sizeBytes: 486_385_856,
    recommended: false,
    license: "PLaMo Community License",
    licenseNoteKo: "개인·비상업 무료 (연매출 10억 엔 이하 상업 이용 시 사전 등록 무료)",
    licenseNoteEn: "Free for personal/non-commercial use (free commercial use <= 1B JPY with registration)",
    supportedTargets: PLAMO3_TARGET_LANGS,
  }),
  Object.freeze({
    id: "hy-mt3-1.8b-q4",
    ollamaModel: "hf.co/tencent/Hy-MT3-1.8B-GGUF:Q4_K_M",
    lmStudioModel: "https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF",
    lmStudioQuantization: "Q4_K_M",
    lmStudioCliModel: "tencent/Hy-MT3-1.8B-GGUF@Q4_K_M",
    lmStudioKeyHints: Object.freeze(["hy-mt3-1.8b"]),
    family: "hymt3",
    name: "Hy-MT3 1.8B (Q4_K_M · Apache-2.0)",
    sizeBytes: 1_348_432_160,
    recommended: false,
    license: "Apache-2.0",
    licenseNoteKo: "Apache-2.0 (상업적 이용 포함 자유)",
    licenseNoteEn: "Apache-2.0 (permissive open-source license)",
    supportedTargets: Object.freeze([...VALID_TARGET_LANGS]),
  }),
]);
const RECOMMENDED_LOCAL_MODELS = RECOMMENDED_OLLAMA_MODELS;

function matchesRecommendedLmStudioModel(spec, modelKey, quantization = "") {
  if (!spec || !Array.isArray(spec.lmStudioKeyHints)) return false;
  const key = typeof modelKey === "string" ? modelKey.trim().toLowerCase() : "";
  if (!key) return false;
  if (!spec.lmStudioKeyHints.some((hint) => key.includes(hint))) {
    return false;
  }
  const suffixMatch = key.match(/@([a-z0-9_]+)/i);
  const detectedQuant = String(quantization || suffixMatch?.[1] || "")
    .trim()
    .toLowerCase();
  const expectedQuant = String(spec.lmStudioQuantization || "")
    .trim()
    .toLowerCase();
  if (detectedQuant) {
    return expectedQuant ? detectedQuant === expectedQuant : false;
  }
  const familyCount = RECOMMENDED_LOCAL_MODELS.filter(
    (m) => m.family === spec.family,
  ).length;
  return Boolean(spec.recommended) || familyCount <= 1;
}

function getRecommendedOllamaModel(idOrModelName) {
  const key = typeof idOrModelName === "string" ? idOrModelName.trim().toLowerCase() : "";
  if (!key) return null;
  return (
    RECOMMENDED_OLLAMA_MODELS.find(
      (m) => m.id.toLowerCase() === key || m.ollamaModel.toLowerCase() === key,
    ) || null
  );
}

function getDefaultRecommendedModelForTarget(targetLang) {
  const key = typeof targetLang === "string" ? targetLang.trim() : "";
  if (key) {
    const matched = RECOMMENDED_LOCAL_MODELS.find(
      (m) => Array.isArray(m.supportedTargets) && m.supportedTargets.includes(key),
    );
    if (matched) return matched;
  }
  return RECOMMENDED_LOCAL_MODELS[0];
}

function toPlamoLangCode(targetLang) {
  const raw = String(targetLang || "").trim();
  const lower = raw.toLowerCase();
  if (lower === "zh-cn" || lower === "zh-hans" || lower === "zh") return "zh-hans";
  if (lower === "zh-tw" || lower === "zh-hant" || lower === "zh-hk" || lower === "zh-mo") {
    return "zh-hant";
  }
  return lower.split("-")[0] || "ko";
}

function detectTranslationModelFamily(modelName) {
  const raw = typeof modelName === "string" ? modelName.trim() : "";
  if (!raw) return "generic";
  if (/plamo[-_.\s]?3[-_.\s]?translate|plamo3[-_.\s]?translate/i.test(raw)) {
    return "plamo3";
  }
  if (/hy[-_.\s]?mt(?:[-_.\s]?(?:1\.5|2|3))?(?:$|[-_.\s@:/])|hunyuan[-_.\s]?mt/i.test(raw)) {
    return "hymt3";
  }
  return "generic";
}

function isOllamaEndpointUrl(rawUrl) {
  try {
    const parsed = new URL(assertHttpUrl(rawUrl, "endpointUrl"));
    return parsed.port === "11434" || /^\/api\/(?:chat|generate)\b/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function resolveOllamaApiUrl(rawEndpointUrl, apiPath) {
  const parsed = new URL(assertHttpUrl(rawEndpointUrl, "endpointUrl"));
  return `${parsed.origin}${apiPath}`;
}

function cleanLocalLlmOutput(rawText, family = "generic", { trim = true } = {}) {
  let out = typeof rawText === "string" ? rawText : String(rawText ?? "");
  if (family === "hymt3") {
    out = out
      .replace(/<｜hy_place▁holder▁no▁2｜>[\s\S]*$/g, "")
      .replace(/<｜hy_place▁holder▁no▁8｜>[\s\S]*$/g, "")
      .replace(/<｜hy_(?:begin▁of▁sentence|User|Assistant|place▁holder▁no▁3)｜>/g, "");
  } else if (family === "plamo3") {
    out = out.replace(/<\|plamo:(?:op|tag|bos|eos|pad)\|>/g, "");
  }
  const stripped = stripThinkPrefix(out);
  return trim ? stripped.trim() : stripped;
}

// Auto-apply official translation prompts when a dedicated translation model (PLaMo 3 / Hy-MT3) is selected
// (전용 번역 모델 감지 시 공식 프롬프트 및 Ollama Hy-MT3 raw 우회 페이로드 자동 적용).
function buildOpenAiTranslationPayload(
  modelName,
  text,
  targetLang,
  { endpointUrl = "", stream = false } = {},
) {
  const model = typeof modelName === "string" ? modelName.trim() : "";
  const input = typeof text === "string" ? text : String(text ?? "");
  const chatUrl = endpointUrl ? resolveOpenAiChatUrl(endpointUrl, "endpointUrl") : "";
  const family = detectTranslationModelFamily(model);

  if (family === "plamo3") {
    const safeInput = input.replace(/<\|plamo:/g, "<\\|plamo:");
    const plamoLang = toPlamoLangCode(targetLang);
    return {
      family: "plamo3",
      protocol: "openai-chat",
      url: chatUrl,
      tryThinkingSuppress: false,
      body: {
        model,
        temperature: 0,
        ...(stream ? { stream: true } : {}),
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
      },
    };
  }

  if (family === "hymt3") {
    const key = String(targetLang || "").trim();
    const targetName = LOCAL_LLM_TARGET_ENGLISH_NAMES[key] || key || "Korean";
    const safeInput = input.replace(/<｜hy_/g, "<\\｜hy_");
    const userPrompt =
      `Translate the following text into ${targetName}. ` +
      `Note that you should only output the translated result without any additional explanation:\n\n` +
      safeInput;
    const stopTokens = ["<｜hy_place▁holder▁no▁2｜>", "<｜hy_place▁holder▁no▁8｜>"];
    const chatBody = {
      model,
      temperature: 0.1,
      top_p: 0.6,
      stop: stopTokens,
      ...(stream ? { stream: true } : {}),
      messages: [
        {
          role: "user",
          content: userPrompt,
        },
      ],
    };

    if (endpointUrl && isOllamaEndpointUrl(endpointUrl)) {
      // Bypass Ollama's broken Go template for Hy-MT3 GGUF by sending raw template tokens to /api/generate.
      return {
        family: "hymt3",
        protocol: "ollama-generate-raw",
        url: resolveOllamaApiUrl(endpointUrl, "/api/generate"),
        fallbackChatUrl: chatUrl,
        fallbackChatBody: chatBody,
        tryThinkingSuppress: false,
        body: {
          model,
          prompt: `<｜hy_begin▁of▁sentence｜><｜hy_User｜>${userPrompt}<｜hy_Assistant｜>`,
          raw: true,
          stream: Boolean(stream),
          options: {
            temperature: 0.1,
            top_p: 0.6,
            top_k: 20,
            repeat_penalty: 1.05,
            stop: stopTokens,
          },
        },
      };
    }

    return {
      family: "hymt3",
      protocol: "openai-chat",
      url: chatUrl,
      tryThinkingSuppress: false,
      body: chatBody,
    };
  }

  return {
    family: "generic",
    protocol: "openai-chat",
    url: chatUrl,
    tryThinkingSuppress: true,
    body: {
      model,
      temperature: 0.1,
      ...(stream ? { stream: true } : {}),
      messages: [
        {
          role: "system",
          content:
            `Translate the following reasoning/thought text into ${targetLang}. ` +
            `Preserve file paths, CLI commands, code identifiers, error messages, and Markdown formatting verbatim. ` +
            `Output only the translated text with no extra commentary.`,
        },
        {
          role: "user",
          content: input,
        },
      ],
    },
  };
}

// Extract parallel prediction slots explicitly exposed by LM Studio /api/v1/models
// (LM Studio /api/v1/models가 명시한 loaded_instances[].config.parallel 슬롯 수 추출).
function extractLmStudioParallelSlots(data, targetModel = "") {
  if (!data || !Array.isArray(data.models)) {
    return {
      slots: null,
      source: null,
      loadedModel: "",
      loadedCount: 0,
      matchedLoadedModel: false,
    };
  }
  const instances = [];
  for (const modelItem of data.models) {
    if (!modelItem || typeof modelItem !== "object") continue;
    const modelKey = typeof modelItem.key === "string" ? modelItem.key.trim() : "";
    const loadedList = Array.isArray(modelItem.loaded_instances)
      ? modelItem.loaded_instances
      : [];
    for (const inst of loadedList) {
      if (!inst || typeof inst !== "object") continue;
      const instanceId = typeof inst.id === "string" ? inst.id.trim() : "";
      const parallel = parsePositiveSlotCount(inst?.config?.parallel);
      instances.push({
        modelKey,
        instanceId,
        parallel,
      });
    }
  }

  const loadedCount = instances.length;
  if (loadedCount === 0) {
    return {
      slots: null,
      source: null,
      loadedModel: "",
      loadedCount: 0,
      matchedLoadedModel: false,
    };
  }

  const rawTarget = typeof targetModel === "string" ? targetModel.trim() : "";
  if (rawTarget) {
    const targetLower = rawTarget.toLowerCase();
    const targetBase = targetLower.replace(/@[^@]+$/, "");
    const matched =
      instances.find((inst) => inst.instanceId.toLowerCase() === targetLower) ||
      instances.find((inst) => inst.modelKey.toLowerCase() === targetLower) ||
      instances.find(
        (inst) =>
          inst.instanceId.toLowerCase().replace(/@[^@]+$/, "") === targetBase ||
          inst.modelKey.toLowerCase().replace(/@[^@]+$/, "") === targetBase,
      );
    if (!matched) {
      return {
        slots: null,
        source: null,
        loadedModel: "",
        loadedCount,
        matchedLoadedModel: false,
      };
    }
    return {
      slots: matched.parallel,
      source: matched.parallel ? "lmstudio-v1" : null,
      loadedModel: matched.instanceId || matched.modelKey,
      loadedCount,
      matchedLoadedModel: true,
    };
  }

  if (loadedCount === 1) {
    const only = instances[0];
    return {
      slots: only.parallel,
      source: only.parallel ? "lmstudio-v1" : null,
      loadedModel: only.instanceId || only.modelKey,
      loadedCount,
      matchedLoadedModel: true,
    };
  }

  return {
    slots: null,
    source: null,
    loadedModel: "",
    loadedCount,
    matchedLoadedModel: false,
  };
}

// Guard against LM Studio returning HTTP 200 with { "error": "..." } on /props or /slots
// (LM Studio가 미지원 /props·/slots에 HTTP 200 + JSON error를 반환하는 경우 차단).
function extractLlamaCppSlotsFromProps(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.error) {
    return null;
  }
  return parsePositiveSlotCount(data.total_slots);
}

function extractLlamaCppSlotsFromSlotsList(data) {
  if (!Array.isArray(data) || data.length === 0) return null;
  const first = data[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) return null;
  if (
    "id" in first ||
    "n_ctx" in first ||
    "is_processing" in first ||
    "state" in first
  ) {
    return clampLocalLlmConcurrency(data.length, 1);
  }
  return null;
}

// Track CommonMark fenced code block character ranges (` ``` ` / `~~~`, including nested lengths)
// (스트리밍 커밋 및 분할에서 코드 펜스 내부를 보호하기 위한 펜스 구간 계산).
function computeFencedCodeRanges(text) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];
  const ranges = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceStart = 0;

  const lineRe = /[^\r\n]*(?:\r?\n|$)/g;
  let match;
  while ((match = lineRe.exec(input)) !== null) {
    const lineWithEol = match[0];
    if (!lineWithEol) {
      if (lineRe.lastIndex >= input.length) break;
      lineRe.lastIndex += 1;
      continue;
    }
    const lineStart = match.index;
    const line = lineWithEol.replace(/\r?\n$/, "");
    const fm = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (fm) {
      const marker = fm[1];
      const rest = fm[2] || "";
      if (!inFence) {
        if (!(marker[0] === "`" && rest.includes("`"))) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
          fenceStart = lineStart;
        }
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^[ \t]*$/.test(rest)
      ) {
        ranges.push({
          start: fenceStart,
          end: lineStart + line.length,
          closed: true,
        });
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        fenceStart = 0;
      }
    }
    if (lineRe.lastIndex >= input.length) break;
  }

  if (inFence) {
    ranges.push({
      start: fenceStart,
      end: input.length,
      closed: false,
    });
  }
  return ranges;
}

function updateFenceStateForSegment(segment, state) {
  const lines = String(segment ?? "").split(/\r?\n/);
  let { inFence, fenceChar, fenceLen } = state;
  for (const line of lines) {
    const m = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (!m) continue;
    const marker = m[1];
    const rest = m[2] || "";
    if (!inFence) {
      if (marker[0] === "`" && rest.includes("`")) continue;
      inFence = true;
      fenceChar = marker[0];
      fenceLen = marker.length;
    } else if (
      marker[0] === fenceChar &&
      marker.length >= fenceLen &&
      /^[ \t]*$/.test(rest)
    ) {
      inFence = false;
      fenceChar = "";
      fenceLen = 0;
    }
  }
  return { inFence, fenceChar, fenceLen };
}

function splitFenceAwareParagraphs(text) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];

  const parts = input.split(/((?:\r?\n){2,})/);
  const out = [];
  let curRaw = "";
  let curHasFence = false;
  let fenceState = { inFence: false, fenceChar: "", fenceLen: 0 };

  for (let i = 0; i < parts.length; i += 2) {
    const textPart = parts[i] ?? "";
    const sepPart = parts[i + 1] ?? "";
    if (!textPart && !sepPart) continue;

    const nextFenceState = updateFenceStateForSegment(textPart, fenceState);
    const touchedFence =
      fenceState.inFence ||
      nextFenceState.inFence ||
      textPart.includes("```") ||
      textPart.includes("~~~");
    curRaw += textPart;
    if (touchedFence) curHasFence = true;
    fenceState = nextFenceState;

    if (fenceState.inFence && sepPart) {
      curRaw += sepPart;
      curHasFence = true;
    } else {
      out.push({
        raw: curRaw,
        sep: sepPart,
        hasFence: curHasFence,
      });
      curRaw = "";
      curHasFence = false;
    }
  }

  if (curRaw) {
    out.push({
      raw: curRaw,
      sep: "",
      hasFence: curHasFence,
    });
  }

  return out;
}

// Split long text into parallel-safe segments while preserving fenced code blocks and exact concatenation
// (코드 펜스를 보호하면서 원문 재결합 불변식을 유지하는 병렬 번역용 세그먼트 분할).
function splitParallelLocalSegments(
  text,
  { maxSegments = 8, targetChunkChars = 750, minChunkChars = 60 } = {},
) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];

  const cap = clampLocalLlmConcurrency(maxSegments, 8);
  const target = Math.max(120, Number(targetChunkChars) || 750);
  const minChars = Math.max(1, Number(minChunkChars) || 60);

  const paragraphs = splitFenceAwareParagraphs(input);
  const expanded = [];
  for (const para of paragraphs) {
    if (!para.hasFence && para.raw.length > target) {
      const sub = splitLongPiece(para.raw, target);
      for (let j = 0; j < sub.length; j += 1) {
        const isLast = j === sub.length - 1;
        expanded.push({
          chunk: sub[j].chunk,
          sepAfter: isLast ? para.sep : sub[j].sepAfter,
        });
      }
    } else {
      expanded.push({
        chunk: para.raw,
        sepAfter: para.sep,
      });
    }
  }

  const coalesced = [];
  let pending = null;
  for (let i = 0; i < expanded.length; i += 1) {
    const piece = expanded[i];
    const cur = pending
      ? {
          chunk: pending.chunk + pending.sepAfter + piece.chunk,
          sepAfter: piece.sepAfter,
        }
      : { chunk: piece.chunk, sepAfter: piece.sepAfter };
    pending = null;

    const isLast = i === expanded.length - 1;
    if (cur.chunk.trim().length < minChars) {
      if (!isLast) {
        pending = cur;
      } else if (coalesced.length > 0) {
        const prev = coalesced[coalesced.length - 1];
        prev.chunk = prev.chunk + prev.sepAfter + cur.chunk;
        prev.sepAfter = cur.sepAfter;
      } else {
        coalesced.push(cur);
      }
    } else {
      coalesced.push(cur);
    }
  }

  while (coalesced.length > cap) {
    let bestIdx = 0;
    let bestLen = Infinity;
    for (let i = 0; i < coalesced.length - 1; i += 1) {
      const combinedLen =
        coalesced[i].chunk.length + coalesced[i + 1].chunk.length;
      if (combinedLen < bestLen) {
        bestLen = combinedLen;
        bestIdx = i;
      }
    }
    const left = coalesced[bestIdx];
    const right = coalesced[bestIdx + 1];
    coalesced.splice(bestIdx, 2, {
      chunk: left.chunk + left.sepAfter + right.chunk,
      sepAfter: right.sepAfter,
    });
  }

  return coalesced;
}
