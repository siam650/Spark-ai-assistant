"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("spark", {
  processCommand: (text) => ipcRenderer.invoke("spark:process-command", text),
  transcribeAndRun: (arrayBuffer) => ipcRenderer.invoke("spark:transcribe", arrayBuffer),
});