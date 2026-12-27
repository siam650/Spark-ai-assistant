"use strict";

const { contextBridge, ipcRenderer } = require("electron");

let handsFreeStateListener = null;

contextBridge.exposeInMainWorld("spark", {
  processCommand: (text) => ipcRenderer.invoke("spark:process-command", text),
  transcribeAndRun: (arrayBuffer) => ipcRenderer.invoke("spark:transcribe", arrayBuffer),
  sendHandsFreeAudio: (data) => ipcRenderer.send("spark:handsfree-audio", data),
  setHandsFree: (enabled) => ipcRenderer.invoke("spark:handsfree-set", enabled),
  onHandsFreeState: (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("Hands-free state callback must be a function.");
    }

    if (handsFreeStateListener) {
      ipcRenderer.removeListener("spark:handsfree-state", handsFreeStateListener);
    }
    const listener = (_event, payload) => callback(payload);
    handsFreeStateListener = listener;
    ipcRenderer.on("spark:handsfree-state", listener);

    return () => {
      ipcRenderer.removeListener("spark:handsfree-state", listener);
      if (handsFreeStateListener === listener) {
        handsFreeStateListener = null;
      }
    };
  },
  setSpeechEnabled: (enabled) => ipcRenderer.invoke("spark:tts-set", enabled),
});
