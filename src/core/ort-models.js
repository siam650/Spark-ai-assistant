"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_WAKEWORD_DIR = "E:\\SPARK\\tools\\wakeword";
const MEL_MODEL_FILE = "melspectrogram.onnx";
const EMBEDDING_MODEL_FILE = "embedding_model.onnx";

async function ensureModelExists(filePath) {
  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`Wake-word model file not found: ${filePath}`);
    }
    throw error;
  }
}

async function loadWakeWordRunners({
  wakeModelFile = "hey_jarvis_v0.1.onnx",
  dir,
} = {}) {
  if (
    typeof wakeModelFile !== "string" ||
    !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.onnx$/.test(wakeModelFile)
  ) {
    throw new Error("wakeModelFile must be an ONNX file name.");
  }

  const modelDir =
    dir === undefined
      ? process.env.SPARK_WAKEWORD_DIR || DEFAULT_WAKEWORD_DIR
      : dir;
  const modelPaths = [
    path.join(modelDir, MEL_MODEL_FILE),
    path.join(modelDir, EMBEDDING_MODEL_FILE),
    path.join(modelDir, wakeModelFile),
  ];
  for (const modelPath of modelPaths) {
    await ensureModelExists(modelPath);
  }

  const ort = require("onnxruntime-node");
  const sessions = [];

  try {
    for (const modelPath of modelPaths) {
      sessions.push(await ort.InferenceSession.create(modelPath));
    }
  } catch (error) {
    await Promise.allSettled(sessions.map((session) => session.release()));
    throw error;
  }

  const [melSession, embeddingSession, wakeSession] = sessions;

  async function runSession(session, input, dimensions) {
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];
    const tensor = new ort.Tensor("float32", input, dimensions);
    const outputs = await session.run({ [inputName]: tensor });
    return outputs[outputName].data;
  }

  async function runMel(samples) {
    const output = await runSession(melSession, samples, [1, samples.length]);
    return new Float32Array(output);
  }

  async function runEmbedding(window) {
    const output = await runSession(
      embeddingSession,
      window,
      [1, 76, 32, 1],
    );
    return new Float32Array(output);
  }

  async function runWake(features) {
    const output = await runSession(wakeSession, features, [1, 16, 96]);
    return output[0];
  }

  async function dispose() {
    await Promise.all(sessions.map((session) => session.release()));
  }

  return { runMel, runEmbedding, runWake, dispose };
}

async function loadSpeechRunner({ dir } = {}) {
  const modelDir =
    dir === undefined
      ? process.env.SPARK_WAKEWORD_DIR || DEFAULT_WAKEWORD_DIR
      : dir;
  const modelPath = path.join(modelDir, "silero_vad.onnx");
  await ensureModelExists(modelPath);

  const ort = require("onnxruntime-node");
  const session = await ort.InferenceSession.create(modelPath);

  async function runVad({ frame, h, c }) {
    const outputs = await session.run({
      input: new ort.Tensor("float32", frame, [1, 480]),
      sr: new ort.Tensor("int64", new BigInt64Array([16000n]), []),
      h: new ort.Tensor("float32", h, [2, 1, 64]),
      c: new ort.Tensor("float32", c, [2, 1, 64]),
    });
    return {
      probability: outputs.output.data[0],
      h: new Float32Array(outputs.hn.data),
      c: new Float32Array(outputs.cn.data),
    };
  }

  async function dispose() {
    await session.release();
  }

  return { runVad, dispose };
}

module.exports = { loadWakeWordRunners, loadSpeechRunner };
