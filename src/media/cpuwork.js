// Who is using the CPU for whom: viewers first, everything else behind them.
//
// A VIEWER encode is somebody watching right now (jit.js, remux.js, a torrent
// transcode); it only registers itself (viewer.track). BACKGROUND work is everything
// nobody is waiting on this second: copies, intro and credits detection, OCR,
// calibrations.
//
// THE RULES for background work
//   - it runs at the LOWEST priority the OS has (Windows: the idle class;
//     Linux/macOS: nice 19, and the idle I/O class where `ionice` exists), one
//     step under the viewers' encoders;
//   - it is capped in threads (background.threads(): half the machine) and
//     counted against a small budget (BUDGET units, WEIGHTS);
//   - it does not START while a viewer encode is running, nor for QUIET_MS
//     after the last one ended (background.gate hands out the places);
//   - a running background ENCODE is PAUSED when a viewer encode starts, where
//     the OS can (SIGSTOP / SIGCONT); on Windows the idle class yields;
//   - when the viewers' encoders fall behind real time all the same
//     (encbudget.js watches), the newest background job is SHED: stopped and
//     put back in its queue (background.shedNewest).
//
// A viewer encoder whose viewer has GONE (viewer.track's `idle`) is still running,
// but it is nobody's: viewer.load() leaves it out of what an admission counts, and
// viewer.reclaim() stops it when another viewer's encode is let in.
//
// SPECULATIVE work is a start made ready before anybody pressed Play (jit.js
// warmSegment). No admission counts it, it is stopped the moment ANY viewer encode
// registers and shed before any background job, and background work is not held back
// for it. When its viewer comes, its owner takes it out of here and registers it as
// viewer work.
//
// Everything that touches the OS is a replaceable dependency (deps).
"use strict";
const os = require("os");
const { execFile } = require("child_process");
// asked for once, not per call (lib/lazy.js): budget() runs on every drain, and a
// require() inside a function cost 1.6 s of a loaded box's three minutes
const lazy = require("../lib/lazy");
const powerLib = lazy(require, "../lib/power");
const childrenLib = lazy(require, "../lib/children");
const cpucountLib = lazy(require, "../lib/cpucount");

const QUIET_MS = 20 * 1000; // no viewer encode for this long = the coast is clear
const BUDGET = 2; // background units that may run together (on a big machine — budget() below)
// On a machine of SMALL_THREADS CPU threads or fewer, or with the low-power profile on
// (lib/power.js), ONE unit: on a four-core box two heavy decodes at once take both free
// cores from whatever a viewer's request needs.
const SMALL_THREADS = 8;
const budget = () => (deps.low() || deps.cpus() <= SMALL_THREADS ? 1 : BUDGET);
// why the budget is what it is (the admin's health page)
const budgetWhy = () => (deps.low() ? "the low-power profile" : deps.cpus() <= SMALL_THREADS ? `${deps.cpus()} CPU threads (${SMALL_THREADS} or fewer: one heavy decode at a time)` : `${deps.cpus()} CPU threads`);
// sublang: subtitle language / alignment (media/sublang.js); credits: the credits
// picture (creditscv.js); speech: a film's speech timeline (media/speech.js);
// sprites: the progress bar's pictures (media/scrubsprites.js). One ffmpeg read
// each.
const WEIGHTS = { encode: 2, ocr: 1, intro: 1, credits: 1, sublang: 1, speech: 1, sprites: 1, light: 0 };

const deps = {
  setPriority: (pid, prio) => os.setPriority(pid, prio),
  kill: (child, sig) => child.kill(sig),
  platform: process.platform,
  // (the CPUs this process may use: affinity, cpuset, cgroup quota — lib/cpucount.js,
  // the one count every budget takes: encbudget, the ladder, this)
  cpus: () => cpucountLib().count(),
  low: () => { try { return powerLib().low(); } catch { return false; } },
  now: () => Date.now(),
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
  clearTimeout: (t) => clearTimeout(t),
  ionice: (pid) => {
    // the idle I/O class, where the tool exists (util-linux); never an error
    try { execFile("ionice", ["-c", "3", "-p", String(pid)], { timeout: 3000 }, () => {}); } catch {}
  },
};

