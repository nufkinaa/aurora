// Reading a film's subtitle tracks in the background (subtitles.js extractAll, for sublang.js and
// subaudio.js) is paused on Linux and macOS while somebody's film is being converted (cpuwork.js).
// Its time limit is for the reading, not for the standing still.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("node:events");

const started = [];
const realSpawn = cp.spawn;
cp.spawn = () => {
  const c = new EventEmitter();
  Object.assign(c, { pid: 7000 + started.length, stderr: new EventEmitter(), signals: [] });
  c.kill = (sig) => { c.signals.push(sig); if (sig === "SIGKILL") c.emit("close", null); return true; };
  started.push(c);
  return c;
};
const subtitles = require("../src/media/subtitles"); // (takes spawn when it is loaded)
cp.spawn = realSpawn;
const config = require("../src/config");
const cpuwork = require("../src/media/cpuwork");
const C = cpuwork._internals;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-extractpause-"));
const real = { deps: { ...C.deps }, ffmpeg: config.ffmpegAvailable, log: console.log, error: console.error };
after(() => {
  Object.assign(C.deps, real.deps);
  config.ffmpegAvailable = real.ffmpeg;
  Object.assign(console, { log: real.log, error: real.error });
  C._reset();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("two hours paused for somebody's film do not use up the half hour the reading has; half an hour of reading does", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e12 });
  Object.assign(C.deps, { platform: "linux", setPriority: () => {}, ionice: () => {} });
  config.ffmpegAvailable = true;
  console.log = console.error = () => {};
  const video = path.join(tmp, "Film.mkv");
  fs.writeFileSync(video, "x");
  const place = await cpuwork.background.gate("sublang", { label: "Film", pausable: true });
  let ended = false;
  const texts = subtitles.extractAll(video, [0], { spawned: (child) => place.attach(child) }).then((x) => { ended = true; return x; });
  for (let i = 0; i < 100 && !started.length; i++) await new Promise(setImmediate); // (the film's index is asked first)
  const ffmpeg = started[0];
  const minutes = (n) => { for (let i = 0; i < n * 2; i++) t.mock.timers.tick(30 * 1000); };
  minutes(5);
  const film = cpuwork.viewer.track(new EventEmitter(), { label: "somebody's film" });
  minutes(120);
  assert.deepEqual(ffmpeg.signals, ["SIGSTOP"], "paused, not killed");
  film.release();
  minutes(20);
  assert.deepEqual(ffmpeg.signals, ["SIGSTOP", "SIGCONT"], "it goes on");
  assert.equal(ended, false);
  minutes(10);
  assert.equal(ffmpeg.signals[2], "SIGKILL", "the limit still holds for the reading");
  assert.deepEqual(await texts, {});
});
