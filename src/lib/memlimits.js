// How much memory this process may use on THIS machine — for the watchdog
// (lib/watchdog.js), the supervisor's own limit (ecosystem.config.js) and the
// admin page.
//
// The lines used to be fixed: tidy up at 1000 MB, restart at 1300 MB. On a
// 16 GB server with 14 GB free that restarted Aurora up to seven times a day
// for nothing, and every restart cut off everyone who was watching
// (2026-12-22). They follow the machine now:
//
//              what happens there                          2 GB   4 GB   8 GB  16 GB
//   softRss    drop what can be rebuilt                     0.7    0.9    0.9    1.2
//   restRss    restart at the next QUIET moment             1.0    1.4    1.4    2.5
//   hardRss    the machine itself is at risk: restart now   1.3    2.2    3.2    6.2
//
// "The machine" is its memory, or the container's (cgroup) limit when that is
// smaller. Nothing here is asked for on a request path.
"use strict";
const fs = require("fs");
const os = require("os");

const MB = 1048576;

// The cgroup's own limit (a container, a systemd unit with MemoryMax=), or
// null. v2: memory.max in our group; v1: memory.limit_in_bytes.
const cgroupLimit = (read = (p) => fs.readFileSync(p, "utf8")) => {
  if (process.platform !== "linux") return null;
  const num = (p) => {
    try {
      const v = Number(read(p).trim());
      return Number.isFinite(v) && v > 0 && v < 2 ** 60 ? v : null; // ("max", or v1's huge "none")
    } catch { return null; }
  };
  let best = null;
  const take = (v) => { if (v != null && (best == null || v < best)) best = v; };
  try {
    const line = read("/proc/self/cgroup").split("\n").find((l) => l.startsWith("0::"));
    // ours and every group above it: the smallest one counts
    let p = line ? line.slice(3).trim() : "/";
    for (let i = 0; i < 12; i++) {
      take(num(`/sys/fs/cgroup${p === "/" ? "" : p}/memory.max`));
      if (p === "/" || !p) break;
      p = p.replace(/\/[^/]*$/, "") || "/";
    }
  } catch {}
  take(num("/sys/fs/cgroup/memory/memory.limit_in_bytes"));
  return best;
};

const between = (lo, v, hi) => Math.min(hi, Math.max(lo, v));

// The three lines for a machine with `total` bytes.
const limitsFor = (total) => ({
  total,
  softRss: Math.round(Math.min(total * 0.35, between(900 * MB, total * 0.08, 2048 * MB))),
  restRss: Math.round(Math.min(total * 0.5, between(1400 * MB, total * 0.16, 4096 * MB))),
  hardRss: Math.round(Math.min(total * 0.65, between(2200 * MB, total * 0.4, 8192 * MB))),
});

let kept = null;
const limits = () => {
  if (!kept) {
    const cg = cgroupLimit();
    const machine = os.totalmem();
    kept = { ...limitsFor(cg != null ? Math.min(cg, machine) : machine), container: cg != null && cg < machine };
  }
  return kept;
};

// pm2's max_memory_restart: above the watchdog's own last line, so pm2 (which
// kills without asking who is watching) only acts when the watchdog cannot.
const supervisorLimit = () => `${Math.round((limits().hardRss * 1.2) / MB)}M`;

// ------------------------------------------------------------- the allocator
// On Linux, glibc gives every thread its own pool of memory ("arena", up to
// eight per core) and each keeps what was freed in it for itself. Aurora has
// some 45 threads — 16 for files and compression, SQLite's, V8's own — and
// on the production server they sat on 390 MB of nothing. Two arenas, and
// large blocks given back at once, hold the same traffic in half the memory
// (1025 MB became 600 after the same quarter hour). glibc reads these ONCE, when the
// process starts, so whatever starts the server must set them: the keeper
// and ecosystem.config.js do, deploy/linux/aurora.service carries them.
// Harmless elsewhere (musl, Windows and macOS do not read them).
const MALLOC_ENV = {
  MALLOC_ARENA_MAX: "2",
  MALLOC_MMAP_THRESHOLD_: "131072",
  MALLOC_TRIM_THRESHOLD_: "131072",
};
// those not already chosen by whoever set up the machine
const mallocEnv = (env = process.env) => Object.fromEntries(Object.entries(MALLOC_ENV).filter(([k]) => env[k] == null || env[k] === ""));
// Is this process running without them? (Linux with glibc only; another
// allocator loaded in its place needs none of it.)
let glibc = null;
const mallocMissing = (env = process.env, read = (p) => fs.readFileSync(p, "utf8")) => {
  if (process.platform !== "linux" || env.MALLOC_ARENA_MAX) return false;
  if (glibc == null) {
    try { const maps = read("/proc/self/maps"); glibc = /\/libc[.-][^\n]*so/.test(maps) && !/ld-musl|jemalloc|mimalloc|tcmalloc/.test(maps); } catch { glibc = false; }
  }
  return glibc;
};

module.exports = { limits, limitsFor, cgroupLimit, supervisorLimit, MALLOC_ENV, mallocEnv, mallocMissing, _reset: () => { kept = null; glibc = null; } };
