"use strict";
// Sends the 37 benchmark commands through the REAL pipeline (router -> real model -> validator).
// Needs Ollama running. Run with: node tests/real-model-check.js

const { createAssistant } = require("../src/core/assistant");
const { routeCommand } = require("../src/core/command-router");
const { OllamaClient } = require("../src/core/ollama-client");

// [command, expected tool]
const tests = [
  ["open Chrome", "open_app"],
  ["can you launch Notepad for me", "open_app"],
  ["start VS Code", "open_app"],
  ["I need the calculator", "open_app"],
  ["fire up Spotify", "open_app"],
  ["please open Discord", "open_app"],
  ["launch Microsoft Word", "open_app"],
  ["bring up file explorer", "open_app"],
  ["open the paint app", "open_app"],
  ["run chrome", "open_app"],
  ["launch chrome", "open_app"],
  ["go to youtube.com", "open_website"],
  ["take me to w3schools", "open_website"],
  ["open the github website", "open_website"],
  ["I want to read wikipedia", "open_website"],
  ["open google", "open_website"],
  ["pull up netflix in the browser", "open_website"],
  ["visit stackoverflow.com", "open_website"],
  ["open youtube", "open_website"],
  ["visit google.com", "open_website"],
  ["set the volume to 40 percent", "set_volume"],
  ["volume 75", "set_volume"],
  ["set volume to zero", "set_volume"],
  ["turn the volume up to maximum", "set_volume"],
  ["set the volume to half", "set_volume"],
  ["make the volume 20", "set_volume"],
  ["set volume to 65", "set_volume"],
  ["make it louder", "volume_up"],
  ["increase my volume", "volume_up"],
  ["open it", "none"],
  ["send an email to my teacher", "none"],
  ["what's the weather like today", "none"],
  ["delete my downloads folder", "none"],
  ["play some music", "none"],
  ["turn off the wifi", "none"],
  ["tell me a joke", "answer"],
  ["open calculator and then visit youtube.com", "none"],
];

async function main() {
  const client = new OllamaClient();
  const assistant = createAssistant({ ollamaClient: client });

  try {
    await client.ask("hello"); // warm-up so model loading does not distort timings
  } catch (err) {
    console.log("Cannot reach Ollama: " + err.message);
    return;
  }

  let ok = 0, wrong = 0, rejected = 0, byCode = 0, totalMs = 0;

  for (const [command, expected] of tests) {
    const decidedByCode = !!routeCommand(command);
    if (decidedByCode) byCode++;

    const start = Date.now();
    let line;
    try {
      const result = await assistant.processCommand(command);
      const tool = result && result.tool;
      const good = tool === expected;
      if (good) ok++; else wrong++;
      line = (good ? "PASS " : "FAIL ") + command +
        "  [" + (decidedByCode ? "code" : "model") + "]" +
        (good ? "" : "  expected " + expected + ", got " + tool) +
        "\n     result: " + JSON.stringify(result);
    } catch (err) {
      rejected++;
      line = "REJECTED " + command + "  [" + (decidedByCode ? "code" : "model") +
        "]  expected " + expected + "\n     reason: " + err.message;
    }
    const ms = Date.now() - start;
    totalMs += ms;
    console.log(line + "  (" + ms + " ms)");
  }

  console.log("\n===== REAL PIPELINE RESULTS =====");
  console.log("Correct tool: " + ok + " / " + tests.length);
  console.log("Wrong tool: " + wrong);
  console.log("Rejected by validator or error: " + rejected);
  console.log("Decided by code before the model: " + byCode);
  console.log("Average time: " + Math.round(totalMs / tests.length) + " ms");
}

main();