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

function assertTimings(timings) {
  assert.deepEqual(Object.keys(timings), ["transcribeMs", "commandMs"]);
  assert.equal(Number.isInteger(timings.transcribeMs), true);
  assert.equal(Number.isInteger(timings.commandMs), true);
  assert.ok(timings.transcribeMs >= 0);
  assert.ok(timings.commandMs >= 0);
}

test("returns the empty transcript response without running a command", async () => {
  const { handler, calls } = makeHandler({ transcription: { ok: true, text: "  " } });
  const result = await handler(trustedEvent, new ArrayBuffer(8));
  const { timings, ...response } = result;
  assert.deepEqual(response, {
    ok: true,
    heard: "",
    message: "I didn't catch that.",
  });
  assertTimings(timings);
  assert.equal(timings.commandMs, 0);
  assert.deepEqual(calls.commands, []);
});

test("rejects a sender outside the app page without transcribing", async () => {
  const { handler, calls } = makeHandler();
  const result = await handler(
    { senderFrame: { url: "file:///other.html" } },
    new ArrayBuffer(8),
  );
  const { timings, ...response } = result;
  assert.deepEqual(response, {
    ok: false,
    heard: "",
    message: "Request rejected.",
  });
  assertTimings(timings);
  assert.deepEqual(calls.transcribe, []);
});

test("rejects unsupported and over-2-MB audio inputs", async () => {
  const { handler, calls } = makeHandler();
  const oversized = await handler(trustedEvent, new ArrayBuffer(MAX_AUDIO_BYTES + 1));
  const unsupported = await handler(trustedEvent, "audio");
  assert.equal(oversized.ok, false);
  assert.equal(unsupported.ok, false);
  assertTimings(oversized.timings);
  assertTimings(unsupported.timings);
  assert.deepEqual(calls.transcribe, []);
});

test("accepts audio at the 2-MB input limit", async () => {
  const { handler, calls } = makeHandler();
  const result = await handler(trustedEvent, new Uint8Array(MAX_AUDIO_BYTES));
  assert.equal(result.ok, true);
  assertTimings(result.timings);
  assert.equal(calls.transcribe[0].byteLength, MAX_AUDIO_BYTES);
});

test("sends the transcript through the command service and returns only safe result fields", async () => {
  const { handler, calls } = makeHandler();
  const audio = new Uint8Array([1, 2, 3]);
  const result = await handler(trustedEvent, audio);
  const { timings, ...response } = result;
  assert.deepEqual(response, {
    ok: true,
    heard: "open notepad",
    message: "Started notepad.",
  });
  assertTimings(timings);
  assert.equal(calls.transcribe[0], audio);
  assert.deepEqual(calls.commands, ["open notepad"]);
});

test("timings use numbers only for fake transcription and command calls", async () => {
  const { handler } = makeHandler();
  const result = await handler(trustedEvent, new ArrayBuffer(8));
  assertTimings(result.timings);
  assert.equal(typeof result.timings.transcribeMs, "number");
  assert.equal(typeof result.timings.commandMs, "number");
});

test("hides transcriber and command-service exceptions", async () => {
  const failingTranscriber = createTranscribeHandler({
    rendererUrl,
    transcriber: { async transcribe() { throw new Error("C:\\private\\secret.wav"); } },
    commandService: { async processCommand() { throw new Error("C:\\private\\secret"); } },
  });
  const audio = new ArrayBuffer(8);
  const transcriberResult = await failingTranscriber(trustedEvent, audio);
  const { timings: transcriberTimings, ...transcriberResponse } = transcriberResult;
  assert.deepEqual(transcriberResponse, {
    ok: false,
    heard: "",
    message: "Speech recognition failed. Please try again.",
  });
  assertTimings(transcriberTimings);

  const failingCommand = createTranscribeHandler({
    rendererUrl,
    transcriber: { async transcribe() { return { ok: true, text: "hello" }; } },
    commandService: { async processCommand() { throw new Error("C:\\private\\secret"); } },
  });
  const commandResult = await failingCommand(trustedEvent, audio);
  const { timings: commandTimings, ...commandResponse } = commandResult;
  assert.deepEqual(commandResponse, {
    ok: false,
    heard: "hello",
    message: "The command could not be completed.",
  });
  assertTimings(commandTimings);
});
