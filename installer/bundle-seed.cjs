"use strict";

const path = require("node:path");

const INSTALL_LOOP_ANCHOR =
  'for (const item of store.get("t3x:installed", [])) addRecord(item);';
const BOOT_CALL_ANCHOR = "\nboot();\n";

function loadBundledExtension(pluginDir, hostBuildModule) {
  const resolved = path.resolve(pluginDir);
  const loaded = hostBuildModule.readExtension(resolved);
  return {
    manifest: loaded.manifest,
    files: loaded.files,
  };
}

function serializeForScript(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function buildSeedSnippet(bundledExtensions) {
  const serialized = serializeForScript(bundledExtensions);
  return [
    "",
    `const __T3X_BUNDLED = ${serialized};`,
    "function __t3xSeedBundled() {",
    "  if (!persistent || !Array.isArray(__T3X_BUNDLED) || __T3X_BUNDLED.length === 0) return;",
    '  const seeded = { ...(store.get("t3x:bundled-seeded", {}) || {}) };',
    '  const installed = [...store.get("t3x:installed", [])];',
    '  const enabled = { ...(store.get("t3x:enabled", {}) || {}) };',
    "  let changedInstalled = false;",
    "  let changedEnabled = false;",
    "  let changedSeeded = false;",
    "  for (const item of __T3X_BUNDLED) {",
    "    const id = item?.manifest?.id;",
    "    const ver = item?.manifest?.version;",
    "    if (!id || !ver) continue;",
    "    const existingIdx = installed.findIndex((x) => x?.manifest?.id === id);",
    "    const existing = existingIdx >= 0 ? installed[existingIdx] : null;",
    "    const prevSeededVer = seeded[id];",
    "    if (!prevSeededVer && !existing) {",
    "      installed.push({",
    "        manifest: item.manifest,",
    "        files: item.files,",
    '        source: { kind: "bundled", url: "Bundled" },',
    "        installedAt: new Date().toISOString(),",
    "      });",
    "      if (enabled[id] === undefined) {",
    "        enabled[id] = true;",
    "        changedEnabled = true;",
    "      }",
    "      seeded[id] = ver;",
    "      changedInstalled = true;",
    "      changedSeeded = true;",
    '    } else if (existing?.source?.kind === "bundled" && existing.manifest?.version !== ver) {',
    "      installed[existingIdx] = {",
    "        manifest: item.manifest,",
    "        files: item.files,",
    '        source: { kind: "bundled", url: "Bundled" },',
    "        installedAt: new Date().toISOString(),",
    "      };",
    "      seeded[id] = ver;",
    "      changedInstalled = true;",
    "      changedSeeded = true;",
    "    } else if (!prevSeededVer && existing) {",
    "      seeded[id] = ver;",
    "      changedSeeded = true;",
    "    }",
    "  }",
    '  if (changedInstalled) store.set("t3x:installed", installed).catch(() => {});',
    '  if (changedEnabled) store.set("t3x:enabled", enabled).catch(() => {});',
    '  if (changedSeeded) store.set("t3x:bundled-seeded", seeded).catch(() => {});',
    "}",
    "",
  ].join("\n");
}

function replaceOnceStrict(source, anchor, replacement, label) {
  const parts = source.split(anchor);
  if (parts.length !== 2) {
    const err = new Error(
      `Expected unique anchor for ${label} (found ${parts.length - 1} occurrences).`,
    );
    err.code = "ERR_SEED_ANCHOR_MISMATCH";
    throw err;
  }
  return parts[0] + replacement + parts[1];
}

function injectSeedIntoRuntime(runtimeCode, bundledExtensions) {
  if (!Array.isArray(bundledExtensions) || bundledExtensions.length === 0) {
    return runtimeCode;
  }

  let out = replaceOnceStrict(
    runtimeCode,
    INSTALL_LOOP_ANCHOR,
    `__t3xSeedBundled();\n      ${INSTALL_LOOP_ANCHOR}`,
    "install loop anchor",
  );

  out = replaceOnceStrict(
    out,
    BOOT_CALL_ANCHOR,
    `\n${buildSeedSnippet(bundledExtensions)}\nboot();\n`,
    "boot() anchor",
  );

  return out;
}

function patchBuildModule(hostBuildPath, pluginDirs, { strict = false } = {}) {
  const resolvedBuild = path.resolve(hostBuildPath);
  const buildMod = require(resolvedBuild);
  const bundled = pluginDirs.map((dir) => loadBundledExtension(dir, buildMod));

  const state = {
    attempted: false,
    injected: false,
    reason: null,
  };

  if (!buildMod.__t3xSeedPatched) {
    const origRuntime = buildMod.runtime;
    buildMod.runtime = () => {
      state.attempted = true;
      const code = origRuntime();
      try {
        const seeded = injectSeedIntoRuntime(code, bundled);
        state.injected = true;
        state.reason = null;
        return seeded;
      } catch (error) {
        state.injected = false;
        state.reason = String(error?.message ?? error);
        if (strict) throw error;
        // Graceful fallback: skip bundle seeding when upstream runtime anchors drift (호스트 구조 불일치 시 순정 설치로 폴백).
        console.warn(
          `[t3x-thought-translate] Skipping bundled plugin seed due to upstream host structure drift (${state.reason}). ` +
            "Install Thought Translate via the in-app Extensions marketplace or ZIP file after setup.",
        );
        return code;
      }
    };
    buildMod.__t3xSeedPatched = true;
    buildMod.__t3xSeedState = state;
  }

  return buildMod;
}

module.exports = {
  INSTALL_LOOP_ANCHOR,
  BOOT_CALL_ANCHOR,
  loadBundledExtension,
  buildSeedSnippet,
  injectSeedIntoRuntime,
  patchBuildModule,
};
