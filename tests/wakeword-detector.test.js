"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CHUNK,
  MEL_BINS,
  MEL_WINDOW,
  EMBED_DIM,
  WAKE_WINDOW,
  createWakeWordDetector,
} = require("../src/core/wakeword-detector");

function createSeededRandom() {
  let value = 123456789;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function makeDetector(overrides = {}) {
  const melInputs = [];
  const embeddingInputs = [];
  const wakeInputs = [];
  const detector = createWakeWordDetector({
    runMel: async (samples) => {
      melInputs.push(new Float32Array(samples));
      return new Float32Array(Math.max(0, Math.floor(samples.length / 160) - 3) * MEL_BINS);
    },
    runEmbedding: async (window) => {
      embeddingInputs.push(new Float32Array(window));
      return new Float32Array(EMBED_DIM).fill(0.25);
    },
    runWake: async (features) => {
      wakeInputs.push(new Float32Array(features));
      return 0.91;
    },
    random: createSeededRandom(),
    ...overrides,
  });
  return { detector, melInputs, embeddingInputs, wakeInputs };
}

const chunk = () => new Float32Array(CHUNK);

test("suppresses the first five wake scores and returns the sixth", async () => {
  const { detector } = makeDetector();

  for (let index = 0; index < 5; index += 1) {
    assert.equal(await detector.push(chunk()), 0);
  }
  assert.equal(await detector.push(chunk()), 0.91);
});

test("mel input uses the current raw tail and then the 1760-sample tail", async () => {
  const { detector, melInputs } = makeDetector();

  await detector.push(chunk());
  await detector.push(chunk());
  await detector.push(chunk());

  assert.deepEqual(
    melInputs.map((samples) => samples.length),
    [64000, 1280, 1760, 1760],
  );
});

test("embedding and wake runners receive fixed-size windows", async () => {
  const { detector, embeddingInputs, wakeInputs } = makeDetector();

  await detector.push(chunk());
  await detector.push(chunk());

  assert.ok(embeddingInputs.length > 0);
  assert.ok(embeddingInputs.every((window) => window.length === MEL_WINDOW * MEL_BINS));
  assert.ok(wakeInputs.every((features) => features.length === WAKE_WINDOW * EMBED_DIM));
});

test("applies the mel transform while retaining initial one-valued frames", async () => {
  const { detector, embeddingInputs } = makeDetector();

  await detector.push(chunk());

  const firstWindow = embeddingInputs[embeddingInputs.length - 1];
  const initialFrames = MEL_WINDOW - 5;
  assert.ok(firstWindow.subarray(0, initialFrames * MEL_BINS).every((value) => value === 1));
  assert.ok(firstWindow.subarray(initialFrames * MEL_BINS).every((value) => value === 2));
});

test("keeps every buffer exposed to runner fakes bounded over 2000 pushes", async () => {
  const { detector, melInputs, embeddingInputs, wakeInputs } = makeDetector();

  for (let index = 0; index < 2000; index += 1) {
    await detector.push(chunk());
  }

  assert.ok(melInputs.every((samples) => samples.length <= 64000));
  assert.ok(embeddingInputs.every((window) => window.length === MEL_WINDOW * MEL_BINS));
  assert.ok(wakeInputs.every((features) => features.length === WAKE_WINDOW * EMBED_DIM));
});

test("rejects chunks that are not exactly 1280 Float32 samples", async () => {
  const { detector } = makeDetector();

  await assert.rejects(detector.push(new Float32Array(CHUNK - 1)), /exactly 1280 samples/);
  await assert.rejects(detector.push(new Int16Array(CHUNK)), /Float32Array/);
});

test("reset restarts warmup and reseeds with bounded integer noise", async () => {
  const { detector, melInputs } = makeDetector();

  for (let index = 0; index < 6; index += 1) {
    await detector.push(chunk());
  }
  await detector.reset();

  for (let index = 0; index < 5; index += 1) {
    assert.equal(await detector.push(chunk()), 0);
  }

  const seeds = melInputs.filter((samples) => samples.length === 64000);
  assert.equal(seeds.length, 2);
  assert.ok(seeds.every((samples) => samples.every((sample) =>
    Number.isInteger(sample) && sample >= -1000 && sample < 1000,
  )));
});
