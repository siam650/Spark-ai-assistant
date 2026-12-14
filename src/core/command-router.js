"use strict";

const {
  KNOWN_WEBSITES,
  KNOWN_WEBSITE_ALIASES,
  KNOWN_WEBSITE_DOMAINS,
} = require("./tool-registry");
const { extractAddresses, parseHttpUrl } = require("./website-utils");
const { APP_ALIASES } = require("./app-aliases");

const ACTION_PATTERN =
  /\b(?:open|launch|start|run|visit|go\s+to|take\s+me\s+to|bring\s+up|pull\s+up|browse|set|increase|decrease|raise|lower|turn|make|play|send|delete|close|search|find|tell|read)\b/gi;

const VOLUME_UP_PATTERN =
  /\b(?:make\s+(?:it|the\s+volume)\s+louder|turn\s+(?:it|the\s+volume)\s+up|louder|raise\s+(?:(?:my|the)\s+)?volume|increase\s+(?:(?:my|the)\s+)?volume|(?:turn\s+)?(?:(?:my|the)\s+)?volume\s+up)\b/gi;
const VOLUME_DOWN_PATTERN =
  /\b(?:make\s+(?:it|the\s+volume)\s+quieter|turn\s+(?:it|the\s+volume)\s+down|quieter|lower\s+(?:(?:my|the)\s+)?volume|decrease\s+(?:(?:my|the)\s+)?volume|(?:turn\s+)?(?:(?:my|the)\s+)?volume\s+down)\b/gi;
const AMBIGUOUS_WEBSITE_NAMES = new Set(["drive", "yt", "gemini"]);
const WEBSITE_NAVIGATION_PATTERN =
  /\b(?:open|go\s+to|visit|launch|start|show\s+me|take\s+me\s+to|bring\s+up|pull\s+up|browse|check|fire\s+up|head\s+to|navigate\s+to)\b/;
const TIME_REQUESTS = new Set([
  "what time is it",
  "what time is it now",
  "whats the time",
  "what is the time",
  "what is the time now",
  "tell me the time",
  "whats the time now",
  "current time",
  "the time please",
  "time",
  "what is the date",
  "whats the date",
  "whats todays date",
  "what is todays date",
  "what date is it",
  "what day is it",
  "what day is it today",
  "what is today",
  "tell me the date",
  "todays date",
]);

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

function routeNumericVolumeLevel(command) {
  if (/[-+−]\s*\d|\d[^\p{L}\p{N}\s]\d/u.test(command)) return null;

  const normalized = normalizeAppCommand(command);
  const match = normalized.match(
    /^(?:(?:set|make|change) (?:(?:the|my) )?volume(?: to)? |volume |turn the volume to )(\d+)(?: percent)?$/,
  );
  if (!match) return null;

  const level = Number(match[1]);
  if (level > 100) return null;
  return { tool: "set_volume", arguments: { level } };
}

