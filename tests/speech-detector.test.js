"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, createSpeechDetector } = require("../src/core/speech-detector");

test("does not emit a frame before receiving 480 samples", async () => {
  let calls = 0;
  const detector = createSpeechDetector({
    runVad: async () => {
      calls += 1;
      return { probability: 0.5, h: new Float32Array(128), c: new Float32Array(128) };
    },
  });

  assert.deepEqual(await detector.push(new Float32Array(FRAME - 1)), []);
  assert.equal(calls, 0);
});

test("keeps partial frames and emits one probability per complete frame", async () => {
  const calls = [];
  const detector = createSpeechDetector({
    runVad: async ({ h, c }) => {
      calls.push({ h, c });
      return { probability: calls.length / 10, h, c };
    },
  });

  assert.deepEqual(await detector.push(new Float32Array(1000)), [0.1, 0.2]);
  assert.deepEqual(await detector.push(new Float32Array(1000)), [0.3, 0.4]);
  assert.equal(calls.length, 4);

  assert.deepEqual(await detector.push(new Float32Array(399)), []);
  assert.deepEqual(await detector.push(new Float32Array(1)), [0.5]);
  assert.equal(FRAME, 480);
});

test("normalizes new frames and passes recurrent state to the next call", async () => {
  const calls = [];
  const outputs = [];
  const detector = createSpeechDetector({
    runVad: async (input) => {
      calls.push(input);
      const h = new Float32Array(128).fill(calls.length);
      const c = new Float32Array(128).fill(calls.length + 10);
      outputs.push({ h, c });
      return { probability: 0.7, h, c };
    },
  });
  const samples = new Float32Array(FRAME * 2).fill(16384);

  await detector.push(samples);

  assert.deepEqual(Array.from(calls[0].h), new Array(128).fill(0));
  assert.deepEqual(Array.from(calls[0].c), new Array(128).fill(0));
  assert.ok(calls[0].frame instanceof Float32Array);
  assert.equal(calls[0].frame.length, FRAME);
  assert.ok(calls[0].frame.every((sample) => sample === Math.fround(16384 / 32767)));
  assert.strictEqual(calls[1].h, outputs[0].h);
  assert.strictEqual(calls[1].c, outputs[0].c);
});

test("empty input returns no probabilities and invalid input is rejected", async () => {
  let calls = 0;
  const detector = createSpeechDetector({
    runVad: async () => {
      calls += 1;
      return { probability: 0, h: new Float32Array(128), c: new Float32Array(128) };
    },
  });

  assert.deepEqual(await detector.push(new Float32Array(0)), []);
  await assert.rejects(detector.push([1, 2, 3]), /Float32Array/);
  assert.equal(calls, 0);
});

test("reset clears leftover samples and recurrent state", async () => {
  const calls = [];
  const detector = createSpeechDetector({
    runVad: async (input) => {
      calls.push(input);
      return {
        probability: 0.5,
        h: new Float32Array(128).fill(1),
        c: new Float32Array(128).fill(2),
      };
    },
  });

  await detector.push(new Float32Array(300));
  await detector.reset();
  assert.deepEqual(await detector.push(new Float32Array(FRAME - 300)), []);
  assert.deepEqual(await detector.push(new Float32Array(300)), [0.5]);
  assert.ok(calls[0].h.every((value) => value === 0));
  assert.ok(calls[0].c.every((value) => value === 0));
});

test("never overlaps runVad calls while processing frames", async () => {
  let activeCalls = 0;
  let maxActiveCalls = 0;
  const detector = createSpeechDetector({
    runVad: async ({ h, c }) => {
      activeCalls += 1;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      await new Promise((resolve) => setTimeout(resolve, 2));
      activeCalls -= 1;
      return { probability: 0.2, h, c };
    },
  });

  await detector.push(new Float32Array(FRAME * 3));

  assert.equal(maxActiveCalls, 1);
});
