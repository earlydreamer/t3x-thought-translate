"use strict";

const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const UPSTREAM_REPO = "ZiHao256/t3code-extensions";
const GITHUB_WEB = "https://github.com";
const GITHUB_API = "https://api.github.com";
const REF_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;

const MAX_UPSTREAM_ZIP_BYTES = 20 * 1024 * 1024;
const MAX_UPSTREAM_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_UPSTREAM_ZIP_ENTRIES = 2000;
const ALLOWED_ARCHIVE_HOSTS = new Set([
  "github.com",
  "codeload.github.com",
  "objects.githubusercontent.com",
]);

function getDefaultCacheDir({
  env = process.env,
  homeDir = os.homedir(),
  platform = process.platform,
} = {}) {
  if (platform === "win32") {
    const localAppData =
      env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "t3x-thought-translate", "upstream-cache");
  }
  return path.join(homeDir, ".cache", "t3x-thought-translate", "upstream-cache");
}

function classifyRef(ref) {
  return /^v?\d+\.\d+\.\d+/.test(ref) ? "tag" : "branch";
}

function buildArchiveUrl(repo, ref, kind) {
  const encoded = encodeURIComponent(ref);
  if (kind === "tag") {
    return `${GITHUB_WEB}/${repo}/archive/refs/tags/${encoded}.zip`;
  }
  return `${GITHUB_WEB}/${repo}/archive/refs/heads/${encoded}.zip`;
}

function parseReleaseTagFromLocation(location) {
  if (typeof location !== "string") return null;
  const match = location.match(/\/releases\/tag\/([^/?#]+)/);
  if (!match) return null;
  try {
    const tag = decodeURIComponent(match[1]);
    return REF_RE.test(tag) ? tag : null;
  } catch {
    return null;
  }
}

function assertAllowedArchiveUrl(rawUrl) {
  if (!rawUrl) return;
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new Error(`유효하지 않은 다운로드 URL입니다: ${rawUrl}`);
  }
  if (
    parsed.protocol !== "https:" ||
    !ALLOWED_ARCHIVE_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error(
      `허용되지 않은 업스트림 다운로드 호스트입니다: ${parsed.hostname}`,
    );
  }
}

async function readBoundedBuffer(res, maxBytes = MAX_UPSTREAM_ZIP_BYTES) {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `업스트림 아카이브 크기가 허용 상한(${maxBytes} B)을 초과했습니다.`,
            );
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
      return Buffer.concat(chunks, total);
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore release error
      }
    }
  }

  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > maxBytes) {
    throw new Error(
      `업스트림 아카이브 크기가 허용 상한(${maxBytes} B)을 초과했습니다.`,
    );
  }
  return bytes;
}

