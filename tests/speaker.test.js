"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { MAX_SPEAK_CHARS, sanitizeSpeechText, createSpeaker } = require("../src/core/speaker");

function createFakeChild() {
  const child = new EventEmitter();
  child.killed = false;
  child.stdinData = [];
  child.stdin = new EventEmitter();
  child.stdin.end = (chunk, encoding) => {
    child.stdinData.push({ chunk, encoding });
  };
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

test("sanitizeSpeechText strips control characters, collapses whitespace, and caps length", () => {
  assert.equal(sanitizeSpeechText(null), "");
  assert.equal(sanitizeSpeechText("   \n\t  "), "");
  assert.equal(sanitizeSpeechText("Hello\u0000\n  world!\t"), "Hello world!");

  const long = "a".repeat(MAX_SPEAK_CHARS + 50);
  const cleaned = sanitizeSpeechText(long);
  assert.equal(cleaned.length, MAX_SPEAK_CHARS);
});

test("spawns PowerShell with fixed args, shell disabled, and writes UTF-8 text to stdin", async () => {
  const calls = [];
  const child = createFakeChild();
  const speaker = createSpeaker({
    platform: "win32",
    scriptPath: "C:\\spark\\scripts\\speak.ps1",
    powershellPath: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    spawnImpl(command, args, options) {
      calls.push({ command, args, options });
      return child;
    },
  });

  const promise = speaker.speak("Hello $(Get-Process); `world`");
  assert.equal(speaker.isSpeaking(), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    command: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      "C:\\spark\\scripts\\speak.ps1",
    ],
    options: {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    },
  });
  assert.deepEqual(child.stdinData, [
    { chunk: "Hello $(Get-Process); `world`", encoding: "utf8" },
  ]);

  child.emit("close", 0);
  assert.deepEqual(await promise, { ok: true });
  assert.equal(speaker.isSpeaking(), false);
});

test("starting a new reply cancels the active speech process", async () => {
  const children = [];
  const speaker = createSpeaker({
    platform: "win32",
    spawnImpl() {
      const child = createFakeChild();
      children.push(child);
      return child;
    },
  });

  const first = speaker.speak("First reply");
  const second = speaker.speak("Second reply");

  assert.equal(children[0].killed, true);
  assert.deepEqual(await first, { ok: false, cancelled: true });

  // Late close from the killed first process must not clear the second active reply.
  children[0].emit("close", 1);
  assert.equal(speaker.isSpeaking(), true);

  children[1].emit("close", 0);
  assert.deepEqual(await second, { ok: true });
  assert.equal(speaker.isSpeaking(), false);
});

test("setEnabled validates booleans, skips speech when disabled, and stops active speech", async () => {
  const child = createFakeChild();
  let spawns = 0;
  const speaker = createSpeaker({
    platform: "win32",
    spawnImpl() {
      spawns += 1;
      return child;
    },
  });

  assert.deepEqual(speaker.setEnabled("no"), {
    ok: false,
    enabled: true,
    message: "Invalid request.",
  });

  const pending = speaker.speak("Speaking now");
  assert.deepEqual(speaker.setEnabled(false), { ok: true, enabled: false });
  assert.equal(child.killed, true);
  assert.deepEqual(await pending, { ok: false, cancelled: true });

  assert.deepEqual(await speaker.speak("Ignored while muted"), {
    ok: false,
    skipped: true,
  });
  assert.equal(spawns, 1);

  assert.deepEqual(speaker.setEnabled(true), { ok: true, enabled: true });
  assert.equal(speaker.isEnabled(), true);
});

test("handles non-Windows platforms, blank text, spawn errors, non-zero exit, and timeouts", async () => {
  const macSpeaker = createSpeaker({
    platform: "darwin",
    spawnImpl() {
      throw new Error("should not spawn");
    },
  });
  assert.deepEqual(await macSpeaker.speak("Hello"), {
    ok: false,
    message: "Spoken replies require Windows.",
  });

  let spawned = 0;
  const blankSpeaker = createSpeaker({
    platform: "win32",
    spawnImpl() {
      spawned += 1;
      return createFakeChild();
    },
  });
  assert.deepEqual(await blankSpeaker.speak("   "), { ok: false, skipped: true });
  assert.equal(spawned, 0);

  const throwingSpeaker = createSpeaker({
    platform: "win32",
    spawnImpl() {
      throw new Error("spawn failure");
    },
  });
  assert.deepEqual(await throwingSpeaker.speak("Hello"), {
    ok: false,
    message: "Could not speak the reply.",
  });

  const errorChild = createFakeChild();
  const errorSpeaker = createSpeaker({
    platform: "win32",
    spawnImpl: () => errorChild,
  });
  const errorPromise = errorSpeaker.speak("Hello");
  errorChild.stdin.emit("error", new Error("EPIPE"));
  errorChild.emit("error", new Error("failed"));
  assert.deepEqual(await errorPromise, {
    ok: false,
    message: "Could not speak the reply.",
  });

  const failChild = createFakeChild();
  const failSpeaker = createSpeaker({
    platform: "win32",
    spawnImpl: () => failChild,
  });
  const failPromise = failSpeaker.speak("Hello");
  failChild.emit("close", 1);
  assert.deepEqual(await failPromise, {
    ok: false,
    message: "Could not speak the reply.",
  });

  const slowChild = createFakeChild();
  const slowSpeaker = createSpeaker({
    platform: "win32",
    timeoutMs: 15,
    spawnImpl: () => slowChild,
  });
  const timeoutResult = await slowSpeaker.speak("Too slow");
  assert.equal(slowChild.killed, true);
  assert.deepEqual(timeoutResult, {
    ok: false,
    message: "Could not speak the reply.",
  });
});
