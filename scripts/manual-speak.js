"use strict";

const { performance } = require("node:perf_hooks");
const { createSpeaker } = require("../src/core/speaker");

async function main() {
  const speaker = createSpeaker();
  try {
    let started = performance.now();
    await speaker.prewarm();
    console.log(`prewarm: ${(performance.now() - started).toFixed(1)} ms`);

    for (let index = 1; index <= 3; index += 1) {
      started = performance.now();
      const result = await speaker.speak("Hi.");
      console.log(`Hi. ${index}: ${(performance.now() - started).toFixed(1)} ms`, result);
    }

    started = performance.now();
    const result = await speaker.speak("It is ten past ten.");
    console.log(`It is ten past ten.: ${(performance.now() - started).toFixed(1)} ms`, result);
  } finally {
    speaker.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
