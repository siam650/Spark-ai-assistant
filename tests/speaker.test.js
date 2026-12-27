"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { MAX_SPEAK_CHARS, sanitizeSpeechText, createSpeaker } = require("../src/core/speaker");

function createFakeChild() {
  const child = new EventEmitter();
  child.killed = false;
  child.writes = [];
  child.stdin = new EventEmitter();
  child.stdin.write = (line) => {
    child.writes.push(line);
    return true;
  };
  child.stdout = new EventEmitter();
  child.kill = () => {
    child.killed = true;
    return true;
  };
  return child;
}

function createFakeSpeaker(options = {}) {
  const children = [];
  const calls = [];
  const speaker = createSpeaker({
    platform: "win32",
    spawnImpl(command, args, spawnOptions) {
      calls.push({ command, args, options: spawnOptions });
      if (options.spawnImpl) {
        return options.spawnImpl(command, args, spawnOptions, children);
      }
      const child = createFakeChild();
      children.push(child);
      return child;
    },
    ...options,
  });
  return { speaker, children, calls };
}

function announceReady(child) {
  child.stdout.emit("data", Buffer.from("READY\n", "ascii"));
}

function announceDone(child, id) {
  child.stdout.emit("data", Buffer.from(`DONE ${id}\n`, "ascii"));
}

test("sanitizeSpeechText strips control characters, collapses whitespace, and caps length", () => {
  assert.equal(sanitizeSpeechText(null), "");
  assert.equal(sanitizeSpeechText("   \n\t  "), "");
  assert.equal(sanitizeSpeechText("Hello\u0000\n  world!\t"), "Hello world!");
  assert.equal(sanitizeSpeechText("a".repeat(MAX_SPEAK_CHARS + 50)).length, MAX_SPEAK_CHARS);
});

test("uses fixed PowerShell invocation and reuses one worker across UTF-8 SAY lines", async () => {
  const { speaker, children, calls } = createFakeSpeaker({
    scriptPath: "C:\\spark\\scripts\\speak-worker.ps1",
    powershellPath: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  });
  const firstText = "Héllo\n$(Get-Process); `world`";
  const first = speaker.speak(firstText);
  const child = children[0];

  assert.deepEqual(calls, [{
    command: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      "C:\\spark\\scripts\\speak-worker.ps1",
    ],
    options: {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  }]);

  announceReady(child);
  await Promise.resolve();
  const firstCleaned = sanitizeSpeechText(firstText);
  assert.equal(
    child.writes[0],
    `SAY 1 ${Buffer.from(firstCleaned, "utf8").toString("base64")}\n`,
  );
  assert.equal(child.writes[0].includes(firstText), false);
  child.stdout.emit("data", Buffer.from("garbage\nDONE 999\n", "ascii"));
  assert.equal(speaker.isSpeaking(), true);
  announceDone(child, 1);
  assert.deepEqual(await first, { ok: true });

  const second = speaker.speak("Second");
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(child.writes[1], `SAY 2 ${Buffer.from("Second").toString("base64")}\n`);
  announceDone(child, 2);
  assert.deepEqual(await second, { ok: true });
});

test("discards oversized stdout lines and resumes parsing protocol lines", async () => {
  const { speaker, children } = createFakeSpeaker();
  const warmed = speaker.prewarm();
  const child = children[0];
  child.stdout.emit("data", Buffer.from("x".repeat(65537), "ascii"));
  child.stdout.emit("data", Buffer.from("\nREADY\n", "ascii"));
  await warmed;
  assert.equal(child.killed, false);
});

test("a second speak cancels the first and writes the replacement without another spawn", async () => {
  const { speaker, children, calls } = createFakeSpeaker();
  const first = speaker.speak("First reply");
  const activeChild = children[0];
  announceReady(activeChild);
  await Promise.resolve();

  const second = speaker.speak("Second reply");
  assert.deepEqual(await first, { ok: false, cancelled: true });
  await Promise.resolve();
  assert.equal(activeChild.writes[1], `SAY 2 ${Buffer.from("Second reply").toString("base64")}\n`);
  assert.equal(calls.length, 1);
  announceDone(activeChild, 1);
  assert.equal(speaker.isSpeaking(), true);
  announceDone(activeChild, 2);
  assert.deepEqual(await second, { ok: true });
});

