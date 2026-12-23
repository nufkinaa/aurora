// A film somebody opens and leaves again, or opens on an iPhone (whose player asks for the head of
// the film, init.mp4, before any piece of it): what media/jit.js starts for them, and for how long.
// ffmpeg is a stand-in here that never makes anything by itself.
"use strict";
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

let started = [];
let atStart = () => {};
cp.spawn = (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { args, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
  p.kill = () => { if (!p.signalCode) { p.signalCode = "SIGKILL"; setImmediate(() => { p.emit("exit", null, "SIGKILL"); p.emit("close", null, "SIGKILL"); }); } return true; };
  started.push(p);
  atStart(p);
  return p;
};
const jit = require("../src/media/jit");
const J = jit._internals;

let tmp;
let n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitleft-")); J.setOutsideEncodes(() => 0); });
const none = () => { for (const d of [...J.jobs.keys()]) J.dropJob(d); };
after(() => { none(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { none(); started = []; atStart = () => {}; });
const table = Array.from({ length: 200 }, (_, i) => ({ start: i * 6, dur: 6 }));
const mk = (opts) => { const dir = path.join(tmp, `d${n++}`); return { dir, title: `film-${n}`, job: jit.jobFor(dir, { key: `film-${n}`, table }, opts) }; };
const copy = { url: "film.mkv", extra: [], fmt: "fmp4", audio: 0 };
const enc = { ...copy, enc: { videoArgs: ["-c:v", "libx264", "-preset", "superfast", "-flags", "+global_header"], audioRate: "192k", essential: true, cost: 2.5, memMb: 900 } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// what a producer would have written of its first `count` pieces, one group each
const groups = (run, count, ext) => {
  fs.mkdirSync(run.pdir, { recursive: true });
  for (let i = 0; i <= count; i++) { fs.writeFileSync(path.join(run.pdir, `g${String(i).padStart(6, "0")}.${ext}`), "x"); run.gops[i] = { start: (run.fromSeg + i) * 6, closed: i < count }; }
};

test("an iPhone opens a film and leaves before it began: the film is not copied for nobody", async () => {
  const { dir, title, job } = mk();
  let left = false;
  const asked = jit.ensureInit(dir, job, copy, { gone: () => left });
  jit.noteViewer(job, "s:alice");
  assert.equal(started.length, 1);
  left = true;
  assert.equal(jit.release(title, "s:alice"), 1, "its producer is stopped");
  const got = await Promise.race([asked, wait(1500).then(() => "still waiting")]);
  assert.equal(started.length, 1, "and no other one started");
  assert.equal(got, null);
});

test("a film whose first piece nobody ever asked for is copied a few minutes far, not on and on", async () => {
  const { dir, job } = mk();
  const asked = jit.ensureInit(dir, job, copy, {});
  fs.writeFileSync(path.join(dir, "init.mp4"), "x");
  assert.ok(await asked);
  const [run] = job.producers;
  groups(run, 100, "m4s");
  J.advance(dir, job, run);
  assert.equal(job.producers.length, 0);
  assert.equal(run.nextSeg, J.COPY_LEAD_MAX + 1);
  await run.queue;
  // whoever comes for it after all goes on from there
  assert.ok(await jit.ensureSegment(dir, job, copy, J.COPY_LEAD_MAX - 2));
  assert.equal(job.producers.length, 1);
  assert.equal(job.producers[0].fromSeg, J.COPY_LEAD_MAX + 1);
});

test("an iPhone's encoded film is counted for what it costs, and its first piece is made fast, as everybody's", async () => {
  const { dir, job } = mk({ enc: true });
  let left = false;
  const asked = jit.ensureInit(dir, job, enc, { gone: () => left });
  assert.equal(started.length, 1);
  assert.equal(jit.encodeLoad().cost, 2.5);
  assert.equal(job.memMb, 900);
  assert.equal(started[0].args[started[0].args.indexOf("-preset") + 1], J.FAST_PRESET);
  left = true;
  await asked;
});

test("the first piece of an encoded film is on disk before the next encoder is started", async () => {
  const { dir, job } = mk({ enc: true });
  let left = false;
  const ts = { ...enc, fmt: null };
  const asked = jit.ensureSegment(dir, job, ts, 20, { gone: () => left });
  const [run] = job.producers;
  assert.equal(run.fast, true);
  let had = null;
  atStart = () => { had = fs.existsSync(jit.segPath(dir, 20, null)); };
  groups(run, 1, "ts");
  J.advance(dir, job, run);
  assert.ok(await asked);
  await run.queue;
  assert.equal(started.length, 2);
  assert.equal(job.producers[0].fromSeg, 21);
  assert.equal(had, true, "starting a program takes 10 ms and more, and somebody is waiting");
});
