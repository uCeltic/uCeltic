"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const test = require("node:test");

const {
  isChildAlive,
  startBackend,
  stopBackend,
} = require("../src/backendLifecycle");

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
  child.simulateExit = (code = 0, signal = null, { emitClose = true } = {}) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit("exit", code, signal);
    if (emitClose) {
      child.stdout.end();
      child.stderr.end();
      child.emit("close", code, signal);
    }
  };
  return child;
}

test("isChildAlive validates positive integer PIDs", () => {
  assert.equal(isChildAlive(createFakeChild(42)), true);
  assert.equal(isChildAlive(createFakeChild(0)), false);
  assert.equal(isChildAlive(createFakeChild(-5)), false);
  assert.equal(isChildAlive(createFakeChild(1.5)), false);
  assert.equal(isChildAlive(createFakeChild(NaN)), false);
  assert.equal(isChildAlive(null), false);
});

test("startBackend waits for UCELTIC_READY, polls /api/health/, and writes log file", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const child = createFakeChild(9001);

  try {
    let healthCalls = 0;
    let spawnedChild = null;
    const handlePromise = startBackend(
      {
        command: "python3",
        args: ["desktop_server.py"],
        spawnOptions: { cwd: tmpDir, windowsHide: true },
      },
      {
        logFilePath,
        startupTimeoutMs: 5_000,
        onSpawn: (c) => {
          spawnedChild = c;
        },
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
    assert.equal(spawnedChild, child);
    assert.equal(handle.url, "http://127.0.0.1:55123");
    assert.equal(handle.port, 55123);
    assert.equal(healthCalls, 1);
    assert.ok(fs.existsSync(logFilePath));

    child.simulateExit(0, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startBackend fails fast with logFilePath and preserves traceback emitted before close", async () => {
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
                // Simulate exit firing slightly before final stderr chunk + close
                child.simulateExit(1, null, { emitClose: false });
                setTimeout(() => {
                  child.stderr.write(
                    "Traceback (most recent call last):\nModuleNotFoundError: No module named 'django'\n"
                  );
                  child.stderr.end();
                  child.stdout.end();
                  child.emit("close", 1, null);
                }, 15);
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

    const logContent = fs.readFileSync(logFilePath, "utf8");
    assert.match(logContent, /ModuleNotFoundError: No module named 'django'/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startBackend invokes onSpawn and stops child when aborted while awaiting UCELTIC_READY", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const child = createFakeChild(9003);
  child.kill = (sig) => {
    child.signalsReceived.push(sig);
    if (sig === "SIGTERM") {
      setImmediate(() => child.simulateExit(0, "SIGTERM"));
    }
    return true;
  };

  const controller = new AbortController();
  let spawnedChild = null;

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
            platform: "darwin",
            signal: controller.signal,
            onSpawn: (c) => {
              spawnedChild = c;
              // Simulate user closing splash / quitting right after spawn
              setImmediate(() => controller.abort());
            },
            spawnFn: () => child,
          }
        ),
      (err) => {
        assert.equal(err.name, "AbortError");
        return true;
      }
    );

    assert.equal(spawnedChild, child);
    assert.deepEqual(child.signalsReceived, ["SIGTERM"]);
    assert.equal(isChildAlive(child), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startBackend stops child cleanly when aborted while polling /api/health/", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const child = createFakeChild(9004);
  child.kill = (sig) => {
    child.signalsReceived.push(sig);
    if (sig === "SIGTERM") {
      setImmediate(() => child.simulateExit(0, "SIGTERM"));
    }
    return true;
  };

  const controller = new AbortController();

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
            platform: "darwin",
            signal: controller.signal,
            spawnFn: () => {
              setImmediate(() => {
                child.stdout.write("UCELTIC_READY http://127.0.0.1:55124\n");
              });
              return child;
            },
            fetchFn: async () => {
              controller.abort();
              return { ok: false, status: 503 };
            },
          }
        ),
      (err) => {
        assert.equal(err.name, "AbortError");
        return true;
      }
    );

    assert.deepEqual(child.signalsReceived, ["SIGTERM"]);
    assert.equal(isChildAlive(child), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startBackend does not spawn when signal is already aborted", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "uceltic-test-"));
  const logFilePath = path.join(tmpDir, "logs", "backend.log");
  const controller = new AbortController();
  controller.abort();
  let spawnCalled = false;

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
            signal: controller.signal,
            spawnFn: () => {
              spawnCalled = true;
              return createFakeChild(9005);
            },
          }
        ),
      (err) => {
        assert.equal(err.name, "AbortError");
        return true;
      }
    );
    assert.equal(spawnCalled, false);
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
