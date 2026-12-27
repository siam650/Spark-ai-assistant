"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { CHUNK } = require("../src/core/wakeword-detector");
const { FRAME } = require("../src/core/speech-detector");
const { createEndOfSpeechTracker } = require("../src/core/end-of-speech");
const {
  WAKE_THRESHOLD,
  PRE_ROLL_SAMPLES,
  SKIP_AFTER_WAKE_SAMPLES,
  MAX_BACKLOG_SAMPLES,
  createHandsFreeSession,
} = require("../src/core/handsfree-session");

function deferred() {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function withTimeout(promise, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), 1000);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function makeHarness({
  wakeScores = [0],
  trackerOptions,
  runAudio = async () => ({
    ok: true,
    heard: "hello",
    message: "done",
    timings: { transcribeMs: 1, commandMs: 2 },
  }),
  encodeWav,
  wakePush,
  speechPush,
  onState,
  onResult,
  onError,
} = {}) {
  const calls = {
    wakeChunks: [],
    speechFrames: [],
    runAudio: [],
    encoded: [],
    results: [],
    errors: [],
    states: [],
    resets: { wake: 0, speech: 0, tracker: 0 },
  };
  let scoreIndex = 0;
  const wakeDetector = {
    async push(chunk) {
      calls.wakeChunks.push(new Float32Array(chunk));
      if (wakePush) {
        return wakePush(chunk, calls);
      }
      const score = wakeScores[Math.min(scoreIndex, wakeScores.length - 1)] ?? 0;
      scoreIndex += 1;
      return score;
    },
    async reset() {
      calls.resets.wake += 1;
    },
  };
  const speechDetector = {
    async push(frame) {
      calls.speechFrames.push(new Float32Array(frame));
      if (speechPush) {
        return speechPush(frame, calls);
      }
      return [frame.some((sample) => sample >= 1000) ? 0.9 : 0.1];
    },
    async reset() {
      calls.resets.speech += 1;
    },
  };
  const tracker = createEndOfSpeechTracker(trackerOptions);
  const trackerReset = tracker.reset.bind(tracker);
  tracker.reset = () => {
    calls.resets.tracker += 1;
    trackerReset();
  };
  const session = createHandsFreeSession({
    wakeDetector,
    speechDetector,
    tracker,
    encodeWav: (samples) => {
      calls.encoded.push(new Float32Array(samples));
      return encodeWav ? encodeWav(samples) : new Uint8Array([10, 20]).buffer;
    },
    runAudio: async (audio) => {
      calls.runAudio.push(new Uint8Array(audio));
      return runAudio(audio);
    },
    onState: (state) => {
      calls.states.push(state);
      if (onState) {
        onState(state);
      }
    },
    onResult: (result) => {
      calls.results.push(result);
      if (onResult) {
        onResult(result);
      }
    },
    onError: (error) => {
      calls.errors.push(error);
      if (onError) {
        onError(error);
      }
    },
  });

  return { session, calls, wakeDetector, speechDetector, tracker };
}

function makeRecording() {
  const frameCount = Math.round(0.8 / 0.03);
  const samples = new Float32Array((frameCount + 1) * FRAME);
  samples[0] = 1000;
  return samples;
}

function makeSessionAudio(recording = makeRecording()) {
  const recordingStart = CHUNK % FRAME;
  const audio = new Float32Array(recordingStart + recording.length);
  audio.set(recording, recordingStart);
  return audio;
}

async function sendInChunks(session, samples, chunkSize = CHUNK) {
  for (let start = 0; start < samples.length; start += chunkSize) {
    await session.pushAudio(samples.subarray(start, start + chunkSize));
  }
}

test("starts off, ignores audio while off, then starts listening", async () => {
  const { session, calls } = makeHarness();
  assert.equal(session.getState(), "off");
  await session.pushAudio(new Float32Array(CHUNK));
  assert.equal(calls.wakeChunks.length, 0);

  await session.start();
  assert.equal(session.getState(), "listening");
  assert.deepEqual(calls.states, ["listening"]);
});