function validateZipArchiveBuffer(
  buf,
  {
    maxEntries = MAX_UPSTREAM_ZIP_ENTRIES,
    maxUncompressedBytes = MAX_UPSTREAM_UNCOMPRESSED_BYTES,
  } = {},
) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error("유효한 ZIP 아카이브가 아닙니다.");
  }

  const minOffset = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error("ZIP End-of-Central-Directory 헤더를 찾을 수 없습니다.");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error("ZIP64 확장 아카이브는 지원되지 않습니다.");
  }
  if (totalEntries > maxEntries) {
    throw new Error(
      `ZIP 엔트리 수가 허용 상한(${maxEntries})을 초과했습니다: ${totalEntries}`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("ZIP Central Directory 범위가 손상되었습니다.");
  }

  let ptr = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let count = 0;
  let totalUncompressed = 0;

  while (ptr < cdEnd) {
    if (ptr + 46 > cdEnd || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error("ZIP Central Directory 엔트리가 손상되었습니다.");
    }
    const versionMadeBy = buf.readUInt16LE(ptr + 4);
    const flags = buf.readUInt16LE(ptr + 8);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const externalAttr = buf.readUInt32LE(ptr + 38);

    const nextPtr = ptr + 46 + nameLen + extraLen + commentLen;
    if (nextPtr > cdEnd) {
      throw new Error("ZIP 엔트리 길이가 범위를 벗어났습니다.");
    }

    const entryName = buf.toString(
      flags & 0x0800 ? "utf8" : "latin1",
      ptr + 46,
      ptr + 46 + nameLen,
    );

    if (
      entryName.includes("\0") ||
      entryName.startsWith("/") ||
      entryName.startsWith("\\") ||
      /^[A-Za-z]:/.test(entryName) ||
      entryName.split(/[\\/]+/).some((seg) => seg === "..")
    ) {
      throw new Error(`안전하지 않은 ZIP 경로가 감지되었습니다: ${entryName}`);
    }

    const hostOs = versionMadeBy >> 8;
    const unixType = (externalAttr >>> 16) & 0o170000;
    if (hostOs === 3 && unixType === 0o120000) {
      throw new Error(`심볼릭 링크가 포함된 ZIP 엔트리는 허용되지 않습니다: ${entryName}`);
    }

    totalUncompressed += uncompSize;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new Error(
        `ZIP 압축 해제 총 크기가 허용 상한(${maxUncompressedBytes} B)을 초과했습니다.`,
      );
    }

    count += 1;
    if (count > maxEntries) {
      throw new Error(`ZIP 엔트리 수가 허용 상한(${maxEntries})을 초과했습니다.`);
    }
    ptr = nextPtr;
  }

  if (count !== totalEntries) {
    throw new Error("ZIP 엔트리 수가 헤더 선언과 일치하지 않습니다.");
  }

  return { entries: count, totalUncompressedBytes: totalUncompressed };
}

async function resolveUpstreamRef({
  repo = UPSTREAM_REPO,
  ref = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (ref) {
    const trimmed = String(ref).trim();
    if (!REF_RE.test(trimmed)) {
      throw new Error(
        `유효하지 않은 업스트림 태그/브랜치 이름입니다: ${trimmed}`,
      );
    }
    return { ref: trimmed, kind: classifyRef(trimmed) };
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Node.js fetch API가 필요합니다.");
  }

  // 1. Prefer github.com/releases/latest redirect (does not consume GitHub API rate limit).
  try {
    const res = await fetchImpl(`${GITHUB_WEB}/${repo}/releases/latest`, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": "t3x-thought-translate-installer" },
      signal: AbortSignal.timeout(15_000),
    });
    const loc = res.headers?.get?.("location") || res.url || "";
    const tag = parseReleaseTagFromLocation(loc);
    if (tag) {
      return { ref: tag, kind: "tag" };
    }
  } catch {
    // Fall through to GitHub API lookup
  }

  // 2. Fallback to GitHub REST API.
  try {
    const res = await fetchImpl(`${GITHUB_API}/repos/${repo}/releases/latest`, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "t3x-thought-translate-installer",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.tag_name === "string" && REF_RE.test(data.tag_name)) {
        return { ref: data.tag_name, kind: "tag" };
      }
    }
  } catch {
    // Throw explicit resolution failure below instead of mutably pulling an arbitrary branch.
  }

  throw new Error(
    "최신 릴리즈 태그를 확인하지 못했습니다. --upstream-ref <태그> 옵션으로 버전을 지정해 주세요.",
  );
}

