"use strict";

const { LAUNCHABLE_APPS, launchApp } = require("../src/core/app-launcher");

async function main() {
  if (process.argv.length !== 3 || !LAUNCHABLE_APPS.includes(process.argv[2])) {
    console.error("Usage: node tests/manual-launch.js <" + LAUNCHABLE_APPS.join("|") + ">");
    process.exitCode = 2;
    return;
  }

  const application = process.argv[2];
  const outcome = await launchApp(application);
  if (!outcome.ok) {
    console.error(outcome.message);
    process.exitCode = 1;
    return;
  }
  console.log(outcome.message);
}

if (require.main === module) {
  main().catch(() => {
    console.error("Manual application launch failed.");
    process.exitCode = 1;
  });
}
