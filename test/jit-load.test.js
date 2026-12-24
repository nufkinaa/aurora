// Many viewers at once (the load test's findings): segment tables are kept
// for the files being watched and read once per file however many ask; a run
// cut short is not taken for a lying index the first time; a job broken by
// something that is not the file's fault is made again; the offset copy
// (remux.js) pauses when it is far ahead of its reader.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const jit = require("../src/media/jit");
const J = jit._internals;

let tmp;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitload-"));
  J.setDeclinedFile(path.join(tmp, "declined.json"));
});
after(() => {
  for (const d of [...J.jobs.keys()]) if (d.startsWith(tmp)) J.dropJob(d);
  fs.rmSync(tmp, { recursive: true, force: true });
});

// an MKV index the parser accepts would need a real file; a fake parser
// result is enough: tableFor's own logic is what is tested
const fakeIndex = (n) => ({ durationSec: n * 6, cues: Array.from({ length: n }, (_, i) => ({ t: i * 6, offset: i * 1e6 })) });

test("one read of a file's index serves every viewer asking at once", async () => {
  const mk = require("../src/media/mkvindex");
  const real = mk.parseMkvIndex;
  let reads = 0;
  // tableFor calls parseMkvIndex through the module object it required
  const key = `load-${Date.now()}`;
  const readRange = async () => { reads++; await new Promise((r) => setTimeout(r, 30)); return Buffer.alloc(0); };
  // the real parser on an empty read answers null: count the reads of one build
  const all = await Promise.all(Array.from({ length: 20 }, () => jit.tableFor(key, readRange, 1000)));
  assert.ok(all.every((t) => t === null));
  const perBuild = reads;
  assert.ok(perBuild >= 1);
  reads = 0;
  await jit.tableFor(key, readRange, 1000);
  assert.equal(reads, perBuild, "a second build reads as much as one — twenty at once read no more than one");
  mk.parseMkvIndex = real;
});

test("the table cache keeps the most recently used, and a hit counts as use", () => {
  const T = J.tables;
  T.clear();
  for (let i = 0; i < J.MAX_TABLES; i++) T.set(`f${i}`, { key: `f${i}`, table: [] });
  // f0 is used: it moves to the back
  return jit.tableFor("f0", null, 0).then((hit) => {
    assert.ok(hit);
    assert.equal([...T.keys()].pop(), "f0");
    T.clear();
  });
});

test("a run that ends inside a segment: once is not a lie; twice at the same place is", () => {
  const table = [{ start: 0, dur: 6 }, { start: 6, dur: 6 }, { start: 12, dur: 6 }];
  const dir = path.join(tmp, "short");
  const key = `short-${Date.now()}`;
  const job = jit.jobFor(dir, { key, table });
  const run = () => {
    const r = { fromSeg: 1, nextSeg: 1, cursor: 0, gops: [{ start: 6, closed: true }], ended: true, stopped: false, proc: null, queue: Promise.resolve(), pdir: path.join(dir, "p9") };
    job.producers.push(r);
    return r;
  };
  J.advance(dir, job, run());
  assert.equal(job.broken, null, "not broken after the first short run");
  assert.equal(jit.declinedReason(key), null);
  assert.equal(job.producers.length, 0, "that run was stopped");
  J.advance(dir, job, run());
  assert.match(String(job.broken), /ends inside segment 1/);
  assert.match(String(jit.declinedReason(key)), /ends inside segment 1/);
  J.dropJob(dir);
});

test("a job broken by something that is not the file's is made again after a moment", () => {
  const table = [{ start: 0, dur: 6 }, { start: 6, dur: 6 }];
  const dir = path.join(tmp, "broken");
  const key = `broken-${Date.now()}`;
  const job = jit.jobFor(dir, { key, table });
  job.broken = "could not publish segment 3: EPERM";
  job.brokenAt = Date.now();
  assert.equal(jit.jobFor(dir, { key, table }), job, "not at once");
  job.brokenAt = Date.now() - 11000;
  const again = jit.jobFor(dir, { key, table });
  assert.notEqual(again, job);
  assert.equal(again.broken, null);
  J.dropJob(dir);
});

test("a declined encode leaves the copy's table and segments alone", async () => {
  const key = `dec-${Date.now()}`;
  J.tables.set(key, { key, table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }] });
  J.decline(`${key}|enc`, "the encoder missed a boundary");
  assert.ok(await jit.tableFor(key, null, 0), "the copy still has its table");
  assert.ok(jit.encodeDeclined(key));
  assert.equal(jit.declinedReason(key), null);
});

test("remux: an offset job far ahead of its reader is paused, and resumed as the reader nears the end", async () => {
  const remux = require("../src/media/remux");
  const pp = require("../src/lib/procpause");
  const calls = [];
  const realS = pp.suspend;
  const realR = pp.resume;
  pp.suspend = async (pid) => { calls.push(["suspend", pid]); return true; };
  pp.resume = async (pid) => { calls.push(["resume", pid]); return true; };
  try {
    const dir = path.join(tmp, "offset");
    fs.mkdirSync(dir, { recursive: true });
    const write = (n) => fs.writeFileSync(path.join(dir, "index.m3u8"), "#EXTM3U\n" + Array.from({ length: n }, (_, i) => `#EXTINF:6.0,\nseg${String(i).padStart(5, "0")}.ts\n`).join(""));
    const job = { proc: { pid: 4242 }, done: false, dir, readSeg: 3, paused: false };
    write(10);
    await remux.pace(job);
    assert.equal(job.paused, false, "10 made, reader at 3: runs on");
    write(3 + remux.AHEAD_MAX + 2);
    await remux.pace(job);
    assert.equal(job.paused, true);
    assert.deepEqual(calls, [["suspend", 4242]]);
    job.readSeg = 3 + remux.AHEAD_MAX + 2 - remux.AHEAD_MIN; // the reader has caught up
    await remux.pace(job);
    assert.equal(job.paused, false);
    assert.deepEqual(calls[1], ["resume", 4242]);
  } finally {
    pp.suspend = realS;
    pp.resume = realR;
  }
});

