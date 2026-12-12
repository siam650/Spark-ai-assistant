"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MODEL,
  OLLAMA_URL,
  REQUEST_TIMEOUT_MS,
  SYSTEM_PROMPT,
  OllamaClient,
} = require("../src/core/ollama-client");

test("sends the benchmark request settings and returns model content", async () => {
  let captured;
  const client = new OllamaClient({
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        json: async () => ({ message: { content: '{"tool":"none","arguments":{}}' } }),
      };
    },
  });

  const result = await client.ask("hello");
  assert.equal(result, '{"tool":"none","arguments":{}}');
  assert.equal(captured.url, OLLAMA_URL);
  assert.equal(captured.body.model, MODEL);
  assert.equal(captured.body.stream, false);
  assert.equal(captured.body.think, false);
  assert.equal(captured.body.format, "json");
  assert.deepEqual(captured.body.options, { temperature: 0 });
  assert.equal(captured.body.messages[0].content, SYSTEM_PROMPT);
  assert.equal(captured.body.messages[1].content, "Command: hello");
});

test("uses a 15 second timeout and reports a timeout clearly", async () => {
  assert.equal(REQUEST_TIMEOUT_MS, 15000);
  const client = new OllamaClient({
    timeoutMs: 5,
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
  });

  await assert.rejects(client.ask("hello"), /timed out after 5 ms/);
});

test("timeout also covers reading the Ollama response body", async () => {
  const client = new OllamaClient({
    timeoutMs: 5,
    fetchImpl: async () => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        setTimeout(() => reject(new Error("body aborted")), 10);
      }),
    }),
  });

  await assert.rejects(client.ask("hello"), /timed out after 5 ms/);
});

test("reports HTTP, network, and malformed Ollama responses", async (t) => {
  await t.test("HTTP status", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    await assert.rejects(client.ask("hello"), /HTTP status 503/);
  });

  await t.test("network failure", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    await assert.rejects(client.ask("hello"), /Could not reach Ollama/);
  });

  await t.test("invalid response JSON", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => ({
        ok: true,
        json: async () => {
          throw new Error("bad response");
        },
      }),
    });
    await assert.rejects(client.ask("hello"), /invalid JSON response/);
  });

  await t.test("missing content", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => ({ ok: true, json: async () => ({ message: {} }) }),
    });
    await assert.rejects(client.ask("hello"), /did not contain message content/);
  });
});