function defaultExtractZip(zipPath, destDir, platform = process.platform) {
  validateZipArchiveBuffer(fs.readFileSync(zipPath));
  fs.mkdirSync(destDir, { recursive: true });
  if (platform === "win32") {
    const setup = '$env:PSModulePath = "$PSHOME\\Modules"';
    const cmd = `${setup}; Expand-Archive -LiteralPath $env:T3X_ZIP -DestinationPath $env:T3X_DEST -Force`;
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", cmd],
      {
        env: { ...process.env, T3X_ZIP: zipPath, T3X_DEST: destDir },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    return;
  }
  execFileSync("unzip", ["-q", "-o", zipPath, "-d", destDir], {
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function validateUpstreamDir(dir) {
  const pkgPath = path.join(dir, "package.json");
  const installPath = path.join(dir, "install.cjs");
  if (!fs.existsSync(pkgPath) || !fs.existsSync(installPath)) {
    throw new Error(
      `유효한 t3code-extensions 디렉터리가 아닙니다 (${dir}): package.json 또는 install.cjs가 없습니다.`,
    );
  }
  return JSON.parse(fs.readFileSync(pkgPath, "utf8"));
}

async function ensureUpstreamRepo({
  repo = UPSTREAM_REPO,
  ref = null,
  localDir = null,
  expectedSha256 = null,
  cacheDir = getDefaultCacheDir(),
  fetchImpl = globalThis.fetch,
  extractFn = defaultExtractZip,
  forceRefresh = false,
} = {}) {
  if (expectedSha256 !== null && expectedSha256 !== undefined) {
    if (!SHA256_RE.test(String(expectedSha256).trim())) {
      throw new Error(
        `유효하지 않은 SHA-256 해시 형식입니다: ${expectedSha256}`,
      );
    }
  }

  if (localDir) {
    const resolved = path.resolve(localDir);
    const pkg = validateUpstreamDir(resolved);
    return {
      dir: resolved,
      ref: "local",
      kind: "local",
      cached: true,
      pkg,
    };
  }

  const resolvedRef = await resolveUpstreamRef({ repo, ref, fetchImpl });
  const safeName = resolvedRef.ref.replace(/[^A-Za-z0-9._-]/g, "_");
  const targetDir = path.join(cacheDir, safeName);

  if (
    !forceRefresh &&
    !expectedSha256 &&
    resolvedRef.kind === "tag" &&
    fs.existsSync(path.join(targetDir, "install.cjs")) &&
    fs.existsSync(path.join(targetDir, "package.json"))
  ) {
    const pkg = validateUpstreamDir(targetDir);
    return {
      dir: targetDir,
      ref: resolvedRef.ref,
      kind: resolvedRef.kind,
      cached: true,
      pkg,
    };
  }

  const archiveUrl = buildArchiveUrl(repo, resolvedRef.ref, resolvedRef.kind);
  const res = await fetchImpl(archiveUrl, {
    method: "GET",
    redirect: "follow",
    headers: { "User-Agent": "t3x-thought-translate-installer" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(
      `업스트림 ${repo} (${resolvedRef.ref}) 다운로드 실패: HTTP ${res.status}`,
    );
  }
  assertAllowedArchiveUrl(res.url);
  const bytes = await readBoundedBuffer(res, MAX_UPSTREAM_ZIP_BYTES);

  if (expectedSha256) {
    const actualSha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    if (actualSha256.toLowerCase() !== String(expectedSha256).trim().toLowerCase()) {
      throw new Error(
        `업스트림 ${repo} (${resolvedRef.ref}) SHA-256 무결성 검증에 실패했습니다 (expected ${expectedSha256}, actual ${actualSha256}).`,
      );
    }
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpWork = fs.mkdtempSync(path.join(cacheDir, ".dl-"));
  const zipPath = path.join(tmpWork, "upstream.zip");
  const extractDir = path.join(tmpWork, "extracted");

  try {
    fs.writeFileSync(zipPath, bytes);
    extractFn(zipPath, extractDir);

    const entries = fs
      .readdirSync(extractDir, { withFileTypes: true })
      .filter((e) => e.isDirectory());
    const unpackedRoot =
      entries.length === 1
        ? path.join(extractDir, entries[0].name)
        : extractDir;

    const pkg = validateUpstreamDir(unpackedRoot);

    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.renameSync(unpackedRoot, targetDir);

    return {
      dir: targetDir,
      ref: resolvedRef.ref,
      kind: resolvedRef.kind,
      cached: false,
      pkg,
    };
  } finally {
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
}

module.exports = {
  UPSTREAM_REPO,
  MAX_UPSTREAM_ZIP_BYTES,
  MAX_UPSTREAM_UNCOMPRESSED_BYTES,
  MAX_UPSTREAM_ZIP_ENTRIES,
  ALLOWED_ARCHIVE_HOSTS,
  getDefaultCacheDir,
  buildArchiveUrl,
  parseReleaseTagFromLocation,
  assertAllowedArchiveUrl,
  validateZipArchiveBuffer,
  resolveUpstreamRef,
  validateUpstreamDir,
  ensureUpstreamRepo,
};