test("wake threshold is inclusive and a score just below it does not trigger", async () => {
  const below = makeHarness({ wakeScores: [WAKE_THRESHOLD - 0.001] });
  await below.session.start();
  await below.session.pushAudio(new Float32Array(CHUNK));
  assert.equal(below.session.getState(), "listening");
  assert.deepEqual(below.calls.states, ["listening"]);

  const exact = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await exact.session.start();
  await exact.session.pushAudio(new Float32Array(CHUNK));
  assert.equal(exact.session.getState(), "recording");
  assert.deepEqual(exact.calls.states, ["listening", "recording"]);
});

test("wake trigger records the frame-aligned pre-roll without skipping post-wake samples", async () => {
  const { session, calls } = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await session.start();

  await session.pushAudio(new Float32Array(CHUNK).fill(1000));
  await session.pushAudio(new Float32Array(FRAME).fill(2000));

  assert.equal(SKIP_AFTER_WAKE_SAMPLES, 0);
  assert.equal(session.getState(), "recording");
  assert.deepEqual(calls.states, ["listening", "recording"]);
  assert.equal(calls.wakeChunks.length, 1);
  assert.equal(calls.speechFrames.length, Math.floor(CHUNK / FRAME) + 1);
  assert.equal(calls.speechFrames[0][0], 1000);
  assert.equal(calls.speechFrames[calls.speechFrames.length - 1][0], 2000);
});

test("odd push sizes and one large push record the same audio", async () => {
  const large = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await large.session.start();
  await large.session.pushAudio(makeSessionAudio());

  const odd = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await odd.session.start();
  const audio = makeSessionAudio();
  let offset = 0;
  for (const size of [100, 777, 1500]) {
    await odd.session.pushAudio(audio.subarray(offset, offset + size));
    offset += size;
  }
  await odd.session.pushAudio(audio.subarray(offset));

  assert.equal(large.calls.encoded.length, 1);
  assert.equal(odd.calls.encoded.length, 1);
  assert.equal(large.calls.encoded[0].length, odd.calls.encoded[0].length);
  assert.deepEqual(large.calls.encoded[0], odd.calls.encoded[0]);
});

test("end-of-speech encodes scaled samples, runs audio, reports result, resets and listens", async () => {
  const result = { ok: true, heard: "hello", message: "ok", timings: {} };
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    runAudio: async () => result,
  });
  await session.start();
  const initialResets = { ...calls.resets };

  await session.pushAudio(makeSessionAudio());

  assert.equal(calls.runAudio.length, 1);
  assert.ok(calls.runAudio[0] instanceof Uint8Array);
  assert.equal(calls.encoded[0][0], 1000 / 32768);
  assert.deepEqual(calls.results, [{ result, reason: "end-of-speech" }]);
  assert.equal(session.getState(), "listening");
  assert.ok(calls.resets.wake > initialResets.wake);
  assert.ok(calls.resets.speech > initialResets.speech);
  assert.ok(calls.resets.tracker > initialResets.tracker);
});

test("maximum length also processes the recording", async () => {
  const { session, calls } = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await session.start();

  const recording = new Float32Array(Math.round(10 / 0.03) * FRAME);
  for (let offset = 0; offset < recording.length; offset += FRAME) {
    recording[offset] = 1000;
  }
  await sendInChunks(session, makeSessionAudio(recording));

  assert.equal(calls.runAudio.length, 1);
  assert.deepEqual(calls.results.map(({ reason }) => reason), ["max-length"]);
});

test("no-speech resets to listening without running audio or reporting a result", async () => {
  const { session, calls } = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await session.start();
  const resetsBefore = { ...calls.resets };

  const silence = new Float32Array(Math.round(4 / 0.03) * FRAME);
  await sendInChunks(session, makeSessionAudio(silence));

  assert.equal(calls.runAudio.length, 0);
  assert.equal(calls.results.length, 0);
  assert.equal(session.getState(), "listening");
  assert.ok(calls.resets.wake > resetsBefore.wake);
  assert.ok(calls.resets.speech > resetsBefore.speech);
  assert.ok(calls.resets.tracker > resetsBefore.tracker);
});

