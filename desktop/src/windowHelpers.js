"use strict";

const path = require("node:path");

const SECURE_WEB_PREFERENCES = Object.freeze({
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
});

/**
 * Focus an existing BrowserWindow when a second app instance is launched.
 *
 * @param {object | null | undefined} win
 * @returns {boolean} True if a live window was focused.
 */
function focusExistingWindow(win) {
  if (!win || typeof win.isDestroyed !== "function" || win.isDestroyed()) {
    return false;
  }
  if (typeof win.isMinimized === "function" && win.isMinimized()) {
    win.restore();
  }
  if (typeof win.show === "function") {
    win.show();
  }
  if (typeof win.focus === "function") {
    win.focus();
  }
  return true;
}

/**
 * Build native Save dialog options for downloads triggered by the web app
 * (primarily Search History `.docx` exports).
 *
 * @param {string} suggestedFilename
 * @param {string} downloadsDir
 */
function buildDownloadSaveDialogOptions(suggestedFilename, downloadsDir) {
  const safeBase = path.basename(suggestedFilename || "search.docx") || "search.docx";
  const ext = path.extname(safeBase).toLowerCase();

  const filters = [];
  if (ext === ".docx") {
    filters.push({ name: "Word Document", extensions: ["docx"] });
  }
  filters.push({ name: "All Files", extensions: ["*"] });

  return {
    title: ext === ".docx" ? "Save Word Document" : "Save File",
    defaultPath: path.join(downloadsDir, safeBase),
    filters,
  };
}

/**
 * Build secure `BrowserWindow` options for secondary internal windows
 * (e.g., `/guide` or `/history` opened via `target="_blank"`).
 *
 * @param {object} [overrides]
 */
function buildSecondaryWindowOptions(overrides = {}) {
  return {
    width: 1120,
    height: 800,
    minWidth: 760,
    minHeight: 540,
    title: "uCeltic",
    backgroundColor: "#F7F5EE",
    autoHideMenuBar: true,
    ...overrides,
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
    },
  };
}

module.exports = {
  SECURE_WEB_PREFERENCES,
  focusExistingWindow,
  buildDownloadSaveDialogOptions,
  buildSecondaryWindowOptions,
};
