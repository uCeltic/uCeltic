"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const {
  SECURE_WEB_PREFERENCES,
  buildDownloadSaveDialogOptions,
  buildSecondaryWindowOptions,
  focusExistingWindow,
} = require("../src/windowHelpers");

test("focusExistingWindow restores minimized window, shows, and focuses it", () => {
  const calls = [];
  const win = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
  };

  assert.equal(focusExistingWindow(win), true);
  assert.deepEqual(calls, ["restore", "show", "focus"]);

  assert.equal(focusExistingWindow(null), false);
  assert.equal(focusExistingWindow({ isDestroyed: () => true }), false);
});

test("buildDownloadSaveDialogOptions configures Word filter and sanitizes filenames", () => {
  const opts = buildDownloadSaveDialogOptions(
    "../../evil/uceltic-search-2026.docx",
    "/Users/alice/Downloads"
  );

  assert.equal(opts.title, "Save Word Document");
  assert.equal(
    opts.defaultPath,
    path.join("/Users/alice/Downloads", "uceltic-search-2026.docx")
  );
  assert.deepEqual(opts.filters, [
    { name: "Word Document", extensions: ["docx"] },
    { name: "All Files", extensions: ["*"] },
  ]);

  const generic = buildDownloadSaveDialogOptions("notes.txt", "/tmp");
  assert.equal(generic.title, "Save File");
  assert.deepEqual(generic.filters, [{ name: "All Files", extensions: ["*"] }]);
});

test("buildSecondaryWindowOptions enforces secure Electron webPreferences", () => {
  const opts = buildSecondaryWindowOptions({ title: "Search Guide" });
  assert.equal(opts.title, "Search Guide");
  assert.deepEqual(opts.webPreferences, SECURE_WEB_PREFERENCES);
  assert.equal(opts.webPreferences.contextIsolation, true);
  assert.equal(opts.webPreferences.nodeIntegration, false);
  assert.equal(opts.webPreferences.sandbox, true);
});
