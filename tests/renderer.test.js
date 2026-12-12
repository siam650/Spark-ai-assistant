"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createElement() {
  const listeners = {};
  return {
    value: "",
    disabled: false,
    textContent: "",
    listeners,
    addEventListener(name, listener) {
      listeners[name] = listener;
    },
    focus() {
      this.focused = true;
    },
  };
}

async function runSubmit(resultOrError) {
  const form = createElement();
  const commandInput = createElement();
  const sendButton = createElement();
  const holdToTalkButton = createElement();
  const resultArea = createElement();

  commandInput.value = "open notepad";
  sendButton.disabled = false;

  const elements = {
    "command-form": form,
    "command-input": commandInput,
    "send-button": sendButton,
    "hold-to-talk": holdToTalkButton,
    result: resultArea,
  };

  const context = {
    document: {
      getElementById(id) {
        return elements[id];
      },
    },
    window: {
      spark: {
        async processCommand(text) {
          assert.equal(text, "open notepad");
          if (resultOrError instanceof Error) throw resultOrError;
          return resultOrError;
        },
      },
    },
  };

  const source = fs.readFileSync(
    require("node:path").join(__dirname, "../src/renderer/renderer.js"),
    "utf8",
  );
  vm.runInNewContext(source, context);

  await form.listeners.submit({
    preventDefault() {},
  });
  await new Promise((resolve) => setImmediate(resolve));

  return { commandInput, sendButton, resultArea };
}

test("renderer clears and focuses the input after a successful command", async () => {
  const state = await runSubmit({
    ok: true,
    message: "Started notepad.",
  });
  assert.equal(state.commandInput.value, "");
  assert.equal(state.commandInput.focused, true);
  assert.equal(state.sendButton.disabled, false);
  assert.equal(state.resultArea.textContent, "Started notepad.");
});

test("renderer clears and focuses the input after a failed command", async () => {
  const state = await runSubmit({
    ok: false,
    message: "The local AI is not running.",
  });
  assert.equal(state.commandInput.value, "");
  assert.equal(state.commandInput.focused, true);
  assert.equal(state.sendButton.disabled, false);
  assert.equal(state.resultArea.textContent, "The local AI is not running.");
});
