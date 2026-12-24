// What an idle jit job made is kept, and only served again when it was made
// the same way (media/jit.js checkKept); the cache on disk is bounded
// (sweepDisk): garbage and stale dirs go, then the least recently used,
// never a dir a job holds.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const config = require("../src/config");
const jit = require("../src/media/jit");
const { sigOf, MADE, KEEP_MS, jobs } = jit._internals;

let tmp;
const realCache = config.CACHE_DIR;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitkeep-"));
  config.CACHE_DIR = tmp;
  fs.mkdirSync(path.join(tmp, "jit"), { recursive: true });
});
after(() => {
  for (const d of [...jobs.keys()]) if (d.startsWith(tmp)) jit._internals.dropJob(d);
  config.CACHE_DIR = realCache;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const table = { key: "abc-1", table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }, { start: 12, dur: 6 }], durationSec: 18 };
const copyInput = { url: "film.mkv", extra: [], fmt: null, audio: 0 };
const encInput = (crf) => ({ ...copyInput, enc: { videoArgs: ["-c:v", "libx264", "-crf", String(crf)], audioRate: "192k", essential: true, cost: 1 } });
const mkDir = (name, { made = null, segs = [0, 1], ageMs = 0, bytes = 1000 } = {}) => {
  const dir = path.join(tmp, "jit", name);
  fs.mkdirSync(dir, { recursive: true });
  for (const k of segs) fs.writeFileSync(jit.segPath(dir, k, null), Buffer.alloc(bytes, k + 1));
  fs.mkdirSync(path.join(dir, "p3"), { recursive: true });
  fs.writeFileSync(path.join(dir, "p3", "g000001.ts"), "scratch");
  fs.writeFileSync(path.join(dir, "seg00002.ts.4.part"), "half");
  if (made) {
    fs.writeFileSync(path.join(dir, MADE), JSON.stringify(made));
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(path.join(dir, MADE), t, t);
  }
  return dir;
};
const settle = () => new Promise((r) => setTimeout(r, 150));

test("a dir with no manifest is never served: it starts empty", async () => {
  const dir = mkDir("nomade-1");
  const job = jit.jobFor(dir, table);
  assert.equal(fs.existsSync(jit.segPath(dir, 0, null)), false);
  assert.equal(job.keptSig, null);
  jit._internals.dropJob(dir);
});

test("a copy's kept segments are served again without a producer", async () => {
  const sig = sigOf(copyInput);
  const dir = mkDir("keep-copy", { made: { algo: 2, sig } });
  const job = jit.jobFor(dir, table);
  assert.equal(job.keptSig, sig);
  await settle();
  assert.equal(fs.existsSync(path.join(dir, "p3")), false, "producer scratch is not kept");
  assert.equal(fs.existsSync(path.join(dir, "seg00002.ts.4.part")), false);
  const file = await jit.ensureSegment(dir, job, copyInput, 1);
  assert.equal(file, jit.segPath(dir, 1, null));
  assert.equal(job.producers.length, 0, "nothing had to be made");
  assert.equal(fs.readFileSync(file)[0], 2);
  jit._internals.dropJob(dir);
});

test("an encode's kept segments are dropped when this job encodes differently", async () => {
  const dir = mkDir("keep-enc", { made: { algo: 2, sig: sigOf(encInput(18)) } });
  const same = jit.jobFor(dir, table, { enc: true });
  jit._internals.checkKept(dir, same, encInput(18));
  assert.ok(fs.existsSync(jit.segPath(dir, 0, null)), "made the same way: kept");
  jit._internals.dropJob(dir);
  // the next job of the dir decides other arguments (say, tone mapping now on)
  const other = jit.jobFor(dir, table, { enc: true });
  jit._internals.checkKept(dir, other, encInput(23));
  assert.equal(fs.existsSync(jit.segPath(dir, 0, null)), false, "made differently: started afresh");
  assert.equal(jit._internals.readMade(dir).sig, sigOf(encInput(23)));
  jit._internals.dropJob(dir);
});

test("the signature names what makes the bytes", () => {
  assert.notEqual(sigOf(copyInput), sigOf({ ...copyInput, vtagHvc1: true }));
  assert.notEqual(sigOf(copyInput), sigOf({ ...copyInput, audio: 1 }));
  assert.notEqual(sigOf(encInput(18)), sigOf({ ...encInput(18), enc: { ...encInput(18).enc, inputArgs: ["-hwaccel", "cuda"] } }));
  assert.equal(sigOf(encInput(18)), sigOf(encInput(18)));
});

