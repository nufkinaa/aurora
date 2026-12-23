// When the open apps are told to ask for the library again (realtime.js, server.js): once per
// change of it, and not for a pass of the background that found everything as it was. Every
// telling is a library, a state and a Home for every open phone, TV and page.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const realtime = require("../src/realtime");
const scanner = require("../src/media/scanner");
const { clock, QUIET_MS } = realtime._internals;

const saved = { ...clock };
let sent = 0;
let due = null;
let now = 1e12;
Object.assign(clock, { now: () => now, setTimeout: (fn) => (due = fn), clearTimeout: () => { due = null; }, send: () => sent++ });
after(() => Object.assign(clock, saved));
const told = () => { now += QUIET_MS; const fn = due; due = null; if (fn) fn(); const n = sent; sent = 0; return n; };

test("a pass of the background is said when the library is another one than was last told of", () => {
  scanner.index.version = 7;
  realtime.libraryMoved();
  assert.equal(told(), 1, "nothing was told yet");
  realtime.libraryMoved();
  realtime.libraryMoved();
  assert.equal(told(), 0, "a subtitle looked at, and as it was");
  scanner.index.version = 8; // a film deleted by hand, found by the ten-minute rescan
  realtime.libraryMoved();
  assert.equal(told(), 1);
  scanner.index.version = 9; // a download landed: said by whoever put it there
  realtime.libraryUpdated();
  assert.equal(told(), 1);
  realtime.libraryMoved();
  assert.equal(told(), 0, "and not a second time by the next rescan");
  realtime.libraryUpdated();
  assert.equal(told(), 1, "whoever knows of a change is always heard");
});

const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");

test("a film deleted by hand while a new library is still being probed (for hours): said after the ten-minute rescan", async () => {
  const from = server.indexOf("setInterval(() => {\n  scanner.scanAsync()");
  const every = server.slice(from, server.indexOf("}, config.SCAN_INTERVAL_MS);", from) + 28);
  let tick;
  const busy = { scanAsync: async () => { scanner.index.version++; }, enrich: () => {} }; // (enrich: one pass at a time, so no "enriched")
  new Function("setInterval", "scanner", "realtime", "config", "console", every)((fn) => { tick = fn; }, busy, realtime, {}, console);
  tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(told(), 1);
});

test("server.js: the background's rescans go through it", () => {
  const bg = server.slice(server.indexOf("const bgRescan"), server.indexOf("// A subtitle was lined up"));
  assert.match(bg, /realtime\.libraryMoved\(\)/);
  assert.doesNotMatch(bg, /libraryUpdated/);
});
