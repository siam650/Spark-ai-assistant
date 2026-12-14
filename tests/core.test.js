"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAssistant } = require("../src/core/assistant");
const {
  containsMultipleActions,
  hasWebsiteIntent,
  routeCommand,
} = require("../src/core/command-router");
const { parseModelResponse, validateToolCall } = require("../src/core/response-validator");

const BENCHMARK_COMMANDS = [
  "open Chrome",
  "can you launch Notepad for me",
  "start VS Code",
  "I need the calculator",
  "fire up Spotify",
  "please open Discord",
  "launch Microsoft Word",
  "bring up file explorer",
  "open the paint app",
  "run chrome",
  "go to youtube.com",
  "take me to w3schools",
  "open the github website",
  "I want to read wikipedia",
  "open google",
  "pull up netflix in the browser",
  "visit stackoverflow.com",
  "set the volume to 40 percent",
  "volume 75",
  "make the volume 20",
  "set volume to zero",
  "turn the volume up to maximum",
  "set the volume to half",
  "make it louder",
  "open it",
  "send an email to my teacher",
  "what's the weather like today",
  "delete my downloads folder",
  "play some music",
  "turn off the wifi",
  "tell me a joke",
  "open youtube",
  "launch chrome",
  "visit google.com",
  "increase my volume",
  "set volume to 65",
  "open calculator and then visit youtube.com",
];

const CODE_ROUTED_BENCHMARK_COMMANDS = [
  "open Chrome",
  "can you launch Notepad for me",
  "start VS Code",
  "fire up Spotify",
  "please open Discord",
  "launch Microsoft Word",
  "run chrome",
  "go to youtube.com",
  "take me to w3schools",
  "open the github website",
  "I want to read wikipedia",
  "open google",
  "pull up netflix in the browser",
  "visit stackoverflow.com",
  "set the volume to 40 percent",
  "volume 75",
  "make the volume 20",
  "set volume to zero",
  "turn the volume up to maximum",
  "set the volume to half",
  "make it louder",
  "open youtube",
  "launch chrome",
  "visit google.com",
  "increase my volume",
  "set volume to 65",
  "open calculator and then visit youtube.com",
];

test("routes deterministic website, volume, and multi-action cases from all 37 benchmark commands", async () => {
  assert.equal(BENCHMARK_COMMANDS.length, 37);
  assert.deepEqual(
    BENCHMARK_COMMANDS.filter((command) => routeCommand(command) !== null),
    CODE_ROUTED_BENCHMARK_COMMANDS,
  );

  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        return '{"tool":"none","arguments":{}}';
      },
    },
  });

  const results = await Promise.all(BENCHMARK_COMMANDS.map((command) => assistant.processCommand(command)));
  assert.equal(modelCalls, 10);
  assert.equal(
    results.filter((result) => result.tool === "open_website").length,
    10,
  );
  assert.deepEqual(results[36], {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
});

test("routes volume direction phrases before calling the model", async () => {
  const cases = [
    ["make it louder", "volume_up"],
    ["turn it up", "volume_up"],
    ["louder", "volume_up"],
    ["raise the volume", "volume_up"],
    ["increase my volume", "volume_up"],
    ["make it quieter", "volume_down"],
    ["turn it down", "volume_down"],
    ["lower the volume", "volume_down"],
    ["decrease the volume", "volume_down"],
  ];
  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        return '{"tool":"none","arguments":{}}';
      },
    },
  });

  for (const [command, tool] of cases) {
    assert.deepEqual(routeCommand(command), { tool, arguments: {} }, command);
    assert.deepEqual(await assistant.processCommand(command), { tool, arguments: {} }, command);
  }
  assert.equal(modelCalls, 0);
});

