"use strict";

const fs = require("node:fs");
const { loadWakeWordRunners, loadSpeechRunner } = require("../src/core/ort-models");
const { createHandsFreeService } = require("../src/main/handsfree-service");
const wavEncoder = require("../src/renderer/wav-encoder");
const { CHUNK } = require("../src/core/wakeword-detector");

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

function samplesToArrayBuffer(samples) {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(index * 2, samples[index], true);
  }
  return buffer;
}

async function main() {
  const wakePath = process.argv[2];
  const commandPath = process.argv[3];
  if (!wakePath || !commandPath || process.argv.length > 4) {
    console.error("Usage: node scripts/manual-handsfree-wavs.js <wake.wav> <command.wav>");
    process.exitCode = 1;
    return;
  }

  let wakeSamples;
  let commandSamples;
  try {
    wakeSamples = readPcmWav(wakePath);
    commandSamples = readPcmWav(commandPath);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  let audioTime = 0;
  let processedBytes = null;
  const silenceBeforeCommand = new Float32Array(8000);
  const silenceAfterCommand = new Float32Array(48000);
  const service = createHandsFreeService({
    loadRunners: async () => ({
      wake: await loadWakeWordRunners(),
      speech: await loadSpeechRunner(),
    }),
    runAudio: async (audio) => {
      processedBytes = audio.byteLength;
      return {
        ok: true,
        heard: `(fake) ${audio.byteLength} bytes`,
        message: "fake",
        timings: { transcribeMs: 0, commandMs: 0 },
      };
    },
    encodeWav: (samples) => wavEncoder.encodePcmWav(samples),
    sendState: (payload) => {
      console.log(`${audioTime.toFixed(2)}s`, JSON.stringify(payload));
    },
  });

  async function feed(samples) {
    for (let start = 0; start < samples.length; start += CHUNK) {
      const chunk = samples.subarray(start, start + CHUNK);
      audioTime += chunk.length / 16000;
      await service.handleAudio(samplesToArrayBuffer(chunk));
    }
  }

  try {
    const enabled = await service.setEnabled(true);
    if (!enabled.ok) {
      throw new Error(enabled.message || "Hands-free could not be enabled.");
    }
    await feed(wakeSamples);
    await feed(silenceBeforeCommand);
    await feed(commandSamples);
    await feed(silenceAfterCommand);
    console.log(`runAudio bytes: ${processedBytes === null ? "none" : processedBytes}`);
  } finally {
    await service.dispose();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
