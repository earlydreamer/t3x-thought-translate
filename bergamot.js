// Offline deterministic local NMT engine (Firefox Bergamot WASM) for t3x-thought-translate.
// Executed inside `new Function("host", code)` before translators.js and web.js — do NOT use import/export.

const BERGAMOT_CACHE_NAME = "t3x-thought-translate-bergamot-v1";
const BERGAMOT_CACHE_ORIGIN = "https://t3x-bergamot.local";
const BERGAMOT_GLUE_SHA256 =
  "972fa0450146fe06f4006a2ba56e8c4834403e27873cfe47fb3ba85aa7b9b082";
const BERGAMOT_GLUE_URLS = Object.freeze([
  "https://cdn.jsdelivr.net/gh/mozilla-firefox/firefox@2c8de06acae0/toolkit/components/translations/bergamot-translator/bergamot-translator.js",
  "https://raw.githubusercontent.com/mozilla-firefox/firefox/2c8de06acae0/toolkit/components/translations/bergamot-translator/bergamot-translator.js",
]);
const MOZILLA_RS_WASM_URL =
  "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-wasm/records";
const MOZILLA_RS_MODELS_URL =
  "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records";
const MOZILLA_CDN_BASE =
  "https://firefox-settings-attachments.cdn.mozilla.net/";
const BERGAMOT_WASM_MAJOR = 3;
const BERGAMOT_IDLE_UNLOAD_MS = 10 * 60 * 1000;

function compareSemverDesc(a, b) {
  const pa = String(a || "0")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return db - da;
  }
  return 0;
}

function normalizeBergamotLang(lang) {
  const raw = String(lang || "").trim();
  const lower = raw.toLowerCase();
  if (lower === "zh-cn" || lower === "zh-hans" || lower === "zh") {
    return "zh-Hans";
  }
  if (lower === "ko" || lower.startsWith("ko-")) return "ko";
  if (lower === "ja" || lower.startsWith("ja-")) return "ja";
  if (lower === "en" || lower.startsWith("en-")) return "en";
  return raw;
}

function detectBergamotSourceLang(text, targetLang) {
  const target = normalizeBergamotLang(targetLang);
  if (target !== "en") {
    // T3 Code reasoning output is overwhelmingly English when translating into CJK targets.
    return "en";
  }
  const clean = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  let hangul = 0;
  let kana = 0;
  let hanzi = 0;
  let latin = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean.charCodeAt(i);
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3131 && c <= 0x318e)) {
      hangul += 1;
    } else if ((c >= 0x3040 && c <= 0x309f) || (c >= 0x30a0 && c <= 0x30ff)) {
      kana += 1;
    } else if (c >= 0x4e00 && c <= 0x9fff) {
      hanzi += 1;
    } else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      latin += 1;
    }
  }
  const total = hangul + kana + hanzi + latin;
  if (total === 0) return "en";
  if (hangul >= kana && hangul >= hanzi && hangul / total >= 0.15) return "ko";
  if (kana >= 3 && (kana + hanzi) / total >= 0.15) return "ja";
  if (hanzi / total >= 0.15) return "zh-Hans";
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

function isStableBergamotRecord(record) {
  const ver = String(record?.version || "");
  if (/[a-z]/i.test(ver)) return false; // Exclude alpha/beta versions like 2.0a1
  const expr = String(record?.filter_expression || "");
  if (/nightly|beta|default/i.test(expr)) return false;
  return true;
}

