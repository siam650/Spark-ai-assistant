"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_WHISPER_DIR = "E:\\SPARK\\tools\\whisper";
const MODEL_NOT_FOUND_MESSAGE = "The speech model was not found.";

function resolveTranscriberConfig({
  env = process.env,
  fsImpl = fs,
  whisperExe,
  modelPath,
} = {}) {
  const whisperDir = env.SPARK_WHISPER_DIR;
  const config = {
    whisperExe:
      whisperExe ||
      (whisperDir === undefined
        ? path.win32.join(DEFAULT_WHISPER_DIR, "Release", "whisper-cli.exe")
        : path.join(whisperDir, "Release", "whisper-cli.exe")),
    modelPath:
      modelPath ||
      (whisperDir === undefined
        ? path.win32.join(DEFAULT_WHISPER_DIR, "models", "ggml-base.en.bin")
        : path.join(whisperDir, "models", "ggml-base.en.bin")),
  };

  try {
    if (!fsImpl.existsSync(config.whisperExe) || !fsImpl.existsSync(config.modelPath)) {
      return { ok: false, message: MODEL_NOT_FOUND_MESSAGE };
    }
  } catch {
    return { ok: false, message: MODEL_NOT_FOUND_MESSAGE };
  }

  return { ok: true, ...config };
}

module.exports = {
  MODEL_NOT_FOUND_MESSAGE,
  resolveTranscriberConfig,
};
