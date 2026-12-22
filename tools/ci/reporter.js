// The test output CI prints (node --test --test-reporter=./tools/ci/reporter.js):
// a line per file, then every failing test with its error. On GitHub each
// failure is also an annotation: those can be read from the public API without
// signing in (tools/ci-ui.sh), the job's log cannot. TEST_FAILED names a file
// that gets the failing test files, one per line (tools/ci/ui-run.js).
"use strict";
const fs = require("fs");
const path = require("path");

const GITHUB = !!process.env.GITHUB_ACTIONS;
const short = (file) => (file ? path.relative(process.cwd(), file).split(path.sep).join("/") : "?");
const oneLine = (text) => String(text).replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A");

const whatFailed = (error) => {
  const e = (error && error.cause) || error || {};
  const at = String(e.stack || "").split("\n").find((l) => /[\\/]test[\\/]/.test(l) && !/node_modules/.test(l));
  return `${e.message || e}${at ? `\n${at.trim()}` : ""}`;
};

module.exports = async function* reporter(events) {
  const failed = new Map(); // file → [{ name, why }]
  const seconds = {};
  const open = []; // the suites around the test being reported
  const late = {}; // file → errors that came once their test was over: node fails the file for them and says no more
  let pending = []; // failures of the file being reported: its name comes with its summary
  let counts = null, took = 0;
  for await (const { type, data } of events) {
    if (type === "test:start") { open.length = data.nesting; open[data.nesting] = data.name; }
    if (type === "test:stderr" || type === "test:stdout") { if (process.env.TEST_VERBOSE) yield data.message; }
    if (type === "test:diagnostic" && /asynchronous activity/.test(data.message)) (late[path.basename(data.file || "")] ||= []).push(data.message);
    if (type === "test:fail" && !data.todo) {
      const why = data.details && data.details.error;
      const names = [...open.slice(0, data.nesting), data.name].filter((n, k, all) => all.length === 1 || !/\.test\.js$/.test(n));
      pending.push(why && why.failureType === "subtestsFailed" ? null : { name: names.join(" › "), why: whatFailed(why), file: data.file });
    }
    if (type === "test:summary") {
      if (!data.file) { counts = data.counts; took = data.duration_ms; continue; }
      const file = short(data.file);
      // (a file that broke before its first test has no summary of its own: its name is the test's)
      const own = pending.filter((f) => !f || !/\.test\.js$/.test(f.name));
      if (own.length) failed.set(file, own.filter(Boolean));
      pending = pending.filter((f) => !own.includes(f));
      seconds[path.basename(file, ".test.js")] = Math.round(data.duration_ms / 100) / 10;
      yield `${failed.has(file) ? "FAILED" : "ok    "} ${(data.duration_ms / 1000).toFixed(1).padStart(6)} s  ${file}\n`;
    }
  }
  for (const f of pending.filter(Boolean)) failed.set(short(path.resolve(f.name)), [{ ...f, why: [f.why, ...(late[path.basename(f.name)] || [])].join("\n") }]);
  for (const [file, tests] of failed) {
    yield `\n${file}\n${tests.map((t) => `  ✖ ${t.name}\n    ${t.why.split("\n").join("\n    ")}`).join("\n")}\n`;
    if (GITHUB) yield `::error title=Failed: ${file}::${oneLine(tests.map((t) => `✖ ${t.name}\n${t.why}`).join("\n").slice(0, 6000))}\n`;
  }
  if (counts) yield `\n${counts.tests} tests: ${counts.passed} passed, ${counts.failed + counts.cancelled} failed, ${counts.skipped} skipped, in ${(took / 1000).toFixed(0)} s\n`;
  if (GITHUB) yield `::notice title=Seconds per file::${JSON.stringify(Object.fromEntries(Object.entries(seconds).sort((a, b) => b[1] - a[1]).slice(0, 60)))}\n`;
  if (process.env.TEST_FAILED) fs.writeFileSync(process.env.TEST_FAILED, [...failed.keys()].join("\n"));
};
