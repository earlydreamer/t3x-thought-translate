import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PROVIDERS,
  activate,
  createTranslatorService,
  splitTextChunks,
  splitTextSegments,
} from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function createMockReact() {
  return {
    Fragment: Symbol.for("react.fragment"),
    createElement(type, props, ...children) {
      return { type, props: props ?? null, children };
    },
    useEffect() {},
    useState(initial) {
      const value = typeof initial === "function" ? initial() : initial;
      return [value, () => {}];
    },
  };
}

function createMockHost({ serverCallImpl } = {}) {
  const React = createMockReact();
  const store = new Map();
  const slots = new Map();
  const listeners = new Map();
  let settingsComponent = null;
  let openSettingsCount = 0;

  const host = {
    React,
    h: React.createElement,
    register(slot, Component) {
      slots.set(slot, Component);
      return () => {
        if (slots.get(slot) === Component) slots.delete(slot);
      };
    },
    settings(Component) {
      settingsComponent = Component;
    },
    openSettings() {
      openSettingsCount += 1;
    },
    storage: {
      get(key, fallback) {
        return store.has(key) ? store.get(key) : fallback;
      },
      set(key, value) {
        store.set(key, value);
        const set = listeners.get(key);
        if (set) {
          for (const fn of set) fn(value);
        }
        return Promise.resolve();
      },
      subscribe(key, fn) {
        if (!listeners.has(key)) listeners.set(key, new Set());
        listeners.get(key).add(fn);
        return () => listeners.get(key).delete(fn);
      },
      use(key, fallback) {
        return store.has(key) ? store.get(key) : fallback;
      },
    },
    server: {
      call:
        serverCallImpl ||
        (async () => {
          throw new Error("Unexpected server call");
        }),
    },
    useLang() {
      return "en";
    },
    lang() {
      return "en";
    },
    t(_zh, en) {
      return en;
    },
  };

  return {
    host,
    getSlots: () => slots,
    getSettingsComponent: () => settingsComponent,
    getOpenSettingsCount: () => openSettingsCount,
  };
}

async function loadTranslatorUtils(host) {
  const src = await fs.readFile(path.join(ROOT_DIR, "translators.js"), "utf8");
  const factory = new Function(
    "host",
    `${src}\n;\nreturn { DEFAULT_SETTINGS, ENGINE_ADAPTERS, normalizeSettings, hashText, looksLikeTargetLang, createTranslationClient, detectLocalModels, detectLocalModelsDirect, findStreamCommitBoundary, createStreamSession };`,
  );
  return factory(host);
}

test("plugin.json conforms to t3code-extensions manifest rules and referenced files exist", async () => {
  const raw = await fs.readFile(path.join(ROOT_DIR, "plugin.json"), "utf8");
  const manifest = JSON.parse(raw);

  assert.match(manifest.id, /^[a-z0-9][a-z0-9.-]{1,63}$/);
  assert.equal(manifest.apiVersion, 6);
  assert.ok(typeof manifest.name === "string" && manifest.name.length <= 60);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.ok(manifest.permissions.includes("ui"));
  assert.ok(manifest.permissions.includes("server"));
  assert.deepEqual(manifest.entries.web, ["translators.js", "web.js"]);
  assert.deepEqual(manifest.entries.styles, ["styles.css"]);
  assert.equal(manifest.entries.server, "server.mjs");

  assert.ok(manifest.locales?.en?.name);
  assert.ok(manifest.locales?.ko?.name);
  assert.ok(manifest.locales?.zh?.name);

  const allFiles = [
    ...manifest.entries.web,
    ...manifest.entries.styles,
    manifest.entries.server,
  ];
  for (const relPath of allFiles) {
    const stat = await fs.stat(path.join(ROOT_DIR, relPath));
    assert.ok(stat.isFile(), `${relPath} must exist`);
  }
});

