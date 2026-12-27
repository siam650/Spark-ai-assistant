"use strict";

const form = document.getElementById("command-form");
const commandInput = document.getElementById("command-input");
const sendButton = document.getElementById("send-button");
const holdToTalkButton = document.getElementById("hold-to-talk");
const handsFreeToggle = document.getElementById("handsfree-toggle");
const handsFreeStatus = document.getElementById("handsfree-status");
const speechToggle = document.getElementById("speech-toggle");
const resultArea = document.getElementById("result");
const SILENCE_RMS_THRESHOLD = 0.01;
const HANDSFREE_SAMPLE_RATE = 16000;
const HANDSFREE_BUFFER_SIZE = 2048;
const HANDSFREE_MAX_CHUNK_SAMPLES = 16000;
const HANDSFREE_STATES = new Set(["off", "listening", "recording", "processing"]);
const HANDSFREE_STATUS_TEXT = Object.freeze({
  off: "",
  listening: "Hands-free: listening for wake word...",
  recording: "Hands-free: wake word heard, listening for command...",
  processing: "Hands-free: processing command...",
});

let isHolding = false;
let voiceBusy = false;
let recordingSession = null;
let handsFreeActive = false;
let handsFreeBusy = false;
let handsFreeState = "off";
let handsFreeCapture = null;
let handsFreeGeneration = 0;
let lastHandsFreeError = "";
let speechEnabled = true;
let speechBusy = false;

function updateSpeechToggle() {
  if (!speechToggle) return;
  speechToggle.disabled = speechBusy;
  speechToggle.textContent = speechEnabled ? "Spoken replies: On" : "Spoken replies: Off";
  if (typeof speechToggle.setAttribute === "function") {
    speechToggle.setAttribute("aria-pressed", speechEnabled ? "true" : "false");
  }
}

if (speechToggle) {
  updateSpeechToggle();
  speechToggle.addEventListener("click", async () => {
    if (speechBusy) return;
    if (!window.spark || typeof window.spark.setSpeechEnabled !== "function") {
      return;
    }

    const nextEnabled = !speechEnabled;
    speechBusy = true;
    updateSpeechToggle();
    try {
      const response = await window.spark.setSpeechEnabled(nextEnabled);
      if (response && response.ok === true && typeof response.enabled === "boolean") {
        speechEnabled = response.enabled;
      }
    } catch {
      // Keep the previous toggle state if the IPC call fails.
    } finally {
      speechBusy = false;
      updateSpeechToggle();
    }
  });
}

function updateVoiceControls() {
  const holdActive = isHolding || voiceBusy || Boolean(recordingSession);
  holdToTalkButton.disabled = voiceBusy || handsFreeActive || handsFreeBusy;
  if (handsFreeToggle) {
    handsFreeToggle.disabled = handsFreeBusy || holdActive;
    if (handsFreeBusy && !handsFreeActive) {
      handsFreeToggle.textContent = "Starting...";
    } else {
      handsFreeToggle.textContent = handsFreeActive ? "Hands-free: On" : "Hands-free: Off";
    }
    if (typeof handsFreeToggle.setAttribute === "function") {
      handsFreeToggle.setAttribute("aria-pressed", handsFreeActive ? "true" : "false");
    }
  }
  if (handsFreeStatus) {
    if (handsFreeState === "off" && lastHandsFreeError) {
      handsFreeStatus.textContent = lastHandsFreeError;
    } else {
      handsFreeStatus.textContent = HANDSFREE_STATUS_TEXT[handsFreeState] || "";
    }
  }
}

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

