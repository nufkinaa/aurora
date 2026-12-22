// The LOW-POWER profile for small boxes: background work that only makes things a
// little better takes the memory and CPU the viewers need there. config.json:
//
//   "powerProfile": "auto"     (the default) low when any of these holds:
//                                - 4 CPU threads or fewer that this process may use
//                                - 6 GB of memory or less (the machine's or the
//                                  container's limit)
//                                - a JavaScript heap limit under 1 GB
//                   "low"      always low
//                   "normal"   never low
//
// What "low" changes (each module asks pick(normal, low)):
//   - ONE heavy background decode at a time (media/cpuwork.js; on any machine of 8
//     threads or fewer, too)
//   - the recommender scores at most 2,000 titles + the household's own
//   - the search suggests from 2,000 well-known titles, not 5,000
//   - the healer's round every 3 minutes instead of every minute
//   - the library rescan every 20 minutes instead of 10, unless config.json sets
//     "scanIntervalMinutes"
// Nothing else a person sees changes, and nothing stored does. status() says which and why.
"use strict";
const os = require("os");
const v8 = require("v8");

const LOW_MAX_THREADS = 4;
const LOW_MAX_MEMORY = 6 * 1024 * 1024 * 1024;
const LOW_MAX_HEAP = 1024 * 1024 * 1024;
const GB = 1024 * 1024 * 1024;

// lib/cpucount.js: the one count that the encoder budget, the ladder and cpuwork take too
const threads = () => {
  try { return require("./cpucount").count(); } catch {}
  try { return typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length; } catch { return 1; }
};
// the machine's memory, or the container's limit when that is lower
const memory = () => {
  let m = os.totalmem();
  try {
    const c = typeof process.constrainedMemory === "function" ? process.constrainedMemory() : 0;
    if (c > 0 && c < m) m = c;
  } catch {}
  return m;
};
const heapLimit = () => {
  try { return v8.getHeapStatistics().heap_size_limit; } catch { return Infinity; }
};
const machine = () => ({ threads: threads(), memory: memory(), heap: heapLimit() });

const gb = (b) => Math.round((b / GB) * 10) / 10;

// "low" | "normal", and why — from the setting and the machine
const decide = (setting = "auto", m = machine()) => {
  const s = String(setting || "auto").toLowerCase();
  if (s === "low") return { profile: "low", why: 'set to "low" in config.json' };
  if (s === "normal") return { profile: "normal", why: 'set to "normal" in config.json' };
  const small = [];
  if (m.threads <= LOW_MAX_THREADS) small.push(`${m.threads} CPU thread${m.threads === 1 ? "" : "s"}`);
  if (m.memory <= LOW_MAX_MEMORY) small.push(`${gb(m.memory)} GB of memory`);
  if (m.heap != null && m.heap < LOW_MAX_HEAP) small.push(`a ${Math.round(m.heap / 1048576)} MB JavaScript heap`);
  if (small.length) return { profile: "low", why: `automatic: ${small.join(", ")}` };
  return { profile: "normal", why: `automatic: ${m.threads} CPU threads, ${gb(m.memory)} GB of memory` };
};

let decided = null;
const current = () => {
  if (!decided) {
    let setting = "auto";
    try { setting = require("../config").POWER_PROFILE || "auto"; } catch {}
    const m = machine();
    decided = { ...decide(setting, m), setting, threads: m.threads, memoryGb: gb(m.memory), heapMb: Number.isFinite(m.heap) ? Math.round(m.heap / 1048576) : null, platform: process.platform, node: process.version };
  }
  return decided;
};
const low = () => current().profile === "low";
const pick = (normal, lowValue) => (low() ? lowValue : normal);
const status = () => ({ ...current() });

module.exports = { low, pick, status, decide, machine, _reset: () => { decided = null; } };
