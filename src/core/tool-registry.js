"use strict";

const APP_NAMES = Object.freeze([
  "chrome",
  "notepad",
  "code",
  "calc",
  "spotify",
  "discord",
  "word",
  "explorer",
  "paint",
]);

const KNOWN_WEBSITES = Object.freeze({
  youtube: "https://www.youtube.com/",
  google: "https://www.google.com/",
  w3schools: "https://www.w3schools.com/",
  github: "https://github.com/",
  wikipedia: "https://www.wikipedia.org/",
  netflix: "https://www.netflix.com/",
  stackoverflow: "https://stackoverflow.com/",
});

const KNOWN_WEBSITE_DOMAINS = Object.freeze({
  "youtube.com": "youtube",
  "google.com": "google",
  "w3schools.com": "w3schools",
  "github.com": "github",
  "wikipedia.org": "wikipedia",
  "netflix.com": "netflix",
  "stackoverflow.com": "stackoverflow",
});

const TOOL_NAMES = Object.freeze([
  "open_app",
  "open_website",
  "set_volume",
  "volume_up",
  "volume_down",
  "answer",
  "none",
]);

module.exports = { APP_NAMES, KNOWN_WEBSITES, KNOWN_WEBSITE_DOMAINS, TOOL_NAMES };
