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

function detectBergamotSourceLang(text, targetLang) {
  const target = normalizeBergamotLang(targetLang);
  if (target !== "en") {
    return "en";
  }
  const clean = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  let hangul = 0;
  let kana = 0;
  let hanzi = 0;
  let cyrillic = 0;
  let arabic = 0;
  let latin = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean.charCodeAt(i);
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3131 && c <= 0x318e)) {
      hangul += 1;
    } else if ((c >= 0x3040 && c <= 0x309f) || (c >= 0x30a0 && c <= 0x30ff)) {
      kana += 1;
    } else if (c >= 0x4e00 && c <= 0x9fff) {
      hanzi += 1;
    } else if (c >= 0x0400 && c <= 0x04ff) {
      cyrillic += 1;
    } else if (c >= 0x0600 && c <= 0x06ff) {
      arabic += 1;
    } else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      latin += 1;
    }
  }
  const total = hangul + kana + hanzi + cyrillic + arabic + latin;
  if (total === 0) return "en";
  if (hangul >= kana && hangul >= hanzi && hangul / total >= 0.15) return "ko";
  if (kana >= 3 && (kana + hanzi) / total >= 0.15) return "ja";
  if (hanzi / total >= 0.15) return "zh";
  if (cyrillic / total >= 0.2) return "ru";
  if (arabic / total >= 0.2) return "ar";
  return "en";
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

function validateBergamotManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || !manifest.files) {
    throw new Error("Invalid Bergamot model manifest.");
  }
  const f = manifest.files;
  const hasVocab = Boolean(f.vocab || (f.srcvocab && f.trgvocab));
  if (!f.model || !f.lex || !hasVocab) {
    throw new Error("Incomplete Bergamot model manifest (missing model/lex/vocab).");
  }
  const fileEntries = Object.entries(f).filter(
    ([, spec]) => spec && Array.isArray(spec.parts) && spec.parts.length > 0,
  );
  const totalBytes = fileEntries.reduce(
    (sum, [, spec]) => sum + (Number(spec.size) || 0),
    0,
  );
  return {
    gemmPrecision:
      typeof manifest.gemmPrecision === "string" && manifest.gemmPrecision.trim()
        ? manifest.gemmPrecision.trim()
        : "int8shiftAlphaAll",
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

function prepareBergamotSegments(text) {
  const input = String(text ?? "");
  if (!input) return { segments: [], translatableIndices: [] };

  const fenceParts = input.split(/(```[\s\S]*?```)/g);
  const segments = [];
  const translatableIndices = [];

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
      const { masked, tokens } = protectBergamotInline(core);
      const idx = segments.length;
      segments.push({
        kind: "translate",
        lead,
        trail,
        masked,
        tokens,
      });
      translatableIndices.push(idx);
    }
  }

  return { segments, translatableIndices };
}

