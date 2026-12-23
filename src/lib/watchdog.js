// Watchdog + self-heal. Every 20 s it looks at the process (memory and what it is
// made of, event-loop lag, live ffmpeg children), keeps a short history, and acts in
// steps. The lines follow the machine (lib/memlimits.js), and a person watching
// always counts for more than a large number:
//
//   soft heal     memory over softRss, or the loop sluggish: drop the caches that can be
//                 rebuilt, collect garbage. Costs nobody anything.
//   quiet restart memory has stayed over restRss: restart once nobody has been watching
//                 for ten minutes, at most twice a day.
//   hard heal     the machine itself is at risk (memory over hardRss, V8's own heap nearly
//                 full, or the machine almost out of memory because of this process), or
//                 the event loop stuck: restart now.
//
// A restart is a clean exit (lib/shutdown.js) with the code that means "the watchdog
// is restarting me"; whatever supervises the server (lib/supervisor.js) starts it
// again. Bare `node server.js` logs the verdict and keeps running, since nothing
// would bring it back.
//
// A loop that is stuck OUTRIGHT cannot run this file's timer either: that case is
// the keeper's, which probes /healthz from outside (lib/keeper.js).
//
// What memory was, every ten minutes for a week, and every restart with its reason,
// is kept in data/watchdog.json, which outlives the restart.
const os = require("os");

const EVERY_MS = 20000;
const HISTORY = 180; // an hour at 20s
const SOFT_LAG_MS = 1500;
const HARD_LAG_MS = 6000;
const SOFT_COOLDOWN_MS = 5 * 60 * 1000;
const SOFT_REST_MS = 60 * 60 * 1000; // when tidying frees nothing, no need to try every five minutes
const RESTART_GAP_MS = 15 * 60 * 1000; // between two restarts that could not wait
const QUIET_GAP_MS = 12 * 3600 * 1000; // between two at a quiet moment
const QUIET_FOR_MS = 10 * 60 * 1000; // nobody watching for this long
const OVER_FOR_MS = 30 * 60 * 1000; // memory over the line for this long (not a peak)
const RECORD_MS = 10 * 60 * 1000;
const RECORD_MAX = 1008; // a week
const RESTARTS_MAX = 60;
const MB = 1048576;

const history = []; // {at, rss, heapUsed, heapTotal, external, lagMs, ffmpeg}
const events = []; // {at, kind, detail}
let lastSoftAt = 0;
let softGap = SOFT_COOLDOWN_MS;
let dangerStrikes = 0;
let lagStrikes = 0;
let overSince = 0; // memory over restRss since
let quietSince = 0; // nobody watching since
let waiting = null; // why a restart is waiting for a quiet moment
let softHooks = []; // () => string | void — registered by modules with caches
let timer = null;

const supervisor = require("./supervisor");
const memlimits = require("./memlimits");
const supervisedBy = () => supervisor.detect();

// (tests hand in their own machine)
const deps = {
  now: () => Date.now(),
  memory: () => process.memoryUsage(),
  cpus: () => os.cpus(),
  heapLimit: () => require("v8").getHeapStatistics().heap_size_limit,
  available: () => require("./resources").memAvailable(),
  limits: () => memlimits.limits(),
  busyWhy: () => require("./audience").busyWhy(),
  supervised: supervisedBy,
  shutdown: (o) => require("./shutdown").run(o),
};

const mb = (b) => Math.round(b / MB);
// "1290 MB (JavaScript 380 of 430, buffers 45, the rest 815)"
const madeOf = (m) => {
  const native = Math.max(0, m.rss - m.heapTotal - m.external);
  return `${mb(m.rss)} MB (JavaScript ${mb(m.heapUsed)} of ${mb(m.heapTotal)}, buffers ${mb(m.external)}, the rest ${mb(native)})`;
};

