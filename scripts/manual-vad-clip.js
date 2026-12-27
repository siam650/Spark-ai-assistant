"use strict";

const fs = require("node:fs");
const { FRAME } = require("../src/core/speech-detector");
const { createSpeechDetector } = require("../src/core/speech-detector");
const { createEndOfSpeechTracker } = require("../src/core/end-of-speech");
const { loadSpeechRunner } = require("../src/core/ort-models");

function readPcmWav(filePath) {
  const wav = fs.readFileSync(filePath);
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Input must be a valid RIFF/WAVE file.");
  }

  let format;
  let data;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const chunkId = wav.toString("ascii", offset, offset + 4);
    const chunkLength = wav.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > wav.length) {
      throw new Error("WAV file contains an incomplete chunk.");
    }

    if (chunkId === "fmt ") {
      if (chunkLength < 16) {
        throw new Error("WAV format chunk is incomplete.");
      }
      format = {
        audioFormat: wav.readUInt16LE(chunkStart),
        channels: wav.readUInt16LE(chunkStart + 2),
        sampleRate: wav.readUInt32LE(chunkStart + 4),
        blockAlign: wav.readUInt16LE(chunkStart + 12),
        bitsPerSample: wav.readUInt16LE(chunkStart + 14),
      };
    } else if (chunkId === "data") {
      data = wav.subarray(chunkStart, chunkEnd);
    }

    offset = chunkEnd + (chunkLength % 2);
  }

  if (
    !format ||
    format.audioFormat !== 1 ||
    format.channels !== 1 ||
    format.sampleRate !== 16000 ||
    format.bitsPerSample !== 16 ||
    format.blockAlign !== 2
  ) {
    throw new Error("WAV must be 16-bit PCM, mono, and 16000 Hz.");
  }
  if (!data || data.length % 2 !== 0) {
    throw new Error("WAV must contain an even-length 16-bit PCM data chunk.");
  }

  const samples = new Float32Array(data.length / 2);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = data.readInt16LE(index * 2);
  }
  return samples;
}

async function main() {
  const wavPath = process.argv[2];
  if (!wavPath || process.argv.length > 3) {
    console.error("Usage: node scripts/manual-vad-clip.js <wav>");
    process.exitCode = 1;
    return;
  }

  let samples;
  try {
    samples = readPcmWav(wavPath);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  let runner;
  try {
    runner = await loadSpeechRunner({});
    const detector = createSpeechDetector(runner);
    const tracker = createEndOfSpeechTracker();
    const probabilities = [];
    let result = null;

    for (let start = 0; start < samples.length && !result; start += 1280) {
      const frameProbabilities = await detector.push(samples.subarray(start, start + 1280));
      for (const probability of frameProbabilities) {
        probabilities.push(probability);
        result = tracker.update(probability);
        if (result) {
          break;
        }
      }
    }

    const elapsedSec = result
      ? result.elapsedSec
      : probabilities.length * FRAME / 16000;
    const reason = result ? result.reason : "clip-ended";
    const compactProbabilities = probabilities
      .map((probability) => Math.max(0, Math.min(9, Math.round(probability * 9))))
      .join("");

    console.log(`frames: ${probabilities.length}`);
    console.log(`reason: ${reason}`);
    console.log(`elapsedSec: ${elapsedSec.toFixed(2)}`);
    console.log(`wav duration: ${(samples.length / 16000).toFixed(2)} sec`);
    console.log(`probabilities: ${compactProbabilities}`);
  } finally {
    if (runner) {
      await runner.dispose();
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
