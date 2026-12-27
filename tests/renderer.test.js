"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createElement() {
  const listeners = {};
  const attributes = {};
  return {
    value: "",
    disabled: false,
    textContent: "",
    listeners,
    attributes,
    addEventListener(name, listener) {
      listeners[name] = listener;
    },
    setAttribute(name, value) {
      attributes[name] = value;
    },
    focus() {
      this.focused = true;
    },
  };
}

function createHarness(options = {}) {
  const form = createElement();
  const commandInput = createElement();
  const sendButton = createElement();
  const holdToTalkButton = createElement();
  const handsFreeToggle = createElement();
  const handsFreeStatus = createElement();
  const speechToggle = createElement();
  const resultArea = createElement();
  const windowListeners = {};
  const events = {
    sentAudio: [],
    setHandsFreeCalls: [],
    setSpeechEnabledCalls: [],
    tracksStopped: 0,
    audioContextClosed: 0,
    disconnected: [],
  };
  let stateCallback = null;
  let lastProcessor = null;

  commandInput.value = options.commandValue ?? "open notepad";
  sendButton.disabled = false;

  const elements = {
    "command-form": form,
    "command-input": commandInput,
    "send-button": sendButton,
    "hold-to-talk": holdToTalkButton,
    "handsfree-toggle": handsFreeToggle,
    "handsfree-status": handsFreeStatus,
    "speech-toggle": speechToggle,
    result: resultArea,
  };

  function makeNode(name) {
    return {
      gain: { value: 1 },
      onaudioprocess: null,
      connect() {},
      disconnect() {
        events.disconnected.push(name);
      },
    };
  }

  class FakeAudioContext {
    constructor() {
      this.sampleRate = options.sampleRate || 48000;
      this.state = "running";
      this.destination = {};
    }
    resume() {
      return Promise.resolve();
    }
    createMediaStreamSource() {
      return makeNode("source");
    }
    createScriptProcessor() {
      lastProcessor = makeNode("processor");
      return lastProcessor;
    }
    createGain() {
      return makeNode("gain");
    }
    close() {
      events.audioContextClosed += 1;
      return Promise.resolve();
    }
  }

  const fakeStream = {
    getTracks() {
      return [
        {
          stop() {
            events.tracksStopped += 1;
          },
        },
      ];
    },
  };

  const spark = {
    async processCommand(text) {
      if (options.processCommand) {
        return options.processCommand(text);
      }
      assert.equal(text, "open notepad");
      if (options.resultOrError instanceof Error) throw options.resultOrError;
      return options.resultOrError;
    },
    sendHandsFreeAudio(chunk) {
      events.sentAudio.push(chunk);
    },
    async setHandsFree(enabled) {
      events.setHandsFreeCalls.push(enabled);
      if (options.setHandsFree) {
        return options.setHandsFree(enabled, (payload) => stateCallback?.(payload));
      }
      const nextState = enabled ? "listening" : "off";
      stateCallback?.({ state: nextState });
      return { ok: true, state: nextState };
    },
    async setSpeechEnabled(enabled) {
      events.setSpeechEnabledCalls.push(enabled);
      if (options.setSpeechEnabled) {
        return options.setSpeechEnabled(enabled);
      }
      return { ok: true, enabled };
    },
    onHandsFreeState(callback) {
      stateCallback = callback;
      return () => {
        if (stateCallback === callback) stateCallback = null;
      };
    },
  };

  const context = {
    document: {
      getElementById(id) {
        return elements[id];
      },
    },
    window: {
      spark,
      AudioContext: FakeAudioContext,
      navigator: {
        mediaDevices: {
          async getUserMedia() {
            if (options.getUserMediaError) {
              throw options.getUserMediaError;
            }
            return fakeStream;
          },
        },
      },
      addEventListener(name, listener) {
        windowListeners[name] = listener;
      },
    },
    Float32Array,
    ArrayBuffer,
    DataView,
    Set,
    Object,
    Math,
    Number,
    Boolean,
    setTimeout,
    clearTimeout,
  };

  const source = fs.readFileSync(
    path.join(__dirname, "../src/renderer/renderer.js"),
    "utf8",
  );
  vm.runInNewContext(source, context);

  return {
    form,
    commandInput,
    sendButton,
    holdToTalkButton,
    handsFreeToggle,
    handsFreeStatus,
    speechToggle,
    resultArea,
    events,
    windowListeners,
    emitState(payload) {
      stateCallback?.(payload);
    },
    emitAudio(float32) {
      lastProcessor?.onaudioprocess?.({
        inputBuffer: {
          getChannelData() {
            return float32;
          },
        },
      });
    },
  };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function runSubmit(resultOrError) {
  const harness = createHarness({ resultOrError });
  await harness.form.listeners.submit({
    preventDefault() {},
  });
  await flush();
  return harness;
}

test("renderer clears and focuses the input after a successful command", async () => {
  const state = await runSubmit({
    ok: true,
    message: "Started notepad.",
  });
  assert.equal(state.commandInput.value, "");
  assert.equal(state.commandInput.focused, true);
  assert.equal(state.sendButton.disabled, false);
  assert.equal(state.resultArea.textContent, "Started notepad.");
});

test("renderer clears and focuses the input after a failed command", async () => {
  const state = await runSubmit({
    ok: false,
    message: "The local AI is not running.",
  });
  assert.equal(state.commandInput.value, "");
  assert.equal(state.commandInput.focused, true);
  assert.equal(state.sendButton.disabled, false);
  assert.equal(state.resultArea.textContent, "The local AI is not running.");
});

test("hands-free toggles on, resamples to 16 kHz int16 PCM, and toggles off cleanly", async () => {
  const h = createHarness({ sampleRate: 48000 });

  h.handsFreeToggle.listeners.click();
  await flush();
  await flush();

  assert.deepEqual(h.events.setHandsFreeCalls, [true]);
  assert.equal(h.handsFreeToggle.textContent, "Hands-free: On");
  assert.equal(h.handsFreeToggle.attributes["aria-pressed"], "true");
  assert.equal(h.holdToTalkButton.disabled, true);
  assert.equal(h.handsFreeStatus.textContent, "Hands-free: listening for wake word...");

  // 10 samples at 48 kHz -> indices 0, 3, 6, 9 sampled (4 samples = 8 bytes)
  const input1 = new Float32Array([0, 0, 0, 0.5, 0, 0, -1, 0, 0, 1]);
  h.emitAudio(input1);
  // Next chunk starts at index 2 (continuing step=3 from position 12 - 10 = 2)
  const input2 = new Float32Array([0, 0, -0.5, 0, 0, 0]);
  h.emitAudio(input2);

  assert.equal(h.events.sentAudio.length, 2);
  assert.ok(h.events.sentAudio[0] instanceof ArrayBuffer);
  const view1 = new DataView(h.events.sentAudio[0]);
  assert.equal(view1.byteLength, 8);
  assert.equal(view1.getInt16(0, true), 0);
  assert.equal(view1.getInt16(2, true), Math.round(0.5 * 32767));
  assert.equal(view1.getInt16(4, true), -32768);
  assert.equal(view1.getInt16(6, true), 32767);

  const view2 = new DataView(h.events.sentAudio[1]);
  assert.equal(view2.byteLength, 4);
  assert.equal(view2.getInt16(0, true), Math.round(-0.5 * 32768));
  assert.equal(view2.getInt16(2, true), 0);

  h.handsFreeToggle.listeners.click();
  await flush();

  assert.deepEqual(h.events.setHandsFreeCalls, [true, false]);
  assert.equal(h.handsFreeToggle.textContent, "Hands-free: Off");
  assert.equal(h.handsFreeToggle.attributes["aria-pressed"], "false");
  assert.equal(h.holdToTalkButton.disabled, false);
  assert.equal(h.handsFreeStatus.textContent, "");
  assert.equal(h.events.tracksStopped, 1);
  assert.equal(h.events.audioContextClosed, 1);
  assert.deepEqual(h.events.disconnected, ["processor", "source", "gain"]);
});

test("hands-free updates status, skips audio while processing, and shows command results", async () => {
  const h = createHarness();
  h.handsFreeToggle.listeners.click();
  await flush();
  await flush();

  h.emitState({ state: "recording" });
  assert.equal(
    h.handsFreeStatus.textContent,
    "Hands-free: wake word heard, listening for command...",
  );
  h.emitAudio(new Float32Array(30));
  assert.equal(h.events.sentAudio.length, 1);

  h.emitState({ state: "processing" });
  assert.equal(h.handsFreeStatus.textContent, "Hands-free: processing command...");
  h.emitAudio(new Float32Array(30));
  assert.equal(h.events.sentAudio.length, 1);

  h.emitState({
    state: "processing",
    reason: "end-of-speech",
    result: {
      ok: true,
      heard: "open notepad",
      message: "Started notepad.",
      timings: { transcribeMs: 1800, commandMs: 100 },
    },
  });
  assert.equal(
    h.resultArea.textContent,
    "Heard: open notepad\nStarted notepad.\nSpeech recognition 1.8 s, command 0.1 s",
  );

  h.emitState({ state: "listening" });
  assert.equal(h.handsFreeStatus.textContent, "Hands-free: listening for wake word...");
  h.emitAudio(new Float32Array(30));
  assert.equal(h.events.sentAudio.length, 2);
});

test("hands-free stops capture and displays error when main stops it", async () => {
  const h = createHarness();
  h.handsFreeToggle.listeners.click();
  await flush();
  await flush();

  h.emitState({
    state: "off",
    error: "Hands-free stopped because of an internal error.",
  });

  assert.equal(h.handsFreeToggle.textContent, "Hands-free: Off");
  assert.equal(h.handsFreeToggle.attributes["aria-pressed"], "false");
  assert.equal(h.holdToTalkButton.disabled, false);
  assert.equal(
    h.handsFreeStatus.textContent,
    "Hands-free stopped because of an internal error.",
  );
  assert.equal(h.events.tracksStopped, 1);
  assert.equal(h.events.audioContextClosed, 1);
});

test("hands-free handles model load failure without leaving mic open", async () => {
  const h = createHarness({
    setHandsFree: async (_enabled, emit) => {
      emit({ state: "off", error: "Hands-free models could not be loaded." });
      return { ok: false, state: "off" };
    },
  });

  h.handsFreeToggle.listeners.click();
  await flush();
  await flush();

  assert.equal(h.handsFreeToggle.textContent, "Hands-free: Off");
  assert.equal(h.holdToTalkButton.disabled, false);
  assert.equal(h.handsFreeStatus.textContent, "Hands-free models could not be loaded.");
  assert.equal(h.events.tracksStopped, 1);
});

test("hands-free does not load models when microphone access is denied", async () => {
  const h = createHarness({
    getUserMediaError: new Error("Permission denied"),
  });

  h.handsFreeToggle.listeners.click();
  await flush();

  assert.deepEqual(h.events.setHandsFreeCalls, []);
  assert.equal(h.handsFreeToggle.textContent, "Hands-free: Off");
  assert.equal(h.holdToTalkButton.disabled, false);
  assert.equal(h.handsFreeStatus.textContent, "Microphone access is unavailable.");
});

test("spoken replies toggle calls IPC and updates aria-pressed and label", async () => {
  const h = createHarness();
  assert.equal(h.speechToggle.textContent, "Spoken replies: On");
  assert.equal(h.speechToggle.attributes["aria-pressed"], "true");

  await h.speechToggle.listeners.click();
  assert.deepEqual(h.events.setSpeechEnabledCalls, [false]);
  assert.equal(h.speechToggle.textContent, "Spoken replies: Off");
  assert.equal(h.speechToggle.attributes["aria-pressed"], "false");

  await h.speechToggle.listeners.click();
  assert.deepEqual(h.events.setSpeechEnabledCalls, [false, true]);
  assert.equal(h.speechToggle.textContent, "Spoken replies: On");
  assert.equal(h.speechToggle.attributes["aria-pressed"], "true");
});

test("spoken replies toggle preserves state if IPC fails", async () => {
  const h = createHarness({
    setSpeechEnabled: async () => {
      throw new Error("ipc failed");
    },
  });

  await h.speechToggle.listeners.click();
  assert.equal(h.speechToggle.textContent, "Spoken replies: On");
  assert.equal(h.speechToggle.attributes["aria-pressed"], "true");
  assert.equal(h.speechToggle.disabled, false);
});