function createPcm16Converter(sourceRate) {
  const step = sourceRate / HANDSFREE_SAMPLE_RATE;
  let position = 0;

  return function convert(input) {
    if (!(input instanceof Float32Array) || input.length === 0) {
      return [];
    }

    const samples = [];
    while (position < input.length) {
      const lower = Math.floor(position);
      const upper = Math.min(lower + 1, input.length - 1);
      const fraction = position - lower;
      const value = input[lower] * (1 - fraction) + input[upper] * fraction;
      const clamped = Math.max(-1, Math.min(1, value));
      samples.push(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767));
      position += step;
    }
    position -= input.length;

    const chunks = [];
    for (let start = 0; start < samples.length; start += HANDSFREE_MAX_CHUNK_SAMPLES) {
      const end = Math.min(start + HANDSFREE_MAX_CHUNK_SAMPLES, samples.length);
      const buffer = new ArrayBuffer((end - start) * 2);
      const view = new DataView(buffer);
      for (let index = start; index < end; index += 1) {
        view.setInt16((index - start) * 2, samples[index], true);
      }
      chunks.push(buffer);
    }
    return chunks;
  };
}

function stopHandsFreeCapture() {
  const capture = handsFreeCapture;
  handsFreeCapture = null;
  if (!capture) return;

  if (capture.processor) {
    capture.processor.onaudioprocess = null;
    try {
      capture.processor.disconnect();
    } catch {
      // Node may already be disconnected.
    }
  }
  if (capture.source) {
    try {
      capture.source.disconnect();
    } catch {
      // Node may already be disconnected.
    }
  }
  if (capture.gain) {
    try {
      capture.gain.disconnect();
    } catch {
      // Node may already be disconnected.
    }
  }
  stopTracks(capture.stream);
  if (capture.audioContext) {
    try {
      void capture.audioContext.close();
    } catch {
      // AudioContext cleanup must not block UI recovery.
    }
  }
}

function handleHandsFreePayload(payload) {
  if (!payload || typeof payload !== "object") return;

  if (payload.result && typeof payload.result === "object") {
    const heard = typeof payload.result.heard === "string" ? payload.result.heard : "";
    const message =
      typeof payload.result.message === "string" && payload.result.message
        ? payload.result.message
        : "The command could not be completed.";
    const baseText = heard ? "Heard: " + heard + "\n" + message : message;
    const timings = payload.result.timings;
    if (timings && typeof timings === "object") {
      const transcribeMs = Number.isFinite(timings.transcribeMs) ? timings.transcribeMs : 0;
      const commandMs = Number.isFinite(timings.commandMs) ? timings.commandMs : 0;
      resultArea.textContent =
        baseText +
        "\nSpeech recognition " + (transcribeMs / 1000).toFixed(1) +
        " s, command " + (commandMs / 1000).toFixed(1) + " s";
    } else {
      resultArea.textContent = baseText;
    }
  }

  if (typeof payload.error === "string" && payload.error) {
    lastHandsFreeError = payload.error;
  }

  if (typeof payload.state === "string" && HANDSFREE_STATES.has(payload.state)) {
    handsFreeState = payload.state;
    if (payload.state === "off" && handsFreeActive) {
      handsFreeGeneration += 1;
      handsFreeActive = false;
      stopHandsFreeCapture();
    }
  }

  updateVoiceControls();
}

function startHandsFreeCapture(stream) {
  const audioContext = new window.AudioContext({ sampleRate: 16000 });
  if (typeof audioContext.resume === "function" && audioContext.state === "suspended") {
    void audioContext.resume().catch(() => {});
  }
  const source = audioContext.createMediaStreamSource(stream);
  const processor = audioContext.createScriptProcessor(HANDSFREE_BUFFER_SIZE, 1, 1);
  const gain = audioContext.createGain();
  gain.gain.value = 0;
  const convert = createPcm16Converter(audioContext.sampleRate);

  processor.onaudioprocess = (event) => {
    if (!handsFreeActive || handsFreeState === "off" || handsFreeState === "processing") {
      return;
    }
    const input = event.inputBuffer.getChannelData(0);
    const chunks = convert(input);
    for (const chunk of chunks) {
      window.spark.sendHandsFreeAudio(chunk);
    }
  };

  source.connect(processor);
  processor.connect(gain);
  gain.connect(audioContext.destination);

  handsFreeCapture = { stream, audioContext, source, processor, gain };
}

