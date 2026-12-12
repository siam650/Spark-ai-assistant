"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { encodePcmWav, MAX_SAMPLES } = require("../src/renderer/wav-encoder");

test("encodes mono 16 kHz 16-bit PCM WAV headers and samples", () => {
  const wav = encodePcmWav(new Float32Array([-1, -0.5, 0, 0.5, 1]));
  const view = new DataView(wav);
  const text = (offset, length) =>
    String.fromCharCode(...new Uint8Array(wav, offset, length));

  assert.equal(text(0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), wav.byteLength - 8);
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(12, 4), "fmt ");
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(28, true), 32000);
  assert.equal(view.getUint16(32, true), 2);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(text(36, 4), "data");
  assert.equal(view.getUint32(40, true), 10);
  assert.deepEqual(
    Array.from({ length: 5 }, (_, index) => view.getInt16(44 + index * 2, true)),
    [-32768, -16384, 0, 16383, 32767],
  );
});

test("clamps samples and rejects empty, invalid, and over-10-second audio", () => {
  const clamped = encodePcmWav(new Float32Array([-2, 2]));
  const view = new DataView(clamped);
  assert.equal(view.getInt16(44, true), -32768);
  assert.equal(view.getInt16(46, true), 32767);
  assert.throws(() => encodePcmWav(new Float32Array(0)), RangeError);
  assert.throws(() => encodePcmWav([0]), RangeError);
  assert.throws(() => encodePcmWav(new Float32Array(MAX_SAMPLES + 1)), RangeError);

  const maximum = encodePcmWav(new Float32Array(MAX_SAMPLES));
  assert.equal(maximum.byteLength, 44 + MAX_SAMPLES * 2);
});
