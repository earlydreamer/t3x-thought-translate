// Offline deterministic local NMT engine (Firefox Bergamot WASM) for t3x-thought-translate.
// Executed inside `new Function("host", code)` before translators.js and web.js — do NOT use import/export.

const BERGAMOT_CACHE_NAME = "t3x-thought-translate-bergamot-v2";
const BERGAMOT_CACHE_ORIGIN = "https://t3x-bergamot.local";
const BERGAMOT_CDN_BASES = Object.freeze([
  "https://cdn.jsdelivr.net/npm/",
  "https://fastly.jsdelivr.net/npm/",
]);

const BERGAMOT_RUNTIME = Object.freeze({
  pkg: "@browsermt/bergamot-translator@0.4.9",
  jsPath: "worker/bergamot-translator-worker.js",
  jsSha256: "748b2418418a2ffc6e70721aeb10098d8e6fb589ea156b91f4ae8bc3490d8f7a",
  wasmPath: "worker/bergamot-translator-worker.wasm",
  wasmSha256: "95a2b58dd6773bf1b3f345d71f9149928b9f75f4ec9c9064c0b3e42c298671b2",
  wasmSize: 5_174_294,
});

const BERGAMOT_OPENCC = Object.freeze({
  pkg: "opencc-js@1.0.5",
  jsPath: "dist/umd/cn2t.js",
  jsSha256: "6f8dc5cf43d72930a0449bde3e905c477601177165c11750dc44be853ff82fec",
  size: 1_060_190,
});

// Mozilla Firefox Translations (MPL-2.0) models repackaged in <=8MB parts on npm/jsDelivr
// so Chromium/Electron fetch() works cleanly with CORS and SHA-256 verification.
const BERGAMOT_MODEL_PACKAGES = Object.freeze({
  // English -> 23 languages
  "en->ar": Object.freeze({ pkg: "@langle/mt-en-ar", version: "2026.1125.0" }),
  "en->bn": Object.freeze({ pkg: "@langle/mt-en-bn", version: "2026.1207.0" }),
  "en->de": Object.freeze({ pkg: "@langle/mt-en-de", version: "2026.1125.0" }),
  "en->es": Object.freeze({ pkg: "@langle/mt-en-es", version: "2026.1125.0" }),
  "en->fa": Object.freeze({ pkg: "@langle/mt-en-fa", version: "2026.1207.0" }),
  "en->fr": Object.freeze({ pkg: "@langle/mt-en-fr", version: "2026.1125.0" }),
  "en->hi": Object.freeze({ pkg: "@langle/mt-en-hi", version: "2026.1125.0" }),
  "en->id": Object.freeze({ pkg: "@langle/mt-en-id", version: "2026.1125.0" }),
  "en->it": Object.freeze({ pkg: "@langle/mt-en-it", version: "2026.1125.0" }),
  "en->ja": Object.freeze({ pkg: "@langle/mt-en-ja", version: "2026.1125.0" }),
  "en->ko": Object.freeze({ pkg: "@langle/mt-en-ko", version: "2026.1125.0" }),
  "en->mr": Object.freeze({ pkg: "@langle/mt-en-mr", version: "2026.1207.0" }),
  "en->pl": Object.freeze({ pkg: "@langle/mt-en-pl", version: "2026.1125.0" }),
  "en->pt": Object.freeze({ pkg: "@langle/mt-en-pt", version: "2026.1125.0" }),
  "en->ru": Object.freeze({ pkg: "@langle/mt-en-ru", version: "2026.1125.0" }),
  "en->ta": Object.freeze({ pkg: "@langle/mt-en-ta", version: "2026.1207.0" }),
  "en->te": Object.freeze({ pkg: "@langle/mt-en-te", version: "2026.1207.0" }),
  "en->th": Object.freeze({ pkg: "@langle/mt-en-th", version: "2026.1125.0" }),
  "en->tr": Object.freeze({ pkg: "@langle/mt-en-tr", version: "2026.1125.0" }),
  "en->uk": Object.freeze({ pkg: "@langle/mt-en-uk", version: "2026.1206.0" }),
  "en->ur": Object.freeze({ pkg: "@langle/mt-en-ur", version: "2026.1207.0" }),
  "en->vi": Object.freeze({ pkg: "@langle/mt-en-vi", version: "2026.1206.0" }),
  "en->zh": Object.freeze({ pkg: "@langle/mt-en-zh", version: "2026.1125.0" }),
  // 10 languages -> English
  "ar->en": Object.freeze({ pkg: "@langle/mt-ar-en", version: "2026.1211.0" }),
  "de->en": Object.freeze({ pkg: "@langle/mt-de-en", version: "2026.1125.0" }),
  "es->en": Object.freeze({ pkg: "@langle/mt-es-en", version: "2026.1125.0" }),
  "fr->en": Object.freeze({ pkg: "@langle/mt-fr-en", version: "2026.1125.0" }),
  "it->en": Object.freeze({ pkg: "@langle/mt-it-en", version: "2026.1206.0" }),
  "ja->en": Object.freeze({ pkg: "@langle/mt-ja-en", version: "2026.1207.0" }),
  "ko->en": Object.freeze({ pkg: "@langle/mt-ko-en", version: "2026.1210.0" }),
  "pt->en": Object.freeze({ pkg: "@langle/mt-pt-en", version: "2026.1206.0" }),
  "ru->en": Object.freeze({ pkg: "@langle/mt-ru-en", version: "2026.1207.0" }),
  "zh->en": Object.freeze({ pkg: "@langle/mt-zh-en", version: "2026.1207.0" }),
});

const BERGAMOT_IDLE_UNLOAD_MS = 10 * 60 * 1000;
const BERGAMOT_WORKER_REQUEST_TIMEOUT_MS = 120_000;
const BERGAMOT_MAX_WORKERS = 2;
const BERGAMOT_PIVOT_SOURCE_LANGS = Object.freeze(
  Object.keys(BERGAMOT_MODEL_PACKAGES)
    .filter((k) => k.endsWith("->en"))
    .map((k) => k.slice(0, -4)),
);

function normalizeBergamotLang(lang) {
  const raw = String(lang || "").trim();
  const lower = raw.toLowerCase();
  if (lower === "zh-tw" || lower === "zh-hant" || lower === "zh-hk" || lower === "zh-mo") {
    return "zh-Hant";
  }
  if (lower === "zh-cn" || lower === "zh-hans" || lower === "zh") return "zh";
  const base = lower.split("-")[0];
  return base || raw;
}

function detectBergamotSourceLang(
  text,
  _targetLang,
  {
    detectTextLanguageFn = detectTextLanguage,
    detectLatinDocumentLanguageFn = detectLatinDocumentLanguage,
    latinScriptLangSet = LATIN_SCRIPT_LANG_SET,
  } = {},
) {
  const info = detectTextLanguageFn(text);
  if (info.total === 0) return "en";
  if (latinScriptLangSet.has(info.lang)) {
    return detectLatinDocumentLanguageFn(text);
  }
  return normalizeBergamotLang(info.lang);
}

function resolveBergamotPair(text, targetLang) {
  const toLang = normalizeBergamotLang(targetLang);
  const fromLang = detectBergamotSourceLang(text, toLang);
  return {
    fromLang,
    toLang,
    pairKey: `${fromLang}->${toLang}`,
  };
}

function resolveBergamotDefaultPair(targetLang) {
  const toLang = normalizeBergamotLang(targetLang);
  const fromLang = toLang === "en" ? "ko" : "en";
  return {
    fromLang,
    toLang,
    pairKey: `${fromLang}->${toLang}`,
  };
}

