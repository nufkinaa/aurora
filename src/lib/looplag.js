// How long the event loop has been keeping everyone waiting, measured continuously
// (perf_hooks.monitorEventLoopDelay) and read in windows. GET /healthz reports the
// last finished window, so the keeper learns not only "it answered" but "it has been
// blocked for N ms at a time".
//
// The figures are delays ABOVE the quietest reading of the window: the sampling
// timer itself never fires on time (a 20 ms timer on Windows lands at about 31 ms),
// and that is the machine's clock, not a busy loop. At most QUIET_MS of it: a loop held
// again and again has no quiet reading, and its shortest stall is no clock. One that was
// free only once in a window leaves no reading at all (after reset() the first sample
// only sets the start): then it was held for as long as the window has been open.
"use strict";
const { monitorEventLoopDelay } = require("perf_hooks");

const WINDOW_MS = 10 * 1000;
const QUIET_MS = 64; // four ticks of a Windows clock
const SILENT_MS = 250; // a free loop has given samples by then
const SLEPT_MS = 10 * 60 * 1000; // the keeper ends a loop held this long: the machine slept
let h = null;
let timer = null;
let rolledAt = 0;
let samples = false; // this runtime's meter has given some (only then does silence say anything)
let last = { maxMs: 0, p99Ms: 0, p50Ms: 0, meanMs: 0, windowMs: 0, at: 0 };

const ms = (ns) => Math.max(0, Math.round((ns / 1e6) * 10) / 10);
const above = (ns, floorNs) => ms(Math.max(0, ns - floorNs));
const floorOf = () => (h.min > 0 && h.min < 1e15 ? Math.min(h.min, QUIET_MS * 1e6) : 0);
const silent = () => {
  const open = Math.round(performance.now() - rolledAt);
  return samples && h.count === 0 && open > SILENT_MS && open < SLEPT_MS ? open : 0;
};

const roll = () => {
  if (!h) return;
  const floor = floorOf();
  last = { maxMs: Math.max(above(h.max, floor), silent()), p99Ms: above(h.percentile(99), floor), p50Ms: above(h.percentile(50), floor), meanMs: above(h.mean || 0, floor), windowMs: WINDOW_MS, at: Date.now() };
  if (h.count > 0) samples = true;
  h.reset();
  rolledAt = performance.now();
};

const start = () => {
  if (h) return;
  try {
    h = monitorEventLoopDelay({ resolution: 20 });
    h.enable();
  } catch {
    h = null;
    return;
  }
  rolledAt = performance.now();
  timer = setInterval(roll, WINDOW_MS);
  timer.unref?.();
};

const stop = () => {
  if (timer) clearInterval(timer);
  timer = null;
  try { if (h) h.disable(); } catch {}
  h = null;
};

// The last finished window, and the one in progress (whichever is worse is
// what a prober should judge: a long block shows up in "now" first).
const read = () => {
  let now = 0;
  try { if (h) now = Math.max(h.max > 0 ? above(h.max, floorOf()) : 0, silent()); } catch {}
  return { maxMs: Math.max(last.maxMs, now), p99Ms: last.p99Ms, meanMs: last.meanMs, windowMs: WINDOW_MS };
};
// …plus the median, for the admin's metrics (/healthz keeps its four numbers:
// the keeper and outside monitors read exactly those).
const detail = () => ({ ...read(), p50Ms: last.p50Ms });

module.exports = { start, stop, read, detail, _roll: roll };