const PRIORITY = {
  // below normal where a priority can be raised again, else normal (lib/prio.js)
  get viewer() { return require("../lib/prio").viewer(); },
  background: os.constants.priority.PRIORITY_LOW, // 19: nice 19 / the Windows idle class
};

// ------------------------------------------------------------- viewer work

const viewers = new Map(); // token -> { kind, label, cost, memMb, since, speed }
let lastViewerEndedAt = 0;
let viewerSeq = 0;

const whenGone = (child, fn) => {
  let done = false;
  const once = () => { if (!done) { done = true; fn(); } };
  if (child && typeof child.once === "function") { child.once("exit", once); child.once("error", once); }
  return once;
};

const viewer = {
  // Register a viewer-facing encoder until its process is gone. Returns the
  // entry ({ id, release, … }); `meta`: { kind, label, cost, memMb }.
  track(child, meta = {}) {
    const id = ++viewerSeq;
    const entry = {
      id, kind: meta.kind || "encode", label: meta.label || "", cost: meta.cost || 1, memMb: meta.memMb || 0, since: deps.now(), pid: child && child.pid, release: null,
      // which encoder, and why that one (the admin page says so beside it)
      encoder: meta.encoder || null, why: meta.why || null,
      // `idle()`: its viewer has gone (it is still running); `reclaim()`: stop it
      idle: typeof meta.idle === "function" ? meta.idle : null,
      reclaim: typeof meta.reclaim === "function" ? meta.reclaim : null,
    };
    // a viewer is being encoded for: nothing speculative runs beside it
    speculative.shedAll("a viewer's encoder started");
    viewers.set(id, entry);
    entry.release = whenGone(child, () => {
      if (!viewers.delete(id)) return;
      lastViewerEndedAt = deps.now();
      background._viewersChanged();
    });
    background._viewersChanged();
    return entry;
  },
  // A short job a person is waiting on that is nobody's stream, their own offline
  // repackaging (offline.js): at the viewers' CPU priority, without counting as a
  // viewer. At the idle class it gets no CPU at all while somebody's stream is being
  // encoded on every core.
  level(child) {
    if (child && child.pid) { try { deps.setPriority(child.pid, PRIORITY.viewer); } catch {} }
    return child;
  },
  count: () => viewers.size,
  busy: () => viewers.size > 0,
  list: () => [...viewers.values()].map(({ release, idle, reclaim, ...v }) => ({ ...v, idle: isIdle({ idle }) })),
  // Has no viewer encode been running for the quiet period?
  quiet: (now = deps.now()) => viewers.size === 0 && now - lastViewerEndedAt >= QUIET_MS,
  // what is being encoded for viewers, in the budget's units (encbudget.js);
  // `only`: a filter on the entries
  cost: (only = null) => { let c = 0; for (const v of viewers.values()) if (!only || only(v)) c += v.cost; return c; },
  memMb: () => { let m = 0; for (const v of viewers.values()) m += v.memMb; return m; },
  // What an admission counts: the same, less the encoders whose viewer has
  // gone (see track's `idle`) — they are stopped when the room is wanted.
  load: (only = null) => { let c = 0; for (const v of viewers.values()) if (!isIdle(v) && (!only || only(v))) c += v.cost; return c; },
  // Another viewer's encode was let in: stop the ones whose viewer has gone.
  // Returns how many were asked to stop.
  reclaim: () => {
    let n = 0;
    for (const v of [...viewers.values()]) {
      if (!isIdle(v) || !v.reclaim) continue;
      try { v.reclaim(); n++; } catch {}
    }
    return n;
  },
};
const isIdle = (v) => { try { return !!(v.idle && v.idle()); } catch { return false; } };

// -------------------------------------------------------- speculative work

