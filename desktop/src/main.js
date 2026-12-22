"use strict";

const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session,
  shell,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const {
  buildBackendLaunchSpec,
  resolveRuntimePaths,
} = require("./backendConfig");
const {
  forceKillBackendSync,
  startBackend,
  stopBackend,
} = require("./backendLifecycle");
const { classifyNavigationUrl } = require("./urlPolicy");
const {
  SECURE_WEB_PREFERENCES,
  buildDownloadSaveDialogOptions,
  buildSecondaryWindowOptions,
  focusExistingWindow,
} = require("./windowHelpers");

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let splashWindow = null;
let mainWindow = null;
let activeBackendChild = null;
let startupAbortController = null;
let appOrigin = null;
let currentLogFilePath = null;
let isShuttingDown = false;
let shutdownCompleted = false;
let shutdownPromise = null;
let pendingExitCode = null;

function getWindowIconPath() {
  const iconPath = path.resolve(__dirname, "..", "assets", "icon.png");
  return fs.existsSync(iconPath) ? iconPath : undefined;
}

function getFallbackWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const open = BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w !== splashWindow
  );
  if (open) return open;
  if (splashWindow && !splashWindow.isDestroyed()) return splashWindow;
  return null;
}

function createSplashWindow() {
  const win = new BrowserWindow({
    width: 520,
    height: 360,
    resizable: false,
    minimizable: true,
    maximizable: false,
    center: true,
    title: "Starting uCeltic...",
    backgroundColor: "#F7F5EE",
    autoHideMenuBar: true,
    icon: getWindowIconPath(),
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
      preload: path.join(__dirname, "splashPreload.js"),
    },
  });

  win.loadFile(path.join(__dirname, "splash.html"));
  win.on("closed", () => {
    if (splashWindow === win) {
      splashWindow = null;
    }
  });
  return win;
}

function sendSplashStatus(payload) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  const send = () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.webContents.send("uceltic:startup-status", payload);
    }
  };
  if (splashWindow.webContents.isLoading()) {
    splashWindow.webContents.once("did-finish-load", send);
  } else {
    send();
  }
}

function attachNavigationSecurity(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    const decision = classifyNavigationUrl(url, appOrigin);
    if (decision.action === "internal-window") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: buildSecondaryWindowOptions({
          icon: getWindowIconPath(),
        }),
      };
    }
    if (decision.action === "external-browser") {
      void shell.openExternal(decision.url);
    }
    return { action: "deny" };
  });

  contents.on("will-navigate", (event, url) => {
    // Allow initial file:// splash screen; guard all web/app windows strictly.
    if (
      splashWindow &&
      !splashWindow.isDestroyed() &&
      contents === splashWindow.webContents
    ) {
      event.preventDefault();
      return;
    }

    const decision = classifyNavigationUrl(url, appOrigin);
    if (decision.action === "internal-window") {
      return;
    }
    event.preventDefault();
    if (decision.action === "external-browser") {
      void shell.openExternal(decision.url);
    }
  });
}

function createMainWindow(startUrl) {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "uCeltic",
    backgroundColor: "#F7F5EE",
    autoHideMenuBar: process.platform === "win32",
    icon: getWindowIconPath(),
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
    },
  });

  let revealed = false;
  const revealMainWindow = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    win.show();
    win.focus();
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
    }
  };

  win.once("ready-to-show", revealMainWindow);
  win.webContents.once("did-finish-load", revealMainWindow);
  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  void win.loadURL(startUrl);
  return win;
}

function configureDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    const downloadsDir = app.getPath("downloads");
    const options = buildDownloadSaveDialogOptions(
      item.getFilename(),
      downloadsDir
    );
    item.setSaveDialogOptions(options);
  });
}

function isSplashSender(event) {
  return Boolean(
    splashWindow &&
      !splashWindow.isDestroyed() &&
      event &&
      event.sender === splashWindow.webContents
  );
}

function shutdownBackendAndQuit(exitCode) {
  if (typeof exitCode === "number" && pendingExitCode === null) {
    pendingExitCode = exitCode;
  }
  if (shutdownPromise) {
    return shutdownPromise;
  }

  isShuttingDown = true;

  // Cancel any in-flight startup immediately so an early close/quit/signal
  // terminates the already-spawned Python child instead of leaking it.
  if (startupAbortController && !startupAbortController.signal.aborted) {
    startupAbortController.abort();
  }

  shutdownPromise = (async () => {
    // Keep `activeBackendChild` populated until `stopBackend` finishes so
    // re-entrant `before-quit` and `process.on("exit")` never drop the handle.
    try {
      if (activeBackendChild) {
        await stopBackend(activeBackendChild);
      }
    } finally {
      activeBackendChild = null;
      startupAbortController = null;
      shutdownCompleted = true;
      if (typeof pendingExitCode === "number") {
        app.exit(pendingExitCode);
      } else {
        app.quit();
      }
    }
  })();

  return shutdownPromise;
}

