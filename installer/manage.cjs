"use strict";

if (process.versions.electron) process.noAsar = true;

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { patchBuildModule } = require("./bundle-seed.cjs");
const { UPSTREAM_REPO, ensureUpstreamRepo } = require("./upstream.cjs");

const UNINSTALL_REG_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\T3CodeThoughtTranslate";
const DISPLAY_NAME = "T3 Code Extensions (Thought Translate)";
const PLUGIN_ID = "t3x-thought-translate";
const APP_NAME = "T3 Code Extensions";
const BUNDLE_ID = "local.t3-extensions.app";
const PROFILE_NAME = "t3-extensions-profile";
const UNINSTALLER_SUBDIR = "uninstaller";

function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  let command = null;
  let isolated = false;
  let sharedExplicit = false;
  let dryRun = false;
  let purgeProfile = false;
  let keepCache = false;
  let yes = false;
  let noSeed = false;
  let source = null;
  let upstreamRef = null;
  let upstreamDir = null;
  let upstreamSha256 = null;

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === "--isolated") {
      isolated = true;
    } else if (token === "--shared") {
      sharedExplicit = true;
    } else if (token === "--dry-run") {
      dryRun = true;
    } else if (token === "--purge-profile") {
      purgeProfile = true;
    } else if (token === "--keep-cache") {
      keepCache = true;
    } else if (token === "--yes" || token === "-y") {
      yes = true;
    } else if (token === "--from-temp") {
      // Internal flag passed by Uninstall.cmd after copying itself to %TEMP%
    } else if (token === "--no-seed") {
      noSeed = true;
    } else if (token === "--source") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--source 옵션에는 공식 T3 Code 경로가 필요합니다.");
      }
      source = next;
      i += 1;
    } else if (token === "--upstream-ref") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--upstream-ref 옵션에는 태그 또는 브랜치 이름이 필요합니다.");
      }
      upstreamRef = next;
      i += 1;
    } else if (token === "--upstream-dir") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--upstream-dir 옵션에는 로컬 t3code-extensions 경로가 필요합니다.");
      }
      upstreamDir = next;
      i += 1;
    } else if (token === "--upstream-sha256") {
      const next = args[i + 1];
      if (!next || !/^[a-f0-9]{64}$/i.test(next.trim())) {
        throw new Error("--upstream-sha256 옵션에는 64자리 SHA-256 해시가 필요합니다.");
      }
      upstreamSha256 = next.trim().toLowerCase();
      i += 1;
    } else if (token === "--help" || token === "-h") {
      command = "help";
    } else if (!token.startsWith("-") && !command) {
      command = token;
    } else {
      throw new Error(`알 수 없는 인자입니다: ${token}`);
    }
  }

  if (isolated && sharedExplicit) {
    throw new Error("--shared와 --isolated는 동시에 사용할 수 없습니다.");
  }

  return {
    command: command || "help",
    isolated,
    dryRun,
    purgeProfile,
    keepCache,
    yes,
    noSeed,
    source,
    upstreamRef,
    upstreamDir,
    upstreamSha256,
  };
}

function resolvePaths(baseDir = path.resolve(__dirname, "..")) {
  const root = path.resolve(baseDir);

  // 1. Development repository layout (plugin.json at root + installer/)
  if (
    fs.existsSync(path.join(root, "plugin.json")) &&
    fs.existsSync(path.join(root, "installer", "manage.cjs"))
  ) {
    return {
      layout: "dev",
      rootDir: root,
      pluginDir: root,
      installerDir: path.join(root, "installer"),
    };
  }

  // 2. Distribution installer bundle layout (plugin/ + installer/)
  if (
    fs.existsSync(path.join(root, "plugin", "plugin.json")) &&
    fs.existsSync(path.join(root, "installer", "manage.cjs"))
  ) {
    return {
      layout: "dist",
      rootDir: root,
      pluginDir: path.join(root, "plugin"),
      installerDir: path.join(root, "installer"),
    };
  }

  // 3. Installed uninstaller payload layout (%LOCALAPPDATA%\Programs\T3 Code Extensions\uninstaller)
  if (
    fs.existsSync(path.join(root, "installer", "manage.cjs")) ||
    fs.existsSync(path.join(root, "bundle-meta.json"))
  ) {
    return {
      layout: "uninstaller",
      rootDir: root,
      pluginDir: null,
      installerDir: fs.existsSync(path.join(root, "installer"))
        ? path.join(root, "installer")
        : root,
    };
  }

  throw new Error(
    `유효한 패키지 구조를 찾을 수 없습니다 (${root}). plugin.json 또는 installer/manage.cjs가 필요합니다.`,
  );
}

