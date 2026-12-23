// How much memory this process may use on THIS machine, for the watchdog, the
// supervisor's own limit (ecosystem.config.js) and the admin page. The lines follow
// the machine: a fixed 1300 MB restarted a 16 GB server several times a day for
// nothing, cutting off everyone who was watching.
//
//              what happens there                          2 GB   4 GB   8 GB  16 GB
//   softRss    drop what can be rebuilt                     0.7    0.9    0.9    1.2
//   restRss    restart at the next QUIET moment             1.0    1.4    1.4    2.5
//   hardRss    the machine itself is at risk: restart now   1.3    2.2    3.2    6.2
//
// "The machine" is its memory, or the container's (cgroup) limit when that is smaller.
"use strict";
const fs = require("fs");
const os = require("os");

const MB = 1048576;

const file = (p) => fs.readFileSync(p, "utf8");
// The cgroup's own limit (a container, a systemd unit with MemoryMax=) and the folder that
// states it, or null. v2: memory.max in our group; v1: memory.limit_in_bytes.
const cgroup = (read = file) => {
  if (process.platform !== "linux") return null;
  const num = (p) => {
    try {
      const v = Number(read(p).trim());
      return Number.isFinite(v) && v > 0 && v < 2 ** 60 ? v : null; // ("max", or v1's huge "none")
    } catch { return null; }
  };
  let best = null;
  const take = (dir, f) => { const v = num(`${dir}/${f}`); if (v != null && (best == null || v < best.limit)) best = { limit: v, dir }; };
  try {
    const line = read("/proc/self/cgroup").split("\n").find((l) => l.startsWith("0::"));
    // ours and every group above it: the smallest one counts
    let p = line ? line.slice(3).trim() : "/";
    for (let i = 0; i < 12; i++) {
      take(`/sys/fs/cgroup${p === "/" ? "" : p}`, "memory.max");
      if (p === "/" || !p) break;
      p = p.replace(/\/[^/]*$/, "") || "/";
    }
  } catch {}
  take("/sys/fs/cgroup/memory", "memory.limit_in_bytes");
  return best;
};
const cgroupLimit = (read) => { const g = cgroup(read); return g && g.limit; };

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

// What is free of it now (os.freemem() is the whole machine's, in a container too): the limit less
// what the group holds. The pages of films just read are not counted: the kernel gives them up.
const free = () => {
  const machine = os.freemem();
  const g = limits().container ? cgroup() : null;
  if (!g) return machine;
  const text = (f) => { try { return file(`${g.dir}/${f}`); } catch { return ""; } };
  const held = Number(text("memory.current") || text("memory.usage_in_bytes"));
  const stat = text("memory.stat");
  const pages = (k) => Number((new RegExp(`^${k} (\\d+)`, "m").exec(stat) || [])[1] || 0);
  return Math.max(0, Math.min(machine, g.limit - held + pages("active_file") + pages("inactive_file")));
};

// pm2's max_memory_restart (ecosystem.config.js, the only one who asks): above the watchdog's own last
// line, so pm2, which kills without asking who is watching, acts only when the watchdog cannot.
const supervisorLimit = () => `${Math.round((limits().hardRss * 1.2) / MB)}M`;

// ------------------------------------------------------------- the allocator
// On Linux, glibc gives every thread its own pool of memory ("arena", up to eight
// per core) that keeps what was freed in it, and Aurora has some 45 threads. Two
// arenas, and large blocks given back at once, hold the same traffic in half the
// memory (600 MB instead of 1025). glibc reads these ONCE, when the process starts,
// so whatever starts the server must set them: the keeper, ecosystem.config.js,
// deploy/linux/aurora.service. Harmless elsewhere.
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

module.exports = { limits, limitsFor, free, cgroupLimit, supervisorLimit, MALLOC_ENV, mallocEnv, mallocMissing, _reset: () => { kept = null; glibc = null; } };
