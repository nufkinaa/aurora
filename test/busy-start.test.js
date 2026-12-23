// A start on a server that is already encoding for others (8 CPU threads, two people
// watching: nufurora of an evening). The film cannot be played as it is, the full
// encode does not fit beside them, and a lower one does.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const express = require("express");

const config = require("../src/config");
const scanner = require("../src/media/scanner");
const jit = require("../src/media/jit");
const budget = require("../src/media/encbudget");

const HAVE_FFMPEG = !!config.FFMPEG && config.ffmpegAvailable;
const skip = !HAVE_FFMPEG && "no ffmpeg";
let tmp, server, base;
const saved = { resolve: scanner.resolve, cache: config.CACHE_DIR, deps: { ...budget._internals.deps } };

before(async () => {
  if (!HAVE_FFMPEG) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-busystart-"));
  config.CACHE_DIR = path.join(tmp, "cache");
  fs.mkdirSync(config.CACHE_DIR, { recursive: true });
  const film = path.join(tmp, "film.mkv");
  execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=1920x1080:r=24", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000",
    "-t", "24", "-c:v", "libx264", "-preset", "ultrafast", "-g", "48", "-keyint_min", "48", "-c:a", "aac", "-shortest", film], { windowsHide: true });
  scanner.resolve = (id) => (id === "film" ? { kind: "video", path: film, rate: 6000 * 125 } : null);
  // (what ffprobe says of it, and an HEVC film's price)
  require("../src/media/ladder")._internals.seedFacts(`film-${Math.floor(fs.statSync(film).mtimeMs)}`, { codec: "hevc", width: 1920, height: 1080, fps: 24, pixFmt: "yuv420p", transfer: "bt709", primaries: "bt709", matrix: "bt709", range: "tv", profile: "Main", level: 120, dv: null, otherBps: 0 });
  const cpu = Array.from({ length: 8 }, () => ({ model: "Test CPU", times: { user: 0, sys: 0, nice: 0, irq: 0, idle: 1 } }));
  budget._internals.state.started = true;
  Object.assign(budget._internals.deps, { cpus: () => cpu, logical: () => cpu.length, totalmem: () => 16 * 1024 ** 3, freemem: () => 12 * 1024 ** 3, setting: () => "auto" });
  const app = express();
  app.use(require("../src/routes/stream"));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/stream/transcode/film/jit/`;
});
after(async () => {
  if (!HAVE_FFMPEG) return;
  scanner.resolve = saved.resolve;
  Object.assign(budget._internals.deps, saved.deps);
  budget._internals._reset();
  jit._internals.setOutsideEncodes(() => 0);
  for (const d of [...jit._internals.jobs.keys()]) jit._internals.dropJob(d);
  await new Promise((r) => server.close(r));
  config.CACHE_DIR = saved.cache;
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("what the film's playlist offers beside two others is what the server then makes", { skip }, async () => {
  jit._internals.setOutsideEncodes(() => 2 * budget.unit());
  const master = await fetch(`${base}master.m3u8?top=h264`);
  const text = await master.text();
  assert.equal(master.status, 200, text);
  const rungs = text.match(/index\.m3u8\?\S+/g);
  assert.ok(rungs && rungs.length, "a lower quality is offered");
  assert.ok(!rungs.some((r) => /v=h264&/.test(r)), "the full encode is not: it does not fit");
  for (const r of rungs) assert.equal((await fetch(base + r)).status, 200, `${r} is refused, though the film's playlist has just offered it`);
});

test("an iPhone, which asks for the full encode by itself, is given a lower one that fits; no room at all: it is looked for, not refused at once", { skip }, async () => {
  const pieces = async () => { const r = await fetch(`${base}index.m3u8?v=h264&seg=fmp4`); return r.ok ? (await r.text()).match(/^seg\S+/m)[0] : r.status; };
  jit._internals.setOutsideEncodes(() => 0);
  assert.match(await pieces(), /v=h264&/, "an idle server: what was asked for");
  jit._internals.setOutsideEncodes(() => 2 * budget.unit());
  assert.match(await pieces(), /v=h264-720&\S*need=1/);
  // (in it already, when the others came: the list read again names what is being made)
  const own = [...jit._internals.jobs.keys()];
  jit._internals.setOutsideEncodes(() => 0);
  assert.equal((await fetch(base + (await pieces()))).status, 200);
  jit._internals.setOutsideEncodes(() => 2 * budget.unit());
  assert.match(await pieces(), /v=h264&/);
  for (const d of [...jit._internals.jobs.keys()]) if (!own.includes(d)) jit._internals.dropJob(d);
  // everything is taken, and one of them is far enough ahead a second later
  const t0 = Date.now();
  jit._internals.setOutsideEncodes(() => (Date.now() - t0 < 1000 ? 9 : 0));
  assert.match(await pieces(), /v=h264&/);
});
