"use strict";

const { execFile, execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { createLineBuffer, parseReadyLine } = require("./readyParser");

const DEFAULT_STARTUP_TIMEOUT_MS = 90_000;
const DEFAULT_HEALTH_INTERVAL_MS = 200;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 4_000;
const WINDOWS_GRACEFUL_TIMEOUT_MS = 1_500;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const RECENT_LOG_LIMIT = 40;

const shutdownPromises = new WeakMap();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isChildAlive(child) {
  return Boolean(
    child &&
      typeof child.pid === "number" &&
      child.exitCode === null &&
      child.signalCode === null
  );
}

/**
 * Prepare a writable log file under `<userData>/logs/`, rotating if it grew
 * larger than `MAX_LOG_BYTES`.
 *
 * @param {string} logFilePath
 */
function openLogStream(logFilePath) {
  fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
  try {
    const stat = fs.statSync(logFilePath);
    if (stat.size > MAX_LOG_BYTES) {
      fs.renameSync(logFilePath, `${logFilePath}.prev`);
    }
  } catch {
    // No existing log file yet.
  }

  const stream = fs.createWriteStream(logFilePath, { flags: "a", encoding: "utf8" });
  stream.on("error", () => {
    // Logging must never crash the desktop app.
  });
  return stream;
}

/**
 * Poll `GET <baseUrl>/api/health/` until `200 OK` with `{ status: "ok", desktop_mode: true }`.
 *
 * @param {string} baseUrl
 * @param {object} [opts]
 */
async function pollHealthEndpoint(
  baseUrl,
  {
    fetchFn = globalThis.fetch,
    timeoutMs = 15_000,
    intervalMs = DEFAULT_HEALTH_INTERVAL_MS,
    isAborted = () => false,
  } = {}
) {
  const healthUrl = `${baseUrl.replace(/\/$/, "")}/api/health/`;
  const deadline = Date.now() + timeoutMs;
  let lastError = "Health check timed out";

  while (Date.now() < deadline) {
    if (isAborted()) {
      throw new Error("Backend exited before health check succeeded.");
    }

    try {
      const controller = new AbortController();
      const perReqTimer = setTimeout(() => controller.abort(), 3_000);
      try {
        const res = await fetchFn(healthUrl, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (res.ok) {
          const body = await res.json();
          if (body && body.status === "ok" && body.desktop_mode === true) {
            return body;
          }
          lastError = `Unexpected /api/health/ payload: ${JSON.stringify(body)}`;
        } else {
          lastError = `HTTP ${res.status} from /api/health/`;
        }
      } finally {
        clearTimeout(perReqTimer);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    await delay(intervalMs);
  }

  throw new Error(`Timed out waiting for ${healthUrl} (${lastError})`);
}

/**
 * Spawn the bundled Python backend silently, wait for `UCELTIC_READY`, and
 * confirm `GET /api/health/` returns `200 OK` with `desktop_mode: true`.
 *
 * @param {{ command: string, args: string[], spawnOptions: object }} launchSpec
 * @param {object} opts
 * @param {string} opts.logFilePath
 * @param {number} [opts.startupTimeoutMs]
 * @param {typeof spawn} [opts.spawnFn]
 * @param {typeof fetch} [opts.fetchFn]
 * @param {string} [opts.platform]
 */
async function startBackend(
  launchSpec,
  {
    logFilePath,
    startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
    spawnFn = spawn,
    fetchFn = globalThis.fetch,
    platform = process.platform,
  }
) {
  if (launchSpec.spawnOptions && launchSpec.spawnOptions.cwd) {
    fs.mkdirSync(launchSpec.spawnOptions.cwd, { recursive: true });
  }

  const logStream = openLogStream(logFilePath);
  const recentLines = [];

  const recordLog = (prefix, line) => {
    const entry = `[${new Date().toISOString()}] [${prefix}] ${line}`;
    recentLines.push(entry);
    if (recentLines.length > RECENT_LOG_LIMIT) {
      recentLines.shift();
    }
    if (!logStream.destroyed) {
      logStream.write(`${entry}\n`);
    }
  };

  recordLog(
    "launcher",
    `Starting backend: ${launchSpec.command} ${launchSpec.args.join(" ")}`
  );

  let child;
  try {
    child = spawnFn(launchSpec.command, launchSpec.args, launchSpec.spawnOptions);
  } catch (err) {
    recordLog("launcher", `Failed to spawn backend: ${err.message}`);
    logStream.end();
    throw err;
  }

  let exitedEarly = false;
  let exitDescription = "";

  const readyPromise = new Promise((resolve, reject) => {
    let settled = false;

    const finishResolve = (ready) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ready);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const timer = setTimeout(() => {
      finishReject(
        new Error(
          `Backend did not report ready within ${Math.round(startupTimeoutMs / 1000)}s.`
        )
      );
    }, startupTimeoutMs);

    const stdoutLines = createLineBuffer((line) => {
      recordLog("stdout", line);
      const parsed = parseReadyLine(line);
      if (parsed) {
        finishResolve(parsed);
      }
    });

    const stderrLines = createLineBuffer((line) => {
      recordLog("stderr", line);
    });

    if (child.stdout) {
      child.stdout.on("data", (chunk) => stdoutLines.push(chunk));
      child.stdout.on("end", () => stdoutLines.flush());
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => stderrLines.push(chunk));
      child.stderr.on("end", () => stderrLines.flush());
    }

    child.once("error", (err) => {
      exitedEarly = true;
      exitDescription = err.message;
      recordLog("launcher", `Backend process error: ${err.message}`);
      finishReject(new Error(`Unable to start local backend: ${err.message}`));
    });

    child.once("exit", (code, signal) => {
      exitedEarly = true;
      exitDescription = `code=${code}, signal=${signal}`;
      recordLog("launcher", `Backend exited (${exitDescription})`);
      logStream.end();
      finishReject(
        new Error(`Local backend stopped unexpectedly during startup (${exitDescription}).`)
      );
    });
  });

  const startedAt = Date.now();
  try {
    const ready = await readyPromise;
    const remainingMs = Math.max(5_000, startupTimeoutMs - (Date.now() - startedAt));
    const health = await pollHealthEndpoint(ready.origin, {
      fetchFn,
      timeoutMs: remainingMs,
      isAborted: () => exitedEarly || !isChildAlive(child),
    });

    recordLog("launcher", `Backend healthy at ${ready.origin} (${JSON.stringify(health)})`);

    return {
      child,
      url: ready.origin,
      port: ready.port,
      logFilePath,
      getRecentLogs: () => recentLines.slice(),
    };
  } catch (err) {
    await stopBackend(child, { platform }).catch(() => {});
    if (!logStream.destroyed) {
      logStream.end();
    }
    err.logFilePath = logFilePath;
    err.recentLogs = recentLines.slice();
    throw err;
  }
}

function waitForExit(child, timeoutMs) {
  if (!isChildAlive(child)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolve(!isChildAlive(child));
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

function runExecFile(execFileFn, command, args) {
  return new Promise((resolve) => {
    execFileFn(command, args, { windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

/**
 * Cleanly terminate the backend child process (idempotent).
 *
 * - POSIX (`darwin`/`linux`): sends `SIGTERM`, waits up to `timeoutMs`, then
 *   escalates to `SIGKILL` if the process is still running.
 * - Windows (`win32`): attempts graceful `taskkill /pid <pid> /T`, waits up to
 *   `windowsGraceMs`, then escalates to `taskkill /pid <pid> /T /F` (tree kill)
 *   so zero child Python processes survive.
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {object} [opts]
 */
function stopBackend(
  child,
  {
    platform = process.platform,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    windowsGraceMs = WINDOWS_GRACEFUL_TIMEOUT_MS,
    execFileFn = execFile,
  } = {}
) {
  if (!isChildAlive(child)) {
    return Promise.resolve();
  }

  const existing = shutdownPromises.get(child);
  if (existing) return existing;

  const promise = (async () => {
    const pid = child.pid;
    if (platform === "win32") {
      // Try graceful process-tree termination first.
      const gracefulOk = await runExecFile(execFileFn, "taskkill", [
        "/pid",
        String(pid),
        "/T",
      ]);
      const exitedGracefully = gracefulOk
        ? await waitForExit(child, Math.min(timeoutMs, windowsGraceMs))
        : false;

      if (!exitedGracefully && isChildAlive(child)) {
        await runExecFile(execFileFn, "taskkill", [
          "/pid",
          String(pid),
          "/T",
          "/F",
        ]);
        await waitForExit(child, 2_000);
      }
      return;
    }

    try {
      child.kill("SIGTERM");
    } catch {
      // Process may have exited between check and signal.
    }

    const exitedGracefully = await waitForExit(child, timeoutMs);
    if (!exitedGracefully && isChildAlive(child)) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore if already exited.
      }
      await waitForExit(child, 2_000);
    }
  })();

  shutdownPromises.set(child, promise);
  return promise;
}

/**
 * Last-resort synchronous cleanup for `process.on('exit')`.
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {object} [opts]
 */
function forceKillBackendSync(
  child,
  { platform = process.platform, execFileSyncFn = execFileSync } = {}
) {
  if (!isChildAlive(child)) return;
  try {
    if (platform === "win32") {
      execFileSyncFn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      child.kill("SIGKILL");
    }
  } catch {
    // Best-effort last-resort kill.
  }
}

module.exports = {
  DEFAULT_STARTUP_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  pollHealthEndpoint,
  startBackend,
  stopBackend,
  forceKillBackendSync,
};