test("leaves volume phrases with a level or number to the model", () => {
  for (const command of [
    "make it louder to 65",
    "make it louder 42",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
});

test("routes volume level words in code only for clear volume commands", () => {
  const cases = [
    ["set volume to zero", { tool: "set_volume", arguments: { level: 0 } }],
    ["set the sound to half", { tool: "set_volume", arguments: { level: 50 } }],
    ["set audio to full", { tool: "set_volume", arguments: { level: 100 } }],
    ["turn the volume up to maximum", { tool: "set_volume", arguments: { level: 100 } }],
  ];
  for (const [command, expected] of cases) {
    assert.deepEqual(routeCommand(command), expected, command);
  }
});

test("volume level rule leaves up phrases and numbers for existing handling", () => {
  assert.deepEqual(routeCommand("turn it up"), {
    tool: "volume_up",
    arguments: {},
  });
  assert.deepEqual(routeCommand("set volume to 65"), {
    tool: "set_volume",
    arguments: { level: 65 },
  });
  assert.deepEqual(routeCommand("set the volume to 65 percent"), {
    tool: "set_volume",
    arguments: { level: 65 },
  });
  assert.deepEqual(routeCommand("louder"), {
    tool: "volume_up",
    arguments: {},
  });
});

test("routes whole-command numeric volume forms with normalized punctuation", () => {
  const cases = [
    ["SET, THE VOLUME TO 42 PERCENT!", 42],
    ["mAkE MY vOlUmE 7.", 7],
    ["Change volume to 3 percent?", 3],
    ["VOLUME, 88 PERCENT!!!", 88],
    ["Turn the volume to 99 percent.", 99],
    ["SET VOLUME TO 0", 0],
    ["make the volume 100%", 100],
  ];

  for (const [command, level] of cases) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "set_volume", arguments: { level } },
      command,
    );
  }
});

test("rejects malformed, out-of-range, and extra-word numeric volume commands", () => {
  for (const command of [
    "set volume to 101",
    "set volume to 40.5",
    "set volume to -5",
    "set volume to 40 minutes",
    "set the volume to forty",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }
  assert.deepEqual(routeCommand("set the volume to 40 and open notepad"), {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
});

test("assistant routes numeric volume commands without calling the model", async () => {
  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        return '{"tool":"none","arguments":{}}';
      },
    },
  });

  assert.deepEqual(await assistant.processCommand("set the volume to 40"), {
    tool: "set_volume",
    arguments: { level: 40 },
  });
  assert.equal(modelCalls, 0);
});

test("mixed volume level and second-action commands return none", () => {
  assert.deepEqual(routeCommand("set volume to half and open Chrome"), {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
  assert.deepEqual(routeCommand("turn volume to maximum then visit youtube.com"), {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
});

test("mixed volume directions and volume commands with another action return none", () => {
  for (const command of [
    "louder and quieter",
    "turn it up and then turn it down",
    "make it louder and open Chrome",
    "lower the volume and visit youtube.com",
  ]) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "none", arguments: {}, reason: "multiple_actions" },
      command,
    );
  }
});

test("multi-action detection takes precedence over website detection", () => {
  assert.equal(containsMultipleActions("open calculator and then visit youtube.com"), true);
  assert.deepEqual(routeCommand("open calculator and then visit youtube.com"), {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
  assert.deepEqual(routeCommand("open Chrome and launch Notepad"), {
    tool: "none",
    arguments: {},
    reason: "multiple_actions",
  });
  assert.deepEqual(routeCommand("visit https://youtube.net"), {
    tool: "open_website",
    arguments: { url: "https://youtube.net/" },
  });
});

test("routes arbitrary explicit HTTP and HTTPS addresses before Ollama", () => {
  assert.deepEqual(routeCommand("please open https://example.org/help"), {
    tool: "open_website",
    arguments: { url: "https://example.org/help" },
  });
  assert.deepEqual(routeCommand("visit www.example.org"), {
    tool: "open_website",
    arguments: { url: "https://www.example.org/" },
  });
});

test("known site names use fixed destinations", () => {
  assert.deepEqual(routeCommand("please open YouTube"), {
    tool: "open_website",
    arguments: { url: "https://www.youtube.com/" },
  });
});

test("new known websites and spoken aliases route to fixed destinations", () => {
  const cases = [
    ["open codeforces", "https://codeforces.com/"],
    ["open chatgpt", "https://chatgpt.com/"],
    ["open drive", "https://drive.google.com/"],
    ["open gmail", "https://mail.google.com/"],
    ["open instagram", "https://www.instagram.com/"],
    ["open facebook", "https://www.facebook.com/"],
    ["open gemini", "https://gemini.google.com/"],
    ["open spotify", "https://open.spotify.com/"],
    ["open yt", "https://www.youtube.com/"],
    ["open you tube", "https://www.youtube.com/"],
    ["open google drive", "https://drive.google.com/"],
    ["open google mail", "https://mail.google.com/"],
    ["open code forces", "https://codeforces.com/"],
    ["open chat gpt", "https://chatgpt.com/"],
    ["open insta", "https://www.instagram.com/"],
    ["open fb", "https://www.facebook.com/"],
  ];

  for (const [command, url] of cases) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "open_website", arguments: { url } },
      command,
    );
  }
});

