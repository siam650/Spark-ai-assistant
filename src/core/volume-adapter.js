"use strict";

const UNSUPPORTED = Object.freeze({
  ok: false,
  message: "volume control not configured",
});

async function setVolume() {
  return { ...UNSUPPORTED };
}

async function volumeUp() {
  return { ...UNSUPPORTED };
}

async function volumeDown() {
  return { ...UNSUPPORTED };
}

module.exports = { setVolume, volumeUp, volumeDown };
