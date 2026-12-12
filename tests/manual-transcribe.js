"use strict";

const fs = require("node:fs");
const os = require("node:os");
const { createTranscriber } = require("../src/core/transcriber");

async function main() {
  const wavPath = process.argv[2];
  if (!wavPath) {
    console.error("Usage: node tests/manual-transcribe.js <wav-path>");
    process.exitCode = 1;
    return;
  }

  let wavBytes;
  try {
    wavBytes = fs.readFileSync(wavPath);
  } catch {
    console.error("That recording could not be read.");
    process.exitCode = 1;
    return;
  }

  const result = await createTranscriber({ tmpDir: os.tmpdir() }).transcribe(wavBytes);
  if (!result.ok) {
    console.error(result.message);
    process.exitCode = 1;
    return;
  }
  console.log(result.text);
}

main().catch(() => {
  console.error("Speech recognition failed.");
  process.exitCode = 1;
});
