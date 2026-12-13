"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAssistant } = require("../src/core/assistant");
const { APP_ALIASES } = require("../src/core/app-aliases");
const { routeCommand } = require("../src/core/command-router");
const { validateToolCall } = require("../src/core/response-validator");
const { APP_NAMES } = require("../src/core/tool-registry");
const { createToolExecutor } = require("../src/core/tool-executor");

test("exports frozen aliases only for allowlisted application names", () => {
  assert.equal(Object.isFrozen(APP_ALIASES), true);
  assert.deepEqual(
    Object.keys(APP_ALIASES).sort(),
    APP_NAMES.filter((application) => application !== "spotify").sort(),
  );
  assert.equal(APP_NAMES.includes("spotify"), true);
  assert.equal(Object.prototype.hasOwnProperty.call(APP_ALIASES, "spotify"), false);
  for (const aliases of Object.values(APP_ALIASES)) {
    assert.equal(Object.isFrozen(aliases), true);
    for (const alias of aliases) {
      assert.equal(alias, alias.toLowerCase());
    }
  }
});

test("routes every application alias for varied casing, punctuation, and filler words", () => {
  for (const [application, aliases] of Object.entries(APP_ALIASES)) {
    for (const alias of aliases) {
      const expected = { tool: "open_app", arguments: { application } };
      assert.deepEqual(routeCommand("OPEN " + alias), expected, alias);
      assert.deepEqual(
        routeCommand(
          "Uh, umm! Hey, please, can you launch THE " +
            alias.toUpperCase() +
            " for me, please?",
        ),
        expected,
        alias,
      );
    }
  }
});

test("collapses immediately repeated words only when matching app aliases", () => {
  for (const [command, application] of [
    ["open notepad notepad", "notepad"],
    ["open the the calculator", "calc"],
  ]) {
    assert.deepEqual(routeCommand(command), {
      tool: "open_app",
      arguments: { application },
    });
  }

  for (const command of [
    "open notepad calculator",
    "that is notepad notepad",
    "is notepad open",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("each app's plain name routes in code without a model call", async () => {
  for (const application of Object.keys(APP_ALIASES)) {
    let modelCalls = 0;
    const assistant = createAssistant({
      ollamaClient: {
        async ask() {
          modelCalls += 1;
          return '{"tool":"none","arguments":{}}';
        },
      },
    });

    assert.deepEqual(await assistant.processCommand("open " + application), {
      tool: "open_app",
      arguments: { application },
    });
    assert.equal(modelCalls, 0, application);
  }
});

test("spoken Visual Studio aliases route in code without a model call", async () => {
  for (const command of [
    "open Visual Studio Good",
    "Open visual studio.",
    "launch vs good",
  ]) {
    let modelCalls = 0;
    const assistant = createAssistant({
      ollamaClient: {
        async ask() {
          modelCalls++;
          return '{"tool":"none","arguments":{}}';
        },
      },
    });

    assert.deepEqual(await assistant.processCommand(command), {
      tool: "open_app",
      arguments: { application: "code" },
    }, command);
    assert.equal(modelCalls, 0, command);
  }
});

test("new Visual Studio aliases only match complete app commands", () => {
  for (const command of [
    "open visual studio good news",
    "is visual studio open",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("routes app aliases only when the whole normalized command matches", () => {
  for (const command of [
    "that's not bad",
    "is the calculator open",
    "open notepad and calculator",
    "open not bad news",
    "the app notepad is open",
    "that is notepad",
    "notepad is open",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("preserves website routing and routes Google Chrome to the app", () => {
  assert.deepEqual(routeCommand("open google"), {
    tool: "open_website",
    arguments: { url: "https://www.google.com/" },
  });
  assert.deepEqual(routeCommand("open google chrome"), {
    tool: "open_app",
    arguments: { application: "chrome" },
  });
  assert.deepEqual(routeCommand("open spotify"), {
    tool: "open_website",
    arguments: { url: "https://open.spotify.com/" },
  });
});

test("alias route passes the existing validator and fake executor", async () => {
  const command = "could you open the note pad for me";
  const routed = routeCommand(command);
  assert.deepEqual(routed, {
    tool: "open_app",
    arguments: { application: "notepad" },
  });
  assert.deepEqual(validateToolCall(routed, command), routed);

  const calls = [];
  const execute = createToolExecutor({
    openApp: async (application) => {
      calls.push(application);
      return { ok: true, message: "Opened " + application + "." };
    },
  });
  assert.deepEqual(await execute(routed, command), {
    ok: true,
    tool: "open_app",
    message: "Opened notepad.",
  });
  assert.deepEqual(calls, ["notepad"]);
});
