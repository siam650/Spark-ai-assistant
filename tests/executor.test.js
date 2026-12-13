"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  APP_EXECUTABLES,
  LAUNCHABLE_APPS,
  launchApp,
} = require("../src/core/app-launcher");
const { APP_LOCATIONS, resolveAppPath } = require("../src/core/app-locations");
const { createToolExecutor } = require("../src/core/tool-executor");
const volumeAdapter = require("../src/core/volume-adapter");

function toolCall(tool, args = {}) {
  return { tool, arguments: args };
}

function fakeHandlers(overrides = {}) {
  return {
    openApp: async (application) => ({ ok: true, message: "opened " + application }),
    openWebsite: async (url) => ({ ok: true, message: "opened " + url }),
    setVolume: async (level) => ({ ok: true, message: "volume " + level }),
    volumeUp: async () => ({ ok: true, message: "volume increased" }),
    volumeDown: async () => ({ ok: true, message: "volume decreased" }),
    answer: async (text) => ({ ok: true, message: "answer to " + text }),
    ...overrides,
  };
}

test("executor dispatches each executable tool to the matching handler", async () => {
  const calls = [];
  const execute = createToolExecutor({
    openApp: async (application) => {
      calls.push(["openApp", application]);
      return { ok: true, message: "app handled" };
    },
    openWebsite: async (url) => {
      calls.push(["openWebsite", url]);
      return { ok: true, message: "website handled" };
    },
    setVolume: async (level) => {
      calls.push(["setVolume", level]);
      return { ok: true, message: "volume handled" };
    },
    volumeUp: async () => {
      calls.push(["volumeUp"]);
      return { ok: true, message: "up handled" };
    },
    volumeDown: async () => {
      calls.push(["volumeDown"]);
      return { ok: true, message: "down handled" };
    },
    answer: async (text) => {
      calls.push(["answer", text]);
      return { ok: true, message: "answer handled" };
    },
  });

  const results = [
    await execute(toolCall("open_app", { application: "notepad" }), "open notepad"),
    await execute(
      toolCall("open_website", { url: "https://example.com" }),
      "visit https://example.com",
    ),
    await execute(toolCall("set_volume", { level: 65 }), "set volume to 65"),
    await execute(toolCall("volume_up"), "turn it up"),
    await execute(toolCall("volume_down"), "turn it down"),
    await execute(toolCall("answer"), "explain how pointers work"),
  ];

  assert.deepEqual(calls, [
    ["openApp", "notepad"],
    ["openWebsite", "https://example.com/"],
    ["setVolume", 65],
    ["volumeUp"],
    ["volumeDown"],
    ["answer", "explain how pointers work"],
  ]);
  assert.deepEqual(
    results.map(({ ok }) => ok),
    [true, true, true, true, true, true],
  );
});

test("invalid calls are rejected before any handler runs", async () => {
  let handlerCalls = 0;
  const execute = createToolExecutor(
    fakeHandlers(
      Object.fromEntries(
        ["openApp", "openWebsite", "setVolume", "volumeUp", "volumeDown", "answer"].map((name) => [
          name,
          async () => {
            handlerCalls++;
            return { ok: true, message: "unexpected" };
          },
        ]),
      ),
    ),
  );

  const invalidCalls = [
    [toolCall("open_app", { application: "calc.exe" }), "open calc"],
    [toolCall("open_app", { application: "calc", command: "malicious" }), "open calc"],
    [toolCall("set_volume", { level: 101 }), "set volume to 101"],
    [toolCall("open_website", { url: "https://other.example/" }), "visit https://example.com/"],
    [toolCall("open_website", { url: "javascript:alert(1)" }), "open a site"],
    [{ tool: "unknown", arguments: {} }, "do something"],
    [{ arguments: {} }, "do something"],
  ];

  for (const [call, command] of invalidCalls) {
    const output = await execute(call, command);
    assert.equal(output.ok, false);
    assert.equal(
      output.tool,
      call && typeof call.tool === "string" ? call.tool : null,
    );
    assert.equal(typeof output.message, "string");
  }
  assert.equal(handlerCalls, 0);
});

test("missing and malformed handlers return safe failures", async () => {
  const missingHandler = createToolExecutor({});
  assert.deepEqual(
    await missingHandler(toolCall("open_app", { application: "notepad" }), "open notepad"),
    { ok: false, tool: "open_app", message: "Tool handler is not configured." },
  );

  const malformedHandler = createToolExecutor(
    fakeHandlers({ openApp: async () => ({ ok: "yes", message: "bad shape" }) }),
  );
  assert.deepEqual(
    await malformedHandler(toolCall("open_app", { application: "notepad" }), "open notepad"),
    { ok: false, tool: "open_app", message: "Tool handler returned an invalid result." },
  );
});

