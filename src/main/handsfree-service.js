"use strict";

const { createHandsFreeSession } = require("../core/handsfree-session");
const { createWakeWordDetector } = require("../core/wakeword-detector");
const { createSpeechDetector } = require("../core/speech-detector");
const { createEndOfSpeechTracker } = require("../core/end-of-speech");

const MODEL_FAILURE = "Hands-free models could not be loaded.";
const INTERNAL_FAILURE = "Hands-free stopped because of an internal error.";

function createHandsFreeService({
  loadRunners,
  runAudio,
  encodeWav,
  sendState,
  logError = () => {},
  waitBeforeListening,
}) {
  if (typeof loadRunners !== "function") {
    throw new TypeError("loadRunners must be a function.");
  }
  if (typeof runAudio !== "function") {
    throw new TypeError("runAudio must be a function.");
  }
  if (typeof encodeWav !== "function") {
    throw new TypeError("encodeWav must be a function.");
  }
  if (typeof sendState !== "function") {
    throw new TypeError("sendState must be a function.");
  }
  if (typeof logError !== "function") {
    throw new TypeError("logError must be a function.");
  }
  if (waitBeforeListening !== undefined && typeof waitBeforeListening !== "function") {
    throw new TypeError("waitBeforeListening must be a function.");
  }

  let runners = null;
  let session = null;
  let enabled = false;
  let settingsQueue = Promise.resolve();
  const audioOperations = new Set();

  function currentState() {
    return session ? session.getState() : "off";
  }

  function safeLogError(error) {
    try {
      logError(error);
    } catch {
      // Logging must not interrupt service recovery.
    }
  }

  function safeSendState(payload) {
    try {
      sendState(payload);
    } catch {
      // State delivery may fail after the window closes.
    }
  }

  function buildSession(loadedRunners) {
    if (
      !loadedRunners ||
      !loadedRunners.wake ||
      typeof loadedRunners.wake.runMel !== "function" ||
      typeof loadedRunners.wake.runEmbedding !== "function" ||
      typeof loadedRunners.wake.runWake !== "function" ||
      typeof loadedRunners.wake.dispose !== "function" ||
      !loadedRunners.speech ||
      typeof loadedRunners.speech.runVad !== "function" ||
      typeof loadedRunners.speech.dispose !== "function"
    ) {
      throw new TypeError("loadRunners must provide wake and speech runners.");
    }

    return createHandsFreeSession({
      wakeDetector: createWakeWordDetector(loadedRunners.wake),
      speechDetector: createSpeechDetector({ runVad: loadedRunners.speech.runVad }),
      tracker: createEndOfSpeechTracker({ minSpeechFrames: 6 }),
      encodeWav,
      runAudio,
      waitBeforeListening,
      onState: (state) => safeSendState({ state }),
      onResult: ({ result, reason }) => {
        const rawTimings =
          result && result.timings && typeof result.timings === "object"
            ? result.timings
            : {};
        const transcribeMs =
          typeof rawTimings.transcribeMs === "number" &&
          Number.isFinite(rawTimings.transcribeMs) &&
          rawTimings.transcribeMs >= 0
            ? Math.round(rawTimings.transcribeMs)
            : 0;
        const commandMs =
          typeof rawTimings.commandMs === "number" &&
          Number.isFinite(rawTimings.commandMs) &&
          rawTimings.commandMs >= 0
            ? Math.round(rawTimings.commandMs)
            : 0;
        const safeResult = {
          ok: Boolean(result && typeof result.ok === "boolean" && result.ok),
          heard:
            result && typeof result.heard === "string"
              ? result.heard.slice(0, 500)
              : "",
          message:
            result && typeof result.message === "string"
              ? result.message.slice(0, 500)
              : "",
          timings: { transcribeMs, commandMs },
        };
        safeSendState({
          state: currentState(),
          reason,
          result: safeResult,
        });
      },
      onError: (error) => {
        enabled = false;
        safeLogError(error);
        safeSendState({ state: "off", error: INTERNAL_FAILURE });
      },
    });
  }

  async function applyEnabled(value) {
    if (typeof value !== "boolean") {
      return { ok: false, state: currentState(), message: "Invalid request." };
    }

    if (value) {
      try {
        if (!session) {
          const loadedRunners = runners || (await loadRunners());
          const loadedSession = buildSession(loadedRunners);
          runners = loadedRunners;
          session = loadedSession;
        }
      } catch (error) {
        enabled = false;
        safeLogError(error);
        safeSendState({ state: "off", error: MODEL_FAILURE });
        return { ok: false, state: "off" };
      }

      try {
        await session.start();
        enabled = true;
        return { ok: true, state: currentState() };
      } catch (error) {
        enabled = false;
        safeLogError(error);
        safeSendState({ state: "off", error: INTERNAL_FAILURE });
        return { ok: false, state: currentState() };
      }
    }

    enabled = false;
    try {
      if (session) {
        await session.stop();
      }
      return { ok: true, state: currentState() };
    } catch (error) {
      safeLogError(error);
      safeSendState({ state: "off", error: INTERNAL_FAILURE });
      return { ok: false, state: currentState() };
    }
  }

  function setEnabled(value) {
    const operation = settingsQueue.then(() => applyEnabled(value));
    settingsQueue = operation.catch(() => {});
    return operation;
  }

  function handleAudio(data) {
    if (!enabled || !session) {
      return Promise.resolve();
    }

    const isArrayBuffer = data instanceof ArrayBuffer;
    if (!isArrayBuffer && !(data instanceof Uint8Array)) {
      return Promise.resolve();
    }

    const bytes = isArrayBuffer ? new Uint8Array(data) : data;
    if (bytes.byteLength === 0 || bytes.byteLength % 2 !== 0 || bytes.byteLength > 32768) {
      return Promise.resolve();
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const samples = new Float32Array(bytes.byteLength / 2);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = view.getInt16(index * 2, true);
    }

    let operation;
    try {
      operation = Promise.resolve(session.pushAudio(samples)).catch(() => {});
    } catch {
      return Promise.resolve();
    }
    audioOperations.add(operation);
    operation.then(() => audioOperations.delete(operation));
    return operation;
  }

  async function dispose() {
    await settingsQueue.catch(() => {});
    enabled = false;

    if (session) {
      try {
        await session.stop();
      } catch (error) {
        safeLogError(error);
      }
    }

    await Promise.all(Array.from(audioOperations));
    const loadedRunners = runners;
    session = null;
    runners = null;
    if (!loadedRunners) {
      return;
    }

    for (const runner of [loadedRunners.wake, loadedRunners.speech]) {
      try {
        await runner.dispose();
      } catch (error) {
        safeLogError(error);
      }
    }
  }

  return {
    handleAudio,
    setEnabled,
    getState: currentState,
    dispose,
  };
}

module.exports = { createHandsFreeService };