test("audio pushed during processing is ignored", async () => {
  const started = deferred();
  const finishRunAudio = deferred();
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    runAudio: async () => {
      started.resolve();
      return finishRunAudio.promise;
    },
  });
  await session.start();

  const inFlight = session.pushAudio(makeSessionAudio());
  await withTimeout(started.promise, "runAudio start");
  assert.equal(session.getState(), "processing");
  const wakeCalls = calls.wakeChunks.length;
  await session.pushAudio(new Float32Array(CHUNK));
  assert.equal(calls.wakeChunks.length, wakeCalls);

  finishRunAudio.resolve({ ok: true, heard: "hello", message: "ok", timings: {} });
  await withTimeout(inFlight, "runAudio completion");
});

test("a runAudio error reports a failure result and resumes listening", async () => {
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    runAudio: async () => {
      throw new Error("unavailable");
    },
  });
  await session.start();
  await session.pushAudio(makeSessionAudio());

  assert.deepEqual(calls.results, [{
    result: {
      ok: false,
      heard: "",
      message: "The command could not be completed.",
      timings: { transcribeMs: 0, commandMs: 0 },
    },
    reason: "end-of-speech",
  }]);
  assert.equal(session.getState(), "listening");
});

test("stop during recording discards audio and turns the session off", async () => {
  const { session, calls } = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await session.start();
  await session.pushAudio(new Float32Array(CHUNK));
  await session.pushAudio(new Float32Array(SKIP_AFTER_WAKE_SAMPLES));
  await session.pushAudio(new Float32Array(FRAME).fill(1000));

  await session.stop();
  await session.pushAudio(new Float32Array(CHUNK));

  assert.equal(session.getState(), "off");
  assert.equal(calls.encoded.length, 0);
  assert.equal(calls.runAudio.length, 0);
  assert.equal(calls.wakeChunks.length, 1);
});

test("stop during processing keeps the session off and still reports the result", async () => {
  const started = deferred();
  const finishRunAudio = deferred();
  const result = { ok: true, heard: "done", message: "ok", timings: {} };
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    runAudio: async () => {
      started.resolve();
      return finishRunAudio.promise;
    },
  });
  await session.start();

  const inFlight = session.pushAudio(makeSessionAudio());
  await withTimeout(started.promise, "runAudio start");
  await session.stop();
  assert.equal(session.getState(), "off");
  const stoppedResets = { ...calls.resets };

  finishRunAudio.resolve(result);
  await withTimeout(inFlight, "runAudio completion");

  assert.equal(session.getState(), "off");
  assert.deepEqual(calls.results, [{ result, reason: "end-of-speech" }]);
  assert.ok(calls.resets.wake > stoppedResets.wake);
  assert.ok(calls.resets.speech > stoppedResets.speech);
  assert.ok(calls.resets.tracker > stoppedResets.tracker);
});

test("detector errors are reported and turn the session off without rejecting", async () => {
  const failure = new Error("wake failed");
  const { session, calls } = makeHarness({
    wakePush: async () => {
      throw failure;
    },
  });
  await session.start();

  await assert.doesNotReject(session.pushAudio(new Float32Array(CHUNK)));
  assert.equal(calls.errors[0], failure);
  assert.equal(session.getState(), "off");
  assert.deepEqual(calls.states, ["listening", "off"]);
});

test("concurrent push calls stay sequential and preserve call order", async () => {
  const firstStarted = deferred();
  const releaseFirst = deferred();
  let active = 0;
  let maxActive = 0;
  const { session, calls } = makeHarness({
    wakePush: async (chunk) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (calls.wakeChunks.length === 1) {
        firstStarted.resolve();
        await withTimeout(releaseFirst.promise, "first wake release");
      }
      active -= 1;
      return 0;
    },
  });
  await session.start();

  const first = new Float32Array(CHUNK).fill(1);
  const second = new Float32Array(CHUNK).fill(2);
  const firstPush = session.pushAudio(first);
  const secondPush = session.pushAudio(second);
  await withTimeout(firstStarted.promise, "first wake start");
  assert.equal(calls.wakeChunks.length, 1);
  releaseFirst.resolve();
  await withTimeout(Promise.all([firstPush, secondPush]), "sequential pushes");

  assert.equal(maxActive, 1);
  assert.equal(calls.wakeChunks.length, 2);
  assert.equal(calls.wakeChunks[0][0], 1);
  assert.equal(calls.wakeChunks[1][0], 2);
});

