"use strict";

const MODEL = "qwen3:1.7b";
const OLLAMA_URL = "http://localhost:11434/api/chat";
const REQUEST_TIMEOUT_MS = 15000;

const SYSTEM_PROMPT = `You are a Windows assistant. Reply with ONLY a JSON object and nothing else, in this format: {"tool": "tool_name", "arguments": {}}.
Available tools:
- open_app = launch a program (argument: application). The application must be exactly one of: chrome, notepad, code, calc, spotify, discord, word, explorer, paint. Map the user's words to one of these names (for example VS Code = code, calculator = calc, file explorer = explorer). If the program is not in this list, use none.
- open_website = open a web address in the browser (argument: url, only when the user names a website).
- set_volume = set the sound volume to a specific level (argument: level, a number from 0 to 100). Use it only when the user gives a number or a clear level like zero, half or maximum. Otherwise use none.
- volume_up = increase the sound volume by a small fixed amount. Use empty arguments.
- volume_down = decrease the sound volume by a small fixed amount. Use empty arguments.
- none = use this when no tool above fits, the request is unclear, or a needed detail is missing. Use empty arguments.
Examples:
Command: open notepad -> {"tool": "open_app", "arguments": {"application": "notepad"}}
Command: open steam -> {"tool": "none", "arguments": {}}
Command: what is the time -> {"tool": "none", "arguments": {}}`;

class OllamaClient {
  constructor({ fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    if (typeof fetchImpl !== "function") {
      throw new Error("A fetch implementation is required to contact Ollama.");
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error("Ollama timeout must be a positive number.");
    }
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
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
            model: MODEL,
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
}

module.exports = { MODEL, OLLAMA_URL, REQUEST_TIMEOUT_MS, SYSTEM_PROMPT, OllamaClient };