async function enableHandsFree() {
  if (handsFreeBusy || handsFreeActive || isHolding || voiceBusy || recordingSession) {
    return;
  }
  if (!window.spark || typeof window.spark.setHandsFree !== "function") {
    lastHandsFreeError = "Hands-free is unavailable.";
    updateVoiceControls();
    return;
  }

  const gen = ++handsFreeGeneration;
  handsFreeBusy = true;
  lastHandsFreeError = "";
  updateVoiceControls();

  let stream = null;
  try {
    stream = await window.navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    if (gen !== handsFreeGeneration) {
      stopTracks(stream);
      return;
    }

    const response = await window.spark.setHandsFree(true);
    if (gen !== handsFreeGeneration) {
      stopTracks(stream);
      if (response && response.ok === true) {
        try {
          await window.spark.setHandsFree(false);
        } catch {
          // Ignore stale shutdown failure.
        }
      }
      return;
    }

    if (!response || response.ok !== true) {
      stopTracks(stream);
      handsFreeActive = false;
      handsFreeState = "off";
      if (!lastHandsFreeError) {
        lastHandsFreeError =
          response && typeof response.message === "string" && response.message
            ? response.message
            : "Hands-free could not be started.";
      }
      return;
    }

    if (typeof response.state === "string" && HANDSFREE_STATES.has(response.state)) {
      handsFreeState = response.state;
    } else {
      handsFreeState = "listening";
    }
    handsFreeActive = true;
    startHandsFreeCapture(stream);
    stream = null;
  } catch {
    if (stream) {
      stopTracks(stream);
    }
    stopHandsFreeCapture();
    handsFreeActive = false;
    handsFreeState = "off";
    if (!lastHandsFreeError) {
      lastHandsFreeError = "Microphone access is unavailable.";
    }
  } finally {
    if (gen === handsFreeGeneration) {
      handsFreeBusy = false;
      updateVoiceControls();
    }
  }
}

async function disableHandsFree() {
  if (handsFreeBusy) return;
  const gen = ++handsFreeGeneration;
  handsFreeBusy = true;
  handsFreeActive = false;
  lastHandsFreeError = "";
  handsFreeState = "off";
  stopHandsFreeCapture();
  updateVoiceControls();

  try {
    if (window.spark && typeof window.spark.setHandsFree === "function") {
      await window.spark.setHandsFree(false);
    }
  } catch {
    lastHandsFreeError = "Could not stop hands-free cleanly.";
  } finally {
    if (gen === handsFreeGeneration) {
      handsFreeBusy = false;
      updateVoiceControls();
    }
  }
}

if (handsFreeToggle) {
  handsFreeToggle.addEventListener("click", () => {
    if (handsFreeActive) {
      void disableHandsFree();
    } else {
      void enableHandsFree();
    }
  });
}

if (window.spark && typeof window.spark.onHandsFreeState === "function") {
  window.spark.onHandsFreeState(handleHandsFreePayload);
}

if (typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", () => {
    handsFreeGeneration += 1;
    handsFreeActive = false;
    stopHandsFreeCapture();
    if (window.spark && typeof window.spark.setHandsFree === "function") {
      try {
        void window.spark.setHandsFree(false);
      } catch {
        // Ignore teardown failures on unload.
      }
    }
  });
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
  updateVoiceControls();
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
    updateVoiceControls();
  }
}

async function beginRecording() {
  if (recordingSession || voiceBusy || sendButton.disabled || handsFreeActive || handsFreeBusy) {
    return;
  }

  const session = { chunks: [], recorder: null, stream: null, stopped: false };
  recordingSession = session;
  updateVoiceControls();
  try {
    const stream = await window.navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    session.stream = stream;
    if (!isHolding) {
      stopTracks(stream);
      recordingSession = null;
      updateVoiceControls();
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
      updateVoiceControls();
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
    updateVoiceControls();
    resultArea.textContent = "Microphone access is unavailable.";
  }
}

holdToTalkButton.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  if (holdToTalkButton.disabled || voiceBusy || handsFreeActive || handsFreeBusy) return;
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
  updateVoiceControls();
}

holdToTalkButton.addEventListener("pointerup", releaseHold);
holdToTalkButton.addEventListener("pointercancel", releaseHold);
holdToTalkButton.addEventListener("lostpointercapture", releaseHold);
