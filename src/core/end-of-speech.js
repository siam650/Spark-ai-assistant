"use strict";

const SPEECH_THRESHOLD = 0.5;
const END_SILENCE_SEC = 0.55;
const NO_SPEECH_TIMEOUT_SEC = 4;
const MAX_SEC = 10;
const FRAME_SEC = 0.03;

function createEndOfSpeechTracker({
  threshold = SPEECH_THRESHOLD,
  endSilenceSec = END_SILENCE_SEC,
  noSpeechTimeoutSec = NO_SPEECH_TIMEOUT_SEC,
  maxSec = MAX_SEC,
  frameSec = FRAME_SEC,
  minSpeechFrames = 1,
} = {}) {
  if (!Number.isInteger(minSpeechFrames) || minSpeechFrames < 1) {
    throw new TypeError("minSpeechFrames must be an integer greater than or equal to 1.");
  }

  const endSilenceFrames = Math.round(endSilenceSec / frameSec);
  const noSpeechFrames = Math.round(noSpeechTimeoutSec / frameSec);
  const maxFrames = Math.round(maxSec / frameSec);

  let frames = 0;
  let silentFrames = 0;
  let consecutiveSpeechFrames = 0;
  let speechStarted = false;
  let result = null;

  function update(probability) {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw new RangeError("Speech probability must be a finite number in [0, 1].");
    }
    if (result) {
      return result;
    }

    frames += 1;
    if (!speechStarted) {
      if (probability >= threshold) {
        consecutiveSpeechFrames += 1;
        if (consecutiveSpeechFrames >= minSpeechFrames) {
          speechStarted = true;
          silentFrames = 0;
        }
      } else {
        consecutiveSpeechFrames = 0;
      }
    } else if (probability >= threshold) {
      silentFrames = 0;
    } else {
      silentFrames += 1;
    }

    const elapsedSec = frames * frameSec;
    if (speechStarted && silentFrames >= endSilenceFrames) {
      result = { done: true, reason: "end-of-speech", elapsedSec };
    } else if (frames >= maxFrames) {
      result = { done: true, reason: "max-length", elapsedSec };
    } else if (!speechStarted && frames >= noSpeechFrames) {
      result = { done: true, reason: "no-speech", elapsedSec };
    }

    return result;
  }

  function reset() {
    frames = 0;
    silentFrames = 0;
    consecutiveSpeechFrames = 0;
    speechStarted = false;
    result = null;
  }

  return { update, reset };
}

module.exports = {
  SPEECH_THRESHOLD,
  END_SILENCE_SEC,
  NO_SPEECH_TIMEOUT_SEC,
  MAX_SEC,
  FRAME_SEC,
  createEndOfSpeechTracker,
};