test("handler exceptions and rejections never escape or expose their details", async (t) => {
  await t.test("synchronous throw", async () => {
    const execute = createToolExecutor(
      fakeHandlers({
        openApp() {
          throw new Error("private stack details");
        },
      }),
    );
    assert.deepEqual(
      await execute(toolCall("open_app", { application: "notepad" }), "open notepad"),
      { ok: false, tool: "open_app", message: "Tool execution failed." },
    );
  });

  await t.test("rejected promise", async () => {
    const execute = createToolExecutor(
      fakeHandlers({
        openWebsite: async () => {
          throw new Error("private stack details");
        },
      }),
    );
    assert.deepEqual(
      await execute(
        toolCall("open_website", { url: "https://example.com" }),
        "visit https://example.com",
      ),
      { ok: false, tool: "open_website", message: "Tool execution failed." },
    );
  });
});

test("none succeeds without invoking a handler", async () => {
  let handlerCalls = 0;
  const execute = createToolExecutor(
    fakeHandlers({
      openApp: async () => {
        handlerCalls++;
        return { ok: true, message: "unexpected" };
      },
    }),
  );

  assert.deepEqual(await execute(toolCall("none"), "what is the weather today"), {
    ok: true,
    tool: "none",
    message: "No action taken.",
  });
  assert.equal(handlerCalls, 0);
});

test("multi-action none decisions return the one-action-at-a-time message", async () => {
  const execute = createToolExecutor({});
  assert.deepEqual(
    await execute(
      {
        tool: "none",
        arguments: {},
        reason: "multiple_actions",
      },
      "open calculator and then visit youtube.com",
    ),
    {
      ok: true,
      tool: "none",
      message: "I can only do one thing at a time. Please ask for one thing.",
    },
  );
});

test("answer handler receives the original validated command", async () => {
  const received = [];
  const execute = createToolExecutor({
    answer: async (text) => {
      received.push(text);
      return { ok: true, message: "Pointers are variables containing addresses." };
    },
  });

  assert.deepEqual(
    await execute(toolCall("answer"), "  explain how pointers work  "),
    {
      ok: true,
      tool: "answer",
      message: "Pointers are variables containing addresses.",
    },
  );
  assert.deepEqual(received, ["  explain how pointers work  "]);
  assert.equal(
    (await execute(toolCall("answer"), "x".repeat(501))).ok,
    false,
  );
});

test("Spotify and Discord are unavailable without spawning", async () => {
  let spawnCalls = 0;
  for (const [application, name] of [
    ["spotify", "Spotify"],
    ["discord", "Discord"],
  ]) {
    assert.deepEqual(
      await launchApp(application, {
        spawnImpl() {
          spawnCalls++;
          throw new Error("must not spawn");
        },
      }),
      {
        ok: false,
        message: "I couldn't find " + name + " on this computer.",
      },
    );
  }
  assert.equal(spawnCalls, 0);
});

test("app locations are frozen and resolution uses the first existing absolute candidate", () => {
  const env = {
    ProgramFiles: "C:\\Program Files",
    "ProgramFiles(x86)": "C:\\Program Files (x86)",
    LOCALAPPDATA: "C:\\Users\\Example\\AppData\\Local",
  };
  const checked = [];
  const result = resolveAppPath("chrome", {
    env,
    fsImpl: {
      existsSync(candidate) {
        checked.push(candidate);
        return checked.length === 2;
      },
    },
  });

  assert.equal(Object.isFrozen(APP_LOCATIONS), true);
  for (const locations of Object.values(APP_LOCATIONS)) {
    assert.equal(Object.isFrozen(locations), true);
    for (const location of locations) {
      assert.equal(Object.isFrozen(location), true);
    }
  }
  assert.deepEqual(checked, [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ]);
  assert.equal(result, checked[1]);
});

test("app path resolution skips missing and relative environment values", () => {
  const checked = [];
  const result = resolveAppPath("chrome", {
    env: {
      ProgramFiles: "relative\\Program Files",
      LOCALAPPDATA: "D:\\Users\\Example\\AppData\\Local",
    },
    fsImpl: {
      existsSync(candidate) {
        checked.push(candidate);
        return true;
      },
    },
  });

  assert.deepEqual(checked, [
    "D:\\Users\\Example\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe",
  ]);
  assert.equal(result, checked[0]);
});

