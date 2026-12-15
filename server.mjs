import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_CACHE_ENTRIES = 500;
const MAX_INPUT_CHARS = 50_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_SAVE_DEBOUNCE_MS = 500;
const MAX_GLOSSARY_FILE_BYTES = 128 * 1024;
const CUSTOM_GLOSSARY_FILENAME = "glossary.tsv";
const CUSTOM_GLOSSARY_HEADER_LINES = Object.freeze([
  "# Thought Translate custom glossary (UTF-8 TSV)",
  "# Format: source<TAB>target  (also accepts 'source => target', standalone 'Term' to keep verbatim, '!Term' to exclude built-in)",
  "# Edit this file in any editor and click 'Reload from file' in Settings.",
]);
const CUSTOM_GLOSSARY_HEADER_BLOCK = `${CUSTOM_GLOSSARY_HEADER_LINES.join("\n")}\n`;

function stripAutoGlossaryFileHeader(rawText) {
  const normalized = String(rawText ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
  if (!normalized.startsWith(CUSTOM_GLOSSARY_HEADER_LINES[0])) {
    return normalized.replace(/\n+$/, "");
  }
  const lines = normalized.split("\n");
  let idx = 0;
  while (
    idx < CUSTOM_GLOSSARY_HEADER_LINES.length &&
    lines[idx] === CUSTOM_GLOSSARY_HEADER_LINES[idx]
  ) {
    idx += 1;
  }
  while (idx < lines.length && lines[idx].trim() === "") {
    idx += 1;
  }
  return lines.slice(idx).join("\n").replace(/\n+$/, "");
}

function buildCustomGlossaryFileContent(rawText) {
  const body = stripAutoGlossaryFileHeader(rawText).slice(0, MAX_GLOSSARY_TEXT_CHARS).trim();
  if (!body) {
    return `${CUSTOM_GLOSSARY_HEADER_BLOCK}\n`;
  }
  return `${CUSTOM_GLOSSARY_HEADER_BLOCK}\n${body}\n`;
}

function defaultOpenLocalPath(filePath, { reveal = false } = {}) {
  let cmd;
  let args;
  if (process.platform === "win32") {
    cmd = "explorer.exe";
    args = reveal ? [`/select,${filePath}`] : [filePath];
  } else if (process.platform === "darwin") {
    cmd = "open";
    args = reveal ? ["-R", filePath] : [filePath];
  } else {
    cmd = "xdg-open";
    args = [reveal ? path.dirname(filePath) : filePath];
  }
  const child = spawn(cmd, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => {});
  child.unref();
  return { command: cmd, args };
}

// @sync-core:start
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
    .replace(/\b(?:XCODE|XTERM)\d+X\b/gi, " ")
    .replace(/\b[a-z]{2,3}(?:-[a-z]{2,4})?\s*(?:->|→|↔|<-|\|)\s*[a-z]{2,3}(?:-[a-z]{2,4})?\b/gi, " ")
    .replace(/\b[a-z0-9_-]+\.(?:js|mjs|cjs|ts|tsx|json|md|css|html|wasm|bin|zip|com|net|org|io|dev|local)\b/gi, " ")
    .replace(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, " ")
    .replace(/\b[a-z0-9]+_[a-z0-9_]+\b/gi, " ")
    .replace(/(^|[\s([{"'])--[a-z0-9][a-z0-9-]*(?=\b|$)/gi, "$1 ")
    .replace(/\bv\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.]+)?\b/gi, " ")
    .replace(/(^|[\s([{"'])\.[a-z][a-z0-9_-]*(?:\/[a-z0-9._*-]*)?/gi, "$1 ")
    .replace(/\b[a-z0-9._-]+\/(?:[a-z0-9._*-]+\/)*[a-z0-9._*-]*/gi, (m) =>
      /^[a-z]+\/[a-z]+$/i.test(m) ? m : " ",
    )
    .replace(/\b[a-z0-9._-]+\*[a-z0-9._*-]*/gi, " ");
}

function countScriptCharacters(text, { alreadyStripped = false } = {}) {
  const clean = alreadyStripped ? String(text ?? "") : stripNonProseForLangDetect(text);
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

const EXTRA_LATIN_FUNCTION_WORDS = Object.freeze(
  new Set([
    "a", "an", "in", "on", "at", "by", "as", "do", "does", "did",
    "we", "i", "you", "he", "she", "us", "my", "no", "so", "up",
    "out", "all", "new", "try", "run", "get", "set", "add", "fix",
    "keep", "using", "after", "before", "while", "where", "other",
    "also", "still", "must", "may", "might", "could", "between",
    "through", "without", "within", "against", "during",
  ]),
);

function extractLatinTokens(clean) {
  // Exclude U+00D7 (multiply) and U+00F7 (divide) to match countScriptCharacters,
  // and keep hyphenated technical compounds (e.g. in-memory, built-in) as a single token.
  return (
    String(clean ?? "").match(
      /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f]+(?:-[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f]+)*/g,
    ) || []
  );
}

// Attenuate Latin character weight when mixed with non-Latin scripts and lacking function words,
// so dense English technical terms inside Korean/CJK/Cyrillic prose do not flip language detection
// (비라틴 기술 문서 속 영문 식별자 밀도로 인해 영어로 오판되지 않게 기능어 밀도 기반 가중치 적용).
function resolveLatinScriptWeight(clean, nonLatinChars) {
  if (nonLatinChars <= 0) return 1.0;
  const tokens = extractLatinTokens(clean);
  if (tokens.length < 3) return 1.0;
  let hits = 0;
  for (const raw of tokens) {
    const w = raw.toLowerCase();
    if (
      EXTRA_LATIN_FUNCTION_WORDS.has(w) ||
      LATIN_SCRIPT_LANGS.some((lang) => LATIN_LANG_STOPWORDS[lang].has(w))
    ) {
      hits += 1;
    }
  }
  if (hits === 0 || (tokens.length >= 4 && hits / tokens.length < 0.08)) {
    return 0.4;
  }
  return 1.0;
}

function detectTextLanguage(text) {
  const clean = stripNonProseForLangDetect(text);
  const counts = countScriptCharacters(clean, { alreadyStripped: true });
  const total = Object.keys(counts).reduce((sum, key) => sum + counts[key], 0);
  if (total === 0) {
    return {
      lang: "en",
      total: 0,
      weightedTotal: 0,
      confidence: 0,
      mixed: false,
      scores: {},
      rawCounts: {},
    };
  }
  // Balance information density across scripts (Hangul/Kana ~2.0, Hanzi ~2.5) while keeping
  // alphabetic non-Latin scripts (Cyrillic/Arabic/etc.) at 1.0 (스크립트 정보 밀도 균형 보정).
  const nonLatin = total - counts.latin;
  const latinWeight = resolveLatinScriptWeight(clean, nonLatin);
  const weightedLatin = counts.latin * latinWeight;
  const weightedHangul = counts.hangul * 2.0;
  const weightedKana = counts.kana * 2.0;
  const weightedHanzi = counts.hanzi * 2.5;
  const weightedTotal = Math.max(
    1,
    weightedLatin +
      weightedHangul +
      weightedKana +
      weightedHanzi +
      counts.cyrillic +
      counts.arabic +
      counts.devanagari +
      counts.bengali +
      counts.tamil +
      counts.telugu +
      counts.thai,
  );
  const ratio = (value) => value / weightedTotal;
  // Brief Japanese kana quote inside Chinese Hanzi prose must not flip zh->ja (한자 문맥 내 짧은 가나 인용 오판 방지).
  const isMinorKanaQuoteInHanzi =
    counts.hanzi > 0 &&
    counts.kana > 0 &&
    counts.kana < 4 &&
    counts.kana / (counts.kana + counts.hanzi) < 0.08;
  const rawCounts = {
    en: counts.latin,
    ko: counts.hangul,
    ja:
      counts.kana > 0
        ? isMinorKanaQuoteInHanzi
          ? counts.kana
          : counts.kana + counts.hanzi
        : 0,
    zh: counts.kana === 0 || isMinorKanaQuoteInHanzi ? counts.hanzi : 0,
    ru: counts.cyrillic,
    ar: counts.arabic,
    hi: counts.devanagari,
    bn: counts.bengali,
    ta: counts.tamil,
    te: counts.telugu,
    th: counts.thai,
  };
  const scores = {
    en: ratio(weightedLatin),
    ko: ratio(weightedHangul),
    ja:
      counts.kana > 0
        ? isMinorKanaQuoteInHanzi
          ? ratio(weightedKana)
          : ratio(weightedKana + weightedHanzi)
        : 0,
    zh: counts.kana === 0 || isMinorKanaQuoteInHanzi ? ratio(weightedHanzi) : 0,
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
    weightedTotal,
    confidence,
    mixed,
    secondaryLang: secondary || "",
    secondaryRatio: secondary ? scores[secondary] : 0,
    scores,
    rawCounts,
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
  const baseLang = String(targetLang || "").toLowerCase().split("-")[0];

  // Share the weighted scoring system with detectTextLanguage so target-skip and source
  // detection never contradict each other (언어 감지와 목표 언어 판정의 기준을 일치시킴).
  const info = detectTextLanguage(text);
  if (info.total === 0) return false;
  const s = info.scores;

  if (baseLang === "ko") return s.ko >= 0.5;
  if (baseLang === "ja") {
    const clean = stripNonProseForLangDetect(text);
    const c = countScriptCharacters(clean, { alreadyStripped: true });
    return s.ja >= 0.35 && (c.kana * 2.0) / info.weightedTotal >= 0.2;
  }
  if (baseLang === "zh") return s.zh >= 0.5 && s.ko < 0.08;
  if (baseLang === "ru" || baseLang === "uk") return s.ru >= 0.45;
  if (baseLang === "ar" || baseLang === "fa" || baseLang === "ur") return s.ar >= 0.45;
  if (baseLang === "hi" || baseLang === "mr") return s.hi >= 0.45;
  if (baseLang === "bn") return s.bn >= 0.45;
  if (baseLang === "ta") return s.ta >= 0.45;
  if (baseLang === "te") return s.te >= 0.45;
  if (baseLang === "th") return s.th >= 0.45;
  if (LATIN_SCRIPT_LANG_SET.has(baseLang) && s.en >= 0.7) {
    const tokens = extractLatinTokens(stripNonProseForLangDetect(text));
    if (tokens.length < 4) return false;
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
// (전용 번역 모델 감지 시 공식 프롬프트 및 Ollama Hy-MT3 raw 우회 페이로드·사전 주입 자동 적용).
function buildOpenAiTranslationPayload(
  modelName,
  text,
  targetLang,
  { endpointUrl = "", stream = false, glossary = [] } = {},
) {
  const model = typeof modelName === "string" ? modelName.trim() : "";
  const input = typeof text === "string" ? text : String(text ?? "");
  const chatUrl = endpointUrl ? resolveOpenAiChatUrl(endpointUrl, "endpointUrl") : "";
  const family = detectTranslationModelFamily(model);
  const normalizedGlossary = normalizeGlossaryEntriesList(glossary, {
    maxEntries: MAX_GLOSSARY_ENTRIES,
  });
  const matchedGlossary =
    normalizedGlossary.length > 0
      ? matchGlossaryEntries(input, normalizedGlossary, {
          maxMatches: MAX_GLOSSARY_LLM_MATCHES,
        })
      : [];

  if (family === "plamo3") {
    const safeInput = input.replace(/<\|plamo:/g, "<\\|plamo:");
    const plamoLang = toPlamoLangCode(targetLang);
    const headerLines = ["[plamo-translate]", `target_lang=${plamoLang}`];
    for (const item of matchedGlossary) {
      const safeSrc = item.source
        .replace(/<\|plamo:/g, "<\\|plamo:")
        .replace(/=>/g, "->");
      const safeTgt = item.target.replace(/<\|plamo:/g, "<\\|plamo:");
      headerLines.push(`glossary=${safeSrc} => ${safeTgt}`);
    }
    headerLines.push("---");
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
            content: headerLines.join("\n"),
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
    const glossaryPrefix =
      matchedGlossary.length > 0
        ? `Reference the following translations:\n` +
          matchedGlossary
            .map((item) => {
              const safeSrc = item.source.replace(/<｜hy_/g, "<\\｜hy_");
              const safeTgt = item.target.replace(/<｜hy_/g, "<\\｜hy_");
              return `${safeSrc} translates to ${safeTgt}`;
            })
            .join("\n") +
          "\n"
        : "";
    const userPrompt =
      `${glossaryPrefix}` +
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

  const genericGlossaryBlock =
    matchedGlossary.length > 0
      ? `\nWhen the following terms appear, use these preferred translations (adjusting grammar and particles naturally):\n` +
        matchedGlossary
          .map((item) => `- ${item.source} => ${item.target}`)
          .join("\n")
      : "";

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
            `Output only the translated text with no extra commentary.` +
            genericGlossaryBlock,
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

// Unified terminology glossary utilities shared by Bergamot (placeholder + Korean josa fix)
// and Local/Private LLM prompts (PLaMo 3 / Hy-MT3 / generic dynamic injection)
// (Bergamot 플레이스홀더·조사 보정과 로컬 LLM 동적 사전 주입이 공유하는 통합 용어 사전 유틸리티).
const MAX_GLOSSARY_TEXT_CHARS = 32_000;
const MAX_GLOSSARY_ENTRIES = 500;
const MAX_GLOSSARY_RPC_ENTRIES = 64;
const MAX_GLOSSARY_TERM_LEN = 120;
const MAX_GLOSSARY_LLM_MATCHES = 24;
const MAX_GLOSSARY_BERGAMOT_REPLACEMENTS_PER_LINE = 12;

// @sync-glossary:start
// Auto-generated from glossary/builtin-dnt.txt, glossary/builtin-core.tsv, glossary/builtin-llm.tsv.
// Do not edit this block manually; edit files under glossary/ and run `node scripts/sync-core.mjs`.
const BUILTIN_TECH_DNT_TERMS = Object.freeze([
  "TypeScript",
  "JavaScript",
  "WebAssembly",
  "GraphQL",
  "PostgreSQL",
  "Kubernetes",
  "Docker",
  "Webpack",
  "Vite",
  "Node.js",
  "Next.js",
  "React",
  "Rust",
  "Python",
  "OAuth",
  "CORS",
  "SSRF",
  "XSS",
  "CSRF",
  "HTML",
  "CSS",
  "JSON",
  "YAML",
  "TOML",
  "WASM",
  "gRPC",
  "REST",
  "JWT",
  "TLS",
  "SSH",
  "SQL",
  "stdin",
  "stdout",
  "stderr",
  "pnpm",
  "npm",
]);

const BUILTIN_TECH_GLOSSARY_CORE_TABLE = Object.freeze([
  Object.freeze(["pull request", "PR", "プルリクエスト", "拉取请求", "拉取請求"]),
  Object.freeze(["merge request", "MR", "マージリクエスト", "合并请求", "合併請求"]),
  Object.freeze(["code review", "코드 리뷰", "コードレビュー", "代码审查", "程式碼審查"]),
  Object.freeze(["breaking change", "브레이킹 체인지", "破壊的変更", "破坏性变更", "破壞性變更"]),
  Object.freeze(["cherry-pick", "체리픽", "チェリーピック", "遴选提交", "揀選提交"]),
  Object.freeze(["fast-forward", "패스트포워드", "ファストフォワード", "快进合并", "快轉合併"]),
  Object.freeze(["semantic versioning", "시맨틱 버저닝", "セマンティックバージョニング", "语义化版本", "語意化版本"]),
  Object.freeze(["best practice", "모범 사례", "ベストプラクティス", "最佳实践", "最佳實踐"]),
  Object.freeze(["single source of truth", "단일 진실 공급원", "信頼できる唯一の情報源", "单一事实来源", "單一事實來源"]),
  Object.freeze(["dry run", "드라이 런", "ドライラン", "试运行", "試運行"]),
  Object.freeze(["end-to-end", "E2E", "E2E", "端到端", "端對端"]),
  Object.freeze(["feature flag", "피처 플래그", "フィーチャーフラグ", "特性开关", "功能開關"]),
  Object.freeze(["edge case", "엣지 케이스", "エッジケース", "边界情况", "邊界情況"]),
  Object.freeze(["side effect", "부수 효과", "副作用", "副作用", "副作用"]),
  Object.freeze(["entry point", "진입점", "エントリーポイント", "入口点", "進入點"]),
  Object.freeze(["call site", "호출 지점", "呼び出し元", "调用点", "呼叫點"]),
  Object.freeze(["exit code", "종료 코드", "終了コード", "退出码", "結束代碼"]),
  Object.freeze(["return value", "반환값", "戻り値", "返回值", "回傳值"]),
  Object.freeze(["third-party", "서드파티", "サードパーティ", "第三方", "第三方"]),
  Object.freeze(["third party", "서드파티", "サードパーティ", "第三方", "第三方"]),
  Object.freeze(["race condition", "경쟁 상태", "競合状態", "竞态条件", "競態條件"]),
  Object.freeze(["stack trace", "스택 트레이스", "スタックトレース", "堆栈跟踪", "堆疊追蹤"]),
  Object.freeze(["call stack", "콜 스택", "コールスタック", "调用栈", "呼叫堆疊"]),
  Object.freeze(["event loop", "이벤트 루프", "イベントループ", "事件循环", "事件迴圈"]),
  Object.freeze(["control flow", "흐름 제어", "制御フロー", "控制流", "控制流程"]),
  Object.freeze(["memory leak", "메모리 누수", "メモリリーク", "内存泄漏", "記憶體洩漏"]),
  Object.freeze(["memory alignment", "메모리 정렬", "メモリアライメント", "内存对齐", "記憶體對齊"]),
  Object.freeze(["automatic memory management", "자동 메모리 관리", "自動メモリ管理", "自动内存管理", "自動記憶體管理"]),
  Object.freeze(["garbage collection", "가비지 컬렉션", "ガベージコレクション", "垃圾回收", "垃圾回收"]),
  Object.freeze(["reference counting", "참조 카운팅", "参照カウント", "引用计数", "參考計數"]),
  Object.freeze(["inter-process communication", "프로세스 간 통신", "プロセス間通信", "进程间通信", "行程間通訊"]),
  Object.freeze(["foreign function interface", "외부 함수 인터페이스", "外部関数インターフェース", "外部函数接口", "外部函式介面"]),
  Object.freeze(["operating system", "운영 체제", "オペレーティングシステム", "操作系统", "作業系統"]),
  Object.freeze(["fault tolerance", "장애 허용", "フォールトトレランス", "容错", "容錯"]),
  Object.freeze(["event-driven", "이벤트 기반", "イベント駆動", "事件驱动", "事件驅動"]),
  Object.freeze(["floating point", "부동 소수점", "浮動小数点", "浮点数", "浮點數"]),
  Object.freeze(["double precision", "배정밀도", "倍精度", "双精度", "雙精度"]),
  Object.freeze(["global variable", "전역 변수", "グローバル変数", "全局变量", "全域變數"]),
  Object.freeze(["regular expression", "정규 표현식", "正規表現", "正则表达式", "正規表示式"]),
  Object.freeze(["filename extension", "파일 확장자", "ファイル拡張子", "文件扩展名", "副檔名"]),
  Object.freeze(["shallow copy", "얕은 복사", "シャローコピー", "浅拷贝", "淺層複製"]),
  Object.freeze(["deep copy", "깊은 복사", "ディープコピー", "深拷贝", "深層複製"]),
  Object.freeze(["lazy loading", "지연 로딩", "遅延読み込み", "懒加载", "延遲載入"]),
  Object.freeze(["lazy evaluation", "지연 평가", "遅延評価", "惰性求值", "惰性求值"]),
  Object.freeze(["cold start", "콜드 스타트", "コールドスタート", "冷启动", "冷啟動"]),
  Object.freeze(["round trip", "라운드트립", "ラウンドトリップ", "往返", "往返"]),
  Object.freeze(["hot reload", "핫 리로드", "ホットリロード", "热重载", "熱重載"]),
  Object.freeze(["rate limiting", "요청 제한", "レート制限", "限流", "速率限制"]),
  Object.freeze(["rate limit", "요청 제한", "レート制限", "速率限制", "速率限制"]),
  Object.freeze(["tree shaking", "트리 셰이킹", "ツリーシェイキング", "摇树优化", "搖樹最佳化"]),
  Object.freeze(["dependency injection", "의존성 주입", "依存性注入", "依赖注入", "相依性注入"]),
  Object.freeze(["source map", "소스 맵", "ソースマップ", "源码映射", "原始碼對應"]),
  Object.freeze(["type guard", "타입 가드", "型ガード", "类型守卫", "型別守衛"]),
  Object.freeze(["type inference", "타입 추론", "型推論", "类型推断", "型別推斷"]),
  Object.freeze(["React hook", "React 훅", "React フック", "React Hook", "React Hook"]),
  Object.freeze(["custom hook", "커스텀 훅", "カスタムフック", "自定义 Hook", "自訂 Hook"]),
  Object.freeze(["lifecycle hook", "라이프사이클 훅", "ライフサイクルフック", "生命周期钩子", "生命週期鉤子"]),
  Object.freeze(["non-lexical lifetime", "NLL", "ノンレキシカルライフタイム", "非词法生命周期", "非詞法生命週期"]),
  Object.freeze(["supply chain attack", "공급망 공격", "サプライチェーン攻撃", "供应链攻击", "供應鏈攻擊"]),
  Object.freeze(["private key", "비밀 키", "秘密鍵", "私钥", "私鑰"]),
  Object.freeze(["public key", "공개 키", "公開鍵", "公钥", "公鑰"]),
  Object.freeze(["brute force", "브루트포스", "ブルートフォース", "暴力破解", "暴力破解"]),
  Object.freeze(["zero-day", "제로데이", "ゼロデイ", "零日漏洞", "零日漏洞"]),
  Object.freeze(["abstract data type", "추상 자료형", "抽象データ型", "抽象数据类型", "抽象資料型別"]),
  Object.freeze(["associative array", "연관 배열", "連想配列", "关联数组", "關聯陣列"]),
  Object.freeze(["data structure", "자료 구조", "データ構造", "数据结构", "資料結構"]),
  Object.freeze(["binary search tree", "이진 탐색 트리", "二分探索木", "二叉搜索树", "二元搜尋樹"]),
  Object.freeze(["binary search", "이진 탐색", "二分探索", "二分查找", "二元搜尋"]),
  Object.freeze(["binary tree", "이진 트리", "二分木", "二叉树", "二元樹"]),
  Object.freeze(["breadth-first search", "너비 우선 탐색", "幅優先探索", "广度优先搜索", "廣度優先搜尋"]),
  Object.freeze(["depth-first search", "깊이 우선 탐색", "深さ優先探索", "深度优先搜索", "深度優先搜尋"]),
  Object.freeze(["divide and conquer", "분할 정복", "分割統治法", "分治法", "分治法"]),
  Object.freeze(["dynamic programming", "동적 계획법", "動的計画法", "动态规划", "動態規劃"]),
  Object.freeze(["linked list", "연결 리스트", "連結リスト", "链表", "鏈結串列"]),
  Object.freeze(["merge sort", "병합 정렬", "マージソート", "归并排序", "合併排序"]),
  Object.freeze(["bubble sort", "버블 정렬", "バブルソート", "冒泡排序", "氣泡排序"]),
  Object.freeze(["insertion sort", "삽입 정렬", "挿入ソート", "插入排序", "插入排序"]),
  Object.freeze(["selection sort", "선택 정렬", "選択ソート", "选择排序", "選擇排序"]),
  Object.freeze(["segment tree", "세그먼트 트리", "セグメント木", "线段树", "線段樹"]),
  Object.freeze(["hash table", "해시 테이블", "ハッシュテーブル", "哈希表", "雜湊表"]),
  Object.freeze(["hash map", "해시맵", "ハッシュマップ", "哈希映射", "雜湊對映"]),
  Object.freeze(["hash set", "해시셋", "ハッシュセット", "哈希集合", "雜湊集合"]),
  Object.freeze(["time complexity", "시간 복잡도", "時間計算量", "时间复杂度", "時間複雜度"]),
  Object.freeze(["space complexity", "공간 복잡도", "空間計算量", "空间复杂度", "空間複雜度"]),
  Object.freeze(["artificial intelligence", "인공지능", "人工知能", "人工智能", "人工智慧"]),
  Object.freeze(["machine learning", "머신러닝", "機械学習", "机器学习", "機器學習"]),
  Object.freeze(["transfer learning", "전이 학습", "転移学習", "迁移学习", "遷移學習"]),
  Object.freeze(["state of the art", "최신 최고 성능(SOTA)", "最先端(SOTA)", "最先进(SOTA)", "最先進(SOTA)"]),
  Object.freeze(["system prompt", "시스템 프롬프트", "システムプロンプト", "系统提示词", "系統提示詞"]),
  Object.freeze(["context window", "컨텍스트 윈도우", "コンテキストウィンドウ", "上下文窗口", "上下文視窗"]),
  Object.freeze(["tool call", "도구 호출", "ツール呼び出し", "工具调用", "工具呼叫"]),
  Object.freeze(["function calling", "함수 호출", "関数呼び出し", "函数调用", "函式呼叫"]),
  Object.freeze(["fine-tuning", "파인튜닝", "ファインチューニング", "微调", "微調"]),
  Object.freeze(["tokenization", "토큰화", "トークン化", "分词", "分詞"]),
  Object.freeze(["quantization", "양자화", "量子化", "量化", "量化"]),
  Object.freeze(["subagent", "서브에이전트", "サブエージェント", "子智能体", "子代理"]),
  Object.freeze(["boilerplate", "보일러플레이트", "ボイラープレート", "样板代码", "樣板程式碼"]),
  Object.freeze(["worktree", "워크트리", "ワークツリー", "工作树", "工作樹"]),
  Object.freeze(["monorepo", "모노레포", "モノレポ", "单体仓库", "單體儲存庫"]),
  Object.freeze(["middleware", "미들웨어", "ミドルウェア", "中间件", "中介軟體"]),
  Object.freeze(["rehydration", "리하이드레이션", "リハイドレーション", "重新注水", "重新注水"]),
  Object.freeze(["dehydration", "디하이드레이션", "デハイドレーション", "脱水", "脫水"]),
  Object.freeze(["hydration", "하이드레이션", "ハイドレーション", "注水", "注水"]),
  Object.freeze(["deserialization", "역직렬화", "デシリアライズ", "反序列化", "反序列化"]),
  Object.freeze(["serialization", "직렬화", "シリアライズ", "序列化", "序列化"]),
  Object.freeze(["polymorphism", "다형성", "ポリモーフィズム", "多态", "多型"]),
  Object.freeze(["internationalization", "국제화", "国際化", "国际化", "國際化"]),
  Object.freeze(["localization", "지역화", "ローカライズ", "本地化", "在地化"]),
  Object.freeze(["concurrency", "동시성", "並行性", "并发", "並行"]),
  Object.freeze(["refactoring", "리팩터링", "リファクタリング", "重构", "重構"]),
  Object.freeze(["memoization", "메모이제이션", "メモ化", "记忆化", "記憶化"]),
  Object.freeze(["idempotent", "멱등", "べき等", "幂等", "冪等"]),
  Object.freeze(["debounce", "디바운스", "デバウンス", "防抖", "防彈跳"]),
  Object.freeze(["throttle", "스로틀", "スロットル", "节流", "節流"]),
  Object.freeze(["deadlock", "데드락", "デッドロック", "死锁", "死鎖"]),
  Object.freeze(["livelock", "라이브락", "ライブロック", "活锁", "活鎖"]),
  Object.freeze(["webhook", "웹훅", "Webhook", "Webhook", "Webhook"]),
  Object.freeze(["callback", "콜백", "コールバック", "回调", "回呼"]),
  Object.freeze(["closure", "클로저", "クロージャ", "闭包", "閉包"]),
  Object.freeze(["namespace", "네임스페이스", "名前空間", "命名空间", "命名空間"]),
  Object.freeze(["polyfill", "폴리필", "ポリフィル", "垫片", "墊片"]),
  Object.freeze(["linter", "린터", "リンター", "代码检查工具", "程式碼檢查工具"]),
  Object.freeze(["bundler", "번들러", "バンドラー", "打包工具", "打包工具"]),
  Object.freeze(["transpiler", "트랜스파일러", "トランスパイラー", "转译器", "轉譯器"]),
  Object.freeze(["toolchain", "툴체인", "ツールチェーン", "工具链", "工具鏈"]),
  Object.freeze(["codebase", "코드베이스", "コードベース", "代码库", "程式碼庫"]),
  Object.freeze(["frontmatter", "프론트매터", "フロントマター", "前置元数据", "前置中繼資料"]),
  Object.freeze(["workstream", "워크스트림", "ワークストリーム", "工作流", "工作流"]),
  Object.freeze(["lockfile", "락파일", "ロックファイル", "锁文件", "鎖定檔"]),
  Object.freeze(["codepoint", "코드포인트", "コードポイント", "码点", "碼位"]),
  Object.freeze(["runbook", "런북", "ランブック", "运维手册", "維運手冊"]),
  Object.freeze(["subshell", "서브셸", "サブシェル", "子 Shell", "子 Shell"]),
  Object.freeze(["sandbox", "샌드박스", "サンドボックス", "沙箱", "沙箱"]),
  Object.freeze(["daemon", "데몬", "デーモン", "守护进程", "守護行程"]),
  Object.freeze(["symlink", "심볼릭 링크", "シンボリックリンク", "符号链接", "符號連結"]),
  Object.freeze(["regex", "정규식", "正規表現", "正则", "正規式"]),
  Object.freeze(["bruteforce", "브루트포스", "ブルートフォース", "暴力破解", "暴力破解"]),
  Object.freeze(["minifying", "미니파이", "ミニファイ", "代码压缩", "程式碼壓縮"]),
  Object.freeze(["automata", "오토마타", "オートマトン", "自动机", "自動機"]),
  Object.freeze(["superscript", "위 첨자", "上付き文字", "上标", "上標"]),
  Object.freeze(["subscript", "아래 첨자", "下付き文字", "下标", "下標"]),
]);

const BUILTIN_TECH_GLOSSARY_LLM_TABLE = Object.freeze([
  Object.freeze(["branch", "브랜치", "ブランチ", "分支", "分支"]),
  Object.freeze(["commit", "커밋", "コミット", "提交", "提交"]),
  Object.freeze(["repository", "저장소", "リポジトリ", "仓库", "儲存庫"]),
  Object.freeze(["merge", "병합", "マージ", "合并", "合併"]),
  Object.freeze(["rebase", "리베이스", "リベース", "变基", "變基"]),
  Object.freeze(["stash", "스태시", "スタッシュ", "暂存", "暫存"]),
  Object.freeze(["conflict", "충돌", "コンフリクト", "冲突", "衝突"]),
  Object.freeze(["upstream", "업스트림", "アップストリーム", "上游", "上游"]),
  Object.freeze(["downstream", "다운스트림", "ダウンストリーム", "下游", "下游"]),
  Object.freeze(["changelog", "변경 이력", "変更履歴", "更新日志", "變更紀錄"]),
  Object.freeze(["hook", "훅", "フック", "钩子", "鉤子"]),
  Object.freeze(["props", "props", "props", "props", "props"]),
  Object.freeze(["component", "컴포넌트", "コンポーネント", "组件", "元件"]),
  Object.freeze(["effect", "이펙트", "エフェクト", "副作用", "副作用"]),
  Object.freeze(["attribute", "속성", "属性", "属性", "屬性"]),
  Object.freeze(["responsive", "반응형", "レスポンシブ", "响应式", "響應式"]),
  Object.freeze(["directive", "디렉티브", "ディレクティブ", "指令", "指令"]),
  Object.freeze(["router", "라우터", "ルーター", "路由器", "路由器"]),
  Object.freeze(["endpoint", "엔드포인트", "エンドポイント", "端点", "端點"]),
  Object.freeze(["payload", "페이로드", "ペイロード", "负载", "酬載"]),
  Object.freeze(["header", "헤더", "ヘッダー", "请求头", "標頭"]),
  Object.freeze(["cookie", "쿠키", "Cookie", "Cookie", "Cookie"]),
  Object.freeze(["session", "세션", "セッション", "会话", "工作階段"]),
  Object.freeze(["token", "토큰", "トークン", "令牌", "權杖"]),
  Object.freeze(["cache", "캐시", "キャッシュ", "缓存", "快取"]),
  Object.freeze(["proxy", "프록시", "プロキシ", "代理", "代理伺服器"]),
  Object.freeze(["origin", "오리진", "オリジン", "源", "來源"]),
  Object.freeze(["array", "배열", "配列", "数组", "陣列"]),
  Object.freeze(["object", "객체", "オブジェクト", "对象", "物件"]),
  Object.freeze(["class", "클래스", "クラス", "类", "類別"]),
  Object.freeze(["method", "메서드", "メソッド", "方法", "方法"]),
  Object.freeze(["function", "함수", "関数", "函数", "函式"]),
  Object.freeze(["interface", "인터페이스", "インターフェース", "接口", "介面"]),
  Object.freeze(["instance", "인스턴스", "インスタンス", "实例", "執行個體"]),
  Object.freeze(["module", "모듈", "モジュール", "模块", "模組"]),
  Object.freeze(["package", "패키지", "パッケージ", "包", "套件"]),
  Object.freeze(["library", "라이브러리", "ライブラリ", "库", "函式庫"]),
  Object.freeze(["framework", "프레임워크", "フレームワーク", "框架", "框架"]),
  Object.freeze(["dependency", "의존성", "依存関係", "依赖", "相依性"]),
  Object.freeze(["annotation", "어노테이션", "アノテーション", "注解", "註解"]),
  Object.freeze(["assertion", "어설션", "アサーション", "断言", "斷言"]),
  Object.freeze(["exception", "예외", "例外", "异常", "例外"]),
  Object.freeze(["error", "오류", "エラー", "错误", "錯誤"]),
  Object.freeze(["warning", "경고", "警告", "警告", "警告"]),
  Object.freeze(["regression", "회귀", "リグレッション", "回归", "回歸"]),
  Object.freeze(["inheritance", "상속", "継承", "继承", "繼承"]),
  Object.freeze(["declaration", "선언", "宣言", "声明", "宣告"]),
  Object.freeze(["expression", "표현식", "式", "表达式", "運算式"]),
  Object.freeze(["statement", "구문", "文", "语句", "陳述式"]),
  Object.freeze(["property", "속성", "プロパティ", "属性", "屬性"]),
  Object.freeze(["reference", "참조", "参照", "引用", "參考"]),
  Object.freeze(["pointer", "포인터", "ポインタ", "指针", "指標"]),
  Object.freeze(["buffer", "버퍼", "バッファ", "缓冲区", "緩衝區"]),
  Object.freeze(["stream", "스트림", "ストリーム", "流", "串流"]),
  Object.freeze(["thread", "스레드", "スレッド", "线程", "執行緒"]),
  Object.freeze(["process", "프로세스", "プロセス", "进程", "行程"]),
  Object.freeze(["worker", "워커", "ワーカー", "工作线程", "背景工作緒"]),
  Object.freeze(["socket", "소켓", "ソケット", "套接字", "通訊端"]),
  Object.freeze(["pipeline", "파이프라인", "パイプライン", "流水线", "管線"]),
  Object.freeze(["queue", "큐", "キュー", "队列", "佇列"]),
  Object.freeze(["stack", "스택", "スタック", "栈", "堆疊"]),
  Object.freeze(["heap", "힙", "ヒープ", "堆", "堆積"]),
  Object.freeze(["shell", "셸", "シェル", "Shell", "Shell"]),
  Object.freeze(["terminal", "터미널", "ターミナル", "终端", "終端機"]),
  Object.freeze(["console", "콘솔", "コンソール", "控制台", "主控台"]),
  Object.freeze(["directory", "디렉터리", "ディレクトリ", "目录", "目錄"]),
  Object.freeze(["path", "경로", "パス", "路径", "路徑"]),
  Object.freeze(["archive", "아카이브", "アーカイブ", "归档", "封存檔"]),
  Object.freeze(["lifecycle", "생명주기", "ライフサイクル", "生命周期", "生命週期"]),
  Object.freeze(["lifetime", "수명", "ライフタイム", "生命周期", "生命週期"]),
  Object.freeze(["ownership", "소유권", "所有権", "所有权", "所有權"]),
  Object.freeze(["borrow", "대여", "借用", "借用", "借用"]),
  Object.freeze(["permission", "권한", "権限", "权限", "權限"]),
  Object.freeze(["encrypt", "암호화", "暗号化", "加密", "加密"]),
  Object.freeze(["decrypt", "복호화", "復号", "解密", "解密"]),
  Object.freeze(["bandwidth", "대역폭", "帯域幅", "带宽", "頻寬"]),
  Object.freeze(["latency", "지연 시간", "レイテンシ", "延迟", "延遲"]),
  Object.freeze(["throughput", "처리량", "スループット", "吞吐量", "吞吐量"]),
  Object.freeze(["schema", "스키마", "スキーマ", "模式", "結構描述"]),
  Object.freeze(["migration", "마이그레이션", "マイグレーション", "迁移", "移轉"]),
  Object.freeze(["fixture", "픽스처", "フィクスチャ", "测试夹具", "測試夾具"]),
  Object.freeze(["mock", "목", "モック", "模拟对象", "模擬物件"]),
  Object.freeze(["stub", "스텁", "スタブ", "桩", "虛設常式"]),
  Object.freeze(["lint", "린트", "リント", "代码检查", "程式碼檢查"]),
  Object.freeze(["build", "빌드", "ビルド", "构建", "建置"]),
  Object.freeze(["deploy", "배포", "デプロイ", "部署", "部署"]),
  Object.freeze(["rollback", "롤백", "ロールバック", "回滚", "復原"]),
  Object.freeze(["state", "상태", "状態", "状态", "狀態"]),
  Object.freeze(["context", "컨텍스트", "コンテキスト", "上下文", "上下文"]),
  Object.freeze(["prompt", "프롬프트", "プロンプト", "提示词", "提示詞"]),
  Object.freeze(["embedding", "임베딩", "埋め込み", "嵌入向量", "嵌入向量"]),
  Object.freeze(["inference", "추론", "推論", "推理", "推論"]),
  Object.freeze(["corpus", "코퍼스", "コーパス", "语料库", "語料庫"]),
  Object.freeze(["fallback", "폴백", "フォールバック", "回退", "備援"]),
]);
// @sync-glossary:end

const BUILTIN_GLOSSARY_LANG_COL = Object.freeze({
  ko: 1,
  ja: 2,
  "zh-cn": 3,
  "zh-hans": 3,
  zh: 3,
  "zh-tw": 4,
  "zh-hant": 4,
});

// Derived aliases kept for callers/tests referencing Korean preset lists directly.
const BUILTIN_TECH_GLOSSARY_KO = Object.freeze(
  BUILTIN_TECH_GLOSSARY_CORE_TABLE.map(([src, ko]) => Object.freeze([src, ko])),
);
const BUILTIN_TECH_GLOSSARY_KO_LLM = Object.freeze(
  BUILTIN_TECH_GLOSSARY_LLM_TABLE.map(([src, ko]) => Object.freeze([src, ko])),
);

function getBuiltinGlossaryLangColumn(targetLang) {
  const key = typeof targetLang === "string" ? targetLang.trim().toLowerCase() : "";
  return Object.hasOwn(BUILTIN_GLOSSARY_LANG_COL, key)
    ? BUILTIN_GLOSSARY_LANG_COL[key]
    : -1;
}

function hasBuiltinTranslatedGlossary(targetLang) {
  return getBuiltinGlossaryLangColumn(targetLang) > 0;
}

function escapeGlossaryRegExp(str) {
  return String(str ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeGlossaryTerm(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[\r\n\0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > MAX_GLOSSARY_TERM_LEN
    ? cleaned.slice(0, MAX_GLOSSARY_TERM_LEN).trim()
    : cleaned;
}

function shouldAutoCaseSensitiveGlossaryTerm(source) {
  // Short all-uppercase ASCII acronyms (e.g. PR, UI, OS, CORS, SSRF) match case-sensitively
  // so lowercase prose words are never mis-matched (짧은 영문 대문자 약어 소문자 오탐 방지).
  return /^[A-Z]{2,6}$/.test(String(source || ""));
}

function makeGlossaryLookupKey(source, caseSensitive = false) {
  return caseSensitive ? source : source.toLowerCase();
}

function getBuiltinGlossaryEntries(
  targetLang,
  { includeLlmExtended = false } = {},
) {
  const langCol = getBuiltinGlossaryLangColumn(targetLang);
  const out = [];
  const seen = new Set();
  const pushItem = (rawSource, rawTarget, tier = "core") => {
    const source = sanitizeGlossaryTerm(rawSource);
    const target = sanitizeGlossaryTerm(rawTarget);
    if (!source || !target) return;
    const caseSensitive = shouldAutoCaseSensitiveGlossaryTerm(source);
    const key = source.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ source, target, caseSensitive, builtin: true, tier });
  };

  if (langCol > 0) {
    for (const row of BUILTIN_TECH_GLOSSARY_CORE_TABLE) {
      pushItem(row[0], row[langCol], "core");
    }
    if (includeLlmExtended) {
      for (const row of BUILTIN_TECH_GLOSSARY_LLM_TABLE) {
        pushItem(row[0], row[langCol], "llm");
      }
    }
  }
  for (const term of BUILTIN_TECH_DNT_TERMS) {
    pushItem(term, term, "core");
  }
  return out;
}

function parseGlossaryCsvTwoColumns(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' && current.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (inQuotes) return null;
  fields.push(current);
  if (fields.length !== 2) return null;
  return [fields[0], fields[1]];
}

// Parse user glossary text supporting `src => tgt`, `src -> tgt`, `src = tgt`, TSV, 2-col CSV,
// standalone DNT lines (`Term`), and `!Term` / `Term = -` exclusions for built-in presets.
function parseGlossaryText(rawText, { maxEntries = MAX_GLOSSARY_ENTRIES } = {}) {
  const text = typeof rawText === "string" ? rawText.slice(0, MAX_GLOSSARY_TEXT_CHARS) : "";
  const entries = [];
  const excluded = new Set();
  const seenIdx = new Map();
  let skippedCount = 0;
  const cap = Math.max(1, Math.min(MAX_GLOSSARY_ENTRIES, Number(maxEntries) || MAX_GLOSSARY_ENTRIES));

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
      continue;
    }

    if (trimmed.startsWith("!")) {
      const excl = sanitizeGlossaryTerm(trimmed.slice(1));
      if (excl) {
        excluded.add(excl.toLowerCase());
      } else {
        skippedCount += 1;
      }
      continue;
    }

    let rawSource = "";
    let rawTarget = "";
    let hasExplicitSep = false;

    const arrowIdx = trimmed.indexOf("=>");
    const thinArrowIdx = trimmed.indexOf("->");
    const eqIdx = trimmed.indexOf("=");
    const tabIdx = trimmed.indexOf("\t");

    if (arrowIdx >= 0) {
      rawSource = trimmed.slice(0, arrowIdx);
      rawTarget = trimmed.slice(arrowIdx + 2);
      hasExplicitSep = true;
    } else if (thinArrowIdx >= 0) {
      rawSource = trimmed.slice(0, thinArrowIdx);
      rawTarget = trimmed.slice(thinArrowIdx + 2);
      hasExplicitSep = true;
    } else if (tabIdx >= 0) {
      const parts = trimmed.split("\t");
      rawSource = parts[0] || "";
      rawTarget = parts[1] || "";
      hasExplicitSep = true;
    } else if (eqIdx >= 0) {
      rawSource = trimmed.slice(0, eqIdx);
      rawTarget = trimmed.slice(eqIdx + 1);
      hasExplicitSep = true;
    } else if (trimmed.includes(",")) {
      const csvPair = parseGlossaryCsvTwoColumns(trimmed);
      if (csvPair) {
        rawSource = csvPair[0];
        rawTarget = csvPair[1];
        hasExplicitSep = true;
      } else {
        rawSource = trimmed;
        rawTarget = trimmed;
      }
    } else {
      rawSource = trimmed;
      rawTarget = trimmed;
    }

    const source = sanitizeGlossaryTerm(rawSource);
    const targetTrimmed = sanitizeGlossaryTerm(rawTarget);
    if (!source) {
      skippedCount += 1;
      continue;
    }
    if (hasExplicitSep && targetTrimmed === "-") {
      excluded.add(source.toLowerCase());
      continue;
    }

    const target = targetTrimmed || source;
    const lowerKey = source.toLowerCase();
    // Skip common CSV/TSV header lines (e.g. "source,target" / "en,ko").
    if (
      hasExplicitSep &&
      entries.length === 0 &&
      /^(?:source|src|term|english|en|원문)$/i.test(source) &&
      /^(?:target|tgt|translation|korean|ko|번역어|역어)$/i.test(target)
    ) {
      continue;
    }

    excluded.delete(lowerKey);
    const entry = {
      source,
      target,
      caseSensitive: shouldAutoCaseSensitiveGlossaryTerm(source),
      builtin: false,
    };

    if (seenIdx.has(lowerKey)) {
      entries[seenIdx.get(lowerKey)] = entry;
    } else if (entries.length < cap) {
      seenIdx.set(lowerKey, entries.length);
      entries.push(entry);
    } else {
      skippedCount += 1;
    }
  }

  return { entries, excluded, skippedCount };
}

function normalizeGlossaryEntriesList(
  rawList,
  { maxEntries = MAX_GLOSSARY_RPC_ENTRIES } = {},
) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const cap = Math.max(
    1,
    Math.min(MAX_GLOSSARY_ENTRIES, Number(maxEntries) || MAX_GLOSSARY_RPC_ENTRIES),
  );
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (out.length >= cap) break;
    if (!item || typeof item !== "object") continue;
    const source = sanitizeGlossaryTerm(item.source);
    const target = sanitizeGlossaryTerm(item.target ?? item.source);
    if (!source || !target) continue;
    const lowerKey = source.toLowerCase();
    if (seen.has(lowerKey)) continue;
    seen.add(lowerKey);
    out.push({
      source,
      target,
      caseSensitive:
        typeof item.caseSensitive === "boolean"
          ? item.caseSensitive
          : shouldAutoCaseSensitiveGlossaryTerm(source),
    });
  }
  return out;
}

function normalizeCustomGlossaryByLang(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
    return out;
  }
  for (const [rawLang, rawText] of Object.entries(rawMap)) {
    const lang = typeof rawLang === "string" ? rawLang.trim() : "";
    if (!VALID_TARGET_LANGS.has(lang)) continue;
    if (typeof rawText !== "string") continue;
    const clamped = rawText.slice(0, MAX_GLOSSARY_TEXT_CHARS);
    if (clamped.length > 0) {
      out[lang] = clamped;
    }
  }
  return out;
}

function getCustomGlossaryTextForLang(settings, targetLang = "") {
  const s = settings && typeof settings === "object" ? settings : {};
  const lang =
    typeof targetLang === "string" && targetLang.trim()
      ? targetLang.trim()
      : typeof s.targetLang === "string" && s.targetLang.trim()
        ? s.targetLang.trim()
        : "ko";
  if (
    s.glossaryCustomByLang &&
    typeof s.glossaryCustomByLang === "object" &&
    typeof s.glossaryCustomByLang[lang] === "string"
  ) {
    return s.glossaryCustomByLang[lang];
  }
  // Backward compatibility: legacy single-slot glossaryCustomText applies to current targetLang
  // when no per-language map entry exists yet (기존 단일 사전 설정 하위 호환).
  const settingsLang =
    typeof s.targetLang === "string" && s.targetLang.trim()
      ? s.targetLang.trim()
      : "ko";
  const hasAnyByLang =
    s.glossaryCustomByLang &&
    typeof s.glossaryCustomByLang === "object" &&
    Object.keys(s.glossaryCustomByLang).length > 0;
  if (!hasAnyByLang && lang === settingsLang && typeof s.glossaryCustomText === "string") {
    return s.glossaryCustomText;
  }
  return "";
}

function resolveActiveGlossaryEntries(
  settings,
  { engine = "", includeLlmExtended = null, targetLang = "" } = {},
) {
  const s = settings && typeof settings === "object" ? settings : {};
  if (s.glossaryEnabled === false) return [];

  const effectiveLang =
    typeof targetLang === "string" && targetLang.trim()
      ? targetLang.trim()
      : typeof s.targetLang === "string" && s.targetLang.trim()
        ? s.targetLang.trim()
        : "ko";
  const effectiveEngine =
    typeof engine === "string" && engine.trim()
      ? engine.trim()
      : typeof s.engine === "string"
        ? s.engine.trim()
        : "";
  const useLlmTier =
    typeof includeLlmExtended === "boolean"
      ? includeLlmExtended
      : effectiveEngine === "openai-compatible";

  const merged = new Map();
  if (s.glossaryBuiltinPreset !== false) {
    for (const item of getBuiltinGlossaryEntries(effectiveLang, {
      includeLlmExtended: useLlmTier,
    })) {
      merged.set(item.source.toLowerCase(), item);
    }
  }

  const customText = getCustomGlossaryTextForLang(s, effectiveLang);
  const parsed = parseGlossaryText(customText);
  for (const excl of parsed.excluded) {
    merged.delete(excl);
  }
  for (const item of parsed.entries) {
    merged.set(item.source.toLowerCase(), item);
  }

  return [...merged.values()]
    .slice(0, MAX_GLOSSARY_ENTRIES)
    .sort((a, b) => b.source.length - a.source.length);
}

function serializeGlossaryEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return "";
  return entries
    .map((e) => `${e.caseSensitive ? "1" : "0"}:${e.source}=>${e.target}`)
    .join("\n");
}

// Serialize parsed custom entries and built-in exclusions into clean UTF-8 TSV lines
// so both external editors (VS Code / Excel) and the Settings visual editor share one format
// (사용자 사전 항목·제외 목록을 외부 편집기와 UI가 공유하는 깔끔한 TSV 텍스트로 직렬화).
function formatCustomGlossaryEntriesToText(entries, excluded = []) {
  const lines = [];
  if (Array.isArray(entries)) {
    for (const item of entries) {
      const src = sanitizeGlossaryTerm(item?.source);
      if (!src) continue;
      const tgt = sanitizeGlossaryTerm(item?.target ?? src) || src;
      lines.push(tgt === src ? src : `${src}\t${tgt}`);
    }
  }
  const exclList = excluded instanceof Set ? [...excluded] : Array.isArray(excluded) ? excluded : [];
  for (const rawExcl of exclList) {
    const excl = sanitizeGlossaryTerm(rawExcl);
    if (!excl) continue;
    lines.push(`!${excl}`);
  }
  return lines.join("\n").slice(0, MAX_GLOSSARY_TEXT_CHARS);
}

function isAsciiWordChar(ch) {
  return Boolean(ch) && /[A-Za-z0-9_]/.test(ch);
}

function buildGlossaryTermRegex(entry, global = true) {
  const src = String(entry?.source || "");
  if (!src) return null;
  const escaped = escapeGlossaryRegExp(src);
  const startBoundary = isAsciiWordChar(src[0]) ? "(?<![A-Za-z0-9_])" : "";
  const endBoundary = isAsciiWordChar(src[src.length - 1])
    ? "(?![A-Za-z0-9_])"
    : "";
  const flags = `${global ? "g" : ""}${entry?.caseSensitive ? "" : "i"}`;
  return new RegExp(`${startBoundary}${escaped}${endBoundary}`, flags);
}

function stripFencedAndInlineCodeForMatch(text) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return "";
  const ranges = computeFencedCodeRanges(input);
  let out = "";
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) {
      out += input.slice(cursor, r.start);
    }
    out += " ";
    cursor = r.end;
  }
  if (cursor < input.length) {
    out += input.slice(cursor);
  }
  return out
    .replace(/`[^`\n]+`/g, " ")
    .replace(/https?:\/\/[^\s)>,\]"']+/g, " ");
}

// Filter glossary down to terms actually present in the current input chunk (excluding fenced/inline code)
// so compact local LLMs receive only relevant terminology hints (현재 청크에 실제 등장한 용어만 동적 필터링).
function matchGlossaryEntries(
  text,
  entries,
  { maxMatches = MAX_GLOSSARY_LLM_MATCHES } = {},
) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const searchable = stripFencedAndInlineCodeForMatch(text);
  if (!searchable.trim()) return [];
  const cap = Math.max(1, Number(maxMatches) || MAX_GLOSSARY_LLM_MATCHES);
  const sorted = [...entries].sort((a, b) => b.source.length - a.source.length);
  const hits = [];

  for (const entry of sorted) {
    if (hits.length >= cap) break;
    const re = buildGlossaryTermRegex(entry, false);
    if (!re) continue;
    const m = re.exec(searchable);
    if (m) {
      hits.push({
        source: entry.source,
        target: entry.target,
        caseSensitive: Boolean(entry.caseSensitive),
        firstIndex: m.index,
      });
    }
  }

  hits.sort((a, b) => a.firstIndex - b.firstIndex);
  return hits.map(({ source, target, caseSensitive }) => ({
    source,
    target,
    caseSensitive,
  }));
}

// Detect Korean final consonant (batchim) and rieul exception for Hangul, digits, acronyms, and English tech terms
// (한글 종성·숫자·영문 약어·외래어 끝소리 기반 받침 및 ㄹ 예외 판별).
function detectKoreanFinalConsonant(term) {
  const cleaned = String(term ?? "")
    .trim()
    .replace(/[\])}"'`.,!?;:]+$/g, "")
    .trim();
  if (!cleaned) {
    return { hasBatchim: false, isRieul: false };
  }

  const lastChar = cleaned[cleaned.length - 1];
  const code = lastChar.charCodeAt(0);

  // Hangul syllable U+AC00..U+D7A3
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return {
      hasBatchim: jong !== 0,
      isRieul: jong === 8,
    };
  }

  // ASCII digits (Korean reading: 0 영, 1 일, 3 삼, 6 육, 7 칠, 8 팔 have batchim; 1/7/8 end with ㄹ)
  if (code >= 0x30 && code <= 0x39) {
    const hasBatchim = /[013678]/.test(lastChar);
    const isRieul = /[178]/.test(lastChar);
    return { hasBatchim, isRieul };
  }

  // Trailing ASCII token (acronyms & English technical terms)
  const wordMatch = cleaned.match(/([A-Za-z]+)$/);
  if (wordMatch) {
    const word = wordMatch[1];
    // Acronyms ending in 2+ uppercase letters (PR, API, URL, LLM, DOM, GraphQL, PostgreSQL)
    if (/[A-Z]{2}$/.test(word) || (word.length === 1 && /[A-Z]/.test(word))) {
      const upperLast = word[word.length - 1];
      if (upperLast === "L" || upperLast === "R") {
        return { hasBatchim: true, isRieul: true };
      }
      if (upperLast === "M" || upperLast === "N") {
        return { hasBatchim: true, isRieul: false };
      }
      return { hasBatchim: false, isRieul: false };
    }

    const lower = word.toLowerCase();
    if (/(?:le|ll|l)$/.test(lower)) {
      return { hasBatchim: true, isRieul: true };
    }
    if (/(?:ng|[mn]|ck)$/.test(lower)) {
      return { hasBatchim: true, isRieul: false };
    }
    return { hasBatchim: false, isRieul: false };
  }

  return { hasBatchim: false, isRieul: false };
}

const KOREAN_JOSA_BOUNDARY_SOURCE =
  "(?=$|[\\s.,!?;:()\\[\\]\"'`~·\\-/—…])";

const KOREAN_RO_COMPOUND_RE = new RegExp(
  `^(으로서|로서|으로써|로써|으로부터|로부터)${KOREAN_JOSA_BOUNDARY_SOURCE}`,
);
const KOREAN_RO_SIMPLE_RE = new RegExp(
  `^(으로|로)(?=$|[\\s.,!?;:()\\[\\]\"'\`~·\\-/—…]|(?:는|도|의|만|서|써|부터)${KOREAN_JOSA_BOUNDARY_SOURCE})`,
);
const KOREAN_GWA_WA_RE = new RegExp(
  `^(과|와)(?=$|[\\s.,!?;:()\\[\\]\"'\`~·\\-/—…]|(?:는|도|의|만)${KOREAN_JOSA_BOUNDARY_SOURCE})`,
);
const KOREAN_CORE_JOSA_RE = new RegExp(
  `^(은|는|이|가|을|를)${KOREAN_JOSA_BOUNDARY_SOURCE}`,
);

// Fix Korean postposition (josa) immediately following a substituted glossary term.
function fixKoreanJosaAfterTerm(term, afterText) {
  const rest = String(afterText ?? "");
  if (!rest) return rest;
  const { hasBatchim, isRieul } = detectKoreanFinalConsonant(term);

  const roCompound = rest.match(KOREAN_RO_COMPOUND_RE);
  if (roCompound) {
    const raw = roCompound[1];
    const suffix = raw.startsWith("으로") ? raw.slice(2) : raw.slice(1);
    const fixed = hasBatchim && !isRieul ? `으로${suffix}` : `로${suffix}`;
    return fixed + rest.slice(raw.length);
  }

  const roSimple = rest.match(KOREAN_RO_SIMPLE_RE);
  if (roSimple) {
    const raw = roSimple[1];
    const fixed = hasBatchim && !isRieul ? "으로" : "로";
    return fixed + rest.slice(raw.length);
  }

  const gwaWa = rest.match(KOREAN_GWA_WA_RE);
  if (gwaWa) {
    const raw = gwaWa[1];
    const fixed = hasBatchim ? "과" : "와";
    return fixed + rest.slice(raw.length);
  }

  const core = rest.match(KOREAN_CORE_JOSA_RE);
  if (core) {
    const raw = core[1];
    let fixed = raw;
    if (raw === "은" || raw === "는") fixed = hasBatchim ? "은" : "는";
    else if (raw === "이" || raw === "가") fixed = hasBatchim ? "이" : "가";
    else if (raw === "을" || raw === "를") fixed = hasBatchim ? "을" : "를";
    return fixed + rest.slice(raw.length);
  }

  return rest;
}

// Mask glossary terms outside existing XCODE placeholders into XTERM<n>X tokens for deterministic NMT
// (XCODE 보호 영역을 건드리지 않고 용어 사전 항목을 XTERM<n>X 플레이스홀더로 치환).
function applyGlossaryPlaceholders(
  text,
  entries,
  {
    tokenPrefix = "XTERM",
    maxReplacements = MAX_GLOSSARY_BERGAMOT_REPLACEMENTS_PER_LINE,
  } = {},
) {
  const input = String(text ?? "");
  if (!input || !Array.isArray(entries) || entries.length === 0) {
    return { masked: input, tokens: [] };
  }

  const cap = Math.max(
    0,
    Number(maxReplacements) || MAX_GLOSSARY_BERGAMOT_REPLACEMENTS_PER_LINE,
  );
  if (cap === 0) return { masked: input, tokens: [] };

  const sorted = [...entries].sort((a, b) => b.source.length - a.source.length);

  // Preserve existing XCODE<n>X tokens verbatim so code/URL placeholders are never matched by glossary rules.
  const codeRanges = [];
  const codeRe = /XCODE\d+X/g;
  let cm;
  while ((cm = codeRe.exec(input)) !== null) {
    codeRanges.push({ start: cm.index, end: cm.index + cm[0].length });
  }

  const occupied = [...codeRanges];
  const overlaps = (start, end) =>
    occupied.some((r) => start < r.end && end > r.start);

  const matches = [];
  for (const entry of sorted) {
    const re = buildGlossaryTermRegex(entry, true);
    if (!re) continue;
    let m;
    while ((m = re.exec(input)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (end <= start) {
        re.lastIndex += 1;
        continue;
      }
      if (overlaps(start, end)) continue;
      occupied.push({ start, end });
      matches.push({
        start,
        end,
        source: m[0],
        target: entry.target,
      });
    }
  }

  if (matches.length === 0) {
    return { masked: input, tokens: [] };
  }

  matches.sort((a, b) => a.start - b.start);
  const limited = matches.length > cap ? matches.slice(0, cap) : matches;
  const tokens = [];
  let out = "";
  let cursor = 0;

  for (const m of limited) {
    out += input.slice(cursor, m.start);
    const idx = tokens.push({ source: m.source, target: m.target }) - 1;
    out += `${tokenPrefix}${idx}X`;
    cursor = m.end;
  }
  out += input.slice(cursor);

  return { masked: out, tokens };
}

// Single-pass restoration of XCODE and XTERM placeholders so code literals mentioning XTERM0X
// or glossary targets mentioning XCODE0X can never interfere with each other
// (XCODE·XTERM 단일 패스 동시 복원으로 상호 간섭 차단 및 한국어 조사 자동 보정).
function restorePlaceholdersSinglePass(
  text,
  {
    codeTokens = [],
    termTokens = [],
    termPrefix = "XTERM",
    fixKoreanJosa = false,
  } = {},
) {
  const input = String(text ?? "");
  const hasCode = Array.isArray(codeTokens) && codeTokens.length > 0;
  const hasTerm = Array.isArray(termTokens) && termTokens.length > 0;
  if (!hasCode && !hasTerm) return input;

  const escapedPrefix = escapeGlossaryRegExp(termPrefix);
  const re = new RegExp(
    `(XCODE\\s*(\\d+)\\s*X)|(${escapedPrefix}\\s*(\\d+)\\s*X)`,
    "gi",
  );

  const pieces = [];
  let lastIndex = 0;
  let match;
  while ((match = re.exec(input)) !== null) {
    if (match.index > lastIndex) {
      pieces.push({ kind: "text", value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      const idx = Number(match[2]);
      const valid = hasCode && Number.isInteger(idx) && idx >= 0 && idx < codeTokens.length;
      pieces.push({
        kind: valid ? "code" : "text",
        value: valid ? codeTokens[idx] : match[0],
      });
    } else {
      const idx = Number(match[4]);
      const valid = hasTerm && Number.isInteger(idx) && idx >= 0 && idx < termTokens.length;
      const tokenEntry = valid ? termTokens[idx] : null;
      const replacement =
        tokenEntry && typeof tokenEntry === "object"
          ? String(tokenEntry.target ?? "")
          : typeof tokenEntry === "string"
            ? tokenEntry
            : match[0];
      pieces.push({
        kind: valid ? "term" : "text",
        value: replacement,
      });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < input.length) {
    pieces.push({ kind: "text", value: input.slice(lastIndex) });
  }

  if (fixKoreanJosa) {
    for (let i = 0; i < pieces.length - 1; i += 1) {
      if (pieces[i].kind === "term" && pieces[i + 1].kind === "text") {
        pieces[i + 1].value = fixKoreanJosaAfterTerm(
          pieces[i].value,
          pieces[i + 1].value,
        );
      }
    }
  }

  return pieces.map((p) => p.value).join("");
}
// @sync-core:end

export { splitTextSegments, splitTextChunks };

// Security: bound upstream payload size before buffering into memory (응답 본문 메모리 상한 제한).
async function readBoundedText(res, providerLabel, maxBytes = MAX_RESPONSE_BYTES) {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let totalBytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw createCodedError(
              RangeError,
              "ERR_RESPONSE_TOO_LARGE",
              `${providerLabel} response exceeded ${maxBytes} bytes.`,
            );
          }
          text += decoder.decode(value, { stream: true });
        }
      }
      text += decoder.decode();
      return text;
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore release errors
      }
    }
  }
  const raw = await res.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw createCodedError(
      RangeError,
      "ERR_RESPONSE_TOO_LARGE",
      `${providerLabel} response exceeded ${maxBytes} bytes.`,
    );
  }
  return raw;
}

async function parseJsonResponse(res, providerLabel, maxBytes = MAX_RESPONSE_BYTES) {
  const raw = await readBoundedText(res, providerLabel, maxBytes);
  try {
    return JSON.parse(raw);
  } catch (cause) {
    throw createCodedError(
      SyntaxError,
      "ERR_INVALID_JSON_RESPONSE",
      `${providerLabel} returned an invalid non-JSON response.`,
      { cause },
    );
  }
}

export const PROVIDERS = {
  async mymemory(req, fetchImpl) {
    const srcLang = detectMyMemorySourceLang(req.text, req.targetLang);
    const langpair = `${srcLang}|${req.targetLang}`;
    const segments = splitTextSegments(req.text, 420);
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
      const res = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `MyMemory returned HTTP ${res.status}`,
          { status: res.status },
        );
      }
      const data = await parseJsonResponse(res, "MyMemory");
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
  },

  async "openai-compatible"(req, fetchImpl) {
    const model = typeof req.model === "string" ? req.model.trim() : "";
    if (!model) {
      throw createCodedError(
        TypeError,
        "ERR_MISSING_MODEL",
        "model is required for openai-compatible engine.",
      );
    }

    const payload = buildOpenAiTranslationPayload(model, req.text, req.targetLang, {
      endpointUrl: req.endpointUrl,
      stream: false,
      glossary: req.glossary,
    });
    const headers = { "Content-Type": "application/json" };
    const deadlineAt = Date.now() + 45_000;
    // Security: disable automatic redirects on private endpoints and share one 45s deadline across fallback retries
    // (내부 엔드포인트 리다이렉트 추적 차단 및 폴백 재시도 간 단일 45초 타임아웃 공유).
    const postJson = (targetUrl, bodyObj) => {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        return Promise.reject(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        );
      }
      return fetchImpl(targetUrl, {
        method: "POST",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(remainingMs),
        body: JSON.stringify(bodyObj),
      });
    };

    let res;
    let usedChatFallback = false;
    if (payload.protocol === "ollama-generate-raw") {
      res = await postJson(payload.url, payload.body);
      if (res.status === 404 && payload.fallbackChatUrl) {
        usedChatFallback = true;
        res = await postJson(payload.fallbackChatUrl, payload.fallbackChatBody);
      }
    } else if (payload.tryThinkingSuppress) {
      res = await postJson(payload.url, {
        ...payload.body,
        chat_template_kwargs: { enable_thinking: false },
        reasoning_effort: "none",
      });
      if (res.status === 400 || res.status === 422) {
        res = await postJson(payload.url, payload.body);
      }
    } else {
      res = await postJson(payload.url, payload.body);
    }

    if (!res.ok) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `OpenAI-compatible endpoint returned HTTP ${res.status}`,
        { status: res.status },
      );
    }
    const remainingReadMs = deadlineAt - Date.now();
    if (remainingReadMs <= 0) {
      throw new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      );
    }
    let readTimer = null;
    const data = await Promise.race([
      parseJsonResponse(res, "OpenAI-compatible endpoint"),
      new Promise((_, reject) => {
        readTimer = setTimeout(() => {
          reject(
            new DOMException(
              "The operation was aborted due to timeout",
              "TimeoutError",
            ),
          );
        }, remainingReadMs);
      }),
    ]).finally(() => {
      if (readTimer !== null) clearTimeout(readTimer);
    });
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
    return translated;
  },
};

