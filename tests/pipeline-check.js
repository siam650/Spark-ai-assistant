"use strict";
// Runs commands through the whole chain: router/model -> validator -> executor.
// Uses FAKE handlers, so nothing is opened. Ollama must be running.
// Run with: node tests/pipeline-check.js

const { createAssistant } = require("../src/core/assistant");
const { OllamaClient } = require("../src/core/ollama-client");
const { createToolExecutor } = require("../src/core/tool-executor");

const fake = (name) => async (...args) => ({
  ok: true,
  message: name + "(" + args.map((a) => JSON.stringify(a)).join(", ") + ")",
});

const execute = createToolExecutor({
  openApp: fake("openApp"),
  openWebsite: fake("openWebsite"),
  setVolume: fake("setVolume"),
  volumeUp: fake("volumeUp"),
  volumeDown: fake("volumeDown"),
  answer: fake("answer"),
});

const commands = [
  "open notepad",
  "open youtube",
  "go to youtube.com",
  "open google",
  "visit https://example.com",
  "take me to w3schools",
  "make it louder",
  "set the volume to 40",
  "open calculator and then visit youtube.com",
  "tell me a joke",
  "hello spark",
];
const expectedTools = {
  "tell me a joke": "answer",
  "hello spark": "answer",
};

async function main() {
  const assistant = createAssistant({ ollamaClient: new OllamaClient() });
  for (const command of commands) {
    try {
      const decision = await assistant.processCommand(command);
      const outcome = await execute(decision, command);
      const expectedTool = expectedTools[command];
      const expectedToolMatches = !expectedTool || decision.tool === expectedTool;
      console.log((outcome.ok && expectedToolMatches ? "OK    " : "FAILED") + " " + command);
      console.log("       decision: " + JSON.stringify(decision));
      console.log("       outcome:  " + JSON.stringify(outcome));
      if (!expectedToolMatches) {
        console.log("       expected tool: " + expectedTool);
      }
    } catch (err) {
      console.log("ERROR  " + command + "  -> " + err.message);
    }
  }
}

main();