test("unknown app names never become path components", () => {
  let existsCalls = 0;
  const fsImpl = {
    existsSync() {
      existsCalls++;
      return true;
    },
  };

  assert.equal(
    resolveAppPath("chrome\\..\\user-input.exe", {
      env: { ProgramFiles: "C:\\Program Files" },
      fsImpl,
    }),
    null,
  );
  assert.equal(resolveAppPath("notepad", { env: {}, fsImpl }), null);
  assert.equal(existsCalls, 0);
});

test("configured app launchers use fixed executables, safe options, and await spawn", async () => {
  for (const application of Object.keys(APP_EXECUTABLES)) {
    const child = new EventEmitter();
    child.unrefCalls = 0;
    child.unref = () => {
      child.unrefCalls++;
    };
    let received;
    const launched = launchApp(application, {
      spawnImpl(...args) {
        received = args;
        process.nextTick(() => child.emit("spawn"));
        return child;
      },
    });

    let resolved = false;
    launched.then(() => {
      resolved = true;
    });
    assert.equal(resolved, false);
    const outcome = await launched;
    assert.deepEqual(received, [
      APP_EXECUTABLES[application],
      [],
      { shell: false, detached: true, stdio: "ignore" },
    ]);
    assert.deepEqual(outcome, { ok: true, message: "Started " + application + "." });
    assert.equal(child.unrefCalls, 1);
  }
});

test("Chrome, VS Code, and Word use resolved paths and fixed spawn arguments", async () => {
  for (const application of ["chrome", "code", "word"]) {
    const child = new EventEmitter();
    child.unrefCalls = 0;
    child.unref = () => {
      child.unrefCalls++;
    };
    const resolvedPath = "C:\\Resolved\\" + application + ".exe";
    let resolverArgument;
    let spawnArguments;
    const launched = launchApp(application, {
      resolveAppPath(name) {
        resolverArgument = name;
        return resolvedPath;
      },
      spawnImpl(...args) {
        spawnArguments = args;
        process.nextTick(() => child.emit("spawn"));
        return child;
      },
    });

    assert.deepEqual(await launched, {
      ok: true,
      message: "Started " + application + ".",
    });
    assert.equal(resolverArgument, application);
    assert.deepEqual(spawnArguments, [
      resolvedPath,
      [],
      { shell: false, detached: true, stdio: "ignore" },
    ]);
    assert.equal(child.unrefCalls, 1);
  }
});

test("dynamic apps report missing installations without spawning", async () => {
  for (const [application, friendlyName] of [
    ["chrome", "Chrome"],
    ["code", "VS Code"],
    ["word", "Word"],
  ]) {
    let spawnCalls = 0;
    assert.deepEqual(
      await launchApp(application, {
        resolveAppPath(name) {
          assert.equal(name, application);
          return null;
        },
        spawnImpl() {
          spawnCalls++;
          throw new Error("must not spawn");
        },
      }),
      {
        ok: false,
        message: "I couldn't find " + friendlyName + " on this computer.",
      },
    );
    assert.equal(spawnCalls, 0);
  }
});

test("spawn errors return a failure result without an unhandled exception", async () => {
  const child = new EventEmitter();
  child.unref = () => {
    assert.fail("unref must not run after spawn error");
  };
  const launched = launchApp("notepad", {
    spawnImpl() {
      process.nextTick(() => child.emit("error", new Error("private spawn details")));
      return child;
    },
  });

  assert.deepEqual(await launched, { ok: false, message: "Could not launch notepad." });
});

test("dynamic app spawn errors fail without unref", async () => {
  const child = new EventEmitter();
  child.unref = () => {
    assert.fail("unref must not run after spawn error");
  };
  const launched = launchApp("chrome", {
    resolveAppPath: () => "C:\\Resolved\\chrome.exe",
    spawnImpl() {
      process.nextTick(() => child.emit("error", new Error("private spawn details")));
      return child;
    },
  });

  assert.deepEqual(await launched, { ok: false, message: "Could not launch chrome." });
});

test("volume adapter reports unsupported actions without changing volume", async () => {
  assert.deepEqual(await volumeAdapter.setVolume(35), {
    ok: false,
    message: "volume control not configured",
  });
  assert.deepEqual(await volumeAdapter.volumeUp(), {
    ok: false,
    message: "volume control not configured",
  });
  assert.deepEqual(await volumeAdapter.volumeDown(), {
    ok: false,
    message: "volume control not configured",
  });
});

test("manual launcher allowlist includes the built-in and located apps", () => {
  assert.deepEqual(LAUNCHABLE_APPS, [
    "notepad",
    "calc",
    "explorer",
    "paint",
    "chrome",
    "code",
    "word",
  ]);
});
