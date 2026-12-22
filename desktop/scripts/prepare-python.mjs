#!/usr/bin/env node
/**
 * Prepare a self-contained, relocatable Python 3.12 runtime for uCeltic Desktop (#231).
 *
 * Strategy (Option 1 — AV-friendly, zero PyInstaller):
 * - Windows x64: Official Python Software Foundation 3.12 Embeddable Package
 *   + pre-installed wheels in `Lib/site-packages`.
 * - macOS arm64: Relocatable `python-build-standalone` CPython 3.12
 *   (`install_only_stripped`) + pre-installed wheels.
 *
 * Both artifacts are SHA-256 verified before extraction, stripped of dev/test
 * bloat, and validated in an isolated environment (`PYTHONNOUSERSITE=1`,
 * `PYTHONDONTWRITEBYTECODE=1`, cleared `PYTHONPATH`/`PYTHONHOME`).
 */
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_DIR = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(DESKTOP_DIR, "build-resources", ".cache");
const OUTPUT_DIR = path.join(DESKTOP_DIR, "build-resources", "python");
const REQUIREMENTS_FILE = path.join(DESKTOP_DIR, "requirements-desktop.txt");

const RUNTIME_SPECS = {
  "darwin-arm64": {
    filename:
      "cpython-3.12.16+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz",
    url: "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz",
    sha256:
      "608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255",
    archiveType: "tar.gz",
  },
  "win32-x64": {
    filename: "python-3.12.10-embed-amd64.zip",
    url: "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip",
    sha256:
      "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3",
    archiveType: "zip",
  },
};

function parseCliArgs(argv) {
  const opts = {
    platform: process.platform,
    arch: process.arch,
    hostPython: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--platform" && argv[i + 1]) {
      opts.platform = argv[++i];
    } else if (arg === "--arch" && argv[i + 1]) {
      opts.arch = argv[++i];
    } else if (arg === "--host-python" && argv[i + 1]) {
      opts.hostPython = argv[++i];
    }
  }
  return opts;
}

function runChecked(command, args, options = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  const res = spawnSync(command, args, {
    stdio: "inherit",
    ...options,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(
      `Command failed with exit code ${res.status}: ${command} ${args.join(" ")}`
    );
  }
}

async function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

async function downloadVerified(spec) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const dest = path.join(CACHE_DIR, spec.filename);

  if (fs.existsSync(dest)) {
    const actual = await computeSha256(dest);
    if (actual === spec.sha256) {
      console.log(`Using cached Python runtime: ${dest}`);
      return dest;
    }
    console.warn(`Cached file checksum mismatch (${actual}), re-downloading...`);
    fs.unlinkSync(dest);
  }

  console.log(`Downloading ${spec.url}...`);
  const response = await fetch(spec.url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status} for ${spec.url}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const tmpDest = `${dest}.tmp`;
  fs.writeFileSync(tmpDest, buffer);
  const actual = await computeSha256(tmpDest);
  if (actual !== spec.sha256) {
    fs.unlinkSync(tmpDest);
    throw new Error(
      `SHA-256 mismatch for ${spec.filename}: expected ${spec.sha256}, got ${actual}`
    );
  }
  fs.renameSync(tmpDest, dest);
  console.log(`Verified SHA-256 (${actual.slice(0, 12)}...)`);
  return dest;
}

function removeMatchingRecursive(rootDir, predicate) {
  if (!fs.existsSync(rootDir)) return;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (predicate(full, entry)) {
      fs.rmSync(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      removeMatchingRecursive(full, predicate);
    }
  }
}

function pruneCommonBloat(pythonDir) {
  removeMatchingRecursive(pythonDir, (_full, entry) => {
    if (entry.isDirectory() && entry.name === "__pycache__") return true;
    if (
      entry.isFile() &&
      (entry.name.endsWith(".pyc") || entry.name.endsWith(".pyo"))
    ) {
      return true;
    }
    return false;
  });
}

function buildIsolatedVerifyEnv() {
  const env = { ...process.env };
  for (const key of [
    "PYTHONPATH",
    "PYTHONHOME",
    "PYTHONSTARTUP",
    "PYTHONUSERBASE",
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
  ]) {
    delete env[key];
  }
  env.PYTHONNOUSERSITE = "1";
  env.PYTHONDONTWRITEBYTECODE = "1";
  env.PYTHONIOENCODING = "utf-8";
  return env;
}

function verifyBundledPython(pythonExe) {
  const verifyScript = [
    "import importlib, sys",
    "required = [",
    "  'django', 'rest_framework', 'allauth', 'corsheaders', 'drf_spectacular',",
    "  'waitress', 'whitenoise', 'lxml.etree', 'rapidfuzz.fuzz', 'docx',",
    "  'dotenv', 'sqlite3', 'zoneinfo',",
    "]",
    "for mod in required:",
    "  importlib.import_module(mod)",
    "from lxml import etree",
    "assert etree.fromstring(b'<TEI><text>ok</text></TEI>').tag == 'TEI'",
    "from rapidfuzz import fuzz",
    "assert fuzz.ratio('acallam', 'acallam') == 100.0",
    "for forbidden in ('psycopg2', 'gunicorn'):",
    "  try:",
    "    importlib.import_module(forbidden)",
    "    raise SystemExit(f'Forbidden desktop package installed: {forbidden}')",
    "  except ImportError:",
    "    pass",
    "print('VERIFIED_PYTHON', sys.version.split()[0], sys.executable)",
  ].join("\n");

  runChecked(pythonExe, ["-c", verifyScript], {
    env: buildIsolatedVerifyEnv(),
  });
}

