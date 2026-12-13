"use strict";

const { normalizeAppCommand } = require("./command-router");

function createClock({ now = () => new Date(), locale, timeZone } = {}) {
  function formatDate(date) {
    const parts = new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone,
    }).formatToParts(date);
    const part = (type) => parts.find((item) => item.type === type).value;
    return `Today is ${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}.`;
  }

  function formatTime(date) {
    const time = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    }).format(date);
    return `It's ${time}.`;
  }

  function answer(userCommand) {
    const normalized = normalizeAppCommand(userCommand);
    const wantsDate = /\b(?:date|day|today)\b/.test(normalized);
    const wantsTime = /\btime\b/.test(normalized);
    const date = now();

    if (wantsDate && !wantsTime) {
      return { ok: true, message: formatDate(date) };
    }
    if (wantsTime && !wantsDate) {
      return { ok: true, message: formatTime(date) };
    }
    return { ok: true, message: formatDate(date) + " " + formatTime(date) };
  }

  return { answer };
}

module.exports = { createClock };
