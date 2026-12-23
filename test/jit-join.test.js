// A piece of a film and the files it is put together from (media/jit.js publish): held open by
// another program, and what whoever waits for it has to wait for.
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const jit = require("../src/media/jit");
const J = jit._internals;

let tmp;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitjoin-")); });
after(() => {
  for (const d of [...J.jobs.keys()]) if (d.startsWith(tmp)) J.dropJob(d);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// a job whose producer has written `counts[k]` groups for piece k, and what each piece must be
let n = 0;
const film = (counts) => {
  const dir = path.join(tmp, `film${n++}`);
  const job = jit.jobFor(dir, { key: `join-${n}`, table: [...counts, 1].map((_, k) => ({ start: k * 6, dur: 6 })) });
  const pdir = path.join(dir, "p1");
  fs.mkdirSync(pdir);
  const gops = [];
  const files = [];
  const want = counts.map((c, k) => Buffer.concat(Array.from({ length: c }, (_, j) => {
    const bytes = Buffer.alloc(3000 + 7 * gops.length, gops.length + 1);
    files.push(path.join(pdir, `g${String(gops.length).padStart(6, "0")}.ts`));
    fs.writeFileSync(files[files.length - 1], bytes);
    gops.push({ start: k * 6 + j, closed: true });
    return bytes;
  })));
  gops.push({ start: counts.length * 6 });
  const run = { gen: 1, fromSeg: 0, nextSeg: 0, cursor: 0, gops, ended: false, stopped: false, proc: null, queue: Promise.resolve(), pdir, fmt: null };
  job.producers.push(run);
  return { dir, job, run, files, want };
};

test("the groups of a piece are open in another program that lets nobody write, or move: every piece is made all the same", { skip: process.platform !== "win32" && "only Windows refuses" }, async () => {
  const { dir, job, run, files, want } = film([2, 2, 2, 2, 1]);
  const how = ["Read", "Read,Delete", "ReadWrite", "ReadWrite,Delete", "ReadWrite"]; // (what the program lets others do)
  const firsts = [0, 2, 4, 6, 8].map((i) => files[i]);
  const p = spawn("powershell", ["-NoProfile", "-Command", `$h=@(); ${firsts.map((f, i) => `$h+=[IO.File]::Open('${f}','Open','Read','${how[i]}');`).join(" ")} [Console]::Out.WriteLine('held'); Start-Sleep -Seconds 60`], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const over = new Promise((r) => p.on("exit", r));
  try {
    await new Promise((r) => p.stdout.once("data", r));
    J.advance(dir, job, run);
    await run.queue;
    assert.equal(job.broken, null);
    want.forEach((bytes, k) => assert.ok(fs.readFileSync(jit.segPath(dir, k, null)).equals(bytes), `others may ${how[k]}`));
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".part")), []);
  } finally { p.kill(); await over; J.dropJob(dir); }
});

test("a file that may be read but not moved for longer than a moment is copied, whoever holds it", async () => {
  const { dir, job, run, files, want } = film([1]);
  const { rename } = fs.promises;
  fs.promises.rename = async (from, to) => { if (from === files[0]) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return rename(from, to); };
  try { J.advance(dir, job, run); await run.queue; } finally { fs.promises.rename = rename; }
  assert.equal(job.broken, null);
  assert.ok(fs.readFileSync(jit.segPath(dir, 0, null)).equals(want[0]));
  J.dropJob(dir);
});

test("whoever waits for a piece has it before anything is cleared up", async () => {
  const { dir, job, run, files } = film([3]);
  run.gops.unshift({ start: null, closed: true }); // what the jump landed on, before the piece
  files.push(path.join(run.pdir, "g000003.ts"));
  fs.writeFileSync(files[3], "x");
  const { unlink } = fs.promises;
  let had = null;
  job.waiters.add(() => { had = fs.existsSync(jit.segPath(dir, 0, null)); });
  let removed = 0;
  fs.promises.unlink = async (f) => { assert.equal(had, true, `${path.basename(f)} first`); removed++; return unlink(f); };
  try { J.advance(dir, job, run); await run.queue; } finally { fs.promises.unlink = unlink; }
  assert.equal(job.broken, null);
  assert.equal(removed, 3);
  assert.deepEqual(fs.readdirSync(run.pdir), []);
  J.dropJob(dir);
});
