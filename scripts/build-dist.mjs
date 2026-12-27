import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function copyCmdCrlf(src, dest) {
  const normalized = fs
    .readFileSync(src, "utf8")
    .replace(/\r?\n/g, "\r\n");
  fs.writeFileSync(dest, normalized, "utf8");
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    Math.floor(date.getSeconds() / 2);
  const dosDate =
    ((year - 1980) << 9) |
    ((date.getMonth() + 1) << 5) |
    date.getDate();
  return { dosTime, dosDate };
}

function collectFilesRecursive(dir, relPrefix = "") {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const files = [];
  for (const entry of entries) {
    const absPath = path.join(dir, entry.name);
    const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursive(absPath, relPosix));
    } else if (entry.isFile()) {
      files.push({ absPath, relPosix });
    }
  }
  return files;
}

// Pure Node.js ZIP builder emitting POSIX "/" entry paths across all platforms
// (Windows PowerShell Compress-Archive가 기록하는 "\" 경로 구분자가 t3xUnzip에서 거부되는 문제 방지).
function zipDirectory(stageDir, zipPath, _distDir, bundleName) {
  fs.rmSync(zipPath, { force: true });
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  const files = collectFilesRecursive(stageDir);
  if (files.length > 0xffff) {
    throw new RangeError(`ZIP32 entry limit exceeded: ${files.length}`);
  }

  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const file of files) {
    const entryName = `${bundleName}/${file.relPosix}`;
    const nameBuf = Buffer.from(entryName, "utf8");
    const data = fs.readFileSync(file.absPath);
    const stat = fs.statSync(file.absPath);
    const { dosTime, dosDate } = toDosDateTime(stat.mtime);
    const checksum = computeCrc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 6 });
    const useDeflate = deflated.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : data;

    if (
      offset >= 0xffffffff ||
      data.length >= 0xffffffff ||
      payload.length >= 0xffffffff
    ) {
      throw new RangeError(`ZIP32 size limit exceeded for entry: ${entryName}`);
    }

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, payload);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(checksum, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  if (offset >= 0xffffffff || cdBuf.length >= 0xffffffff) {
    throw new RangeError("ZIP32 archive size limit exceeded.");
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(zipPath, Buffer.concat([...localParts, cdBuf, eocd]));
}

function getPluginFileList(manifest) {
  return [
    "plugin.json",
    ...(Array.isArray(manifest.entries?.web)
      ? manifest.entries.web
      : [manifest.entries?.web].filter(Boolean)),
    ...(manifest.entries?.styles ?? []),
    ...(manifest.entries?.server ? [manifest.entries.server] : []),
    ...(manifest.assets ?? []),
  ];
}

export function buildPluginDist({
  rootDir = ROOT_DIR,
  distDir = path.join(rootDir, "dist"),
} = {}) {
  const manifestPath = path.join(rootDir, "plugin.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing plugin.json at ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const bundleName = `${manifest.id}-v${manifest.version}`;
  const stageDir = path.join(distDir, bundleName);
  const zipPath = path.join(distDir, `${bundleName}.zip`);

  fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  fs.mkdirSync(stageDir, { recursive: true });

  for (const rel of getPluginFileList(manifest)) {
    const src = path.join(rootDir, rel);
    const dest = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  const licenseSrc = path.join(rootDir, "LICENSE");
  if (fs.existsSync(licenseSrc)) {
    fs.copyFileSync(licenseSrc, path.join(stageDir, "LICENSE"));
  }

  zipDirectory(stageDir, zipPath, distDir, bundleName);
  const stat = fs.statSync(zipPath);

  return {
    kind: "plugin",
    bundleName,
    stageDir,
    zipPath,
    zipSizeBytes: stat.size,
  };
}

export function buildInstallerDist({
  rootDir = ROOT_DIR,
  distDir = path.join(rootDir, "dist"),
} = {}) {
  const manifestPath = path.join(rootDir, "plugin.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing plugin.json at ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const bundleName = `t3-thought-translate-installer-win-x64-v${manifest.version}`;
  const stageDir = path.join(distDir, bundleName);
  const zipPath = path.join(distDir, `${bundleName}.zip`);

  fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  fs.mkdirSync(stageDir, { recursive: true });

  copyCmdCrlf(
    path.join(rootDir, "installer", "Install.cmd"),
    path.join(stageDir, "Install.cmd"),
  );
  copyCmdCrlf(
    path.join(rootDir, "installer", "Uninstall.cmd"),
    path.join(stageDir, "Uninstall.cmd"),
  );

  const readmeTxt = [
    `T3 Code - Thought Translate One-Click Installer v${manifest.version}`,
    "",
    "This companion installer downloads the latest official upstream",
    "ZiHao256/t3code-extensions release, installs T3 Code Extensions without",
    "modifying your official T3 Code installation, and pre-loads the",
    "Thought Translate plugin.",
    "",
    "1. Install: Close official T3 Code, then run Install.cmd.",
    "   - Optional: Install.cmd --upstream-ref v0.17.0 (pin a specific upstream tag)",
    "   - Optional: Install.cmd --isolated (separate profile & port 3775)",
    "2. Use: Launch 'T3 Code Extensions' from the Start Menu.",
    "3. Uninstall: Remove via Windows Settings -> Apps, or run Uninstall.cmd.",
    "",
    "Already using T3 Code Extensions? Install directly from the in-app",
    "Extensions marketplace or drop t3x-thought-translate-v*.zip instead.",
    "",
  ].join("\r\n");
  fs.writeFileSync(path.join(stageDir, "README.txt"), readmeTxt, "utf8");

  const licenseSrc = path.join(rootDir, "LICENSE");
  if (fs.existsSync(licenseSrc)) {
    fs.copyFileSync(licenseSrc, path.join(stageDir, "LICENSE"));
  }

  // Plugin payload
  const pluginDest = path.join(stageDir, "plugin");
  fs.mkdirSync(pluginDest, { recursive: true });
  for (const rel of getPluginFileList(manifest)) {
    const src = path.join(rootDir, rel);
    const dest = path.join(pluginDest, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  // Thin installer scripts (no vendored t3code-extensions copy)
  const installerDest = path.join(stageDir, "installer");
  fs.mkdirSync(installerDest, { recursive: true });
  for (const file of [
    "manage.cjs",
    "bundle-seed.cjs",
    "upstream.cjs",
    "Install.cmd",
    "Uninstall.cmd",
  ]) {
    const src = path.join(rootDir, "installer", file);
    const dest = path.join(installerDest, file);
    if (file.endsWith(".cmd")) copyCmdCrlf(src, dest);
    else fs.copyFileSync(src, dest);
  }

  zipDirectory(stageDir, zipPath, distDir, bundleName);
  const stat = fs.statSync(zipPath);

  return {
    kind: "installer",
    bundleName,
    stageDir,
    zipPath,
    zipSizeBytes: stat.size,
  };
}

export function buildDist({
  rootDir = ROOT_DIR,
  distDir = path.join(rootDir, "dist"),
  mode = "all",
} = {}) {
  const results = [];
  if (mode === "plugin" || mode === "all") {
    results.push(buildPluginDist({ rootDir, distDir }));
  }
  if (mode === "installer" || mode === "all") {
    results.push(buildInstallerDist({ rootDir, distDir }));
  }
  return results;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = new Set(process.argv.slice(2));
  const mode = args.has("--plugin")
    ? "plugin"
    : args.has("--installer")
      ? "installer"
      : "all";
  const results = buildDist({ mode });
  for (const res of results) {
    console.log(
      `Built [${res.kind}]: ${res.zipPath} (${(res.zipSizeBytes / 1024).toFixed(1)} KB)`,
    );
  }
}