test("drops new samples that would exceed the queued audio backlog", async () => {
  const firstStarted = deferred();
  const releaseFirst = deferred();
  const seenFirstSamples = [];
  let pushCount = 0;
  const { session } = makeHarness({
    wakePush: async (chunk) => {
      seenFirstSamples.push(chunk[0]);
      pushCount += 1;
      if (pushCount === 1) {
        firstStarted.resolve();
        await withTimeout(releaseFirst.promise, "first backlog release");
      }
      return 0;
    },
  });
  await session.start();

  const firstPush = session.pushAudio(new Float32Array(CHUNK).fill(1));
  await withTimeout(firstStarted.promise, "first backlog start");
  const backlogPush = session.pushAudio(new Float32Array(MAX_BACKLOG_SAMPLES).fill(2));
  await session.pushAudio(new Float32Array(1).fill(3));
  releaseFirst.resolve();
  await withTimeout(Promise.all([firstPush, backlogPush]), "backlog pushes");

  assert.ok(seenFirstSamples.includes(2));
  assert.equal(seenFirstSamples.includes(3), false);
});

test("rejects non-Float32Array audio and invalid constructor collaborators", async () => {
  const { session } = makeHarness();
  await assert.rejects(session.pushAudio([1, 2]), /Float32Array/);

  const valid = makeHarness();
  const base = {
    wakeDetector: valid.wakeDetector,
    speechDetector: valid.speechDetector,
    tracker: valid.tracker,
    encodeWav: () => new ArrayBuffer(0),
    runAudio: async () => ({}),
    onState() {},
    onResult() {},
    onError() {},
  };
  assert.throws(
    () => createHandsFreeSession({ ...base, wakeDetector: {} }),
    /wakeDetector must provide push\(\) and reset\(\)/,
  );
  assert.throws(
    () => createHandsFreeSession({ ...base, encodeWav: null }),
    /encodeWav must be a function/,
  );
  assert.throws(
    () => createHandsFreeSession({ ...base, onResult: null }),
    /onResult must be a function/,
  );
});

function makeWaitHarness({ waitBeforeListening, onResult } = {}) {
  const calls = {
    wakeChunks: [],
    results: [],
    events: [],
    resets: { wake: 0, speech: 0, tracker: 0 },
    resetsAtWait: null,
  };
  const wakeDetector = {
    async push(chunk) {
      calls.wakeChunks.push(new Float32Array(chunk));
      return WAKE_THRESHOLD;
    },
    async reset() {
      calls.resets.wake += 1;
    },
  };
  const speechDetector = {
    async push(frame) {
      return [frame.some((sample) => sample >= 1000) ? 0.9 : 0.1];
    },
    async reset() {
      calls.resets.speech += 1;
    },
  };
  const tracker = createEndOfSpeechTracker();
  const resetTracker = tracker.reset.bind(tracker);
  tracker.reset = () => {
    calls.resets.tracker += 1;
    resetTracker();
  };
  const session = createHandsFreeSession({
    wakeDetector,
    speechDetector,
    tracker,
    encodeWav: () => new Uint8Array([10, 20]).buffer,
    runAudio: async () => ({
      ok: true,
      heard: "hello",
      message: "done",
      timings: {},
    }),
    onState() {},
    onResult(value) {
      calls.results.push(value);
      calls.events.push("result");
      if (onResult) {
        onResult(value);
      }
    },
    onError() {},
    waitBeforeListening: waitBeforeListening
      ? () => {
          calls.events.push("wait");
          calls.resetsAtWait = { ...calls.resets };
          return waitBeforeListening();
        }
      : undefined,
  });
  return { session, calls };
}

