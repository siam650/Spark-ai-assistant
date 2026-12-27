
const { app, BrowserWindow, ipcMain, session, shell } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const { createAssistant } = require("../core/assistant");
const { launchApp } = require("../core/app-launcher");
const { createClock } = require("../core/clock");
const { OllamaClient } = require("../core/ollama-client");
const { createToolExecutor } = require("../core/tool-executor");
const { createTranscriber } = require("../core/transcriber");
const { loadWakeWordRunners, loadSpeechRunner } = require("../core/ort-models");
const wavEncoder = require("../renderer/wav-encoder");
const volumeAdapter = require("../core/volume-adapter");
const { createCommandService } = require("./command-service");
const { createMicrophonePermissionPolicy } = require("./microphone-permissions");
const { createTranscribeHandler, createAudioRunner } = require("./transcribe-handler");
const { createHandsFreeService } = require("./handsfree-service");

const rendererPath = path.join(__dirname, "../renderer/index.html");
const rendererUrl = pathToFileURL(path.resolve(rendererPath)).href;
let mainWindow;

function setMainWindowReference(window) {
  mainWindow = window;
}

function clearMainWindowReference(window) {
  if (mainWindow === window) {
    mainWindow = null;
  }
}

function createOpenWebsiteHandler() {
  return async function openWebsite(value) {
    if (typeof value !== "string") {
      return { ok: false, message: "Website address failed validation." };
    }

    let url;
    try {
      url = new URL(value);
    } catch {
      return { ok: false, message: "Website address failed validation." };
    }

    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return { ok: false, message: "Website address failed validation." };
    }

    try {
      await shell.openExternal(url.href);
      return { ok: true, message: "Website opened." };
    } catch {
      return { ok: false, message: "Could not open the website." };
    }
  };
}

function createOpenFolderHandler() {
  const folderPaths = Object.freeze({
    desktop: "desktop",
    documents: "documents",
    downloads: "downloads",
    music: "music",
    pictures: "pictures",
    videos: "videos",
  });

  return async function openFolder(folderName) {
    if (!Object.prototype.hasOwnProperty.call(folderPaths, folderName)) {
      return { ok: false, message: "Could not open that folder." };
    }
    const pathName = folderPaths[folderName];

    try {
      const folderPath = app.getPath(pathName);
      const error = await shell.openPath(folderPath);
      if (typeof error === "string" && error.length > 0) {
        return { ok: false, message: "Could not open that folder." };
      }
      return { ok: true, message: "Opened " + folderName + "." };
    } catch {
      return { ok: false, message: "Could not open that folder." };
    }
  };
}

function createService() {
  const ollamaClient = new OllamaClient();
  const assistant = createAssistant({ ollamaClient });
  const clock = createClock();
  const execute = createToolExecutor({
    openApp: launchApp,
    openWebsite: createOpenWebsiteHandler(),
    openFolder: createOpenFolderHandler(),
    getTime: (command) => clock.answer(command),
    setVolume: volumeAdapter.setVolume,
    volumeUp: volumeAdapter.volumeUp,
    volumeDown: volumeAdapter.volumeDown,
    answer: async (text) => {
      try {
        return { ok: true, message: await ollamaClient.answer(text) };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "The local AI could not generate a reply.";
        return { ok: false, message };
      }
    },
  });
  return createCommandService({ assistant, execute });
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  setMainWindowReference(mainWindow);
  mainWindow.on("closed", () => clearMainWindowReference(mainWindow));
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    if (navigationUrl !== rendererUrl) event.preventDefault();
  });

  mainWindow.loadFile(rendererPath);
}

app.whenReady().then(() => {
  const commandService = createService();
  const transcriber = createTranscriber();
  const microphonePermissions = createMicrophonePermissionPolicy(rendererUrl);

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) =>
      microphonePermissions.request(webContents, permission, callback, details),
  );
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) =>
      microphonePermissions.check(webContents, permission, requestingOrigin, details),
  );

  ipcMain.handle("spark:process-command", (event, text) => {
    if (!event || !event.senderFrame || event.senderFrame.url !== rendererUrl) {
      return { ok: false, message: "Request rejected." };
    }
    return commandService.processCommand(text);
  });
  ipcMain.handle(
    "spark:transcribe",
    createTranscribeHandler({ rendererUrl, transcriber, commandService }),
  );

  const handsFreeService = createHandsFreeService({
    loadRunners: async () => ({
      wake: await loadWakeWordRunners(),
      speech: await loadSpeechRunner(),
    }),
    runAudio: createAudioRunner({ transcriber, commandService }),
    encodeWav: (samples) => wavEncoder.encodePcmWav(samples),
    sendState: (payload) => {
      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        mainWindow.webContents.getURL() === rendererUrl
      ) {
        mainWindow.webContents.send("spark:handsfree-state", payload);
      }
    },
    logError: (error) => console.error("Hands-free:", error),
  });
  ipcMain.on("spark:handsfree-audio", (event, data) => {
    if (!event || !event.senderFrame || event.senderFrame.url !== rendererUrl) {
      return;
    }
    handsFreeService.handleAudio(data);
  });
  ipcMain.handle("spark:handsfree-set", (event, enabled) => {
    if (!event || !event.senderFrame || event.senderFrame.url !== rendererUrl) {
      return { ok: false, state: "off", message: "Request rejected." };
    }
    return handsFreeService.setEnabled(enabled);
  });
  app.on("will-quit", () => {
    void handsFreeService.dispose();
  });

  createWindow();
  void new OllamaClient().warmUp();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
