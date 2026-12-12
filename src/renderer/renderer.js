"use strict";

const form = document.getElementById("command-form");
const commandInput = document.getElementById("command-input");
const sendButton = document.getElementById("send-button");
const resultArea = document.getElementById("result");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  sendButton.disabled = true;
  resultArea.textContent = "Thinking...";

  try {
    const result = await window.spark.processCommand(commandInput.value);
    resultArea.textContent =
      result && typeof result.message === "string"
        ? result.message
        : "The command could not be completed.";
  } catch {
    resultArea.textContent = "Could not send the command. Please try again.";
  } finally {
    sendButton.disabled = false;
    commandInput.value = "";
    commandInput.focus();
  }
});