const note = (kind, detail) => {
  events.push({ at: deps.now(), kind, detail });
  if (events.length > 60) events.shift();
  console.log(`[watchdog] ${kind}${detail ? ` — ${detail}` : ""}`);
};

// Modules hand in what they can drop under pressure (jit tables, kept
// answers, rows read back from the cache database…). Each returns a short note.
const onSoftHeal = (fn) => softHooks.push(fn);

// What the spawners say they're running — true on every platform — plus
// whatever /proc can add on Linux (probes, offline prepares).
const ffmpegCount = () => {
  let n = 0;
  try { n += require("../media/jit").liveCount(); } catch {}
  try { n += require("../media/remux").liveCount(); } catch {}
  if (process.platform !== "linux") return n;
  let procN = 0;
  try {
    // cheap and portable enough: count children by command name on Linux
    const fs = require("fs");
    if (process.platform === "linux") {
      for (const pid of fs.readdirSync("/proc")) {
        if (!/^\d+$/.test(pid)) continue;
        try {
          const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
          const m = st.match(/^\d+ \((.*?)\) \S \d+ /);
          if (m && /ffmpeg/i.test(m[1]) && st.split(") ")[1].split(" ")[1] === String(process.pid)) procN++;
        } catch {}
      }
    }
  } catch {}
  return Math.max(n, procN);
};

// The server is legitimately busy while it enriches (synchronous probes) or
// fingerprints intros — lag then is work, not a fault.
const busyWithWork = () => {
  try { if (require("../media/scanner").isEnriching()) return true; } catch {}
  try { if (require("../media/introdetect").busy()) return true; } catch {}
  return false;
};

// ---------------------------------------------- what outlives a restart
const restartStore = () => {
  try {
    const path = require("path");
    const config = require("../config");
    const { JsonStore } = require("./jsonstore");
    const s = new JsonStore(path.join(config.DATA_DIR, "watchdog.json"), { lastRestartAt: 0 });
    if (!Array.isArray(s.data.memory)) s.data.memory = [];
    if (!Array.isArray(s.data.restarts)) s.data.restarts = [];
    return s;
  } catch {
    return null;
  }
};
let rstore = null;
const store = () => rstore || (rstore = restartStore());

let recordedAt = 0;
const record = (now, m, why) => {
  if (now - recordedAt < RECORD_MS) return;
  recordedAt = now;
  const s = store();
  if (!s) return;
  // [minutes since 1970, rss, JS used, JS total, buffers, up (min), watched?]
  s.data.memory.push([Math.round(now / 60000), mb(m.rss), mb(m.heapUsed), mb(m.heapTotal), mb(m.external), Math.round(process.uptime() / 60), why ? 1 : 0]);
  if (s.data.memory.length > RECORD_MAX) s.data.memory.splice(0, s.data.memory.length - RECORD_MAX);
  s.save({ within: 60 * 1000 });
};

const softHeal = (why) => {
  lastSoftAt = deps.now();
  const before = deps.memory();
  const notes = [];
  for (const fn of softHooks) {
    try {
      const r = fn();
      if (r) notes.push(String(r));
    } catch (e) {
      notes.push(`hook failed: ${e.message}`);
    }
  }
  // a full collection is a pause of a few tenths of a second: only when the
  // JavaScript heap is what is large
  if (before.heapTotal > 256 * MB) {
    try { const ms = require("./memnudge").collect(); if (ms != null) notes.push(`garbage collected in ${ms} ms`); } catch {}
  }
  const after = deps.memory();
  // tidying that frees next to nothing is not worth repeating every five minutes
  softGap = before.rss - after.rss < before.rss * 0.05 ? Math.min(SOFT_REST_MS, softGap * 2) : SOFT_COOLDOWN_MS;
  note("soft heal", `${why} · ${notes.join(", ") || "nothing to drop"} · now ${madeOf(after)}`);
};

