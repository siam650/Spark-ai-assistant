"use strict";

const fs = require("node:fs");
const path = require("node:path");

const APP_LOCATIONS = Object.freeze({
  chrome: Object.freeze([
    Object.freeze({
      envVar: "ProgramFiles",
      suffix: "Google\\Chrome\\Application\\chrome.exe",
    }),
    Object.freeze({
      envVar: "ProgramFiles(x86)",
      suffix: "Google\\Chrome\\Application\\chrome.exe",
    }),
    Object.freeze({
      envVar: "LOCALAPPDATA",
      suffix: "Google\\Chrome\\Application\\chrome.exe",
    }),
  ]),
  code: Object.freeze([
    Object.freeze({
      envVar: "LOCALAPPDATA",
      suffix: "Programs\\Microsoft VS Code\\Code.exe",
    }),
    Object.freeze({
      envVar: "ProgramFiles",
      suffix: "Microsoft VS Code\\Code.exe",
    }),
  ]),
  word: Object.freeze([
    Object.freeze({
      envVar: "ProgramFiles",
      suffix: "Microsoft Office\\root\\Office16\\WINWORD.EXE",
    }),
    Object.freeze({
      envVar: "ProgramFiles(x86)",
      suffix: "Microsoft Office\\root\\Office16\\WINWORD.EXE",
    }),
  ]),
});

function resolveAppPath(application, { env = process.env, fsImpl = fs } = {}) {
  if (
    typeof application !== "string" ||
    !Object.prototype.hasOwnProperty.call(APP_LOCATIONS, application)
  ) {
    return null;
  }

  const locations = APP_LOCATIONS[application];

  for (const { envVar, suffix } of locations) {
    const root = env[envVar];
    if (typeof root !== "string" || root.length === 0 || !path.win32.isAbsolute(root)) {
      continue;
    }

    const candidate = path.win32.join(root, suffix);
    if (fsImpl.existsSync(candidate)) return candidate;
  }

  return null;
}

module.exports = { APP_LOCATIONS, resolveAppPath };
