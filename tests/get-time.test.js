"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAssistant } = require("../src/core/assistant");
const { routeCommand } = require("../src/core/command-router");
const { createClock } = require("../src/core/clock");
const { validateToolCall } = require("../src/core/response-validator");
const { createToolExecutor } = require("../src/core/tool-executor");

function getTimeCall(args = {}) {
  return { tool: "get_time", arguments: args };
}

test("validator accepts only empty get_time arguments", () => {
  assert.deepEqual(
    validateToolCall(getTimeCall(), "what time is it"),
    getTimeCall(),
  );
  for (const args of [{ extra: true }, { command: "what time is it" }]) {
    assert.throws(() => validateToolCall(getTimeCall(args), "what time is it"));
  }
});

test("router matches each allowed phrase regardless of case and punctuation", () => {
  const phrases = [
    "what time is it",
    "what time is it now",
    "whats the time",
    "what is the time",
    "what is the time now",
    "tell me the time",
    "whats the time now",
    "current time",
    "the time please",
    "time",
    "what is the date",
    "whats the date",
    "whats todays date",
    "what is todays date",
    "what date is it",
    "what day is it",
    "what day is it today",
    "what is today",
    "tell me the date",
    "todays date",
  ];

  for (const phrase of phrases) {
    assert.deepEqual(
      routeCommand(phrase),
      { tool: "get_time", arguments: {} },
      phrase,
    );
    const punctuated = phrase.toUpperCase().replace(/ /g, ", ") + "?!";
    assert.deepEqual(
      routeCommand(punctuated),
      { tool: "get_time", arguments: {} },
      punctuated,
    );
  }
  for (const command of ["what's the time?", "what's today's date?"]) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "get_time", arguments: {} },
      command,
    );
  }
  for (const command of [
    "what time does the shop open",
    "what is the time complexity of quicksort",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("clock formats time, date, and combined requests in the requested time zone", () => {
  const clock = createClock({
    now: () => new Date("2026-12-14T15:05:00.000Z"),
    locale: "en-US",
    timeZone: "America/Los_Angeles",
  });

  assert.deepEqual(clock.answer("what time is it"), {
    ok: true,
    message: "It's 7:05 AM.",
  });
  assert.deepEqual(clock.answer("what is the date"), {
    ok: true,
    message: "Today is Monday, 14 December 2026.",
  });
  assert.deepEqual(clock.answer("tell me the time and date"), {
    ok: true,
    message: "Today is Monday, 14 December 2026. It's 7:05 AM.",
  });
  assert.deepEqual(clock.answer("hello"), {
    ok: true,
    message: "Today is Monday, 14 December 2026. It's 7:05 AM.",
  });
});

test("executor passes the original validated command to getTime", async () => {
  let received;
  const execute = createToolExecutor({
    getTime: async (command) => {
      received = command;
      return { ok: true, message: "time handled" };
    },
  });
  const command = "  WHAT TIME IS IT?!  ";

  assert.deepEqual(await execute(getTimeCall(), command), {
    ok: true,
    tool: "get_time",
    message: "time handled",
  });
  assert.equal(received, command);

  assert.equal((await execute(getTimeCall(), "x".repeat(501))).ok, false);
  assert.equal((await execute(getTimeCall(), null)).ok, false);
});

test("pipeline routes what time is it in code without calling the model", async () => {
  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        throw new Error("The model should not be called.");
      },
    },
  });
  const execute = createToolExecutor({
    getTime: async (command) => ({
      ok: true,
      message: "time for " + command,
    }),
  });
  const command = "what time is it";
  const decision = await assistant.processCommand(command);

  assert.deepEqual(decision, { tool: "get_time", arguments: {} });
  assert.deepEqual(await execute(decision, command), {
    ok: true,
    tool: "get_time",
    message: "time for what time is it",
  });
  assert.equal(modelCalls, 0);
});