test("concatenated web entries compile inside new Function(host) and register/clean up cleanly", async () => {
  const translatorsSrc = await fs.readFile(
    path.join(ROOT_DIR, "translators.js"),
    "utf8",
  );
  const webSrc = await fs.readFile(path.join(ROOT_DIR, "web.js"), "utf8");
  const combined = `${translatorsSrc}\n;\n${webSrc}`;

  const run = new Function("host", combined);
  const mock = createMockHost();
  const cleanup = run(mock.host);

  assert.equal(typeof cleanup, "function");
  assert.ok(mock.getSlots().has("chat.overlay"));
  const SettingsComp = mock.getSettingsComponent();
  assert.equal(typeof SettingsComp, "function");

  const mockUi = new Proxy(
    {},
    {
      get(_target, prop) {
        return function MockUiElement(props, ...children) {
          return { uiType: String(prop), props, children };
        };
      },
    },
  );
  const renderedSettings = SettingsComp({ ui: mockUi });
  assert.ok(renderedSettings);

  cleanup();
});

test("normalizeSettings migrates legacy engines, validates uiLang/streamTranslate, and looksLikeTargetLang works", async () => {
  const mock = createMockHost();
  const utils = await loadTranslatorUtils(mock.host);

  assert.deepEqual(Object.keys(utils.ENGINE_ADAPTERS), [
    "mymemory",
    "openai-compatible",
  ]);
  assert.equal(utils.DEFAULT_SETTINGS.engine, "mymemory");
  assert.equal(utils.DEFAULT_SETTINGS.endpointUrl, "");
  assert.equal(utils.DEFAULT_SETTINGS.model, "");

  // Legacy removed engines safely migrate to mymemory
  assert.equal(utils.normalizeSettings({ engine: "auto" }).engine, "mymemory");
  assert.equal(utils.normalizeSettings({ engine: "chrome-builtin" }).engine, "mymemory");
  assert.equal(utils.normalizeSettings({ engine: "google-gtx" }).engine, "mymemory");
  assert.equal(utils.normalizeSettings({ engine: "custom-http" }).engine, "mymemory");
  assert.equal(
    utils.normalizeSettings({ engine: "openai-compatible" }).engine,
    "openai-compatible",
  );

  assert.equal(utils.normalizeSettings({}).uiLang, "auto");
  assert.equal(utils.normalizeSettings({ uiLang: "ko" }).uiLang, "ko");
  assert.equal(utils.normalizeSettings({ uiLang: "en" }).uiLang, "en");
  assert.equal(utils.normalizeSettings({ uiLang: "fr" }).uiLang, "auto");
  assert.equal(utils.normalizeSettings({}).streamTranslate, false);
  assert.equal(utils.normalizeSettings({ streamTranslate: true }).streamTranslate, true);
  assert.equal(utils.normalizeSettings({}).translateCollapsedSummary, false);
  assert.equal(
    utils.normalizeSettings({ translateCollapsedSummary: true }).translateCollapsedSummary,
    true,
  );
  assert.equal(utils.normalizeSettings({}).autoExpandReasoning, false);
  assert.equal(
    utils.normalizeSettings({ autoExpandReasoning: true }).autoExpandReasoning,
    true,
  );

  assert.equal(utils.hashText("hello world"), utils.hashText("hello world"));
  assert.notEqual(utils.hashText("hello world"), utils.hashText("hello world!"));

  assert.equal(
    utils.looksLikeTargetLang(
      "Targeting the thought bubble rendering logic within the codebase.",
      "ko",
    ),
    false,
  );
  assert.equal(
    utils.looksLikeTargetLang(
      "코드베이스의 `TimelineWorkEntryRow.tsx` 내부에 번역 단계를 추가하고 성능을 확인한다.",
      "ko",
    ),
    true,
  );
  assert.equal(
    utils.looksLikeTargetLang(
      "思考バブルの翻訳機能を実装してパフォーマンスを確認します。",
      "ja",
    ),
    true,
  );
  assert.equal(
    utils.looksLikeTargetLang(
      "在思考气泡组件中添加翻译按钮并缓存结果。",
      "zh-CN",
    ),
    true,
  );
  assert.equal(
    utils.looksLikeTargetLang(
      "한국어 텍스트가 대부분인 경우 중국어로 오인하지 않는다.",
      "zh-CN",
    ),
    false,
  );
});

