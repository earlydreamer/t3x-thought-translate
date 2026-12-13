import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function copyCmdCrlf(src, dest) {
  const normalized = fs
    .readFileSync(src, "utf8")
    .replace(/\r?\n/g, "\r\n");
  fs.writeFileSync(dest, normalized, "utf8");
}

function zipDirectory(stageDir, zipPath, distDir, bundleName) {
  fs.rmSync(zipPath, { force: true });
  if (process.platform === "win32") {
    const psScript =
      `$ProgressPreference = 'SilentlyContinue'; $env:PSModulePath = "$PSHOME\\Modules"; ` +
      `Compress-Archive -LiteralPath $env:T3X_SRC -DestinationPath $env:T3X_ZIP -Force`;
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      {
        env: { ...process.env, T3X_SRC: stageDir, T3X_ZIP: zipPath },
        stdio: "inherit",
        windowsHide: true,
      },
    );
  } else {
    execFileSync("zip", ["-qr", path.resolve(zipPath), bundleName], {
      cwd: distDir,
      stdio: "inherit",
    });
  }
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
    "   - Optional: Install.cmd --upstream-ref v0.12.0 (pin a specific upstream tag)",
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
