"use strict";

const { routeCommand } = require("./command-router");
const { parseModelResponse } = require("./response-validator");

function createAssistant({ ollamaClient }) {
  if (!ollamaClient || typeof ollamaClient.ask !== "function") {
    throw new Error("An Ollama client with an ask(command) method is required.");
  }

  return {
    async processCommand(command) {
      if (typeof command !== "string" || command.trim().length === 0) {
        throw new Error("Command must be a non-empty string.");
      }

      const routed = routeCommand(command);
      if (routed) return routed;

      const content = await ollamaClient.ask(command);
      return parseModelResponse(content, command);
    },
  };
}

module.exports = { createAssistant };
