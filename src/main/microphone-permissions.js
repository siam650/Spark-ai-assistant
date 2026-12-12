"use strict";

function isAudioOnly(details, isRequest) {
  if (isRequest) {
    return (
      Array.isArray(details.mediaTypes) &&
      details.mediaTypes.length === 1 &&
      details.mediaTypes[0] === "audio"
    );
  }
  return details.mediaType === "audio";
}

function isOwnPage(url, appUrl) {
  return typeof url === "string" && url === appUrl;
}

function createMicrophonePermissionPolicy(appUrl) {
  return {
    request(webContents, permission, callback, details = {}) {
      const allowed =
        permission === "media" &&
        isOwnPage(details.requestingUrl, appUrl) &&
        details.isMainFrame === true &&
        isAudioOnly(details, true);
      callback(allowed);
    },

    check(webContents, permission, requestingOrigin, details = {}) {
      const appOrigin = new URL(appUrl).origin;
      const ownOrigin =
        requestingOrigin === appOrigin ||
        (appOrigin === "null" && requestingOrigin === "file://");
      const currentUrl = webContents && typeof webContents.getURL === "function"
        ? webContents.getURL()
        : "";
      const securityOrigin = details.securityOrigin;
      const ownSecurityOrigin =
        securityOrigin === undefined ||
        securityOrigin === appOrigin ||
        (appOrigin === "null" && securityOrigin === "file://");
      return (
        permission === "media" &&
        ownOrigin &&
        ownSecurityOrigin &&
        isOwnPage(details.requestingUrl || currentUrl, appUrl) &&
        details.isMainFrame === true &&
        isAudioOnly(details, false)
      );
    },
  };
}

module.exports = { createMicrophonePermissionPolicy };
