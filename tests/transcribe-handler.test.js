"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTranscribeHandler, MAX_AUDIO_BYTES } = require("../src/main/transcribe-handler");

const rendererUrl = "file:///app/src/renderer/index.html";
const trustedEvent = { senderFrame: { url: rendererUrl } };

function makeHandler({ transcription, commandResult } = {}) {
  const calls = { transcribe: [], commands: [] };
  const handler = createTranscribeHandler({
    rendererUrl,
    transcriber: {
      async transcribe(audio) {
        calls.transcribe.push(audio);
        return transcription || { ok: true, text: "open notepad" };
      },
    },
    commandService: {
      async processCommand(text) {
        calls.commands.push(text);
        return commandResult || { ok: true, message: "Started notepad." };
      },
    },
  });
  return { handler, calls };
}

test("returns the empty transcript response without running a command", async () => {
  const { handler, calls } = makeHandler({ transcription: { ok: true, text: "  " } });
  assert.deepEqual(await handler(trustedEvent, new ArrayBuffer(8)), {
    ok: true,
    heard: "",
    message: "I didn't catch that.",
  });
  assert.deepEqual(calls.commands, []);
});

test("rejects a sender outside the app page without transcribing", async () => {
  const { handler, calls } = makeHandler();
  assert.deepEqual(await handler({ senderFrame: { url: "file:///other.html" } }, new ArrayBuffer(8)), {
    ok: false,
    heard: "",
    message: "Request rejected.",
  });
  assert.deepEqual(calls.transcribe, []);
});

test("rejects unsupported and over-2-MB audio inputs", async () => {
  const { handler, calls } = makeHandler();
  assert.equal((await handler(trustedEvent, new ArrayBuffer(MAX_AUDIO_BYTES + 1))).ok, false);
  assert.equal((await handler(trustedEvent, "audio")).ok, false);
  assert.deepEqual(calls.transcribe, []);
});

test("accepts audio at the 2-MB input limit", async () => {
  const { handler, calls } = makeHandler();
  const result = await handler(trustedEvent, new Uint8Array(MAX_AUDIO_BYTES));
  assert.equal(result.ok, true);
  assert.equal(calls.transcribe[0].byteLength, MAX_AUDIO_BYTES);
});

test("sends the transcript through the command service and returns only safe result fields", async () => {
  const { handler, calls } = makeHandler();
  const audio = new Uint8Array([1, 2, 3]);
  assert.deepEqual(await handler(trustedEvent, audio), {
    ok: true,
    heard: "open notepad",
    message: "Started notepad.",
  });
  assert.equal(calls.transcribe[0], audio);
  assert.deepEqual(calls.commands, ["open notepad"]);
});

test("hides transcriber and command-service exceptions", async () => {
  const failingTranscriber = createTranscribeHandler({
    rendererUrl,
    transcriber: { async transcribe() { throw new Error("C:\\private\\secret.wav"); } },
    commandService: { async processCommand() { throw new Error("C:\\private\\secret"); } },
  });
  const audio = new ArrayBuffer(8);
  assert.deepEqual(await failingTranscriber(trustedEvent, audio), {
    ok: false,
    heard: "",
    message: "Speech recognition failed. Please try again.",
  });

  const failingCommand = createTranscribeHandler({
    rendererUrl,
    transcriber: { async transcribe() { return { ok: true, text: "hello" }; } },
    commandService: { async processCommand() { throw new Error("C:\\private\\secret"); } },
  });
  assert.deepEqual(await failingCommand(trustedEvent, audio), {
    ok: false,
    heard: "hello",
    message: "The command could not be completed.",
  });
});