function getBergamotModelSpec(fromLang, toLang) {
  const from = normalizeBergamotLang(fromLang);
  const to = normalizeBergamotLang(toLang);
  const needsTwp = to === "zh-Hant";
  const modelFrom = from === "zh-Hant" ? "zh" : from;
  const modelTo = needsTwp ? "zh" : to;
  const pairKey = `${modelFrom}->${modelTo}`;
  const displayPairKey = `${from}->${to}`;
  const entry = BERGAMOT_MODEL_PACKAGES[pairKey];
  if (!entry) return null;
  return {
    pairKey,
    displayPairKey,
    fromLang: modelFrom,
    toLang: modelTo,
    pkg: entry.pkg,
    version: entry.version,
    pkgRef: `${entry.pkg}@${entry.version}`,
    postProcess: needsTwp ? "cn2twp" : "",
  };
}

function resolveBergamotRoute(fromLang, toLang) {
  const from = normalizeBergamotLang(fromLang);
  const to = normalizeBergamotLang(toLang);
  if (!from || !to || from === to) {
    return {
      mode: "noop",
      fromLang: from,
      toLang: to,
      pairKey: `${from}->${to}`,
      steps: [],
    };
  }
  const direct = getBergamotModelSpec(from, to);
  if (direct) {
    return {
      mode: "direct",
      fromLang: from,
      toLang: to,
      pairKey: `${from}->${to}`,
      steps: [direct],
    };
  }
  if (from !== "en" && to !== "en") {
    const toEn = getBergamotModelSpec(from, "en");
    const fromEn = getBergamotModelSpec("en", to);
    if (toEn && fromEn) {
      return {
        mode: "pivot",
        fromLang: from,
        toLang: to,
        pairKey: `${from}->en->${to}`,
        steps: [toEn, fromEn],
      };
    }
  }
  return {
    mode: "unsupported",
    fromLang: from,
    toLang: to,
    pairKey: `${from}->${to}`,
    steps: [],
  };
}

function splitMixedBergamotLine(maskedLine) {
  const line = String(maskedLine ?? "");
  if (!line) return [];
  const parts = [];
  const re = /([.!?]+\s+|[。！？]+\s*)/g;
  let lastIndex = 0;
  let match;
  while ((match = re.exec(line)) !== null) {
    const end = match.index + match[0].length;
    const raw = line.slice(lastIndex, end);
    const trailMatch = raw.match(/(\s+)$/);
    const sep = trailMatch ? trailMatch[1] : "";
    const text = sep ? raw.slice(0, -sep.length) : raw;
    if (text || sep) {
      parts.push({ text, sep });
    }
    lastIndex = end;
  }
  if (lastIndex < line.length) {
    parts.push({ text: line.slice(lastIndex), sep: "" });
  }
  return parts.length > 1 ? parts : [{ text: line, sep: "" }];
}

function detectBergamotSegmentLang(
  maskedText,
  docLang,
  {
    detectTextLanguageFn = detectTextLanguage,
    latinScriptLangSet = LATIN_SCRIPT_LANG_SET,
  } = {},
) {
  const info = detectTextLanguageFn(maskedText);
  if (info.total === 0) return "";
  if (info.total < 6 && info.confidence < 0.7) {
    return normalizeBergamotLang(docLang);
  }
  if (info.total < 4 && info.lang === "en" && docLang && docLang !== "en") {
    return normalizeBergamotLang(docLang);
  }
  const lang = normalizeBergamotLang(info.lang);
  // Latin-script segments follow the document decision: a quoted German or Spanish
  // example line must not pull its own pivot model for an English bubble.
  // For non-Latin documents, keep sentences that still contain meaningful doc-script
  // text on the document's pivot language so English technical terms do not bypass
  // source->en and leave non-Latin words untranslated (비라틴 문서 내 영문 기술용어 혼용 문장의 피벗 우회 방지).
  if (latinScriptLangSet.has(lang)) {
    const doc = normalizeBergamotLang(docLang);
    if (latinScriptLangSet.has(doc)) return doc;
    const docScoreKey = doc === "zh-Hant" ? "zh" : doc;
    const docScore =
      docScoreKey && info.scores && typeof info.scores[docScoreKey] === "number"
        ? info.scores[docScoreKey]
        : 0;
    const docChars =
      docScoreKey && info.rawCounts && typeof info.rawCounts[docScoreKey] === "number"
        ? info.rawCounts[docScoreKey]
        : Math.round(docScore * info.total);
    // Keep non-Latin document segments on their pivot only when doc-script presence is meaningful
    // (비라틴 문서 내 실질적 원문 스크립트가 있을 때만 피벗 유지, 짧은 인용 오판 방지).
    if (doc && (docScore >= 0.25 || docChars >= 4)) {
      return doc;
    }
    return "en";
  }
  return lang;
}

const BERGAMOT_SAFE_PART_PATH_RE = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._/-]+$/;
const BERGAMOT_SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const BERGAMOT_GEMM_PRECISION_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BERGAMOT_MAX_MANIFEST_BYTES = 256 * 1024 * 1024;
const BERGAMOT_MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const BERGAMOT_DOWNLOAD_TIMEOUT_MS = 60_000;

// Security: validate model manifest types, SHA-256 hex digests, safe relative paths, and byte caps
// before caching or instantiating WASM binaries (모델 매니페스트 무결성·경로 순회·용량 상한 검증).
function validateBergamotManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || !manifest.files) {
    throw createCodedError(TypeError, "ERR_BERGAMOT_INVALID_MANIFEST", "Invalid Bergamot model manifest.");
  }
  const f = manifest.files;
  const hasVocab = Boolean(f.vocab || (f.srcvocab && f.trgvocab));
  if (!f.model || !f.lex || !hasVocab) {
    throw createCodedError(
      RangeError,
      "ERR_BERGAMOT_INVALID_MANIFEST",
      "Incomplete Bergamot model manifest (missing model/lex/vocab).",
    );
  }
  let gemmPrecision = "int8shiftAlphaAll";
  if (manifest.gemmPrecision !== undefined && manifest.gemmPrecision !== null) {
    const trimmed = String(manifest.gemmPrecision).trim();
    if (!trimmed || !BERGAMOT_GEMM_PRECISION_RE.test(trimmed)) {
      throw createCodedError(
        RangeError,
        "ERR_BERGAMOT_INVALID_MANIFEST",
        "Invalid gemmPrecision in Bergamot manifest.",
      );
    }
    gemmPrecision = trimmed;
  }
  const fileEntries = Object.entries(f).filter(
    ([, spec]) => spec && Array.isArray(spec.parts) && spec.parts.length > 0,
  );
  if (fileEntries.length === 0) {
    throw createCodedError(
      RangeError,
      "ERR_BERGAMOT_INVALID_MANIFEST",
      "Incomplete Bergamot model manifest (no file entries).",
    );
  }
  for (const [fileType, spec] of fileEntries) {
    if (!BERGAMOT_SHA256_HEX_RE.test(String(spec.sha256 || "").trim())) {
      throw createCodedError(
        RangeError,
        "ERR_BERGAMOT_INVALID_MANIFEST",
        `Invalid or missing sha256 for ${fileType} in Bergamot manifest.`,
      );
    }
    for (const part of spec.parts) {
      if (
        !part ||
        typeof part.path !== "string" ||
        !BERGAMOT_SAFE_PART_PATH_RE.test(part.path)
      ) {
        throw createCodedError(
          RangeError,
          "ERR_BERGAMOT_UNSAFE_PATH",
          `Unsafe part path for ${fileType} in Bergamot manifest.`,
        );
      }
      if (!BERGAMOT_SHA256_HEX_RE.test(String(part.sha256 || "").trim())) {
        throw createCodedError(
          RangeError,
          "ERR_BERGAMOT_INVALID_MANIFEST",
          `Invalid or missing part sha256 for ${fileType} in Bergamot manifest.`,
        );
      }
    }
  }
  const totalBytes = fileEntries.reduce(
    (sum, [, spec]) => sum + (Number(spec.size) || 0),
    0,
  );
  if (!Number.isFinite(totalBytes) || totalBytes < 0 || totalBytes > BERGAMOT_MAX_MANIFEST_BYTES) {
    throw createCodedError(
      RangeError,
      "ERR_BERGAMOT_MANIFEST_TOO_LARGE",
      "Bergamot manifest totalBytes exceeds limit.",
    );
  }
  return {
    gemmPrecision,
    fileEntries,
    totalBytes,
  };
}

