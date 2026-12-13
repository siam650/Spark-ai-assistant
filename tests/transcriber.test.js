"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const { createTranscriber } = require("../src/core/transcriber");
const { resolveTranscriberConfig } = require("../src/core/transcriber-config");

const whisperExe = "C:\\fake-whisper\\Release\\whisper-cli.exe";
const modelPath = "C:\\fake-whisper\\models\\ggml-base.en.bin";
const tmpDir = "C:\\fake-temp";

function makeWav(overrides = {}) {
  const wav = Buffer.alloc(1024);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(overrides.audioFormat === undefined ? 1 : overrides.audioFormat, 20);
  wav.writeUInt16LE(overrides.channels === undefined ? 1 : overrides.channels, 22);
  wav.writeUInt32LE(overrides.sampleRate === undefined ? 16000 : overrides.sampleRate, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(overrides.bitsPerSample === undefined ? 16 : overrides.bitsPerSample, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

function makeFs(existing = [whisperExe, modelPath]) {
  const files = new Map();
  const writes = [];
  const deletions = [];
  return {
    files,
    writes,
    deletions,
    existsSync: (file) => existing.includes(file),
    promises: {
      writeFile: async (file, contents) => {
        writes.push(file);
        files.set(file, Buffer.from(contents));
      },
      unlink: async (file) => {
        deletions.push(file);
        files.delete(file);
      },
    },
  };
}

function makeChild({ output = "", code = 0, afterSpawn } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  if (afterSpawn) {
    afterSpawn(child);
  } else {
    queueMicrotask(() => {
      if (output) child.stdout.emit("data", Buffer.from(output));
      child.emit("close", code);
    });
  }
  return child;
}

function makeTranscriber({ fsImpl = makeFs(), spawnImpl, timeoutMs = 100 } = {}) {
  return {
    fsImpl,
    transcriber: createTranscriber({
      fsImpl,
      tmpDir,
      whisperExe,
      modelPath,
      timeoutMs,
      spawnImpl: spawnImpl || (() => makeChild()),
    }),
  };
}

test("rejects malformed, unsupported, and out-of-range WAV inputs before writing", async (t) => {
  const invalidCases = [
    ["wrong sample rate", makeWav({ sampleRate: 44100 })],
    ["stereo", makeWav({ channels: 2 })],
    ["non-PCM format", makeWav({ audioFormat: 3 })],
    ["wrong bit depth", makeWav({ bitsPerSample: 8 })],
    ["too small", makeWav().subarray(0, 1000)],
    ["too large", Buffer.alloc(2 * 1024 * 1024 + 1)],
    ["not a WAV", Buffer.alloc(1024)],
    ["not a byte array", "audio data"],
    ["null input", null],
  ];

  for (const [label, input] of invalidCases) {
    await t.test(label, async () => {
      const { fsImpl, transcriber } = makeTranscriber();
      const result = await transcriber.transcribe(input);
      assert.deepEqual(result, { ok: false, message: "That recording could not be read." });
      assert.equal(fsImpl.writes.length, 0);
    });
  }
});

test("accepts a Uint8Array view of a valid WAV", async () => {
  const wav = makeWav();
  const backingBuffer = Buffer.concat([Buffer.from([0, 0]), wav, Buffer.from([0])]);
  const input = new Uint8Array(backingBuffer.buffer, backingBuffer.byteOffset + 2, wav.length);
  const { transcriber } = makeTranscriber({
    spawnImpl: () => makeChild({ output: "recognized words" }),
  });
  assert.deepEqual(await transcriber.transcribe(input), { ok: true, text: "recognized words" });
});

test("uses fixed Whisper arguments, disables the shell, and deletes the temp WAV on success", async () => {
  const fsImpl = makeFs();
  let invocation;
  const transcriber = createTranscriber({
    fsImpl,
    tmpDir,
    whisperExe,
    modelPath,
    spawnImpl: (...args) => {
      invocation = args;
      return makeChild({ output: "recognized words" });
    },
  });

  assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: "recognized words" });
  assert.equal(invocation[0], whisperExe);
  assert.deepEqual(invocation[1], [
    "-m",
    modelPath,
    "-f",
    fsImpl.writes[0],
    "-nt",
    "-np",
    "-l",
    "en",
  ]);
  assert.deepEqual(invocation[2], { shell: false });
  assert.equal(path.extname(fsImpl.writes[0]), ".wav");
  assert.match(path.basename(fsImpl.writes[0]), /^spark-transcribe-[a-f0-9]{32}\.wav$/);
  assert.deepEqual(fsImpl.deletions, fsImpl.writes);
  assert.equal(fsImpl.files.size, 0);
});

test("deletes the temporary WAV when Whisper fails", async () => {
  const { fsImpl, transcriber } = makeTranscriber({
    spawnImpl: () => makeChild({ code: 1 }),
  });
  assert.deepEqual(await transcriber.transcribe(makeWav()), {
    ok: false,
    message: "Speech recognition failed.",
  });
  assert.deepEqual(fsImpl.deletions, fsImpl.writes);
});

test("kills Whisper, reports a timeout, and deletes the temporary WAV", async () => {
  let child;
  const { fsImpl, transcriber } = makeTranscriber({
    timeoutMs: 5,
    spawnImpl: () =>
      makeChild({
        afterSpawn: (createdChild) => {
          child = createdChild;
        },
      }),
  });
  assert.deepEqual(await transcriber.transcribe(makeWav()), {
    ok: false,
    message: "Speech recognition timed out.",
  });
  assert.equal(child.killed, true);
  assert.deepEqual(fsImpl.deletions, fsImpl.writes);
});

test("returns blank text for blank markers and empty output", async (t) => {
  for (const output of ["[BLANK_AUDIO]", "(silence)", "[MUSIC]", "[Music]", ""]) {
    await t.test(JSON.stringify(output), async () => {
      const { transcriber } = makeTranscriber({
        spawnImpl: () => makeChild({ output }),
      });
      assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: "" });
    });
  }
});

