"use strict";

const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  MODEL_NOT_FOUND_MESSAGE,
  resolveTranscriberConfig,
} = require("./transcriber-config");

const RECORDING_UNREADABLE_MESSAGE = "That recording could not be read.";
const TIMEOUT_MESSAGE = "Speech recognition timed out.";
const FAILURE_MESSAGE = "Speech recognition failed.";
const BUSY_MESSAGE = "Spark is already listening.";
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_STDOUT_BYTES = 16 * 1024;
const PHANTOM_TRANSCRIPTS = Object.freeze([
  "thanks for watching",
  "thank you for watching",
  "please subscribe",
  "subscribe to my channel",
  "[inaudible]",
  "[ inaudible ]",
  "(inaudible)",
  "[silence]",
  "[ silence ]",
  "[noise]",
  "[music]",
  "you",
]);

function isValidWav(wavBytes) {
  if (!Buffer.isBuffer(wavBytes) && !(wavBytes instanceof Uint8Array)) return false;
  if (wavBytes.byteLength < 1024 || wavBytes.byteLength > 2 * 1024 * 1024) return false;

  const bytes = Buffer.isBuffer(wavBytes)
    ? wavBytes
    : Buffer.from(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  if (
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WAVE"
  ) {
    return false;
  }

  const riffEnd = 8 + bytes.readUInt32LE(4);
  if (riffEnd < 12 || riffEnd > bytes.length) return false;

  let format;
  let dataFound = false;
  let offset = 12;

  while (offset + 8 <= riffEnd) {
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const chunkData = offset + 8;
    const chunkEnd = chunkData + chunkSize;
    if (chunkEnd > riffEnd) return false;

    if (chunkId === "fmt ") {
      if (chunkSize < 16) return false;
      format = {
        audioFormat: bytes.readUInt16LE(chunkData),
        channels: bytes.readUInt16LE(chunkData + 2),
        sampleRate: bytes.readUInt32LE(chunkData + 4),
        bitsPerSample: bytes.readUInt16LE(chunkData + 14),
      };
    } else if (chunkId === "data") {
      if (chunkSize === 0) return false;
      dataFound = true;
    }

    offset = chunkEnd + (chunkSize % 2);
    if (offset > riffEnd) return false;
  }

  return (
    offset === riffEnd &&
    dataFound &&
    format !== undefined &&
    format.audioFormat === 1 &&
    format.channels === 1 &&
    format.sampleRate === 16000 &&
    format.bitsPerSample === 16
  );
}

function cleanTranscript(stdout) {
  const lines = stdout.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();
    return !trimmed.startsWith("read_audio_data") && !trimmed.startsWith("whisper_");
  });
  const text = lines.join(" ").replace(/\s+/g, " ").trim();
  const normalizedText = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .trim();
  if (
    PHANTOM_TRANSCRIPTS.some(
      (phrase) =>
        phrase.toLowerCase().replace(/[^\p{L}\p{N}]+$/u, "").trim() === normalizedText,
    )
  ) {
    return "";
  }
  const soundDescription = text.match(
    /^(?:\(([^()]*)\)|\[([^\[\]]*)\]|\*([^*]*)\*)[\p{P}\p{S}]*$/u,
  );
  if (
    soundDescription &&
    soundDescription.slice(1, 4).some((description) => description && description.trim().length > 0)
  ) {
    return "";
  }
  if (/^(?:\[BLANK_AUDIO\]|\(silence\)|\[MUSIC\]|\[Music\])$/i.test(text)) return "";
  return text.slice(0, 500);
}

function createTranscriber({
  spawnImpl = spawn,
  fsImpl = fs,
  tmpDir = os.tmpdir(),
  whisperExe,
  modelPath,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  let busy = false;

  async function transcribe(wavBytes) {
    if (busy) return { ok: false, message: BUSY_MESSAGE };
    busy = true;

    let tempFile;
    let result;
    try {
      if (!isValidWav(wavBytes)) {
        result = { ok: false, message: RECORDING_UNREADABLE_MESSAGE };
      } else {
        const config = resolveTranscriberConfig({ fsImpl, whisperExe, modelPath });
        if (!config.ok) {
          result = { ok: false, message: MODEL_NOT_FOUND_MESSAGE };
        } else {
          tempFile = path.join(
            tmpDir,
            "spark-transcribe-" + crypto.randomBytes(16).toString("hex") + ".wav",
          );
          try {
            await fsImpl.promises.writeFile(tempFile, wavBytes);
          } catch {
            result = { ok: false, message: RECORDING_UNREADABLE_MESSAGE };
          }

          if (!result) {
            result = await runWhisper({
              spawnImpl,
              whisperExe: config.whisperExe,
              modelPath: config.modelPath,
              tempFile,
              timeoutMs,
            });
          }
        }
      }
    } catch {
      result = { ok: false, message: FAILURE_MESSAGE };
    } finally {
      if (tempFile) {
        try {
          await fsImpl.promises.unlink(tempFile);
        } catch {
          result = { ok: false, message: FAILURE_MESSAGE };
        }
      }
      busy = false;
    }

    return result || { ok: false, message: FAILURE_MESSAGE };
  }

  return { transcribe };
}

function runWhisper({ spawnImpl, whisperExe, modelPath, tempFile, timeoutMs }) {
  return new Promise((resolve) => {
    let child;
    let timer;
    let settled = false;
    let timedOut = false;
    let stdout = "";
    let stdoutBytes = 0;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    try {
      child = spawnImpl(
        whisperExe,
        ["-m", modelPath, "-f", tempFile, "-nt", "-np", "-l", "en"],
        { shell: false },
      );
    } catch {
      finish({ ok: false, message: FAILURE_MESSAGE });
      return;
    }

    if (!child || !child.stdout || typeof child.on !== "function") {
      finish({ ok: false, message: FAILURE_MESSAGE });
      return;
    }

    timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // The timeout result remains authoritative if termination itself fails.
      }
      finish({ ok: false, message: TIMEOUT_MESSAGE });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (settled) return;
      const outputChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      const remainingBytes = MAX_STDOUT_BYTES - stdoutBytes;
      if (outputChunk.length > remainingBytes) {
        if (remainingBytes > 0) {
          stdout += outputChunk.subarray(0, remainingBytes).toString("utf8");
        }
        try {
          child.kill();
        } catch {
          // The output-limit failure remains authoritative if termination itself fails.
        }
        finish({ ok: false, message: FAILURE_MESSAGE });
        return;
      }
      stdout += outputChunk.toString("utf8");
      stdoutBytes += outputChunk.length;
    });
    child.on("error", () => finish({ ok: false, message: FAILURE_MESSAGE }));
    child.on("close", (code) => {
      if (timedOut) {
        finish({ ok: false, message: TIMEOUT_MESSAGE });
      } else if (code === 0) {
        finish({ ok: true, text: cleanTranscript(stdout) });
      } else {
        finish({ ok: false, message: FAILURE_MESSAGE });
      }
    });
  });
}

module.exports = {
  createTranscriber,
  isValidWav,
};
