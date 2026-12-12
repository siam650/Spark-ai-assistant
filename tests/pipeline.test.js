"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAssistant } = require("../src/core/assistant");
const { createToolExecutor } = require("../src/core/tool-executor");

function fakeHandler(name, calls) {
  return async (...args) => {
    calls.push([name, ...args]);
    return {
      ok: true,
      message: name + "(" + args.map((arg) => JSON.stringify(arg)).join(", ") + ")",
    };
  };
}

test("assistant decisions execute safely through the full pipeline", async () => {
  const handlerCalls = [];
  const modelCalls = [];
  const assistant = createAssistant({
    ollamaClient: {
      async ask(command) {
        modelCalls.push(command);
        if (command === "open notepad") {
          return '{"tool":"open_app","arguments":{"application":"notepad"}}';
        }
        if (command === "explain how pointers work") {
          return '{"tool":"answer","arguments":{}}';
        }
        throw new Error("Unexpected model request");
      },
    },
  });
  const execute = createToolExecutor({
    openApp: fakeHandler("openApp", handlerCalls),
    openWebsite: fakeHandler("openWebsite", handlerCalls),
    setVolume: fakeHandler("setVolume", handlerCalls),
    volumeUp: fakeHandler("volumeUp", handlerCalls),
    volumeDown: fakeHandler("volumeDown", handlerCalls),
    answer: fakeHandler("answer", handlerCalls),
  });

  const cases = [
    {
      command: "open youtube",
      decision: { tool: "open_website", arguments: { url: "https://www.youtube.com/" } },
      handler: ["openWebsite", "https://www.youtube.com/"],
    },
    {
      command: "go to youtube.com",
      decision: { tool: "open_website", arguments: { url: "https://www.youtube.com/" } },
      handler: ["openWebsite", "https://www.youtube.com/"],
    },
    {
      command: "open google",
      decision: { tool: "open_website", arguments: { url: "https://www.google.com/" } },
      handler: ["openWebsite", "https://www.google.com/"],
    },
    {
      command: "take me to w3schools",
      decision: { tool: "open_website", arguments: { url: "https://www.w3schools.com/" } },
      handler: ["openWebsite", "https://www.w3schools.com/"],
    },
    {
      command: "visit https://example.com",
      decision: { tool: "open_website", arguments: { url: "https://example.com/" } },
      handler: ["openWebsite", "https://example.com/"],
    },
    {
      command: "open notepad",
      decision: { tool: "open_app", arguments: { application: "notepad" } },
      handler: ["openApp", "notepad"],
    },
    {
      command: "make it louder",
      decision: { tool: "volume_up", arguments: {} },
      handler: ["volumeUp"],
    },
    {
      command: "open calculator and then visit youtube.com",
      decision: {
        tool: "none",
        arguments: {},
        reason: "multiple_actions",
      },
      handler: null,
    },
  ];

  for (const { command, decision, handler } of cases) {
    const assistantDecision = await assistant.processCommand(command);
    assert.deepEqual(assistantDecision, decision, command);

    const result = await execute(assistantDecision, command);
    if (handler) {
      assert.deepEqual(result, {
        ok: true,
        tool: decision.tool,
        message:
          handler[0] +
          "(" +
          handler
            .slice(1)
            .map((arg) => JSON.stringify(arg))
            .join(", ") +
          ")",
      });
    } else {
      assert.deepEqual(result, {
        ok: true,
        tool: "none",
        message:
          decision.reason === "multiple_actions"
            ? "I can only do one thing at a time. Please ask for one thing."
            : "No action taken.",
      });
    }
  }

  assert.deepEqual(handlerCalls, cases.filter((entry) => entry.handler).map((entry) => entry.handler));
  assert.deepEqual(modelCalls, ["open notepad"]);
});

test("answer decision uses the original question and returns generated text", async () => {
  const assistantCalls = [];
  const handlerCalls = [];
  const assistant = createAssistant({
    ollamaClient: {
      async ask(command) {
        assistantCalls.push(command);
        return '{"tool":"answer","arguments":{}}';
      },
    },
  });
  const execute = createToolExecutor({
    answer: async (text) => {
      handlerCalls.push(text);
      return { ok: true, message: "Pointers store memory addresses." };
    },
  });
  const command = "explain how pointers work";
  const decision = await assistant.processCommand(command);

  assert.deepEqual(decision, { tool: "answer", arguments: {} });
  assert.deepEqual(await execute(decision, command), {
    ok: true,
    tool: "answer",
    message: "Pointers store memory addresses.",
  });
  assert.deepEqual(assistantCalls, [command]);
  assert.deepEqual(handlerCalls, [command]);
});
