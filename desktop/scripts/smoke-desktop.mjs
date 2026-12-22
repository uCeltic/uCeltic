#!/usr/bin/env node
/**
 * End-to-end desktop runtime smoke test (#231).
 *
 * Verifies against either staged `desktop/build-resources/` or an assembled
 * packaged app's `resources/` directory (`--resources-dir <path>`):
 * 1. Bundled Python starts `backend/desktop_server.py` with a fresh
 *    `UCELTIC_DATA_DIR`, isolated from host Python env vars.
 * 2. Emits `UCELTIC_READY http://127.0.0.1:<port>` and serves `200 OK` on
 *    `/api/health/` with `desktop_mode: true`.
 * 3. Serves built React SPA on `/`, `/guide`, and `/history`.
 * 4. Auto-syncs built-in TEI corpus (`GET /api/tei/`) and executes a real
 *    fuzzy search (`POST /api/search/`) using bundled `lxml` + `RapidFuzz`.
 * 5. Auto-authenticates Search History (`GET /api/search-history/`) without login.
 * 6. Cleanly shuts down the backend leaving ZERO leftover processes.
 * 7. Writes ZERO files inside the resources/app bundle directory (all runtime
 *    state lives exclusively under `UCELTIC_DATA_DIR`).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  buildBackendLaunchSpec,
  resolveRuntimePaths,
} = require("../src/backendConfig");
const { startBackend, stopBackend } = require("../src/backendLifecycle");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let resourcesDir = path.join(DESKTOP_DIR, "build-resources");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--resources-dir" && argv[i + 1]) {
      resourcesDir = path.resolve(argv[++i]);
    }
  }
  return { resourcesDir };
}

function snapshotTree(rootDir) {
  const entries = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".cache") continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        entries.set(rel, `symlink:${fs.readlinkSync(full)}`);
      } else if (stat.isDirectory()) {
        entries.set(rel, "dir");
        walk(full);
      } else {
        entries.set(rel, `file:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
      }
    }
  }
  walk(rootDir);
  return entries;
}

function assertTreeUnchanged(before, after) {
  const added = [];
  const removed = [];
  const modified = [];

  for (const [k, v] of after.entries()) {
    if (!before.has(k)) {
      added.push(k);
    } else if (before.get(k) !== v) {
      modified.push(k);
    }
  }
  for (const k of before.keys()) {
    if (!after.has(k)) {
      removed.push(k);
    }
  }

  assert.equal(
    added.length + removed.length + modified.length,
    0,
    `Bundle directory was mutated during runtime! added=${JSON.stringify(added)} removed=${JSON.stringify(removed)} modified=${JSON.stringify(modified)}`
  );
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

async function main() {
  const { resourcesDir } = parseArgs(process.argv.slice(2));
  assert.ok(
    fs.existsSync(resourcesDir),
    `Resources directory not found: ${resourcesDir}`
  );

  const runtimePaths = resolveRuntimePaths({
    isPackaged: true,
    resourcesPath: resourcesDir,
  });

  assert.ok(
    fs.existsSync(runtimePaths.pythonExecutable),
    `Missing bundled Python at ${runtimePaths.pythonExecutable}`
  );
  assert.ok(
    fs.existsSync(runtimePaths.backendScript),
    `Missing backend script at ${runtimePaths.backendScript}`
  );
  assert.ok(
    fs.existsSync(path.join(runtimePaths.clientDistDir, "index.html")),
    `Missing client dist at ${runtimePaths.clientDistDir}`
  );

  const beforeSnapshot = snapshotTree(resourcesDir);
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-smoke-"));
  const logFilePath = path.join(tempDataDir, "logs", "backend.log");

  const launchSpec = buildBackendLaunchSpec({
    ...runtimePaths,
    dataDir: tempDataDir,
    // Deliberately inject polluting host env vars to prove isolation strips them.
    baseEnv: {
      ...process.env,
      PYTHONPATH: "/nonexistent/host/pythonpath",
      PYTHONHOME: "/nonexistent/host/pythonhome",
    },
  });

  let handle = null;
  try {
    console.log(`Starting bundled backend from ${resourcesDir}...`);
    handle = await startBackend(launchSpec, {
      logFilePath,
      startupTimeoutMs: 90_000,
    });
    const baseUrl = handle.url;
    console.log(`Backend ready at ${baseUrl} (pid=${handle.child.pid})`);

    // 1. Verify /api/health/ and capture CSRF cookie planted by DesktopAutoAuthMiddleware
    const healthRes = await fetch(`${baseUrl}/api/health/`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health, { status: "ok", desktop_mode: true });

    const setCookies =
      typeof healthRes.headers.getSetCookie === "function"
        ? healthRes.headers.getSetCookie()
        : [healthRes.headers.get("set-cookie")].filter(Boolean);
    const csrfCookie = setCookies
      .map((c) => c.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1])
      .find(Boolean);
    assert.ok(csrfCookie, "Expected csrftoken cookie on desktop /api/health/");

    // 2. Verify React SPA routes (/, /guide, /history)
    for (const route of ["/", "/guide", "/history"]) {
      const spaRes = await fetch(`${baseUrl}${route}`);
      assert.equal(spaRes.status, 200, `Expected 200 for ${route}`);
      const ct = spaRes.headers.get("content-type") || "";
      assert.ok(
        ct.includes("text/html"),
        `Expected text/html for ${route}, got ${ct}`
      );
      const html = await spaRes.text();
      assert.ok(
        html.includes('<div id="root">'),
        `Expected React root div on ${route}`
      );
    }

    // 3. Verify built-in TEI corpus synced automatically
    const teiRes = await fetch(`${baseUrl}/api/tei/`);
    assert.equal(teiRes.status, 200);
    const teiList = await teiRes.json();
    const docs = Array.isArray(teiList) ? teiList : teiList.results || [];
    assert.ok(
      docs.length >= 4,
      `Expected >= 4 built-in TEI documents, got ${docs.length}`
    );
    const acallamDoc =
      docs.find((d) => /Acallam|Laud|Lismore|Franciscan|G126/i.test(d.title)) ||
      docs[0];

    // 4. Verify fuzzy search (RapidFuzz + lxml-parsed corpus)
    const searchRes = await fetch(`${baseUrl}/api/search/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrftoken=${csrfCookie}`,
        "X-CSRFToken": csrfCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/workspace`,
      },
      body: JSON.stringify({
        query: "Find",
        doc_id: acallamDoc.id,
        dissimilarity_threshold: 0.5,
        window_size_ratio: 1.3,
        step_size: 1,
        top_k: 5,
      }),
    });
    assert.equal(
      searchRes.status,
      200,
      `Expected 200 from /api/search/, got ${searchRes.status}`
    );
    const searchData = await searchRes.json();
    assert.ok(
      Array.isArray(searchData.results) && searchData.results.length > 0,
      `Expected non-empty fuzzy search results, got ${JSON.stringify(searchData)}`
    );

    // 5. Verify Search History works without login (desktop auto-auth) + .docx export
    const historyListRes = await fetch(`${baseUrl}/api/search-history/`);
    assert.equal(
      historyListRes.status,
      200,
      `Expected 200 from /api/search-history/ in desktop mode, got ${historyListRes.status}`
    );

    const createHistoryRes = await fetch(`${baseUrl}/api/search-history/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrftoken=${csrfCookie}`,
        "X-CSRFToken": csrfCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/workspace`,
      },
      body: JSON.stringify({
        query: "Find",
        query_origin: "typed",
        dissimilarity_threshold: 0.5,
        window_size_ratio: 1.3,
        step_size: 1,
        top_k: 5,
        versions: [
          {
            title: acallamDoc.title,
            hits: searchData.results.slice(0, 2).map((h) => ({
              snippet: h.snippet,
              score: h.score,
            })),
          },
        ],
      }),
    });
    assert.equal(
      createHistoryRes.status,
      201,
      `Expected 201 from POST /api/search-history/, got ${createHistoryRes.status}`
    );

    const historyAfterRes = await fetch(`${baseUrl}/api/search-history/`);
    assert.equal(historyAfterRes.status, 200);
    const historyEntries = await historyAfterRes.json();
    assert.ok(
      Array.isArray(historyEntries) && historyEntries.length === 1,
      `Expected 1 saved Search History entry, got ${JSON.stringify(historyEntries)}`
    );
    const createdEntry = historyEntries[0];
    assert.ok(createdEntry.id, "Expected saved Search History entry id");

    const exportRes = await fetch(
      `${baseUrl}/api/search-history/${createdEntry.id}/export/`
    );
    assert.equal(
      exportRes.status,
      200,
      `Expected 200 from .docx export, got ${exportRes.status}`
    );
    const exportCt = exportRes.headers.get("content-type") || "";
    assert.ok(
      exportCt.includes("wordprocessingml.document"),
      `Expected .docx content-type, got ${exportCt}`
    );
    const docxBytes = Buffer.from(await exportRes.arrayBuffer());
    assert.equal(
      docxBytes.subarray(0, 2).toString("utf8"),
      "PK",
      "Expected valid OOXML ZIP header (PK) in exported .docx"
    );

    // 6. Clean shutdown + verify zero leftover process
    const pid = handle.child.pid;
    await stopBackend(handle.child);
    handle = null;

    // Brief settle window for OS process table cleanup.
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(
      isPidAlive(pid),
      false,
      `Backend process pid=${pid} is still alive after stopBackend!`
    );

    // 7. Verify all runtime state lives under UCELTIC_DATA_DIR
    assert.ok(
      fs.existsSync(path.join(tempDataDir, "uceltic.sqlite3")),
      "Expected uceltic.sqlite3 in UCELTIC_DATA_DIR"
    );
    assert.ok(
      fs.existsSync(path.join(tempDataDir, ".secret_key")),
      "Expected .secret_key in UCELTIC_DATA_DIR"
    );
    assert.ok(
      fs.existsSync(logFilePath),
      "Expected backend.log in UCELTIC_DATA_DIR/logs/"
    );

    // 8. Verify ZERO writes inside resourcesDir
    const afterSnapshot = snapshotTree(resourcesDir);
    assertTreeUnchanged(beforeSnapshot, afterSnapshot);

    console.log(
      `PASS: Desktop smoke test passed (${docs.length} TEI docs, search OK, zero bundle writes, clean exit).`
    );
  } finally {
    if (handle && handle.child) {
      await stopBackend(handle.child).catch(() => {});
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