test("waits after reporting a result and before resetting detectors or listening", async () => {
  const started = deferred();
  const release = deferred();
  const { session, calls } = makeWaitHarness({
    waitBeforeListening: () => {
      started.resolve();
      return release.promise;
    },
  });
  await session.start();

  const processing = session.pushAudio(makeSessionAudio());
  await withTimeout(started.promise, "speech wait start");
  assert.deepEqual(calls.events, ["result", "wait"]);
  assert.equal(session.getState(), "processing");
  assert.deepEqual(calls.results.map(({ reason }) => reason), ["end-of-speech"]);

  const wakeCount = calls.wakeChunks.length;
  await session.pushAudio(new Float32Array(CHUNK));
  assert.equal(calls.wakeChunks.length, wakeCount);
  assert.equal(session.getState(), "processing");

  release.resolve();
  await withTimeout(processing, "speech wait completion");
  assert.equal(session.getState(), "listening");
  assert.ok(calls.resets.wake > calls.resetsAtWait.wake);
  assert.ok(calls.resets.speech > calls.resetsAtWait.speech);
  assert.ok(calls.resets.tracker > calls.resetsAtWait.tracker);
});

test("a throwing or rejecting wait hook still returns the session to listening", async () => {
  for (const waitBeforeListening of [
    () => {
      throw new Error("sync wait failure");
    },
    async () => {
      throw new Error("async wait failure");
    },
  ]) {
    const { session, calls } = makeWaitHarness({ waitBeforeListening });
    await session.start();
    await session.pushAudio(makeSessionAudio());
    assert.equal(session.getState(), "listening");
    assert.equal(calls.results.length, 1);
  }
});

test("stop during the wait leaves the session off and does not repeat the result", async () => {
  const started = deferred();
  const release = deferred();
  const { session, calls } = makeWaitHarness({
    waitBeforeListening: () => {
      started.resolve();
      return release.promise;
    },
  });
  await session.start();

  const processing = session.pushAudio(makeSessionAudio());
  await withTimeout(started.promise, "speech wait start");
  await session.stop();
  assert.equal(session.getState(), "off");

  release.resolve();
  await withTimeout(processing, "recording completion");
  assert.equal(session.getState(), "off");
  assert.equal(calls.results.length, 1);
});

test("without a wait hook, processing returns to listening as before", async () => {
  const { session, calls } = makeHarness({ wakeScores: [WAKE_THRESHOLD] });
  await session.start();
  await session.pushAudio(makeSessionAudio());
  assert.equal(session.getState(), "listening");
  assert.equal(calls.results.length, 1);
});

test("rejects a non-function waitBeforeListening option", () => {
  const valid = makeHarness();
  const base = {
    wakeDetector: valid.wakeDetector,
    speechDetector: valid.speechDetector,
    tracker: valid.tracker,
    encodeWav: () => new ArrayBuffer(0),
    runAudio: async () => ({}),
    onState() {},
    onResult() {},
    onError() {},
  };
  assert.throws(
    () => createHandsFreeSession({ ...base, waitBeforeListening: true }),
    /waitBeforeListening must be a function/,
  );
});

test("records the last six wake chunks in order as pre-roll", async () => {
  assert.equal(CHUNK * 6, PRE_ROLL_SAMPLES);
  const { session, calls } = makeHarness({
    wakeScores: [0, 0, 0, 0, 0, WAKE_THRESHOLD],
    trackerOptions: {
      endSilenceSec: 0.06,
      noSpeechTimeoutSec: 0.3,
      maxSec: 1,
      frameSec: 0.03,
    },
    speechPush: (frame) => [frame[0] > 0 ? 0.9 : 0.1],
  });
  await session.start();

  const expectedPreRoll = new Float32Array(PRE_ROLL_SAMPLES);
  for (let chunkIndex = 0; chunkIndex < 6; chunkIndex += 1) {
    const chunk = new Float32Array(CHUNK).fill((chunkIndex + 1) * 1000);
    expectedPreRoll.set(chunk, chunkIndex * CHUNK);
    await session.pushAudio(chunk);
  }

  assert.equal(session.getState(), "recording");
  assert.equal(calls.speechFrames.length, PRE_ROLL_SAMPLES / FRAME);
  await session.pushAudio(new Float32Array(FRAME * 2));
  assert.equal(calls.results.length, 1);

  const expected = new Float32Array(PRE_ROLL_SAMPLES + FRAME * 2);
  expected.set(expectedPreRoll);
  for (let index = 0; index < PRE_ROLL_SAMPLES; index += 1) {
    expected[index] /= 32768;
  }
  assert.deepEqual(calls.encoded[0], expected);
});