const specs = new Map(); // id -> { kind, label, cost, memMb, since, pid, onShed }
let specSeq = 0;
const speculative = {
  // Register a speculative process until it is gone, shed, or released by its owner
  // (who then registers it as viewer work). Returns { id, release }. meta: { kind,
  // label, cost, memMb, onShed(why) }; onShed stops it.
  track(child, meta = {}) {
    const id = ++specSeq;
    specs.set(id, { id, kind: meta.kind || "warm-up", label: meta.label || "", cost: meta.cost || 1, memMb: meta.memMb || 0, since: deps.now(), pid: child && child.pid, onShed: typeof meta.onShed === "function" ? meta.onShed : null });
    const release = () => { specs.delete(id); };
    whenGone(child, release);
    return { id, release };
  },
  count: () => specs.size,
  list: () => [...specs.values()].map(({ onShed, ...s }) => s),
  // Stop every speculative process. Returns how many.
  shedAll(why = "") {
    let n = 0;
    for (const s of [...specs.values()]) {
      specs.delete(s.id);
      stats.specShed++;
      try { if (s.onShed) s.onShed(why); } catch {}
      n++;
    }
    return n;
  },
};

// --------------------------------------------------------- background work

const jobs = new Map(); // id -> { kind, label, weight, child, pausable, paused, since, onShed } — a place in the budget
const waiters = []; // { weight, kind, meta, resolve }
let bgSeq = 0;
let quietTimer = null;
const stats = { started: 0, paused: 0, resumed: 0, shed: 0, heldBack: 0, specShed: 0 };

const used = () => { let u = 0; for (const j of jobs.values()) u += j.weight; return u; };
const weightOf = (kind) => (WEIGHTS[kind] == null ? 1 : WEIGHTS[kind]);

const lower = (child, name = "helper") => {
  if (!child || !child.pid) return child;
  try { childrenLib().track(child, name); } catch {}
  try { deps.setPriority(child.pid, PRIORITY.background); } catch {}
  if (deps.platform === "linux") deps.ionice(child.pid);
  return child;
};

const pause = (j) => {
  if (!j.pausable || j.paused || !j.child) return;
  if (deps.platform === "win32") return; // no such call: the idle class is the yield
  try { deps.kill(j.child, "SIGSTOP"); j.paused = true; stats.paused++; console.log(`[cpu] paused ${j.kind} (${j.label}) — a viewer is being encoded for`); } catch {}
};
const resume = (j) => {
  if (!j.paused || !j.child) return;
  try { deps.kill(j.child, "SIGCONT"); } catch {}
  j.paused = false;
  stats.resumed++;
  console.log(`[cpu] resumed ${j.kind} (${j.label})`);
};

// A place in the budget, from the moment it is granted: { id, attach(child),
// release() }. attach() hands it the process (lowest priority, paused while viewers
// encode when `pausable`, released by itself when the process is gone); release() is
// for a caller that started nothing after all.
const grant = (kind, meta = {}) => {
  const id = ++bgSeq;
  const j = { id, kind, label: meta.label || "", weight: weightOf(kind), child: null, pausable: !!meta.pausable, paused: false, since: deps.now(), onShed: meta.onShed || null };
  jobs.set(id, j);
  stats.started++;
  const release = () => { if (jobs.delete(id)) { background._arm(); drain(); } };
  return {
    id,
    release,
    // paused on purpose right now (a viewer is being encoded for): a stall
    // watchdog does not count this time (media/speech.js)
    paused: () => j.paused,
    attach(child) {
      j.child = child;
      lower(child, kind);
      whenGone(child, release);
      if (viewer.busy()) pause(j); // a viewer encode began between the grant and the start
      return child;
    },
  };
};

// Intro detection (introdetect.js) uses one thread for a few seconds an episode, at
// the lowest priority. On a machine with cores to spare several run side by side, up
// to INTRO_SLOTS (the cores less two), as long as nothing but intro detection is
// running.
const INTRO_SLOTS_MAX = 6;
const introSlots = () => (deps.low() ? 1 : Math.max(1, Math.min(INTRO_SLOTS_MAX, deps.cpus() - 2)));
const fits = (kind, weight) => {
  if (used() === 0 || used() + weight <= budget()) return true;
  if (kind !== "intro") return false;
  let n = 0;
  for (const j of jobs.values()) { if (j.kind !== "intro") return false; n++; }
  return n < introSlots();
};

