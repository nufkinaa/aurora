// What media/jit.js keeps on the disk when the power fails in the middle of a film, and when the
// disk runs short.
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

// (the look at the disk every half minute, called here by hand)
const { setInterval: every } = global;
let look = null;
global.setInterval = (fn, ms, ...a) => { if (ms === 30000 && /freeBytesCached/.test(String(fn))) look = fn; return every(fn, ms, ...a); };
const jit = require("../src/media/jit");
global.setInterval = every;
const config = require("../src/config");
const disk = require("../src/lib/disk");
const until = require("./support/until");
const J = jit._internals;

const realCache = config.CACHE_DIR;
let tmp;
let n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitdisk-")); });
after(() => {
  for (const d of [...J.jobs.keys()]) J.dropJob(d);
  config.CACHE_DIR = realCache;
  fs.rmSync(tmp, { recursive: true, force: true });
});
const table = Array.from({ length: 100 }, (_, i) => ({ start: i * 6, dur: 6 }));
const input = { url: "film.mkv", extra: [], fmt: null, audio: 0 };
const cache = () => { config.CACHE_DIR = path.join(tmp, `c${n++}`); fs.mkdirSync(path.join(config.CACHE_DIR, "jit"), { recursive: true }); };
// a film's folder as an earlier run of the server left it; `ages`: how many seconds before `last` each piece was written
const left = (name, { at = Date.now(), last = Date.now(), ages = [0], bytes = 4000 } = {}) => {
  const dir = path.join(config.CACHE_DIR, "jit", name);
  fs.mkdirSync(dir);
  ages.forEach((s, k) => { fs.writeFileSync(jit.segPath(dir, k, null), Buffer.alloc(bytes, 1)); fs.utimesSync(jit.segPath(dir, k, null), new Date(last - s * 1000), new Date(last - s * 1000)); });
  fs.writeFileSync(path.join(dir, J.MADE), JSON.stringify({ algo: 2, sig: J.sigOf(input), at }));
  return dir;
};
const pieces = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith("seg")).map((f) => +f.slice(3, 8));

test("the power failed in the middle of a film: the pieces of the last minute before it are made again", () => {
  cache();
  const boot = Date.now() - os.uptime() * 1000;
  // (what a cut leaves of them is a name without bytes, or bytes that are all zero)
  const dir = left("cut", { at: boot - 3600e3, last: boot - 5000, ages: [900, 400, 70, 30, 8, 0] });
  for (const k of [4, 5]) fs.truncateSync(jit.segPath(dir, k, null), 0);
  for (const k of [4, 5]) fs.utimesSync(jit.segPath(dir, k, null), new Date(boot - 5000), new Date(boot - 5000));
  const job = jit.jobFor(dir, { key: "cut", table });
  J.checkKept(dir, job, input);
  assert.deepEqual(pieces(dir), [0, 1, 2]);
  J.dropJob(dir);
});

test("only the server was started again: nothing is made twice", () => {
  cache();
  const dir = left("again", { at: Date.now() - 1000, ages: [40, 20, 0] });
  J.dropJob(dir);
  jit.jobFor(dir, { key: "again", table });
  assert.deepEqual(pieces(dir), [0, 1, 2]);
  J.dropJob(dir);
});

// `free`: the bytes the disk says it has
const short = async (free, fn) => {
  const { freeBytesCached } = disk;
  const { statfs } = fs.promises;
  disk.freeBytesCached = () => free;
  fs.promises.statfs = async () => ({ bavail: free, bsize: 1 });
  try { look(); await fn(); } finally { disk.freeBytesCached = freeBytesCached; fs.promises.statfs = statfs; }
};
const watched = (name) => {
  const dir = left(name, { ages: Array(80).fill(0) });
  const job = jit.jobFor(dir, { key: name, table });
  J.noteReader(job, 50, Date.now());
  return dir;
};

test("a disk that runs short while people watch: the films nobody watches go first, at once", async () => {
  cache();
  const dir = watched("watched");
  const old = left("old");
  fs.utimesSync(path.join(old, J.MADE), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  const newer = left("newer");
  await short(5 * 1024 ** 3 - 3000, async () => {
    await until(() => !fs.existsSync(old), "the oldest is gone", 5000);
    await new Promise((r) => setTimeout(r, 200));
  });
  assert.ok(fs.existsSync(newer), "that was enough");
  assert.equal(pieces(dir).length, 80, "and nobody's own film loses anything");
  // and when that is not enough
  await short(1e9, () => until(() => !fs.existsSync(newer) && pieces(dir)[0] === 50 - J.BEHIND, "both", 5000));
});