test("translation client prefers backend RPC with memory caching and falls back to direct renderer fetch for both engines", async () => {
  const serverCalls = [];
  const fetchCalls = [];
  let backendDown = false;
  let simulateCorsError = false;

  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      fetchCalls.push({ url: u, init });
      if (simulateCorsError) {
        throw new TypeError("Failed to fetch");
      }
      if (u.includes("api.mymemory.translated.net")) {
        const parsed = new URL(u);
        const q = parsed.searchParams.get("q");
        assert.equal(parsed.searchParams.get("langpair"), "en|ko");
        return new Response(
          JSON.stringify({
            responseStatus: 200,
            quotaFinished: false,
            responseData: { translatedText: `DIRECT-MM:${q}` },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "DIRECT-LLM:로컬 번역 완료" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const mock = createMockHost({
      serverCallImpl: async (name, payload) => {
        serverCalls.push({ name, payload });
        if (backendDown) {
          throw new Error("t3x: T3 后台还没准备好，稍后再试");
        }
        return {
          translatedText: `SRV:${payload.engine}:${payload.text}`,
          usedEngine: payload.engine,
          cached: false,
        };
      },
    });
    const utils = await loadTranslatorUtils(mock.host);
    const client = utils.createTranslationClient(mock.host);

    // 1. Primary backend RPC works + hits memory cache on repeat
    const res1 = await client.translate("Check build status", {
      engine: "mymemory",
      targetLang: "ko",
    });
    assert.equal(res1.translatedText, "SRV:mymemory:Check build status");
    assert.equal(res1.usedEngine, "mymemory");
    assert.equal(serverCalls.length, 1);

    const res2 = await client.translate("Check build status", {
      engine: "mymemory",
      targetLang: "ko",
    });
    assert.equal(res2.cached, true);
    assert.equal(serverCalls.length, 1);

    // 2. Backend unavailable -> MyMemory falls back to direct renderer fetch
    backendDown = true;
    const res3 = await client.translate("Fallback to MyMemory direct.", {
      engine: "mymemory",
      targetLang: "ko",
    });
    assert.equal(res3.translatedText, "DIRECT-MM:Fallback to MyMemory direct.");
    assert.equal(res3.usedEngine, "mymemory");
    assert.equal(fetchCalls.length, 1);

    // 3. Backend unavailable -> OpenAI-compatible ALSO falls back to direct renderer fetch
    const res4 = await client.translate("Fallback to local Ollama.", {
      engine: "openai-compatible",
      targetLang: "ko",
      endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
      model: "qwen2.5:7b",
    });
    assert.equal(res4.translatedText, "DIRECT-LLM:로컬 번역 완료");
    assert.equal(res4.usedEngine, "openai-compatible");
    assert.equal(fetchCalls[1].url, "http://127.0.0.1:11434/v1/chat/completions");

    // 4. Local CORS / offline error produces actionable OLLAMA_ORIGINS guidance (no implicit fallback)
    simulateCorsError = true;
    await assert.rejects(
      () =>
        client.translate("Trigger local CORS help.", {
          engine: "openai-compatible",
          fallbackEngine: "none",
          targetLang: "ko",
          endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
          model: "qwen2.5:7b",
        }),
      /OLLAMA_ORIGINS=\*/i,
    );

    // 5. Explicit fallbackEngine succeeds when primary fails
    simulateCorsError = false;
    let failLlmOnly = true;
    let failMyMemoryToo = false;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/v1/chat/completions") && failLlmOnly) {
        throw new TypeError("Failed to fetch");
      }
      if (u.includes("api.mymemory.translated.net")) {
        if (failMyMemoryToo) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            responseStatus: 200,
            quotaFinished: false,
            responseData: { translatedText: "FALLBACK-MM:예비 번역 성공" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const fbOk = await client.translate("Primary offline, use explicit fallback.", {
      engine: "openai-compatible",
      fallbackEngine: "mymemory",
      targetLang: "ko",
      endpointUrl: "http://127.0.0.1:1234/v1/chat/completions",
      model: "google/gemma-4-e4b",
    });
    assert.equal(fbOk.translatedText, "FALLBACK-MM:예비 번역 성공");
    assert.equal(fbOk.usedEngine, "mymemory");
    assert.equal(fbOk.usedFallback, true);

    // 6. Both primary and explicit fallback fail -> ALL_ENGINES_FAILED error
    failMyMemoryToo = true;
    await assert.rejects(
      () =>
        client.translate("Both engines fail now.", {
          engine: "openai-compatible",
          fallbackEngine: "mymemory",
          targetLang: "ko",
          endpointUrl: "http://127.0.0.1:1234/v1/chat/completions",
          model: "google/gemma-4-e4b",
        }),
      (err) => {
        assert.equal(err.code, "ALL_ENGINES_FAILED");
        assert.equal(err.primaryEngine, "openai-compatible");
        assert.equal(err.fallbackEngine, "mymemory");
        assert.match(err.message, /All configured translation engines failed/i);
        return true;
      },
    );

    // 7. SSE token streaming (stream: true) emits progressive deltas and strips <think> prefix
    const sseDeltas = [];
    let sawStreamFlag = false;
    globalThis.fetch = async (_url, init) => {
      const parsed = JSON.parse(init.body);
      sawStreamFlag = parsed.stream === true;
      const enc = new TextEncoder();
      const chunks = [
        'data: {"choices":[{"delta":{"content":"<think>hidden"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"</think>실시간 "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"토큰 "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"번역"}}]}\n\n',
        "data: [DONE]\n\n",
      ];
      const stream = new ReadableStream({
        start(controller) {
          for (const c of chunks) controller.enqueue(enc.encode(c));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    };

    const sseRes = await client.translate(
      "Stream token by token.",
      {
        engine: "openai-compatible",
        targetLang: "ko",
        endpointUrl: "http://127.0.0.1:1234",
        model: "google/gemma-4-e4b",
      },
      {
        onProgress: (partial) => sseDeltas.push(partial),
      },
    );
    assert.equal(sawStreamFlag, true);
    assert.equal(sseRes.translatedText, "실시간 토큰 번역");
    assert.deepEqual(sseDeltas, ["실시간 ", "실시간 토큰 ", "실시간 토큰 번역"]);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("findStreamCommitBoundary and createStreamSession translate incrementally without re-translating locked prefixes", async () => {
  const calls = [];
  const mock = createMockHost({
    serverCallImpl: async (_name, payload) => {
      calls.push(payload.text);
      return {
        translatedText: `[KO:${payload.text}]`,
        usedEngine: "mymemory",
        cached: false,
      };
    },
  });
  const utils = await loadTranslatorUtils(mock.host);

  const s0 = utils.findStreamCommitBoundary("Still typing the first");
  assert.equal(s0.committed, "");
  assert.equal(s0.tail, "Still typing the first");

  const sample = "Inspecting the thought bubble DOM structure. Next checking";
  const s1 = utils.findStreamCommitBoundary(sample);
  assert.equal(s1.committed, "Inspecting the thought bubble DOM structure.");
  assert.equal(s1.sep, " ");
  assert.equal(s1.tail, "Next checking");
  assert.equal(s1.committed + s1.sep + s1.tail, sample);

  const withOpenFence = "Checking the build script first.\n\n```js\nconst x = 1; // still typing";
  const sFence = utils.findStreamCommitBoundary(withOpenFence);
  assert.equal(sFence.committed, "Checking the build script first.");
  assert.equal(sFence.sep, "\n\n");
  assert.equal(sFence.tail, "```js\nconst x = 1; // still typing");

  const client = utils.createTranslationClient(mock.host);
  const session = utils.createStreamSession(client);
  const settings = { engine: "mymemory", targetLang: "ko", streamTranslate: true };

  const r1 = await session.step(sample, settings, { flush: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0], "Inspecting the thought bubble DOM structure.");
  assert.equal(r1.translatedText, "[KO:Inspecting the thought bubble DOM structure.] ");
  assert.equal(r1.pendingTail, "Next checking");
  assert.equal(r1.hasCommitted, true);

  const sample2 = `${sample} how caching behaves. Final wrap`;
  const r2 = await session.step(sample2, settings, { flush: false });
  assert.equal(calls.length, 2);
  assert.equal(calls[1], "Next checking how caching behaves.");
  assert.equal(
    r2.translatedText,
    "[KO:Inspecting the thought bubble DOM structure.] [KO:Next checking how caching behaves.] ",
  );
  assert.equal(r2.pendingTail, "Final wrap");

  const sample3 = `${sample2} up is done.`;
  const r3 = await session.step(sample3, settings, { flush: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[2], "Final wrap up is done.");
  assert.equal(r3.pendingTail, "");
  assert.equal(r3.completed, true);

  const r4 = await session.step(sample3, settings, { flush: true });
  assert.equal(calls.length, 3);
  assert.equal(r4.translatedText, r3.translatedText);

  // Paragraph breaks (\n\n) and inter-sentence spaces are preserved even when prior chunk ended at EOF period (sep="")
  const session2 = utils.createStreamSession(client);
  const p1 = "First paragraph finishes cleanly at end of buffer.";
  const sPara1 = await session2.step(p1, settings, { flush: false });
  assert.equal(sPara1.translatedText, "[KO:First paragraph finishes cleanly at end of buffer.]");

  const p2 = `${p1}\n\nSecond paragraph starts after a blank line.`;
  const sPara2 = await session2.step(p2, settings, { flush: false });
  assert.equal(
    sPara2.translatedText,
    "[KO:First paragraph finishes cleanly at end of buffer.]\n\n[KO:Second paragraph starts after a blank line.]",
  );

  const p3 = `${p2} Third sentence follows on the same paragraph.`;
  const sPara3 = await session2.step(p3, settings, { flush: true });
  assert.equal(
    sPara3.translatedText,
    "[KO:First paragraph finishes cleanly at end of buffer.]\n\n[KO:Second paragraph starts after a blank line.] [KO:Third sentence follows on the same paragraph.]",
  );
});

test("splitTextChunks splits multi-paragraph and oversized text cleanly", () => {
  assert.deepEqual(splitTextChunks("Short text", 1800), ["Short text"]);

  const multi = `${"A".repeat(1000)}\n\n${"B".repeat(1000)}\n\n${"C".repeat(300)}`;
  const chunks = splitTextChunks(multi, 1800);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].length <= 1800);
  assert.ok(chunks[1].length <= 1800);

  const segments = splitTextSegments(multi, 1800);
  const reconstructed = segments.map((s) => s.chunk + s.sepAfter).join("");
  assert.equal(reconstructed, multi);
});

test("server mymemory provider chunks <=420 chars, persists disk cache, and reports quota errors", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "t3x-tt-"));
  const seen = [];
  let quotaMode = false;

  const fetchMock = async (url) => {
    const u = String(url);
    seen.push(u);
    if (quotaMode) {
      return new Response(
        JSON.stringify({
          responseStatus: 429,
          quotaFinished: true,
          responseDetails: "QUOTA EXCEEDED",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    const parsed = new URL(u);
    const q = parsed.searchParams.get("q");
    assert.ok(q.length <= 420);
    assert.equal(parsed.searchParams.get("langpair"), "en|ko");
    return new Response(
      JSON.stringify({
        responseStatus: 200,
        quotaFinished: false,
        responseData: { translatedText: `[MM] ${q}` },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const service = createTranslatorService({
    fetchImpl: fetchMock,
    dataDir: tmpDir,
  });

  try {
    const longText = `${"Word ".repeat(65).trim()}.\n\n${"More ".repeat(65).trim()}.`;
    const res1 = await service.translate({
      text: longText,
      targetLang: "ko",
    });
    assert.equal(res1.usedEngine, "mymemory");
    assert.equal(res1.cached, false);
    assert.equal(seen.length, 2);
    assert.ok(res1.translatedText.startsWith("[MM] Word "));
    assert.ok(res1.translatedText.includes("\n\n[MM] More "));

    // Disk cache persistence across instances
    await service.flushCacheToDisk();
    const service2 = createTranslatorService({
      fetchImpl: fetchMock,
      dataDir: tmpDir,
    });
    const res2 = await service2.translate({
      text: longText,
      targetLang: "ko",
    });
    assert.equal(res2.cached, true);
    assert.equal(seen.length, 2);

    const cleared = await service2.clearCache();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.cleared, 1);
    service2.dispose();

    quotaMode = true;
    await assert.rejects(
      () =>
        service.translate({
          text: "Unique text hitting daily quota",
          engine: "mymemory",
          targetLang: "ko",
        }),
      /daily free quota/i,
    );
  } finally {
    service.dispose();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("server openai-compatible provider sends expected request and rejects invalid engine/URL", async () => {
  const requests = [];
  const fetchMock = async (url, init) => {
    requests.push({ url: String(url), init });
    if (String(url).includes("/fail")) {
      return new Response("Internal Server Error", { status: 500 });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "번역된 추론 텍스트" } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const service = createTranslatorService({ fetchImpl: fetchMock });

  const llmRes = await service.translate({
    text: "Analyzing workspace structure.",
    engine: "openai-compatible",
    targetLang: "ko",
    endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
    model: "qwen2.5:7b",
  });
  assert.equal(llmRes.translatedText, "번역된 추론 텍스트");
  assert.equal(requests[0].url, "http://127.0.0.1:11434/v1/chat/completions");

  await assert.rejects(
    () =>
      service.translate({
        text: "Should fail",
        engine: "openai-compatible",
        targetLang: "ko",
        endpointUrl: "http://127.0.0.1:11434/fail",
        model: "qwen2.5:7b",
      }),
    /HTTP 500/,
  );

  await assert.rejects(
    () =>
      service.translate({
        text: "Removed engine",
        engine: "google-gtx",
        targetLang: "ko",
      }),
    /Unsupported translation engine/,
  );

  await assert.rejects(
    () =>
      PROVIDERS["openai-compatible"](
        {
          text: "Invalid URL",
          targetLang: "ko",
          endpointUrl: "ftp://example.com/v1/chat/completions",
          model: "qwen2.5:7b",
        },
        fetchMock,
      ),
    /http or https/,
  );

  service.dispose();
});

test("activate registers translate, clearCache, and status RPC handlers for the 2 supported providers", async () => {
  const handlers = new Map();
  const mockT3x = {
    dataDir: undefined,
    log() {},
    handle(name, fn) {
      handlers.set(name, fn);
      return () => handlers.delete(name);
    },
  };

  const cleanup = activate(mockT3x);
  assert.equal(typeof cleanup, "function");
  assert.ok(handlers.has("translate"));
  assert.ok(handlers.has("clearCache"));
  assert.ok(handlers.has("detectLocalModels"));
  assert.ok(handlers.has("status"));

  const st = await handlers.get("status")();
  assert.deepEqual(st.providers, ["mymemory", "openai-compatible"]);
  assert.equal(st.cacheSize, 0);

  const empty = await handlers.get("translate")({
    text: "   ",
    engine: "mymemory",
    targetLang: "ko",
  });
  assert.equal(empty.translatedText, "   ");
  assert.equal(empty.usedEngine, "none");

  cleanup();
});

test("detectLocalModels discovers Ollama and LM Studio models and returns empty list when offline", async () => {
  const prevFetch = globalThis.fetch;
  try {
    // 1. Both Ollama and LM Studio running
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes(":11434/api/tags")) {
        return new Response(
          JSON.stringify({ models: [{ name: "qwen2.5:7b" }, { name: "gemma3:4b" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes(":1234/v1/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "llama-3.2-3b" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new TypeError("Connection refused");
    };

    const mockRpcDown = createMockHost({
      serverCallImpl: async () => {
        throw new Error("t3x: T3 后台还没准备好，稍后再试");
      },
    });
    const utils = await loadTranslatorUtils(mockRpcDown.host);

    const found = await utils.detectLocalModels(mockRpcDown.host);
    assert.deepEqual(found.detectedEngines, ["Ollama", "LM Studio"]);
    assert.equal(found.models.length, 3);
    assert.equal(found.models[0].label, "Ollama · qwen2.5:7b");
    assert.equal(
      found.models[0].endpointUrl,
      "http://127.0.0.1:11434/v1/chat/completions",
    );
    assert.equal(found.models[2].label, "LM Studio · llama-3.2-3b");

    // 2. Server-side detectLocalModels matches the same schema
    const service = createTranslatorService({ fetchImpl: globalThis.fetch });
    const srvFound = await service.detectLocalModels();
    assert.equal(srvFound.models.length, 3);
    service.dispose();

    // 3. Offline PC -> clean empty array with diagnostics (UI shows actionable hint)
    globalThis.fetch = async () => {
      throw new TypeError("Connection refused");
    };
    const none = await utils.detectLocalModels(mockRpcDown.host);
    assert.deepEqual(none.models, []);
    assert.deepEqual(none.detectedEngines, []);
    assert.equal(none.via, "direct");
    assert.equal(none.backendUnavailable, true);
    assert.ok(Array.isArray(none.diagnostics) && none.diagnostics.length === 2);
    assert.equal(none.diagnostics[0].code, "cors-or-offline");

    // 3b. Secure Context + plain HTTP remote URL -> mixed-content diagnostic; Ollama 403 -> http-403; HTML -> non-json
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes(":11434/api/tags")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (u.includes(":1234/v1/models")) {
        return new Response("<html><body>Not JSON</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }
      throw new TypeError("Failed to fetch");
    };
    const mockUnexpectedRpcError = createMockHost({
      serverCallImpl: async () => {
        throw new Error("Unknown RPC handler: detectLocalModels");
      },
    });
    const diagRes = await utils.detectLocalModels(
      mockUnexpectedRpcError.host,
      "http://100.64.0.10:9292",
      { secureContext: true },
    );
    assert.equal(diagRes.via, "direct");
    assert.equal(diagRes.backendUnavailable, true);
    assert.equal(
      diagRes.diagnostics.find((d) => d.custom)?.code,
      "mixed-content",
    );
    assert.equal(
      diagRes.diagnostics.find((d) => d.engine === "Ollama")?.code,
      "http-403",
    );
    assert.equal(
      diagRes.diagnostics.find((d) => d.engine === "LM Studio")?.code,
      "non-json",
    );

    // 3c. Malformed custom URL emits invalid-url diagnostic
    const invalidRes = await utils.detectLocalModelsDirect("not-a-valid-url", {
      fetchImpl: async () => {
        throw new TypeError("Connection refused");
      },
    });
    assert.equal(
      invalidRes.diagnostics.find((d) => d.custom)?.code,
      "invalid-url",
    );

    // 4. Custom private/Tailnet base URL resolves /v1/models and filters llama-swap aliases
    const customBodies = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u === "http://100.64.0.10:9292/v1/models") {
        return new Response(
          JSON.stringify({
            data: [
              { id: "gemma-4-e4b", meta: { llamaswap: { type: "model" } } },
              { id: "gemma-4-e4b:high", meta: { llamaswap: { type: "alias" } } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u === "http://100.64.0.10:9292/v1/chat/completions") {
        const parsedBody = JSON.parse(init.body);
        customBodies.push(parsedBody);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "<think>plan</think>빠른 번역 결과" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new TypeError("Connection refused");
    };

    const tailnetFound = await utils.detectLocalModels(
      mockRpcDown.host,
      "http://100.64.0.10:9292",
    );
    assert.deepEqual(tailnetFound.detectedEngines, ["100.64.0.10:9292"]);
    assert.equal(tailnetFound.models.length, 1);
    assert.equal(tailnetFound.models[0].model, "gemma-4-e4b");
    assert.equal(
      tailnetFound.models[0].endpointUrl,
      "http://100.64.0.10:9292/v1/chat/completions",
    );

    const client = utils.createTranslationClient(mockRpcDown.host);
    const fastRes = await client.translate("Short reasoning text.", {
      engine: "openai-compatible",
      targetLang: "ko",
      endpointUrl: "http://100.64.0.10:9292",
      model: "gemma-4-e4b",
    });
    assert.equal(fastRes.translatedText, "빠른 번역 결과");
    assert.deepEqual(customBodies[0].chat_template_kwargs, { enable_thinking: false });
  } finally {
    globalThis.fetch = prevFetch;
  }
});
