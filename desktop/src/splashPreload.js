"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ucelticStartup", {
  onStatus(callback) {
    if (typeof callback !== "function") return;
    ipcRenderer.on("uceltic:startup-status", (_event, payload) => {
      callback(payload);
    });
  },
  openLogFile() {
    return ipcRenderer.invoke("uceltic:open-log-file");
  },
  quitApp() {
    return ipcRenderer.invoke("uceltic:quit-app");
  },
});
