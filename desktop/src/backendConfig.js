"use strict";

const fs = require("node:fs");
const path = require("node:path");

const HOST_PYTHON_ENV_KEYS_TO_STRIP = [
  "PYTHONPATH",
  "PYTHONHOME",
  "PYTHONSTARTUP",
  "PYTHONUSERBASE",
  "VIRTUAL_ENV",
  "CONDA_PREFIX",
];

/**
 * Resolve bundled or development paths for Python, backend entrypoint, corpus,
 * and built React SPA (`client/dist`).
 *
 * @param {object} opts
 * @param {boolean} opts.isPackaged
 * @param {string} [opts.resourcesPath]
 * @param {string} [opts.appDir] Directory containing `desktop/package.json`
 * @param {string} [opts.platform]
 * @param {Record<string, string | undefined>} [opts.env]
 * @param {(p: string) => boolean} [opts.existsSync]
 */
function resolveRuntimePaths({
  isPackaged,
  resourcesPath = "",
  appDir = path.resolve(__dirname, ".."),
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
}) {
  const isWin = platform === "win32";
  const pythonRelPath = isWin ? "python.exe" : path.join("bin", "python3");

  if (isPackaged) {
    return {
      pythonExecutable: path.join(resourcesPath, "python", pythonRelPath),
      backendScript: path.join(resourcesPath, "backend", "desktop_server.py"),
      corpusDir: path.join(resourcesPath, "backend", "tei"),
      clientDistDir: path.join(resourcesPath, "client-dist"),
    };
  }

  const repoRoot = path.resolve(appDir, "..");
  const candidates = [
    env.UCELTIC_PYTHON_BIN,
    path.join(appDir, "build-resources", "python", pythonRelPath),
    path.join(
      repoRoot,
      "backend",
      ".venv",
      isWin ? "Scripts" : "bin",
      isWin ? "python.exe" : "python"
    ),
  ].filter(Boolean);

  const foundPython = candidates.find((candidate) => existsSync(candidate));
  const pythonExecutable = foundPython || (isWin ? "python.exe" : "python3");

  const stagedClientDist = path.join(appDir, "build-resources", "client-dist");
  const repoClientDist = path.join(repoRoot, "client", "dist");
  const clientDistDir = existsSync(path.join(repoClientDist, "index.html"))
    ? repoClientDist
    : stagedClientDist;

  return {
    pythonExecutable,
    backendScript: path.join(repoRoot, "backend", "desktop_server.py"),
    corpusDir: path.join(repoRoot, "backend", "tei"),
    clientDistDir,
  };
}

/**
 * Build the exact spawn command, arguments, options, and sanitized environment
 * for launching `backend/desktop_server.py` silently in desktop mode.
 *
 * Strips host Python environment variables (`PYTHONPATH`, `PYTHONHOME`, etc.)
 * and sets `PYTHONDONTWRITEBYTECODE=1` + `PYTHONNOUSERSITE=1` so the bundled
 * runtime never reads host packages or writes `.pyc` files into the read-only
 * app bundle or install directory.
 *
 * @param {object} opts
 * @param {string} opts.pythonExecutable
 * @param {string} opts.backendScript
 * @param {string} opts.dataDir
 * @param {string} opts.corpusDir
 * @param {string} opts.clientDistDir
 * @param {Record<string, string | undefined>} [opts.baseEnv]
 */
function buildBackendLaunchSpec({
  pythonExecutable,
  backendScript,
  dataDir,
  corpusDir,
  clientDistDir,
  baseEnv = process.env,
}) {
  const env = { ...baseEnv };
  for (const key of HOST_PYTHON_ENV_KEYS_TO_STRIP) {
    delete env[key];
  }

  env.DESKTOP_MODE = "true";
  env.UCELTIC_DATA_DIR = dataDir;
  env.UCELTIC_CORPUS_DIR = corpusDir;
  env.UCELTIC_CLIENT_DIST = clientDistDir;
  env.PYTHONUNBUFFERED = "1";
  env.PYTHONIOENCODING = "utf-8";
  env.PYTHONNOUSERSITE = "1";
  env.PYTHONDONTWRITEBYTECODE = "1";

  const args = [
    "-u",
    backendScript,
    "--host",
    "127.0.0.1",
    "--port",
    "0",
    "--data-dir",
    dataDir,
    "--corpus-dir",
    corpusDir,
    "--client-dist",
    clientDistDir,
  ];

  const spawnOptions = {
    cwd: dataDir,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  };

  return {
    command: pythonExecutable,
    args,
    spawnOptions,
  };
}

module.exports = {
  HOST_PYTHON_ENV_KEYS_TO_STRIP,
  resolveRuntimePaths,
  buildBackendLaunchSpec,
};
