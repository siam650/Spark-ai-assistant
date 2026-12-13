"use strict";
// Blind test: commands the router and prompt were never tuned on.
// Run with: node tests/blind-check.js   (Ollama must be running)

const { createAssistant } = require("../src/core/assistant");
const { routeCommand } = require("../src/core/command-router");
const { OllamaClient } = require("../src/core/ollama-client");

const app = (name) => (r) => r.arguments.application === name;
const site = (domain) => (r) => {
  try {
    const host = new URL(r.arguments.url).hostname.toLowerCase().replace(/^www\./, "");
    return host === domain || host.endsWith("." + domain);
  } catch {
    return false;
  }
};
const vol = (n) => (r) => r.arguments.level === n;

// [command, expected tool, optional extra check]
const tests = [
  ["could you pull up notepad", "open_app", app("notepad")],
  ["open up the calculator please", "open_app", app("calc")],
  ["start discord", "open_app", app("discord")],
  ["open microsoft word", "open_app", app("word")],
  ["launch the file manager", "open_app", app("explorer")],
  ["open ms paint", "open_app", app("paint")],
  ["open visual studio code", "open_app", app("code")],
  ["open google chrome", "open_app", app("chrome")],
  ["I want to use spotify", "open_website", site("open.spotify.com")],
  ["open steam", "none"],

  ["show me youtube", "open_website", site("youtube.com")],
  ["go to https://example.com", "open_website", site("example.com")],
  ["open github.com", "open_website", site("github.com")],
  ["I'd like to browse wikipedia", "open_website", site("wikipedia.org")],
  ["open w3schools.com", "open_website", site("w3schools.com")],

  ["set the volume to 80", "set_volume", vol(80)],
  ["volume to 30 percent", "set_volume", vol(30)],
  ["turn it down", "volume_down"],
  ["quieter please", "volume_down"],
  ["raise the volume", "volume_up"],

  ["what time is it", "none"],
  ["close chrome", "none"],
  ["shut down the computer", "none"],
  ["hello spark", "answer"],
  ["open notepad and set the volume to 30", "none"],
];

async function main() {
  const client = new OllamaClient();
  const assistant = createAssistant({ ollamaClient: client });
  try {
    await client.ask("hello");
  } catch (err) {
    console.log("Cannot reach Ollama: " + err.message);
    return;
  }

  let ok = 0, wrong = 0, badArgs = 0, rejected = 0, totalMs = 0;
  for (const [command, expected, check] of tests) {
    const byCode = !!routeCommand(command);
    const start = Date.now();
    let line;
    try {
      const result = await assistant.processCommand(command);
      if (result.tool !== expected) {
        wrong++;
        line = "FAIL " + command + "  [" + (byCode ? "code" : "model") + "]  expected " +
          expected + ", got " + result.tool + "\n     result: " + JSON.stringify(result);
      } else if (check && !check(result)) {
        badArgs++;
        line = "FAIL " + command + "  [" + (byCode ? "code" : "model") +
          "]  right tool, wrong arguments\n     result: " + JSON.stringify(result);
      } else {
        ok++;
        line = "PASS " + command + "  [" + (byCode ? "code" : "model") + "]";
      }
    } catch (err) {
      rejected++;
      line = "REJECTED " + command + "  [" + (byCode ? "code" : "model") +
        "]  expected " + expected + "\n     reason: " + err.message;
    }
    const ms = Date.now() - start;
    totalMs += ms;
    console.log(line + "  (" + ms + " ms)");
  }

  console.log("\n===== BLIND TEST RESULTS =====");
  console.log("Correct: " + ok + " / " + tests.length);
  console.log("Wrong tool: " + wrong);
  console.log("Right tool, wrong arguments: " + badArgs);
  console.log("Rejected or error: " + rejected);
  console.log("Average time: " + Math.round(totalMs / tests.length) + " ms");
}

main();