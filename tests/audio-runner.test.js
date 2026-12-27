"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAudioRunner } = require("../src/main/transcribe-handler");

function assertTimings(timings) {
  assert.deepEqual(Object.keys(timings), ["transcribeMs", "commandMs"]);
  assert.equal(Number.isInteger(timings.transcribeMs), true);
  assert.equal(Number.isInteger(timings.commandMs), true);
  assert.ok(timings.transcribeMs >= 0);
  assert.ok(timings.commandMs >= 0);
}

test("transcribes audio, processes the command, and returns safe result fields", async () => {
  const calls = { audio: null, command: null };
  const audio = new Uint8Array([1, 2, 3]);
  const runAudio = createAudioRunner({
    transcriber: {
      async transcribe(bytes) {
        calls.audio = bytes;
        return { ok: true, text: "open notepad", ignored: "field" };
      },
    },
    commandService: {
      async processCommand(text) {
        calls.command = text;
        return { ok: true, message: "Started notepad.", ignored: "field" };
      },
    },
  });

  const result = await runAudio(audio);
  assert.deepEqual(result, {
    ok: true,
    heard: "open notepad",
    message: "Started notepad.",
    timings: result.timings,
  });
  assertTimings(result.timings);
  assert.strictEqual(calls.audio, audio);
  assert.equal(calls.command, "open notepad");
});

test("returns the empty transcript response without processing a command", async () => {
  let commandCalls = 0;
  const runAudio = createAudioRunner({
    transcriber: { async transcribe() { return { ok: true, text: "  " }; } },
    commandService: {
      async processCommand() {
        commandCalls += 1;
        return { ok: true, message: "unused" };
      },
    },
  });

  const result = await runAudio(new Uint8Array());
  assert.deepEqual(
    { ok: result.ok, heard: result.heard, message: result.message },
    { ok: true, heard: "", message: "I didn't catch that." },
  );
  assertTimings(result.timings);
  assert.equal(result.timings.commandMs, 0);
  assert.equal(commandCalls, 0);
});

test("maps transcriber exceptions and malformed results to speech failures", async (t) => {
  await t.test("transcriber throws", async () => {
    const runAudio = createAudioRunner({
      transcriber: { async transcribe() { throw new Error("sensitive"); } },
      commandService: { async processCommand() { throw new Error("unused"); } },
    });

    const result = await runAudio(new Uint8Array());
    assert.deepEqual(
      { ok: result.ok, heard: result.heard, message: result.message },
      {
        ok: false,
        heard: "",
        message: "Speech recognition failed. Please try again.",
      },
    );
    assertTimings(result.timings);
    assert.equal(result.timings.commandMs, 0);
  });

  await t.test("transcriber returns a malformed result", async () => {
    const runAudio = createAudioRunner({
      transcriber: { async transcribe() { return { ok: true, text: 42 }; } },
      commandService: { async processCommand() { throw new Error("unused"); } },
    });

    const result = await runAudio(new Uint8Array());
    assert.deepEqual(
      { ok: result.ok, heard: result.heard, message: result.message },
      {
        ok: false,
        heard: "",
        message: "Speech recognition failed. Please try again.",
      },
    );
    assertTimings(result.timings);
    assert.equal(result.timings.commandMs, 0);
  });
});

test("maps command exceptions and malformed results to command failures", async (t) => {
  await t.test("command service throws", async () => {
    const runAudio = createAudioRunner({
      transcriber: { async transcribe() { return { ok: true, text: "hello" }; } },
      commandService: { async processCommand() { throw new Error("sensitive"); } },
    });

    const result = await runAudio(new Uint8Array());
    assert.deepEqual(
      { ok: result.ok, heard: result.heard, message: result.message },
      {
        ok: false,
        heard: "hello",
        message: "The command could not be completed.",
      },
    );
    assertTimings(result.timings);
  });

  await t.test("command service returns a malformed result", async () => {
    const runAudio = createAudioRunner({
      transcriber: { async transcribe() { return { ok: true, text: "hello" }; } },
      commandService: { async processCommand() { return { ok: "yes", message: 3 }; } },
    });

    const result = await runAudio(new Uint8Array());
    assert.deepEqual(
      { ok: result.ok, heard: result.heard, message: result.message },
      {
        ok: false,
        heard: "hello",
        message: "The command could not be completed.",
      },
    );
    assertTimings(result.timings);
  });
});

test("rejects factories without the required methods", () => {
  assert.throws(
    () => createAudioRunner({ commandService: { processCommand() {} } }),
    /A transcriber with a transcribe method is required\./,
  );
  assert.throws(
    () => createAudioRunner({ transcriber: { transcribe() {} } }),
    /A command service with a processCommand method is required\./,
  );
});