// gap: how long ago the last one must have been. Returns true when it restarts.
const restart = (why, { gap = RESTART_GAP_MS, quiet = false } = {}) => {
  dangerStrikes = 0;
  lagStrikes = 0;
  if (!deps.supervised()) {
    note("hard heal skipped", `${why} — not supervised, nothing would restart the server`);
    return false;
  }
  const s = store();
  const last = s ? s.data.lastRestartAt || 0 : 0;
  const now = deps.now();
  if (now - last < gap) {
    if (!quiet) note("restart loop suspected", `${why} — restarted ${Math.round((now - last) / 60000)} min ago, not again yet`);
    return false;
  }
  if (s) {
    s.data.lastRestartAt = now;
    s.data.restarts.push({ at: now, why, quiet, up: Math.round(process.uptime()) });
    if (s.data.restarts.length > RESTARTS_MAX) s.data.restarts.splice(0, s.data.restarts.length - RESTARTS_MAX);
    s.flush();
  }
  note("restarting", why);
  // flush now; the shutdown sequence flushes again at the very end
  try { require("./jsonstore").flushAll(); } catch {}
  // (the shutdown sequence tells every connected device; a player that is
  // playing carries on from what it has loaded and says nothing)
  const { shutdown } = deps;
  setTimeout(() => {
    Promise.resolve(shutdown({ reason: `watchdog: ${why}`, code: supervisor.EXIT.HEAL, notice: "restart" })).catch(() => process.exit(supervisor.EXIT.HEAL));
  }, 300);
  return true;
};
const hardHeal = (why) => restart(why);

let lagProbeAt = 0;
let lagMs = 0;
const probeLag = () => {
  lagProbeAt = Date.now();
  setTimeout(() => { lagMs = Math.max(0, Date.now() - lagProbeAt - 500); }, 500).unref?.();
};

// How busy the computer was over the last round, 0 to 100: every program on it, the
// encoders first (this process's own share says nothing about those).
let cpuSeen = null;
let cpuPercent = null;
const lookAtCpu = () => {
  let busy = 0;
  let all = 0;
  for (const { times: t } of deps.cpus()) {
    const b = t.user + t.nice + t.sys + t.irq;
    busy += b;
    all += b + t.idle;
  }
  if (cpuSeen && all > cpuSeen.all) cpuPercent = Math.round((100 * (busy - cpuSeen.busy)) / (all - cpuSeen.all));
  cpuSeen = { busy, all };
};

// Is the machine itself at risk because of this process? -> why, or null.
const danger = (m, l) => {
  if (m.rss > l.hardRss) return `memory ${madeOf(m)}, over ${mb(l.hardRss)} MB`;
  let heapLimit = 0;
  try { heapLimit = deps.heapLimit(); } catch {}
  if (heapLimit && m.heapUsed > heapLimit * 0.9) return `the JavaScript heap is nearly full (${mb(m.heapUsed)} of ${mb(heapLimit)} MB)`;
  let free = null;
  try { free = deps.available(); } catch {}
  // (only when this process is a good part of it: restarting Aurora does not
  // help a machine that something else has filled)
  if (free != null && free < Math.max(150 * MB, l.total * 0.03) && m.rss > l.softRss) return `the machine has ${mb(free)} MB of memory left, Aurora holds ${madeOf(m)}`;
  return null;
};