test("the list of films to be served the other way survives a disk that is full, and a server killed as it writes", (t) => {
  const list = path.join(tmp, "declined.json");
  const { decline, setDeclinedFile } = jit._internals;
  t.after(() => setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json")));
  setDeclinedFile(list);
  decline("film-1", "its index is wrong");
  // the disk is full: a file opened for writing is empty from then on, and nothing goes into it
  const full = () => { throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
  const whole = t.mock.method(fs, "writeFileSync", (f) => { fs.closeSync(fs.openSync(f, "w")); full(); });
  const piece = t.mock.method(fs, "writeSync", full);
  decline("film-2", "its index is wrong");
  jit.forgetDeclined("film-2");
  whole.mock.restore();
  piece.mock.restore();
  setDeclinedFile(list); // the server starts again
  assert.equal(jit.declinedReason("film-1"), "its index is wrong");
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => /^declined/.test(f)), ["declined.json"]);
});

test("sweepDisk: garbage and stale dirs go, then the oldest over budget; a live job's dir never", async () => {
  for (const d of fs.readdirSync(path.join(tmp, "jit"))) fs.rmSync(path.join(tmp, "jit", d), { recursive: true, force: true });
  const sig = sigOf(copyInput);
  const garbage = mkDir("s-garbage");
  const oldRule = mkDir("s-oldrule", { made: { algo: 1, sig } });
  const stale = mkDir("s-stale", { made: { algo: 2, sig }, ageMs: KEEP_MS + 60000 });
  const older = mkDir("s-older", { made: { algo: 2, sig }, ageMs: 3600 * 1000, bytes: 4000 });
  const newer = mkDir("s-newer", { made: { algo: 2, sig }, ageMs: 60 * 1000, bytes: 4000 });
  const live = mkDir("s-live", { bytes: 4000 });
  jit.jobFor(live, table); // (a job in memory: emptied by jobFor, then held)
  fs.writeFileSync(jit.segPath(live, 0, null), Buffer.alloc(4000));
  const aside = path.join(tmp, "jit", "s-x.del-abc1");
  fs.mkdirSync(aside);
  const r = await jit.sweepDisk({ budget: 13000, free: () => Infinity });
  for (const d of [garbage, oldRule, stale, aside]) assert.equal(fs.existsSync(d), false, path.basename(d));
  assert.equal(fs.existsSync(older), false, "over budget: least recently used first");
  assert.ok(fs.existsSync(newer), "the newer kept dir fits the budget");
  assert.ok(fs.existsSync(jit.segPath(live, 0, null)), "a live job's dir is never touched");
  assert.ok(r.removed >= 4);
  jit._internals.dropJob(live);
});

test("sweepDisk: a disk short of space gives up kept dirs even under budget", async () => {
  fs.rmSync(path.join(tmp, "jit"), { recursive: true, force: true });
  const sig = sigOf(copyInput);
  const a = mkDir("f-a", { made: { algo: 2, sig }, ageMs: 1000 });
  let free = 0;
  await jit.sweepDisk({ budget: 1e12, minFree: 10, free: () => free });
  assert.equal(fs.existsSync(a), false);
  const b = mkDir("f-b", { made: { algo: 2, sig }, ageMs: 1000 });
  free = 100;
  await jit.sweepDisk({ budget: 1e12, minFree: 10, free: () => free });
  assert.ok(fs.existsSync(b));
});

test("sweep: what the CPU encoded is still there the evening after; a copy, which is made again in a second, is not", async () => {
  const sig = sigOf(copyInput);
  const day = { made: { algo: 2, sig }, ageMs: 24 * 3600 * 1000, bytes: 10 };
  const copy = mkDir("e-copy-g", day);
  const enc = mkDir("e-film-h264-720-g", day);
  await jit.sweepDisk({ budget: 1e9, free: () => Infinity });
  assert.equal(fs.existsSync(copy), false);
  assert.ok(fs.existsSync(enc));
});

test("sweepDisk: a drive that does not say what lies on it loses nothing", async (t) => {
  fs.rmSync(path.join(tmp, "jit"), { recursive: true, force: true });
  const a = mkDir("h-a", { made: { algo: 1, sig: "x" } });
  t.mock.method(require("../src/lib/foldersize"), "sizes", async () => null);
  assert.deepEqual(await jit.sweepDisk({ budget: 0, free: () => 0 }), { removed: 0, freed: 0, total: 0, kept: 0 });
  assert.ok(fs.existsSync(a));
});

test("a server that was killed in the middle of a film: the next one's producer does not work in the folder that is being deleted", async () => {
  const dir = mkDir("killed", { made: { algo: 2, sig: sigOf(copyInput) } });
  fs.mkdirSync(path.join(dir, "p1"));
  const job = jit.jobFor(dir, table);
  let left = false;
  const asked = jit.ensureSegment(dir, job, copyInput, 2, { gone: () => left });
  const folders = [...job.runs].map((run) => path.basename(run.pdir));
  left = true;
  jit._internals.dropJob(dir);
  await asked;
  assert.equal(folders.length, 1, "it has a producer");
  assert.ok(!["p1", "p3"].includes(folders[0]), folders[0]);
});

