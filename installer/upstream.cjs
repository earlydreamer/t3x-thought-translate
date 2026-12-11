"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const UPSTREAM_REPO = "ZiHao256/t3code-extensions";
const GITHUB_WEB = "https://github.com";
const GITHUB_API = "https://api.github.com";
const REF_RE = /^[A-Za-z0-9._-]{1,100}$/;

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
    // Fall through to default branch
  }

  return { ref: "main", kind: "branch" };
}

function defaultExtractZip(zipPath, destDir, platform = process.platform) {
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
  cacheDir = getDefaultCacheDir(),
  fetchImpl = globalThis.fetch,
  extractFn = defaultExtractZip,
  forceRefresh = false,
} = {}) {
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
  const bytes = Buffer.from(await res.arrayBuffer());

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
  getDefaultCacheDir,
  buildArchiveUrl,
  parseReleaseTagFromLocation,
  resolveUpstreamRef,
  validateUpstreamDir,
  ensureUpstreamRepo,
};
