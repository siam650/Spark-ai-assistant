"use strict";

function getErrorMessage(error) {
  try {
    return error && typeof error.message === "string" ? error.message : "";
  } catch {
    return "";
  }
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
      try {
        const decision = await assistant.processCommand(text);
        return await execute(decision, text);
      } catch (error) {
        const message = getErrorMessage(error);
        if (/could not reach ollama|cannot reach ollama/i.test(message)) {
          return {
            ok: false,
            message: "The local AI is not running. Start Ollama and try again.",
          };
        }
        if (/timed out/i.test(message)) {
          return {
            ok: false,
            message: "The local AI request timed out. Check Ollama and try again.",
          };
        }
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
