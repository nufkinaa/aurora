// Removing a stream's job folder without stopping the server: it holds thousands of
// segment files, and one fs.rmSync held the event loop for up to 12.8 s.
//   1. the folder is RENAMED out of the way at once, so its name is free again;
//   2. the renamed folder is deleted by a worker thread, one at a time (its rmSync blocks
//      that thread only; fs.promises.rm still kept the loop busy up to 420 ms). Without a
//      worker, fs.promises.rm.
// Windows refuses to rename a folder while a file in it is open (a piece on its way to a
// player, a process just killed). Then the same thread empties it where it is, a few
// times if it must: everything that was there before this call, by the files' own times.
// A new job may have the folder by then (its mkdir leaves one that is there as it is),
// so the folder stays, empty or with what that job made. Folders named "<x>.del-<tag>"
// are this queue's; a boot sweep deletes the ones left behind (isLeftover).
"use strict";
const fs = require("fs");
const path = require("path");

const queue = [];
let running = false;
let removed = 0;
let failed = 0;

// Everything in `dir` from before `before` (ms) goes. false: some of it would not.
// (its text runs in the thread: nothing from outside but fs and path)
const emptyOld = (dir, before) => {
  let ok = true;
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return e.code === "ENOENT"; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    try {
      const st = fs.lstatSync(p);
      if (st.isDirectory()) {
        if (!emptyOld(p, before)) ok = false;
        else if (st.birthtimeMs < before) fs.rmdirSync(p);
      } else if (st.mtimeMs < before) {
        // (set aside first: a new job may fill this very file between the look and the delete)
        const aside = `${p}.del-0`;
        fs.renameSync(p, aside);
        if (fs.lstatSync(aside).mtimeMs < before || fs.existsSync(p)) fs.unlinkSync(aside);
        else fs.renameSync(aside, p);
      }
    } catch (e2) { if (e2.code !== "ENOENT" && e2.code !== "ENOTEMPTY") ok = false; }
  }
  return ok;
};

// The deleting thread: started on first use, does not keep the process up.
let worker = null;
let workerBroken = false;
const WORKER_SRC = `const { parentPort } = require("worker_threads");
const fs = require("fs");
const path = require("path");
const emptyOld = ${emptyOld};
parentPort.on("message", ({ p, before }) => {
  let ok = true;
  try { if (before) ok = emptyOld(p, before); else fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { ok = false; }
  parentPort.postMessage(ok);
});`;
const viaWorker = (p, before) => new Promise((resolve, reject) => {
  if (!worker) {
    const { Worker } = require("worker_threads");
    worker = new Worker(WORKER_SRC, { eval: true });
    worker.unref();
    worker.on("error", () => { workerBroken = true; worker = null; });
    worker.on("exit", () => { worker = null; });
  }
  const w = worker;
  const onExit = () => reject(new Error("remover stopped"));
  w.once("exit", onExit);
  w.once("message", (ok) => { w.off("exit", onExit); ok ? resolve() : reject(new Error("rm failed")); });
  w.postMessage({ p, before });
});
const rm = (p) => (workerBroken ? fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }) : viaWorker(p).catch((e) => {
  if (workerBroken) return fs.promises.rm(p, { recursive: true, force: true });
  throw e;
}));

const empty = async (dir, before) => {
  if (!workerBroken) try { return await viaWorker(dir, before); } catch { if (!workerBroken) throw new Error("not empty yet"); }
  if (!emptyOld(dir, before)) throw new Error("not empty yet");
};

const pump = async () => {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      try {
        await (job.before ? empty(job.path, job.before) : rm(job.path));
        removed++;
      } catch {
        if (++job.tries < (job.before ? 6 : 4)) setTimeout(() => { queue.push(job); pump(); }, 1000 * job.tries).unref?.();
        else failed++;
      }
    }
  } finally {
    running = false;
  }
};

let seq = 0;
// → the new name; null when there is nothing there; false when the OS refused the rename
const renameAway = (dir) => {
  const aside = `${dir}.del-${Date.now().toString(36)}${(seq++).toString(36)}`;
  try {
    fs.renameSync(dir, aside);
    return aside;
  } catch (e) {
    return e && e.code === "ENOENT" ? null : false;
  }
};
// Now, as the files' times on that drive have it (Date.now() is up to 16 ms ahead of them).
const driveNow = (dir) => {
  const mark = `${dir}.del-${Date.now().toString(36)}${(seq++).toString(36)}`;
  fs.mkdirSync(mark);
  const { birthtimeMs } = fs.statSync(mark);
  fs.rmdirSync(mark);
  return birthtimeMs;
};
// Remove `dir` (recursively). Returns at once; the deleting happens later.
const removeDir = (dir) => {
  if (!fs.existsSync(dir)) return;
  const aside = renameAway(dir);
  if (aside === null) return;
  if (aside) queue.push({ path: aside, tries: 0 });
  else try { queue.push({ path: dir, before: driveNow(dir), tries: 0 }); } catch { failed++; }
  pump();
};

const isLeftover = (name) => /\.del-[0-9a-z]+$/.test(name);
// Resolves once everything queued so far is gone (tests, shutdown).
const drain = async () => {
  while (queue.length || running) await new Promise((r) => setTimeout(r, 20));
};
const stats = () => ({ queued: queue.length, running, removed, failed });

module.exports = { removeDir, isLeftover, drain, stats };
