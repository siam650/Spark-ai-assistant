"use strict";

const { launchApp } = require("./app-launcher");
const volumeAdapter = require("./volume-adapter");
const { validateToolCall } = require("./response-validator");
const { findKnownWebsite } = require("./command-router");
const { KNOWN_WEBSITES } = require("./tool-registry");
const { addressAppearsInText, parseHttpUrl } = require("./website-utils");

function readToolName(toolCall) {
  try {
    return toolCall && typeof toolCall.tool === "string" ? toolCall.tool : null;
  } catch {
    return null;
  }
}

function result(ok, tool, message) {
  return { ok, tool, message };
}

function isHandlerResult(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.ok === "boolean" &&
    typeof value.message === "string"
  );
}

function createToolExecutor(handlers) {
  return async function execute(toolCall, userCommand) {
    let tool = readToolName(toolCall);

    try {
      let validationInput = toolCall;
      if (
        toolCall &&
        typeof toolCall === "object" &&
        Object.prototype.hasOwnProperty.call(toolCall, "reason")
      ) {
        validationInput = { tool: toolCall.tool, arguments: toolCall.arguments };
      }
      const validated = validateToolCall(validationInput, userCommand);
      tool = validated.tool;

      if (tool === "none") {
        if (
          toolCall &&
          typeof toolCall === "object" &&
          toolCall.reason === "multiple_actions"
        ) {
          return result(
            true,
            tool,
            "I can only do one thing at a time. Please ask for one thing.",
          );
        }
        return result(true, tool, "No action taken.");
      }

      if (tool === "answer" && (
        typeof userCommand !== "string" ||
        userCommand.trim().length === 0 ||
        userCommand.length > 500
      )) {
        return result(false, tool, "Answer command must be non-empty text of 500 characters or fewer.");
      }

      if (tool === "get_time" && (
        typeof userCommand !== "string" ||
        userCommand.trim().length === 0 ||
        userCommand.length > 500
      )) {
        return result(false, tool, "Time command must be non-empty text of 500 characters or fewer.");
      }

      if (tool === "open_website") {
        const normalizedUrl = validated.arguments.url;
        const parsedUrl = parseHttpUrl(normalizedUrl);
        const isFixedKnownDestination =
          parsedUrl &&
          Object.values(KNOWN_WEBSITES).includes(parsedUrl.href) &&
          typeof userCommand === "string" &&
          findKnownWebsite(userCommand) === parsedUrl.href;
        const isUserProvidedAddress =
          typeof userCommand === "string" &&
          addressAppearsInText(normalizedUrl, userCommand);
        if (
          !parsedUrl ||
          (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") ||
          parsedUrl.username ||
          parsedUrl.password ||
          (!isFixedKnownDestination && !isUserProvidedAddress)
        ) {
          return result(false, tool, "Website address failed validation.");
        }
      }

      const handlerName = {
        open_app: "openApp",
        open_website: "openWebsite",
        open_folder: "openFolder",
        get_time: "getTime",
        set_volume: "setVolume",
        volume_up: "volumeUp",
        volume_down: "volumeDown",
        answer: "answer",
      }[tool];
      const handler = handlers && handlers[handlerName];

      if (typeof handler !== "function") {
        return result(false, tool, "Tool handler is not configured.");
      }

      let handlerResult;
      switch (tool) {
        case "open_app":
          handlerResult = await handler(validated.arguments.application);
          break;
        case "open_website":
          handlerResult = await handler(validated.arguments.url);
          break;
        case "open_folder":
          handlerResult = await handler(validated.arguments.folder);
          break;
        case "get_time":
          handlerResult = await handler(userCommand);
          break;
        case "set_volume":
          handlerResult = await handler(validated.arguments.level);
          break;
        case "volume_up":
        case "volume_down":
          handlerResult = await handler();
          break;
        case "answer":
          handlerResult = await handler(userCommand);
          break;
        default:
          return result(false, tool, "Tool is not supported.");
      }

      if (!isHandlerResult(handlerResult)) {
        return result(false, tool, "Tool handler returned an invalid result.");
      }
      return result(handlerResult.ok, tool, handlerResult.message);
    } catch {
      return result(false, tool, "Tool execution failed.");
    }
  };
}

const execute = createToolExecutor({
  openApp: launchApp,
  openWebsite: undefined,
  setVolume: volumeAdapter.setVolume,
  volumeUp: volumeAdapter.volumeUp,
  volumeDown: volumeAdapter.volumeDown,
});

module.exports = { createToolExecutor, execute };
