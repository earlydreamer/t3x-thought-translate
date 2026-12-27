import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const {
  INSTALL_LOOP_ANCHOR,
  BOOT_CALL_ANCHOR,
  buildSeedSnippet,
  injectSeedIntoRuntime,
  patchBuildModule,
} = require("../installer/bundle-seed.cjs");

const crypto = require("node:crypto");
const zlib = require("node:zlib");

const {
  buildArchiveUrl,
  parseReleaseTagFromLocation,
  assertAllowedArchiveUrl,
  validateZipArchiveBuffer,
  resolveUpstreamRef,
  ensureUpstreamRepo,
} = require("../installer/upstream.cjs");

const {
  BUNDLE_ID,
  parseArgs,
  resolvePaths,
  readOfficialT3Version,
  removePathSafely,
  buildUninstallRegistryArgs,
  cleanupPluginServerArtifacts,
  removeWindowsInstalledApp,
  formatCliError,
} = require("../installer/manage.cjs");

function createFakeHostRuntime() {
  return [
    "function boot() {",
    "  const persistent = true;",
    `  ${INSTALL_LOOP_ANCHOR}`,
    "}",
    BOOT_CALL_ANCHOR.trim(),
    "",
  ].join("\n");
}

test("injectSeedIntoRuntime produces valid JS syntax and graceful fallback on upstream anchor drift", async () => {
  const manifest = JSON.parse(
    await fsp.readFile(path.join(ROOT_DIR, "plugin.json"), "utf8"),
  );
  const fakeBundled = [{ manifest, files: { "plugin.json": "{}" } }];
  const seeded = injectSeedIntoRuntime(createFakeHostRuntime(), fakeBundled);

  assert.ok(seeded.includes("__T3X_BUNDLED"));
  assert.ok(seeded.includes("__t3xSeedBundled();"));
  assert.ok(seeded.includes("t3x-thought-translate"));

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-seed-check-"));
  const tmpFile = path.join(tmpDir, "seeded-runtime.mjs");
  try {
    await fsp.writeFile(tmpFile, seeded, "utf8");
    execFileSync(process.execPath, ["--check", tmpFile], { stdio: "pipe" });

    // Simulate an upstream build.cjs whose runtime() changed anchors: strict=false must fall back cleanly
    const mockBuildPath = path.join(tmpDir, "build.cjs");
    await fsp.writeFile(
      mockBuildPath,
      [
        '"use strict";',
        'module.exports = {',
        '  readExtension: () => ({ manifest: { id: "t3x-thought-translate", version: "0.2.0" }, files: {} }),',
        '  runtime: () => "/* changed upstream runtime without anchors */",',
        '};',
      ].join("\n"),
      "utf8",
    );

    const buildMod = patchBuildModule(mockBuildPath, [ROOT_DIR], { strict: false });
    const out = buildMod.runtime();
    assert.equal(out, "/* changed upstream runtime without anchors */");
    assert.equal(buildMod.__t3xSeedState.attempted, true);
    assert.equal(buildMod.__t3xSeedState.injected, false);
    assert.ok(buildMod.__t3xSeedState.reason);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test("bundled seed state machine handles first install, user disable/uninstall respect, and upgrades", () => {
  const makeBundle = (version) => [
    {
      manifest: { id: "t3x-thought-translate", version, name: "Thought Translate" },
      files: { "plugin.json": JSON.stringify({ id: "t3x-thought-translate", version }) },
    },
  ];

  const data = new Map();
  const store = {
    get(key, fallback) {
      return data.has(key) ? data.get(key) : fallback;
    },
    async set(key, value) {
      data.set(key, value);
    },
  };

  const runSeed = (version) => {
    const fn = new Function(
      "persistent",
      "store",
      `${buildSeedSnippet(makeBundle(version))}\n__t3xSeedBundled();`,
    );
    fn(true, store);
  };

  runSeed("0.2.0");
  assert.equal(store.get("t3x:installed", []).length, 1);
  assert.equal(store.get("t3x:enabled", {})["t3x-thought-translate"], true);
  assert.equal(store.get("t3x:bundled-seeded", {})["t3x-thought-translate"], "0.2.0");

  // User disables plugin -> subsequent launch preserves disabled state
  store.set("t3x:enabled", { "t3x-thought-translate": false });
  runSeed("0.2.0");
  assert.equal(store.get("t3x:enabled", {})["t3x-thought-translate"], false);

  // User removes plugin -> subsequent launch does NOT forcibly reinstall
  store.set("t3x:installed", []);
  runSeed("0.2.0");
  assert.equal(store.get("t3x:installed", []).length, 0);

  // Re-seed fresh and test bundled upgrade (0.2.0 -> 0.3.0)
  data.clear();
  runSeed("0.2.0");
  runSeed("0.3.0");
  const installed = store.get("t3x:installed", []);
  assert.equal(installed.length, 1);
  assert.equal(installed[0].manifest.version, "0.3.0");
  assert.equal(store.get("t3x:bundled-seeded", {})["t3x-thought-translate"], "0.3.0");
});

test("upstream.cjs resolves latest release via redirect/API and caches downloaded archives", async () => {
  assert.equal(
    parseReleaseTagFromLocation("https://github.com/ZiHao256/t3code-extensions/releases/tag/v0.12.0"),
    "v0.12.0",
  );
  assert.equal(
    buildArchiveUrl("ZiHao256/t3code-extensions", "v0.12.0", "tag"),
    "https://github.com/ZiHao256/t3code-extensions/archive/refs/tags/v0.12.0.zip",
  );
  assert.equal(
    buildArchiveUrl("ZiHao256/t3code-extensions", "main", "branch"),
    "https://github.com/ZiHao256/t3code-extensions/archive/refs/heads/main.zip",
  );

  // Explicit tag
  const explicit = await resolveUpstreamRef({ ref: "v0.12.0" });
  assert.deepEqual(explicit, { ref: "v0.12.0", kind: "tag" });

  // Latest via redirect header (no GitHub API quota needed)
  const viaRedirect = await resolveUpstreamRef({
    fetchImpl: async () => ({
      status: 302,
      headers: new Headers({
        location: "https://github.com/ZiHao256/t3code-extensions/releases/tag/v0.13.1",
      }),
    }),
  });
  assert.deepEqual(viaRedirect, { ref: "v0.13.1", kind: "tag" });

  // Download + extract + cache reuse
  const tmpCache = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-upstream-"));
  let downloadCount = 0;
  try {
    const fetchMock = async (url) => {
      const u = String(url);
      if (u.endsWith("/releases/latest")) {
        return {
          status: 302,
          headers: new Headers({
            location: "https://github.com/ZiHao256/t3code-extensions/releases/tag/v0.12.0",
          }),
        };
      }
      downloadCount += 1;
      return new Response(Buffer.from("FAKEZIP"), { status: 200 });
    };

    const extractMock = (_zipPath, destDir) => {
      const inner = path.join(destDir, "t3code-extensions-0.12.0");
      fs.mkdirSync(inner, { recursive: true });
      fs.writeFileSync(
        path.join(inner, "package.json"),
        JSON.stringify({ name: "t3code-extensions", version: "0.12.0", t3Version: "0.1.15" }),
        "utf8",
      );
      fs.writeFileSync(path.join(inner, "install.cjs"), "// stub\n", "utf8");
    };

    const first = await ensureUpstreamRepo({
      cacheDir: tmpCache,
      fetchImpl: fetchMock,
      extractFn: extractMock,
    });
    assert.equal(first.ref, "v0.12.0");
    assert.equal(first.cached, false);
    assert.equal(first.pkg.version, "0.12.0");
    assert.equal(downloadCount, 1);

    const second = await ensureUpstreamRepo({
      cacheDir: tmpCache,
      fetchImpl: fetchMock,
      extractFn: extractMock,
    });
    assert.equal(second.cached, true);
    assert.equal(second.dir, first.dir);
    assert.equal(downloadCount, 1);
  } finally {
    await fsp.rm(tmpCache, { recursive: true, force: true });
  }
});

test("manage.cjs parses CLI args, resolves vendor-free layouts, and removes marked apps safely", async () => {
  const parsed = parseArgs([
    "install",
    "--isolated",
    "--upstream-ref",
    "v0.12.0",
    "--no-seed",
    "--dry-run",
    "--source",
    "C:\\Apps\\t3code",
  ]);
  assert.equal(parsed.command, "install");
  assert.equal(parsed.isolated, true);
  assert.equal(parsed.upstreamRef, "v0.12.0");
  assert.equal(parsed.noSeed, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.source, "C:\\Apps\\t3code");

  assert.throws(
    () => parseArgs(["install", "--shared", "--isolated"]),
    (err) => err instanceof RangeError && err.code === "ERR_CLI_CONFLICTING_FLAGS",
  );

  const devPaths = resolvePaths(ROOT_DIR);
  assert.equal(devPaths.layout, "dev");
  assert.equal(devPaths.pluginDir, ROOT_DIR);

  const regArgs = buildUninstallRegistryArgs({
    version: "0.2.0",
    installDir: "C:\\Users\\demo\\AppData\\Local\\Programs\\T3 Code Extensions",
    uninstallCmd:
      "C:\\Users\\demo\\AppData\\Local\\Programs\\T3 Code Extensions\\uninstaller\\Uninstall.cmd",
  });
  assert.equal(regArgs.length, 9);
  assert.ok(regArgs.some((a) => a.includes("DisplayVersion") && a.includes("0.2.0")));

  // removeWindowsInstalledApp only deletes verified t3code-extensions installs
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-rm-"));
  try {
    const fakeAppDir = path.join(tmpRoot, "T3 Code Extensions");
    await fsp.mkdir(fakeAppDir, { recursive: true });
    await fsp.writeFile(path.join(fakeAppDir, "keep.txt"), "hello", "utf8");

    assert.throws(
      () => removeWindowsInstalledApp(fakeAppDir, { shortcutPath: null }),
      (err) => err instanceof Error && err.code === "ERR_INSTALLER_UNSAFE_REMOVE_TARGET",
    );

    await fsp.writeFile(
      path.join(fakeAppDir, "t3-extensions.json"),
      JSON.stringify({ id: BUNDLE_ID, isolated: false }),
      "utf8",
    );
    const res = removeWindowsInstalledApp(fakeAppDir, { shortcutPath: null });
    assert.equal(res.removedDir, true);
    assert.equal(fs.existsSync(fakeAppDir), false);
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("cleanupPluginServerArtifacts removes only plugin artifacts and preserves T3 data and other extensions", async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-cleanup-"));
  try {
    const homeDir = path.join(tmpRoot, "home");
    const appDataDir = path.join(tmpRoot, "roaming");
    const localAppDataDir = path.join(tmpRoot, "local");

    const serverDir = path.join(homeDir, ".t3", "userdata", "t3x-server");
    const ourCode = path.join(serverDir, "code", "t3x-thought-translate");
    const ourData = path.join(serverDir, "data", "t3x-thought-translate");
    const otherCode = path.join(serverDir, "code", "other-ext");
    const userThreads = path.join(homeDir, ".t3", "userdata", "state.sqlite");
    const upstreamCache = path.join(localAppDataDir, "t3x-thought-translate", "upstream-cache");

    await fsp.mkdir(ourCode, { recursive: true });
    await fsp.mkdir(ourData, { recursive: true });
    await fsp.mkdir(otherCode, { recursive: true });
    await fsp.mkdir(upstreamCache, { recursive: true });
    await fsp.writeFile(path.join(ourCode, "abc.mjs"), "// ours");
    await fsp.writeFile(path.join(ourData, "cache.json"), "{}");
    await fsp.writeFile(path.join(otherCode, "def.mjs"), "// other");
    await fsp.writeFile(userThreads, "sqlite-data");
    await fsp.writeFile(
      path.join(serverDir, "index.json"),
      JSON.stringify({
        version: 1,
        extensions: [
          { id: "t3x-thought-translate", version: "0.2.0" },
          { id: "other-ext", version: "1.0.0" },
        ],
      }),
    );

    const removed = cleanupPluginServerArtifacts({
      homeDir,
      appDataDir,
      localAppDataDir,
      isolated: false,
      keepCache: false,
    });

    assert.ok(removed.length >= 3);
    assert.equal(fs.existsSync(ourCode), false);
    assert.equal(fs.existsSync(ourData), false);
    assert.equal(fs.existsSync(path.join(localAppDataDir, "t3x-thought-translate")), false);
    assert.equal(fs.existsSync(otherCode), true);
    assert.equal(fs.existsSync(userThreads), true);

    const updatedIndex = JSON.parse(
      await fsp.readFile(path.join(serverDir, "index.json"), "utf8"),
    );
    assert.deepEqual(
      updatedIndex.extensions.map((e) => e.id),
      ["other-ext"],
    );
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

async function createMockOfficialT3Env({ executable = false } = {}) {
  const localAppData = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-mock-official-"));
  const officialDir = path.join(localAppData, "Programs", "t3code");
  await fsp.mkdir(officialDir, { recursive: true });
  const exePath = path.join(officialDir, "T3 Code (Beta).exe");
  if (executable) {
    try {
      fs.linkSync(process.execPath, exePath);
    } catch {
      fs.copyFileSync(process.execPath, exePath);
    }
  } else {
    await fsp.writeFile(exePath, "");
  }
  return {
    localAppData,
    officialDir,
    exePath,
    cleanup: () => fsp.rm(localAppData, { recursive: true, force: true, maxRetries: 3 }),
  };
}

test("manage.cjs install --dry-run detects official T3 Code without vendor directory", async () => {
  const mock = await createMockOfficialT3Env();
  try {
    const args = [path.join(ROOT_DIR, "installer", "manage.cjs"), "install", "--dry-run"];
    if (process.platform !== "win32") {
      args.push("--source", mock.officialDir);
    }
    const out = execFileSync(process.execPath, args, {
      encoding: "utf8",
      env: { ...process.env, LOCALAPPDATA: mock.localAppData },
    });
    assert.match(out, /\[dry-run\]/);
    assert.match(out, /t3x-thought-translate/);
    assert.match(out, /ZiHao256\/t3code-extensions/);
  } finally {
    await mock.cleanup();
  }
});

test("buildDist generates clean plugin zip (default) and lightweight vendor-free installer zip", async () => {
  const { buildDist } = await import("../scripts/build-dist.mjs");
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), "t3x-dist-test-"));
  try {
    const results = buildDist({ rootDir: ROOT_DIR, distDir: tmpDist, mode: "all" });
    const pluginDist = results.find((r) => r.kind === "plugin");
    const installerDist = results.find((r) => r.kind === "installer");

    assert.ok(pluginDist && fs.existsSync(pluginDist.zipPath));
    assert.ok(installerDist && fs.existsSync(installerDist.zipPath));
    assert.ok(installerDist.zipSizeBytes < 200_000, "installer zip should stay lightweight without vendored host");

    // Verify both generated archives use POSIX "/" separators, pass validateZipArchiveBuffer,
    // and contain valid CRC-checked plugin.json (regression for Windows Compress-Archive backslash bug).
    const readZipEntriesForTest = (buf) => {
      let eocd = -1;
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
          eocd = i;
          break;
        }
      }
      assert.ok(eocd >= 0, "EOCD must exist");
      const count = buf.readUInt16LE(eocd + 10);
      let at = buf.readUInt32LE(eocd + 16);
      const map = new Map();
      for (let i = 0; i < count; i += 1) {
        assert.equal(buf.readUInt32LE(at), 0x02014b50);
        const method = buf.readUInt16LE(at + 10);
        const crc = buf.readUInt32LE(at + 16);
        const compSize = buf.readUInt32LE(at + 20);
        const uncompSize = buf.readUInt32LE(at + 24);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const localOffset = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
        assert.equal(name.includes("\\"), false, `ZIP entry must not contain backslash: ${name}`);
        map.set(name, { method, crc, compSize, uncompSize, localOffset });
        at += 46 + nameLen + extraLen + commentLen;
      }
      return map;
    };
    const pluginZipBuf = fs.readFileSync(pluginDist.zipPath);
    const installerZipBuf = fs.readFileSync(installerDist.zipPath);
    validateZipArchiveBuffer(pluginZipBuf);
    validateZipArchiveBuffer(installerZipBuf);
    const pluginZipEntries = readZipEntriesForTest(pluginZipBuf);
    readZipEntriesForTest(installerZipBuf);
    const manifestEntryName = `${pluginDist.bundleName}/plugin.json`;
    assert.ok(pluginZipEntries.has(manifestEntryName));
    assert.ok(pluginZipEntries.has(`${pluginDist.bundleName}/web/dom.js`));
    const manifestEntry = pluginZipEntries.get(manifestEntryName);
    const lfhNameLen = pluginZipBuf.readUInt16LE(manifestEntry.localOffset + 26);
    const lfhExtraLen = pluginZipBuf.readUInt16LE(manifestEntry.localOffset + 28);
    const dataStart = manifestEntry.localOffset + 30 + lfhNameLen + lfhExtraLen;
    const rawManifest = pluginZipBuf.subarray(dataStart, dataStart + manifestEntry.compSize);
    const unzippedManifest =
      manifestEntry.method === 8 ? zlib.inflateRawSync(rawManifest) : rawManifest;
    assert.equal(unzippedManifest.length, manifestEntry.uncompSize);
    assert.equal(zlib.crc32(unzippedManifest) >>> 0, manifestEntry.crc);
    assert.equal(JSON.parse(unzippedManifest.toString("utf8")).apiVersion, 10);

    // 1. Plugin-only dist contains only plugin files + LICENSE
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, "plugin.json"), "utf8"),
    );
    const expectedPluginFiles = [
      "plugin.json",
      ...(Array.isArray(manifest.entries?.web)
        ? manifest.entries.web
        : [manifest.entries?.web].filter(Boolean)),
      ...(manifest.entries?.styles ?? []),
      ...(manifest.entries?.server ? [manifest.entries.server] : []),
      "LICENSE",
    ];
    for (const rel of expectedPluginFiles) {
      assert.ok(fs.existsSync(path.join(pluginDist.stageDir, rel)), `Missing ${rel} in plugin dist`);
    }
    assert.equal(fs.existsSync(path.join(pluginDist.stageDir, "installer")), false);
    assert.equal(fs.existsSync(path.join(pluginDist.stageDir, "vendor")), false);

    // 2. Companion installer dist contains thin scripts + plugin/, and NO vendor/ or host patches
    const distPaths = resolvePaths(installerDist.stageDir);
    assert.equal(distPaths.layout, "dist");

    for (const rel of [
      "Install.cmd",
      "Uninstall.cmd",
      "README.txt",
      "LICENSE",
      path.join("plugin", "plugin.json"),
      path.join("installer", "manage.cjs"),
      path.join("installer", "bundle-seed.cjs"),
      path.join("installer", "upstream.cjs"),
    ]) {
      assert.ok(
        fs.existsSync(path.join(installerDist.stageDir, rel)),
        `Missing ${rel} in installer dist`,
      );
    }
    assert.equal(fs.existsSync(path.join(installerDist.stageDir, "vendor")), false);
    assert.equal(
      fs.existsSync(path.join(installerDist.stageDir, "installer", "host-i18n-ko.cjs")),
      false,
    );
    assert.equal(
      fs.existsSync(path.join(installerDist.stageDir, "installer", "main-server-fallback.cjs")),
      false,
    );

    if (process.platform === "win32") {
      const installCmd = path.join(installerDist.stageDir, "Install.cmd");
      const uninstallCmd = path.join(installerDist.stageDir, "Uninstall.cmd");
      assert.equal(fs.readFileSync(installCmd, "utf8").includes("\r\n"), true);
      assert.equal(fs.readFileSync(uninstallCmd, "utf8").includes("\r\n"), true);

      const mock = await createMockOfficialT3Env({ executable: true });
      try {
        const cmdOut = execFileSync(
          "cmd.exe",
          ["/c", installCmd, "--shared", "--dry-run"],
          {
            encoding: "utf8",
            env: { ...process.env, LOCALAPPDATA: mock.localAppData },
          },
        );
        assert.match(cmdOut, /\[dry-run\]/);
        assert.match(cmdOut, /ZiHao256\/t3code-extensions/);

        // Verify Electron fallback runtime when Node.js is absent from PATH
        const electronFallbackOut = execFileSync(
          "cmd.exe",
          ["/c", installCmd, "--isolated", "--dry-run"],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              LOCALAPPDATA: mock.localAppData,
              PATH: `${process.env.SystemRoot || "C:\\Windows"}\\System32`,
            },
          },
        );
        assert.match(electronFallbackOut, /\[dry-run\]/);
        assert.match(electronFallbackOut, /3775/);

        const uninstallDryRunOut = execFileSync(
          "cmd.exe",
          ["/c", uninstallCmd, "--yes", "--dry-run"],
          {
            encoding: "utf8",
            env: { ...process.env, LOCALAPPDATA: mock.localAppData },
          },
        );
        assert.match(uninstallDryRunOut, /\[dry-run\]/);
        assert.match(uninstallDryRunOut, /t3x-thought-translate/);
      } finally {
        await mock.cleanup();
      }
    }
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

function buildMinimalTestZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.from(entry.data || "");

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(entry.versionMadeBy ?? (3 << 8) | 20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt32LE(entry.uncompSize ?? dataBuf.length, 20);
    cdh.writeUInt32LE(entry.uncompSize ?? dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(entry.externalAttr ?? 0, 38);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("installer security boundaries: fail-closed tag lookup, archive host/SHA-256 verification, and ZIP traversal/symlink blocking", async () => {
  // 1. Tag lookup failure must fail closed rather than silently falling back to branch 'main'
  await assert.rejects(
    () =>
      resolveUpstreamRef({
        fetchImpl: async () => ({ status: 500, ok: false, headers: new Headers() }),
      }),
    (err) => err instanceof Error && err.code === "ERR_UPSTREAM_TAG_NOT_FOUND",
  );

  // 2. Archive download host validation
  assert.doesNotThrow(() => assertAllowedArchiveUrl("https://codeload.github.com/ZiHao256/t3code-extensions/zip/refs/tags/v0.12.1"));
  assert.throws(
    () => assertAllowedArchiveUrl("https://evil.example/archive.zip"),
    (err) => err instanceof RangeError && err.code === "ERR_UPSTREAM_DISALLOWED_HOST",
  );
  assert.throws(
    () => assertAllowedArchiveUrl("http://github.com/archive.zip"),
    (err) => err instanceof RangeError && err.code === "ERR_UPSTREAM_DISALLOWED_HOST",
  );

  // 3. ZIP entry validation blocks Zip Slip and Unix symlinks while accepting safe archives
  const safeZip = buildMinimalTestZip([{ name: "t3code-extensions/package.json", data: "{}" }]);
  const safeRes = validateZipArchiveBuffer(safeZip);
  assert.equal(safeRes.entries, 1);

  const slipZip = buildMinimalTestZip([{ name: "../outside.js", data: "evil" }]);
  assert.throws(
    () => validateZipArchiveBuffer(slipZip),
    (err) => err instanceof RangeError && err.code === "ERR_ZIP_PATH_TRAVERSAL",
  );

  const symlinkZip = buildMinimalTestZip([
    {
      name: "t3code-extensions/link.js",
      data: "/etc/passwd",
      versionMadeBy: (3 << 8) | 20,
      externalAttr: (0o120777 << 16) >>> 0,
    },
  ]);
  assert.throws(
    () => validateZipArchiveBuffer(symlinkZip),
    (err) => err instanceof RangeError && err.code === "ERR_ZIP_SYMLINK_FORBIDDEN",
  );

  // 4. ensureUpstreamRepo verifies expectedSha256 and parseArgs validates --upstream-sha256 / --from-temp
  const fakePayload = Buffer.from("ZIPBYTES");
  const expectedSha = crypto.createHash("sha256").update(fakePayload).digest("hex");
  const badSha = "0".repeat(64);
  const tmpCache = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-sha-"));
  try {
    const fetchMock = async () => new Response(fakePayload, { status: 200 });
    await assert.rejects(
      () =>
        ensureUpstreamRepo({
          ref: "v0.12.1",
          expectedSha256: badSha,
          cacheDir: tmpCache,
          fetchImpl: fetchMock,
          extractFn: () => {},
        }),
      (err) => err instanceof Error && err.code === "ERR_UPSTREAM_SHA256_MISMATCH",
    );

    const parsed = parseArgs(["uninstall", "--from-temp", "--yes"]);
    assert.equal(parsed.command, "uninstall");
    assert.equal(parsed.yes, true);
    const parsedSha = parseArgs(["install", "--upstream-sha256", expectedSha]);
    assert.equal(parsedSha.upstreamSha256, expectedSha);
    assert.throws(
      () => parseArgs(["install", "--upstream-sha256", "not-a-hash"]),
      (err) => err instanceof RangeError && err.code === "ERR_INVALID_SHA256",
    );

    assert.match(
      formatCliError(Object.assign(new RangeError("conflicting"), { code: "ERR_CLI_CONFLICTING_FLAGS" })),
      /ERR_CLI_CONFLICTING_FLAGS/,
    );
    assert.match(
      formatCliError(Object.assign(new RangeError("slip"), { code: "ERR_ZIP_PATH_TRAVERSAL" })),
      /ZIP 아카이브.*ERR_ZIP_PATH_TRAVERSAL/,
    );
    assert.match(
      formatCliError(
        Object.assign(new Error("mismatch"), {
          code: "ERR_INSTALLER_T3_VERSION_MISMATCH",
          officialVersion: "0.1.18",
          upstreamT3Version: "0.1.17",
        }),
      ),
      /0\.1\.18.*0\.1\.17.*ERR_INSTALLER_T3_VERSION_MISMATCH/,
    );
  } finally {
    await fsp.rm(tmpCache, { recursive: true, force: true });
  }
});

function buildMinimalAsarBuffer(pkgJson) {
  const pkgBuf = Buffer.from(JSON.stringify(pkgJson), "utf8");
  const headerJson = Buffer.from(
    JSON.stringify({
      files: {
        "package.json": { size: pkgBuf.length, offset: "0" },
      },
    }),
    "utf8",
  );
  const alignedSize = Math.ceil(headerJson.length / 4) * 4;
  const headerPayloadSize = alignedSize + 8;
  const preamble = Buffer.alloc(16);
  preamble.writeUInt32LE(4, 0);
  preamble.writeUInt32LE(headerPayloadSize, 4);
  preamble.writeUInt32LE(headerPayloadSize - 4, 8);
  preamble.writeUInt32LE(headerJson.length, 12);
  const padding = Buffer.alloc(alignedSize - headerJson.length);
  return Buffer.concat([preamble, headerJson, padding, pkgBuf]);
}

test("readOfficialT3Version parses minimal asar header and removePathSafely does not traverse junctions", async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "t3x-asar-junc-"));
  try {
    const officialDir = path.join(tmpRoot, "official");
    await fsp.mkdir(path.join(officialDir, "resources"), { recursive: true });
    await fsp.writeFile(
      path.join(officialDir, "resources", "app.asar"),
      buildMinimalAsarBuffer({ name: "t3code", version: "0.1.18" }),
    );
    assert.equal(readOfficialT3Version(officialDir), "0.1.18");
    assert.equal(readOfficialT3Version(path.join(tmpRoot, "missing")), null);

    // Junction/symlink non-traversal verification
    const externalDir = path.join(tmpRoot, "external-target");
    await fsp.mkdir(externalDir, { recursive: true });
    const keepFile = path.join(externalDir, "keep.txt");
    await fsp.writeFile(keepFile, "must-survive", "utf8");

    const homeDir = path.join(tmpRoot, "home");
    const codeParent = path.join(homeDir, ".t3", "userdata", "t3x-server", "code");
    await fsp.mkdir(codeParent, { recursive: true });
    const junctionPath = path.join(codeParent, "t3x-thought-translate");
    fs.symlinkSync(
      externalDir,
      junctionPath,
      process.platform === "win32" ? "junction" : "dir",
    );

    const removed = cleanupPluginServerArtifacts({
      homeDir,
      appDataDir: path.join(tmpRoot, "roaming"),
      localAppDataDir: path.join(tmpRoot, "local"),
      isolated: false,
      keepCache: true,
    });
    assert.ok(removed.includes(junctionPath));
    assert.equal(fs.existsSync(junctionPath), false);
    assert.equal(fs.existsSync(keepFile), true);
    assert.equal(removePathSafely(path.join(tmpRoot, "does-not-exist")), false);
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});