async function prepareMacArm64(archivePath) {
  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  runChecked("tar", [
    "-xzf",
    archivePath,
    "-C",
    OUTPUT_DIR,
    "--strip-components=1",
  ]);

  const pythonExe = path.join(OUTPUT_DIR, "bin", "python3");
  if (!fs.existsSync(pythonExe)) {
    throw new Error(`Expected bundled Python executable at ${pythonExe}`);
  }

  runChecked(
    pythonExe,
    [
      "-m",
      "pip",
      "install",
      "--no-cache-dir",
      "--disable-pip-version-check",
      "-r",
      REQUIREMENTS_FILE,
    ],
    { env: buildIsolatedVerifyEnv() }
  );

  // Strip stdlib test/GUI/build bloat not needed at runtime.
  const stdlibDir = path.join(OUTPUT_DIR, "lib", "python3.12");
  for (const rel of [
    "include",
    "share",
    path.join("lib", "python3.12", "test"),
    path.join("lib", "python3.12", "idlelib"),
    path.join("lib", "python3.12", "tkinter"),
    path.join("lib", "python3.12", "turtledemo"),
    path.join("lib", "python3.12", "ensurepip"),
  ]) {
    fs.rmSync(path.join(OUTPUT_DIR, rel), { recursive: true, force: true });
  }
  // Remove static library archives (`.a`) if present; keep dynamic libs.
  if (fs.existsSync(stdlibDir)) {
    removeMatchingRecursive(OUTPUT_DIR, (_full, entry) =>
      entry.isFile() && entry.name.endsWith(".a")
    );
  }
  pruneCommonBloat(OUTPUT_DIR);
  verifyBundledPython(pythonExe);
}

function findWindowsHostPython(explicitPath) {
  const candidates = [explicitPath, "python", "py"].filter(Boolean);
  for (const cmd of candidates) {
    const probeArgs = cmd === "py" ? ["-3.12", "--version"] : ["--version"];
    const res = spawnSync(cmd, probeArgs, { encoding: "utf8" });
    if (res.status === 0 && /Python 3\.12\./.test(`${res.stdout}${res.stderr}`)) {
      return { cmd, prefixArgs: cmd === "py" ? ["-3.12"] : [] };
    }
  }
  throw new Error(
    "Host Python 3.12 is required on Windows to install wheels into the embeddable package."
  );
}

async function prepareWinX64(archivePath, hostPythonOverride) {
  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  if (process.platform === "win32") {
    runChecked("powershell", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${OUTPUT_DIR.replace(/'/g, "''")}' -Force`,
    ]);
  } else {
    runChecked("unzip", ["-q", archivePath, "-d", OUTPUT_DIR]);
  }

  // Enable `Lib/site-packages` and `import site` in the embeddable `python312._pth`.
  const pthFile = path.join(OUTPUT_DIR, "python312._pth");
  if (!fs.existsSync(pthFile)) {
    throw new Error(`Expected embeddable path file at ${pthFile}`);
  }
  fs.writeFileSync(
    pthFile,
    ["python312.zip", ".", "Lib/site-packages", "import site", ""].join("\r\n"),
    "utf8"
  );

  const sitePackages = path.join(OUTPUT_DIR, "Lib", "site-packages");
  fs.mkdirSync(sitePackages, { recursive: true });

  const hostPy = findWindowsHostPython(hostPythonOverride);
  runChecked(hostPy.cmd, [
    ...hostPy.prefixArgs,
    "-m",
    "pip",
    "install",
    "--no-cache-dir",
    "--disable-pip-version-check",
    "--upgrade",
    "--target",
    sitePackages,
    "-r",
    REQUIREMENTS_FILE,
  ]);

  pruneCommonBloat(OUTPUT_DIR);

  const pythonExe = path.join(OUTPUT_DIR, "python.exe");
  if (!fs.existsSync(pythonExe)) {
    throw new Error(`Expected bundled Windows python.exe at ${pythonExe}`);
  }
  if (process.platform === "win32") {
    verifyBundledPython(pythonExe);
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const key = `${opts.platform}-${opts.arch}`;
  const spec = RUNTIME_SPECS[key];
  if (!spec) {
    throw new Error(
      `Unsupported target ${key}. Supported targets: ${Object.keys(RUNTIME_SPECS).join(", ")}`
    );
  }

  const archivePath = await downloadVerified(spec);
  if (key === "darwin-arm64") {
    await prepareMacArm64(archivePath);
  } else if (key === "win32-x64") {
    await prepareWinX64(archivePath, opts.hostPython);
  }

  console.log(`Bundled Python runtime ready at ${OUTPUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
