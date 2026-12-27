"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");

const MAX_SPEAK_CHARS = 500;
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
  scriptPath = path.join(__dirname, "../../scripts/speak.ps1"),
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
  let active = null;
  let generation = 0;

  function killActive() {
    const current = active;
    active = null;
    if (!current) {
      return;
    }
    clearTimeout(current.timer);
    try {
      current.child.kill();
    } catch {
      // The process may have already exited.
    }
    current.resolve({ ok: false, cancelled: true });
  }

  function stop() {
    generation += 1;
    killActive();
  }

  function setEnabled(value) {
    if (typeof value !== "boolean") {
      return { ...INVALID_ENABLED, enabled };
    }
    enabled = value;
    if (!enabled) {
      stop();
    }
    return { ok: true, enabled };
  }

  function isEnabled() {
    return enabled;
  }

  function isSpeaking() {
    return active !== null;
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

    const currentGeneration = ++generation;
    killActive();

    return new Promise((resolve) => {
      let child;
      let timer;
      let settled = false;

      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (active && active.generation === currentGeneration) {
          active = null;
        }
        resolve(result);
      };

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
            stdio: ["pipe", "ignore", "ignore"],
          },
        );
      } catch {
        finish({ ...FAILURE });
        return;
      }

      active = { child, timer: null, generation: currentGeneration, resolve: finish };

      child.once("error", () => finish({ ...FAILURE }));
      child.once("close", (code) => {
        finish(code === 0 ? { ok: true } : { ...FAILURE });
      });

      if (child.stdin) {
        if (typeof child.stdin.on === "function") {
          child.stdin.on("error", () => {
            // Child may exit before finishing stdin reads.
          });
        }
        try {
          child.stdin.end(cleaned, "utf8");
        } catch {
          try {
            child.kill();
          } catch {
            // Ignore cleanup failure.
          }
          finish({ ...FAILURE });
          return;
        }
      }

      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // The operation still fails if the process cannot be killed.
        }
        finish({ ...FAILURE });
      }, timeoutMs);

      if (active && active.generation === currentGeneration) {
        active.timer = timer;
      }
    });
  }

  return { speak, stop, setEnabled, isEnabled, isSpeaking };
}

module.exports = { MAX_SPEAK_CHARS, sanitizeSpeechText, createSpeaker };
