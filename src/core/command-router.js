"use strict";

const { KNOWN_WEBSITES, KNOWN_WEBSITE_DOMAINS } = require("./tool-registry");
const { extractAddresses, parseHttpUrl } = require("./website-utils");

const ACTION_PATTERN =
  /\b(?:open|launch|start|run|visit|go\s+to|take\s+me\s+to|bring\s+up|pull\s+up|browse|set|increase|decrease|turn|make|play|send|delete|close|search|find|tell|read)\b/gi;

function noneResult() {
  return { tool: "none", arguments: {} };
}

function containsMultipleActions(command) {
  const actions = command.match(ACTION_PATTERN) || [];
  return actions.length > 1;
}

function findKnownWebsite(command) {
  const addresses = extractAddresses(command);
  let commandWithoutAddresses = command;
  for (const address of addresses) {
    commandWithoutAddresses = commandWithoutAddresses.replace(address, " ");
  }
  const lowerCommand = commandWithoutAddresses.toLowerCase();

  for (const [name, url] of Object.entries(KNOWN_WEBSITES)) {
    const aliasPattern = new RegExp(
      "(^|[^a-z0-9])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)",
      "i",
    );
    if (aliasPattern.test(lowerCommand)) return url;
  }

  for (const address of addresses) {
    const parsed = parseHttpUrl(address);
    if (!parsed) continue;

    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
    for (const [domain, name] of Object.entries(KNOWN_WEBSITE_DOMAINS)) {
      if (hostname === domain || hostname.endsWith("." + domain)) {
        return KNOWN_WEBSITES[name];
      }
    }
  }

  return null;
}

function routeCommand(command) {
  if (typeof command !== "string" || command.trim().length === 0) {
    return noneResult();
  }

  const text = command.trim();
  if (containsMultipleActions(text)) return noneResult();

  const unsafeScheme = text.match(/\b([a-z][a-z\d+.-]*):/i);
  if (unsafeScheme && !/^https?$/i.test(unsafeScheme[1])) return noneResult();

  const knownWebsite = findKnownWebsite(text);
  if (knownWebsite) {
    return { tool: "open_website", arguments: { url: knownWebsite } };
  }

  const addresses = extractAddresses(text);
  if (addresses.length > 0) {
    const parsed = parseHttpUrl(addresses[0]);
    if (parsed) {
      return { tool: "open_website", arguments: { url: parsed.href } };
    }
    return noneResult();
  }

  return null;
}

module.exports = { containsMultipleActions, routeCommand };
