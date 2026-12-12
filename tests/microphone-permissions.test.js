"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMicrophonePermissionPolicy } = require("../src/main/microphone-permissions");

const appUrl = "file:///app/src/renderer/index.html";

test("allows only audio media requests from the exact app page in the main frame", () => {
  const policy = createMicrophonePermissionPolicy(appUrl);
  const results = [];
  policy.request(
    {},
    "media",
    (allowed) => results.push(allowed),
    { requestingUrl: appUrl, isMainFrame: true, mediaTypes: ["audio"] },
  );
  policy.request(
    {},
    "media",
    (allowed) => results.push(allowed),
    { requestingUrl: appUrl, isMainFrame: true, mediaTypes: ["audio", "video"] },
  );
  policy.request(
    {},
    "media",
    (allowed) => results.push(allowed),
    { requestingUrl: "file:///other.html", isMainFrame: true, mediaTypes: ["audio"] },
  );
  policy.request(
    {},
    "geolocation",
    (allowed) => results.push(allowed),
    { requestingUrl: appUrl, isMainFrame: true, mediaTypes: ["audio"] },
  );
  assert.deepEqual(results, [true, false, false, false]);
});

test("permission checks require the app page, app origin, and audio-only media", () => {
  const policy = createMicrophonePermissionPolicy(appUrl);
  const webContents = { getURL: () => appUrl };

  assert.equal(
    policy.check(webContents, "media", "file://", {
      requestingUrl: appUrl,
      isMainFrame: true,
      mediaType: "audio",
    }),
    true,
  );
  assert.equal(
    policy.check(webContents, "media", "https://example.com", {
      requestingUrl: appUrl,
      isMainFrame: true,
      mediaType: "audio",
    }),
    false,
  );
  assert.equal(
    policy.check(webContents, "media", "file://", {
      requestingUrl: appUrl,
      isMainFrame: true,
      mediaType: "video",
    }),
    false,
  );
  assert.equal(
    policy.check(webContents, "notifications", "file://", {
      requestingUrl: appUrl,
      isMainFrame: true,
      mediaType: "audio",
    }),
    false,
  );
  assert.equal(
    policy.check(webContents, "media", "file://", {
      requestingUrl: "file:///other.html",
      isMainFrame: true,
      mediaType: "audio",
    }),
    false,
  );
});