export function createTranslatorService({
  fetchImpl = globalThis.fetch,
  dataDir = null,
  log = () => {},
  maxCacheEntries = MAX_CACHE_ENTRIES,
  openFileImpl = defaultOpenLocalPath,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw createCodedError(
      TypeError,
      "ERR_INVALID_ARG_TYPE",
      "fetch implementation is required.",
    );
  }

  const cachePath = dataDir ? path.join(dataDir, "cache.json") : null;
  const glossaryPath = dataDir ? path.join(dataDir, CUSTOM_GLOSSARY_FILENAME) : null;
  const cache = new Map();
  let loadPromise = null;
  let saveTimer = null;
  let cacheDirty = false;
  let flushPromise = null;
  let glossaryWritePromise = null;

  async function ensureLoaded() {
    if (!cachePath) return;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      try {
        const raw = await fs.readFile(cachePath, "utf8");
        const parsed = JSON.parse(raw);
        const rawEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
        const entries =
          rawEntries.length > maxCacheEntries
            ? rawEntries.slice(-maxCacheEntries)
            : rawEntries;
        for (const item of entries) {
          if (
            Array.isArray(item) &&
            typeof item[0] === "string" &&
            item[1] &&
            typeof item[1].translatedText === "string"
          ) {
            cache.set(item[0], {
              translatedText: item[1].translatedText,
              usedEngine:
                typeof item[1].usedEngine === "string"
                  ? item[1].usedEngine
                  : "mymemory",
            });
          }
        }
      } catch {
        // Cache file missing or malformed — start cleanly with empty cache.
      }
    })();

    return loadPromise;
  }

  // Serialize cache flushes so concurrent timers and dispose() cannot race atomic temp-file writes
  // or Windows rmdir cleanup (디스크 캐시 쓰기 직렬화로 Windows rmdir ENOTEMPTY 경합 방지).
  async function flushCacheToDisk() {
    if (!cachePath) return;
    while (flushPromise) {
      await flushPromise;
    }
    if (!cacheDirty) return;

    const run = (async () => {
      try {
        while (cacheDirty) {
          cacheDirty = false;
          const payload = JSON.stringify({
            version: 1,
            entries: [...cache.entries()],
          });

          await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
          const tmpPath = `${cachePath}.tmp.${process.pid}.${Math.random()
            .toString(16)
            .slice(2, 8)}`;
          try {
            await fs.writeFile(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
            await fs.rename(tmpPath, cachePath);
          } catch {
            await fs.unlink(tmpPath).catch(() => {});
            await fs.writeFile(cachePath, payload, { encoding: "utf8", mode: 0o600 });
          }
        }
      } catch (error) {
        log("Failed to write translation cache:", error?.message ?? error);
      } finally {
        if (flushPromise === run) {
          flushPromise = null;
        }
      }
    })();

    flushPromise = run;
    await run;
  }

  function scheduleSave() {
    if (!cachePath) return;
    cacheDirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushCacheToDisk();
    }, CACHE_SAVE_DEBOUNCE_MS);
    saveTimer.unref?.();
  }

  function buildCacheKey(req) {
    let endpointKey = "";
    if (req.engine === "openai-compatible") {
      try {
        endpointKey = resolveOpenAiChatUrl(req.endpointUrl, "endpointUrl");
      } catch {
        endpointKey = String(req.endpointUrl || "").trim();
      }
    }
    const modelKey =
      req.engine === "openai-compatible" ? String(req.model || "").trim() : "";
    const glossaryKey =
      req.engine === "openai-compatible" &&
      Array.isArray(req.glossary) &&
      req.glossary.length > 0
        ? serializeGlossaryEntries(req.glossary)
        : "";
    const rawKey = glossaryKey
      ? `${req.engine}|${req.targetLang}|${endpointKey}|${modelKey}|g:${glossaryKey}|${req.text}`
      : `${req.engine}|${req.targetLang}|${endpointKey}|${modelKey}|${req.text}`;
    return crypto
      .createHash("sha256")
      .update(rawKey)
      .digest("hex");
  }

  function touchCacheGet(key) {
    if (!cache.has(key)) return null;
    const entry = cache.get(key);
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  }

  function setCacheEntry(key, value) {
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= maxCacheEntries) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
    cache.set(key, value);
    scheduleSave();
  }

  async function translate(rawReq) {
    const req = rawReq && typeof rawReq === "object" ? rawReq : {};
    const text = typeof req.text === "string" ? req.text : "";
    if (!text.trim()) {
      return { translatedText: text, usedEngine: "none", cached: true };
    }
    if (text.length > MAX_INPUT_CHARS) {
      throw createCodedError(
        RangeError,
        "ERR_INPUT_TOO_LARGE",
        `Thought text exceeds maximum limit of ${MAX_INPUT_CHARS} characters.`,
      );
    }

    const engine =
      typeof req.engine === "string" && req.engine.trim()
        ? req.engine.trim()
        : "mymemory";
    if (!Object.hasOwn(PROVIDERS, engine)) {
      throw createCodedError(
        RangeError,
        "ERR_UNSUPPORTED_ENGINE",
        `Unsupported translation engine: ${engine}`,
      );
    }

    const targetLang =
      typeof req.targetLang === "string" && req.targetLang.trim()
        ? req.targetLang.trim()
        : "ko";
    if (!VALID_TARGET_LANGS.has(targetLang)) {
      throw createCodedError(
        RangeError,
        "ERR_UNSUPPORTED_TARGET_LANG",
        `Unsupported target language: ${targetLang}`,
      );
    }

    await ensureLoaded();

    const normalizedGlossary =
      engine === "openai-compatible"
        ? normalizeGlossaryEntriesList(req.glossary, {
            maxEntries: MAX_GLOSSARY_RPC_ENTRIES,
          })
        : [];

    const normalizedReq = {
      text,
      engine,
      targetLang,
      endpointUrl: req.endpointUrl,
      model: req.model,
      glossary: normalizedGlossary,
    };

    const cacheKey = buildCacheKey(normalizedReq);
    const hit = touchCacheGet(cacheKey);
    if (hit) {
      return {
        translatedText: hit.translatedText,
        usedEngine: hit.usedEngine,
        cached: true,
      };
    }

    const providerFn = PROVIDERS[engine];
    const translatedText = await providerFn(normalizedReq, fetchImpl);
    setCacheEntry(cacheKey, {
      translatedText,
      usedEngine: engine,
    });

    return {
      translatedText,
      usedEngine: engine,
      cached: false,
    };
  }

  async function clearCache() {
    await ensureLoaded();
    const cleared = cache.size;
    cache.clear();
    clearTimeout(saveTimer);
    saveTimer = null;
    cacheDirty = false;
    if (cachePath) {
      await fs.unlink(cachePath).catch(() => {});
    }
    return { ok: true, cleared };
  }

  async function detectLocalModels(rawReq = {}) {
    const defaultProbes = [
      {
        engine: "Ollama",
        probeUrl: `${LOCAL_OLLAMA_BASE_URL}/api/tags`,
        endpointUrl: LOCAL_OLLAMA_CHAT_URL,
        kind: "ollama",
      },
      {
        engine: "LM Studio",
        probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models`,
        endpointUrl: LOCAL_LM_STUDIO_CHAT_URL,
        kind: "lmstudio-v1",
        candidates: [
          {
            probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models`,
            kind: "lmstudio-v1",
          },
          {
            probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/api/v0/models`,
            kind: "lmstudio-v0",
          },
          {
            probeUrl: `${LOCAL_LM_STUDIO_BASE_URL}/v1/models`,
            kind: "openai",
          },
        ],
      },
    ];

    const hasExpectedPayload = (kind, data) => {
      if (!data || typeof data !== "object") return false;
      if (kind === "ollama" || kind === "lmstudio-v1") {
        return Array.isArray(data.models);
      }
      return Array.isArray(data.data);
    };

    const probes = [];
    const diagnostics = [];
    const customEndpoint =
      typeof rawReq?.endpointUrl === "string" ? rawReq.endpointUrl.trim() : "";
    if (customEndpoint) {
      try {
        const chatUrl = resolveOpenAiChatUrl(customEndpoint, "endpointUrl");
        const modelsUrl = resolveOpenAiModelsUrl(customEndpoint);
        const parsed = new URL(chatUrl);
        if (
          !defaultProbes.some(
            (p) => p.endpointUrl.toLowerCase() === chatUrl.toLowerCase(),
          )
        ) {
          probes.push({
            engine: parsed.host,
            probeUrl: modelsUrl,
            endpointUrl: chatUrl,
            kind: "openai",
            custom: true,
          });
        }
      } catch (error) {
        diagnostics.push({
          engine: customEndpoint,
          probeUrl: customEndpoint,
          endpointUrl: customEndpoint,
          custom: true,
          code: "invalid-url",
          message: String(error?.message ?? error),
        });
      }
    }
    for (const p of defaultProbes) {
      probes.push({ ...p, custom: false });
    }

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
            res = await fetchImpl(cand.probeUrl, {
              method: "GET",
              headers: { Accept: "application/json" },
              redirect: "error",
              signal: AbortSignal.timeout(1200),
            });
          } catch (error) {
            const msg = String(error?.message ?? error);
            const isTimeout =
              error?.name === "TimeoutError" || /timeout|aborted/i.test(msg);
            if (isTimeout && hasNext) {
              continue;
            }
            diagnostics.push({
              engine: probe.engine,
              probeUrl: cand.probeUrl,
              endpointUrl: probe.endpointUrl,
              custom: Boolean(probe.custom),
              code: isTimeout ? "timeout" : "cors-or-offline",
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
            data = await parseJsonResponse(res, probe.engine);
          } catch (jsonErr) {
            if (/exceeded \d+ bytes/i.test(String(jsonErr?.message ?? ""))) {
              diagnostics.push({
                engine: probe.engine,
                probeUrl: cand.probeUrl,
                endpointUrl: probe.endpointUrl,
                custom: Boolean(probe.custom),
                code: "non-json",
                message: String(jsonErr?.message ?? ""),
              });
              return null;
            }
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

          if (!hasExpectedPayload(cand.kind, data)) {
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
      via: "server",
      diagnostics,
      capabilities: { lmStudioDownload },
    };
  }

  // Probe explicit parallel-slot metadata from LM Studio or llama.cpp without guessing
  // (LM Studio·llama.cpp 서버의 명시적 슬롯 메타데이터만 감지하고 미제공 시 추측하지 않음).
  async function detectLocalServerSlots(rawReq = {}) {
    const endpointUrl =
      typeof rawReq?.endpointUrl === "string" ? rawReq.endpointUrl.trim() : "";
    const model = typeof rawReq?.model === "string" ? rawReq.model.trim() : "";
    if (!endpointUrl) {
      return {
        slots: null,
        source: "none",
        engine: "",
        loadedModel: "",
        reason: "none",
        via: "server",
      };
    }

    let origin;
    try {
      origin = resolveServerOriginUrl(endpointUrl);
    } catch {
      return {
        slots: null,
        source: "none",
        engine: "",
        loadedModel: "",
        reason: "invalid-url",
        via: "server",
      };
    }

    if (isOllamaEndpointUrl(endpointUrl)) {
      return {
        slots: null,
        source: "unsupported",
        engine: "Ollama",
        loadedModel: "",
        reason: "ollama-no-slot-api",
        via: "server",
      };
    }

    const fetchSlotJson = async (targetUrl, label) => {
      try {
        const res = await fetchImpl(targetUrl, {
          method: "GET",
          headers: { Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(1200),
        });
        if (!res.ok) return { ok: false, status: res.status, data: null };
        const data = await parseJsonResponse(res, label);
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
      const info = extractLmStudioParallelSlots(lms.data, model);
      if (info.slots !== null) {
        return {
          slots: info.slots,
          source: "lmstudio-v1",
          engine: "LM Studio",
          loadedModel: info.loadedModel,
          reason: "detected",
          via: "server",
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
        via: "server",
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
          via: "server",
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
          via: "server",
        };
      }
    }

    return {
      slots: null,
      source: "unsupported",
      engine: "",
      loadedModel: "",
      reason: "server-not-reported",
      via: "server",
    };
  }

  // Security: restrict Ollama pull/delete RPCs to pinned loopback endpoint and allowlisted models
  // (보안 경계: 루프백 127.0.0.1:11434 고정 및 추천 허용 목록 모델만 pull/delete 허용).
  async function pullOllamaModel(rawReq = {}) {
    const spec = getRecommendedOllamaModel(rawReq?.modelId || rawReq?.model);
    if (!spec) {
      throw createCodedError(
        RangeError,
        "ERR_OLLAMA_UNSUPPORTED_MODEL",
        "Requested model is not in the recommended Ollama allowlist.",
      );
    }
    const res = await fetchImpl(`${LOCAL_OLLAMA_BASE_URL}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(600_000),
      body: JSON.stringify({ model: spec.ollamaModel, stream: false }),
    });
    if (!res.ok) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `Ollama pull returned HTTP ${res.status} for ${spec.ollamaModel}`,
        { status: res.status },
      );
    }
    const data = await parseJsonResponse(res, "Ollama pull API");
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
    };
  }

  async function deleteOllamaModel(rawReq = {}) {
    const spec = getRecommendedOllamaModel(rawReq?.modelId || rawReq?.model);
    if (!spec) {
      throw createCodedError(
        RangeError,
        "ERR_OLLAMA_UNSUPPORTED_MODEL",
        "Requested model is not in the recommended Ollama allowlist.",
      );
    }
    const res = await fetchImpl(`${LOCAL_OLLAMA_BASE_URL}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ model: spec.ollamaModel }),
    });
    if (res.status === 404) {
      return {
        ok: true,
        deleted: false,
        modelId: spec.id,
        model: spec.ollamaModel,
      };
    }
    if (!res.ok) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `Ollama delete returned HTTP ${res.status} for ${spec.ollamaModel}`,
        { status: res.status },
      );
    }
    return {
      ok: true,
      deleted: true,
      modelId: spec.id,
      model: spec.ollamaModel,
    };
  }

  // Security: restrict LM Studio download/status RPCs to pinned loopback endpoint, allowlisted models, and validated jobId
  // (보안 경계: 루프백 127.0.0.1:1234 고정, 추천 허용 목록 모델 및 jobId 형식 검증).
  async function downloadLmStudioModel(rawReq = {}) {
    const spec = getRecommendedOllamaModel(rawReq?.modelId || rawReq?.model);
    if (!spec) {
      throw createCodedError(
        RangeError,
        "ERR_OLLAMA_UNSUPPORTED_MODEL",
        "Requested model is not in the recommended translation allowlist.",
      );
    }
    const res = await fetchImpl(`${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: spec.lmStudioModel,
        quantization: spec.lmStudioQuantization,
      }),
    });
    if (res.status === 404 || res.status === 405) {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_UNSUPPORTED",
        `LM Studio native download API is unavailable on ${LOCAL_LM_STUDIO_BASE_URL} (HTTP ${res.status}).`,
        { status: res.status },
      );
    }
    if (!res.ok) {
      throw createCodedError(
        Error,
        "ERR_UPSTREAM_HTTP",
        `LM Studio download returned HTTP ${res.status} for ${spec.id}`,
        { status: res.status },
      );
    }
    const data = await parseJsonResponse(res, "LM Studio download API");
    const dlStatus = typeof data?.status === "string" ? data.status.trim() : "";
    if (
      dlStatus === "failed" ||
      (typeof data?.error === "string" && data.error.trim())
    ) {
      const detail =
        (typeof data?.error === "string" && data.error.trim()) || "download failed";
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_FAILED",
        `LM Studio download failed for ${spec.id}: ${detail}`,
      );
    }
    if (dlStatus === "already_downloaded" || dlStatus === "completed") {
      return {
        ok: true,
        modelId: spec.id,
        status: dlStatus,
        endpointUrl: LOCAL_LM_STUDIO_CHAT_URL,
        jobId: typeof data?.job_id === "string" ? data.job_id : "",
      };
    }
    const jobId = typeof data?.job_id === "string" ? data.job_id.trim() : "";
    if (!jobId) {
      throw createCodedError(
        Error,
        "ERR_LMSTUDIO_DOWNLOAD_FAILED",
        `LM Studio download did not return a jobId for ${spec.id}.`,
      );
    }
    return {
      ok: true,
      modelId: spec.id,
      jobId,
      status: dlStatus || "downloading",
      totalSizeBytes: Number(data?.total_size_bytes) || spec.sizeBytes,
      endpointUrl: LOCAL_LM_STUDIO_CHAT_URL,
    };
  }

  async function getLmStudioDownloadStatus(rawReq = {}) {
    const jobId = typeof rawReq?.jobId === "string" ? rawReq.jobId.trim() : "";
    if (
      !jobId ||
      jobId === "." ||
      jobId === ".." ||
      jobId.includes("..") ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(jobId)
    ) {
      throw createCodedError(
        RangeError,
        "ERR_INVALID_PARAM",
        "Invalid LM Studio download jobId.",
      );
    }
    const res = await fetchImpl(
      `${LOCAL_LM_STUDIO_BASE_URL}/api/v1/models/download/status/${encodeURIComponent(jobId)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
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
        "ERR_UPSTREAM_HTTP",
        `LM Studio download status returned HTTP ${res.status} for job ${jobId}`,
        { status: res.status },
      );
    }
    const data = await parseJsonResponse(res, "LM Studio download status API");
    const dlStatus = typeof data?.status === "string" ? data.status.trim() : "";
    return {
      ok: true,
      jobId: typeof data?.job_id === "string" ? data.job_id : jobId,
      status: dlStatus || "downloading",
      downloadedBytes: Number(data?.downloaded_bytes) || 0,
      totalSizeBytes: Number(data?.total_size_bytes) || 0,
      bytesPerSecond: Number(data?.bytes_per_second) || 0,
      ...(typeof data?.error === "string" && data.error.trim()
        ? { error: data.error.trim() }
        : {}),
    };
  }

  // Security: custom glossary file path is pinned to dataDir/glossary.tsv (legacy) or dataDir/glossary-<validTargetLang>.tsv
  // with allowlisted targetLang, size cap, and serialized atomic writes
  // (보안 경계: 허용된 25개 목표 언어 코드 기반 고정 파일명만 허용, 크기 상한 및 직렬화 원자적 쓰기 적용).
  function resolveCustomGlossaryFilePath(rawTargetLang = "") {
    if (!dataDir) return { filePath: null, targetLang: "" };
    const lang = typeof rawTargetLang === "string" ? rawTargetLang.trim() : "";
    if (!lang) {
      return {
        filePath: path.join(dataDir, CUSTOM_GLOSSARY_FILENAME),
        targetLang: "",
      };
    }
    if (!VALID_TARGET_LANGS.has(lang)) {
      throw createCodedError(
        RangeError,
        "ERR_UNSUPPORTED_TARGET_LANG",
        `Unsupported target language for glossary file: ${lang}`,
      );
    }
    return {
      filePath: path.join(dataDir, `glossary-${lang}.tsv`),
      targetLang: lang,
    };
  }

  async function writeCustomGlossaryFile(rawReq = {}) {
    const { filePath: targetPath, targetLang } = resolveCustomGlossaryFilePath(
      rawReq?.targetLang,
    );
    if (!targetPath) {
      return {
        ok: false,
        available: false,
        reason: "no-data-dir",
        filePath: "",
        targetLang,
        mtimeMs: 0,
      };
    }
    const text =
      typeof rawReq?.text === "string"
        ? rawReq.text.slice(0, MAX_GLOSSARY_TEXT_CHARS)
        : "";
    const content = buildCustomGlossaryFileContent(text);

    while (glossaryWritePromise) {
      await glossaryWritePromise;
    }

    const run = (async () => {
      await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
      const tmpPath = `${targetPath}.tmp.${process.pid}.${Math.random()
        .toString(16)
        .slice(2, 8)}`;
      try {
        await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
        await fs.rename(tmpPath, targetPath);
      } catch {
        await fs.unlink(tmpPath).catch(() => {});
        await fs.writeFile(targetPath, content, { encoding: "utf8", mode: 0o600 });
      }
      const stat = await fs.stat(targetPath).catch(() => null);
      return {
        ok: true,
        available: true,
        exists: true,
        filePath: targetPath,
        targetLang,
        text: stripAutoGlossaryFileHeader(content),
        mtimeMs: stat ? Math.trunc(stat.mtimeMs) : Date.now(),
      };
    })();

    glossaryWritePromise = run;
    try {
      return await run;
    } finally {
      if (glossaryWritePromise === run) {
        glossaryWritePromise = null;
      }
    }
  }

  async function readCustomGlossaryFile(rawReq = {}) {
    const { filePath: targetPath, targetLang } = resolveCustomGlossaryFilePath(
      rawReq?.targetLang,
    );
    if (!targetPath) {
      return {
        ok: false,
        available: false,
        reason: "no-data-dir",
        exists: false,
        filePath: "",
        targetLang,
        text: "",
        mtimeMs: 0,
      };
    }
    const ensureFile = Boolean(rawReq?.ensureFile);
    if (glossaryWritePromise) {
      await glossaryWritePromise.catch(() => {});
    }

    let stat = null;
    try {
      stat = await fs.stat(targetPath);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }

    if (!stat) {
      if (ensureFile) {
        const created = await writeCustomGlossaryFile({
          targetLang,
          text: rawReq?.initialText || "",
        });
        return {
          ...created,
          created: true,
        };
      }
      return {
        ok: true,
        available: true,
        exists: false,
        filePath: targetPath,
        targetLang,
        text: "",
        mtimeMs: 0,
      };
    }

    if (stat.size > MAX_GLOSSARY_FILE_BYTES) {
      throw createCodedError(
        RangeError,
        "ERR_GLOSSARY_FILE_TOO_LARGE",
        `Custom glossary file exceeds ${MAX_GLOSSARY_FILE_BYTES} bytes.`,
      );
    }

    const raw = await fs.readFile(targetPath, "utf8");
    const text = stripAutoGlossaryFileHeader(raw).slice(0, MAX_GLOSSARY_TEXT_CHARS);
    return {
      ok: true,
      available: true,
      exists: true,
      filePath: targetPath,
      targetLang,
      text,
      mtimeMs: Math.trunc(stat.mtimeMs),
    };
  }

  async function openCustomGlossaryFile(rawReq = {}) {
    const { filePath: targetPath, targetLang } = resolveCustomGlossaryFilePath(
      rawReq?.targetLang,
    );
    if (!targetPath) {
      return {
        ok: false,
        available: false,
        reason: "no-data-dir",
        filePath: "",
        targetLang,
      };
    }
    const reveal = Boolean(rawReq?.reveal);
    const current = await readCustomGlossaryFile({
      targetLang,
      ensureFile: true,
      initialText: typeof rawReq?.initialText === "string" ? rawReq.initialText : "",
    });
    const launched = await openFileImpl(targetPath, { reveal });
    return {
      ok: true,
      available: true,
      filePath: targetPath,
      targetLang,
      reveal,
      mtimeMs: current.mtimeMs || 0,
      ...(launched && typeof launched === "object" ? { launched } : {}),
    };
  }

  async function status() {
    await ensureLoaded();
    return {
      providers: Object.keys(PROVIDERS),
      cacheSize: cache.size,
    };
  }

  // Await pending flushes on shutdown so cleanup callers (and tests) never race active writes
  // (종료 시 진행 중 디스크 플러시 완료 대기).
  function dispose() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const pending = [];
    if (cacheDirty) {
      pending.push(flushCacheToDisk().catch(() => {}));
    } else if (flushPromise) {
      pending.push(flushPromise.catch(() => {}));
    }
    if (glossaryWritePromise) {
      pending.push(glossaryWritePromise.catch(() => {}));
    }
    if (pending.length > 0) {
      return Promise.all(pending).then(() => {});
    }
    return undefined;
  }

  return {
    translate,
    clearCache,
    detectLocalModels,
    detectLocalServerSlots,
    pullOllamaModel,
    deleteOllamaModel,
    downloadLmStudioModel,
    getLmStudioDownloadStatus,
    readCustomGlossaryFile,
    writeCustomGlossaryFile,
    openCustomGlossaryFile,
    status,
    dispose,
    flushCacheToDisk,
  };
}

export function activate(t3x) {
  const service = createTranslatorService({
    dataDir: t3x?.dataDir,
    log: (...args) => t3x?.log?.(...args),
  });

  t3x.handle("translate", (req) => service.translate(req));
  t3x.handle("clearCache", () => service.clearCache());
  t3x.handle("detectLocalModels", (req) => service.detectLocalModels(req));
  t3x.handle("detectLocalServerSlots", (req) =>
    service.detectLocalServerSlots(req),
  );
  t3x.handle("pullOllamaModel", (req) => service.pullOllamaModel(req));
  t3x.handle("deleteOllamaModel", (req) => service.deleteOllamaModel(req));
  t3x.handle("downloadLmStudioModel", (req) =>
    service.downloadLmStudioModel(req),
  );
  t3x.handle("getLmStudioDownloadStatus", (req) =>
    service.getLmStudioDownloadStatus(req),
  );
  t3x.handle("readCustomGlossaryFile", (req) =>
    service.readCustomGlossaryFile(req),
  );
  t3x.handle("writeCustomGlossaryFile", (req) =>
    service.writeCustomGlossaryFile(req),
  );
  t3x.handle("openCustomGlossaryFile", (req) =>
    service.openCustomGlossaryFile(req),
  );
  t3x.handle("status", () => service.status());

  return () => {
    service.dispose();
  };
}
