import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_CACHE_ENTRIES = 500;
const MAX_INPUT_CHARS = 50_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_SAVE_DEBOUNCE_MS = 500;

const VALID_TARGET_LANGS = new Set([
  "ko", "en", "ja", "zh-CN", "zh-TW", "es", "fr", "de", "it", "pt", "ru", "pl",
  "uk", "tr", "vi", "th", "id", "ar", "fa", "hi", "bn", "mr", "ta", "te", "ur",
]);

function isBlockedAddressHost(hostname) {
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

function assertHttpUrl(rawUrl, label = "endpointUrl") {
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
  if (isBlockedAddressHost(parsed.hostname)) {
    throw new Error(`${label} cannot target link-local or unspecified addresses.`);
  }
  return parsed.toString();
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

export function splitTextSegments(text, maxChars = 1800) {
  const input = typeof text === "string" ? text : String(text ?? "");
  if (!input) return [];
  if (input.length <= maxChars) return [{ chunk: input, sepAfter: "" }];

  const parts = input.split(/(\n{2,})/);
  const tokens = [];
  for (let i = 0; i < parts.length; i += 2) {
    tokens.push({
      text: parts[i] ?? "",
      sep: parts[i + 1] ?? "",
    });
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

export function splitTextChunks(text, maxChars = 1800) {
  return splitTextSegments(text, maxChars).map((s) => s.chunk);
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

const SERVER_LATIN_STOPWORDS = Object.freeze({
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

const SERVER_LATIN_LANGS = Object.freeze(["en", "de", "es", "fr", "it", "pt"]);
const SERVER_LATIN_LANG_SET = new Set(SERVER_LATIN_LANGS);

function stripNonProseServer(text) {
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

function isLatinStopwordListLineServer(line) {
  const words = String(line ?? "").toLowerCase().match(/[a-z\u00c0-\u024f]+/g) || [];
  if (words.length < 4) return false;
  let hits = 0;
  for (const word of words) {
    if (SERVER_LATIN_LANGS.some((lang) => SERVER_LATIN_STOPWORDS[lang].has(word))) {
      hits += 1;
    }
  }
  return hits / words.length >= 0.8;
}

function scoreLatinStopwordsServer(cleaned) {
  const lower = cleaned.toLowerCase();
  const words = lower.match(/[a-z\u00c0-\u024f]+/g) || [];
  const pts = { en: 0, de: 0, es: 0, fr: 0, it: 0, pt: 0 };
  for (const w of words) {
    for (const lang of SERVER_LATIN_LANGS) {
      if (SERVER_LATIN_STOPWORDS[lang].has(w)) {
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

function detectLatinSubLanguageServer(cleanText) {
  const cleaned = stripNonProseServer(cleanText);
  if (isLatinStopwordListLineServer(cleaned)) return "en";
  const { words, pts, bestLang, bestScore } = scoreLatinStopwordsServer(cleaned);
  if (words.length < 4) return "en";
  if (bestLang === "en") return "en";
  const density = bestScore / words.length;
  const minDensity = pts.en <= 1 && bestScore >= 6 ? 0.08 : 0.12;
  if (bestScore >= 4 && bestScore >= pts.en * 2 + 2 && density >= minDensity) {
    return bestLang;
  }
  return "en";
}

function classifyLatinLineServer(line) {
  const lang = detectLatinSubLanguageServer(line);
  if (lang !== "en") return lang;
  const { pts, foreignScore } = scoreLatinStopwordsServer(stripNonProseServer(line));
  if (pts.en < 2 && foreignScore < 4) return "";
  return "en";
}

function detectLatinDocumentLanguageServer(text) {
  const cleaned = stripNonProseServer(text);
  const votes = { en: 0, de: 0, es: 0, fr: 0, it: 0, pt: 0 };
  const proseLines = [];
  let decided = 0;
  for (const rawLine of cleaned.split(/\r?\n+/)) {
    const line = rawLine.trim();
    if (line.length < 10 || isLatinStopwordListLineServer(line)) continue;
    const words = line.toLowerCase().match(/[a-z\u00c0-\u024f]+/g) || [];
    if (words.length < 4) continue;
    proseLines.push(line);
    const vote = classifyLatinLineServer(line);
    if (!vote) continue;
    votes[vote] += 1;
    decided += 1;
  }
  if (proseLines.length === 0) return "en";
  const wholeWinner = detectLatinSubLanguageServer(proseLines.join(" "));
  if (wholeWinner === "en") return "en";
  return (decided > 0 ? votes[wholeWinner] * 2 > decided : true) ? wholeWinner : "en";
}

function detectMyMemorySourceLang(text, targetLang) {
  const clean = stripNonProseServer(text);
  const count = (pattern) => clean.match(pattern)?.length ?? 0;
  const latin = count(/[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/g);
  const hangul = count(/[\uAC00-\uD7A3\u3131-\u318E]/g);
  const kana = count(/[\u3040-\u309F\u30A0-\u30FF]/g);
  const hanzi = count(/[\u4E00-\u9FFF]/g);
  const isMinorKanaQuoteInHanzi =
    hanzi > 0 && kana > 0 && kana < 4 && kana / (kana + hanzi) < 0.08;
  const scores = [
    ["en", latin],
    ["ko", hangul],
    ["ja", kana > 0 ? (isMinorKanaQuoteInHanzi ? kana : kana + hanzi) : 0],
    ["zh", kana === 0 || isMinorKanaQuoteInHanzi ? hanzi : 0],
    ["ru", count(/[\u0400-\u04FF]/g)],
    ["ar", count(/[\u0600-\u06FF]/g)],
    ["hi", count(/[\u0900-\u097F]/g)],
    ["bn", count(/[\u0980-\u09FF]/g)],
    ["ta", count(/[\u0B80-\u0BFF]/g)],
    ["te", count(/[\u0C00-\u0C7F]/g)],
    ["th", count(/[\u0E00-\u0E7F]/g)],
  ];
  const total = scores.reduce((sum, [, score]) => sum + score, 0);
  if (total < 8) return "autodetect";
  scores.sort((a, b) => b[1] - a[1]);
  const [rawLang, score] = scores[0];
  if (score / total < 0.3) return "autodetect";
  const lang = SERVER_LATIN_LANG_SET.has(rawLang)
    ? detectLatinDocumentLanguageServer(text)
    : rawLang;
  if (lang === "zh") {
    const target = String(targetLang || "").toLowerCase();
    return target.startsWith("zh-tw") || target.startsWith("zh-hant") ? "zh-TW" : "zh-CN";
  }
  return lang;
}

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
            throw new Error(`${providerLabel} response exceeded ${maxBytes} bytes.`);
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
    throw new Error(`${providerLabel} response exceeded ${maxBytes} bytes.`);
  }
  return raw;
}

async function parseJsonResponse(res, providerLabel, maxBytes = MAX_RESPONSE_BYTES) {
  const raw = await readBoundedText(res, providerLabel, maxBytes);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${providerLabel} returned an invalid non-JSON response.`);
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
        throw new Error(`MyMemory returned HTTP ${res.status}`);
      }
      const data = await parseJsonResponse(res, "MyMemory");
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
  },

  async "openai-compatible"(req, fetchImpl) {
    const endpointUrl = resolveOpenAiChatUrl(req.endpointUrl, "endpointUrl");
    const model = typeof req.model === "string" ? req.model.trim() : "";
    if (!model) {
      throw new Error("model is required for openai-compatible engine.");
    }

    const headers = { "Content-Type": "application/json" };
    const baseBody = {
      model,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content:
            `Translate the following reasoning/thought text into ${req.targetLang}. ` +
            `Preserve file paths, CLI commands, code identifiers, error messages, and Markdown formatting verbatim. ` +
            `Output only the translated text with no extra commentary.`,
        },
        {
          role: "user",
          content: req.text,
        },
      ],
    };

    let res = await fetchImpl(endpointUrl, {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        ...baseBody,
        chat_template_kwargs: { enable_thinking: false },
        reasoning_effort: "none",
      }),
    });
    if (res.status === 400 || res.status === 422) {
      res = await fetchImpl(endpointUrl, {
        method: "POST",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify(baseBody),
      });
    }

    if (!res.ok) {
      throw new Error(`OpenAI-compatible endpoint returned HTTP ${res.status}`);
    }
    const data = await parseJsonResponse(res, "OpenAI-compatible endpoint");
    const translated = extractOpenAiContent(data);
    if (!translated) {
      throw new Error("OpenAI-compatible endpoint returned empty content.");
    }
    return translated;
  },
};

export function createTranslatorService({
  fetchImpl = globalThis.fetch,
  dataDir = null,
  log = () => {},
  maxCacheEntries = MAX_CACHE_ENTRIES,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("fetch implementation is required.");
  }

  const cachePath = dataDir ? path.join(dataDir, "cache.json") : null;
  const cache = new Map();
  let loadPromise = null;
  let saveTimer = null;
  let cacheDirty = false;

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

  async function flushCacheToDisk() {
    if (!cachePath || !cacheDirty) return;
    cacheDirty = false;
    const payload = JSON.stringify({
      version: 1,
      entries: [...cache.entries()],
    });

    try {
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
    } catch (error) {
      log("Failed to write translation cache:", error?.message ?? error);
    }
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
    return crypto
      .createHash("sha256")
      .update(
        `${req.engine}|${req.targetLang}|${endpointKey}|${modelKey}|${req.text}`,
      )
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
      throw new Error(
        `Thought text exceeds maximum limit of ${MAX_INPUT_CHARS} characters.`,
      );
    }

    const engine =
      typeof req.engine === "string" && req.engine.trim()
        ? req.engine.trim()
        : "mymemory";
    if (!Object.hasOwn(PROVIDERS, engine)) {
      throw new Error(`Unsupported translation engine: ${engine}`);
    }

    const targetLang =
      typeof req.targetLang === "string" && req.targetLang.trim()
        ? req.targetLang.trim()
        : "ko";
    if (!VALID_TARGET_LANGS.has(targetLang)) {
      throw new Error(`Unsupported target language: ${targetLang}`);
    }

    await ensureLoaded();

    const normalizedReq = {
      text,
      engine,
      targetLang,
      endpointUrl: req.endpointUrl,
      model: req.model,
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
        probeUrl: "http://127.0.0.1:11434/api/tags",
        endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
        kind: "ollama",
      },
      {
        engine: "LM Studio",
        probeUrl: "http://127.0.0.1:1234/v1/models",
        endpointUrl: "http://127.0.0.1:1234/v1/chat/completions",
        kind: "openai",
      },
    ];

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

    const results = await Promise.all(
      probes.map(async (probe) => {
        try {
          const res = await fetchImpl(probe.probeUrl, {
            method: "GET",
            headers: { Accept: "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(2500),
          });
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
            data = await parseJsonResponse(res, probe.engine);
          } catch (jsonErr) {
            if (/exceeded \d+ bytes/i.test(String(jsonErr?.message ?? ""))) {
              throw jsonErr;
            }
            diagnostics.push({
              engine: probe.engine,
              probeUrl: probe.probeUrl,
              endpointUrl: probe.endpointUrl,
              custom: Boolean(probe.custom),
              code: "non-json",
            });
            return null;
          }
          const list =
            probe.kind === "ollama"
              ? (Array.isArray(data?.models) ? data.models : []).map((m) =>
                  typeof m?.name === "string" ? m.name.trim() : "",
                )
              : (Array.isArray(data?.data) ? data.data : [])
                  .filter((m) => m?.meta?.llamaswap?.type !== "alias")
                  .map((m) => (typeof m?.id === "string" ? m.id.trim() : ""));
          return {
            engine: probe.engine,
            endpointUrl: probe.endpointUrl,
            models: list.filter(Boolean),
          };
        } catch (error) {
          const msg = String(error?.message ?? error);
          diagnostics.push({
            engine: probe.engine,
            probeUrl: probe.probeUrl,
            endpointUrl: probe.endpointUrl,
            custom: Boolean(probe.custom),
            code: /timeout|aborted/i.test(msg) ? "timeout" : "cors-or-offline",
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

    return { models, detectedEngines, via: "server", diagnostics };
  }

  async function status() {
    await ensureLoaded();
    return {
      providers: Object.keys(PROVIDERS),
      cacheSize: cache.size,
    };
  }

  function dispose() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (cacheDirty) {
      return flushCacheToDisk().catch(() => {});
    }
    return undefined;
  }

  return {
    translate,
    clearCache,
    detectLocalModels,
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
  t3x.handle("status", () => service.status());

  return () => {
    service.dispose();
  };
}
