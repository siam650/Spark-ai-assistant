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

  return async function transcribeAndRun(event, audio) {
    if (!event || !event.senderFrame || event.senderFrame.url !== rendererUrl) {
      return { ok: false, heard: "", message: REQUEST_REJECTED };
    }

    if ((!isArrayBuffer(audio) && !isByteArray(audio)) || audio.byteLength > MAX_AUDIO_BYTES) {
      return { ok: false, heard: "", message: REQUEST_REJECTED };
    }

    let result;
    try {
      const audioBytes = isArrayBuffer(audio) ? new Uint8Array(audio) : audio;
      result = await transcriber.transcribe(audioBytes);
    } catch {
      return { ok: false, heard: "", message: SPEECH_FAILURE };
    }

    if (!result || result.ok !== true || typeof result.text !== "string") {
      return { ok: false, heard: "", message: SPEECH_FAILURE };
    }
    if (result.text.trim().length === 0) {
      return { ok: true, heard: "", message: "I didn't catch that." };
    }

    try {
      const commandResult = await commandService.processCommand(result.text);
      if (
        !commandResult ||
        typeof commandResult.ok !== "boolean" ||
        typeof commandResult.message !== "string"
      ) {
        return { ok: false, heard: result.text, message: "The command could not be completed." };
      }
      return {
        ok: commandResult.ok,
        heard: result.text,
        message: commandResult.message,
      };
    } catch {
      return { ok: false, heard: result.text, message: "The command could not be completed." };
    }
  };
}

module.exports = { createTranscribeHandler, MAX_AUDIO_BYTES };
