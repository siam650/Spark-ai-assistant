"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ANSWER_MODEL,
  ANSWER_SYSTEM_PROMPT,
  ANSWER_TIMEOUT_MS,
  DECISION_MODEL,
  MODEL_KEEP_ALIVE,
  OLLAMA_URL,
  REQUEST_TIMEOUT_MS,
  SYSTEM_PROMPT,
  WARM_UP_TIMEOUT_MS,
  OllamaClient,
} = require("../src/core/ollama-client");

test("warmUp sends the fixed tiny request and returns true on success", async () => {
  let captured;
  const client = new OllamaClient({
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return { ok: true };
    },
  });

  assert.equal(await client.warmUp(), true);
  assert.equal(captured.url, OLLAMA_URL);
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers["Content-Type"], "application/json");
  assert.deepEqual(captured.body, {
    model: DECISION_MODEL,
    keep_alive: MODEL_KEEP_ALIVE,
    stream: false,
    think: false,
    options: { num_predict: 1 },
    messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(WARM_UP_TIMEOUT_MS, 30000);
});

test("warmUp resolves false on HTTP, network, and timeout errors", async (t) => {
  await t.test("HTTP error", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    assert.equal(await client.warmUp(), false);
  });

  await t.test("network error", async () => {
    const client = new OllamaClient({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    assert.equal(await client.warmUp(), false);
  });

  await t.test("timeout", async () => {
    let aborted = false;
    const client = new OllamaClient({
      warmUpTimeoutMs: 5,
      fetchImpl: (_url, { signal }) =>
        new Promise(() => {
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
            },
            { once: true },
          );
        }),
    });
    assert.equal(await client.warmUp(), false);
    assert.equal(aborted, true);
  });
});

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
  assert.equal(captured.body.model, DECISION_MODEL);
  assert.equal(captured.body.keep_alive, MODEL_KEEP_ALIVE);
  assert.equal(captured.body.stream, false);
  assert.equal(captured.body.think, false);
  assert.equal(captured.body.format, "json");
  assert.deepEqual(captured.body.options, { temperature: 0 });
  assert.equal(captured.body.messages[0].content, SYSTEM_PROMPT);
  assert.equal(captured.body.messages[1].content, "Command: hello");
  assert.match(SYSTEM_PROMPT, /Greetings and small talk are answer, not none/);
  assert.match(SYSTEM_PROMPT, /Command: hello spark -> \{"tool": "answer"/);
  assert.match(SYSTEM_PROMPT, /Command: what is the gold price -> \{"tool": "none"/);
});

test("answer uses its separate model, prompt, and plain-text request settings", async () => {
  let captured;
  const client = new OllamaClient({
    fetchImpl: async (url, options) => {
      captured = { url, body: JSON.parse(options.body) };
      return {
        ok: true,
        json: async () => ({ message: { content: "  A short answer.  " } }),
      };
    },
  });

  assert.equal(await client.answer("Explain this."), "A short answer.");
  assert.equal(captured.url, OLLAMA_URL);
  assert.equal(captured.body.model, ANSWER_MODEL);
  assert.equal(captured.body.keep_alive, MODEL_KEEP_ALIVE);
  assert.equal(captured.body.stream, false);
  assert.equal(captured.body.think, false);
  assert.equal(
    Object.prototype.hasOwnProperty.call(captured.body, "format"),
    false,
  );
  assert.deepEqual(captured.body.options, { temperature: 0.6, num_predict: 300 });
  assert.equal(captured.body.messages[0].content, ANSWER_SYSTEM_PROMPT);
  assert.equal(captured.body.messages[1].content, "Explain this.");
  assert.match(ANSWER_SYSTEM_PROMPT, /at most about 100 words/);
  assert.equal(ANSWER_TIMEOUT_MS, 60000);
});

test("answer strips complete think blocks and stray closing think tags", async () => {
  const replies = [
    ["<think>private reasoning</think>\n\n  Final answer.  ", "Final answer."],
    ["private reasoning\n</think>\n\n Final answer. ", "Final answer."],
  ];

  for (const [content, expected] of replies) {
    const client = new OllamaClient({
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ message: { content } }),
      }),
    });
    assert.equal(await client.answer("Question?"), expected);
  }
});

test("answer rejects a reply that contains only a think block", async () => {
  const client = new OllamaClient({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ message: { content: "<think>private reasoning</think>" } }),
    }),
  });
  await assert.rejects(client.answer("Question?"), /empty reply/);
});

test("answer trims and caps reply text at 2000 characters", async () => {
  const client = new OllamaClient({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ message: { content: "  " + "x".repeat(2100) + "  " } }),
    }),
  });
  const reply = await client.answer("Question?");
  assert.equal(reply.length, 2000);
  assert.equal(reply, "x".repeat(2000));
});

test("answer reports HTTP 404 clearly for model availability handling", async () => {
  const client = new OllamaClient({
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  await assert.rejects(client.answer("hello"), /HTTP status 404/);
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

    test("answer reports HTTP, network, timeout, and empty-reply failures clearly", async (t) => {
      await t.test("HTTP status", async () => {
        const client = new OllamaClient({
          fetchImpl: async () => ({ ok: false, status: 503 }),
        });
        await assert.rejects(client.answer("hello"), /HTTP status 503/);
      });

      await t.test("network failure", async () => {
        const client = new OllamaClient({
          fetchImpl: async () => {
            throw new Error("offline");
          },
        });
        await assert.rejects(client.answer("hello"), /Could not reach Ollama/);
      });

      await t.test("timeout", async () => {
        const client = new OllamaClient({
          answerTimeoutMs: 5,
          fetchImpl: (_url, { signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            }),
        });
        await assert.rejects(client.answer("hello"), /timed out after 5 ms/);
      });

      await t.test("empty reply", async () => {
        const client = new OllamaClient({
          fetchImpl: async () => ({
            ok: true,
            json: async () => ({ message: { content: " \n " } }),
          }),
        });
        await assert.rejects(client.answer("hello"), /empty reply/);
      });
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
