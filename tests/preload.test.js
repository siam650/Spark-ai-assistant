"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

test("exposes only the six fixed Spark methods and routes IPC safely", () => {
  const preloadPath = path.resolve(__dirname, "../src/preload/index.js");
  const originalLoad = Module._load;
  const bridgeCalls = [];
  const sent = [];
  const invoked = [];
  const listeners = new Map();
  const removed = [];
  const ipcRenderer = {
    send(channel, ...args) {
      sent.push({ channel, args });
    },
    invoke(channel, ...args) {
      invoked.push({ channel, args });
      return Promise.resolve({ ok: true });
    },
    on(channel, listener) {
      const current = listeners.get(channel) || new Set();
      current.add(listener);
      listeners.set(channel, current);
    },
    removeListener(channel, listener) {
      removed.push({ channel, listener });
      listeners.get(channel)?.delete(listener);
    },
  };
  const contextBridge = {
    exposeInMainWorld(name, api) {
      bridgeCalls.push({ name, api });
    },
  };

  delete require.cache[preloadPath];
  Module._load = function (request, parent, isMain) {
    if (request === "electron") {
      return { contextBridge, ipcRenderer };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    require(preloadPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[preloadPath];
  }

  assert.equal(bridgeCalls.length, 1);
  assert.equal(bridgeCalls[0].name, "spark");
  const api = bridgeCalls[0].api;
  assert.deepEqual(Object.keys(api), [
    "processCommand",
    "transcribeAndRun",
    "sendHandsFreeAudio",
    "setHandsFree",
    "onHandsFreeState",
    "setSpeechEnabled",
  ]);

  const text = "hello";
  const audio = new ArrayBuffer(4);
  api.processCommand(text);
  api.transcribeAndRun(audio);
  api.sendHandsFreeAudio(audio);
  api.setHandsFree(true);
  api.setSpeechEnabled(false);
  assert.deepEqual(invoked, [
    { channel: "spark:process-command", args: [text] },
    { channel: "spark:transcribe", args: [audio] },
    { channel: "spark:handsfree-set", args: [true] },
    { channel: "spark:tts-set", args: [false] },
  ]);
  assert.deepEqual(sent, [{
    channel: "spark:handsfree-audio",
    args: [audio],
  }]);

  const payload = { state: "listening" };
  const received = [];
  const unsubscribe = api.onHandsFreeState((...args) => received.push(args));
  const stateListener = Array.from(listeners.get("spark:handsfree-state"))[0];
  stateListener({ sender: "private event" }, payload);
  assert.deepEqual(received, [[payload]]);
  unsubscribe();
  assert.equal(listeners.get("spark:handsfree-state").size, 0);

  const firstCallback = () => {};
  const secondCallback = () => {};
  const unsubscribeFirst = api.onHandsFreeState(firstCallback);
  const firstListener = Array.from(listeners.get("spark:handsfree-state"))[0];
  const unsubscribeSecond = api.onHandsFreeState(secondCallback);
  const secondListener = Array.from(listeners.get("spark:handsfree-state"))[0];
  assert.notStrictEqual(firstListener, secondListener);
  assert.ok(removed.some((entry) => entry.listener === firstListener));
  unsubscribeFirst();
  assert.equal(listeners.get("spark:handsfree-state").has(secondListener), true);
  unsubscribeSecond();
  assert.equal(listeners.get("spark:handsfree-state").size, 0);

  assert.throws(() => api.onHandsFreeState(null), TypeError);
});