function readFallbackPluginVersion() {
  for (const rel of [
    ["..", "plugin", "plugin.json"],
    ["..", "plugin.json"],
    ["..", "package.json"],
  ]) {
    try {
      const candidate = path.join(__dirname, ...rel);
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (typeof parsed?.version === "string" && parsed.version.trim()) {
        return parsed.version.trim();
      }
    } catch {
      // Ignore malformed candidate and fall through to next file
    }
  }
  return "0.0.0";
}

function readBundleMetadata(paths) {
  if (paths.pluginDir) {
    const manifestPath = path.join(paths.pluginDir, "plugin.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return {
      pluginId: manifest.id,
      pluginVersion: manifest.version,
      pluginName: manifest.name,
      upstreamRepo: UPSTREAM_REPO,
    };
  }

  const metaPath = path.join(paths.rootDir, "bundle-meta.json");
  if (fs.existsSync(metaPath)) {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  }

  return {
    pluginId: PLUGIN_ID,
    pluginVersion: readFallbackPluginVersion(),
    pluginName: "Thought Translate",
    upstreamRepo: UPSTREAM_REPO,
  };
}

function findOfficialT3Dir(
  explicitSource,
  {
    env = process.env,
    existsSync = fs.existsSync,
    execSync = execFileSync,
    platform = process.platform,
  } = {},
) {
  if (explicitSource) {
    const resolved = path.resolve(explicitSource);
    if (!existsSync(resolved)) {
      throw new Error(`지정한 공식 T3 Code 경로가 존재하지 않습니다: ${resolved}`);
    }
    return resolved;
  }

  if (platform === "darwin") {
    const macApp = "/Applications/T3 Code (Beta).app";
    if (!existsSync(macApp)) {
      throw new Error(`공식 T3 Code를 찾을 수 없습니다: ${macApp}`);
    }
    return macApp;
  }

  if (platform === "linux") {
    const linuxApp = "/opt/T3 Code (Beta)";
    if (!existsSync(linuxApp)) {
      throw new Error(
        `공식 T3 Code를 찾을 수 없습니다 (${linuxApp}). --source 옵션으로 경로를 지정해 주세요.`,
      );
    }
    return linuxApp;
  }

  const defaultWinDir = env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, "Programs", "t3code")
    : null;
  if (
    defaultWinDir &&
    existsSync(path.join(defaultWinDir, "T3 Code (Beta).exe"))
  ) {
    return defaultWinDir;
  }

  try {
    const psScript =
      "$env:PSModulePath = \"$PSHOME\\Modules\"; Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' -ErrorAction SilentlyContinue | " +
      "ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } | " +
      "Where-Object { $_.DisplayName -like 'T3 Code (Beta)*' -and $_.InstallLocation } | " +
      "Select-Object -ExpandProperty InstallLocation -First 1";
    const found = execSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (found && existsSync(path.join(found, "T3 Code (Beta).exe"))) {
      return found;
    }
  } catch {
    // Registry probe is best-effort
  }

  throw new Error(
    "공식 T3 Code (Beta) 설치를 찾을 수 없습니다. 공식 T3 Code를 먼저 설치하거나 --source <경로>를 지정해 주세요.",
  );
}

function getWindowsInstallDir(env = process.env) {
  const localAppData =
    env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "Programs", APP_NAME);
}

function getWindowsShortcutPath(env = process.env) {
  const appData =
    env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(
    appData,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    `${APP_NAME}.lnk`,
  );
}

function readInstalledMark(installDir) {
  const markPath = path.join(installDir, "t3-extensions.json");
  if (!fs.existsSync(markPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(markPath, "utf8"));
  } catch {
    return null;
  }
}

