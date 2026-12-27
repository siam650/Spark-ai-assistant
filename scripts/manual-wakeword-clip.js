"use strict";

const fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const { CHUNK, createWakeWordDetector } = require("../src/core/wakeword-detector");
const { loadWakeWordRunners } = require("../src/core/ort-models");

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
  const wakeModelFile = process.argv[3];
  if (!wavPath || process.argv.length > 4) {
    console.error("Usage: node scripts/manual-wakeword-clip.js <wav> [wakeModelFile]");
    process.exitCode = 1;
    return;
  }

  let inputSamples;
  try {
    inputSamples = readPcmWav(wavPath);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const paddedSamples = new Float32Array(inputSamples.length + 32000);
  paddedSamples.set(inputSamples, 16000);

  let runners;
  try {
    runners = await loadWakeWordRunners(
      wakeModelFile === undefined ? {} : { wakeModelFile },
    );
    const detector = createWakeWordDetector(runners);
    const scores = [];
    const startTime = performance.now();

    for (let start = 0; start < paddedSamples.length - CHUNK; start += CHUNK) {
      scores.push(await detector.push(paddedSamples.subarray(start, start + CHUNK)));
    }

    const elapsed = performance.now() - startTime;
    let max = -Infinity;
    let argmax = -1;
    for (let index = 0; index < scores.length; index += 1) {
      if (scores[index] > max) {
        max = scores[index];
        argmax = index;
      }
    }

    console.log(`frames: ${scores.length} max: ${max.toFixed(2)} argmax: ${argmax}`);
    console.log(`scores: ${scores.map((score) => score.toFixed(2)).join(" ")}`);
    console.log(`ms per frame: ${(elapsed / scores.length).toFixed(2)}`);
  } finally {
    if (runners) {
      await runners.dispose();
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