const tick = () => {
  const now = deps.now();
  const m = deps.memory();
  const l = deps.limits();
  const lagNow = lagMs;
  history.push({ at: now, rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external, lagMs: lagNow, ffmpeg: ffmpegCount() });
  if (history.length > HISTORY) history.shift();
  lookAtCpu();
  lagMs = 0; // each strike must come from its own probe
  probeLag();

  let busy = null;
  try { busy = deps.busyWhy(); } catch {}
  if (busy) quietSince = 0;
  else if (!quietSince) quietSince = now;
  record(now, m, busy);

  // memory at risk is acted on whatever else is going on
  const risk = danger(m, l);
  if (risk) dangerStrikes++; else dangerStrikes = 0;
  if (dangerStrikes === 1) softHeal(risk);
  if (dangerStrikes >= 3) { hardHeal(risk); return; }

  // busy with real work (probes, fingerprints): note the lag, judge nothing
  const working = busyWithWork();
  if (!working && lagNow > HARD_LAG_MS) lagStrikes++; else lagStrikes = 0;
  if (lagStrikes >= 3) { hardHeal(`event loop stuck (${lagNow} ms lag, 3 checks)`); return; }

  const sluggish = !working && lagNow > SOFT_LAG_MS;
  if ((m.rss > l.softRss || sluggish) && now - lastSoftAt > (sluggish ? SOFT_COOLDOWN_MS : softGap)) {
    softHeal(m.rss > l.softRss ? `memory ${madeOf(m)}` : `loop lag ${lagNow} ms`);
  }
  if (m.rss <= l.softRss) softGap = SOFT_COOLDOWN_MS;

  if (m.rss <= l.restRss) { overSince = 0; waiting = null; return; }
  if (!overSince) overSince = now;
  if (now - overSince < OVER_FOR_MS || !deps.supervised()) return;
  const why = `memory has stayed over ${mb(l.restRss)} MB: ${madeOf(m)}`;
  if (busy || now - quietSince < QUIET_FOR_MS) {
    if (!waiting) note("restart waits for a quiet moment", why);
    waiting = why;
    return;
  }
  if (restart(`${why}; nobody is watching`, { gap: QUIET_GAP_MS, quiet: true })) waiting = null;
};

const start = () => {
  if (timer) return;
  const l = deps.limits();
  probeLag();
  timer = setInterval(tick, EVERY_MS);
  timer.unref?.();
  note("armed", `tidy up over ${mb(l.softRss)} MB or ${SOFT_LAG_MS} ms lag; restart at a quiet moment over ${mb(l.restRss)} MB, at once over ${mb(l.hardRss)} MB (this ${l.container ? "container" : "machine"} has ${mb(l.total)} MB)${supervisedBy() ? `, supervised by ${supervisedBy()}` : " — not supervised: log only"}`);
};

const status = () => {
  const m = deps.memory();
  const l = deps.limits();
  const s = rstore;
  return {
    now: { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external, native: Math.max(0, m.rss - m.heapTotal - m.external), lagMs, ffmpeg: ffmpegCount(), cpuPercent, uptimeSec: Math.floor(process.uptime()), load: os.loadavg() },
    thresholds: { softRss: l.softRss, restRss: l.restRss, hardRss: l.hardRss, total: l.total, softLagMs: SOFT_LAG_MS, hardLagMs: HARD_LAG_MS },
    waiting, // a restart that waits until nobody is watching, and why
    pm2: !!supervisedBy(), // the name the admin page has always read: "something restarts it"
    supervisor: (() => {
      let boots = [];
      try { boots = require("./health").status().boots || []; } catch {}
      return supervisor.info({ boots });
    })(),
    lastSoftAt: lastSoftAt || null,
    history: history.slice(-90),
    events: events.slice(-20),
    // the week, by the hour: [minute, rss, JS used, JS total, buffers (MB), up (min), watched]
    week: s ? s.data.memory.filter((_, i, a) => (a.length - 1 - i) % 6 === 0) : [],
    restarts: s ? s.data.restarts.slice(-20) : [],
  };
};

const _reset = () => {
  history.length = 0; events.length = 0;
  lastSoftAt = 0; softGap = SOFT_COOLDOWN_MS; dangerStrikes = 0; lagStrikes = 0; overSince = 0; quietSince = 0; waiting = null; recordedAt = 0; lagMs = 0; cpuSeen = cpuPercent = null;
};

module.exports = { start, status, softHeal, hardHeal, onSoftHeal, _internals: { tick, history, events, deps, _reset, setStore: (s) => { rstore = s; }, setLag: (ms) => { lagMs = ms; } } };