function normalizeWebsiteCommand(command) {
  return command
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function startsWithQuestionOrDifference(command) {
  return (
    /^(?:(?:what|who|why|how|when|where|which|is|are|does|do)\b|can\s+you\s+explain\b|tell\s+me\s+about\b|explain\b)/i.test(
      command.trim(),
    ) || /\bdifference\s+between\b/i.test(command)
  );
}

function hasWebsiteNavigationPhrase(command) {
  const normalizedCommand = normalizeWebsiteCommand(command);
  return (
    WEBSITE_NAVIGATION_PATTERN.test(normalizedCommand) ||
    /\bi want to (?:read|use|see|watch|visit|browse|open|check)\b/.test(
      normalizedCommand,
    ) ||
    /\bi d like to (?:read|use|see|watch|visit|browse|open|check)\b/.test(
      normalizedCommand,
    ) ||
    /\blet s (?:go to|open|visit)\b/.test(normalizedCommand)
  );
}

function isWholeAddressCommand(command, address) {
  return (
    command
      .replace(address, " ")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim().length === 0
  );
}

function canRouteTypedAddress(command, addresses) {
  return (
    !startsWithQuestionOrDifference(command) &&
    (hasWebsiteNavigationPhrase(command) ||
      addresses.some((address) => isWholeAddressCommand(command, address)))
  );
}

function hasWebsiteIntent(command) {
  if (typeof command !== "string" || startsWithQuestionOrDifference(command)) {
    return false;
  }

  const addresses = extractAddresses(command);
  return (
    hasWebsiteNavigationPhrase(command) ||
    findKnownWebsite(command) !== null ||
    canRouteTypedAddress(command, addresses)
  );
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

  if (!startsWithQuestionOrDifference(command)) {
    const names = [
      ...Object.entries(KNOWN_WEBSITES),
      ...Object.entries(KNOWN_WEBSITE_ALIASES).map(([alias, name]) => [
        alias,
        KNOWN_WEBSITES[name],
        name,
      ]),
    ].map(([name, url, canonicalName]) => ({
      name,
      url,
      canonicalName: canonicalName || name,
    }));

    names.sort((left, right) => right.name.length - left.name.length);
    const normalizedCommand = normalizeWebsiteCommand(command);
    const hasNavigationPhrase = hasWebsiteNavigationPhrase(command);

    for (const { name, url, canonicalName } of names) {
      if (AMBIGUOUS_WEBSITE_NAMES.has(name)) {
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const explicitRequest = new RegExp(
          "^(?:open|go to|visit|launch|start|show me|take me to|bring up|pull up|browse) (?:the )?" +
            escapedName +
            "(?: (?:website|site))?$",
        );
        if (normalizedCommand !== name && !explicitRequest.test(normalizedCommand)) {
          continue;
        }
      }

      if (!hasNavigationPhrase && normalizedCommand !== name) continue;

      const aliasPattern = new RegExp(
        "(^|[^a-z0-9])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)",
        "i",
      );
      if (aliasPattern.test(lowerCommand)) return KNOWN_WEBSITES[canonicalName] || url;
    }
  }

  if (!canRouteTypedAddress(command, addresses)) return null;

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

function normalizeAppCommand(command, preserveTrailingPlease = false) {
  let normalized = command
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  while (/^(?:please|can you|could you|hey|umm|uh)\s+/.test(normalized)) {
    normalized = normalized.replace(/^(?:please|can you|could you|hey|umm|uh)\s+/, "");
  }
  normalized = normalized
    .replace(
      preserveTrailingPlease
        ? /(?:\s+for me)+$/
        : /(?:\s+(?:please|for me))+$/,
      "",
    )
    .trim();
  return normalized
    .split(" ")
    .filter((word, index, words) => index === 0 || word !== words[index - 1])
    .join(" ");
}

function routeAppAlias(command) {
  const normalized = normalizeAppCommand(command);
  const match = normalized.match(/^(open|launch|start|run)\s+(?:the\s+)?(.+)$/);
  if (!match) return null;

  for (const [application, aliases] of Object.entries(APP_ALIASES)) {
    if (aliases.includes(match[2])) {
      return { tool: "open_app", arguments: { application } };
    }
  }
  return null;
}

function routeFolder(command) {
  const normalized = normalizeAppCommand(command);
  const match = normalized.match(
    /^(?:open|show|go to|show me|take me to) (?:(?:my|the) )?(desktop|documents|document|docs|downloads|download|music|pictures|photos|videos|video)(?: folders?)?$/,
  );
  if (!match) return null;

  const folder = {
    desktop: "desktop",
    documents: "documents",
    document: "documents",
    docs: "documents",
    downloads: "downloads",
    download: "downloads",
    music: "music",
    pictures: "pictures",
    photos: "pictures",
    videos: "videos",
    video: "videos",
  }[match[1]];
  return { tool: "open_folder", arguments: { folder } };
}

function routeTimeRequest(command) {
  const normalized = normalizeAppCommand(command);
  const normalizedWithPlease = normalizeAppCommand(command, true);
  if (TIME_REQUESTS.has(normalized) || TIME_REQUESTS.has(normalizedWithPlease)) {
    return { tool: "get_time", arguments: {} };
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
  if (addresses.length > 0 && canRouteTypedAddress(text, addresses)) {
    const parsed = parseHttpUrl(addresses[0]);
    if (parsed) {
      return { tool: "open_website", arguments: { url: parsed.href } };
    }
    return noneResult();
  }

  const appAlias = routeAppAlias(text);
  if (appAlias) return appAlias;

  const folder = routeFolder(text);
  if (folder) return folder;

  const timeRequest = routeTimeRequest(text);
  if (timeRequest) return timeRequest;

  const numericVolumeLevel = routeNumericVolumeLevel(text);
  if (numericVolumeLevel) return numericVolumeLevel;

  const volumeLevel = routeVolumeLevel(text);
  if (volumeLevel) return volumeLevel;
  return routeVolumeChange(text);
}

module.exports = {
  containsMultipleActions,
  findKnownWebsite,
  hasWebsiteIntent,
  normalizeAppCommand,
  routeCommand,
};
