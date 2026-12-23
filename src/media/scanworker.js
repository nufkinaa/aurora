// The library walk (media/scanwalk.js) on a thread of its own, so the event loop
// goes on serving while the disk is read. One long-lived worker, unref'd, which
// keeps the last snapshot for the folder-date skipping. Should it fail to start or
// die, the walk is done on the calling thread (the same answer, only blocking) and a
// new worker is tried next time.
//
//   const snap = await w.walk({ movies, shows, statExts, skipUnchanged }, { have })
//
// `have`: the snapshot the caller holds. When nothing on disk has changed since, it is
// the answer: handing over the dates of 10,000 files again holds the event loop for 0.1 s.
"use strict";
const { Worker, isMainThread, parentPort } = require("worker_threads");

if (!isMainThread && parentPort) {
  // ---- inside the worker
  const scanwalk = require("./scanwalk");
  let prev = null;
  parentPort.on("message", (msg) => {
    if (!msg || msg.type !== "walk") return;
    try {
      if (msg.reset) prev = null;
      const snap = scanwalk.walk({ ...msg.opts, prev });
      prev = snap;
      if (msg.have && msg.have === snap.hash) parentPort.postMessage({ id: msg.id, same: { calls: snap.calls, reused: snap.reused } });
      else parentPort.postMessage({ id: msg.id, snap });
    } catch (e) {
      parentPort.postMessage({ id: msg.id, error: (e && e.message) || String(e) });
    }
  });
} else {
  // ---- the server's side
  let worker = null;
  let seq = 0;
  const waiting = new Map(); // id -> { w: its worker, resolve, reject }
  const stats = { walks: 0, fallbacks: 0, restarts: 0 };

  // (only this worker's own walks: one that was given up ends whenever its drive lets go of it,
  // in the middle of its successor's walk, which would then be done on the main thread)
  const failAll = (w, err) => {
    for (const [id, p] of waiting) if (p.w === w) { waiting.delete(id); p.reject(err); }
  };
  const ensure = () => {
    if (worker) return worker;
    // (no inherited -r preloads or flags: the walk needs none of them, and a
    // preload written for the server must not start a second time in here)
    const w = new Worker(__filename, { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 } });
    w.on("message", (m) => {
      const p = m && waiting.get(m.id);
      if (!p) return;
      waiting.delete(m.id);
      if (!waiting.size) w.unref();
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.same ? { ...p.have, ...m.same, saved: false } : m.snap);
    });
    w.on("error", (e) => { if (worker === w) worker = null; failAll(w, e); });
    w.on("exit", (code) => { if (worker === w) worker = null; failAll(w, new Error(`scan worker exited (${code})`)); });
    // (after the listeners: attaching a "message" listener refs the port again)
    w.unref();
    worker = w;
    stats.restarts++;
    return w;
  };

  // -> Promise<snapshot>. `reset`: forget the worker's previous snapshot (the next
  // walk reads everything).
  // A walk that has not come back in WALK_TIMEOUT_MS (a network drive that stopped
  // answering) is given up: its worker is left behind, as a thread stuck in the kernel
  // cannot be stopped, and the next walk gets a new one. NOT walked again on the main
  // thread: that would hang the server on the same drive.
  const WALK_TIMEOUT_MS = 10 * 60 * 1000;
  const walk = (opts, { have = null, reset = false, timeoutMs = WALK_TIMEOUT_MS } = {}) => {
    stats.walks++;
    let w;
    try { w = ensure(); } catch (e) { return fallback(opts, e); }
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!waiting.has(id)) return;
        waiting.delete(id);
        stats.timeouts = (stats.timeouts || 0) + 1;
        if (worker === w) worker = null;
        try { w.unref(); w.terminate().catch(() => {}); } catch {}
        reject(Object.assign(new Error(`the library walk did not finish in ${Math.round(timeoutMs / 1000)} s`), { timeout: true }));
      }, timeoutMs);
      timer.unref?.();
      waiting.set(id, { w, have, resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      w.ref(); // held while a walk is out (a script with nothing else to do waits for it)
      try {
        w.postMessage({ type: "walk", id, opts, reset, have: have && have.hash });
      } catch (e) {
        waiting.delete(id);
        reject(e);
      }
    }).catch((e) => { if (e && e.timeout) throw e; return fallback(opts, e); });
  };
  const fallback = (opts, err) => {
    stats.fallbacks++;
    if (stats.fallbacks === 1 || stats.fallbacks % 50 === 0) console.warn(`[scan] the walk ran on the main thread (${(err && err.message) || err})`);
    return require("./scanwalk").walk({ ...opts, skipUnchanged: false });
  };
  const stop = async () => {
    const w = worker;
    worker = null;
    if (w) await w.terminate().catch(() => {});
  };

  module.exports = { walk, stop, stats: () => ({ ...stats, alive: !!worker }) };
}
