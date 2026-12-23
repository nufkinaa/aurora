// A job folder is removed off the event loop (lib/rmqueue.js): its name is
// free at once, the files go in the background, leftovers are recognised.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const rmq = require("../src/lib/rmqueue");

test("the folder's name is free at once; the files go in the background", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-rmq-"));
  const dir = path.join(root, "job");
  fs.mkdirSync(dir);
  for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(dir, `seg${String(i).padStart(5, "0")}.ts`), Buffer.alloc(2048));
  const t0 = process.hrtime.bigint();
  rmq.removeDir(dir);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(fs.existsSync(dir), false, "renamed away at once");
  fs.mkdirSync(dir); // a new job can start there straight away
  assert.ok(ms < 200, `the call itself took ${ms} ms`);
  await rmq.drain();
  assert.deepEqual(fs.readdirSync(root), ["job"], "the renamed folder is gone");
  rmq.removeDir(path.join(root, "missing")); // nothing there: nothing happens
  await rmq.drain();
  fs.rmSync(root, { recursive: true, force: true });
});

test("a file in it is open (Windows): the next job in the folder keeps it, and what it makes", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-rmq-"));
  const dir = path.join(root, "job");
  fs.mkdirSync(path.join(dir, "p3"), { recursive: true });
  for (const n of ["seg00000.ts", "seg00001.ts", "p3/g000001.ts"]) fs.writeFileSync(path.join(dir, n), "old");
  await new Promise((r) => setTimeout(r, 40)); // (the clock of the files goes in steps of up to 16 ms)
  const real = fs.renameSync;
  t.after(() => { fs.renameSync = real; fs.rmSync(root, { recursive: true, force: true }); });
  let held = true;
  fs.renameSync = (from, to) => { if (held && from === dir) throw Object.assign(new Error("EPERM"), { code: "EPERM" }); return real(from, to); };
  rmq.removeDir(dir);
  // the next job, in the same breath
  fs.mkdirSync(path.join(dir, "p4"), { recursive: true });
  fs.writeFileSync(path.join(dir, "seg00000.ts"), "new"); // (the same file, cut and filled again: ffmpeg does this)
  held = false;
  await rmq.drain();
  await new Promise((r) => setTimeout(r, 1500));
  await rmq.drain();
  assert.deepEqual(fs.readdirSync(root), ["job"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["p4", "seg00000.ts"], "of the old job nothing is left, of the new one everything");
  assert.equal(fs.readFileSync(path.join(dir, "seg00000.ts"), "utf8"), "new");
});

test("Windows itself: a piece being read, and an ffmpeg that ends a second later", { skip: process.platform !== "win32" }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-rmq-"));
  const dir = path.join(root, "job");
  fs.mkdirSync(dir);
  for (const n of ["seg00000.ts", "g000001.ts"]) fs.writeFileSync(path.join(dir, n), "old");
  await new Promise((r) => setTimeout(r, 40));
  const fd = fs.openSync(path.join(dir, "seg00000.ts"), "r");
  // (cmd opens what it writes to as ffmpeg does: nobody else may move or delete it)
  const ff = require("child_process").spawn("cmd", ["/c", "ping -n 3 127.0.0.1 >> g000001.ts"], { cwd: dir, stdio: "ignore", windowsHide: true });
  const over = new Promise((r) => ff.once("close", r));
  await new Promise((r) => setTimeout(r, 300));
  rmq.removeDir(dir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "seg00001.ts"), "new");
  await rmq.drain();
  assert.equal(String(fs.readFileSync(fd)), "old", "who reads it reads it to its end");
  fs.closeSync(fd);
  assert.equal(fs.existsSync(path.join(dir, "seg00000.ts")), false);
  await over;
  await new Promise((r) => setTimeout(r, 3500));
  await rmq.drain();
  assert.deepEqual(fs.readdirSync(root), ["job"]);
  assert.equal(fs.readFileSync(path.join(dir, "seg00001.ts"), "utf8"), "new");
  fs.rmSync(root, { recursive: true, force: true });
});

test("leftovers of an unfinished removal are recognised by name", () => {
  assert.equal(rmq.isLeftover("abc-123.del-lz0k1a"), true);
  assert.equal(rmq.isLeftover("abc-123-h264-0"), false);
  assert.equal(rmq.isLeftover("abc.del-"), false);
});