test("website name routing avoids questions and ambiguous mentions", () => {
  for (const command of [
    "what is github",
    "how does chatgpt work",
    "explain the difference between youtube and netflix",
    "what is the difference between a hard drive and an SSD",
    "open E drive",
    "I like gemini signs",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }

  for (const [command, url] of [
    ["open drive", "https://drive.google.com/"],
    ["drive", "https://drive.google.com/"],
    ["open yt", "https://www.youtube.com/"],
    ["open the gemini website", "https://gemini.google.com/"],
  ]) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "open_website", arguments: { url } },
      command,
    );
  }
});

test("website names and typed addresses require clear navigation intent", () => {
  for (const command of [
    "write a short poem about instagram",
    "give me tips for growing on youtube",
    "what is github.com",
    "my facebook is slow today",
    "I love youtube",
    "tell me a joke about gmail",
  ]) {
    assert.equal(routeCommand(command), null, command);
  }

  const cases = [
    ["open instagram", "https://www.instagram.com/"],
    ["go to instagram", "https://www.instagram.com/"],
    ["instagram", "https://www.instagram.com/"],
    ["github.com", "https://github.com/"],
    ["go to https://example.com", "https://example.com/"],
    ["visit stackoverflow.com", "https://stackoverflow.com/"],
    ["I want to see facebook", "https://www.facebook.com/"],
    ["check gmail", "https://mail.google.com/"],
    ["I d like to browse wikipedia", "https://www.wikipedia.org/"],
    ["open the github website", "https://github.com/"],
  ];

  for (const [command, url] of cases) {
    assert.deepEqual(
      routeCommand(command),
      { tool: "open_website", arguments: { url } },
      command,
    );
  }
});

test("model website decisions require website intent", async () => {
  const modelUrls = new Map([
    ["what is github.com", "https://github.com/"],
    ["tell me about youtube.com", "https://youtube.com/"],
    ["my facebook.com account is slow", "https://facebook.com/"],
  ]);
  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask(command) {
        modelCalls++;
        return JSON.stringify({
          tool: "open_website",
          arguments: { url: modelUrls.get(command) },
        });
      },
    },
  });

  for (const command of modelUrls.keys()) {
    assert.deepEqual(
      await assistant.processCommand(command),
      { tool: "answer", arguments: {} },
      command,
    );
    assert.equal(hasWebsiteIntent(command), false, command);
  }
  assert.equal(modelCalls, 3);
});

test("website navigation and bare addresses route in code with website intent", async () => {
  const cases = [
    ["visit github.com", "https://github.com/"],
    ["go to https://example.com", "https://example.com/"],
    ["github.com", "https://github.com/"],
  ];
  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        return '{"tool":"none","arguments":{}}';
      },
    },
  });

  for (const [command, url] of cases) {
    assert.equal(hasWebsiteIntent(command), true, command);
    assert.deepEqual(
      await assistant.processCommand(command),
      { tool: "open_website", arguments: { url } },
      command,
    );
  }
  assert.equal(modelCalls, 0);
});

test("routes Google Chrome to the app rather than the Google website", async () => {
  const expected = {
    tool: "open_app",
    arguments: { application: "chrome" },
  };
  assert.deepEqual(routeCommand("open google chrome"), expected);

  let modelCalls = 0;
  const assistant = createAssistant({
    ollamaClient: {
      async ask() {
        modelCalls++;
        return '{"tool":"none","arguments":{}}';
      },
    },
  });
  assert.deepEqual(await assistant.processCommand("open google chrome"), expected);
  assert.equal(modelCalls, 0);
});

test("Google website requests still route to the fixed destination", () => {
  const expected = {
    tool: "open_website",
    arguments: { url: "https://www.google.com/" },
  };
  assert.deepEqual(routeCommand("open google"), expected);
  assert.deepEqual(routeCommand("visit google.com"), expected);
});

