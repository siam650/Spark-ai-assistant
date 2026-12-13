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
  codeforces: "https://codeforces.com/",
  chatgpt: "https://chatgpt.com/",
  drive: "https://drive.google.com/",
  gmail: "https://mail.google.com/",
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  gemini: "https://gemini.google.com/",
  spotify: "https://open.spotify.com/",
});

const KNOWN_WEBSITE_ALIASES = Object.freeze({
  yt: "youtube",
  "you tube": "youtube",
  "google drive": "drive",
  "google mail": "gmail",
  "code forces": "codeforces",
  "chat gpt": "chatgpt",
  insta: "instagram",
  fb: "facebook",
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

const FOLDER_NAMES = Object.freeze([
  "desktop",
  "documents",
  "downloads",
  "music",
  "pictures",
  "videos",
]);

const TOOL_NAMES = Object.freeze([
  "open_app",
  "open_website",
  "open_folder",
  "get_time",
  "set_volume",
  "volume_up",
  "volume_down",
  "answer",
  "none",
]);

module.exports = {
  APP_NAMES,
  KNOWN_WEBSITES,
  KNOWN_WEBSITE_ALIASES,
  KNOWN_WEBSITE_DOMAINS,
  FOLDER_NAMES,
  TOOL_NAMES,
};