function protectBergamotInline(text) {
  const tokens = [];
  const masked = String(text ?? "")
    .replace(/`([^`\n]+)`/g, (match) => {
      const idx = tokens.push(match) - 1;
      return `XCODE${idx}X`;
    })
    .replace(/https?:\/\/[^\s)>,\]"']+/g, (match) => {
      const idx = tokens.push(match) - 1;
      return `XCODE${idx}X`;
    });
  return { masked, tokens };
}

function restoreBergamotInline(text, tokens) {
  if (!tokens || tokens.length === 0) return String(text ?? "");
  return String(text ?? "").replace(/XCODE\s*(\d+)\s*X/gi, (full, idx) => {
    const i = Number(idx);
    return Number.isInteger(i) && i >= 0 && i < tokens.length ? tokens[i] : full;
  });
}

function prepareBergamotSegments(text, glossaryEntries = []) {
  const input = String(text ?? "");
  if (!input) return { segments: [], translatableIndices: [] };

  const fenceParts = input.split(/(```[\s\S]*?```)/g);
  const segments = [];
  const translatableIndices = [];
  const hasGlossary =
    Array.isArray(glossaryEntries) &&
    glossaryEntries.length > 0 &&
    typeof applyGlossaryPlaceholders === "function";

  for (const part of fenceParts) {
    if (!part) continue;
    if (part.startsWith("```") && part.endsWith("```")) {
      segments.push({ kind: "raw", text: part });
      continue;
    }
    const lineParts = part.split(/(\r?\n+)/);
    for (const lp of lineParts) {
      if (!lp) continue;
      if (/^\r?\n+$/.test(lp) || !lp.trim()) {
        segments.push({ kind: "raw", text: lp });
        continue;
      }
      const leadMatch = lp.match(/^([ \t]*)/);
      const trailMatch = lp.match(/([ \t]*)$/);
      const lead = leadMatch ? leadMatch[1] : "";
      const trail = trailMatch ? trailMatch[1] : "";
      const core = lp.slice(lead.length, lp.length - trail.length);
      const { masked: codeMasked, tokens } = protectBergamotInline(core);
      const termResult = hasGlossary
        ? applyGlossaryPlaceholders(codeMasked, glossaryEntries)
        : { masked: codeMasked, tokens: [] };
      const idx = segments.length;
      segments.push({
        kind: "translate",
        lead,
        trail,
        masked: termResult.masked,
        tokens,
        termTokens: termResult.tokens,
      });
      translatableIndices.push(idx);
    }
  }

  return { segments, translatableIndices };
}

function reassembleBergamotSegments(prepared, translatedLines, { targetLang = "" } = {}) {
  const toLang = normalizeBergamotLang(targetLang);
  let cursor = 0;
  return prepared.segments
    .map((seg) => {
      if (seg.kind === "raw") return seg.text;
      const rawOut = translatedLines[cursor] ?? seg.masked;
      cursor += 1;
      const hasTerms = Array.isArray(seg.termTokens) && seg.termTokens.length > 0;
      const restored =
        hasTerms && typeof restorePlaceholdersSinglePass === "function"
          ? restorePlaceholdersSinglePass(rawOut, {
              codeTokens: seg.tokens,
              termTokens: seg.termTokens,
              fixKoreanJosa: toLang === "ko",
            })
          : restoreBergamotInline(rawOut, seg.tokens);
      return `${seg.lead}${restored}${seg.trail}`;
    })
    .join("");
}

function buildBergamotWorkerSource(glueSource, openccSource = "") {
  return `
