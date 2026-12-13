"use strict";

const DECISION_MODEL = "qwen3:1.7b";
const ANSWER_MODEL = "qwen3:1.7b";
const MODEL_KEEP_ALIVE = "30m";
const OLLAMA_URL = "http://localhost:11434/api/chat";
const REQUEST_TIMEOUT_MS = 15000;
const ANSWER_TIMEOUT_MS = 60000;
const WARM_UP_TIMEOUT_MS = 30000;

const SYSTEM_PROMPT = `You are a Windows assistant. Reply with ONLY a JSON object and nothing else, in this format: {"tool": "tool_name", "arguments": {}}.
Available tools:
- open_app = launch a program (argument: application). The application must be exactly one of: chrome, notepad, code, calc, spotify, discord, word, explorer, paint. Map the user's words to one of these names (for example VS Code = code, calculator = calc, file explorer = explorer). If the program is not in this list, use none.
- open_website = open a web address in the browser (argument: url, only when the user names a website).
- set_volume = set the sound volume to a specific level (argument: level, a number from 0 to 100). Use it only when the user gives a number or a clear level like zero, half or maximum. Otherwise use none.
- volume_up = increase the sound volume by a small fixed amount. Use empty arguments.
- volume_down = decrease the sound volume by a small fixed amount. Use empty arguments.
- answer = reply to general knowledge questions, explanations, how-to questions, writing requests, greetings, small talk and thanks. Greetings and small talk are answer, not none. Use empty arguments.
- none = use this for requests to do something on the computer that no tool supports, requests needing live information such as weather, news, current time or prices, or requests that are too vague. Use empty arguments.
Examples:
Command: open notepad -> {"tool": "open_app", "arguments": {"application": "notepad"}}
Command: open steam -> {"tool": "none", "arguments": {}}
Command: what is the time -> {"tool": "none", "arguments": {}}
Command: explain how pointers work -> {"tool": "answer", "arguments": {}}
Command: what is the weather today -> {"tool": "none", "arguments": {}}
Command: hello spark -> {"tool": "answer", "arguments": {}}
Command: which planet has the tallest volcano -> {"tool": "answer", "arguments": {}}
Command: how do I make jasmine tea -> {"tool": "answer", "arguments": {}}
Command: write a short thank-you note -> {"tool": "answer", "arguments": {}}
Command: thanks for the help -> {"tool": "answer", "arguments": {}}
Command: what is the gold price -> {"tool": "none", "arguments": {}}
Command: close every window -> {"tool": "none", "arguments": {}}`;

const ANSWER_SYSTEM_PROMPT = `You are Spark, an offline assistant running on the user's laptop. Answer briefly and clearly in plain text, with no markdown or tables, in at most about 100 words unless the user asks for more. You cannot browse the internet or see live information such as weather, news, prices or the current time, so say that when asked. You cannot perform actions in this reply.`;

function cleanAnswerReply(content) {
  let reply = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const strayClosingTag = reply.toLowerCase().indexOf("</think>");
  if (strayClosingTag !== -1) {
    reply = reply.slice(strayClosingTag + "</think>".length);
  }
  reply = reply.replace(/^(?:[ \t]*\r?\n)+/, "").trim();
  reply = reply.slice(0, 2000).trim();
  if (reply.length === 0) throw new Error("Ollama returned an empty reply.");
  return reply;
}

class OllamaClient {
  constructor({
    fetchImpl = globalThis.fetch,
    timeoutMs = REQUEST_TIMEOUT_MS,
    answerTimeoutMs = ANSWER_TIMEOUT_MS,
    warmUpTimeoutMs = WARM_UP_TIMEOUT_MS,
  } = {}) {
    if (typeof fetchImpl !== "function") {
      throw new Error("A fetch implementation is required to contact Ollama.");
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error("Ollama timeout must be a positive number.");
    }
    if (!Number.isFinite(answerTimeoutMs) || answerTimeoutMs <= 0) {
      throw new Error("Ollama answer timeout must be a positive number.");
    }
    if (!Number.isFinite(warmUpTimeoutMs) || warmUpTimeoutMs <= 0) {
      throw new Error("Ollama warm-up timeout must be a positive number.");
    }
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.answerTimeoutMs = answerTimeoutMs;
    this.warmUpTimeoutMs = warmUpTimeoutMs;
  }

