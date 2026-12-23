// The progress bar's pictures (media/scrubsprites.js), the work around them: which titles the
// quiet hours take and in which order, what happens when somebody starts watching, when a disk is
// nearly full or a file is held, and which pictures are thrown away. No ffmpeg: a stand-in writes
// the sheet.
"use strict";
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("fs");
const os = require("os");
const path = require("path");
const scanner = require("../src/media/scanner");
const metadata = require("../src/media/metadata");
const cpuwork = require("../src/media/cpuwork");
const sprites = require("../src/media/scrubsprites");
const { deps, queue, memo, failures, keyOf, sweep } = sprites._internals;

const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 11, 23, 3).getTime();
const was = { ...deps, resolve: scanner.resolve, getCached: metadata.getCached, copies: scanner.filmCopiesOf, movies: scanner.index.movies, shows: scanner.index.shows };
const files = new Map(); // id -> { path, at }
let ran = []; // the files ffmpeg was asked for, in order
let onRun = null; // (file) => what happens instead of a good end
let clock = NOW;

// a 2400 x 1360 JPEG as far as its size is read
const SHEET = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1360 >> 8, 1360 & 255, 2400 >> 8, 2400 & 255]), Buffer.alloc(40)]);
const ffmpeg = (cmd, args) => {
  const child = new EventEmitter();
  child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", null)); };
  const file = args[args.indexOf("-i") + 1];
  ran.push(path.basename(file));
  setImmediate(() => {
    if (onRun && onRun(file, child) === "handled") return;
    fs.writeFileSync(args[args.length - 1].replace("%d", "0"), SHEET);
    child.emit("close", 0);
  });
  return child;
};
const film = (id, daysOld, over = {}) => { files.set(id, { path: `/lib/${id}.mkv`, at: NOW - daysOld * DAY, duration: 600, ...over }); return { id }; };
const made = () => fs.readdirSync(deps.dir).filter((n) => !n.endsWith(".part"));
const has = (id) => made().includes(keyOf(files.get(id).path, files.get(id).at));

beforeEach(() => {
  files.clear(); queue.clear(); memo.clear(); failures.clear();
  ran = []; onRun = null; clock += DAY; // (each test its own clean-up: at most one in six hours)
  cpuwork._internals._reset();
  Object.assign(deps, {
    dir: fs.mkdtempSync(path.join(os.tmpdir(), "aurora-scrub-")),
    now: () => clock, date: () => new Date(NOW), available: () => true, cpuBusy: () => false, spawn: ffmpeg, log() {},
    walkedStat: (p) => { const f = [...files.values()].find((x) => x.path === p); return f ? { size: 1, mtimeMs: f.at } : null; },
  });
  scanner.resolve = (id) => (files.has(id) ? { path: files.get(id).path, kind: "video" } : null);
  metadata.getCached = (p) => { const f = [...files.values()].find((x) => x.path === p); return f ? { duration: f.duration } : null; };
  scanner.filmCopiesOf = () => [];
  scanner.index.movies = [];
  scanner.index.shows = [];
});
after(() => {
  const { resolve, getCached, copies, movies, shows, ...d } = was;
  Object.assign(deps, d);
  scanner.resolve = resolve; metadata.getCached = getCached; scanner.filmCopiesOf = copies;
  scanner.index.movies = movies; scanner.index.shows = shows;
});

test("the quiet hours: newest first, what is made is left alone, what was stopped for a viewer comes again", async () => {
  scanner.index.movies = [film("old", 30), film("new", 1), film("done", 2)];
  scanner.index.shows = [{ id: "s", seasons: [{ episodes: [film("ep", 5)] }] }];
  await sprites.make(files.get("done").path, 600);
  ran = [];
  let stopped = 0;
  onRun = (file) => {
    if (!file.includes("ep") || stopped++) return null;
    cpuwork.background.shedNewest("a viewer needs it"); // (stops the newest background job: this one)
    return "handled";
  };
  await sprites.pump();
  assert.deepEqual(ran, ["new.mkv", "ep.mkv", "ep.mkv", "old.mkv"]);
  assert.equal(made().length, 4);
  // all made: nothing runs
  ran = [];
  await sprites.pump();
  assert.deepEqual(ran, []);
});

test("by day only what landed; and the pictures of a title that left are thrown away", async () => {
  deps.date = () => new Date(2026, 11, 23, 15);
  scanner.index.movies = [film("a", 1), film("b", 2)];
  film("gone", 0);
  await sprites.make("/lib/gone.mkv", 600);
  ran = [];
  queue.add("b");
  await sprites.pump();
  assert.deepEqual(ran, ["b.mkv"]);
  assert.equal(made().length, 1);
  assert.ok(has("b"));
  assert.ok(!has("gone"), "its film is not in the library");
});
