"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");

const FAILURE = { ok: false, message: "I couldn't change the volume." };
const BUSY = { ok: false, message: "Still changing the volume." };
const INVALID_LEVEL = { ok: false, message: "Volume must be between 0 and 100." };

function createVolumeAdapter({
  spawnImpl = spawn,
  scriptPath = path.join(__dirname, "../../scripts/volume-keys.ps1"),
  powershellPath = path.join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  ),
  timeoutMs = 15000,
} = {}) {
  let busy = false;

  function run(down, up) {
    if (busy) {
      return Promise.resolve({ ...BUSY });
    }

    busy = true;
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
        busy = false;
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
            "-Down",
            String(down),
            "-Up",
            String(up),
          ],
          {
            shell: false,
            windowsHide: true,
            stdio: "ignore",
          },
        );
      } catch {
        finish({ ...FAILURE });
        return;
      }

      child.once("error", () => finish({ ...FAILURE }));
      child.once("close", (code) => {
        finish(code === 0 ? { ok: true } : { ...FAILURE });
      });

      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // The operation still fails if the process cannot be killed.
        }
        finish({ ...FAILURE });
      }, timeoutMs);
    });
  }

  async function volumeUp() {
    const result = await run(0, 5);
    return result.ok ? { ok: true, message: "Volume up." } : result;
  }

  async function volumeDown() {
    const result = await run(5, 0);
    return result.ok ? { ok: true, message: "Volume down." } : result;
  }

  async function setVolume(level) {
    if (!Number.isInteger(level) || level < 0 || level > 100) {
      return { ...INVALID_LEVEL };
    }
    const result = await run(50, Math.round(level / 2));
    return result.ok
      ? { ok: true, message: "Volume set to about " + level + " percent." }
      : result;
  }

  return { setVolume, volumeUp, volumeDown };
}

const defaultAdapter = createVolumeAdapter();
const { setVolume, volumeUp, volumeDown } = defaultAdapter;

module.exports = { setVolume, volumeUp, volumeDown, createVolumeAdapter };