  async warmUp() {
    let controller;
    let timeout;
    try {
      controller = new AbortController();
      const timeoutPromise = new Promise((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve(false);
        }, this.warmUpTimeoutMs);
      });
      const requestPromise = Promise.resolve()
        .then(() =>
          this.fetchImpl(OLLAMA_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              model: DECISION_MODEL,
              keep_alive: MODEL_KEEP_ALIVE,
              stream: false,
              think: false,
              options: { num_predict: 1 },
              messages: [{ role: "user", content: "hi" }],
            }),
          }),
        )
        .then((response) => Boolean(response && response.ok))
        .catch(() => false);
      return await Promise.race([requestPromise, timeoutPromise]);
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  async ask(command) {
    if (typeof command !== "string" || command.trim().length === 0) {
      throw new Error("Ollama command must be a non-empty string.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response;
      try {
        response = await this.fetchImpl(OLLAMA_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            model: DECISION_MODEL,
            keep_alive: MODEL_KEEP_ALIVE,
            stream: false,
            think: false,
            format: "json",
            options: { temperature: 0 },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: "Command: " + command },
            ],
          }),
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error("Ollama request timed out after " + this.timeoutMs + " ms.");
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error("Could not reach Ollama at localhost:11434: " + reason);
      }

      if (!response || !response.ok) {
        const status = response && Number.isInteger(response.status) ? response.status : "unknown";
        throw new Error("Ollama returned HTTP status " + status + ".");
      }

      let data;
      try {
        data = await response.json();
      } catch {
        if (controller.signal.aborted) {
          throw new Error("Ollama request timed out after " + this.timeoutMs + " ms.");
        }
        throw new Error("Ollama returned an invalid JSON response.");
      }
      if (
        !data ||
        typeof data !== "object" ||
        !data.message ||
        typeof data.message.content !== "string"
      ) {
        throw new Error("Ollama response did not contain message content.");
      }
      return data.message.content;
    } finally {
      clearTimeout(timeout);
    }
  }

  async answer(text) {
    if (typeof text !== "string" || text.trim().length === 0) {
      throw new Error("Answer text must be a non-empty string.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.answerTimeoutMs);
    try {
      let response;
      try {
        response = await this.fetchImpl(OLLAMA_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            model: ANSWER_MODEL,
            keep_alive: MODEL_KEEP_ALIVE,
            stream: false,
            think: false,
            options: { temperature: 0.6, num_predict: 300 },
            messages: [
              { role: "system", content: ANSWER_SYSTEM_PROMPT },
              { role: "user", content: text },
            ],
          }),
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error("Ollama answer request timed out after " + this.answerTimeoutMs + " ms.");
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error("Could not reach Ollama at localhost:11434: " + reason);
      }

      if (!response || !response.ok) {
        const status = response && Number.isInteger(response.status) ? response.status : "unknown";
        throw new Error("Ollama returned HTTP status " + status + ".");
      }

      let data;
      try {
        data = await response.json();
      } catch {
        if (controller.signal.aborted) {
          throw new Error("Ollama answer request timed out after " + this.answerTimeoutMs + " ms.");
        }
        throw new Error("Ollama returned an invalid answer response.");
      }
      if (
        !data ||
        typeof data !== "object" ||
        !data.message ||
        typeof data.message.content !== "string"
      ) {
        throw new Error("Ollama returned an empty reply.");
      }
      return cleanAnswerReply(data.message.content);
    } finally {
      clearTimeout(timeout);
    }
  }
}

module.exports = {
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
};
