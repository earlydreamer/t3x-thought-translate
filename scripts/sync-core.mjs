import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const START_MARKER = "// @sync-core:start";
const END_MARKER = "// @sync-core:end";
const GLOSSARY_START_MARKER = "// @sync-glossary:start";
const GLOSSARY_END_MARKER = "// @sync-glossary:end";

function parseDntTxt(rawText) {
  const out = [];
  const seen = new Set();
  for (const rawLine of String(rawText ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function parseMultilingualTsv(rawText, fileLabel) {
  const out = [];
  const seen = new Set();
  const lines = String(rawText ?? "").replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cols = rawLine.split("\t").map((c) => c.trim());
    if (
      out.length === 0 &&
      cols.length >= 5 &&
      cols[0].toLowerCase() === "source" &&
      cols[1].toLowerCase() === "ko"
    ) {
      continue;
    }
    if (cols.length < 5 || !cols[0] || !cols[1] || !cols[2] || !cols[3] || !cols[4]) {
      throw new Error(`Invalid TSV row in ${fileLabel}:${i + 1} (expected 5 tab-separated columns: source, ko, ja, zh-CN, zh-TW).`);
    }
    const key = cols[0].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cols.slice(0, 5));
  }
  return out;
}

function renderGlossaryBlock({ dntTerms, coreRows, llmRows }) {
  const lines = [
    "// Auto-generated from glossary/builtin-dnt.txt, glossary/builtin-core.tsv, glossary/builtin-llm.tsv.",
    "// Do not edit this block manually; edit files under glossary/ and run `node scripts/sync-core.mjs`.",
    "const BUILTIN_TECH_DNT_TERMS = Object.freeze([",
    ...dntTerms.map((term) => `  ${JSON.stringify(term)},`),
    "]);",
    "",
    "const BUILTIN_TECH_GLOSSARY_CORE_TABLE = Object.freeze([",
    ...coreRows.map((row) => `  Object.freeze([${row.map((c) => JSON.stringify(c)).join(", ")}]),`),
    "]);",
    "",
    "const BUILTIN_TECH_GLOSSARY_LLM_TABLE = Object.freeze([",
    ...llmRows.map((row) => `  Object.freeze([${row.map((c) => JSON.stringify(c)).join(", ")}]),`),
    "]);",
  ];
  return `\n${lines.join("\n")}\n`;
}

export function syncGlossaryIntoCore({
  rootDir = ROOT_DIR,
  checkOnly = false,
} = {}) {
  const glossaryDir = path.join(rootDir, "glossary");
  const dntPath = path.join(glossaryDir, "builtin-dnt.txt");
  const coreTsvPath = path.join(glossaryDir, "builtin-core.tsv");
  const llmTsvPath = path.join(glossaryDir, "builtin-llm.tsv");
  if (
    !fs.existsSync(dntPath) ||
    !fs.existsSync(coreTsvPath) ||
    !fs.existsSync(llmTsvPath)
  ) {
    return { inSync: true, updated: false, skipped: true };
  }

  const corePath = path.join(rootDir, "core.js");
  const coreRaw = fs.readFileSync(corePath, "utf8").replace(/\r\n/g, "\n");
  const startIdx = coreRaw.indexOf(GLOSSARY_START_MARKER);
  const endIdx = coreRaw.indexOf(GLOSSARY_END_MARKER);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(
      `Missing or invalid ${GLOSSARY_START_MARKER} .. ${GLOSSARY_END_MARKER} markers in core.js`,
    );
  }

  const dntTerms = parseDntTxt(fs.readFileSync(dntPath, "utf8"));
  const coreRows = parseMultilingualTsv(
    fs.readFileSync(coreTsvPath, "utf8"),
    "glossary/builtin-core.tsv",
  );
  const llmRows = parseMultilingualTsv(
    fs.readFileSync(llmTsvPath, "utf8"),
    "glossary/builtin-llm.tsv",
  );

  const before = coreRaw.slice(0, startIdx + GLOSSARY_START_MARKER.length);
  const currentBlock = coreRaw.slice(startIdx + GLOSSARY_START_MARKER.length, endIdx);
  const after = coreRaw.slice(endIdx);
  const expectedBlock = renderGlossaryBlock({ dntTerms, coreRows, llmRows });

  const inSync = currentBlock === expectedBlock;
  if (checkOnly) {
    if (!inSync) {
      throw new Error(
        "core.js synced glossary block is out of date with glossary/*.tsv. Run `node scripts/sync-core.mjs`.",
      );
    }
    return { inSync: true, updated: false, skipped: false };
  }

  if (!inSync) {
    fs.writeFileSync(corePath, before + expectedBlock + after, "utf8");
    return { inSync: false, updated: true, skipped: false };
  }
  return { inSync: true, updated: false, skipped: false };
}

export function syncCore({
  rootDir = ROOT_DIR,
  checkOnly = false,
} = {}) {
  const glossaryRes = syncGlossaryIntoCore({ rootDir, checkOnly });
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
    return { inSync: true, updated: false, glossaryUpdated: false };
  }

  if (!inSync) {
    fs.writeFileSync(serverPath, before + expectedBlock + after, "utf8");
    return {
      inSync: false,
      updated: true,
      glossaryUpdated: Boolean(glossaryRes.updated),
    };
  }
  return {
    inSync: true,
    updated: Boolean(glossaryRes.updated),
    glossaryUpdated: Boolean(glossaryRes.updated),
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const checkOnly = process.argv.includes("--check");
  try {
    const res = syncCore({ checkOnly });
    if (checkOnly) {
      console.log("sync-core: OK (glossary/*.tsv, core.js, and server.mjs are in sync)");
    } else if (res.updated) {
      console.log(
        res.glossaryUpdated
          ? "sync-core: updated core.js from glossary/* and synced server.mjs"
          : "sync-core: updated server.mjs from core.js",
      );
    } else {
      console.log("sync-core: already up to date");
    }
  } catch (err) {
    console.error(`sync-core error: ${err?.message ?? err}`);
    process.exit(1);
  }
}
