"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHandsFreeService } = require("../src/main/handsfree-service");

function makeRunners({
  wakeScore = 0.1,
  runMel,
  runVad,
} = {}) {
  const melInputs = [];
  const disposals = { wake: 0, speech: 0 };
  return {
    melInputs,
    disposals,
    runners: {
      wake: {
        runMel: async (samples) => {
          if (samples.length !== 64000) {
            melInputs.push(new Float32Array(samples));
          }
          if (runMel) {
            return runMel(samples);
          }
          return new Float32Array(
            Math.max(0, Math.floor(samples.length / 160) - 3) * 32,
          );
        },
        runEmbedding: async () => new Float32Array(96),
        runWake: async () => wakeScore,
        dispose: async () => {
          disposals.wake += 1;
        },
      },
      speech: {
        runVad:
          runVad ||
          (async ({ frame }) => ({
            probability: frame.some((sample) => sample > 0.02) ? 0.9 : 0.1,
            h: new Float32Array(128),
            c: new Float32Array(128),
          })),
        dispose: async () => {
          disposals.speech += 1;
        },
      },
    },
  };
}

function makeService(options = {}) {
  const runners = options.runners || makeRunners();
  const calls = {
    loads: 0,
    sent: [],
    errors: [],
    runAudio: [],
    encoded: [],
  };
  const service = createHandsFreeService({
    loadRunners: async () => {
      calls.loads += 1;
      if (options.loadRunners) {
        return options.loadRunners(calls.loads);
      }
      return runners.runners;
    },
    runAudio: async (audio) => {
      calls.runAudio.push(new Uint8Array(audio));
      if (options.runAudio) {
        return options.runAudio(audio);
      }
      return { ok: true, heard: "hello", message: "done", timings: {} };
    },
    encodeWav: (samples) => {
      calls.encoded.push(new Float32Array(samples));
      if (options.encodeWav) {
        return options.encodeWav(samples);
      }
      return new ArrayBuffer(44 + samples.length * 2);
    },
    sendState: (payload) => calls.sent.push(payload),
    logError: (error) => calls.errors.push(error),
  });
  return { service, calls, runners };
}

function pcmBytes(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(index * 2, samples[index], true);
  }
  return bytes;
}

function withTimeout(promise, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), 1000);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

test("loads runners lazily and reuses them across enable and disable", async () => {
  const { service, calls } = makeService();
  assert.equal(service.getState(), "off");
  assert.equal(calls.loads, 0);

  assert.deepEqual(await service.setEnabled(true), { ok: true, state: "listening" });
  assert.deepEqual(await service.setEnabled(false), { ok: true, state: "off" });
  assert.deepEqual(await service.setEnabled(true), { ok: true, state: "listening" });
  assert.equal(calls.loads, 1);
});

test("serializes concurrent enable and disable requests", async () => {
  let finishLoad;
  let startedLoad;
  const loadStarted = new Promise((resolve) => {
    startedLoad = resolve;
  });
  const loadResult = new Promise((resolve) => {
    finishLoad = resolve;
  });
  const runnerSet = makeRunners();
  const { service, calls } = makeService({
    loadRunners: async () => {
      startedLoad();
      return loadResult;
    },
  });
  const enable = service.setEnabled(true);
  const disable = service.setEnabled(false);

  await withTimeout(loadStarted, "runner load");
  finishLoad(runnerSet.runners);
  assert.deepEqual(await enable, { ok: true, state: "listening" });
  assert.deepEqual(await disable, { ok: true, state: "off" });
  assert.equal(calls.loads, 1);
});

test("model loading failure reports a generic state and a later retry succeeds", async () => {
  const runnerSet = makeRunners();
  const { service, calls } = makeService({
    loadRunners: async (attempt) => {
      if (attempt === 1) {
        throw new Error("private model path");
      }
      return runnerSet.runners;
    },
  });

  assert.deepEqual(await service.setEnabled(true), { ok: false, state: "off" });
  assert.deepEqual(calls.sent, [{
    state: "off",
    error: "Hands-free models could not be loaded.",
  }]);
  assert.match(calls.errors[0].message, /private model path/);
  assert.deepEqual(await service.setEnabled(true), { ok: true, state: "listening" });
  assert.equal(calls.loads, 2);
});

test("rejects non-boolean enable requests without loading runners", async () => {
  const { service, calls } = makeService();

  assert.deepEqual(await service.setEnabled("true"), {
    ok: false,
    state: "off",
    message: "Invalid request.",
  });
  assert.equal(calls.loads, 0);
  assert.deepEqual(calls.sent, []);
});

test("drops invalid PCM payloads and audio while disabled", async () => {
  const runnerSet = makeRunners();
  const { service, calls } = makeService({ runners: runnerSet });
  const valid = new ArrayBuffer(2);
  await service.handleAudio(valid);
  assert.equal(calls.loads, 0);

  await service.setEnabled(true);
  await service.handleAudio("audio");
  await service.handleAudio(new Uint8Array(0));
  await service.handleAudio(new Uint8Array(1));
  await service.handleAudio(new ArrayBuffer(32770));

  assert.equal(runnerSet.melInputs.length, 0);
  assert.deepEqual(await service.setEnabled(false), { ok: true, state: "off" });
  await service.handleAudio(valid);
  assert.equal(runnerSet.melInputs.length, 0);
});

