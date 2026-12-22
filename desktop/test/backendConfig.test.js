"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const {
  buildBackendLaunchSpec,
  resolveRuntimePaths,
} = require("../src/backendConfig");

test("resolveRuntimePaths uses resourcesPath when packaged on macOS and Windows", () => {
  const macPaths = resolveRuntimePaths({
    isPackaged: true,
    resourcesPath: "/Applications/uCeltic.app/Contents/Resources",
    platform: "darwin",
  });
  assert.equal(
    macPaths.pythonExecutable,
    path.join("/Applications/uCeltic.app/Contents/Resources", "python", "bin", "python3")
  );
  assert.equal(
    macPaths.backendScript,
    path.join("/Applications/uCeltic.app/Contents/Resources", "backend", "desktop_server.py")
  );
  assert.equal(
    macPaths.corpusDir,
    path.join("/Applications/uCeltic.app/Contents/Resources", "backend", "tei")
  );
  assert.equal(
    macPaths.clientDistDir,
    path.join("/Applications/uCeltic.app/Contents/Resources", "client-dist")
  );

  const winPaths = resolveRuntimePaths({
    isPackaged: true,
    resourcesPath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\uCeltic\\resources",
    platform: "win32",
  });
  assert.ok(winPaths.pythonExecutable.endsWith(path.join("python", "python.exe")));
  assert.ok(winPaths.backendScript.endsWith(path.join("backend", "desktop_server.py")));
  assert.ok(winPaths.clientDistDir.endsWith("client-dist"));
});

test("resolveRuntimePaths honors UCELTIC_PYTHON_BIN override in dev mode", () => {
  const repoRoot = path.resolve("repo");
  const appDir = path.join(repoRoot, "desktop");
  const customPython = path.join(repoRoot, "custom", "python3.12");
  const paths = resolveRuntimePaths({
    isPackaged: false,
    appDir,
    platform: "darwin",
    env: { UCELTIC_PYTHON_BIN: customPython },
    existsSync: (p) =>
      p === customPython || p === path.join(repoRoot, "client", "dist", "index.html"),
  });

  assert.equal(paths.pythonExecutable, customPython);
  assert.equal(paths.backendScript, path.join(repoRoot, "backend", "desktop_server.py"));
  assert.equal(paths.clientDistDir, path.join(repoRoot, "client", "dist"));
});

test("buildBackendLaunchSpec sets windowsHide, isolates Python env, and uses writable cwd", () => {
  const spec = buildBackendLaunchSpec({
    pythonExecutable: "/bundle/python/bin/python3",
    backendScript: "/bundle/backend/desktop_server.py",
    dataDir: "/Users/alice/Library/Application Support/uCeltic",
    corpusDir: "/bundle/backend/tei",
    clientDistDir: "/bundle/client-dist",
    baseEnv: {
      PATH: "/usr/bin",
      PYTHONPATH: "/bad/host/path",
      PYTHONHOME: "/bad/host/home",
      VIRTUAL_ENV: "/bad/venv",
      CONDA_PREFIX: "/bad/conda",
    },
  });

  assert.equal(spec.command, "/bundle/python/bin/python3");
  assert.deepEqual(spec.args, [
    "-u",
    "/bundle/backend/desktop_server.py",
    "--host",
    "127.0.0.1",
    "--port",
    "0",
    "--data-dir",
    "/Users/alice/Library/Application Support/uCeltic",
    "--corpus-dir",
    "/bundle/backend/tei",
    "--client-dist",
    "/bundle/client-dist",
  ]);

  assert.equal(spec.spawnOptions.windowsHide, true);
  assert.equal(
    spec.spawnOptions.cwd,
    "/Users/alice/Library/Application Support/uCeltic"
  );
  assert.equal(spec.spawnOptions.env.DESKTOP_MODE, "true");
  assert.equal(spec.spawnOptions.env.PYTHONDONTWRITEBYTECODE, "1");
  assert.equal(spec.spawnOptions.env.PYTHONNOUSERSITE, "1");
  assert.equal(spec.spawnOptions.env.PYTHONPATH, undefined);
  assert.equal(spec.spawnOptions.env.PYTHONHOME, undefined);
  assert.equal(spec.spawnOptions.env.VIRTUAL_ENV, undefined);
  assert.equal(spec.spawnOptions.env.CONDA_PREFIX, undefined);
});
