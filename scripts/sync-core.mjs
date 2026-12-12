import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const START_MARKER = "// @sync-core:start";
const END_MARKER = "// @sync-core:end";

export function syncCore({
  rootDir = ROOT_DIR,
  checkOnly = false,
} = {}) {
  const corePath = path.join(rootDir, "core.js");
  const serverPath = path.join(rootDir, "server.mjs");

  const coreSource = fs.readFileSync(corePath, "utf8").replace(/\r\n/g, "\n").trim();
  if (/^\s*(?:import|export)\b/m.test(coreSource)) {
    throw new Error("core.js must not contain ES module import/export statements.");
  }

  const serverSource = fs.readFileSync(serverPath, "utf8").replace(/\r\n/g, "\n");
  const startIdx = serverSource.indexOf(START_MARKER);
  const endIdx = serverSource.indexOf(END_MARKER);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(`Missing or invalid ${START_MARKER} .. ${END_MARKER} markers in server.mjs`);
  }

  const before = serverSource.slice(0, startIdx + START_MARKER.length);
  const currentBlock = serverSource.slice(startIdx + START_MARKER.length, endIdx);
  const after = serverSource.slice(endIdx);
  const expectedBlock = `\n${coreSource}\n`;

  const inSync = currentBlock === expectedBlock;
  if (checkOnly) {
    if (!inSync) {
      throw new Error(
        "server.mjs synced core block is out of date with core.js. Run `node scripts/sync-core.mjs`.",
      );
    }
    return { inSync: true, updated: false };
  }

  if (!inSync) {
    fs.writeFileSync(serverPath, before + expectedBlock + after, "utf8");
    return { inSync: false, updated: true };
  }
  return { inSync: true, updated: false };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const checkOnly = process.argv.includes("--check");
  try {
    const res = syncCore({ checkOnly });
    if (checkOnly) {
      console.log("sync-core: OK (core.js and server.mjs are in sync)");
    } else if (res.updated) {
      console.log("sync-core: updated server.mjs from core.js");
    } else {
      console.log("sync-core: already up to date");
    }
  } catch (err) {
    console.error(`sync-core error: ${err?.message ?? err}`);
    process.exit(1);
  }
}
