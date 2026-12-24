// How many bytes lie in folders of many small files, added up on a thread of its own: the
// cached pictures of a large library (17,000 files) held the server's own thread for 0.8 s in
// all when it asked for them one by one, every few minutes.
//
//   const [a, b] = await sizes([dirA, dirB], { limit })
//
// At most `limit` entries are looked at below each folder. What is gone, or cannot be read,
// counts as nothing. The answer is null when the drive has not answered for ten minutes: the
// thread is left behind then (one that is stuck in the kernel cannot be stopped), and until it
// is back no second one goes the same way. Should no thread start, the files are asked for one
// by one, as before.
"use strict";
const fs = require("fs");
const path = require("path");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

if (!isMainThread && parentPort && workerData && workerData.sizesOf) {
  // ---- inside the thread
  const walk = (dir, budget) => {
    let total = 0;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
    for (const e of entries) {
      if (budget.left-- <= 0) break;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { total += walk(abs, budget); continue; }
      try { const st = fs.statSync(abs, { throwIfNoEntry: false }); if (st) total += st.size; } catch {}
    }
    return total;
  };
  parentPort.postMessage(workerData.sizesOf.map((dir) => walk(dir, { left: workerData.limit })));
} else {
  // ---- the server's side
  const WAIT_MS = 10 * 60 * 1000;

  const oneByOne = async (dir, budget) => {
    let total = 0;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
    for (const e of entries) {
      if (budget.left-- <= 0) break;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) total += await oneByOne(abs, budget);
      else { try { total += (await fs.promises.stat(abs)).size; } catch {} }
    }
    return total;
  };

  let lost = null; // the thread that did not come back
  // (waitMs, script: the tests')
  const sizes = async (dirs, { limit = Infinity, waitMs = WAIT_MS, script = __filename } = {}) => {
    if (!dirs.length) return [];
    if (lost) return null;
    try {
      return await new Promise((resolve, reject) => {
        const w = new Worker(script, { workerData: { sizesOf: dirs, limit }, execArgv: [] });
        const late = setTimeout(() => {
          lost = w;
          w.unref();
          w.terminate().catch(() => {});
          console.warn(`[foldersize] no answer from ${dirs[0]} for ${Math.round(waitMs / 1000)} s`);
          resolve(null);
        }, waitMs);
        late.unref?.();
        w.once("message", resolve);
        w.on("error", reject);
        w.once("exit", (code) => {
          clearTimeout(late);
          if (lost === w) lost = null;
          reject(new Error(`exit ${code}`)); // (nothing, once it has answered)
        });
      });
    } catch (e) {
      console.warn(`[foldersize] no thread for it (${(e && e.message) || e}): asked one by one`);
      const out = [];
      for (const dir of dirs) out.push(await oneByOne(dir, { left: limit }));
      return out;
    }
  };

  module.exports = { sizes, _internals: { oneByOne } };
}
