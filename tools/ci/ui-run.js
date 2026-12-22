#!/usr/bin/env node
// One runner's part of the browser tests (.github/workflows/ui.yml):
//
//   node tools/ci/ui-run.js 2/6
//
// Two files at a time, each with its own private server and Chrome. A file that
// fails is run once more, alone: a pass then is reported as FLAKY, not hidden.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const [index, of] = (process.argv[2] || "1/1").split("/").map(Number);
const UI = path.join("test", "ui");
const files = fs.readdirSync(UI).filter((f) => f.endsWith(".test.js")).sort().filter((_, i) => i % of === index - 1).map((f) => path.join(UI, f));
const list = path.join(os.tmpdir(), `failed-${process.pid}.txt`);

const run = (what, atOnce) => {
  fs.rmSync(list, { force: true });
  const r = spawnSync(process.execPath, ["--test", "--test-force-exit", `--test-concurrency=${atOnce}`, "--test-timeout=300000", "--test-reporter=./tools/ci/reporter.js", ...what],
    { stdio: "inherit", env: { ...process.env, TEST_FAILED: list } });
  if (r.status === 0) return [];
  let failed = [];
  try { failed = fs.readFileSync(list, "utf8").split("\n").filter(Boolean); } catch {}
  return failed.length ? failed : what; // (no list: the run itself broke)
};

const failed = run(files, 2);
if (!failed.length) process.exit(0);
console.log(`\nonce more, alone: ${failed.join(", ")}\n`);
const again = run(failed, 1);
const flaky = failed.filter((f) => !again.includes(f));
if (flaky.length) console.log(`::warning title=FLAKY::${flaky.join(", ")} failed and then passed alone (the first errors are above)`);
process.exit(again.length ? 1 : 0);
