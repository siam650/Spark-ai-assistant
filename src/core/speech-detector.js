"use strict";

const FRAME = 480;
const STATE_SIZE = 2 * 1 * 64;

function createSpeechDetector({ runVad }) {
  if (typeof runVad !== "function") {
    throw new TypeError("runVad must be a function.");
  }

  let leftover = new Float32Array(0);
  let h = new Float32Array(STATE_SIZE);
  let c = new Float32Array(STATE_SIZE);
  let queue = Promise.resolve();

  async function processSamples(samples) {
    const combined = new Float32Array(leftover.length + samples.length);
    combined.set(leftover);
    combined.set(samples, leftover.length);

    const frameCount = Math.floor(combined.length / FRAME);
    const probabilities = [];
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      const frame = new Float32Array(FRAME);
      const frameOffset = frameIndex * FRAME;
      for (let sampleIndex = 0; sampleIndex < FRAME; sampleIndex += 1) {
        frame[sampleIndex] = combined[frameOffset + sampleIndex] / 32767;
      }

      const result = await runVad({ frame, h, c });
      probabilities.push(result.probability);
      h = result.h;
      c = result.c;
    }

    leftover = combined.slice(frameCount * FRAME);
    return probabilities;
  }

  function push(samples) {
    const result = queue.then(() => {
      if (!(samples instanceof Float32Array)) {
        throw new Error("Speech samples must be a Float32Array.");
      }
      return processSamples(samples);
    });
    queue = result.catch(() => {});
    return result;
  }

  function reset() {
    const result = queue.then(() => {
      leftover = new Float32Array(0);
      h = new Float32Array(STATE_SIZE);
      c = new Float32Array(STATE_SIZE);
    });
    queue = result.catch(() => {});
    return result;
  }

  return { push, reset };
}

module.exports = { FRAME, createSpeechDetector };