function removeWindowsInstalledApp(
  installDir,
  {
    shortcutPath = getWindowsShortcutPath(),
    execSync = execFileSync,
  } = {},
) {
  if (!fs.existsSync(installDir)) {
    return { removedDir: false, removedShortcut: false };
  }

  const mark = readInstalledMark(installDir);
  if (!mark || mark.id !== BUNDLE_ID) {
    throw new Error(
      `t3code-extensions로 설치된 폴더인지 확인할 수 없습니다: ${installDir}`,
    );
  }

  const parentDir = path.dirname(installDir);
  const trash = fs.mkdtempSync(path.join(parentDir, ".t3-extensions-rm-"));
  const movedDir = path.join(trash, path.basename(installDir));

  try {
    fs.renameSync(installDir, movedDir);
  } catch (error) {
    fs.rmSync(trash, { recursive: true, force: true });
    throw new Error(
      `앱 폴더를 제거할 수 없습니다 (${error.code ?? error.message}). 실행 중인 '${APP_NAME}'을 먼저 종료해 주세요.`,
    );
  }

  let removedShortcut = false;
  if (shortcutPath && fs.existsSync(shortcutPath)) {
    try {
      const expectedExe = path.join(installDir, `${APP_NAME}.exe`).toLowerCase();
      const target = execSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          '$env:PSModulePath = "$PSHOME\\Modules"; (New-Object -ComObject WScript.Shell).CreateShortcut($env:T3X_LNK).TargetPath',
        ],
        {
          encoding: "utf8",
          env: { ...process.env, T3X_LNK: shortcutPath },
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
        },
      )
        .trim()
        .toLowerCase();
      if (target === expectedExe) {
        fs.rmSync(shortcutPath, { force: true });
        removedShortcut = true;
      }
    } catch {
      // Ignore shortcut inspection failures
    }
  }

  try {
    fs.rmSync(trash, { recursive: true, force: true });
  } catch (error) {
    console.warn(
      `일부 임시 파일을 삭제하지 못했습니다 (${error.code ?? error.message}): ${trash}`,
    );
  }

  return { removedDir: true, removedShortcut };
}

function buildUninstallRegistryArgs({
  regKey = UNINSTALL_REG_KEY,
  displayName = DISPLAY_NAME,
  version,
  installDir,
  uninstallCmd,
  displayIcon,
}) {
  const entries = [
    ["DisplayName", "REG_SZ", displayName],
    ["DisplayVersion", "REG_SZ", String(version || readFallbackPluginVersion())],
    ["Publisher", "REG_SZ", PLUGIN_ID],
    ["InstallLocation", "REG_SZ", installDir],
    [
      "DisplayIcon",
      "REG_SZ",
      displayIcon || path.join(installDir, `${APP_NAME}.exe`),
    ],
    ["UninstallString", "REG_SZ", `"${uninstallCmd}" --yes`],
    ["QuietUninstallString", "REG_SZ", `"${uninstallCmd}" --yes`],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];

  return entries.map(([name, type, data]) => [
    "add",
    regKey,
    "/v",
    name,
    "/t",
    type,
    "/d",
    data,
    "/f",
  ]);
}

function registerWindowsUninstall(opts) {
  const commands = buildUninstallRegistryArgs(opts);
  for (const args of commands) {
    execFileSync("reg.exe", args, { stdio: "ignore", windowsHide: true });
  }
}