test("memory runs short: the table of a film that is watched at a lighter picture, in the finer cut, stays", async () => {
  J.tables.set("seen-1", { key: "seen-1", table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }], cues: [0, 3, 6, 9], durationSec: 12 });
  J.tables.set("left-1", { key: "left-1", table: [] });
  const dir = path.join(tmp, "seen");
  jit.jobFor(dir, jit.cutOf(J.tables.get("seen-1"), "k"), { enc: true });
  await require("../src/lib/watchdog").softHeal("test");
  assert.ok(J.tables.has("seen-1"));
  assert.ok(!J.tables.has("left-1"));
  J.dropJob(dir);
});

test("a disk that is just full takes a part of a write and says nothing: a piece is whole, or not there", async () => {
  const dir = path.join(tmp, "part");
  const job = jit.jobFor(dir, { key: "part-1", table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }] });
  const pdir = path.join(dir, "p0");
  fs.mkdirSync(pdir);
  for (const i of [0, 1]) fs.writeFileSync(path.join(pdir, `g00000${i}.ts`), Buffer.alloc(5000, i + 1));
  const run = { fromSeg: 0, nextSeg: 0, cursor: 0, gops: [{ start: 0 }, { start: 3 }, { start: 6 }], ended: false, stopped: false, proc: null, queue: Promise.resolve(), pdir, fmt: null };
  job.producers.push(run);
  const { open } = fs.promises;
  fs.promises.open = async (...a) => { const h = await open(...a); const { write } = h; h.write = (b, off = 0, len = b.length, pos = null) => write.call(h, b, off, Math.min(len, 1000), pos); return h; };
  try { J.advance(dir, job, run); await run.queue; } finally { fs.promises.open = open; }
  assert.equal(fs.statSync(jit.segPath(dir, 0, null)).size, 10000);
  J.dropJob(dir);
});

test("a film made well ahead: what comes next is looked for on the disk once, not at every request", async () => {
  const dir = path.join(tmp, "ahead");
  const job = jit.jobFor(dir, { key: "ahead-1", table: Array.from({ length: 200 }, (_, i) => ({ start: i * 2, dur: 2 })), per: 3 });
  for (let k = 0; k < 120; k++) fs.writeFileSync(jit.segPath(dir, k, null), "x");
  job.leadParked = true;
  const { existsSync } = fs;
  let looks = 0;
  fs.existsSync = (f) => { looks++; return existsSync(f); };
  try { for (let k = 0; k < 60; k++) await jit.ensureSegment(dir, job, { url: "film.mkv", extra: [], fmt: null }, k); } finally { fs.existsSync = existsSync; }
  assert.equal(job.gen, 0);
  assert.ok(looks < 60 * 4, `${looks} looks for 60 requests`);
  J.dropJob(dir);
});

test("the owner is told of a film that is given up, not of a lighter picture or a finer cut of one that plays on", () => {
  const signatures = require("../src/lib/healer-checks/signatures");
  const run = (job) => job.producers.push({ fromSeg: 0, nextSeg: 0, cursor: 0, gops: [{ start: 1 }, { start: 9 }], queue: Promise.resolve(), pdir: tmp, stopped: false });
  const table = [{ start: 0, dur: 6 }, { start: 6, dur: 6 }];
  const { error, warn } = console;
  const said = [];
  console.error = console.warn = (m) => said.push(m);
  try {
    for (const [name, key, enc] of [["0a1b2c3d4e5f-7-h264-720", "0a1b2c3d4e5f-7", true], ["0a1b2c3d4e5f-7", "0a1b2c3d4e5f-7", false]]) {
      const dir = path.join(tmp, name);
      const job = jit.jobFor(dir, { key, table }, { enc });
      run(job);
      J.advance(dir, job, job.producers[0]);
      assert.ok(jit.refused(job));
      J.dropJob(dir);
    }
  } finally { console.error = error; console.warn = warn; }
  assert.equal(said.length, 1);
  assert.equal(signatures.classify(said[0]).id, "jit-declined");
});

test("a look-ahead that finds no encoder free is not a viewer refused", async () => {
  const signals = require("../src/lib/signals");
  const dir = path.join(tmp, "polite");
  const job = jit.jobFor(dir, { key: "polite-1", table: Array.from({ length: 30 }, (_, i) => ({ start: i * 6, dur: 6 })) }, { enc: true });
  for (let k = 0; k < 9; k++) fs.writeFileSync(jit.segPath(dir, k, null), "x");
  const input = { url: "film.mkv", extra: [], fmt: null, enc: { videoArgs: [], audioRate: "96k" } };
  signals._reset();
  J.setOutsideEncodes(() => 1000); // everything taken
  try {
    for (let k = 4; k < 9; k++) assert.ok(await jit.ensureSegment(dir, job, input, k), "what is made is given");
    assert.equal(signals.count("no-encoder", 60000), 0);
    assert.equal(await jit.ensureSegment(dir, job, input, 9), null);
    assert.equal(signals.count("no-encoder", 60000), 1, "now one was");
  } finally { J.setOutsideEncodes(() => 0); J.dropJob(dir); signals._reset(); }
});