const drain = () => {
  if (!viewer.quiet()) return;
  for (const j of jobs.values()) resume(j);
  // hand the budget to whoever is waiting, in order
  while (waiters.length) {
    const w = waiters[0];
    if (!fits(w.kind, w.weight)) break;
    waiters.shift();
    w.resolve(grant(w.kind, w.meta));
  }
};

const background = {
  BUDGET, QUIET_MS, budget,
  threads: () => Math.max(1, Math.floor(deps.cpus() / 2)),
  used,
  // May a background job of this kind start right now?
  mayStart(kind = "encode") {
    const w = weightOf(kind);
    if (!viewer.quiet()) return false;
    return fits(kind, w);
  },
  // how many intro detections may run side by side (see fits)
  introSlots,
  // Resolves with a place in the budget (see grant) when one may start: no viewer
  // encode running, none for the quiet period, room in the budget, in the order asked.
  // meta: { label, pausable, onShed }
  gate(kind = "encode", meta = {}) {
    if (!waiters.length && background.mayStart(kind)) return Promise.resolve(grant(kind, meta));
    stats.heldBack++;
    return new Promise((resolve) => {
      waiters.push({ weight: weightOf(kind), kind, meta, resolve });
      background._arm();
    });
  },
  // A small helper process (a placeholder picture, a probe): the lowest
  // priority is all its manners — it is not counted and not held back.
  lower,
  list: () => [...jobs.values()].map((j) => ({ id: j.id, kind: j.kind, label: j.label, weight: j.weight, paused: j.paused, since: j.since, pid: (j.child && j.child.pid) || null })),
  // The viewers' encoders are falling behind: stop the newest background job
  // that can be put back in its queue. Returns its label, or null.
  shedNewest(why = "") {
    // what nobody is waiting for at all goes first
    if (specs.size) {
      const label = [...specs.values()].map((x) => x.label || x.kind).join(", ");
      speculative.shedAll(why);
      return label;
    }
    const cand = [...jobs.values()].filter((j) => typeof j.onShed === "function" && j.child).sort((x, y) => y.since - x.since || y.id - x.id)[0];
    if (!cand) return null;
    stats.shed++;
    console.warn(`[cpu] shedding ${cand.kind} (${cand.label})${why ? ` — ${why}` : ""}; it goes back in its queue`);
    try { if (cand.paused) deps.kill(cand.child, "SIGCONT"); } catch {}
    try { cand.onShed(); } catch {}
    return cand.label || cand.kind;
  },
  _viewersChanged() {
    if (viewer.busy()) {
      if (quietTimer) { deps.clearTimeout(quietTimer); quietTimer = null; }
      for (const j of jobs.values()) pause(j);
    } else {
      background._arm();
    }
  },
  // Look again when the quiet period is over.
  _arm() {
    if (quietTimer || viewer.busy()) return;
    if (!waiters.length && ![...jobs.values()].some((j) => j.paused)) return;
    const wait = Math.max(0, lastViewerEndedAt + QUIET_MS - deps.now());
    quietTimer = deps.setTimeout(() => { quietTimer = null; drain(); background._arm(); }, wait + 5);
  },
};

// For the admin page and the healer: what is running for whom.
const status = () => ({
  viewers: viewer.list(),
  background: background.list(),
  speculative: speculative.list(),
  backgroundBudget: budget(),
  backgroundUsed: used(),
  waiting: waiters.map((w) => w.kind),
  quiet: viewer.quiet(),
  quietMs: QUIET_MS,
  threadsBackground: background.threads(),
  pauses: deps.platform === "win32" ? "priority" : "signal",
  stats: { ...stats },
});

const _reset = () => {
  viewers.clear();
  specs.clear();
  jobs.clear();
  waiters.length = 0;
  lastViewerEndedAt = 0;
  if (quietTimer) { deps.clearTimeout(quietTimer); quietTimer = null; }
  for (const k of Object.keys(stats)) stats[k] = 0;
};

module.exports = { viewer, background, speculative, status, PRIORITY, QUIET_MS, budget, budgetWhy, _internals: { deps, jobs, viewers, waiters, stats, drain, _reset } };