function unregisterWindowsUninstall(regKey = UNINSTALL_REG_KEY) {
  try {
    execFileSync("reg.exe", ["delete", regKey, "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function queryWindowsUninstallExists(regKey = UNINSTALL_REG_KEY) {
  try {
    execFileSync("reg.exe", ["query", regKey], {
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function stageUninstallerPayload(installDir, paths, meta, isolated) {
  const uninstallerDir = path.join(installDir, UNINSTALLER_SUBDIR);
  fs.rmSync(uninstallerDir, { recursive: true, force: true });
  fs.mkdirSync(uninstallerDir, { recursive: true });

  const destInstallerDir = path.join(uninstallerDir, "installer");
  fs.mkdirSync(destInstallerDir, { recursive: true });
  for (const file of [
    "manage.cjs",
    "bundle-seed.cjs",
    "upstream.cjs",
    "Uninstall.cmd",
  ]) {
    const src = path.join(paths.installerDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(destInstallerDir, file));
    }
  }

  const rootUninstall = path.join(paths.installerDir, "Uninstall.cmd");
  if (fs.existsSync(rootUninstall)) {
    fs.copyFileSync(rootUninstall, path.join(uninstallerDir, "Uninstall.cmd"));
  }

  fs.writeFileSync(
    path.join(uninstallerDir, "bundle-meta.json"),
    `${JSON.stringify({ ...meta, isolated }, null, 2)}\n`,
    "utf8",
  );

  return uninstallerDir;
}

function cleanupPluginServerArtifacts({
  homeDir = os.homedir(),
  appDataDir = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
  localAppDataDir =
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
  isolated = null,
  keepCache = false,
  purgeProfile = false,
  pluginId = PLUGIN_ID,
} = {}) {
  const removed = [];
  const serverDirs = [];

  if (isolated === false || isolated === null) {
    serverDirs.push(path.join(homeDir, ".t3", "userdata", "t3x-server"));
    serverDirs.push(path.join(homeDir, ".t3", "t3x-server"));
  }
  if (isolated === true || isolated === null) {
    serverDirs.push(
      path.join(appDataDir, PROFILE_NAME, "t3-home", "userdata", "t3x-server"),
    );
    serverDirs.push(
      path.join(appDataDir, PROFILE_NAME, "t3-home", "t3x-server"),
    );
  }

  for (const serverDir of serverDirs) {
    const codeDir = path.join(serverDir, "code", pluginId);
    const dataDir = path.join(serverDir, "data", pluginId);
    const outDir = path.join(path.dirname(serverDir), "t3x-out", pluginId);

    for (const target of [codeDir, dataDir, outDir]) {
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(target);
      }
    }

    const indexPath = path.join(serverDir, "index.json");
    if (fs.existsSync(indexPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8"));
        if (parsed && Array.isArray(parsed.extensions)) {
          const filtered = parsed.extensions.filter((e) => e?.id !== pluginId);
          if (filtered.length !== parsed.extensions.length) {
            parsed.extensions = filtered;
            fs.writeFileSync(
              indexPath,
              `${JSON.stringify(parsed, null, 2)}\n`,
              "utf8",
            );
          }
        }
      } catch {
        // Ignore malformed index.json
      }
    }
  }

  if (!keepCache && localAppDataDir) {
    for (const cacheDir of [
      path.join(localAppDataDir, "t3code-extensions"),
      path.join(localAppDataDir, "t3x-thought-translate"),
    ]) {
      if (fs.existsSync(cacheDir)) {
        fs.rmSync(cacheDir, { recursive: true, force: true });
        removed.push(cacheDir);
      }
    }
  }

  if (purgeProfile && isolated !== false && appDataDir) {
    const profileDir = path.join(appDataDir, PROFILE_NAME);
    if (fs.existsSync(profileDir)) {
      fs.rmSync(profileDir, { recursive: true, force: true });
      removed.push(profileDir);
    }
  }

  return removed;
}

async function runInstall(opts, paths, meta) {
  if (!paths.pluginDir) {
    throw new Error(
      "설치 패키지 안에 plugin/ 폴더가 없어 설치를 진행할 수 없습니다.",
    );
  }

  const officialDir = findOfficialT3Dir(opts.source);
  const modeLabel = opts.isolated
    ? "독립 모드 (--isolated, 포트 3775)"
    : "공유 모드 (기존 ~/.t3 세션·설정 유지)";
  const upstreamLabel = opts.upstreamDir
    ? `로컬 경로 (${path.resolve(opts.upstreamDir)})`
    : `${UPSTREAM_REPO} (${opts.upstreamRef || "최신 릴리즈 자동 조회"})`;

  if (opts.dryRun) {
    const installDir =
      process.platform === "win32"
        ? getWindowsInstallDir()
        : "(platform default)";
    console.log("[dry-run] 실제 파일이나 레지스트리는 수정하지 않습니다.");
    console.log(
      `- 플러그인: ${meta.pluginName} (${meta.pluginId}) v${meta.pluginVersion}`,
    );
    console.log(`- 업스트림 호스트: ${upstreamLabel}`);
    console.log(
      `- 플러그인 자동 시드: ${opts.noSeed ? "사용 안 함 (--no-seed)" : "활성 (실패 시 순정 호스트로 폴백)"}`,
    );
    console.log(`- 공식 T3 Code 경로: ${officialDir}`);
    console.log(`- 설치 모드: ${modeLabel}`);
    console.log(`- 설치 대상 위치: ${installDir}`);
    return;
  }

  console.log(`업스트림 ${UPSTREAM_REPO} 준비 중 (${upstreamLabel})...`);
  const upstream = await ensureUpstreamRepo({
    ref: opts.upstreamRef,
    localDir: opts.upstreamDir,
    expectedSha256: opts.upstreamSha256,
  });
  console.log(
    `- 업스트림 호스트 v${upstream.pkg.version} (대상 T3 Code ${upstream.pkg.t3Version ?? "unknown"}) ${upstream.cached ? "캐시 사용" : "다운로드 완료"}`,
  );

  let seedState = null;
  if (!opts.noSeed) {
    const hostBuildPath = path.join(upstream.dir, "lib", "build.cjs");
    if (fs.existsSync(hostBuildPath)) {
      const buildMod = patchBuildModule(hostBuildPath, [paths.pluginDir], {
        strict: false,
      });
      seedState = buildMod.__t3xSeedState || null;
    }
  }

  const installedMeta = {
    ...meta,
    hostVersion: upstream.pkg.version,
    t3Version: upstream.pkg.t3Version,
  };

  if (process.platform === "win32") {
    const winInstaller = require(
      path.join(upstream.dir, "lib", "install-win.cjs"),
    );
    const installDir = getWindowsInstallDir();

    if (fs.existsSync(installDir)) {
      console.log("기존 T3 Code Extensions 설치를 정리한 뒤 새로 설치합니다...");
      winInstaller.uninstall();
    }

    winInstaller.install(officialDir, opts.isolated);
    const uninstallerDir = stageUninstallerPayload(
      installDir,
      paths,
      installedMeta,
      opts.isolated,
    );
    registerWindowsUninstall({
      version: meta.pluginVersion,
      installDir,
      uninstallCmd: path.join(uninstallerDir, "Uninstall.cmd"),
    });

    console.log("");
    console.log("설치가 완료되었습니다.");
    if (seedState && seedState.attempted && !seedState.injected) {
      console.log(
        "- 업스트림 t3code-extensions가 설치되었습니다. 앱 실행 후 확장 마켓에서 Thought Translate를 설치해 주세요.",
      );
    } else {
      console.log(
        `- 시작 메뉴에서 '${APP_NAME}'을 실행하면 Thought 번역 버튼이 바로 활성화됩니다.`,
      );
    }
    console.log(
      "- 제거는 Windows '설정 → 앱 → 설치된 앱' 또는 Uninstall.cmd로 한 번에 진행할 수 있습니다.",
    );
    return;
  }

  if (process.platform === "linux") {
    const linuxInstaller = require(path.join(upstream.dir, "lib", "linux.cjs"));
    linuxInstaller.install(officialDir, opts.isolated);
    return;
  }

  const macInstaller = require(path.join(upstream.dir, "install.cjs"));
  if (typeof macInstaller?.install === "function") {
    macInstaller.install(officialDir, opts.isolated);
    return;
  }

  execFileSync(
    process.execPath,
    [
      path.join(upstream.dir, "install.cjs"),
      "install",
      ...(opts.isolated ? ["--isolated"] : []),
      officialDir,
    ],
    { stdio: "inherit" },
  );
}

function runUninstall(opts) {
  if (process.platform === "win32") {
    const installDir = getWindowsInstallDir();
    const mark = readInstalledMark(installDir);
    const isolated = mark ? Boolean(mark.isolated) : null;

    if (opts.dryRun) {
      console.log("[dry-run] 제거 예정 대상:");
      console.log(`- 앱 폴더: ${installDir}`);
      console.log(`- 시작 메뉴 바로가기: ${getWindowsShortcutPath()}`);
      console.log(`- 레지스트리 키: ${UNINSTALL_REG_KEY}`);
      console.log(`- 플러그인 서버 캐시/코드 (${PLUGIN_ID}) 및 업스트림 캐시 정리 예정`);
      return;
    }

    if (fs.existsSync(installDir)) {
      removeWindowsInstalledApp(installDir);
    } else {
      console.log(`앱 설치 폴더가 이미 없습니다: ${installDir}`);
    }

    const removed = cleanupPluginServerArtifacts({
      isolated,
      keepCache: opts.keepCache,
      purgeProfile: opts.purgeProfile,
    });
    const regRemoved = unregisterWindowsUninstall();

    console.log("");
    console.log("제거가 완료되었습니다.");
    console.log(`- Windows 앱 제거 목록 정리: ${regRemoved ? "완료" : "해당 없음"}`);
    if (removed.length > 0) {
      console.log(`- 정리된 플러그인/캐시 경로 (${removed.length}개):`);
      for (const item of removed) {
        console.log(`  * ${item}`);
      }
    }
    console.log("- 공식 T3 Code와 기존 대화/세션 데이터(~/.t3)는 보존되었습니다.");
    return;
  }

  console.log(
    "macOS/Linux 제거는 업스트림 t3code-extensions의 `node install.cjs uninstall`을 사용해 주세요.",
  );
}

function runStatus(meta) {
  console.log(
    `번들 정보: ${meta.pluginName} (${meta.pluginId}) v${meta.pluginVersion}`,
  );
  console.log(`업스트림 호스트: ${UPSTREAM_REPO} (설치 시 자동 다운로드)`);

  if (process.platform === "win32") {
    const installDir = getWindowsInstallDir();
    const mark = readInstalledMark(installDir);
    const regExists = queryWindowsUninstallExists();
    console.log(`설치 위치: ${installDir}`);
    console.log(
      `설치 상태: ${mark ? `설치됨 (${mark.isolated ? "독립 모드" : "공유 모드"}, T3 ${mark.t3Version ?? "unknown"})` : "미설치"}`,
    );
    console.log(`Windows 앱 제거 목록 등록: ${regExists ? "예" : "아니오"}`);
    return;
  }

  console.log("비-Windows 플랫폼에서는 `node install.cjs status`로 상태를 확인해 주세요.");
}

function printHelp() {
  console.log(`T3 Code Thought Translate — 원클릭 업스트림 설치기

사용법:
  node installer/manage.cjs install [옵션]
  node installer/manage.cjs uninstall [옵션]
  node installer/manage.cjs status

설치 옵션:
  --shared                  기존 ~/.t3 세션·설정 공유 (기본값)
  --isolated                독립 프로필 및 포트 3775로 분리 설치
  --source <경로>            공식 T3 Code 경로 직접 지정
  --upstream-ref <태그|브랜치> 특정 t3code-extensions 버전 지정 (기본: 최신 릴리즈)
  --upstream-sha256 <해시>   업스트림 아카이브의 64자리 SHA-256 해시 검증
  --upstream-dir <경로>      로컬 t3code-extensions 폴더 직접 사용
  --no-seed                 플러그인 자동 등록 없이 순정 업스트림만 설치
  --dry-run                 실제 변경 없이 계획만 출력

제거 옵션:
  --keep-cache              업스트림/업데이트 캐시 보존
  --purge-profile           --isolated로 생성한 독립 프로필까지 삭제
  --yes, -y                 확인 없이 바로 진행
  --dry-run                 제거 대상만 출력
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.command === "help") {
    printHelp();
    return;
  }

  const paths = resolvePaths();
  const meta = readBundleMetadata(paths);

  if (opts.command === "install") {
    await runInstall(opts, paths, meta);
  } else if (opts.command === "uninstall") {
    runUninstall(opts);
  } else if (opts.command === "status") {
    runStatus(meta);
  } else {
    throw new Error(`알 수 없는 명령입니다: ${opts.command}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[오류] ${error?.message ?? error}`);
    process.exit(1);
  });
}

module.exports = {
  UNINSTALL_REG_KEY,
  DISPLAY_NAME,
  PLUGIN_ID,
  APP_NAME,
  BUNDLE_ID,
  PROFILE_NAME,
  parseArgs,
  resolvePaths,
  readBundleMetadata,
  findOfficialT3Dir,
  getWindowsInstallDir,
  getWindowsShortcutPath,
  readInstalledMark,
  removeWindowsInstalledApp,
  buildUninstallRegistryArgs,
  stageUninstallerPayload,
  cleanupPluginServerArtifacts,
  runInstall,
  runUninstall,
  runStatus,
};