test("decodes little-endian int16 samples from an unaligned Uint8Array view", async () => {
  const runnerSet = makeRunners();
  const { service } = makeService({ runners: runnerSet });
  await service.setEnabled(true);

  const expected = [-32768, -1, 0, 1, 32767];
  const backing = new Uint8Array(2 * 1280 + 5);
  const bytes = backing.subarray(3, 3 + 2 * 1280);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < expected.length; index += 1) {
    view.setInt16(index * 2, expected[index], true);
  }

  await service.handleAudio(bytes);

  assert.deepEqual(
    Array.from(runnerSet.melInputs[0].subarray(0, expected.length)),
    expected,
  );
});

test("sends sanitized state and result payloads with capped strings", async () => {
  const runnerSet = makeRunners({ wakeScore: 0.9 });
  const longText = "x".repeat(600);
  const { service, calls } = makeService({
    runners: runnerSet,
    runAudio: async () => ({
      ok: "invalid",
      heard: longText,
      message: 17,
      timings: { transcribeMs: 1234.6, commandMs: -5 },
    }),
  });
  await service.setEnabled(true);

  for (let index = 0; index < 6; index += 1) {
    await service.handleAudio(pcmBytes(new Int16Array(1280)));
  }
  await service.handleAudio(pcmBytes(new Int16Array(1600)));
  const recording = new Int16Array(28 * 480);
  recording.fill(1000, 0, 8 * 480);
  await service.handleAudio(pcmBytes(recording));

  const resultState = calls.sent.find((payload) => payload.reason === "end-of-speech");
  assert.deepEqual(resultState, {
    state: "processing",
    reason: "end-of-speech",
    result: {
      ok: false,
      heard: longText.slice(0, 500),
      message: "",
      timings: { transcribeMs: 1235, commandMs: 0 },
    },
  });
  assert.ok(calls.sent.every((payload) => Object.keys(payload).every((key) =>
    ["state", "reason", "result", "error"].includes(key),
  )));
});

test("internal session errors log details but send only the generic error", async () => {
  const runnerSet = makeRunners({
    runMel: async () => {
      throw new Error("secret model error");
    },
  });
  const { service, calls } = makeService({ runners: runnerSet });
  await service.setEnabled(true);
  await service.handleAudio(pcmBytes(new Int16Array(1280)));

  assert.match(calls.errors[0].message, /secret model error/);
  const errorState = calls.sent.find((payload) => payload.error);
  assert.deepEqual(errorState, {
    state: "off",
    error: "Hands-free stopped because of an internal error.",
  });
  assert.equal(JSON.stringify(calls.sent).includes("secret model error"), false);
});

test("dispose is safe before and after loading", async () => {
  const before = makeService();
  await assert.doesNotReject(before.service.dispose());
  assert.equal(before.calls.loads, 0);

  const after = makeService();
  await after.service.setEnabled(true);
  await assert.doesNotReject(after.service.dispose());
  assert.equal(after.service.getState(), "off");
  assert.deepEqual(after.runners.disposals, { wake: 1, speech: 1 });
});

test("passes waitBeforeListening through and validates its type", async () => {
  const serviceOptions = {
    loadRunners: async () => makeRunners({ wakeScore: 0.9 }).runners,
    runAudio: async () => ({ ok: true, heard: "hello", message: "done", timings: {} }),
    encodeWav: () => new ArrayBuffer(44),
    sendState() {},
  };
  assert.throws(
    () => createHandsFreeService({ ...serviceOptions, waitBeforeListening: true }),
    /waitBeforeListening must be a function/,
  );

  let signalWaitStarted;
  const started = new Promise((resolve) => {
    signalWaitStarted = resolve;
  });
  let releaseWait;
  const waitForSpeech = new Promise((resolve) => {
    releaseWait = resolve;
  });
  let waitCalls = 0;
  const service = createHandsFreeService({
    ...serviceOptions,
    waitBeforeListening: () => {
      waitCalls += 1;
      signalWaitStarted();
      return waitForSpeech;
    },
  });
  await service.setEnabled(true);
  for (let index = 0; index < 6; index += 1) {
    await service.handleAudio(pcmBytes(new Int16Array(1280)));
  }
  await service.handleAudio(pcmBytes(new Int16Array(1600)));

  const recording = new Int16Array(28 * 480);
  recording.fill(1000, 0, 8 * 480);
  const processing = service.handleAudio(pcmBytes(recording));
  await withTimeout(started, "service speech wait start");
  assert.equal(service.getState(), "processing");
  assert.equal(waitCalls, 1);

  releaseWait();
  await withTimeout(processing, "service speech wait completion");
  assert.equal(service.getState(), "listening");
  await service.dispose();
});