test("uses available pre-roll and trims its front to a frame boundary", async () => {
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    trackerOptions: {
      endSilenceSec: 0.06,
      noSpeechTimeoutSec: 0.3,
      maxSec: 1,
      frameSec: 0.03,
    },
    speechPush: (frame) => [frame[0] > 0 ? 0.9 : 0.1],
  });
  await session.start();

  const triggerChunk = Float32Array.from({ length: CHUNK }, (_, index) => index + 1);
  const trimFromFront = CHUNK % FRAME;
  await session.pushAudio(triggerChunk);
  assert.equal(calls.speechFrames.length, Math.floor(CHUNK / FRAME));
  await session.pushAudio(new Float32Array(FRAME * 2));

  const expectedLength = CHUNK - trimFromFront + FRAME * 2;
  assert.equal(calls.encoded[0].length, expectedLength);
  assert.equal(calls.encoded[0][0], (trimFromFront + 1) / 32768);
  assert.equal(calls.encoded[0][CHUNK - trimFromFront], 0);
});

test("clears pre-roll after a recording and after stop", async () => {
  const options = {
    trackerOptions: {
      endSilenceSec: 0.06,
      noSpeechTimeoutSec: 0.3,
      maxSec: 1,
      frameSec: 0.03,
    },
    speechPush: (frame) => [frame[0] > 0 ? 0.9 : 0.1],
  };
  const afterRecording = makeHarness({ ...options, wakeScores: [WAKE_THRESHOLD, WAKE_THRESHOLD] });
  await afterRecording.session.start();
  await afterRecording.session.pushAudio(new Float32Array(CHUNK).fill(1000));
  await afterRecording.session.pushAudio(new Float32Array(FRAME * 2));
  assert.equal(afterRecording.session.getState(), "listening");

  await afterRecording.session.pushAudio(new Float32Array(CHUNK).fill(2000));
  await afterRecording.session.pushAudio(new Float32Array(FRAME * 2));
  assert.equal(afterRecording.calls.encoded.length, 2);
  assert.equal(afterRecording.calls.encoded[1][0], 2000 / 32768);
  assert.equal(
    afterRecording.calls.encoded[1].length,
    CHUNK - (CHUNK % FRAME) + FRAME * 2,
  );

  const afterStop = makeHarness({ ...options, wakeScores: [0, WAKE_THRESHOLD] });
  await afterStop.session.start();
  await afterStop.session.pushAudio(new Float32Array(CHUNK).fill(1111));
  await afterStop.session.stop();
  await afterStop.session.start();
  await afterStop.session.pushAudio(new Float32Array(CHUNK).fill(2222));
  await afterStop.session.pushAudio(new Float32Array(FRAME * 2));
  assert.equal(afterStop.calls.encoded.length, 1);
  assert.equal(afterStop.calls.encoded[0][0], 2222 / 32768);
});

test("a recording that starts with pre-roll still ends on end-of-speech", async () => {
  const { session, calls } = makeHarness({
    wakeScores: [WAKE_THRESHOLD],
    trackerOptions: {
      endSilenceSec: 0.06,
      noSpeechTimeoutSec: 0.3,
      maxSec: 1,
      frameSec: 0.03,
    },
    speechPush: (frame) => [frame[0] > 0 ? 0.9 : 0.1],
  });
  await session.start();

  await session.pushAudio(new Float32Array(CHUNK).fill(1000));
  assert.equal(session.getState(), "recording");
  await session.pushAudio(new Float32Array(FRAME * 2));
  assert.deepEqual(calls.results.map(({ reason }) => reason), ["end-of-speech"]);
  assert.equal(session.getState(), "listening");
});
