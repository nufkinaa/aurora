// The progress bar's pictures (media/scrubsprites.js), the work around them: which titles the
// quiet hours take and in which order, what happens when somebody starts watching, when a disk is
// nearly full or a file is held, and which pictures are thrown away. No ffmpeg: a stand-in writes
// the sheet.
"use strict";
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("fs");
const os = require("os");
const path = require("path");
const scanner = require("../src/media/scanner");
const metadata = require("../src/media/metadata");
const cpuwork = require("../src/media/cpuwork");
const libroots = require("../src/lib/libroots");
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
    now: () => clock, date: () => new Date(NOW), available: () => true, cpuBusy: () => false, free: () => 100e9, spawn: ffmpeg, log() {},
    setTimeout: (fn, ms) => (ms > 5000 ? was.setTimeout(fn, ms) : setTimeout(fn, 5)),
    walkedStat: (p) => { const f = [...files.values()].find((x) => x.path === p); return f ? { size: 1, mtimeMs: f.at } : null; },
  });
  scanner.resolve = (id) => (files.has(id) ? { path: files.get(id).path, kind: "video" } : null);
  metadata.getCached = (p) => { const f = [...files.values()].find((x) => x.path === p); return f ? { duration: f.duration } : null; };
  scanner.filmCopiesOf = () => [];
  scanner.index.movies = [];
  scanner.index.shows = [];
});
afterEach(() => fs.rmSync(deps.dir, { recursive: true, force: true }));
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

test("Windows holds the new pictures for a moment (a virus scanner reads them): they are kept all the same", async () => {
  scanner.index.movies = [film("a", 1)];
  const rename = fs.renameSync;
  let refused = 0;
  fs.renameSync = (...a) => { if (refused++ < 2) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }); return rename(...a); };
  try { await sprites.pump(); } finally { fs.renameSync = rename; }
  assert.deepEqual(ran, ["a.mkv"], "decoded once");
  assert.ok(has("a"));
});

test("one title that cannot be kept is not the end of the night: the others get their pictures", async () => {
  scanner.index.movies = [film("a", 1), film("b", 2), film("c", 3)];
  const mkdir = fs.mkdirSync;
  const a = keyOf(files.get("a").path, files.get("a").at);
  fs.mkdirSync = (p, ...r) => { if (String(p).includes(a)) throw Object.assign(new Error("EACCES: permission denied, mkdir"), { code: "EACCES" }); return mkdir(p, ...r); };
  try { await sprites.pump(); } finally { fs.mkdirSync = mkdir; }
  assert.ok(has("b") && has("c"), "the rest of the library");
  // …and it is not tried again every ten minutes
  ran = [];
  await sprites.pump();
  assert.deepEqual(ran, []);
});

test("pictures a power cut damaged are thrown away when somebody asks for them, and made again the next night", async () => {
  scanner.index.movies = [film("a", 1)];
  const dir = path.join(deps.dir, keyOf(files.get("a").path, files.get("a").at));
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "index.json"), "");
  assert.equal(sprites.answerFor("a").ready, false);
  await sprites.pump();
  assert.deepEqual(ran, ["a.mkv"]);
  assert.equal(sprites.answerFor("a").ready, true);
});

test("a library drive that is off at night: nothing is started for its films, and they get their pictures the same night when it is back", async (t) => {
  scanner.index.movies = [film("usb/a", 1), film("usb/b", 2), film("c", 3)];
  let off = true;
  const under = libroots.under;
  libroots.under = (p) => off && p.includes("/usb/");
  t.after(() => { libroots.under = under; });
  onRun = (file, child) => { if (off && file.includes("usb")) { setImmediate(() => child.emit("close", 1)); return "handled"; } return null; };
  await sprites.pump();
  assert.deepEqual(ran, ["c.mkv"]);
  off = false;
  await sprites.pump();
  assert.deepEqual(ran, ["c.mkv", "a.mkv", "b.mkv"]);
});

test("a nearly full disk: no pictures are made until there is room again, and what landed keeps its place", async () => {
  scanner.index.movies = [film("a", 1), film("b", 2)];
  queue.add("b");
  deps.free = () => 1e9;
  await sprites.pump();
  assert.deepEqual(ran, []);
  assert.equal(sprites.answerFor("b").queued, true);
  deps.free = () => 100e9;
  await sprites.pump();
  assert.deepEqual(ran, ["b.mkv", "a.mkv"]);
});

test("a film's other version has pictures too, and keeps them", async () => {
  scanner.index.movies = [film("a", 1)];
  film("a4k", 3);
  scanner.filmCopiesOf = (id) => (id === "a" ? [{ id: "a4k" }] : []);
  queue.add("a4k"); // (it landed)
  await sprites.pump();
  clock += DAY;
  await sprites.pump(); // (the clean-up)
  assert.deepEqual(ran, ["a4k.mkv", "a.mkv"]);
  assert.ok(has("a4k") && has("a"));
});

test("an HDR film whose colours cannot be read just now: no pale pictures to keep, right ones the next night", async (t) => {
  const tm = require("../src/media/tonemap");
  const kept = { enabled: tm.enabled, probeVideo: tm.probeVideo, probeSupport: tm.probeSupport };
  t.after(() => Object.assign(tm, kept));
  let answers = false; // (a drive that sleeps, a busy machine: ffprobe is stopped after a while)
  tm.enabled = () => true;
  tm.probeVideo = async () => (answers ? { transfer: "smpte2084", primaries: "bt2020", matrix: "bt2020nc", range: "tv", width: 3840, height: 2160, fps: 24 } : null);
  tm.probeSupport = async () => ({ ok: true, zscale: true, tonemap: true, mpps: 200 });
  metadata.getCached = () => ({ duration: 600, video: { hdr: "hdr10" } });
  const chains = [];
  deps.spawn = (cmd, args) => { chains.push(args[args.indexOf("-vf") + 1]); return ffmpeg(cmd, args); };
  scanner.index.movies = [film("hdr", 1)];
  await sprites.pump();
  assert.deepEqual([chains.length, made().length], [0, 0]);
  answers = true;
  clock += DAY;
  await sprites.pump();
  assert.equal(made().length, 1);
  assert.match(chains[0], /tonemap=tonemap=hable/);
});
