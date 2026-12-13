"use strict";

const form = document.getElementById("command-form");
const commandInput = document.getElementById("command-input");
const sendButton = document.getElementById("send-button");
const holdToTalkButton = document.getElementById("hold-to-talk");
const resultArea = document.getElementById("result");
const SILENCE_RMS_THRESHOLD = 0.01;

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

let isHolding = false;
let voiceBusy = false;
let recordingSession = null;

function stopTracks(stream) {
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
  }
}

function stopRecording(session) {
  if (!session || session.stopped) return;
  session.stopped = true;
  clearTimeout(session.maxDurationTimer);
  if (session.recorder && session.recorder.state !== "inactive") {
    session.recorder.stop();
  }
  stopTracks(session.stream);
}

function resampleToMono16k(audioBuffer) {
  const sourceRate = audioBuffer.sampleRate;
  const sourceLength = Math.min(
    audioBuffer.length,
    Math.floor(sourceRate * 10),
  );
  const channels = [];
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel += 1) {
    channels.push(audioBuffer.getChannelData(channel));
  }

  const outputLength = Math.floor((sourceLength * 16000) / sourceRate);
  const output = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index += 1) {
    const sourcePosition = (index * sourceRate) / 16000;
    const lower = Math.floor(sourcePosition);
    const upper = Math.min(lower + 1, sourceLength - 1);
    const fraction = sourcePosition - lower;
    let sample = 0;
    for (const channel of channels) {
      sample += channel[lower] * (1 - fraction) + channel[upper] * fraction;
    }
    output[index] = sample / channels.length;
  }
  return output;
}

async function submitRecording(session) {
  voiceBusy = true;
  holdToTalkButton.disabled = true;
  let audioContext;
  try {
    audioContext = new window.AudioContext();
    const blob = new Blob(session.chunks, { type: session.recorder.mimeType });
    const audioBuffer = await audioContext.decodeAudioData(await blob.arrayBuffer());
    if (session.durationMs < 400) {
      resultArea.textContent = "Hold the button a bit longer.";
      return;
    }

    const samples = resampleToMono16k(audioBuffer);
    const rms = window.SparkWavEncoder.calculateRms(samples);
    console.log("Recording RMS: " + rms.toFixed(4));
    if (rms < SILENCE_RMS_THRESHOLD) {
      resultArea.textContent = "I didn't hear anything.";
      return;
    }

    const wav = window.SparkWavEncoder.encodePcmWav(samples);
    resultArea.textContent = "Thinking...";
    const result = await window.spark.transcribeAndRun(wav);
    const heard = result && typeof result.heard === "string" ? result.heard : "";
    const message =
      result && typeof result.message === "string"
        ? result.message
        : "The command could not be completed.";
    const timings = result && result.timings ? result.timings : {};
    const transcribeMs = Number.isFinite(timings.transcribeMs) ? timings.transcribeMs : 0;
    const commandMs = Number.isFinite(timings.commandMs) ? timings.commandMs : 0;
    const releaseToResultMs = performance.now() - session.releasedAt;
    resultArea.textContent =
      "Heard: " + heard + "\n" + message +
      "\nTook " + (releaseToResultMs / 1000).toFixed(1) +
      " s (speech recognition " + (transcribeMs / 1000).toFixed(1) +
      " s, command " + (commandMs / 1000).toFixed(1) + " s)";
  } catch {
    resultArea.textContent = "Could not process the recording. Please try again.";
  } finally {
    if (audioContext) {
      try {
        await audioContext.close();
      } catch {
        // AudioContext cleanup must not leave the talk control disabled.
      }
    }
    voiceBusy = false;
    holdToTalkButton.disabled = false;
  }
}

async function beginRecording() {
  if (recordingSession || voiceBusy || sendButton.disabled) return;

  const session = { chunks: [], recorder: null, stream: null, stopped: false };
  recordingSession = session;
  try {
    const stream = await window.navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    session.stream = stream;
    if (!isHolding) {
      stopTracks(stream);
      recordingSession = null;
      return;
    }

    const recorder = new MediaRecorder(stream);
    session.recorder = recorder;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) session.chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      if (session.failed) return;
      if (recordingSession === session) recordingSession = null;
      void submitRecording(session);
    }, { once: true });
    recorder.addEventListener("error", () => {
      session.failed = true;
      stopRecording(session);
      if (recordingSession === session) recordingSession = null;
      voiceBusy = false;
      holdToTalkButton.disabled = false;
      resultArea.textContent = "Could not record audio. Please try again.";
    }, { once: true });
    recorder.start();
    session.startedAt = performance.now();
    resultArea.textContent = "Listening...";
    session.maxDurationTimer = setTimeout(() => {
      isHolding = false;
      session.durationMs = 10000;
      session.releasedAt = performance.now();
      resultArea.textContent = "Thinking...";
      stopRecording(session);
    }, 10000);
  } catch {
    stopTracks(session.stream);
    if (recordingSession === session) recordingSession = null;
    resultArea.textContent = "Microphone access is unavailable.";
  }
}

holdToTalkButton.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  if (holdToTalkButton.disabled || voiceBusy) return;
  isHolding = true;
  if (typeof holdToTalkButton.setPointerCapture === "function") {
    holdToTalkButton.setPointerCapture(event.pointerId);
  }
  void beginRecording();
});

function releaseHold(event) {
  if (!isHolding) return;
  if (event && typeof event.preventDefault === "function") event.preventDefault();
  isHolding = false;
  if (recordingSession && recordingSession.recorder) {
    recordingSession.releasedAt = performance.now();
    recordingSession.durationMs = Math.min(
      10000,
      performance.now() - recordingSession.startedAt,
    );
    resultArea.textContent = "Thinking...";
    stopRecording(recordingSession);
  }
}

holdToTalkButton.addEventListener("pointerup", releaseHold);
holdToTalkButton.addEventListener("pointercancel", releaseHold);
holdToTalkButton.addEventListener("lostpointercapture", releaseHold);