test("stop sends STOP and resolves the pending utterance as cancelled", async () => {
  const { speaker, children } = createFakeSpeaker();
  const pending = speaker.speak("Speaking now");
  const child = children[0];
  announceReady(child);
  await Promise.resolve();
  speaker.stop();
  assert.equal(child.writes[1], "STOP\n");
  assert.deepEqual(await pending, { ok: false, cancelled: true });
  assert.equal(speaker.isSpeaking(), false);
});

test("setEnabled requires a boolean and disabling stops then kills the worker", async () => {
  const { speaker, children } = createFakeSpeaker();
  assert.deepEqual(speaker.setEnabled("no"), {
    ok: false,
    enabled: true,
    message: "Invalid request.",
  });
  const pending = speaker.speak("Speaking now");
  const child = children[0];
  announceReady(child);
  await Promise.resolve();
  assert.deepEqual(speaker.setEnabled(false), { ok: true, enabled: false });
  assert.equal(child.writes[1], "STOP\n");
  assert.equal(child.killed, true);
  assert.deepEqual(await pending, { ok: false, cancelled: true });
  assert.deepEqual(await speaker.speak("Muted"), { ok: false, skipped: true });
  assert.equal(speaker.setEnabled(true).enabled, true);
});

test("worker exit fails pending speech and the next speak starts a fresh worker", async () => {
  const { speaker, children } = createFakeSpeaker();
  const first = speaker.speak("First");
  const firstChild = children[0];
  announceReady(firstChild);
  await Promise.resolve();
  firstChild.emit("exit", 1);
  assert.deepEqual(await first, {
    ok: false,
    message: "Could not speak the reply.",
  });

  const second = speaker.speak("Next");
  const secondChild = children[1];
  announceReady(secondChild);
  await Promise.resolve();
  announceDone(secondChild, 2);
  assert.deepEqual(await second, { ok: true });
});

test("timeouts kill the worker and resolve with failure", async () => {
  const { speaker, children } = createFakeSpeaker({ timeoutMs: 15 });
  const result = await speaker.speak("Too slow");
  assert.equal(children[0].killed, true);
  assert.deepEqual(result, { ok: false, message: "Could not speak the reply." });
});

test("spawn throwing resolves failure", async () => {
  const speaker = createSpeaker({
    platform: "win32",
    spawnImpl() {
      throw new Error("spawn failure");
    },
  });
  assert.deepEqual(await speaker.speak("Hello"), {
    ok: false,
    message: "Could not speak the reply.",
  });
  await assert.doesNotReject(speaker.prewarm());
});

test("non-Windows platform skips worker startup and rejects spoken replies", async () => {
  let spawns = 0;
  const speaker = createSpeaker({
    platform: "darwin",
    spawnImpl() {
      spawns += 1;
      throw new Error("should not spawn");
    },
  });
  assert.deepEqual(await speaker.speak("Hello"), {
    ok: false,
    message: "Spoken replies require Windows.",
  });
  await speaker.prewarm();
  assert.equal(spawns, 0);
});

test("prewarm resolves on READY and on worker failure", async () => {
  const { speaker, children } = createFakeSpeaker();
  let resolved = false;
  const ready = speaker.prewarm().then(() => {
    resolved = true;
  });
  await Promise.resolve();
  assert.equal(resolved, false);
  announceReady(children[0]);
  await ready;
  assert.equal(resolved, true);

  const failed = createFakeSpeaker();
  const failureReady = failed.speaker.prewarm();
  failed.children[0].emit("error", new Error("failed"));
  await assert.doesNotReject(failureReady);
});

test("whenIdle resolves immediately and after matching DONE", async () => {
  const { speaker, children } = createFakeSpeaker();
  await speaker.whenIdle();
  const pending = speaker.speak("Working");
  const child = children[0];
  announceReady(child);
  await Promise.resolve();
  let idleResolved = false;
  const idle = speaker.whenIdle().then(() => {
    idleResolved = true;
  });
  await Promise.resolve();
  assert.equal(idleResolved, false);
  announceDone(child, 1);
  await Promise.all([pending, idle]);
  assert.equal(idleResolved, true);
});

test("dispose is safe before and after spawning", async () => {
  const unused = createFakeSpeaker();
  assert.doesNotThrow(() => unused.speaker.dispose());
  assert.equal(unused.calls.length, 0);

  const spawned = createFakeSpeaker();
  const pending = spawned.speaker.speak("Dispose me");
  const child = spawned.children[0];
  spawned.speaker.dispose();
  assert.equal(child.killed, true);
  assert.deepEqual(await pending, { ok: false, cancelled: true });
  assert.doesNotThrow(() => spawned.speaker.dispose());
});
