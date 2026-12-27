"use strict";

const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const REQUEST_REJECTED = "Request rejected.";
const SPEECH_FAILURE = "Speech recognition failed. Please try again.";

function isArrayBuffer(value) {
  return value instanceof ArrayBuffer;
}

function isByteArray(value) {
  return value instanceof Uint8Array;
}

function createAudioRunner({ transcriber, commandService }) {
  if (!transcriber || typeof transcriber.transcribe !== "function") {
    throw new Error("A transcriber with a transcribe method is required.");
  }
  if (!commandService || typeof commandService.processCommand !== "function") {
    throw new Error("A command service with a processCommand method is required.");
  }

  return async function runAudio(audioBytes) {
    let result;
    let transcribeMs = 0;
    let transcribeFailed = false;
    const transcribeStartedAt = performance.now();
    try {
      result = await transcriber.transcribe(audioBytes);
    } catch {
      transcribeFailed = true;
    } finally {
      transcribeMs = Math.round(performance.now() - transcribeStartedAt);
    }
    if (transcribeFailed) {
      return {
        ok: false,
        heard: "",
        message: SPEECH_FAILURE,
        timings: { transcribeMs, commandMs: 0 },
      };
    }

    if (!result || result.ok !== true || typeof result.text !== "string") {
      return {
        ok: false,
        heard: "",
        message: SPEECH_FAILURE,
        timings: { transcribeMs, commandMs: 0 },
      };
    }
    if (result.text.trim().length === 0) {
      return {
        ok: true,
        heard: "",
        message: "I didn't catch that.",
        timings: { transcribeMs, commandMs: 0 },
      };
    }

    let commandMs = 0;
    let commandFailed = false;
    let commandResult;
    const commandStartedAt = performance.now();
    try {
      commandResult = await commandService.processCommand(result.text);
    } catch {
      commandFailed = true;
    } finally {
      commandMs = Math.round(performance.now() - commandStartedAt);
    }
    if (commandFailed) {
      return {
        ok: false,
        heard: result.text,
        message: "The command could not be completed.",
        timings: { transcribeMs, commandMs },
      };
    }
    if (
      !commandResult ||
      typeof commandResult.ok !== "boolean" ||
      typeof commandResult.message !== "string"
    ) {
      return {
        ok: false,
        heard: result.text,
        message: "The command could not be completed.",
        timings: { transcribeMs, commandMs },
      };
    }
    return {
      ok: commandResult.ok,
      heard: result.text,
      message: commandResult.message,
      timings: { transcribeMs, commandMs },
    };
  };
}

function createTranscribeHandler({ rendererUrl, transcriber, commandService }) {
  if (typeof rendererUrl !== "string") {
    throw new Error("An app renderer URL is required.");
  }
  if (!transcriber || typeof transcriber.transcribe !== "function") {
    throw new Error("A transcriber with a transcribe method is required.");
  }
  if (!commandService || typeof commandService.processCommand !== "function") {
    throw new Error("A command service with a processCommand method is required.");
  }

  const runAudio = createAudioRunner({ transcriber, commandService });

  return async function transcribeAndRun(event, audio) {
    if (!event || !event.senderFrame || event.senderFrame.url !== rendererUrl) {
      return {
        ok: false,
        heard: "",
        message: REQUEST_REJECTED,
        timings: { transcribeMs: 0, commandMs: 0 },
      };
    }

    if ((!isArrayBuffer(audio) && !isByteArray(audio)) || audio.byteLength > MAX_AUDIO_BYTES) {
      return {
        ok: false,
        heard: "",
        message: REQUEST_REJECTED,
        timings: { transcribeMs: 0, commandMs: 0 },
      };
    }

    const audioBytes = isArrayBuffer(audio) ? new Uint8Array(audio) : audio;
    return runAudio(audioBytes);
  };
}

module.exports = { createTranscribeHandler, createAudioRunner, MAX_AUDIO_BYTES };
