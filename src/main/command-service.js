"use strict";

function getErrorMessage(error) {
  try {
    return error && typeof error.message === "string" ? error.message : "";
  } catch {
    return "";
  }
}

function getFriendlyOllamaMessage(message, tool) {
  if (typeof message !== "string") return null;
  if (tool === "answer" && /Ollama returned HTTP status 404/i.test(message)) {
    return "The answer model is not installed. Run: ollama pull qwen3:4b";
  }
  if (/could not reach ollama|cannot reach ollama/i.test(message)) {
    return "The local AI is not running. Start Ollama and try again.";
  }
  if (/timed out/i.test(message)) {
    return "The local AI request timed out. Check Ollama and try again.";
  }
  return null;
}

function createCommandService({ assistant, execute }) {
  if (!assistant || typeof assistant.processCommand !== "function") {
    throw new Error("An assistant with a processCommand(text) method is required.");
  }
  if (typeof execute !== "function") {
    throw new Error("An execute(decision, text) function is required.");
  }

  let busy = false;

  return {
    async processCommand(text) {
      if (busy) return { ok: false, message: "Spark is busy." };
      if (typeof text !== "string") {
        return { ok: false, message: "Enter a text command." };
      }
      if (text.trim().length === 0) {
        return { ok: false, message: "Enter a text command." };
      }
      if (text.length > 500) {
        return { ok: false, message: "Command must be 500 characters or fewer." };
      }

      busy = true;
      let decisionTool = null;
      try {
        const decision = await assistant.processCommand(text);
        decisionTool =
          decision && typeof decision.tool === "string" ? decision.tool : null;
        const outcome = await execute(decision, text);
        if (outcome && outcome.ok === false && outcome.tool === "answer") {
          const friendlyMessage = getFriendlyOllamaMessage(outcome.message, outcome.tool);
          if (friendlyMessage) return { ...outcome, message: friendlyMessage };
        }
        return outcome;
      } catch (error) {
        const friendlyMessage = getFriendlyOllamaMessage(getErrorMessage(error), decisionTool);
        if (friendlyMessage) return { ok: false, message: friendlyMessage };
        return {
          ok: false,
          message: "Something went wrong while processing your command. Please try again.",
        };
      } finally {
        busy = false;
      }
    },
  };
}

module.exports = { createCommandService };