function reassembleBergamotSegments(prepared, translatedLines) {
  let cursor = 0;
  return prepared.segments
    .map((seg) => {
      if (seg.kind === "raw") return seg.text;
      const rawOut = translatedLines[cursor] ?? seg.masked;
      cursor += 1;
      const restored = restoreBergamotInline(rawOut, seg.tokens);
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
} = {}) {
  const memoryStore = new Map();
  const listeners = new Set();
  const activeDownloads = new Map();
  const stateByPair = new Map();
  let worker = null;
  let workerUrl = null;
  let workerHasOpencc = false;
  let loadedPairKey = "";
  let workerInitPromise = null;
  let idleTimer = null;
  let nextReqId = 1;
  const pendingReqs = new Map();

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
    const cache = await openCache();
    if (cache) {
      const keys = await cache.keys();
      for (const req of keys) {
        if (req.url.startsWith(fullPrefix)) {
          await cache.delete(req);
        }
      }
    }
    for (const k of [...memoryStore.keys()]) {
      if (k.startsWith(fullPrefix)) memoryStore.delete(k);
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

  async function fetchBytesWithProgress(url, { expectedSha256 = null, onChunk = null } = {}) {
    if (typeof fetchImpl !== "function") {
      throw new Error("fetch is unavailable in this environment.");
    }
    const res = await fetchImpl(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} while downloading ${url}`);
    }
    let bytes;
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          if (typeof onChunk === "function") {
            try {
              onChunk(value.byteLength, received);
            } catch {
              // Ignore progress callback error
            }
          }
        }
      }
      bytes = concatUint8Arrays(chunks);
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
      if (typeof onChunk === "function") {
        try {
          onChunk(bytes.byteLength, bytes.byteLength);
        } catch {
          // Ignore progress callback error
        }
      }
    }

    if (expectedSha256) {
      const actual = await computeSha256Hex(bytes);
      if (actual && actual.toLowerCase() !== String(expectedSha256).toLowerCase()) {
        throw new Error(`SHA-256 integrity check failed for ${url}`);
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
    throw lastError || new Error(`Failed to download ${relPath}`);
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
      bytes = await fetchFromMirrors(
        `${BERGAMOT_OPENCC.pkg}/${BERGAMOT_OPENCC.jsPath}`,
        {
          expectedSha256: BERGAMOT_OPENCC.jsSha256,
          onChunk: (delta) => onChunk?.(delta),
        },
      );
      await writeCacheBytes(key, bytes, "text/javascript; charset=utf-8");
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
      throw new Error(
        `Firefox Bergamot offline model is not available for ${normalizeBergamotLang(fromLang)}->${normalizeBergamotLang(toLang)}.`,
      );
    }
    const { pairKey, displayPairKey, postProcess } = spec;
    const needsOpencc = postProcess === "cn2twp";
    const downloadKey = needsOpencc ? displayPairKey : pairKey;
    const existing = activeDownloads.get(downloadKey);
    if (existing) {
      if (typeof onProgress === "function") {
        const unsub = subscribe((k, st) => {
          if ((k === downloadKey || k === pairKey) && st.phase === "downloading") {
            onProgress(st);
          }
        });
        return existing.finally(unsub);
      }
      return existing;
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
          if (fileSpec.sha256) {
            const actual = await computeSha256Hex(merged);
            if (actual && actual.toLowerCase() !== String(fileSpec.sha256).toLowerCase()) {
              throw new Error(`SHA-256 integrity check failed for assembled ${fileType}`);
            }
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

  function unloadWorker() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // Ignore terminate error
      }
      worker = null;
    }
    if (workerUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(workerUrl);
      } catch {
        // Ignore revoke error
      }
      workerUrl = null;
    }
    loadedPairKey = "";
    workerHasOpencc = false;
    workerInitPromise = null;
    for (const [, pending] of pendingReqs) {
      pending.reject(new Error("Bergamot worker was unloaded."));
    }
    pendingReqs.clear();
  }

  function postWorkerRequest(msg, transferList = []) {
    return new Promise((resolve, reject) => {
      if (!worker) {
        reject(new Error("Bergamot worker is not running."));
        return;
      }
      const id = nextReqId++;
      pendingReqs.set(id, { resolve, reject });
      try {
        worker.postMessage({ ...msg, id }, transferList);
      } catch (err) {
        pendingReqs.delete(id);
        reject(err);
      }
    });
  }

  async function ensureWorkerReady(bundle) {
    const needOpencc = Boolean(bundle.openccBytes && bundle.openccBytes.byteLength > 0);
    while (workerInitPromise) {
      await workerInitPromise;
      if (worker && loadedPairKey === bundle.pairKey && (!needOpencc || workerHasOpencc)) {
        scheduleIdleUnload();
        return;
      }
    }
    if (worker && loadedPairKey === bundle.pairKey && (!needOpencc || workerHasOpencc)) {
      scheduleIdleUnload();
      return;
    }

    workerInitPromise = (async () => {
      if (typeof WorkerCtor !== "function") {
        throw new Error("Web Worker is unavailable in this environment.");
      }
      if (worker && needOpencc && !workerHasOpencc) {
        unloadWorker();
      }
      if (!worker) {
        const glueSource = new TextDecoder().decode(bundle.glueBytes);
        const openccSource = needOpencc
          ? new TextDecoder().decode(bundle.openccBytes)
          : "";
        const workerSource = buildBergamotWorkerSource(glueSource, openccSource);
        const blob = new Blob([workerSource], { type: "text/javascript" });
        workerUrl = URL.createObjectURL(blob);
        worker = new WorkerCtor(workerUrl);
        workerHasOpencc = needOpencc;
        worker.onmessage = (ev) => {
          const data = ev.data || {};
          const pending = pendingReqs.get(data.id);
          if (!pending) return;
          pendingReqs.delete(data.id);
          if (data.type === "error") {
            pending.reject(new Error(data.message || "Bergamot worker error."));
          } else {
            pending.resolve(data);
          }
        };
        worker.onerror = (ev) => {
          const err = new Error(ev?.message || "Bergamot worker crashed.");
          for (const [, pending] of pendingReqs) {
            pending.reject(err);
          }
          pendingReqs.clear();
          unloadWorker();
        };
      }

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
      loadedPairKey = bundle.pairKey;
      scheduleIdleUnload();
    })();

    try {
      await workerInitPromise;
    } finally {
      workerInitPromise = null;
    }
  }

  async function translate(text, settings, { onStatus = null } = {}) {
    const input = String(text ?? "");
    if (!input.trim()) return "";

    const pair = resolveBergamotPair(input, settings?.targetLang || "ko");
    if (pair.fromLang === pair.toLang) {
      return input;
    }

    const prepared = prepareBergamotSegments(input);
    if (prepared.translatableIndices.length === 0) {
      return input;
    }

    const bundle = await ensurePairDownloaded(pair.fromLang, pair.toLang, {
      onProgress: (st) => {
        if (typeof onStatus === "function") {
          onStatus({
            phase: "downloading",
            pairKey: pair.pairKey,
            percent: st.percent,
            downloadedBytes: st.downloadedBytes,
            totalBytes: st.totalBytes,
          });
        }
      },
    });

    await ensureWorkerReady(bundle);
    const linesToTranslate = prepared.translatableIndices.map(
      (idx) => prepared.segments[idx].masked,
    );
    const res = await postWorkerRequest({
      type: "translate",
      lines: linesToTranslate,
      postProcess: bundle.postProcess || "",
    });
    scheduleIdleUnload();

    return reassembleBergamotSegments(prepared, res.lines || []);
  }

  async function downloadModelForTarget(targetLang, { onProgress = null } = {}) {
    const pair = resolveBergamotDefaultPair(targetLang);
    return ensurePairDownloaded(pair.fromLang, pair.toLang, { onProgress });
  }

  async function removeModelForTarget(targetLang) {
    const pair = resolveBergamotDefaultPair(targetLang);
    const spec = getBergamotModelSpec(pair.fromLang, pair.toLang);
    const storagePairKey = spec ? spec.pairKey : pair.pairKey;
    if (loadedPairKey === storagePairKey) {
      unloadWorker();
    }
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
    if (pair.pairKey !== storagePairKey) emitState(pair.pairKey, idlePatch);
    return { pairKey: pair.pairKey, removed: true };
  }

  function dispose() {
    unloadWorker();
    listeners.clear();
  }

  return {
    translate,
    getModelStatus,
    downloadModelForTarget,
    removeModelForTarget,
    subscribe,
    unloadWorker,
    dispose,
  };
}
