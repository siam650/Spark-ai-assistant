"use strict";

const { CHUNK } = require("./wakeword-detector");
const { FRAME } = require("./speech-detector");

const WAKE_THRESHOLD = 0.3;
const PRE_ROLL_SAMPLES = 7680;
const PRE_ROLL_CHUNKS = 6;
const SKIP_AFTER_WAKE_SAMPLES = 0;
const MAX_BACKLOG_SAMPLES = 48000;
const MAX_RECORD_SAMPLES = 160000;
const FAILURE_RESULT = {
  ok: false,
  heard: "",
  message: "The command could not be completed.",
  timings: { transcribeMs: 0, commandMs: 0 },
};

function createHandsFreeSession({
  wakeDetector,
  speechDetector,
  tracker,
  encodeWav,
  runAudio,
  onState,
  onResult,
  onError,
  wakeThreshold = WAKE_THRESHOLD,
  waitBeforeListening,
}) {
  if (!wakeDetector || typeof wakeDetector.push !== "function" || typeof wakeDetector.reset !== "function") {
    throw new TypeError("wakeDetector must provide push() and reset() methods.");
  }
  if (!speechDetector || typeof speechDetector.push !== "function" || typeof speechDetector.reset !== "function") {
    throw new TypeError("speechDetector must provide push() and reset() methods.");
  }
  if (!tracker || typeof tracker.update !== "function" || typeof tracker.reset !== "function") {
    throw new TypeError("tracker must provide update() and reset() methods.");
  }
  if (typeof encodeWav !== "function") {
    throw new TypeError("encodeWav must be a function.");
  }
  if (typeof runAudio !== "function") {
    throw new TypeError("runAudio must be a function.");
  }
  if (typeof onState !== "function") {
    throw new TypeError("onState must be a function.");
  }
  if (typeof onResult !== "function") {
    throw new TypeError("onResult must be a function.");
  }
  if (typeof onError !== "function") {
    throw new TypeError("onError must be a function.");
  }
  if (waitBeforeListening !== undefined && typeof waitBeforeListening !== "function") {
    throw new TypeError("waitBeforeListening must be a function.");
  }
  if (!Number.isFinite(wakeThreshold)) {
    throw new TypeError("wakeThreshold must be a finite number.");
  }

  let state = "off";
  let pendingSamples = new Float32Array(0);
  let recentWakeChunks = [];
  let recordedFrames = [];
  let recordedSampleCount = 0;
  let skipRemaining = 0;
  let queuedSampleCount = 0;
  const queuedEntries = new Set();
  let queue = Promise.resolve();
  let generation = 0;
  let stopRequested = false;

  function changeState(nextState) {
    if (state === nextState) {
      return;
    }
    state = nextState;
    try {
      onState(state);
    } catch {
      // State observers must not interrupt audio processing.
    }
  }

  function notifyError(error) {
    const reportedError = error instanceof Error ? error : new Error(String(error));
    try {
      onError(reportedError);
    } catch {
      // Error observers must not interrupt recovery.
    }
  }

  function notifyResult(value) {
    try {
      onResult(value);
    } catch {
      // Result observers must not interrupt cleanup.
    }
  }

  function clearBuffers() {
    pendingSamples = new Float32Array(0);
    recentWakeChunks = [];
    recordedFrames = [];
    recordedSampleCount = 0;
    skipRemaining = 0;
  }

  function discardQueuedSamples() {
    for (const entry of queuedEntries) {
      if (entry.counted) {
        queuedSampleCount -= entry.samples.length;
        entry.counted = false;
      }
    }
    queuedEntries.clear();
  }

  async function resetDetectors() {
    const outcomes = await Promise.allSettled([
      Promise.resolve().then(() => wakeDetector.reset()),
      Promise.resolve().then(() => speechDetector.reset()),
      Promise.resolve().then(() => tracker.reset()),
    ]);
    const failed = outcomes.find((outcome) => outcome.status === "rejected");
    if (failed) {
      throw failed.reason;
    }
  }

  async function failSession(error) {
    notifyError(error);
    generation += 1;
    stopRequested = true;
    discardQueuedSamples();
    clearBuffers();
    changeState("off");
    try {
      await resetDetectors();
    } catch (resetError) {
      notifyError(resetError);
    }
  }

  function appendSamples(samples) {
    const combined = new Float32Array(pendingSamples.length + samples.length);
    combined.set(pendingSamples);
    combined.set(samples, pendingSamples.length);
    pendingSamples = combined;
  }

  function prependSamples(samples) {
    const combined = new Float32Array(samples.length + pendingSamples.length);
    combined.set(samples);
    combined.set(pendingSamples, samples.length);
    pendingSamples = combined;
  }

  function buildPreRoll() {
    const sampleCount = recentWakeChunks.reduce((total, chunk) => total + chunk.length, 0);
    const samples = new Float32Array(sampleCount);
    let offset = 0;
    for (const chunk of recentWakeChunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    const trimFromFront = sampleCount % FRAME;
    return samples.slice(trimFromFront);
  }

  function takeSamples(count) {
    const taken = pendingSamples.slice(0, count);
    pendingSamples = pendingSamples.slice(count);
    return taken;
  }

  function appendRecordedFrame(frame) {
    const available = MAX_RECORD_SAMPLES - recordedSampleCount;
    const length = Math.min(frame.length, available);
    if (length <= 0) {
      return;
    }
    recordedFrames.push(length === frame.length ? frame : frame.slice(0, length));
    recordedSampleCount += length;
  }

  async function returnToListening(sessionGeneration) {
    clearBuffers();
    await resetDetectors();
    if (
      generation === sessionGeneration &&
      !stopRequested &&
      state !== "off"
    ) {
      changeState("listening");
    }
  }

  async function finishRecording(reason, sessionGeneration) {
    changeState("processing");

    const recordedSamples = new Float32Array(recordedSampleCount);
    let offset = 0;
    for (const frame of recordedFrames) {
      for (let index = 0; index < frame.length; index += 1) {
        recordedSamples[offset] = frame[index] / 32768;
        offset += 1;
      }
    }

    let result;
    try {
      const wav = encodeWav(recordedSamples);
      result = await runAudio(new Uint8Array(wav));
    } catch {
      result = {
        ok: FAILURE_RESULT.ok,
        heard: FAILURE_RESULT.heard,
        message: FAILURE_RESULT.message,
        timings: { ...FAILURE_RESULT.timings },
      };
    }

    notifyResult({ result, reason });
    clearBuffers();

    if (waitBeforeListening) {
      try {
        await waitBeforeListening();
      } catch {
        // A speech-wait failure must not stop hands-free recovery.
      }
    }

    await resetDetectors();
    if (
      generation === sessionGeneration &&
      !stopRequested &&
      state === "processing"
    ) {
      changeState("listening");
    }
  }

  async function processSamples(samples, sessionGeneration) {
    appendSamples(samples);

    while (generation === sessionGeneration) {
      if (state === "off" || state === "processing") {
        return;
      }

      if (state === "listening") {
        if (pendingSamples.length < CHUNK) {
          return;
        }
        const chunk = takeSamples(CHUNK);
        recentWakeChunks.push(new Float32Array(chunk));
        if (recentWakeChunks.length > PRE_ROLL_CHUNKS) {
          recentWakeChunks.shift();
        }
        const score = await wakeDetector.push(chunk);
        if (generation !== sessionGeneration || state !== "listening") {
          return;
        }
        if (score >= wakeThreshold) {
          changeState("recording");
          prependSamples(buildPreRoll());
          recentWakeChunks = [];
          recordedFrames = [];
          recordedSampleCount = 0;
          skipRemaining = SKIP_AFTER_WAKE_SAMPLES;
          await speechDetector.reset();
          await tracker.reset();
          if (generation !== sessionGeneration || state !== "recording") {
            return;
          }
        }
        continue;
      }

      if (state === "recording") {
        if (skipRemaining > 0) {
          const skipped = Math.min(skipRemaining, pendingSamples.length);
          pendingSamples = pendingSamples.slice(skipped);
          skipRemaining -= skipped;
          if (pendingSamples.length === 0) {
            return;
          }
          continue;
        }

        if (pendingSamples.length < FRAME) {
          return;
        }
        const frame = takeSamples(FRAME);
        const probabilities = await speechDetector.push(frame);
        if (generation !== sessionGeneration || state !== "recording") {
          return;
        }
        if (!Array.isArray(probabilities) || probabilities.length !== 1) {
          throw new Error("speechDetector.push must return exactly one probability.");
        }
        const trackerResult = tracker.update(probabilities[0]);
        appendRecordedFrame(frame);

        if (trackerResult && trackerResult.done) {
          if (trackerResult.reason === "no-speech") {
            await returnToListening(sessionGeneration);
          } else {
            await finishRecording(trackerResult.reason, sessionGeneration);
          }
          return;
        }
      }
    }
  }

  async function start() {
    if (state !== "off") {
      return;
    }

    const sessionGeneration = ++generation;
    stopRequested = false;
    discardQueuedSamples();
    clearBuffers();
    await resetDetectors();
    if (generation === sessionGeneration && !stopRequested && state === "off") {
      changeState("listening");
    }
  }

  async function stop() {
    generation += 1;
    stopRequested = true;
    discardQueuedSamples();
    clearBuffers();
    changeState("off");
    await resetDetectors();
  }

  function pushAudio(samples) {
    if (!(samples instanceof Float32Array)) {
      return Promise.reject(new TypeError("Audio samples must be a Float32Array."));
    }
    if (state === "off" || state === "processing") {
      return Promise.resolve();
    }
    if (queuedSampleCount + samples.length > MAX_BACKLOG_SAMPLES) {
      return Promise.resolve();
    }

    const entry = {
      samples: new Float32Array(samples),
      sessionGeneration: generation,
      counted: true,
    };
    queuedEntries.add(entry);
    queuedSampleCount += entry.samples.length;

    const task = queue.then(async () => {
      if (entry.counted) {
        queuedSampleCount -= entry.samples.length;
        entry.counted = false;
      }
      queuedEntries.delete(entry);
      if (
        generation !== entry.sessionGeneration ||
        state === "off" ||
        state === "processing"
      ) {
        return;
      }
      try {
        await processSamples(entry.samples, entry.sessionGeneration);
      } catch (error) {
        await failSession(error);
      }
    });
    queue = task.catch(async (error) => {
      await failSession(error);
    });
    return queue;
  }

  function getState() {
    return state;
  }

  return { start, stop, pushAudio, getState };
}

module.exports = {
  WAKE_THRESHOLD,
  PRE_ROLL_SAMPLES,
  SKIP_AFTER_WAKE_SAMPLES,
  MAX_BACKLOG_SAMPLES,
  MAX_RECORD_SAMPLES,
  createHandsFreeSession,
};
