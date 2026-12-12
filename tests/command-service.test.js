"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCommandService } = require("../src/main/command-service");

function createService({ processCommand = async () => ({ tool: "none", arguments: {} }), execute } = {}) {
  return createCommandService({
    assistant: { processCommand },
    execute: execute || (async () => ({ ok: true, tool: "none", message: "No action taken." })),
  });
}

test("rejects non-string, empty, and overlong command input", async () => {
  let assistantCalls = 0;
  const service = createService({
    processCommand: async () => {
      assistantCalls++;
      return { tool: "none", arguments: {} };
    },
  });

  assert.deepEqual(await service.processCommand(1), {
    ok: false,
    message: "Enter a text command.",
  });
  assert.deepEqual(await service.processCommand(" \t\n"), {
    ok: false,
    message: "Enter a text command.",
  });
  assert.deepEqual(await service.processCommand("x".repeat(501)), {
    ok: false,
    message: "Command must be 500 characters or fewer.",
  });
  assert.equal(assistantCalls, 0);
});

test("returns the busy result while another command is in progress", async () => {
  let releaseAssistant;
  const service = createService({
    processCommand: () =>
      new Promise((resolve) => {
        releaseAssistant = resolve;
      }),
    execute: async () => ({ ok: true, tool: "none", message: "Done." }),
  });

  const firstCall = service.processCommand("first command");
  assert.deepEqual(await service.processCommand("second command"), {
    ok: false,
    message: "Spark is busy.",
  });

  releaseAssistant({ tool: "none", arguments: {} });
  assert.deepEqual(await firstCall, { ok: true, tool: "none", message: "Done." });
});

test("runs assistant then executor with the original command and returns its result", async () => {
  const calls = [];
  const decision = { tool: "open_app", arguments: { application: "notepad" } };
  const expected = { ok: true, tool: "open_app", message: "Started notepad." };
  const service = createService({
    processCommand: async (text) => {
      calls.push(["assistant", text]);
      return decision;
    },
    execute: async (receivedDecision, text) => {
      calls.push(["execute", receivedDecision, text]);
      return expected;
    },
  });

  assert.deepEqual(await service.processCommand("open notepad"), expected);
  assert.deepEqual(calls, [
    ["assistant", "open notepad"],
    ["execute", decision, "open notepad"],
  ]);
});

test("maps Ollama connection and timeout failures to friendly messages", async (t) => {
  await t.test("Ollama unreachable", async () => {
    const service = createService({
      processCommand: async () => {
        throw new Error("Could not reach Ollama at localhost:11434: refused");
      },
    });
    assert.deepEqual(await service.processCommand("hello"), {
      ok: false,
      message: "The local AI is not running. Start Ollama and try again.",
    });
  });

  await t.test("Ollama timeout", async () => {
    const service = createService({
      processCommand: async () => {
        throw new Error("Ollama request timed out after 15000 ms.");
      },
    });
    assert.deepEqual(await service.processCommand("hello"), {
      ok: false,
      message: "The local AI request timed out. Check Ollama and try again.",
    });
  });
});

test("maps Ollama errors returned by the answer executor to friendly messages", async (t) => {
  await t.test("answer request unreachable", async () => {
    const service = createService({
      processCommand: async () => ({ tool: "answer", arguments: {} }),
      execute: async () => ({
        ok: false,
        tool: "answer",
        message: "Could not reach Ollama at localhost:11434: refused",
      }),
    });
    assert.deepEqual(await service.processCommand("hello"), {
      ok: false,
      tool: "answer",
      message: "The local AI is not running. Start Ollama and try again.",
    });
  });

  await t.test("answer request timed out", async () => {
    const service = createService({
      processCommand: async () => ({ tool: "answer", arguments: {} }),
      execute: async () => ({
        ok: false,
        tool: "answer",
        message: "Ollama answer request timed out after 60000 ms.",
      }),
    });
    assert.deepEqual(await service.processCommand("hello"), {
      ok: false,
      tool: "answer",
      message: "The local AI request timed out. Check Ollama and try again.",
    });
  });

  await t.test("answer model is not installed", async () => {
    const service = createService({
      processCommand: async () => ({ tool: "answer", arguments: {} }),
      execute: async () => ({
        ok: false,
        tool: "answer",
        message: "Ollama returned HTTP status 404.",
      }),
    });
    assert.deepEqual(await service.processCommand("hello"), {
      ok: false,
      tool: "answer",
      message: "The answer model is not installed. Run: ollama pull qwen3:4b",
    });
  });
});

test("converts other errors to a friendly result without exposing error details", async () => {
  const service = createService({
    processCommand: async () => {
      throw new Error("private stack details");
    },
  });
  assert.deepEqual(await service.processCommand("hello"), {
    ok: false,
    message: "Something went wrong while processing your command. Please try again.",
  });
});