test("sweepDisk: a short disk takes the oldest dirs, and no more of them than it needs (they are deleted a moment later)", async () => {
  const made = { algo: 2, sig: sigOf(copyInput) };
  fs.rmSync(path.join(tmp, "jit"), { recursive: true, force: true });
  const older = mkDir("g-older", { made, ageMs: 9000, bytes: 4000 });
  const newer = mkDir("g-newer", { made, ageMs: 1000, bytes: 4000 });
  await jit.sweepDisk({ budget: 1e12, minFree: 5000, free: () => 0 });
  assert.equal(fs.existsSync(older), false);
  assert.ok(fs.existsSync(newer));
});

test("a disk that fills up between two sweeps: what is kept from earlier films makes room within half a minute", async (t) => {
  fs.rmSync(path.join(tmp, "jit"), { recursive: true, force: true });
  const kept = mkDir("q-kept", { made: { algo: 2, sig: sigOf(copyInput) }, ageMs: 60000, bytes: 4000 });
  const file = require.resolve("../src/media/jit");
  const mine = require.cache[file];
  const every = [];
  t.mock.method(global, "setInterval", (fn, ms) => { every.push([ms, fn]); return { unref() {} }; });
  let left = 50e9;
  t.mock.method(require("../src/lib/disk"), "freeBytesCached", () => left);
  t.mock.method(fs.promises, "statfs", async () => ({ bavail: left, bsize: 1 }));
  t.after(() => { require.cache[file] = mine; });
  delete require.cache[file];
  const server = require("../src/media/jit"); // (a server that has only just started)
  const halfMinute = every.find(([ms]) => ms === 30000)[1];
  left = 1e9;
  halfMinute();
  await settle();
  assert.ok(fs.existsSync(kept), "a second server that did not get the port touches nothing");
  server.bootSweep();
  left = 50e9;
  halfMinute();
  await settle();
  assert.ok(fs.existsSync(kept), "there is room");
  left = 1e9;
  halfMinute();
  for (let i = 0; i < 40 && fs.existsSync(kept); i++) await settle();
  assert.equal(fs.existsSync(kept), false);
});

test("a short disk: of a film being watched, what lies well behind its last viewer goes, and is made again for who jumps back", async () => {
  const { trimBehind, BEHIND, coversRun, noteReader } = jit._internals;
  const long = { key: "long-1", table: Array.from({ length: 300 }, (_, i) => ({ start: i * 6, dur: 6 })), durationSec: 1800 };
  const dir = path.join(tmp, "jit", "long");
  const job = jit.jobFor(dir, long);
  for (let k = 0; k < 150; k++) fs.writeFileSync(jit.segPath(dir, k, null), "x");
  const run = { fromSeg: 0, nextSeg: 150, proc: null };
  job.producers.push(run);
  job.runs.add(run);
  const there = () => fs.readdirSync(dir).filter((f) => /^seg/.test(f)).length;
  await trimBehind();
  assert.equal(there(), 150, "nobody has asked for anything: nobody knows what is behind");
  noteReader(job, 120, Date.now()); // two people
  noteReader(job, 60, Date.now());
  await trimBehind();
  assert.equal(there(), 150 - (60 - BEHIND));
  assert.ok(fs.existsSync(jit.segPath(dir, 60 - BEHIND, null)));
  assert.ok(coversRun(run, 60) && coversRun(run, 150));
  assert.equal(coversRun(run, 60 - BEHIND - 1), false, "its producer is past it: nobody waits for that one to make it");
  // one of them jumps back to 10: made again from there up to what is still on disk, not one piece at a time
  const pdir = path.join(dir, "p0");
  fs.mkdirSync(pdir);
  fs.writeFileSync(path.join(pdir, "g000000.ts"), "y");
  const again = { fromSeg: 10, nextSeg: 10, cursor: 0, gops: [{ start: 60 }, { start: 66 }], ended: false, stopped: false, proc: null, queue: Promise.resolve(), pdir, fmt: null };
  job.producers.push(again);
  job.runs.add(again);
  jit._internals.advance(dir, job, again);
  await again.queue;
  assert.equal(again.nextSeg, 11);
  assert.ok(job.producers.includes(again), "it goes on");
  assert.ok(fs.existsSync(jit.segPath(dir, 10, null)));
  job.runs.clear();
  jit._internals.dropJob(dir);
});