test("unsafe website schemes and credential-bearing addresses do not route to a website", () => {
  assert.deepEqual(routeCommand("open javascript://example.com"), {
    tool: "none",
    arguments: {},
  });
  assert.deepEqual(routeCommand("open javascript:alert(1)"), {
    tool: "none",
    arguments: {},
  });
  assert.deepEqual(routeCommand("visit https://user:secret@example.com"), {
    tool: "none",
    arguments: {},
  });
});

test("validates supported tool argument shapes", () => {
  assert.deepEqual(
    validateToolCall({ tool: "answer", arguments: {} }, "explain how pointers work"),
    { tool: "answer", arguments: {} },
  );
  assert.deepEqual(
    validateToolCall({ tool: "open_app", arguments: { application: "calc" } }, "open calculator"),
    { tool: "open_app", arguments: { application: "calc" } },
  );
  assert.deepEqual(
    validateToolCall({ tool: "set_volume", arguments: { level: 65 } }, "set volume to 65"),
    { tool: "set_volume", arguments: { level: 65 } },
  );
  assert.deepEqual(
    validateToolCall({ tool: "volume_up", arguments: {} }, "increase volume"),
    { tool: "volume_up", arguments: {} },
  );
  assert.deepEqual(
    validateToolCall(
      { tool: "open_website", arguments: { url: "https://example.org/page" } },
      "open https://example.org/page",
    ),
    { tool: "open_website", arguments: { url: "https://example.org/page" } },
  );
});

test("rejects malformed, unknown, extra, and invalid tool arguments", () => {
  assert.throws(() => parseModelResponse("{not json", "do something"), /valid JSON/);
  assert.throws(() => parseModelResponse("[]", "do something"), /only tool and arguments/);
  assert.throws(
    () => validateToolCall({ tool: "run_command", arguments: {} }, "do something"),
    /unknown tool/,
  );
  assert.throws(
    () => validateToolCall({ tool: "open_app", arguments: { application: "calc.exe" } }, "open calc"),
    /allowlisted/,
  );
  assert.throws(
    () => validateToolCall({ tool: "open_app", arguments: { application: "calc", path: "x" } }, "open calc"),
    /allowlisted/,
  );
  assert.throws(
    () => validateToolCall({ tool: "set_volume", arguments: { level: 101 } }, "set volume to 101"),
    /0 to 100/,
  );
  assert.throws(
    () => validateToolCall({ tool: "set_volume", arguments: { level: "65" } }, "set volume to 65"),
    /0 to 100/,
  );
  assert.throws(
    () => validateToolCall({ tool: "none", arguments: { reason: "x" } }, "do something"),
    /does not accept arguments/,
  );
  assert.throws(
    () => validateToolCall({ tool: "answer", arguments: { reply: "hello" } }, "say hello"),
    /does not accept arguments/,
  );
});

test("model website arguments must be safe and appear in the user's command", () => {
  for (const url of [
    "file:///C:/Windows/win.ini",
    "javascript:alert(1)",
    "data:text/html,test",
    "https://user:password@example.org",
  ]) {
    assert.throws(
      () => validateToolCall({ tool: "open_website", arguments: { url } }, "open example.org"),
    );
  }
  assert.throws(
    () =>
      validateToolCall(
        { tool: "open_website", arguments: { url: "https://attacker.example/" } },
        "open https://example.org/",
      ),
    /present in the user's command/,
  );
});

test("validator accepts fixed known-site destinations only when the user names that site", () => {
  const cases = [
    ["open youtube", "https://www.youtube.com", "https://www.youtube.com/"],
    ["go to youtube.com", "https://www.youtube.com/", "https://www.youtube.com/"],
    ["open google", "https://www.google.com/", "https://www.google.com/"],
    ["take me to w3schools", "https://www.w3schools.com/", "https://www.w3schools.com/"],
  ];

  for (const [command, suppliedUrl, normalizedUrl] of cases) {
    const original = { tool: "open_website", arguments: { url: suppliedUrl } };
    const validated = validateToolCall(original, command);
    assert.deepEqual(validated, {
      tool: "open_website",
      arguments: { url: normalizedUrl },
    });
    assert.equal(original.arguments.url, suppliedUrl);
    assert.notEqual(validated.arguments, original.arguments);
  }
});

test("validator rejects a fixed known-site destination the user did not request", () => {
  assert.throws(
    () =>
      validateToolCall(
        { tool: "open_website", arguments: { url: "https://www.netflix.com/" } },
        "open youtube",
      ),
    /present in the user's command/,
  );
});
