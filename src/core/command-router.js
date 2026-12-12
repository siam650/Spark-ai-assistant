"use strict";

const { KNOWN_WEBSITES, KNOWN_WEBSITE_DOMAINS } = require("./tool-registry");
const { extractAddresses, parseHttpUrl } = require("./website-utils");

const ACTION_PATTERN =
  /\b(?:open|launch|start|run|visit|go\s+to|take\s+me\s+to|bring\s+up|pull\s+up|browse|set|increase|decrease|raise|lower|turn|make|play|send|delete|close|search|find|tell|read)\b/gi;

const VOLUME_UP_PATTERN =
  /\b(?:make\s+(?:it|the\s+volume)\s+louder|turn\s+(?:it|the\s+volume)\s+up|louder|raise\s+(?:(?:my|the)\s+)?volume|increase\s+(?:(?:my|the)\s+)?volume|(?:turn\s+)?(?:(?:my|the)\s+)?volume\s+up)\b/gi;
const VOLUME_DOWN_PATTERN =
  /\b(?:make\s+(?:it|the\s+volume)\s+quieter|turn\s+(?:it|the\s+volume)\s+down|quieter|lower\s+(?:(?:my|the)\s+)?volume|decrease\s+(?:(?:my|the)\s+)?volume|(?:turn\s+)?(?:(?:my|the)\s+)?volume\s+down)\b/gi;

function noneResult(reason) {
  const result = { tool: "none", arguments: {} };
  if (reason) result.reason = reason;
  return result;
}

function findMatches(command, pattern) {
  return Array.from(command.matchAll(new RegExp(pattern.source, pattern.flags)));
}

function findVolumeActions(command) {
  return [
    ...findMatches(command, VOLUME_UP_PATTERN).map((match) => ({
      tool: "volume_up",
      start: match.index,
      end: match.index + match[0].length,
    })),
    ...findMatches(command, VOLUME_DOWN_PATTERN).map((match) => ({
      tool: "volume_down",
      start: match.index,
      end: match.index + match[0].length,
    })),
  ].sort((left, right) => left.start - right.start);
}

function containsMultipleActions(command) {
  const volumeActions = findVolumeActions(command);
  const otherActions = findMatches(command, ACTION_PATTERN).filter(
    (match) =>
      !volumeActions.some(
        (action) => match.index >= action.start && match.index < action.end,
      ),
  );
  return volumeActions.length + otherActions.length > 1;
}

function routeVolumeChange(command) {
  const actions = findVolumeActions(command);
  const hasUp = actions.some((action) => action.tool === "volume_up");
  const hasDown = actions.some((action) => action.tool === "volume_down");

  if (hasUp && hasDown) return noneResult("multiple_actions");
  if (actions.length === 0) return null;
  if (/\d|\b(?:zero|half|maximum)\b/i.test(command)) return null;

  return { tool: actions[0].tool, arguments: {} };
}

function routeVolumeLevel(command) {
  if (/\d/.test(command)) return null;
  if (!/\b(?:volume|sound|audio)\b/i.test(command)) return null;

  let level = null;
  if (/\b(?:zero)\b/i.test(command)) level = 0;
  else if (/\b(?:half)\b/i.test(command)) level = 50;
  else if (/\b(?:max|maximum|full)\b/i.test(command)) level = 100;

  if (level === null) return null;
  return { tool: "set_volume", arguments: { level } };
}

function findKnownWebsite(command) {
  const addresses = extractAddresses(command);
  let commandWithoutAddresses = command;
  for (const address of addresses) {
    commandWithoutAddresses = commandWithoutAddresses.replace(address, " ");
  }
  const lowerCommand = commandWithoutAddresses
    .replace(/\bgoogle\s+chrome\b/gi, " ")
    .toLowerCase();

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
  if (containsMultipleActions(text)) return noneResult("multiple_actions");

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

  const volumeLevel = routeVolumeLevel(text);
  if (volumeLevel) return volumeLevel;
  return routeVolumeChange(text);
}

module.exports = { containsMultipleActions, findKnownWebsite, routeCommand };
