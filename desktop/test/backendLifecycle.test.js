"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const test = require("node:test");

const { startBackend, stopBackend } = require("../src/backendLifecycle");

function createFakeChild(pid = 4242) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.signalsReceived = [];
  child.kill = (sig) => {
    child.signalsReceived.push(sig);
    return true;
  };
  child.simulateExit = (code = 0, signal = null) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit("exit", code, signal);
  };
  return child;
}

test("startBackend waits for UCELTIC_READY, polls /api/health/, and writes log file", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const child = createFakeChild(9001);

  try {
    let healthCalls = 0;
    const handlePromise = startBackend(
      {
        command: "python3",
        args: ["desktop_server.py"],
        spawnOptions: { cwd: tmpDir, windowsHide: true },
      },
      {
        logFilePath,
        startupTimeoutMs: 5_000,
        spawnFn: () => {
          setImmediate(() => {
            child.stdout.write("Migrating database...\n");
            child.stdout.write("UCELTIC_READY http://127.0.0.1:55123\n");
          });
          return child;
        },
        fetchFn: async (url) => {
          healthCalls += 1;
          assert.equal(url, "http://127.0.0.1:55123/api/health/");
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: "ok", desktop_mode: true }),
          };
        },
      }
    );

    const handle = await handlePromise;
    assert.equal(handle.url, "http://127.0.0.1:55123");
    assert.equal(handle.port, 55123);
    assert.equal(healthCalls, 1);
    assert.ok(fs.existsSync(logFilePath));

    child.simulateExit(0, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startBackend fails fast with logFilePath when child exits before ready", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const child = createFakeChild(9002);

  try {
    await assert.rejects(
      () =>
        startBackend(
          {
            command: "python3",
            args: ["desktop_server.py"],
            spawnOptions: { cwd: tmpDir },
          },
          {
            logFilePath,
            startupTimeoutMs: 5_000,
            spawnFn: () => {
              setImmediate(() => {
                child.stderr.write("ModuleNotFoundError: No module named 'django'\n");
                child.simulateExit(1, null);
              });
              return child;
            },
          }
        ),
      (err) => {
        assert.match(err.message, /stopped unexpectedly during startup/);
        assert.equal(err.logFilePath, logFilePath);
        return true;
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("stopBackend on POSIX sends SIGTERM and falls back to SIGKILL on timeout", async () => {
  // Graceful SIGTERM case
  const gracefulChild = createFakeChild(1001);
  gracefulChild.kill = (sig) => {
    gracefulChild.signalsReceived.push(sig);
    if (sig === "SIGTERM") {
      setImmediate(() => gracefulChild.simulateExit(0, "SIGTERM"));
    }
    return true;
  };
  await stopBackend(gracefulChild, { platform: "darwin", timeoutMs: 200 });
  assert.deepEqual(gracefulChild.signalsReceived, ["SIGTERM"]);

  // Stuck process -> escalates to SIGKILL
  const stuckChild = createFakeChild(1002);
  stuckChild.kill = (sig) => {
    stuckChild.signalsReceived.push(sig);
    if (sig === "SIGKILL") {
      setImmediate(() => stuckChild.simulateExit(null, "SIGKILL"));
    }
    return true;
  };
  await stopBackend(stuckChild, { platform: "darwin", timeoutMs: 40 });
  assert.deepEqual(stuckChild.signalsReceived, ["SIGTERM", "SIGKILL"]);
});

test("stopBackend on Windows escalates to taskkill /T /F and is idempotent", async () => {
  const winChild = createFakeChild(7777);
  const commands = [];

  const execFileFn = (cmd, args, _opts, cb) => {
    commands.push([cmd, ...args]);
    if (args.includes("/F")) {
      setImmediate(() => winChild.simulateExit(1, null));
    }
    cb(null);
  };

  // Concurrent calls share the same shutdown promise
  await Promise.all([
    stopBackend(winChild, {
      platform: "win32",
      timeoutMs: 40,
      windowsGraceMs: 40,
      execFileFn,
    }),
    stopBackend(winChild, {
      platform: "win32",
      timeoutMs: 40,
      windowsGraceMs: 40,
      execFileFn,
    }),
  ]);

  assert.deepEqual(commands, [
    ["taskkill", "/pid", "7777", "/T"],
    ["taskkill", "/pid", "7777", "/T", "/F"],
  ]);
});
