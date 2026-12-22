#!/usr/bin/env node
/**
 * Stage built frontend (`client/dist/`) and clean Django backend (`backend/`)
 * into `desktop/build-resources/` for electron-builder packaging (#231).
 *
 * Consumes `client/dist/` and `backend/` directly without forking business logic.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(DESKTOP_DIR, "..");

const SOURCE_CLIENT_DIST = path.join(REPO_ROOT, "client", "dist");
const SOURCE_BACKEND = path.join(REPO_ROOT, "backend");

const STAGED_CLIENT_DIST = path.join(
  DESKTOP_DIR,
  "build-resources",
  "client-dist"
);
const STAGED_BACKEND = path.join(DESKTOP_DIR, "build-resources", "backend");

const EXCLUDED_BACKEND_DIRS = new Set([
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  "htmlcov",
  "media",
  "staticfiles",
  ".git",
]);

const EXCLUDED_BACKEND_FILES = new Set([
  ".coverage",
  ".DS_Store",
  ".env",
  "Dockerfile",
  "entrypoint.sh",
  "test_search.py",
  "repopulate.py",
]);

function shouldCopyBackendPath(srcPath) {
  const rel = path.relative(SOURCE_BACKEND, srcPath);
  if (!rel) return true;

  const segments = rel.split(path.sep);
  for (const seg of segments) {
    if (EXCLUDED_BACKEND_DIRS.has(seg)) return false;
  }

  const base = path.basename(srcPath);
  if (EXCLUDED_BACKEND_FILES.has(base)) return false;
  if (base.startsWith(".env.") || base.startsWith(".coverage.")) return false;
  if (
    base.endsWith(".pyc") ||
    base.endsWith(".pyo") ||
    base.endsWith(".sqlite3") ||
    base.endsWith(".sqlite3-wal") ||
    base.endsWith(".sqlite3-shm")
  ) {
    return false;
  }
  return true;
}

function main() {
  const indexHtml = path.join(SOURCE_CLIENT_DIST, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error(
      `Missing built frontend at ${indexHtml}. Run "npm run build" in client/ first.`
    );
  }

  const desktopServerPy = path.join(SOURCE_BACKEND, "desktop_server.py");
  if (!fs.existsSync(desktopServerPy)) {
    throw new Error(`Missing backend desktop entrypoint at ${desktopServerPy}.`);
  }

  fs.rmSync(STAGED_CLIENT_DIST, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(STAGED_CLIENT_DIST), { recursive: true });
  fs.cpSync(SOURCE_CLIENT_DIST, STAGED_CLIENT_DIST, { recursive: true });

  fs.rmSync(STAGED_BACKEND, { recursive: true, force: true });
  fs.cpSync(SOURCE_BACKEND, STAGED_BACKEND, {
    recursive: true,
    filter: shouldCopyBackendPath,
  });

  const teiDir = path.join(STAGED_BACKEND, "tei");
  const teiFiles = fs.existsSync(teiDir)
    ? fs
        .readdirSync(teiDir)
        .filter((f) => f.endsWith(".xml") || f.endsWith(".tei"))
    : [];

  if (teiFiles.length === 0) {
    throw new Error(`No built-in TEI XML files found in ${teiDir}.`);
  }

  console.log(`Staged client-dist -> ${STAGED_CLIENT_DIST}`);
  console.log(
    `Staged backend -> ${STAGED_BACKEND} (${teiFiles.length} built-in TEI XML files)`
  );
}

main();
