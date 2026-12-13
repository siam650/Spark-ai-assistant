"use strict";

const { spawn } = require("node:child_process");
const { APP_NAMES } = require("./tool-registry");
const { resolveAppPath: defaultResolveAppPath } = require("./app-locations");

const APP_EXECUTABLES = Object.freeze({
  notepad: "notepad.exe",
  calc: "calc.exe",
  explorer: "explorer.exe",
  paint: "mspaint.exe",
});

const LAUNCHABLE_APPS = Object.freeze([
  ...Object.keys(APP_EXECUTABLES),
  "chrome",
  "code",
  "word",
]);

const FRIENDLY_NAMES = Object.freeze({
  chrome: "Chrome",
  code: "VS Code",
  word: "Word",
  spotify: "Spotify",
  discord: "Discord",
});

function failure(message) {
  return { ok: false, message };
}

function launchApp(
  application,
  {
    spawnImpl = spawn,
    resolveAppPath = defaultResolveAppPath,
  } = {},
) {
  if (!APP_NAMES.includes(application)) {
    return Promise.resolve(failure("application is not allowlisted"));
  }

  let executable = APP_EXECUTABLES[application];
  if (!executable && ["chrome", "code", "word"].includes(application)) {
    if (typeof resolveAppPath !== "function") {
      return Promise.resolve(failure("application launcher is not configured correctly"));
    }
    executable = resolveAppPath(application);
    if (!executable) {
      return Promise.resolve(
        failure("I couldn't find " + FRIENDLY_NAMES[application] + " on this computer."),
      );
    }
  } else if (application === "spotify" || application === "discord") {
    return Promise.resolve(
      failure("I couldn't find " + FRIENDLY_NAMES[application] + " on this computer."),
    );
  } else if (!executable) {
    return Promise.resolve(failure("not configured yet"));
  }
  if (typeof spawnImpl !== "function") {
    return Promise.resolve(failure("application launcher is not configured correctly"));
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child;
    try {
      child = spawnImpl(executable, [], {
        shell: false,
        detached: true,
        stdio: "ignore",
      });
    } catch {
      finish(failure("Could not launch " + application + "."));
      return;
    }

    if (!child || typeof child.once !== "function") {
      finish(failure("Application launcher did not return a child process."));
      return;
    }

    child.once("error", () => {
      finish(failure("Could not launch " + application + "."));
    });
    child.once("spawn", () => {
      try {
        if (typeof child.unref !== "function") {
          finish(failure("Application process could not be detached."));
          return;
        }
        child.unref();
        finish({ ok: true, message: "Started " + application + "." });
      } catch {
        finish(failure("Could not detach " + application + " process."));
      }
    });
  });
}

module.exports = { APP_EXECUTABLES, LAUNCHABLE_APPS, launchApp };
