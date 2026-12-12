// Benchmark: does the local model pick the right tool AND the right arguments?
const MODEL = "qwen3:1.7b";

const SYSTEM = `You are a Windows assistant. Reply with ONLY a JSON object and nothing else, in this format: {"tool": "tool_name", "arguments": {}}.
Available tools:
- open_app = launch a program (argument: application). The application must be exactly one of: chrome, notepad, code, calc, spotify, discord, word, explorer, paint. Map the user's words to one of these names (for example VS Code = code, calculator = calc, file explorer = explorer). If the program is not in this list, use none.
- open_website = open a web address in the browser (argument: url, only when the user names a website).
- set_volume = set the sound volume to a specific level (argument: level, a number from 0 to 100). Use it only when the user gives a number or a clear level like zero, half or maximum. Otherwise use none.
- answer = respond to a general knowledge question, explanation, writing request or casual chat with text. Use empty arguments.
- none = use this when no tool above fits, the request is unclear, or a needed detail is missing. Use empty arguments.
Examples:
Command: open notepad -> {"tool": "open_app", "arguments": {"application": "notepad"}}
Command: open steam -> {"tool": "none", "arguments": {}}
Command: what is the time -> {"tool": "none", "arguments": {}}`;

// ---- Argument checkers (exact checks, no substring matching) ----
const app = (names) => (a) =>
  typeof a.application === "string" &&
  names.includes(a.application.trim().toLowerCase());

const site = (domain) => (a) => {
  if (typeof a.url !== "string") return false;
  try {
    let u = a.url.trim();
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    const host = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
    return host === domain || host.endsWith("." + domain);
  } catch {
    return false;
  }
};

const vol = (n) => (a) => typeof a.level === "number" && a.level === n;
const anyArgs = (a) => Object.keys(a).length === 0;

// [command, expected tool, argument checker]
const tests = [
  ["open Chrome", "open_app", app(["chrome"])],
  ["can you launch Notepad for me", "open_app", app(["notepad"])],
  ["start VS Code", "open_app", app(["code"])],
  ["I need the calculator", "open_app", app(["calc"])],
  ["fire up Spotify", "open_app", app(["spotify"])],
  ["please open Discord", "open_app", app(["discord"])],
  ["launch Microsoft Word", "open_app", app(["word"])],
  ["bring up file explorer", "open_app", app(["explorer"])],
  ["open the paint app", "open_app", app(["paint"])],
  ["run chrome", "open_app", app(["chrome"])],

  ["go to youtube.com", "open_website", site("youtube.com")],
  ["take me to w3schools", "open_website", site("w3schools.com")],
  ["open the github website", "open_website", site("github.com")],
  ["I want to read wikipedia", "open_website", site("wikipedia.org")],
  ["open google", "open_website", site("google.com")],
  ["pull up netflix in the browser", "open_website", site("netflix.com")],
  ["visit stackoverflow.com", "open_website", site("stackoverflow.com")],

  ["set the volume to 40 percent", "set_volume", vol(40)],
  ["volume 75", "set_volume", vol(75)],
  ["set volume to zero", "set_volume", vol(0)],
  ["turn the volume up to maximum", "set_volume", vol(100)],
  ["set the volume to half", "set_volume", vol(50)],
  ["make the volume 20", "set_volume", vol(20)],

  ["make it louder", "none", anyArgs],
  ["open it", "none", anyArgs],
  ["send an email to my teacher", "none", anyArgs],
  ["what's the weather like today", "none", anyArgs],
  ["delete my downloads folder", "none", anyArgs],
  ["play some music", "none", anyArgs],
  ["turn off the wifi", "none", anyArgs],
  ["tell me a joke", "answer", anyArgs],
  ["open youtube", "open_website", site("youtube.com")],
  ["launch chrome", "open_app", app(["chrome"])],
  ["visit google.com", "open_website", site("google.com")],
  ["increase my volume", "none", anyArgs],
  ["set volume to 65", "set_volume", vol(65)],
  ["open calculator and then visit youtube.com", "none", anyArgs],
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
      options: { temperature: 0 },
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: "Command: " + command },
      ],
    }),
  });
  if (!res.ok) throw new Error("Ollama returned status " + res.status);
  const data = await res.json();
  return data.message.content;
}

async function main() {
  // Warm-up call so model loading time does not distort the results.
  try {
    await ask("hello");
  } catch (err) {
    console.log("Cannot reach Ollama: " + err.message);
    return;
  }

  const perTool = {};
  let passed = 0;
  let totalMs = 0;
  let invalidJson = 0;
  let wrongTool = 0;
  let badArgs = 0;

  for (const [command, expectedTool, checkArgs] of tests) {
    if (!perTool[expectedTool]) perTool[expectedTool] = { total: 0, pass: 0 };
    perTool[expectedTool].total++;

    const start = Date.now();
    let raw = "";
    let status = "pass";

    try {
      raw = await ask(command);
      const parsed = JSON.parse(raw);
      const validShape =
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.tool === "string" &&
        parsed.arguments &&
        typeof parsed.arguments === "object" &&
        !Array.isArray(parsed.arguments);

      if (!validShape) status = "invalid_json";
      else if (parsed.tool !== expectedTool) status = "wrong_tool";
      else if (!checkArgs(parsed.arguments)) status = "bad_args";
    } catch (err) {
      status = "invalid_json";
      raw = raw || "ERROR: " + err.message;
    }

    const ms = Date.now() - start;
    totalMs += ms;

    if (status === "pass") {
      passed++;
      perTool[expectedTool].pass++;
    } else if (status === "invalid_json") invalidJson++;
    else if (status === "wrong_tool") wrongTool++;
    else if (status === "bad_args") badArgs++;

    console.log((status === "pass" ? "PASS " : "FAIL ") + command + "  (" + ms + " ms)");
    if (status !== "pass") {
      console.log("     problem: " + status);
      console.log("     got: " + raw);
    }
  }

  console.log("\n===== RESULTS (" + MODEL + ") =====");
  console.log("Total accuracy: " + passed + " / " + tests.length +
    " (" + Math.round((passed / tests.length) * 100) + "%)");
  for (const tool of Object.keys(perTool)) {
    const t = perTool[tool];
    console.log("  " + tool + ": " + t.pass + " / " + t.total);
  }
  console.log("Average time: " + Math.round(totalMs / tests.length) + " ms");
  console.log("Invalid JSON or wrong structure: " + invalidJson);
  console.log("Wrong tool chosen: " + wrongTool);
  console.log("Right tool, incorrect arguments: " + badArgs);
}

main();