${String(openccSource || "")}
;(function () {
  var GEMM_FALLBACK_MAP = {
    int8_prepare_a: "int8PrepareAFallback",
    int8_prepare_b: "int8PrepareBFallback",
    int8_prepare_b_from_transposed: "int8PrepareBFromTransposedFallback",
    int8_prepare_b_from_quantized_transposed: "int8PrepareBFromQuantizedTransposedFallback",
    int8_prepare_bias: "int8PrepareBiasFallback",
    int8_multiply_and_add_bias: "int8MultiplyAndAddBiasFallback",
    int8_select_columns_of_b: "int8SelectColumnsOfBFallback"
  };

  function runBergamotGlue(Module) {
${String(glueSource || "")}
  }

  var bergamot = null;
  var currentModel = null;
  var currentService = null;
  var currentPairKey = "";
  var currentMemory = [];
  var twpConverter = null;

  function applyPostProcess(text, postProcess) {
    if (postProcess !== "cn2twp") return text;
    if (!twpConverter) {
      if (!self.OpenCC || typeof self.OpenCC.Converter !== "function") {
        throw new Error("OpenCC converter is not loaded in worker.");
      }
      twpConverter = self.OpenCC.Converter({ from: "cn", to: "twp" });
    }
    return twpConverter(text);
  }

  function freeModel() {
    try { if (currentService && currentService.delete) currentService.delete(); } catch (_) {}
    try { if (currentModel && currentModel.delete) currentModel.delete(); } catch (_) {}
    for (var i = 0; i < currentMemory.length; i += 1) {
      try { if (currentMemory[i] && currentMemory[i].delete) currentMemory[i].delete(); } catch (_) {}
    }
    currentService = null;
    currentModel = null;
    currentMemory = [];
    currentPairKey = "";
  }

  function initWasm(wasmBuffer) {
    if (bergamot) return Promise.resolve(bergamot);
    return new Promise(function (resolve, reject) {
      var settled = false;
      var mod = {
        print: function () {},
        printErr: function () {},
        instantiateWasm: function (info, receiveInstance) {
          var fallback = {};
          var keys = Object.keys(GEMM_FALLBACK_MAP);
          for (var i = 0; i < keys.length; i += 1) {
            (function (exportKey, asmName) {
              fallback[exportKey] = function () {
                return mod.asm[asmName].apply(null, arguments);
              };
            })(keys[i], GEMM_FALLBACK_MAP[keys[i]]);
          }
          var imports = Object.assign({}, info, { wasm_gemm: fallback });
          WebAssembly.instantiate(wasmBuffer, imports)
            .then(function (result) {
              receiveInstance(result.instance, result.module);
            })
            .catch(function (err) {
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
          return {};
        },
        onRuntimeInitialized: function () {
          if (settled) return;
          settled = true;
          bergamot = mod;
          resolve(mod);
        },
        onAbort: function (reason) {
          if (settled) return;
          settled = true;
          reject(new Error("Bergamot WASM aborted: " + String(reason)));
        }
      };
      self.Module = mod;
      try {
        runBergamotGlue(mod);
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }

  function loadModel(mod, payload) {
    freeModel();
    var align = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 };
    var alloc = {};
    var keys = Object.keys(payload.files || {});
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      var buf = payload.files[k];
      if (!buf) continue;
      var bytes = new Uint8Array(buf);
      var mem = new mod.AlignedMemory(bytes.byteLength, align[k] || 64);
      mem.getByteArrayView().set(bytes);
      alloc[k] = mem;
      currentMemory.push(mem);
    }
    var vocabList = new mod.AlignedMemoryList();
    if (alloc.vocab) {
      vocabList.push_back(alloc.vocab);
    } else if (alloc.srcvocab && alloc.trgvocab) {
      vocabList.push_back(alloc.srcvocab);
      vocabList.push_back(alloc.trgvocab);
    } else {
      vocabList.delete();
      throw new Error("Bergamot vocabulary files are missing.");
    }
    var precision = payload.gemmPrecision || "int8shiftAlphaAll";
    var config = [
      "beam-size: 1",
      "normalize: 1.0",
      "word-penalty: 0",
      "max-length-break: 128",
      "mini-batch-words: 1024",
      "workspace: 128",
      "max-length-factor: 2.0",
      "skip-cost: true",
      "cpu-threads: 0",
      "quiet: true",
      "quiet-translation: true",
      "gemm-precision: " + precision,
      "alignment: soft"
    ].join("\\n");
    currentModel = new mod.TranslationModel(
      config,
      alloc.model,
      alloc.lex || null,
      vocabList,
      null
    );
    try { vocabList.delete(); } catch (_) {}
    currentService = new mod.BlockingService({ cacheSize: 0 });
    currentPairKey = payload.pairKey || (payload.fromLang + "->" + payload.toLang);
  }

  self.onmessage = function (ev) {
    var msg = ev.data || {};
    var id = msg.id;
    if (msg.type === "init") {
      initWasm(msg.wasmBuffer)
        .then(function (mod) {
          loadModel(mod, msg);
          self.postMessage({ type: "ready", id: id, pairKey: currentPairKey });
        })
        .catch(function (err) {
          self.postMessage({
            type: "error",
            id: id,
            message: String(err && err.message ? err.message : err)
          });
        });
      return;
    }
    if (msg.type === "translate") {
      try {
        if (!bergamot || !currentModel || !currentService) {
          throw new Error("Bergamot model is not loaded.");
        }
        var t0 = Date.now();
        var lines = Array.isArray(msg.lines) ? msg.lines : [];
        var vecStr = new bergamot.VectorString();
        var vecOpt = new bergamot.VectorResponseOptions();
        for (var i = 0; i < lines.length; i += 1) {
          vecStr.push_back(String(lines[i] || ""));
          vecOpt.push_back({ qualityScores: false, alignment: false, html: false });
        }
        var responses = currentService.translate(currentModel, vecStr, vecOpt);
        var out = [];
        for (var j = 0; j < lines.length; j += 1) {
          var rawLine = responses.get(j).getTranslatedText();
          out.push(applyPostProcess(rawLine, msg.postProcess));
        }
        vecStr.delete();
        vecOpt.delete();
        responses.delete();
        self.postMessage({
          type: "result",
          id: id,
          lines: out,
          elapsedMs: Date.now() - t0
        });
      } catch (err) {
        self.postMessage({
          type: "error",
          id: id,
          message: String(err && err.message ? err.message : err)
        });
      }
      return;
    }
    if (msg.type === "dispose") {
      freeModel();
      self.postMessage({ type: "disposed", id: id });
    }
  };
})();
`;
}

async function computeSha256Hex(buffer) {
  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return null;
}

function concatUint8Arrays(parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function createBergamotManager({
  fetchImpl = typeof fetch === "function" ? fetch.bind(globalThis) : null,
  cachesImpl = typeof caches !== "undefined" ? caches : null,
  WorkerCtor = typeof Worker === "function" ? Worker : null,
  idleUnloadMs = BERGAMOT_IDLE_UNLOAD_MS,
  workerTimeoutMs = BERGAMOT_WORKER_REQUEST_TIMEOUT_MS,
  maxWorkers = BERGAMOT_MAX_WORKERS,
  detectTextLanguageFn = typeof detectTextLanguage === "function" ? detectTextLanguage : null,
  detectLatinDocumentLanguageFn = typeof detectLatinDocumentLanguage === "function" ? detectLatinDocumentLanguage : null,
  latinScriptLangSet = typeof LATIN_SCRIPT_LANG_SET !== "undefined" ? LATIN_SCRIPT_LANG_SET : null,
} = {}) {
  const langDeps = {
    ...(detectTextLanguageFn ? { detectTextLanguageFn } : {}),
    ...(detectLatinDocumentLanguageFn ? { detectLatinDocumentLanguageFn } : {}),
    ...(latinScriptLangSet ? { latinScriptLangSet } : {}),
  };
  const memoryStore = new Map();
  const listeners = new Set();
  const activeDownloads = new Map();
  const stateByPair = new Map();
  const workerSlots = new Map();
  let openccDownloadPromise = null;
  let idleTimer = null;
  let nextReqId = 1;

  function emitState(pairKey, patch) {
    const prev = stateByPair.get(pairKey) || {
      phase: "idle",
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      version: "",
      error: "",
    };
    const next = { ...prev, ...patch };
    stateByPair.set(pairKey, next);
    for (const fn of listeners) {
      try {
        fn(pairKey, next);
      } catch {
        // Ignore subscriber errors
      }
    }
    return next;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function cacheKey(subPath) {
    return `${BERGAMOT_CACHE_ORIGIN}/${subPath.replace(/^\/+/, "")}`;
  }

  async function openCache() {
    if (!cachesImpl || typeof cachesImpl.open !== "function") return null;
    try {
      return await cachesImpl.open(BERGAMOT_CACHE_NAME);
    } catch {
      return null;
    }
  }

  async function readCacheBytes(subPath) {
    const key = cacheKey(subPath);
    const cache = await openCache();
    if (cache) {
      const match = await cache.match(key);
      if (match) return new Uint8Array(await match.arrayBuffer());
    }
    const mem = memoryStore.get(key);
    return mem ? new Uint8Array(mem) : null;
  }

  async function writeCacheBytes(subPath, bytes, contentType = "application/octet-stream") {
    const key = cacheKey(subPath);
    const copy = new Uint8Array(bytes);
    const cache = await openCache();
    if (cache && typeof Response === "function") {
      await cache.put(
        key,
        new Response(copy, {
          headers: { "Content-Type": contentType },
        }),
      );
      return;
    }
    memoryStore.set(key, copy);
  }

  async function deleteCachePrefix(prefix) {
    const fullPrefix = cacheKey(prefix);
    let normalizedPrefix = fullPrefix;
    try {
      if (typeof URL === "function") {
        normalizedPrefix = new URL(fullPrefix).href;
      }
    } catch {
      normalizedPrefix = fullPrefix;
    }
    const matchesPrefix = (url) => {
      const str = String(url || "");
      return str.startsWith(fullPrefix) || str.startsWith(normalizedPrefix);
    };
    const cache = await openCache();
    if (cache) {
      const keys = await cache.keys();
      for (const req of keys) {
        if (matchesPrefix(req?.url)) {
          await cache.delete(req);
        }
      }
    }
    for (const k of [...memoryStore.keys()]) {
      if (matchesPrefix(k)) memoryStore.delete(k);
    }
  }

  async function readPairMeta(pairKey) {
    const raw = await readCacheBytes(`models/${pairKey}/meta.json`);
    if (!raw) return null;
    try {
      return JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return null;
    }
  }

  async function fetchBytesWithProgress(
    url,
    {
      expectedSha256 = null,
      onChunk = null,
      timeoutMs = BERGAMOT_DOWNLOAD_TIMEOUT_MS,
      maxBytes = BERGAMOT_MAX_DOWNLOAD_BYTES,
    } = {},
  ) {
    if (typeof fetchImpl !== "function") {
      throw createCodedError(Error, "ERR_FETCH_UNAVAILABLE", "fetch is unavailable in this environment.");
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = null;
    if (controller && timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    let bytes;
    try {
      const fetchOpts = controller ? { signal: controller.signal } : {};
      const res = await fetchImpl(url, fetchOpts);
      if (!res.ok) {
        throw createCodedError(
          Error,
          "ERR_UPSTREAM_HTTP",
          `HTTP ${res.status} while downloading ${url}`,
          { status: res.status },
        );
      }
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              received += value.byteLength;
              if (received > maxBytes) {
                await reader.cancel().catch(() => {});
                throw createCodedError(
                  RangeError,
                  "ERR_BERGAMOT_PAYLOAD_TOO_LARGE",
                  `Downloaded payload exceeds limit (${maxBytes} B) for ${url}`,
                );
              }
              chunks.push(value);
              if (typeof onChunk === "function") {
                try {
                  onChunk(value.byteLength, received);
                } catch {
                  // Ignore progress callback error
                }
              }
            }
          }
        } finally {
          try {
            reader.releaseLock?.();
          } catch {
            // Ignore release error
          }
        }
        bytes = concatUint8Arrays(chunks);
      } else {
        bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength > maxBytes) {
          throw createCodedError(
            RangeError,
            "ERR_BERGAMOT_PAYLOAD_TOO_LARGE",
            `Downloaded payload exceeds limit (${maxBytes} B) for ${url}`,
          );
        }
        if (typeof onChunk === "function") {
          try {
            onChunk(bytes.byteLength, bytes.byteLength);
          } catch {
            // Ignore progress callback error
          }
        }
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
    }

    // Security: fail-closed SHA-256 verification before trusting CDN bytes (SHA-256 미검증 바이너리 허용 금지)
    if (expectedSha256) {
      const actual = await computeSha256Hex(bytes);
      if (!actual) {
        throw createCodedError(
          Error,
          "ERR_SHA256_UNAVAILABLE",
          `SHA-256 verification unavailable for ${url} (Web Crypto crypto.subtle is required).`,
        );
      }
      if (actual.toLowerCase() !== String(expectedSha256).toLowerCase()) {
        throw createCodedError(
          Error,
          "ERR_SHA256_MISMATCH",
          `SHA-256 integrity check failed for ${url}`,
        );
      }
    }
    return bytes;
  }

  async function fetchFromMirrors(relPath, options = {}) {
    let lastError = null;
    for (const base of BERGAMOT_CDN_BASES) {
      try {
        return await fetchBytesWithProgress(`${base}${relPath}`, options);
      } catch (err) {
        lastError = err;
      }
    }
    throw (
      lastError ||
      createCodedError(Error, "ERR_BERGAMOT_DOWNLOAD_FAILED", `Failed to download ${relPath}`)
    );
  }

  async function ensureRuntimeFiles(onChunk) {
    const glueKey = "runtime/bergamot-worker-0.4.9.js";
    const wasmKey = "runtime/bergamot-worker-0.4.9.wasm";

    let glueBytes = await readCacheBytes(glueKey);
    if (!glueBytes || glueBytes.byteLength === 0) {
      glueBytes = await fetchFromMirrors(
        `${BERGAMOT_RUNTIME.pkg}/${BERGAMOT_RUNTIME.jsPath}`,
        { expectedSha256: BERGAMOT_RUNTIME.jsSha256 },
      );
      await writeCacheBytes(glueKey, glueBytes, "text/javascript; charset=utf-8");
    }

    let wasmBytes = await readCacheBytes(wasmKey);
    if (!wasmBytes || wasmBytes.byteLength === 0) {
      wasmBytes = await fetchFromMirrors(
        `${BERGAMOT_RUNTIME.pkg}/${BERGAMOT_RUNTIME.wasmPath}`,
        {
          expectedSha256: BERGAMOT_RUNTIME.wasmSha256,
          onChunk: (delta) => onChunk?.(delta),
        },
      );
      await writeCacheBytes(wasmKey, wasmBytes, "application/wasm");
    }

    return { glueBytes, wasmBytes };
  }

  async function ensureOpenccBytes(onChunk) {
    const key = "runtime/opencc-cn2t-1.0.5.js";
    let bytes = await readCacheBytes(key);
    if (!bytes || bytes.byteLength === 0) {
      if (!openccDownloadPromise) {
        openccDownloadPromise = fetchFromMirrors(
          `${BERGAMOT_OPENCC.pkg}/${BERGAMOT_OPENCC.jsPath}`,
          {
            expectedSha256: BERGAMOT_OPENCC.jsSha256,
            onChunk: (delta) => onChunk?.(delta),
          },
        )
          .then(async (downloaded) => {
            await writeCacheBytes(key, downloaded, "text/javascript; charset=utf-8");
            return downloaded;
          })
          .finally(() => {
            openccDownloadPromise = null;
          });
      }
      bytes = await openccDownloadPromise;
    }
    return bytes;
  }

  async function getModelStatus(pairOrTargetLang) {
    const displayPairKey = String(pairOrTargetLang || "").includes("->")
      ? String(pairOrTargetLang)
      : resolveBergamotDefaultPair(pairOrTargetLang).pairKey;
    const [fromLang, toLang] = displayPairKey.split("->");
    const spec = getBergamotModelSpec(fromLang, toLang);
    const supported = Boolean(spec);
    const storagePairKey = spec ? spec.pairKey : displayPairKey;
    const live = stateByPair.get(displayPairKey) || stateByPair.get(storagePairKey);
    if (live && live.phase === "downloading") {
      return {
        pairKey: displayPairKey,
        supported,
        installed: false,
        downloading: true,
        percent: live.percent,
        downloadedBytes: live.downloadedBytes,
        totalBytes: live.totalBytes,
        version: live.version || "",
        error: live.error || "",
      };
    }
    const meta = supported ? await readPairMeta(storagePairKey) : null;
    const hasGlue = Boolean(await readCacheBytes("runtime/bergamot-worker-0.4.9.js"));
    const hasWasm = Boolean(await readCacheBytes("runtime/bergamot-worker-0.4.9.wasm"));
    const needsOpencc = spec?.postProcess === "cn2twp";
    const hasOpencc = !needsOpencc || Boolean(await readCacheBytes("runtime/opencc-cn2t-1.0.5.js"));
    const installed = Boolean(supported && meta && hasGlue && hasWasm && hasOpencc);
    return {
      pairKey: displayPairKey,
      supported,
      installed,
      downloading: false,
      percent: installed ? 100 : 0,
      downloadedBytes: installed ? (meta.totalBytes || 0) + (needsOpencc ? BERGAMOT_OPENCC.size : 0) : 0,
      totalBytes: (meta?.totalBytes || 0) + (needsOpencc ? BERGAMOT_OPENCC.size : 0),
      version: meta?.version || "",
      error: live?.error || "",
    };
  }

  async function ensurePairDownloaded(fromLang, toLang, { onProgress = null } = {}) {
    const spec = getBergamotModelSpec(fromLang, toLang);
    if (!spec) {
      throw createCodedError(
        RangeError,
        "ERR_BERGAMOT_MODEL_UNAVAILABLE",
        `Firefox Bergamot offline model is not available for ${normalizeBergamotLang(fromLang)}->${normalizeBergamotLang(toLang)}.`,
      );
    }
    const { pairKey, displayPairKey, postProcess } = spec;
    const needsOpencc = postProcess === "cn2twp";
    const downloadKey = pairKey;
    const existing = activeDownloads.get(downloadKey);
    if (existing) {
      let unsub = null;
      if (typeof onProgress === "function") {
        unsub = subscribe((k, st) => {
          if ((k === displayPairKey || k === pairKey) && st.phase === "downloading") {
            onProgress(st);
          }
        });
      }
      try {
        const res = await existing;
        if (needsOpencc && !res.openccBytes) {
          const openccBytes = await ensureOpenccBytes();
          return { ...res, displayPairKey, postProcess, openccBytes };
        }
        return { ...res, displayPairKey, postProcess };
      } finally {
        if (unsub) unsub();
      }
    }

    const work = (async () => {
      const existingMeta = await readPairMeta(pairKey);
      const cachedGlue = await readCacheBytes("runtime/bergamot-worker-0.4.9.js");
      const cachedWasm = await readCacheBytes("runtime/bergamot-worker-0.4.9.wasm");
      const cachedOpencc = needsOpencc
        ? await readCacheBytes("runtime/opencc-cn2t-1.0.5.js")
        : null;
      if (existingMeta && cachedGlue && cachedWasm && (!needsOpencc || cachedOpencc)) {
        const files = {};
        let allPresent = true;
        for (const ft of existingMeta.fileTypes || []) {
          const b = await readCacheBytes(`models/${pairKey}/${ft}`);
          if (!b) {
            allPresent = false;
            break;
          }
          files[ft] = b;
        }
        if (allPresent) {
          const readyPatch = {
            phase: "ready",
            percent: 100,
            downloadedBytes: existingMeta.totalBytes || 0,
            totalBytes: existingMeta.totalBytes || 0,
            version: existingMeta.version || "",
            error: "",
          };
          emitState(pairKey, readyPatch);
          if (displayPairKey !== pairKey) emitState(displayPairKey, readyPatch);
          return {
            pairKey,
            displayPairKey,
            fromLang: existingMeta.fromLang,
            toLang: existingMeta.toLang,
            postProcess,
            version: existingMeta.version,
            gemmPrecision: existingMeta.gemmPrecision || "int8shiftAlphaAll",
            totalBytes: existingMeta.totalBytes || 0,
            glueBytes: cachedGlue,
            wasmBytes: cachedWasm,
            openccBytes: cachedOpencc,
            files,
          };
        }
      }

      const emitBoth = (patch) => {
        const st = emitState(pairKey, patch);
        if (displayPairKey !== pairKey) emitState(displayPairKey, patch);
        return st;
      };

      emitBoth({
        phase: "downloading",
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: "",
      });

      try {
        const manifestBytes = await fetchFromMirrors(`${spec.pkgRef}/manifest.json`);
        const rawManifest = JSON.parse(new TextDecoder().decode(manifestBytes));
        const manifest = validateBergamotManifest(rawManifest);

        const needWasm = !(cachedWasm && cachedWasm.byteLength > 0);
        const needOpenccFetch = needsOpencc && !(cachedOpencc && cachedOpencc.byteLength > 0);
        const totalBytes =
          manifest.totalBytes +
          (needWasm ? BERGAMOT_RUNTIME.wasmSize : 0) +
          (needOpenccFetch ? BERGAMOT_OPENCC.size : 0);
        let downloadedBytes = 0;

        const reportProgress = (delta) => {
          downloadedBytes += delta;
          const pct =
            totalBytes > 0
              ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
              : 0;
          const st = emitBoth({
            phase: "downloading",
            percent: pct,
            downloadedBytes,
            totalBytes,
            version: spec.version,
            error: "",
          });
          if (typeof onProgress === "function") {
            try {
              onProgress(st);
            } catch {
              // Ignore UI callback errors
            }
          }
        };

        const { glueBytes, wasmBytes } = await ensureRuntimeFiles((delta) => {
          if (needWasm) reportProgress(delta);
        });
        const openccBytes = needsOpencc
          ? await ensureOpenccBytes((delta) => {
              if (needOpenccFetch) reportProgress(delta);
            })
          : null;

        const files = {};
        for (const [fileType, fileSpec] of manifest.fileEntries) {
          const cachedFile = await readCacheBytes(`models/${pairKey}/${fileType}`);
          if (cachedFile && cachedFile.byteLength > 0) {
            files[fileType] = cachedFile;
            reportProgress(cachedFile.byteLength);
            continue;
          }
          const partBuffers = [];
          for (const part of fileSpec.parts) {
            const partBytes = await fetchFromMirrors(`${spec.pkgRef}/${part.path}`, {
              expectedSha256: part.sha256 || null,
              onChunk: (delta) => reportProgress(delta),
            });
            partBuffers.push(partBytes);
          }
          const merged =
            partBuffers.length === 1 ? partBuffers[0] : concatUint8Arrays(partBuffers);
          const actual = await computeSha256Hex(merged);
          if (!actual) {
            throw createCodedError(
              Error,
              "ERR_SHA256_UNAVAILABLE",
              `SHA-256 verification unavailable for assembled ${fileType} (Web Crypto crypto.subtle is required).`,
            );
          }
          if (actual.toLowerCase() !== String(fileSpec.sha256).toLowerCase()) {
            throw createCodedError(
              Error,
              "ERR_SHA256_MISMATCH",
              `SHA-256 integrity check failed for assembled ${fileType}`,
            );
          }
          await writeCacheBytes(`models/${pairKey}/${fileType}`, merged);
          files[fileType] = merged;
        }

        const meta = {
          pairKey,
          fromLang: spec.fromLang,
          toLang: spec.toLang,
          version: spec.version,
          gemmPrecision: manifest.gemmPrecision,
          fileTypes: Object.keys(files),
          totalBytes: manifest.totalBytes,
          cachedAt: Date.now(),
        };
        await writeCacheBytes(
          `models/${pairKey}/meta.json`,
          new TextEncoder().encode(JSON.stringify(meta)),
          "application/json",
        );

        const readyState = emitBoth({
          phase: "ready",
          percent: 100,
          downloadedBytes: totalBytes,
          totalBytes: manifest.totalBytes + (needsOpencc ? BERGAMOT_OPENCC.size : 0),
          version: spec.version,
          error: "",
        });
        if (typeof onProgress === "function") {
          try {
            onProgress(readyState);
          } catch {
            // Ignore UI callback errors
          }
        }

        return {
          pairKey,
          displayPairKey,
          fromLang: spec.fromLang,
          toLang: spec.toLang,
          postProcess,
          version: spec.version,
          gemmPrecision: manifest.gemmPrecision,
          totalBytes: manifest.totalBytes,
          glueBytes,
          wasmBytes,
          openccBytes,
          files,
        };
      } catch (err) {
        emitBoth({
          phase: "error",
          error: String(err?.message ?? err),
        });
        throw err;
      }
    })();

    activeDownloads.set(downloadKey, work);
    return work.finally(() => {
      activeDownloads.delete(downloadKey);
    });
  }

  function scheduleIdleUnload() {
    if (idleTimer !== null) clearTimeout(idleTimer);
    if (!idleUnloadMs || idleUnloadMs <= 0) return;
    idleTimer = setTimeout(() => {
      unloadWorker();
    }, idleUnloadMs);
  }

  function unloadWorkerSlot(pairKey) {
    const slot = workerSlots.get(pairKey);
    if (!slot) return;
    workerSlots.delete(pairKey);
    if (slot.worker) {
      try {
        slot.worker.terminate();
      } catch {
        // Ignore terminate error
      }
      slot.worker = null;
    }
    if (
      slot.workerUrl &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      try {
        URL.revokeObjectURL(slot.workerUrl);
      } catch {
        // Ignore revoke error
      }
      slot.workerUrl = null;
    }
    slot.ready = false;
    slot.initPromise = null;
    for (const [, pending] of slot.pendingReqs) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(
        createCodedError(
          Error,
          "ERR_BERGAMOT_WORKER_UNLOADED",
          "Bergamot worker was unloaded.",
        ),
      );
    }
    slot.pendingReqs.clear();
  }

  function unloadWorker(pairKey = null) {
    if (pairKey) {
      unloadWorkerSlot(pairKey);
      if (workerSlots.size === 0 && idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      return;
    }
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    for (const key of Array.from(workerSlots.keys())) {
      unloadWorkerSlot(key);
    }
  }

  // Concurrency guard: skip busy slots (initializing or in-flight requests) during LRU eviction (동시 실행 중인 워커 슬롯 보호).
  function evictLruWorkerSlot(keepPairKey) {
    const limit = Math.max(1, Number(maxWorkers) || BERGAMOT_MAX_WORKERS);
    while (workerSlots.size >= limit) {
      let victimKey = null;
      let victimTime = Infinity;
      for (const [key, slot] of workerSlots.entries()) {
        if (key === keepPairKey) continue;
        const busy = Boolean(slot.initPromise) || slot.pendingReqs.size > 0;
        if (busy) continue;
        if (slot.lastUsed < victimTime) {
          victimTime = slot.lastUsed;
          victimKey = key;
        }
      }
      if (!victimKey) break;
      unloadWorkerSlot(victimKey);
    }
  }

  function postWorkerRequest(slot, msg, transferList = [], { timeoutMs = workerTimeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      if (!slot || !slot.worker) {
        reject(
          createCodedError(
            Error,
            "ERR_BERGAMOT_WORKER_NOT_RUNNING",
            "Bergamot worker is not running.",
          ),
        );
        return;
      }
      const id = nextReqId++;
      let timer = null;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          const pending = slot.pendingReqs.get(id);
          if (!pending) return;
          slot.pendingReqs.delete(id);
          reject(
            createCodedError(
              Error,
              "ERR_BERGAMOT_WORKER_TIMEOUT",
              `Bergamot worker request timed out (${msg.type || "request"}).`,
            ),
          );
        }, timeoutMs);
      }
      slot.pendingReqs.set(id, { resolve, reject, timer });
      try {
        slot.worker.postMessage({ ...msg, id }, transferList);
      } catch (err) {
        if (timer !== null) clearTimeout(timer);
        slot.pendingReqs.delete(id);
        reject(err);
      }
    });
  }

  async function ensureWorkerReady(bundle) {
    const pairKey = bundle.pairKey;
    const needOpencc = Boolean(bundle.openccBytes && bundle.openccBytes.byteLength > 0);
    let slot = workerSlots.get(pairKey);

    while (slot && slot.initPromise) {
      await slot.initPromise;
      slot = workerSlots.get(pairKey);
      if (slot && slot.ready && (!needOpencc || slot.hasOpencc)) {
        slot.lastUsed = Date.now();
        scheduleIdleUnload();
        return slot;
      }
    }
    if (slot && slot.ready && (!needOpencc || slot.hasOpencc)) {
      slot.lastUsed = Date.now();
      scheduleIdleUnload();
      return slot;
    }
    if (slot && needOpencc && !slot.hasOpencc) {
      unloadWorkerSlot(pairKey);
      slot = null;
    }

    if (typeof WorkerCtor !== "function") {
      throw createCodedError(
        Error,
        "ERR_WORKER_UNAVAILABLE",
        "Web Worker is unavailable in this environment.",
      );
    }

    evictLruWorkerSlot(pairKey);

    const glueSource = new TextDecoder().decode(bundle.glueBytes);
    const openccSource = needOpencc
      ? new TextDecoder().decode(bundle.openccBytes)
      : "";
    const workerSource = buildBergamotWorkerSource(glueSource, openccSource);
    const blob = new Blob([workerSource], { type: "text/javascript" });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new WorkerCtor(workerUrl);

    slot = {
      pairKey,
      worker,
      workerUrl,
      hasOpencc: needOpencc,
      pendingReqs: new Map(),
      initPromise: null,
      ready: false,
      lastUsed: Date.now(),
    };
    workerSlots.set(pairKey, slot);

    worker.onmessage = (ev) => {
      const data = ev.data || {};
      const pending = slot.pendingReqs.get(data.id);
      if (!pending) return;
      slot.pendingReqs.delete(data.id);
      if (pending.timer) clearTimeout(pending.timer);
      if (data.type === "error") {
        pending.reject(
          createCodedError(
            Error,
            "ERR_BERGAMOT_WORKER_ERROR",
            data.message || "Bergamot worker error.",
          ),
        );
      } else {
        pending.resolve(data);
      }
    };
    worker.onerror = (ev) => {
      const err = createCodedError(
        Error,
        "ERR_BERGAMOT_WORKER_CRASHED",
        ev?.message || "Bergamot worker crashed.",
      );
      for (const [, pending] of slot.pendingReqs) {
        if (pending.timer) clearTimeout(pending.timer);
        pending.reject(err);
      }
      slot.pendingReqs.clear();
      unloadWorkerSlot(pairKey);
    };

    slot.initPromise = (async () => {
      const transferList = [];
      const wasmCopy = bundle.wasmBytes.slice().buffer;
      transferList.push(wasmCopy);
      const filesPayload = {};
      for (const [ft, bytes] of Object.entries(bundle.files)) {
        const bufCopy = bytes.slice().buffer;
        filesPayload[ft] = bufCopy;
        transferList.push(bufCopy);
      }

      await postWorkerRequest(
        slot,
        {
          type: "init",
          pairKey: bundle.pairKey,
          fromLang: bundle.fromLang,
          toLang: bundle.toLang,
          gemmPrecision: bundle.gemmPrecision,
          wasmBuffer: wasmCopy,
          files: filesPayload,
        },
        transferList,
      );
      slot.ready = true;
      slot.lastUsed = Date.now();
      scheduleIdleUnload();
    })();

    try {
      await slot.initPromise;
      return slot;
    } catch (err) {
      unloadWorkerSlot(pairKey);
      throw err;
    } finally {
      if (slot) slot.initPromise = null;
    }
  }

  async function runPairBatch(fromLang, toLang, lines, { onStatus = null, step = "direct" } = {}) {
    if (!lines || lines.length === 0) return [];
    const bundle = await ensurePairDownloaded(fromLang, toLang, {
      onProgress: (st) => {
        if (typeof onStatus === "function") {
          onStatus({
            phase: "downloading",
            pairKey: `${normalizeBergamotLang(fromLang)}->${normalizeBergamotLang(toLang)}`,
            step,
            percent: st.percent,
            downloadedBytes: st.downloadedBytes,
            totalBytes: st.totalBytes,
          });
        }
      },
    });
    const slot = await ensureWorkerReady(bundle);
    const res = await postWorkerRequest(slot, {
      type: "translate",
      lines,
      postProcess: bundle.postProcess || "",
    });
    slot.lastUsed = Date.now();
    scheduleIdleUnload();
    return Array.isArray(res.lines) ? res.lines : [];
  }

  async function translate(text, settings, { onStatus = null } = {}) {
    const input = String(text ?? "");
    if (!input.trim()) return "";

    const toLang = normalizeBergamotLang(settings?.targetLang || "ko");
    const glossaryEntries =
      typeof resolveActiveGlossaryEntries === "function"
        ? resolveActiveGlossaryEntries(settings, { engine: "bergamot" })
        : [];
    const prepared = prepareBergamotSegments(input, glossaryEntries);
    if (prepared.translatableIndices.length === 0) {
      return input;
    }

    const docLang = detectBergamotSourceLang(input, toLang, langDeps);
    const linePlans = [];
    const pieces = [];
    const charsByLang = new Map();
    let totalDocChars = 0;

    const textLangFn = langDeps.detectTextLanguageFn || detectTextLanguage;
    for (const segIdx of prepared.translatableIndices) {
      const maskedLine = prepared.segments[segIdx].masked;
      const lineInfo = textLangFn(maskedLine);
      const rawPieces = lineInfo.mixed
        ? splitMixedBergamotLine(maskedLine)
        : [{ text: maskedLine, sep: "" }];
      const startPieceIdx = pieces.length;
      for (const p of rawPieces) {
        const pieceInfo = textLangFn(p.text);
        const fromLang = detectBergamotSegmentLang(p.text, docLang, langDeps);
        const charCount = pieceInfo.total || 0;
        if (fromLang && charCount > 0) {
          totalDocChars += charCount;
          charsByLang.set(fromLang, (charsByLang.get(fromLang) || 0) + charCount);
        }
        pieces.push({
          text: p.text,
          sep: p.sep,
          fromLang,
          route: null,
          output: p.text,
        });
      }
      linePlans.push({
        start: startPieceIdx,
        count: rawPieces.length,
      });
    }

    // Avoid pulling a ~20MB extra pivot model (e.g. ko->en) for an English bubble
    // just because of a few quoted words or a short header/footer in another script
    // (영어 문서 내 소수 비영어 인용 때문에 피벗 모델 추가 다운로드 방지).
    // Unsupported pairs must fail explicitly without unasked external fallback (미지원 쌍은 임의 폴백 없이 명시 오류 반환).
    for (const piece of pieces) {
      let fromLang = piece.fromLang;
      if (
        fromLang &&
        fromLang !== docLang &&
        fromLang !== toLang &&
        fromLang !== "en"
      ) {
        const langChars = charsByLang.get(fromLang) || 0;
        const share = totalDocChars > 0 ? langChars / totalDocChars : 0;
        if (langChars < 15 || share < 0.12) {
          fromLang = docLang;
        }
      }
      const route = fromLang
        ? resolveBergamotRoute(fromLang, toLang)
        : { mode: "noop", fromLang: "", toLang, pairKey: "", steps: [] };
      if (route.mode === "unsupported") {
        throw createCodedError(
          RangeError,
          "ERR_BERGAMOT_UNSUPPORTED_PAIR",
          `Unsupported language pair: ${route.fromLang}->${route.toLang} (supported non-English sources: ${BERGAMOT_PIVOT_SOURCE_LANGS.join(", ")})`,
          { fromLang: route.fromLang, toLang: route.toLang },
        );
      }
      piece.fromLang = fromLang;
      piece.route = route;
    }

    const pivotBySource = new Map();
    const directByPair = new Map();
    const pushDirect = (fromLang, target, pieceIdx, pieceText) => {
      const key = `${fromLang}->${target}`;
      let group = directByPair.get(key);
      if (!group) {
        group = { fromLang, toLang: target, items: [] };
        directByPair.set(key, group);
      }
      group.items.push({ pieceIdx, text: pieceText });
    };

    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (piece.route.mode === "noop") continue;
      if (piece.route.mode === "pivot") {
        let group = pivotBySource.get(piece.route.fromLang);
        if (!group) {
          group = [];
          pivotBySource.set(piece.route.fromLang, group);
        }
        group.push({ pieceIdx: i, text: piece.text });
      } else if (piece.route.mode === "direct") {
        pushDirect(piece.route.fromLang, toLang, i, piece.text);
      }
    }

    // Pass 1: Pivot non-English source segments to English, then merge into en->target batch.
    for (const [srcLang, items] of pivotBySource.entries()) {
      const enLines = await runPairBatch(
        srcLang,
        "en",
        items.map((it) => it.text),
        { onStatus, step: "pivot-source" },
      );
      for (let idx = 0; idx < items.length; idx += 1) {
        const enText = enLines[idx] ?? items[idx].text;
        pushDirect("en", toLang, items[idx].pieceIdx, enText);
      }
    }

    // Pass 2: Execute direct translations (including pivoted English results combined with native English segments).
    for (const group of directByPair.values()) {
      const translated = await runPairBatch(
        group.fromLang,
        group.toLang,
        group.items.map((it) => it.text),
        { onStatus, step: "direct" },
      );
      for (let idx = 0; idx < group.items.length; idx += 1) {
        const item = group.items[idx];
        pieces[item.pieceIdx].output = translated[idx] ?? item.text;
      }
    }

    const translatedLines = linePlans.map((plan) => {
      let joined = "";
      for (let k = 0; k < plan.count; k += 1) {
        const piece = pieces[plan.start + k];
        joined += `${piece.output}${piece.sep}`;
      }
      return joined;
    });

    return reassembleBergamotSegments(prepared, translatedLines, { targetLang: toLang });
  }

  async function downloadModelForTarget(targetLang, { onProgress = null } = {}) {
    const pair = resolveBergamotDefaultPair(targetLang);
    return ensurePairDownloaded(pair.fromLang, pair.toLang, { onProgress });
  }

  async function removeModelPair(pairKey) {
    const [fromRaw, toRaw] = String(pairKey || "").split("->");
    if (!fromRaw || !toRaw) return { pairKey: String(pairKey || ""), removed: false };
    const fromLang = normalizeBergamotLang(fromRaw);
    const toLang = normalizeBergamotLang(toRaw);
    const displayPairKey = `${fromLang}->${toLang}`;
    const spec = getBergamotModelSpec(fromLang, toLang);
    const storagePairKey = spec ? spec.pairKey : displayPairKey;
    unloadWorker(storagePairKey);
    await deleteCachePrefix(`models/${storagePairKey}/`);
    const idlePatch = {
      phase: "idle",
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      version: "",
      error: "",
    };
    emitState(storagePairKey, idlePatch);
    if (displayPairKey !== storagePairKey) emitState(displayPairKey, idlePatch);
    return { pairKey: displayPairKey, removed: true };
  }

  async function removeModelForTarget(targetLang) {
    const pair = resolveBergamotDefaultPair(targetLang);
    return removeModelPair(pair.pairKey);
  }

  async function getInstalledPivotModels() {
    const installed = [];
    for (const srcLang of BERGAMOT_PIVOT_SOURCE_LANGS) {
      const pairKey = `${srcLang}->en`;
      const st = await getModelStatus(pairKey);
      if (st.installed) installed.push(st);
    }
    return installed;
  }

  function dispose() {
    unloadWorker();
    listeners.clear();
  }

  return {
    translate,
    getModelStatus,
    getInstalledPivotModels,
    downloadModelForTarget,
    removeModelForTarget,
    removeModelPair,
    subscribe,
    unloadWorker,
    dispose,
  };
}
