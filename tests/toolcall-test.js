// Asks the local model 20 commands and checks whether it picks the right tool.
const MODEL = "qwen3:1.7b";

const SYSTEM = `You are a Windows assistant. Reply with ONLY a JSON object and nothing else, in this format: {"tool": "tool_name", "arguments": {}}. Available tools: open_app = launch a program installed on the computer, like Chrome, Notepad or VS Code (argument: application, lowercase name). open_website = open a web address in the browser (argument: url, only when the user names a website). set_volume = change the sound volume (argument: level, a number 0 to 100). Example: Command: open notepad -> {"tool": "open_app", "arguments": {"application": "notepad"}}.`;

// [command, correct tool, a word that must appear in the answer]
const tests = [
  ["open Chrome", "open_app", "chrome"],
  ["launch notepad", "open_app", "notepad"],
  ["start VS Code", "open_app", "code"],
  ["open calculator", "open_app", "calc"],
  ["open Spotify", "open_app", "spotify"],
  ["open Discord", "open_app", "discord"],
  ["launch Microsoft Word", "open_app", "word"],
  ["open file explorer", "open_app", "explorer"],
  ["open the paint app", "open_app", "paint"],
  ["go to youtube.com", "open_website", "youtube"],
  ["take me to w3schools", "open_website", "w3schools"],
  ["open the github website", "open_website", "github"],
  ["visit wikipedia", "open_website", "wikipedia"],
  ["open google", "open_website", "google"],
  ["open netflix", "open_website", "netflix"],
  ["set the volume to 40 percent", "set_volume", "40"],
  ["volume 75", "set_volume", "75"],
  ["set volume to zero", "set_volume", "0"],
  ["turn the volume up to maximum", "set_volume", "100"],
  ["set the volume to half", "set_volume", "50"],
];

async function ask(command) {
  const res = await fetch("http://localhost:11434/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      stream: false,
      think: false,
      format: "json",
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: "Command: " + command },
      ],
    }),
  });
  const data = await res.json();
  return data.message.content;
}

async function main() {
  let passed = 0;
  let totalMs = 0;

  for (const [command, tool, word] of tests) {
    const start = Date.now();
    let answer = "";
    let ok = false;
    try {
      answer = await ask(command);
      const parsed = JSON.parse(answer);
      ok = parsed.tool === tool && answer.toLowerCase().includes(word);
    } catch (err) {
      answer = "ERROR: " + err.message;
    }
    const ms = Date.now() - start;
    totalMs += ms;
    if (ok) passed++;
    console.log((ok ? "PASS " : "FAIL ") + command + "  (" + ms + " ms)");
    if (!ok) console.log("     got: " + answer);
  }

  console.log("\nScore: " + passed + " / " + tests.length);
  console.log("Average time: " + Math.round(totalMs / tests.length) + " ms");
}

main();