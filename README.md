# SPARK

SPARK is an open-source, offline-first AI voice assistant for Windows 11, built with Electron and Node.js. It is in early development (v0.x). After setup, speech recognition, command handling, and chat run on your computer.

## What it is

SPARK lets you type a command or hold a button to speak. Spoken commands are transcribed locally, and the recognized text is shown before the command runs.

## Features

- Open Notepad, Calculator, File Explorer, Paint, Chrome, VS Code, and Word from supported install locations.
- Open websites from a fixed list or open an address you provide.
- Open Desktop, Documents, Downloads, Music, Pictures, and Videos.
- Increase, decrease, or set system volume. Volume changes use approximate 2 percent steps.
- Get the current time and date from the system clock.
- Ask general questions answered by the small local Qwen 3 1.7B model through Ollama.
- Handle one action per command; requests combining multiple actions are refused.

Supported fixed website destinations include YouTube, Google, GitHub, Wikipedia, Netflix, Stack Overflow, W3Schools, Codeforces, ChatGPT, Google Drive, Gmail, Instagram, Facebook, Gemini, and the Spotify web player. Spotify and Discord desktop apps are not supported.

## Example commands

- `Open Notepad`
- `Open the GitHub website`
- `Open https://example.com`
- `Open Downloads`
- `Set the volume to 40 percent`
- `Turn the volume up`
- `What time is it?`
- `Explain what a variable is`

## How it works

Routing rules handle recognized commands first. For other requests, a small local model proposes an action. Actions are validated against fixed app, website, and folder allowlists before execution. SPARK does not build shell commands from user or model text. Electron uses context isolation, sandboxing, and a strict content security policy; the renderer communicates with the main process through two IPC methods. Volume changes run a small PowerShell script included in the repository (`scripts/volume-keys.ps1`) that presses the Windows volume keys; it is started with fixed arguments and only validated numbers.

## Requirements

- Windows 11
- Node.js and Git
- Ollama
- whisper.cpp and the `ggml-base.en.bin` English model
- A microphone, with microphone access allowed in Windows privacy settings
- Ollama running before SPARK starts. Use the Ollama app in the system tray or run `ollama serve`; otherwise, chat and model-decided commands fail with a message that the local AI is not running.

SPARK has been tested on a CPU-only computer with 16 GB of RAM.

## Setup

1. Install Node.js, Git, and Ollama.
2. Download the whisper.cpp `whisper-bin-x64.zip` from the [ggml-org/whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases). Download `ggml-base.en.bin` from the [ggerganov/whisper.cpp Hugging Face repository](https://huggingface.co/ggerganov/whisper.cpp).
3. Place the extracted Whisper executable and model in this layout:

   ```text
   E:\SPARK\tools\whisper\
   - Release\whisper-cli.exe
   - models\ggml-base.en.bin
   ```

   To use another root directory, set `SPARK_WHISPER_DIR` to that directory. SPARK expects `Release\whisper-cli.exe` and `models\ggml-base.en.bin` beneath it.

4. Download the local chat model:

   ```powershell
   ollama pull qwen3:1.7b
   ```

5. Clone the repository and install its dependencies:

   ```powershell
   git clone https://github.com/siam650/Spark-ai-assistant.git
   cd Spark-ai-assistant
   npm install
   ```

## Run

Allow microphone access in Windows privacy settings, then from the repository directory run:

```powershell
npm start
```

Type a command or hold the talk button to speak. For speech, check the displayed `Heard: ...` text before the command runs.

## Tests

Run the automated tests from the repository directory:

```powershell
npm test
```

## Privacy

After setup, SPARK's speech transcription, command routing, and chat inference run locally on your computer. Network access is used to download the models during setup and to open websites when you ask SPARK to do so.

## Known limitations

- English only.
- Speech recognition can mishear you; review the displayed transcription.
- No wake word yet.
- No spoken replies yet.
- Volume changes are approximate 2 percent steps.
- The chat model is small, so answers can be wrong. It cannot see live information such as weather or news.
- Spotify and Discord desktop apps are not supported.

## Roadmap

- Wake word: "Hey Spark"
- Spoken replies

## License

SPARK is distributed under the MIT License. See [LICENSE](./LICENSE) for the copyright notice and full terms.
