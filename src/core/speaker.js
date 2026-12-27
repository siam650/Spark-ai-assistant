"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");

const MAX_SPEAK_CHARS = 500;
const MAX_STDOUT_LINE_BYTES = 64 * 1024;
const FAILURE = { ok: false, message: "Could not speak the reply." };
const UNSUPPORTED_PLATFORM = { ok: false, message: "Spoken replies require Windows." };
const INVALID_ENABLED = { ok: false, message: "Invalid request." };

function sanitizeSpeechText(text) {
  if (typeof text !== "string") {
    return "";
  }
  const cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "";
  }
  return cleaned.length > MAX_SPEAK_CHARS ? cleaned.slice(0, MAX_SPEAK_CHARS) : cleaned;
}

function defaultPowershellPath() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function createSpeaker({
  spawnImpl = spawn,
  scriptPath = path.join(__dirname, "../../scripts/speak-worker.ps1"),
  powershellPath = defaultPowershellPath(),
  timeoutMs = 30000,
  platform = process.platform,
  initialEnabled = true,
} = {}) {
  if (typeof spawnImpl !== "function") {
    throw new TypeError("spawnImpl must be a function.");
  }
  if (typeof scriptPath !== "string" || !scriptPath) {
    throw new TypeError("scriptPath must be a non-empty string.");
  }
  if (typeof powershellPath !== "string" || !powershellPath) {
    throw new TypeError("powershellPath must be a non-empty string.");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("timeoutMs must be a positive number.");
  }
  if (typeof initialEnabled !== "boolean") {
    throw new TypeError("initialEnabled must be a boolean.");
  }

  let enabled = initialEnabled;
  let worker = null;
  let pending = null;
  let nextId = 1;
  const idleWaiters = new Set();

  function resolveIdleWaiters() {
    if (pending) {
      return;
    }
    for (const resolve of idleWaiters) {
      resolve();
    }
    idleWaiters.clear();
  }

  function settlePending(current, result) {
    if (!current || pending !== current) {
      return;
    }
    pending = null;
    clearTimeout(current.timer);
    current.resolve(result);
    resolveIdleWaiters();
  }

  function safeKill(current) {
    try {
      current.child.kill();
    } catch {
      // The process may already have exited.
    }
  }

  function failWorker(current, kill = false) {
    if (!current || current.ended) {
      return;
    }
    current.ended = true;
    if (worker === current) {
      worker = null;
    }
    current.resolveReady(false);
    if (pending && pending.worker === current) {
      settlePending(pending, { ...FAILURE });
    }
    if (kill) {
      safeKill(current);
    }
  }

  function processStdoutLine(current, line) {
    if (line.endsWith("\r")) {
      line = line.slice(0, -1);
    }
    if (line === "READY") {
      if (!current.ready && !current.ended) {
        current.ready = true;
        current.resolveReady(true);
      }
      return;
    }
    const match = /^DONE ([1-9]\d*)$/.exec(line);
    if (!match || !pending || pending.worker !== current) {
      return;
    }
    if (Number(match[1]) === pending.id) {
      settlePending(pending, { ok: true });
    }
  }

  function consumeStdout(current, data) {
    if (current.ended) {
      return;
    }
    let remaining = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
    while (remaining.length > 0) {
      if (current.discardingStdoutLine) {
        const newline = remaining.indexOf("\n");
        if (newline === -1) {
          return;
        }
        remaining = remaining.slice(newline + 1);
        current.discardingStdoutLine = false;
        continue;
      }

      const newline = remaining.indexOf("\n");
      if (newline === -1) {
        current.stdoutBuffer += remaining;
        if (Buffer.byteLength(current.stdoutBuffer, "utf8") > MAX_STDOUT_LINE_BYTES) {
          current.stdoutBuffer = "";
          current.discardingStdoutLine = true;
        }
        return;
      }

      const line = current.stdoutBuffer + remaining.slice(0, newline);
      current.stdoutBuffer = "";
      remaining = remaining.slice(newline + 1);
      if (Buffer.byteLength(line, "utf8") <= MAX_STDOUT_LINE_BYTES) {
        processStdoutLine(current, line);
      }
    }
  }

  function startWorker() {
    if (worker && !worker.ended) {
      return worker;
    }

    let child;
    try {
      child = spawnImpl(
        powershellPath,
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          scriptPath,
        ],
        {
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
    } catch {
      return null;
    }

    let resolveReady;
    const readyPromise = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const current = {
      child,
      ended: false,
      ready: false,
      readyPromise,
      resolveReady,
      stdoutBuffer: "",
      discardingStdoutLine: false,
    };
    worker = current;

    if (!child || !child.stdout || typeof child.stdout.on !== "function" ||
        !child.stdin || typeof child.stdin.write !== "function") {
      failWorker(current, true);
      return null;
    }

    child.stdout.on("data", (data) => consumeStdout(current, data));
    child.once("error", () => failWorker(current, true));
    child.once("exit", () => failWorker(current));
    child.once("close", () => failWorker(current));
    child.stdin.on("error", () => failWorker(current, true));
    return current;
  }

  function writeProtocol(current, line) {
    if (!current || current.ended) {
      return false;
    }
    try {
      current.child.stdin.write(line);
      return true;
    } catch {
      failWorker(current, true);
      return false;
    }
  }

  function stop() {
    if (pending) {
      settlePending(pending, { ok: false, cancelled: true });
    }
    if (worker && !worker.ended) {
      writeProtocol(worker, "STOP\n");
    }
  }

  function setEnabled(value) {
    if (typeof value !== "boolean") {
      return { ...INVALID_ENABLED, enabled };
    }
    enabled = value;
    if (!enabled) {
      stop();
      if (worker) {
        const current = worker;
        failWorker(current, true);
      }
    }
    return { ok: true, enabled };
  }

  function isEnabled() {
    return enabled;
  }

  function isSpeaking() {
    return pending !== null;
  }

  function speak(text) {
    if (!enabled) {
      return Promise.resolve({ ok: false, skipped: true });
    }
    if (platform !== "win32") {
      return Promise.resolve({ ...UNSUPPORTED_PLATFORM });
    }

    const cleaned = sanitizeSpeechText(text);
    if (!cleaned) {
      return Promise.resolve({ ok: false, skipped: true });
    }

    const id = nextId;
    nextId = nextId >= 2147483647 ? 1 : nextId + 1;
    if (pending) {
      settlePending(pending, { ok: false, cancelled: true });
    }

    return new Promise((resolve) => {
      const currentWorker = startWorker();
      if (!currentWorker) {
        resolve({ ...FAILURE });
        return;
      }

      const current = { id, worker: currentWorker, resolve, timer: null };
      pending = current;
      current.timer = setTimeout(() => {
        if (pending === current) {
          failWorker(currentWorker, true);
        }
      }, timeoutMs);

      currentWorker.readyPromise.then((ready) => {
        if (!ready || pending !== current || currentWorker.ended) {
          return;
        }
        const encoded = Buffer.from(cleaned, "utf8").toString("base64");
        writeProtocol(currentWorker, `SAY ${id} ${encoded}\n`);
      });
    });
  }

  function prewarm() {
    if (!enabled || platform !== "win32") {
      return Promise.resolve();
    }
    const current = startWorker();
    return current ? current.readyPromise.then(() => undefined) : Promise.resolve();
  }

  function whenIdle() {
    if (!pending) {
      return Promise.resolve();
    }
    return new Promise((resolve) => idleWaiters.add(resolve));
  }

  function dispose() {
    try {
      stop();
      if (worker) {
        const current = worker;
        failWorker(current, true);
      }
    } catch {
      // Disposal is best-effort and must not throw.
    }
  }

  return {
    speak,
    stop,
    setEnabled,
    isEnabled,
    isSpeaking,
    prewarm,
    whenIdle,
    dispose,
  };
}

module.exports = { MAX_SPEAK_CHARS, sanitizeSpeechText, createSpeaker };