if (gotSingleInstanceLock) {
  app.on("second-instance", () => {
    focusExistingWindow(getFallbackWindow());
  });

  app.on("web-contents-created", (_event, contents) => {
    attachNavigationSecurity(contents);
  });

  ipcMain.handle("uceltic:open-log-file", async (event) => {
    if (!isSplashSender(event)) return false;
    if (!currentLogFilePath) return false;
    if (fs.existsSync(currentLogFilePath)) {
      const err = await shell.openPath(currentLogFilePath);
      if (err) {
        shell.showItemInFolder(currentLogFilePath);
      }
      return true;
    }
    const logDir = path.dirname(currentLogFilePath);
    if (fs.existsSync(logDir)) {
      await shell.openPath(logDir);
      return true;
    }
    return false;
  });

  ipcMain.handle("uceltic:quit-app", (event) => {
    if (!isSplashSender(event)) return;
    void shutdownBackendAndQuit();
  });

  app.on("before-quit", (event) => {
    if (shutdownCompleted) return;
    if (isShuttingDown || activeBackendChild || startupAbortController) {
      event.preventDefault();
      void shutdownBackendAndQuit();
    } else {
      shutdownCompleted = true;
    }
  });

  app.on("window-all-closed", () => {
    // Quit on both Windows and macOS when all windows are closed so closing
    // the app always stops the local Python backend cleanly.
    void shutdownBackendAndQuit();
  });

  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      void shutdownBackendAndQuit(0);
    });
  }

  process.on("exit", () => {
    if (activeBackendChild) {
      forceKillBackendSync(activeBackendChild);
    }
  });

  app.whenReady().then(async () => {
    if (isShuttingDown) return;

    configureDownloads();
    splashWindow = createSplashWindow();

    const dataDir =
      process.env.UCELTIC_DATA_DIR && process.env.UCELTIC_DATA_DIR.trim()
        ? path.resolve(process.env.UCELTIC_DATA_DIR.trim())
        : app.getPath("userData");
    const logFilePath = path.join(dataDir, "logs", "backend.log");
    currentLogFilePath = logFilePath;

    const runtimePaths = resolveRuntimePaths({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appDir: path.resolve(__dirname, ".."),
    });

    const launchSpec = buildBackendLaunchSpec({
      ...runtimePaths,
      dataDir,
    });

    startupAbortController = new AbortController();

    try {
      sendSplashStatus({
        state: "loading",
        message: "Starting uCeltic...",
      });

      const handle = await startBackend(launchSpec, {
        logFilePath,
        signal: startupAbortController.signal,
        onSpawn(child) {
          activeBackendChild = child;
          child.once("exit", () => {
            if (activeBackendChild === child) {
              activeBackendChild = null;
            }
          });
        },
      });
      startupAbortController = null;

      if (isShuttingDown) {
        await stopBackend(handle.child).catch(() => {});
        return;
      }

      appOrigin = handle.url;

      handle.child.once("exit", (code, signal) => {
        if (isShuttingDown) return;
        const detail = `The local uCeltic engine stopped unexpectedly (code=${code}, signal=${signal}).`;
        const targetWindow = getFallbackWindow();
        if (targetWindow && !targetWindow.isDestroyed()) {
          dialog
            .showMessageBox(targetWindow, {
              type: "error",
              title: "uCeltic Stopped",
              message: "uCeltic's local workspace engine stopped unexpectedly.",
              detail: `${detail}\n\nLog file: ${logFilePath}`,
              buttons: ["Open Log File", "Quit"],
              defaultId: 1,
            })
            .then(({ response }) => {
              if (response === 0) {
                void shell.openPath(logFilePath);
              }
              void shutdownBackendAndQuit(1);
            });
        } else {
          void shutdownBackendAndQuit(1);
        }
      });

      mainWindow = createMainWindow(handle.url);
    } catch (err) {
      startupAbortController = null;
      if (isShuttingDown) return;
      const friendlyMessage =
        err instanceof Error && err.message
          ? err.message
          : "The local backend could not be started.";
      sendSplashStatus({
        state: "error",
        message: friendlyMessage,
        logFilePath,
      });
    }
  });
}
