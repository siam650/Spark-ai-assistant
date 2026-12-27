"use strict";

const CHUNK = 1280;
const MEL_BINS = 32;
const MEL_WINDOW = 76;
const EMBED_DIM = 96;
const WAKE_WINDOW = 16;
const MEL_BUFFER_MAX = 970;
const FEATURE_BUFFER_MAX = 120;
const RAW_BUFFER_MAX = 160000;
const WARMUP_PREDICTIONS = 5;
const MEL_TAIL = CHUNK + 480;
const MEL_WINDOW_SIZE = MEL_WINDOW * MEL_BINS;
const WAKE_WINDOW_SIZE = WAKE_WINDOW * EMBED_DIM;
const FEATURE_BUFFER_SIZE = FEATURE_BUFFER_MAX * EMBED_DIM;

function appendTail(current, additions, maxLength) {
  const totalLength = current.length + additions.length;
  const length = Math.min(totalLength, maxLength);
  const result = new Float32Array(length);
  const start = totalLength - length;
  const currentStart = Math.min(start, current.length);
  const currentValues = current.subarray(currentStart);
  const additionsStart = Math.max(0, start - current.length);
  result.set(currentValues);
  result.set(additions.subarray(additionsStart), currentValues.length);
  return result;
}

function transformMel(mel) {
  if (!(mel instanceof Float32Array) || mel.length % MEL_BINS !== 0) {
    throw new Error(`runMel must return a Float32Array with a multiple of ${MEL_BINS} values.`);
  }

  const transformed = new Float32Array(mel.length);
  for (let index = 0; index < mel.length; index += 1) {
    transformed[index] = mel[index] / 10 + 2;
  }
  return transformed;
}

function createWakeWordDetector({ runMel, runEmbedding, runWake, random = Math.random }) {
  if (typeof runMel !== "function" || typeof runEmbedding !== "function" || typeof runWake !== "function") {
    throw new TypeError("runMel, runEmbedding, and runWake must be functions.");
  }

  let rawBuffer = new Float32Array(0);
  let melBuffer = new Float32Array(MEL_WINDOW_SIZE).fill(1);
  let featureBuffer = new Float32Array(0);
  let predictionCount = 0;
  let seeded = false;

  async function seedFeatures() {
    const noise = new Float32Array(64000);
    for (let index = 0; index < noise.length; index += 1) {
      noise[index] = Math.floor(random() * 2000) - 1000;
    }

    const mel = transformMel(await runMel(noise));
    const frames = mel.length / MEL_BINS;
    for (let start = 0; start + MEL_WINDOW <= frames; start += 8) {
      const window = mel.subarray(start * MEL_BINS, (start + MEL_WINDOW) * MEL_BINS);
      const embedding = await runEmbedding(window);
      if (!(embedding instanceof Float32Array) || embedding.length !== EMBED_DIM) {
        throw new Error(`runEmbedding must return a Float32Array with ${EMBED_DIM} values.`);
      }
      featureBuffer = appendTail(featureBuffer, embedding, FEATURE_BUFFER_SIZE);
    }

    seeded = true;
  }

  async function push(chunk) {
    if (!(chunk instanceof Float32Array) || chunk.length !== CHUNK) {
      throw new Error(`Audio chunk must be a Float32Array of exactly ${CHUNK} samples.`);
    }

    if (!seeded) {
      await seedFeatures();
    }

    rawBuffer = appendTail(rawBuffer, chunk, RAW_BUFFER_MAX);
    const melInput = rawBuffer.subarray(Math.max(0, rawBuffer.length - MEL_TAIL));
    const mel = transformMel(await runMel(melInput));
    melBuffer = appendTail(melBuffer, mel, MEL_BUFFER_MAX * MEL_BINS);

    const embedding = await runEmbedding(melBuffer.subarray(melBuffer.length - MEL_WINDOW_SIZE));
    if (!(embedding instanceof Float32Array) || embedding.length !== EMBED_DIM) {
      throw new Error(`runEmbedding must return a Float32Array with ${EMBED_DIM} values.`);
    }
    featureBuffer = appendTail(featureBuffer, embedding, FEATURE_BUFFER_SIZE);

    const features = featureBuffer.subarray(featureBuffer.length - WAKE_WINDOW_SIZE);
    if (features.length !== WAKE_WINDOW_SIZE) {
      throw new Error(`At least ${WAKE_WINDOW} embeddings are required before wake inference.`);
    }

    const score = await runWake(features);
    predictionCount += 1;
    return predictionCount <= WARMUP_PREDICTIONS ? 0 : score;
  }

  async function reset() {
    rawBuffer = new Float32Array(0);
    melBuffer = new Float32Array(MEL_WINDOW_SIZE).fill(1);
    featureBuffer = new Float32Array(0);
    predictionCount = 0;
    seeded = false;
  }

  return { push, reset };
}

module.exports = {
  CHUNK,
  MEL_BINS,
  MEL_WINDOW,
  EMBED_DIM,
  WAKE_WINDOW,
  MEL_BUFFER_MAX,
  FEATURE_BUFFER_MAX,
  RAW_BUFFER_MAX,
  WARMUP_PREDICTIONS,
  MEL_TAIL,
  createWakeWordDetector,
};