test("returns blank text for exact phantom transcription phrases only", async (t) => {
  const blankPhrases = [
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
  ];

  for (const phrase of blankPhrases) {
    await t.test(phrase, async () => {
      const { transcriber } = makeTranscriber({
        spawnImpl: () => makeChild({ output: phrase }),
      });
      assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: "" });
    });
  }

  for (const output of [
    "Thank you.",
    "Thanks.",
    "Open notepad.",
    "The video ends with thanks for watching.",
  ]) {
    await t.test(output, async () => {
      const { transcriber } = makeTranscriber({
        spawnImpl: () => makeChild({ output }),
      });
      assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: output });
    });
  }
});

test("returns blank text for full sound descriptions in matching brackets", async (t) => {
  for (const output of [
    "(upbeat music)",
    "(clapping)",
    "[applause]",
    "[Music]",
    "*laughs*",
    "(Upbeat music).",
  ]) {
    await t.test(output, async () => {
      const { transcriber } = makeTranscriber({
        spawnImpl: () => makeChild({ output }),
      });
      assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: "" });
    });
  }
});

test("preserves transcripts that contain or only partly match a sound description", async (t) => {
  for (const output of [
    "open notepad (laughs)",
    "upbeat music)",
    "(clapping",
    "[applause",
    "*laughs",
    "Open Notepad.",
  ]) {
    await t.test(output, async () => {
      const { transcriber } = makeTranscriber({
        spawnImpl: () => makeChild({ output }),
      });
      assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: output });
    });
  }
});

test("ignores Whisper diagnostic lines and collapses transcript whitespace", async () => {
  const { transcriber } = makeTranscriber({
    spawnImpl: () =>
      makeChild({
        output: "read_audio_data: noisy detail\nwhisper_full: status\n  hello \n world  \n",
      }),
  });
  assert.deepEqual(await transcriber.transcribe(makeWav()), { ok: true, text: "hello world" });
});

test("caps the transcript at 500 characters", async () => {
  const { transcriber } = makeTranscriber({
    spawnImpl: () => makeChild({ output: "x".repeat(600) }),
  });
  const result = await transcriber.transcribe(makeWav());
  assert.equal(result.ok, true);
  assert.equal(result.text.length, 500);
});

test("kills Whisper and fails safely when stdout exceeds 16 KB", async () => {
  let child;
  const { fsImpl, transcriber } = makeTranscriber({
    spawnImpl: () =>
      makeChild({
        afterSpawn: (createdChild) => {
          child = createdChild;
        },
      }),
  });
  const pending = transcriber.transcribe(makeWav());
  await new Promise((resolve) => setImmediate(resolve));

  child.stdout.emit("data", Buffer.alloc(16 * 1024, 0x61));
  assert.equal(child.killed, false);
  child.stdout.emit("data", Buffer.from("x"));
  assert.deepEqual(await pending, { ok: false, message: "Speech recognition failed." });
  assert.equal(child.killed, true);
  assert.deepEqual(fsImpl.deletions, fsImpl.writes);
  assert.equal(fsImpl.files.size, 0);

  child.stdout.emit("data", Buffer.from("must not be collected"));
});

test("rejects a second simultaneous transcription as busy", async () => {
  let child;
  const { transcriber } = makeTranscriber({
    spawnImpl: () =>
      makeChild({
        afterSpawn: (createdChild) => {
          child = createdChild;
        },
      }),
  });
  const first = transcriber.transcribe(makeWav());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await transcriber.transcribe(makeWav()), {
    ok: false,
    message: "Spark is already listening.",
  });
  child.emit("close", 0);
  assert.deepEqual(await first, { ok: true, text: "" });
});

test("reports the friendly missing-model message when a configured file is absent", async () => {
  const fsImpl = makeFs([whisperExe]);
  const transcriber = createTranscriber({
    fsImpl,
    tmpDir,
    whisperExe,
    modelPath,
    spawnImpl: () => {
      throw new Error("must not spawn");
    },
  });
  assert.deepEqual(await transcriber.transcribe(makeWav()), {
    ok: false,
    message: "The speech model was not found.",
  });
  assert.equal(fsImpl.writes.length, 0);
});

test("resolves paths under SPARK_WHISPER_DIR and checks both files", () => {
  const dir = "C:\\custom-whisper";
  const customExe = path.join(dir, "Release", "whisper-cli.exe");
  const customModel = path.join(dir, "models", "ggml-base.en.bin");
  const result = resolveTranscriberConfig({
    env: { SPARK_WHISPER_DIR: dir },
    fsImpl: makeFs([customExe, customModel]),
  });
  assert.deepEqual(result, { ok: true, whisperExe: customExe, modelPath: customModel });
  assert.deepEqual(
    resolveTranscriberConfig({
      env: { SPARK_WHISPER_DIR: dir },
      fsImpl: makeFs([customExe]),
    }),
    { ok: false, message: "The speech model was not found." },
  );
});

test("uses the documented default Whisper executable and model paths", () => {
  const checkedPaths = [];
  const result = resolveTranscriberConfig({
    env: {},
    fsImpl: {
      existsSync: (file) => {
        checkedPaths.push(file);
        return true;
      },
    },
  });
  assert.deepEqual(result, {
    ok: true,
    whisperExe: "E:\\SPARK\\tools\\whisper\\Release\\whisper-cli.exe",
    modelPath: "E:\\SPARK\\tools\\whisper\\models\\ggml-base.en.bin",
  });
  assert.deepEqual(checkedPaths, [result.whisperExe, result.modelPath]);
});
