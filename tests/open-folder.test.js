"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAssistant } = require("../src/core/assistant");
const { routeCommand } = require("../src/core/command-router");
const { validateToolCall } = require("../src/core/response-validator");
const { createToolExecutor } = require("../src/core/tool-executor");
const { FOLDER_NAMES } = require("../src/core/tool-registry");

function folderCall(folder, extra = {}) {
  return { tool: "open_folder", arguments: { folder, ...extra } };
}

test("validator accepts canonical folder names and rejects unsafe arguments", () => {
  assert.equal(Object.isFrozen(FOLDER_NAMES), true);
  for (const folder of FOLDER_NAMES) {
    assert.deepEqual(validateToolCall(folderCall(folder), "open " + folder), folderCall(folder));
  }

  for (const call of [
    folderCall("unknown"),
    folderCall("C:\\Users\\Example"),
    folderCall("..\\x"),
    folderCall("downloads", { extra: true }),
  ]) {
    assert.throws(() => validateToolCall(call, "open downloads"));
  }
});

test("router matches only whole normalized folder commands and spoken aliases", () => {
  const cases = [
    ["open desktop", "desktop"],
    ["show my desktop folder", "desktop"],
    ["go to the documents", "documents"],
    ["show me document folders", "documents"],
    ["take me to docs", "documents"],
    ["open download", "downloads"],
    ["show the downloads folders", "downloads"],
    ["go to music", "music"],
    ["show me photos", "pictures"],
    ["take me to pictures folder", "pictures"],
    ["open video", "videos"],
    ["show my videos folders", "videos"],
    ["please open my my downloads downloads for me", "downloads"],
  ];

  for (const [command, folder] of cases) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "open_folder", arguments: { folder } },
      command,
    );
  }
  for (const command of [
    "open E drive",
    "open downloads and documents",
    "what is in my downloads",
    "I love music",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("executor passes only the validated canonical folder and handles failures safely", async () => {
  const calls = [];
  const execute = createToolExecutor({
    openFolder: async (folder) => {
      calls.push(folder);
      return { ok: true, message: "folder handled" };
    },
  });

  assert.deepEqual(await execute(folderCall("documents"), "open docs"), {
    ok: true,
    tool: "open_folder",
    message: "folder handled",
  });
  assert.deepEqual(calls, ["documents"]);
  assert.equal(
    (await execute(folderCall("..\\x"), "open downloads")).ok,
    false,
  );
  assert.deepEqual(calls, ["documents"]);

  const missingHandler = createToolExecutor({});
  assert.deepEqual(
    await missingHandler(folderCall("downloads"), "open downloads"),
    {
      ok: false,
      tool: "open_folder",
      message: "Tool handler is not configured.",
    },
  );

  const throwing = createToolExecutor({
    openFolder: async () => {
      throw new Error("private path details");
    },
  });
  assert.deepEqual(await throwing(folderCall("downloads"), "open downloads"), {
    ok: false,
    tool: "open_folder",
    message: "Tool execution failed.",
  });

  const malformed = createToolExecutor({
    openFolder: async () => ({ ok: "yes", message: "bad result" }),
  });
  assert.deepEqual(await malformed(folderCall("downloads"), "open downloads"), {
    ok: false,
    tool: "open_folder",
    message: "Tool handler returned an invalid result.",
  });
});

test("pipeline routes open downloads in code without calling the model", async () => {
  let modelCalls = 0;
  const handled = [];
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        throw new Error("The model should not be called.");
      },
    },
  });
  const execute = createToolExecutor({
    openFolder: async (folder) => {
      handled.push(folder);
      return { ok: true, message: "Opened " + folder + "." };
    },
  });

  const command = "open downloads";
  const decision = await assistant.processCommand(command);
  assert.deepEqual(decision, {
    tool: "open_folder",
    arguments: { folder: "downloads" },
  });
  assert.deepEqual(await execute(decision, command), {
    ok: true,
    tool: "open_folder",
    message: "Opened downloads.",
  });
  assert.equal(modelCalls, 0);
  assert.deepEqual(handled, ["downloads"]);
});
