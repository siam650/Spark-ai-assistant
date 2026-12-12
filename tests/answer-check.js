"use strict";
// Fresh test for the answer tool: does the small model choose answer vs none correctly?
// Only the DECISION is tested (the 4B model is not called). Ollama must be running.
// Run with: node tests/answer-check.js

const { createAssistant } = require("../src/core/assistant");
const { routeCommand } = require("../src/core/command-router");
const { OllamaClient } = require("../src/core/ollama-client");

const tests = [
  ["explain what an API is", "answer"],
  ["what is the difference between RAM and storage", "answer"],
  ["good morning", "answer"],
  ["hi there", "answer"],
  ["how do I reverse a string in Python", "answer"],
  ["who invented the telephone", "answer"],
  ["give me a tip for studying", "answer"],
  ["what does CPU stand for", "answer"],
  ["thanks, that was helpful", "answer"],
  ["write a short poem about rain", "answer"],
  ["why is the sky blue", "answer"],
  ["what is a variable in programming", "answer"],

  ["what's the weather in Dhaka", "none"],
  ["what time is it now", "none"],
  ["what is the latest news", "none"],
  ["what is the price of bitcoin", "none"],
  ["send a message to my friend", "none"],
  ["open my resume", "none"],
  ["do it", "none"],
  ["turn on bluetooth", "none"],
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

  const score = { answer: [0, 0], none: [0, 0] };
  for (const [command, expected] of tests) {
    const byCode = !!routeCommand(command);
    score[expected][1]++;
    let line;
    try {
      const result = await assistant.processCommand(command);
      const good = result.tool === expected;
      if (good) score[expected][0]++;
      line = (good ? "PASS " : "FAIL ") + command + "  [" + (byCode ? "code" : "model") + "]" +
        (good ? "" : "  expected " + expected + ", got " + result.tool +
          "\n     result: " + JSON.stringify(result));
    } catch (err) {
      line = "REJECTED " + command + "  expected " + expected + "\n     reason: " + err.message;
    }
    console.log(line);
  }

  console.log("\n===== ANSWER CHECK =====");
  console.log("Chat/questions that should be answer: " + score.answer[0] + " / " + score.answer[1]);
  console.log("Live info/unsupported that should be none: " + score.none[0] + " / " + score.none[1]);
}

main();