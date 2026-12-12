"use strict";

function parseHttpUrl(value) {
  if (typeof value !== "string" || value.length === 0 || /\s|[\u0000-\u001f]/.test(value)) {
    return null;
  }

  let candidate = value;
  if (/^www\./i.test(candidate) || !/^[a-z][a-z\d+.-]*:/i.test(candidate)) {
    candidate = "https://" + candidate;
  }

  try {
    const url = new URL(candidate);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function extractAddresses(text) {
  const candidates =
    text.match(
      /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:\/[^\s<>"']*)?/gi,
    ) || [];

  return candidates
    .map((candidate) => candidate.replace(/[.,!?;:)\]}]+$/g, ""))
    .filter((candidate) => candidate.length > 0);
}

function sameAddress(left, right) {
  const leftUrl = parseHttpUrl(left);
  const rightUrl = parseHttpUrl(right);
  if (!leftUrl || !rightUrl) return false;

  return (
    leftUrl.protocol === rightUrl.protocol &&
    leftUrl.host.toLowerCase() === rightUrl.host.toLowerCase() &&
    leftUrl.pathname === rightUrl.pathname &&
    leftUrl.search === rightUrl.search &&
    leftUrl.hash === rightUrl.hash
  );
}

function addressAppearsInText(address, text) {
  return extractAddresses(text).some((candidate) => sameAddress(address, candidate));
}

module.exports = { addressAppearsInText, extractAddresses, parseHttpUrl };
