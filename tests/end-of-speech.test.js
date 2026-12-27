"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SPEECH_THRESHOLD,
  END_SILENCE_SEC,
  NO_SPEECH_TIMEOUT_SEC,
  MAX_SEC,
  FRAME_SEC,
  createEndOfSpeechTracker,
} = require("../src/core/end-of-speech");

function updateFrames(tracker, probability, count) {
  let result = null;
  for (let index = 0; index < count; index += 1) {
    result = tracker.update(probability);
  }
  return result;
}

test("stops at the exact no-speech timeout frame", () => {
  const tracker = createEndOfSpeechTracker();
  const frames = Math.round(NO_SPEECH_TIMEOUT_SEC / FRAME_SEC);

  assert.equal(updateFrames(tracker, 0, frames - 1), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "no-speech",
    elapsedSec: frames * FRAME_SEC,
  });
});

test("stops after the configured number of silent frames following speech", () => {
  const tracker = createEndOfSpeechTracker();
  const silenceFrames = Math.round(END_SILENCE_SEC / FRAME_SEC);

  assert.equal(tracker.update(SPEECH_THRESHOLD), null);
  assert.equal(updateFrames(tracker, 0, silenceFrames - 1), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "end-of-speech",
    elapsedSec: (silenceFrames + 1) * FRAME_SEC,
  });
});

test("resumes speech after shorter silence without ending the utterance", () => {
  const tracker = createEndOfSpeechTracker();
  const silenceFrames = Math.round(END_SILENCE_SEC / FRAME_SEC);

  tracker.update(0.8);
  updateFrames(tracker, 0, silenceFrames - 1);
  assert.equal(tracker.update(0.9), null);
  assert.equal(updateFrames(tracker, 0, silenceFrames - 1), null);
});

test("continuous speech stops at the maximum frame count", () => {
  const tracker = createEndOfSpeechTracker();
  const maxFrames = Math.round(MAX_SEC / FRAME_SEC);

  assert.equal(updateFrames(tracker, 1, maxFrames - 1), null);
  assert.deepEqual(tracker.update(1), {
    done: true,
    reason: "max-length",
    elapsedSec: maxFrames * FRAME_SEC,
  });
});

test("keeps a stop result sticky until reset", () => {
  const tracker = createEndOfSpeechTracker({ noSpeechTimeoutSec: 0.06 });
  tracker.update(0);
  const result = tracker.update(0);

  assert.deepEqual(tracker.update(1), result);
  tracker.reset();
  assert.equal(tracker.update(1), null);
});

test("reset clears elapsed time and speech state", () => {
  const tracker = createEndOfSpeechTracker({ noSpeechTimeoutSec: 0.06 });
  tracker.update(0);
  tracker.reset();

  assert.equal(tracker.update(0.8), null);
  assert.equal(tracker.update(0), null);
});

test("rejects probabilities outside the finite [0, 1] range", () => {
  const tracker = createEndOfSpeechTracker();

  for (const probability of [NaN, Infinity, -Infinity, -0.01, 1.01]) {
    assert.throws(() => tracker.update(probability), /finite number in \[0, 1\]/);
  }
});

test("options override thresholds and frame durations", () => {
  const tracker = createEndOfSpeechTracker({
    threshold: 0.7,
    endSilenceSec: 0.06,
    noSpeechTimeoutSec: 0.12,
    maxSec: 0.15,
    frameSec: 0.03,
  });

  assert.equal(tracker.update(0.69), null);
  assert.equal(tracker.update(0.7), null);
  assert.equal(tracker.update(0), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "end-of-speech",
    elapsedSec: 0.12,
  });
});

test("the default minimum speech run preserves one-frame speech detection", () => {
  const tracker = createEndOfSpeechTracker({ endSilenceSec: 0.06, frameSec: 0.03 });

  assert.equal(tracker.update(SPEECH_THRESHOLD), null);
  assert.equal(tracker.update(0), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "end-of-speech",
    elapsedSec: 0.09,
  });
});

test("short speech blips do not start speech and no-speech timeout still fires", () => {
  const tracker = createEndOfSpeechTracker({
    minSpeechFrames: 3,
    endSilenceSec: 0.06,
    noSpeechTimeoutSec: 0.15,
    maxSec: 1,
    frameSec: 0.03,
  });

  assert.equal(tracker.update(0.9), null);
  assert.equal(tracker.update(0.9), null);
  assert.equal(tracker.update(0), null);
  assert.equal(tracker.update(0), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "no-speech",
    elapsedSec: 0.15,
  });
});

test("exactly the configured consecutive speech frames start speech", () => {
  const tracker = createEndOfSpeechTracker({
    minSpeechFrames: 3,
    endSilenceSec: 0.06,
    frameSec: 0.03,
  });

  assert.equal(updateFrames(tracker, SPEECH_THRESHOLD, 3), null);
  assert.equal(tracker.update(0), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "end-of-speech",
    elapsedSec: 0.15,
  });
});

test("a below-threshold frame resets the consecutive speech count", () => {
  const tracker = createEndOfSpeechTracker({
    minSpeechFrames: 3,
    endSilenceSec: 0.06,
    noSpeechTimeoutSec: 0.6,
    maxSec: 1,
    frameSec: 0.03,
  });

  updateFrames(tracker, 0.9, 2);
  assert.equal(tracker.update(0), null);
  updateFrames(tracker, 0.9, 2);
  assert.equal(tracker.update(0), null);
  assert.equal(tracker.update(0), null);
  assert.equal(tracker.update(0.9), null);
  assert.equal(tracker.update(0.9), null);
  assert.equal(tracker.update(0.9), null);
  assert.equal(tracker.update(0), null);
  assert.deepEqual(tracker.update(0), {
    done: true,
    reason: "end-of-speech",
    elapsedSec: 0.36,
  });
});

test("validates minSpeechFrames", () => {
  for (const minSpeechFrames of [0, -1, 1.5, NaN, Infinity, "2", null]) {
    assert.throws(
      () => createEndOfSpeechTracker({ minSpeechFrames }),
      /minSpeechFrames must be an integer/,
    );
  }
});
