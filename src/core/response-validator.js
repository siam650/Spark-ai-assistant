"use strict";

const {
  APP_NAMES,
  FOLDER_NAMES,
  KNOWN_WEBSITES,
  TOOL_NAMES,
} = require("./tool-registry");
const { findKnownWebsite } = require("./command-router");
const { addressAppearsInText, parseHttpUrl } = require("./website-utils");

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value, expectedKeys) {
  const keys = Object.keys(value);
  return (
    keys.length === expectedKeys.length &&
    expectedKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

function validateArguments(tool, args, userCommand) {
  if (!isRecord(args)) throw new Error("Tool arguments must be a JSON object.");

  switch (tool) {
    case "open_app":
      if (!hasExactKeys(args, ["application"]) || !APP_NAMES.includes(args.application)) {
        throw new Error("open_app requires one allowlisted application name.");
      }
      break;
    case "open_folder":
      if (!hasExactKeys(args, ["folder"]) || !FOLDER_NAMES.includes(args.folder)) {
        throw new Error("open_folder requires one allowlisted folder name.");
      }
      break;
    case "open_website": {
      if (!hasExactKeys(args, ["url"]) || typeof args.url !== "string") {
        throw new Error("open_website requires one URL string.");
      }
      const url = parseHttpUrl(args.url);
      if (!url) throw new Error("open_website requires a valid HTTP or HTTPS URL without credentials.");
      const isFixedKnownDestination =
        Object.values(KNOWN_WEBSITES).includes(url.href) &&
        typeof userCommand === "string" &&
        findKnownWebsite(userCommand) === url.href;
      const isUserProvidedAddress =
        typeof userCommand === "string" && addressAppearsInText(args.url, userCommand);
      if (!isFixedKnownDestination && !isUserProvidedAddress) {
        throw new Error("open_website URL must be present in the user's command.");
      }
      return { url: url.href };
    }
    case "set_volume":
      if (
        !hasExactKeys(args, ["level"]) ||
        typeof args.level !== "number" ||
        !Number.isFinite(args.level) ||
        args.level < 0 ||
        args.level > 100
      ) {
        throw new Error("set_volume requires a numeric level from 0 to 100.");
      }
      break;
    case "volume_up":
    case "volume_down":
    case "get_time":
    case "answer":
    case "none":
      if (!hasExactKeys(args, [])) {
        throw new Error(tool + " does not accept arguments.");
      }
      break;
    default:
      throw new Error("Unsupported tool.");
  }
  return args;
}

function validateToolCall(value, userCommand) {
  if (!isRecord(value) || !hasExactKeys(value, ["tool", "arguments"])) {
    throw new Error("Model response must contain only tool and arguments.");
  }
  if (typeof value.tool !== "string" || !TOOL_NAMES.includes(value.tool)) {
    throw new Error("Model selected an unknown tool.");
  }

  const args = value.arguments;
  const normalizedArguments = validateArguments(value.tool, args, userCommand);
  return { tool: value.tool, arguments: normalizedArguments };
}

function parseModelResponse(content, userCommand) {
  if (typeof content !== "string") throw new Error("Model response content must be a string.");

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Model response was not valid JSON.");
  }
  return validateToolCall(parsed, userCommand);
}

module.exports = { parseModelResponse, validateToolCall };