function isAndroidOnlyFilter(expr) {
  return /OS\s*==\s*['"]Android['"]/i.test(String(expr || ""));
}

function selectBergamotWasmRecord(records, majorVersion = BERGAMOT_WASM_MAJOR) {
  if (!Array.isArray(records)) return null;
  const matches = records.filter((rec) => {
    if (rec?.name !== "bergamot-translator") return false;
    const major = parseInt(String(rec.version || "").split(".")[0], 10);
    return major === majorVersion && Boolean(rec?.attachment?.location);
  });
  matches.sort((a, b) => compareSemverDesc(a.version, b.version));
  return matches[0] || null;
}

function selectBergamotModelRecords(records, fromLang, toLang) {
  if (!Array.isArray(records)) return null;
  const from = normalizeBergamotLang(fromLang);
  const to = normalizeBergamotLang(toLang);
  const groups = new Map();

  for (const rec of records) {
    if (rec?.fromLang !== from || rec?.toLang !== to) continue;
    if (!isStableBergamotRecord(rec)) continue;
    if (!rec?.fileType || !rec?.attachment?.location) continue;
    const version = String(rec.version || "");
    const androidOnly = isAndroidOnlyFilter(rec.filter_expression);
    const key = `${version}|${androidOnly ? "android" : "desktop"}`;
    if (!groups.has(key)) {
      groups.set(key, {
        pairKey: `${from}->${to}`,
        fromLang: from,
        toLang: to,
        version,
        androidOnly,
        files: {},
      });
    }
    const group = groups.get(key);
    if (!group.files[rec.fileType]) {
      group.files[rec.fileType] = rec;
    }
  }

  const valid = [];
  for (const group of groups.values()) {
    const f = group.files;
    const hasVocab = Boolean(f.vocab || (f.srcvocab && f.trgvocab));
    if (!f.model || !f.lex || !hasVocab) continue;
    const fileList = [f.model, f.lex, ...(f.vocab ? [f.vocab] : [f.srcvocab, f.trgvocab])];
    const totalBytes = fileList.reduce(
      (sum, r) => sum + (Number(r.attachment?.size) || 0),
      0,
    );
    valid.push({ ...group, totalBytes });
  }

  if (valid.length === 0) return null;

  // Prefer desktop/general builds first, then newest SemVer within the tier.
  valid.sort((a, b) => {
    if (a.androidOnly !== b.androidOnly) return a.androidOnly ? 1 : -1;
    return compareSemverDesc(a.version, b.version);
  });
  return valid[0];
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

  // Split out fenced code blocks first so code fences are never translated.
  const fenceParts = input.split(/(```[\s\S]*?```)/g);
  const segments = [];
  const translatableIndices = [];

  for (const part of fenceParts) {
    if (!part) continue;
    if (part.startsWith("```") && part.endsWith("```")) {
      segments.push({ kind: "raw", text: part });
      continue;
    }
    // Preserve exact newline boundaries (\n, \n\n, etc.) line by line.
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

function buildBergamotWorkerSource(glueSource) {
  return [
    String(glueSource || ""),
    `
;(function () {
  var bergamot = null;
  var currentModel = null;
  var currentService = null;
  var currentPairKey = "";
  var currentMemory = [];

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
    if (typeof loadBergamot !== "function") {
      return Promise.reject(new Error("loadBergamot is not defined in worker."));
    }
    return new Promise(function (resolve, reject) {
      var mod = loadBergamot({
        INITIAL_MEMORY: 41943040,
        wasmBinary: wasmBuffer,
        onRuntimeInitialized: function () {
          Promise.resolve().then(function () {
            bergamot = mod;
            resolve(mod);
          });
        },
        onAbort: function (reason) {
          reject(new Error("Bergamot WASM aborted: " + String(reason)));
        },
        print: function () {},
        printErr: function () {},
      });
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
    var modelName = String(payload.modelFilename || "");
    var precision = modelName.endsWith(".intgemm8.bin") || !modelName.endsWith(".intgemm.bin")
      ? "int8shiftAlphaAll"
      : "int8shiftAll";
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
      "alignment: soft",
    ].join("\\n");
    currentModel = new mod.TranslationModel(
      payload.fromLang,
      payload.toLang,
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
            message: String(err && err.message ? err.message : err),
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
          out.push(responses.get(j).getTranslatedText());
        }
        vecStr.delete();
        vecOpt.delete();
        responses.delete();
        self.postMessage({
          type: "result",
          id: id,
          lines: out,
          elapsedMs: Date.now() - t0,
        });
      } catch (err) {
        self.postMessage({
          type: "error",
          id: id,
          message: String(err && err.message ? err.message : err),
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
`,
  ].join("\n");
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

function createBergamotManager({
  fetchImpl = typeof fetch === "function" ? fetch.bind(globalThis) : null,
  cachesImpl = typeof caches !== "undefined" ? caches : null,
  WorkerCtor = typeof Worker === "function" ? Worker : null,
  idleUnloadMs = BERGAMOT_IDLE_UNLOAD_MS,
} = {}) {
  const memoryStore = new Map(); // Fallback when Cache API is unavailable (e.g. unit tests)
  const listeners = new Set();
  const activeDownloads = new Map();
  let stateByPair = new Map(); // pairKey -> { phase, percent, downloadedBytes, totalBytes, version, error }
  let worker = null;
  let workerUrl = null;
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
      bytes = new Uint8Array(received);
      let offset = 0;
      for (const c of chunks) {
        bytes.set(c, offset);
        offset += c.byteLength;
      }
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

  async function ensureGlueBytes() {
    const cached = await readCacheBytes("runtime/bergamot-translator.js");
    if (cached && cached.byteLength > 0) return cached;
    let lastError = null;
    for (const url of BERGAMOT_GLUE_URLS) {
      try {
        const bytes = await fetchBytesWithProgress(url, {
          expectedSha256: BERGAMOT_GLUE_SHA256,
        });
        await writeCacheBytes(
          "runtime/bergamot-translator.js",
          bytes,
          "text/javascript; charset=utf-8",
        );
        return bytes;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("Failed to download Bergamot runtime glue.");
  }

  async function ensureWasmBytes(onChunk) {
    const cached = await readCacheBytes(`runtime/bergamot-v${BERGAMOT_WASM_MAJOR}.wasm`);
    if (cached && cached.byteLength > 0) {
      if (typeof onChunk === "function") onChunk(cached.byteLength);
      return cached;
    }
    const res = await fetchImpl(MOZILLA_RS_WASM_URL);
    if (!res.ok) {
      throw new Error(`Failed to fetch Mozilla WASM catalog (HTTP ${res.status}).`);
    }
    const payload = await res.json();
    const rec = selectBergamotWasmRecord(payload?.data, BERGAMOT_WASM_MAJOR);
    if (!rec) {
      throw new Error(`Bergamot WASM v${BERGAMOT_WASM_MAJOR} record not found.`);
    }
    const bytes = await fetchBytesWithProgress(
      `${MOZILLA_CDN_BASE}${rec.attachment.location}`,
      {
        expectedSha256: rec.attachment.hash || null,
        onChunk: (delta) => onChunk?.(delta),
      },
    );
    await writeCacheBytes(
      `runtime/bergamot-v${BERGAMOT_WASM_MAJOR}.wasm`,
      bytes,
      "application/wasm",
    );
    return bytes;
  }

  async function getModelStatus(pairOrTargetLang) {
    const pairKey = String(pairOrTargetLang || "").includes("->")
      ? String(pairOrTargetLang)
      : resolveBergamotDefaultPair(pairOrTargetLang).pairKey;
    const live = stateByPair.get(pairKey);
    if (live && live.phase === "downloading") {
      return {
        pairKey,
        installed: false,
        downloading: true,
        percent: live.percent,
        downloadedBytes: live.downloadedBytes,
        totalBytes: live.totalBytes,
        version: live.version || "",
        error: live.error || "",
      };
    }
    const meta = await readPairMeta(pairKey);
    const hasGlue = Boolean(await readCacheBytes("runtime/bergamot-translator.js"));
    const hasWasm = Boolean(
      await readCacheBytes(`runtime/bergamot-v${BERGAMOT_WASM_MAJOR}.wasm`),
    );
    const installed = Boolean(meta && hasGlue && hasWasm);
    return {
      pairKey,
      installed,
      downloading: false,
      percent: installed ? 100 : 0,
      downloadedBytes: installed ? meta.totalBytes || 0 : 0,
      totalBytes: meta?.totalBytes || 0,
      version: meta?.version || "",
      error: live?.error || "",
    };
  }

  async function ensurePairDownloaded(fromLang, toLang, { onProgress = null } = {}) {
    const pairKey = `${normalizeBergamotLang(fromLang)}->${normalizeBergamotLang(toLang)}`;
    const existing = activeDownloads.get(pairKey);
    if (existing) {
      if (typeof onProgress === "function") {
        const unsub = subscribe((k, st) => {
          if (k === pairKey && st.phase === "downloading") {
            onProgress(st);
          }
        });
        return existing.finally(unsub);
      }
      return existing;
    }

    const work = (async () => {
      const existingMeta = await readPairMeta(pairKey);
      const cachedGlue = await readCacheBytes("runtime/bergamot-translator.js");
      const cachedWasm = await readCacheBytes(
        `runtime/bergamot-v${BERGAMOT_WASM_MAJOR}.wasm`,
      );
      if (existingMeta && cachedGlue && cachedWasm) {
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
          emitState(pairKey, {
            phase: "ready",
            percent: 100,
            downloadedBytes: existingMeta.totalBytes || 0,
            totalBytes: existingMeta.totalBytes || 0,
            version: existingMeta.version || "",
            error: "",
          });
          return {
            pairKey,
            fromLang: existingMeta.fromLang,
            toLang: existingMeta.toLang,
            version: existingMeta.version,
            modelFilename: existingMeta.modelFilename || "",
            totalBytes: existingMeta.totalBytes || 0,
            glueBytes: cachedGlue,
            wasmBytes: cachedWasm,
            files,
          };
        }
      }

      emitState(pairKey, {
        phase: "downloading",
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: "",
      });

      try {
        if (typeof fetchImpl !== "function") {
          throw new Error("fetch is unavailable in this environment.");
        }
        const catalogRes = await fetchImpl(MOZILLA_RS_MODELS_URL);
        if (!catalogRes.ok) {
          throw new Error(
            `Failed to fetch Mozilla Translations model catalog (HTTP ${catalogRes.status}).`,
          );
        }
        const catalog = await catalogRes.json();
        const selected = selectBergamotModelRecords(catalog?.data, fromLang, toLang);
        if (!selected) {
          throw new Error(
            `Firefox Bergamot offline model is not available for ${pairKey}.`,
          );
        }

        const fileEntries = Object.entries(selected.files);
        const estimatedWasmBytes = cachedWasm ? 0 : 4_960_506;
        const totalBytes = selected.totalBytes + estimatedWasmBytes;
        let downloadedBytes = 0;

        const reportProgress = (delta) => {
          downloadedBytes += delta;
          const pct = totalBytes > 0
            ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
            : 0;
          const st = emitState(pairKey, {
            phase: "downloading",
            percent: pct,
            downloadedBytes,
            totalBytes,
            version: selected.version,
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

        const glueBytes = await ensureGlueBytes();
        const wasmBytes = await ensureWasmBytes((delta) => {
          if (!cachedWasm) reportProgress(delta);
        });

        const files = {};
        for (const [fileType, rec] of fileEntries) {
          const cachedFile = await readCacheBytes(`models/${pairKey}/${fileType}`);
          if (cachedFile && cachedFile.byteLength > 0) {
            files[fileType] = cachedFile;
            reportProgress(cachedFile.byteLength);
            continue;
          }
          const bytes = await fetchBytesWithProgress(
            `${MOZILLA_CDN_BASE}${rec.attachment.location}`,
            {
              expectedSha256: rec.attachment.hash || null,
              onChunk: (delta) => reportProgress(delta),
            },
          );
          await writeCacheBytes(`models/${pairKey}/${fileType}`, bytes);
          files[fileType] = bytes;
        }

        const meta = {
          pairKey,
          fromLang: selected.fromLang,
          toLang: selected.toLang,
          version: selected.version,
          modelFilename: selected.files.model?.attachment?.filename || "",
          fileTypes: Object.keys(files),
          totalBytes: selected.totalBytes,
          cachedAt: Date.now(),
        };
        await writeCacheBytes(
          `models/${pairKey}/meta.json`,
          new TextEncoder().encode(JSON.stringify(meta)),
          "application/json",
        );

        const readyState = emitState(pairKey, {
          phase: "ready",
          percent: 100,
          downloadedBytes: totalBytes,
          totalBytes: selected.totalBytes,
          version: selected.version,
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
          fromLang: selected.fromLang,
          toLang: selected.toLang,
          version: selected.version,
          modelFilename: meta.modelFilename,
          totalBytes: selected.totalBytes,
          glueBytes,
          wasmBytes,
          files,
        };
      } catch (err) {
        emitState(pairKey, {
          phase: "error",
          error: String(err?.message ?? err),
        });
        throw err;
      }
    })();

    activeDownloads.set(pairKey, work);
    return work.finally(() => {
      activeDownloads.delete(pairKey);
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
    while (workerInitPromise) {
      await workerInitPromise;
      if (worker && loadedPairKey === bundle.pairKey) {
        scheduleIdleUnload();
        return;
      }
    }
    if (worker && loadedPairKey === bundle.pairKey) {
      scheduleIdleUnload();
      return;
    }

    workerInitPromise = (async () => {
      if (typeof WorkerCtor !== "function") {
        throw new Error("Web Worker is unavailable in this environment.");
      }
      if (!worker) {
        const glueSource = new TextDecoder().decode(bundle.glueBytes);
        const workerSource = buildBergamotWorkerSource(glueSource);
        const blob = new Blob([workerSource], { type: "text/javascript" });
        workerUrl = URL.createObjectURL(blob);
        worker = new WorkerCtor(workerUrl);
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
          modelFilename: bundle.modelFilename,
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
    if (loadedPairKey === pair.pairKey) {
      unloadWorker();
    }
    await deleteCachePrefix(`models/${pair.pairKey}/`);
    emitState(pair.pairKey, {
      phase: "idle",
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      version: "",
      error: "",
    });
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
