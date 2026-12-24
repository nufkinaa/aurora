// The healer: every minute a round of named checks over what quietly rots on a
// server that has been up for days, each answering ok / warn / fail with one plain
// sentence. Where a fix is safe it is applied on the spot (a stalled download
// restarted, a dead engine respawned, an overdue scan run) and written down as an
// event. A check flipping to fail, and back, also goes out through lib/notify.js.
// All of it is deterministic. lib/watchdog.js owns memory and event-loop lag; this
// only reads its numbers.
//
// This file keeps the round, the history, the alerts and the first checks. Beside it:
//
//   healer-checks/signatures.js  the errors Aurora knows, and what each means
//   healer-checks/logs.js        known problems, never-seen errors, repeat-offender
//                                files, the hourly trend
//   healer-checks/stats.js       playback, viewers, transcoding, downloads,
//                                memory trend, helper processes left behind
//   healer-checks/system.js      library folders and files, backups, update
//                                state, alert delivery, the clock, data growth
//   healer-checks/clients.js     errors on people's devices
//   healer-checks/repairs.js     the few Actions the healer may press by itself,
//                                behind a circuit breaker ("autoRepair": false
//                                switches them off)
//   healer-checks/ai.js          a model's reading of a never-seen error (default OFF)
//
// A check returns { status, summary, detail?, healed?, findings?, quiet? }. A
// finding is one thing a person should know: { level, title, text, evidence?, did?,
// press?: { action, label }, setting?, ai? }.
const fs = require("fs");
const path = require("path");
const { breathe } = require("./slices");
const util = require("./healer-checks/util");
const repairs = require("./healer-checks/repairs");
const logChecks = require("./healer-checks/logs");
const statChecks = require("./healer-checks/stats");
const sysChecks = require("./healer-checks/system");
const clientChecks = require("./healer-checks/clients"); // errors reported by people's devices

const CHECK_MS = 60 * 1000;
const UPSTREAM_MS = 5 * 60 * 1000; // outside reachability, less often
const AGAIN_MS = 4000; // what gave no answer is asked once more after this long
const HISTORY_MAX = 240; // four hours of rounds
const EVENTS_MAX = 80;
const NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;

// Download stall rules (see the `downloads` check).
const FINDING_STALL_MS = 12 * 60 * 1000; // no torrent details / no first byte
const PROGRESS_STALL_MS = 15 * 60 * 1000; // no progress and no speed
const QUEUE_STUCK_MS = 5 * 60 * 1000; // approved, a slot free all that time, still waiting
const STAGING_ORPHAN_AGE_MS = 60 * 60 * 1000;
// Slow-moving things are measured every few minutes, not every round.
const SLOW_CHECK_MS = 5 * 60 * 1000;
const TEMP_WARN_BYTES = 20 * 1024 ** 3; // temporary files worth a look
const TIGHT_FREE_BYTES = 10 * 1024 ** 3; // below this, temporary files are cleared eagerly
const DATA_FILE_WARN_BYTES = 25 * 1024 ** 2; // a JSON store this big makes every save slow
const ENCODE_SATURATED_MS = 9 * 60 * 1000; // every encode slot busy, round after round, for this long
const OFFLINE_JOB_STUCK_MS = 3 * 3600 * 1000;
const OFFLINE_WAIT_WARN_MS = 30 * 60 * 1000;
const DISK_TREND_MIN_MS = 3 * 3600 * 1000; // history needed before forecasting
const DISK_FORECAST_MS = 48 * 3600 * 1000; // warn when "full" is this close

const state = {
  last: null, // { at, overall, checks: [...] }
  history: [], // { at, overall, fail, warn }
  events: [], // { at, kind, detail }
  notified: new Map(), // check id -> { status, at }
  upstream: null, // cached result of the slow check
  upstreamAt: 0,
  clock: null, // { skews: [ms], at } — server Date headers against this clock, from the upstream check's answers
  slow: {}, // id -> { at, result } for the every-few-minutes checks
  diskTrend: new Map(), // volume key -> [{ at, free }] (hourly, in memory)
  encodeBusySince: 0, // every encode slot has been busy since then
  slotFreeSince: 0, // jobs are waiting and a slot has been free since then
  timer: null,
};

const note = (kind, detail) => {
  state.events.push({ at: Date.now(), kind, detail });
  if (state.events.length > EVENTS_MAX) state.events.shift();
  console.log(`[healer] ${kind}${detail ? ` — ${detail}` : ""}`);
};

const { fmtBytes, fmtAge, topMessages, worst } = util; // shared with healer-checks/*

const withTimeout = (p, ms, fallback) =>
  Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms).unref())]);

// ---------- pure helpers (tested) ----------

// Is a running download stalled? `rec` is the queue's live record for it. A job in
// the middle of a second-source race (media/dlrace.js) never is: its first attempt
// being slow is why the race is on. Once the queue has used up its other sources
// (job.raceCount) the plain rules apply, and the sentence says so.
const stallReason = (job, rec, now = Date.now()) => {
  if (!job || job.status !== "downloading" || !rec) return null;
  if (rec.copying) return null; // copying into the library has its own clock
  if (rec.ch || rec.raceBusy || job.race) return null; // being raced
  const started = rec.startedAt || 0;
  const lastMove = rec.lastProgressAt || started;
  const tried = job.raceCount > 0 ? `; ${job.raceCount === 1 ? "another source was" : `${job.raceCount} other sources were`} tried and did no better` : "";
  if ((job.phase === "finding" || job.phase === "starting" || !(job.progress > 0)) && started && now - started > FINDING_STALL_MS) {
    return `no ${job.phase === "finding" ? "torrent details" : "bytes"} after ${fmtAge(now - started)}${tried}`;
  }
  if (job.progress > 0 && job.progress < 1 && !(job.downloadSpeed > 0) && lastMove && now - lastMove > PROGRESS_STALL_MS) {
    return `stuck at ${Math.round(job.progress * 100)}% for ${fmtAge(now - lastMove)}${tried}`;
  }
  return null;
};

// ---------- the checks ----------
// Each returns { status: ok|warn|fail|info, summary, detail?, healed? }. A throwing
// check is itself a finding, never a crash of the round.

const checkProcess = async () => {
  const w = require("./watchdog").status();
  const n = w.now;
  const t = w.thresholds;
  const bits = [`${fmtBytes(n.rss)} resident`, `${n.lagMs} ms lag`, `${n.ffmpeg} ffmpeg`, `up ${fmtAge(n.uptimeSec * 1000)}`];
  let status = "ok";
  const notes = [];
  if (n.rss > t.hardRss) { status = "fail"; notes.push("memory over the restart line"); }
  else if (n.rss > t.restRss) { status = "warn"; notes.push(w.waiting ? "memory high — it restarts itself when nobody is watching" : "memory high"); }
  if (n.lagMs > t.hardLagMs) { status = "fail"; notes.push("event loop stuck"); }
  else if (n.lagMs > t.softLagMs && status === "ok") { status = "warn"; notes.push("event loop sluggish"); }
  // (more than the encoder limit allows, plus the copies and helpers that ride beside it — the limit follows the machine: media/encbudget.js)
  let manyFfmpeg = 6;
  try { manyFfmpeg = Math.max(6, require("../media/encbudget").slots() + 4); } catch {}
  if (n.ffmpeg > manyFfmpeg && status === "ok") { status = "warn"; notes.push(`${n.ffmpeg} ffmpeg children`); }
  // (one long pause is no fault: lib/health.js pages when three rounds in a row say it)
  return { status, quiet: true, summary: bits.join(" · "), detail: notes.join("; ") || null };
};

// Which volume a folder is on. Its size does not say: two disks of one model have the same.
const volumeOf = async (dir) => {
  try { const o = require("./drives").onPath(dir); if (o && o.network) return o.drive.id; } catch {}
  try { return `dev:${(await fs.promises.stat(dir)).dev}`; } catch { return dir; }
};

// Aurora has set the drive aside for a few minutes itself (lib/drives/tune.js).
const beingTuned = (dir) => { try { return !!(require("./drives").onPath(dir) || {}).paused; } catch { return false; } };

const checkDisk = async () => {
  const config = require("../config");
  const disk = require("./disk");
  const aria2 = require("../media/aria2");
  const roots = [];
  for (const kind of ["movies", "shows"]) {
    for (const dir of (config.LIBRARIES && config.LIBRARIES[kind]) || []) roots.push([kind, dir]);
  }
  roots.push(["staging", aria2.STAGING_ROOT]);
  const seen = new Set();
  const lines = [];
  const forecast = [];
  let status = "ok";
  let quiet = true; // the drives with the library and the data are lib/health.js's to announce, a network one lib/drives'
  for (const [kind, dir] of roots) {
    const sp = await disk.space(dir);
    if (!sp && beingTuned(dir)) { lines.push(`${kind}: ${dir} is being tuned`); continue; }
    if (!sp) {
      if (kind !== "staging") { status = "fail"; lines.push(`${kind}: ${dir} is not reachable`); }
      continue;
    }
    const key = await volumeOf(dir);
    if (seen.has(key)) continue; // same volume as one already listed
    seen.add(key);
    let tone = "";
    if (sp.free < 2 * 1024 ** 3) { status = "fail"; tone = " — nearly full"; if (kind === "staging" && key !== await volumeOf(config.DATA_DIR)) quiet = false; }
    else if (sp.free < 10 * 1024 ** 3 || (sp.freePct != null && sp.freePct < 5)) { if (status === "ok") status = "warn"; tone = " — getting tight"; }
    lines.push(`${kind}: ${fmtBytes(sp.free)} free of ${fmtBytes(sp.total)}${tone}`);
    // Where is it heading? One sample an hour per volume; after a few hours a disk that
    // is filling says when it will be full.
    const trend = state.diskTrend.get(key) || [];
    const now = Date.now();
    if (!trend.length || now - trend[trend.length - 1].at >= 3600 * 1000) {
      trend.push({ at: now, free: sp.free });
      if (trend.length > 72) trend.shift();
      state.diskTrend.set(key, trend);
    }
    const eta = fullIn(trend, sp.free, now);
    if (eta != null && eta < DISK_FORECAST_MS) {
      if (status === "ok") status = "warn";
      forecast.push(`${kind}: filling — full in about ${fmtAge(eta)} at this rate`);
    }
  }
  return { status, quiet, summary: lines.join(" · ") || "no library folders configured", detail: forecast.join(" · ") || null };
};

// The same for a house that downloads every evening and is quiet all day: what each 24 hours
// of the last three days took at the least (nothing, when it was one copy).
const DAY_MS = 24 * 3600 * 1000;
const everyDay = (trend, freeNow, now) => {
  if (now - trend[0].at < 3 * DAY_MS - 2 * 3600 * 1000) return Infinity;
  let least = Infinity; // bytes per ms
  for (const end of [...trend, { at: now, free: freeNow }]) {
    const begin = trend.filter((s) => end.at - s.at >= DAY_MS).pop();
    if (begin) least = Math.min(least, (begin.free - end.free) / (end.at - begin.at));
  }
  return least > 0 ? freeNow / least : Infinity;
};

// Milliseconds until the disk is full at the rate the samples show, or null
// when it is not filling (or there is too little history to say).
const fullIn = (trend, freeNow, now = Date.now()) => {
  if (!trend || trend.length < 2) return null;
  const first = trend[0];
  const span = now - first.at;
  if (span < DISK_TREND_MIN_MS) return null;
  // Over the whole time, and over the last hours alone: a library copied in one go says
  // nothing about tomorrow. The slower of the two.
  const recent = trend.filter((s) => now - s.at >= DISK_TREND_MIN_MS).pop();
  const left = (since) => (since.free > freeNow ? (freeNow / (since.free - freeNow)) * (now - since.at) : Infinity);
  const eta = Math.min(Math.max(left(first), left(recent)), everyDay(trend, freeNow, now));
  return eta < Infinity ? Math.round(eta) : null;
};

// Run `fn` at most every `everyMs`; between runs answer with the last result.
// forget(id) makes the next round measure again (after a repair that should have
// changed the answer). One that takes longer than a round is waited for by the next
// round, not begun again beside itself.
const measuring = new Map(); // id -> the run that is out
const slowly = (id, fn, everyMs = SLOW_CHECK_MS) => {
  const hit = state.slow[id];
  // (abs: a clock put back by two hours must not make the last answer good for two hours)
  if (hit && Math.abs(Date.now() - hit.at) < everyMs) return Promise.resolve(hit.result);
  if (!measuring.has(id)) {
    measuring.set(id, (async () => {
      const result = await fn();
      state.slow[id] = { at: Date.now(), result };
      return result;
    })().finally(() => measuring.delete(id)));
  }
  return measuring.get(id);
};
const forget = (id) => {
  if (id) delete state.slow[id];
  else { state.slow = {}; state.upstream = null; } // (somebody asks by hand: look, do not remember)
};

// What media/overnight.js may take: a share of the disk, not a number of bytes.
const mayPrepare = (sp, has = 0) => {
  try { return require("../media/overnightplan").budgetBytes({ freeBytes: sp && sp.free, preparedBytes: has, pct: require("../media/overnight").settings().budgetPct }); } catch { return 0; }
};

// Temporary files: everything under data/cache can be made again, and left alone it
// only grows. Expired phone copies and streams untouched for a day are cleared every
// time; when the disk is tight, finished streams nobody is watching go too, whatever
// their age.
const checkTemp = () => slowly("temp", async () => {
  const config = require("../config");
  const disk = require("./disk");
  const offline = require("../media/offline");
  const remux = require("../media/remux");
  const healed = [];
  let freed = 0;
  try { freed += offline.sweep() || 0; } catch {}
  // finished streams nobody has touched for a day (kept before only by count)
  try { freed += (await remux.sweepStale()) || 0; } catch {}
  try { freed += (await require("../media/torrent-transcode").sweepStale()) || 0; } catch {}
  const sp = await disk.space(config.CACHE_DIR);
  const tight = !!sp && sp.free < TIGHT_FREE_BYTES;
  if (tight) {
    try { freed += (await remux.sweepIdle()) || 0; } catch {}
  }
  if (freed > 50 * 1024 ** 2) {
    healed.push(`cleared ${fmtBytes(freed)} of temporary files`);
    note("temp cleared", `${fmtBytes(freed)}${tight ? " (disk is tight)" : ""}`);
  }
  let names = [];
  try { names = (await fs.promises.readdir(config.CACHE_DIR, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch {}
  // (bounded: a folder with a hundred thousand small files is not walked to its end)
  const bytes = await require("./foldersize").sizes(names.map((name) => path.join(config.CACHE_DIR, name)), { limit: 40000 });
  if (!bytes) return { status: "warn", summary: "the drive with the temporary files does not answer", healed: healed.join("; ") || null };
  const sizes = names.map((name, i) => [name, bytes[i]]);
  sizes.sort((a, b) => b[1] - a[1]);
  const total = sizes.reduce((n, s) => n + s[1], 0);
  const top = sizes.filter((s) => s[1] > 0).slice(0, 3).map(([n, b]) => `${n} ${fmtBytes(b)}`).join(", ");
  let status = "ok";
  let detail = null;
  // (the jit cache, the phone copies and what is made ready overnight keep within limits of
  // their own, which the owner can raise: only what is beyond those counts)
  const may = { jit: require("../media/jit").budgetBytes(), offline: offline.MAX_BYTES, prepared: mayPrepare(sp, (sizes.find((x) => x[0] === "prepared") || [])[1]) };
  const beyond = sizes.reduce((n, [name, b]) => n + Math.max(0, b - (may[name] || 0)), 0);
  if (beyond > TEMP_WARN_BYTES || (sp && total > sp.free)) {
    status = "warn";
    detail = "temporary files are taking real room — the biggest folders are listed; they can be deleted with the server stopped, everything in them is rebuilt on demand";
  }
  return { status, summary: `${fmtBytes(total)} of temporary files${top ? ` (${top})` : ""}`, detail, healed: healed.join("; ") || null };
});

// Encoding: how many encode slots are taken, and whether a copy being prepared for a
// phone has been running implausibly long. Every slot busy round after round means
// people are being refused.
const checkEncoding = async () => {
  const remux = require("../media/remux");
  const offline = require("../media/offline");
  const config = require("../config");
  if (!config.ffmpegAvailable) return { status: "info", summary: "no ffmpeg — nothing is ever converted" };
  const e = remux.encodeLoad();
  const o = offline.load();
  if (e.active < e.max) state.encodeBusySince = 0;
  else if (!state.encodeBusySince) state.encodeBusySince = Date.now();
  const busyMs = state.encodeBusySince ? Date.now() - state.encodeBusySince : 0;
  const bits = [`${e.active} of ${e.max} encode slots in use`];
  if (o.running) bits.push(`preparing a phone copy (${Math.round(o.progress * 100)}%${o.queued ? `, ${o.queued} waiting` : ""})`);
  let status = "ok";
  const notes = [];
  if (busyMs >= ENCODE_SATURATED_MS) {
    status = "warn";
    notes.push(`every encode slot has been busy for ${Math.round(busyMs / 60000)} minutes — new viewers who need one are being refused`);
  }
  if (o.running && o.since && Date.now() - o.since > OFFLINE_JOB_STUCK_MS && o.progress < 0.99) {
    status = "warn";
    notes.push(`a phone copy has been converting for ${fmtAge(Date.now() - o.since)}`);
  }
  // a copy somebody asked for that has not even started (media/offline.js)
  if (o.waitingSince && Date.now() - o.waitingSince > OFFLINE_WAIT_WARN_MS) {
    status = "warn";
    notes.push(`a phone copy somebody asked for has been waiting to start for ${fmtAge(Date.now() - o.waitingSince)}`);
  }
  return { status, summary: bits.join(" · "), detail: notes.join("; ") || null };
};

// The server's own records are JSON files rewritten whole on every save. One that
// does not parse is the worst thing that can happen quietly; a huge one makes every
// save slow. Nothing is changed from here. A file that has not changed since it was
// found readable is not read again; a large one (parsing 5 MB holds the event loop for
// 40 ms) is tried on a thread of its own.
const PARSE_HERE_MAX = 256 * 1024;
const readable = new Map(); // file -> "size mtime" of when it was
const parses = async (abs, size) => {
  if (size <= PARSE_HERE_MAX) { try { JSON.parse(await fs.promises.readFile(abs, "utf8")); return true; } catch { return false; } }
  const { Worker } = require("worker_threads");
  return new Promise((resolve) => {
    const w = new Worker("const w = require('worker_threads'); let ok = true; try { JSON.parse(require('fs').readFileSync(w.workerData, 'utf8')); } catch { ok = false; } w.parentPort.postMessage(ok);", { eval: true, workerData: abs, execArgv: [] });
    w.unref();
    w.once("message", resolve);
    w.once("error", () => resolve(true)); // (the thread did not start: that says nothing about the file)
  });
};
const checkData = () => slowly("data", async () => {
  const config = require("../config");
  let files = [];
  try { files = (await fs.promises.readdir(config.DATA_DIR)).filter((f) => f.endsWith(".json")); } catch {}
  const broken = [];
  const big = [];
  let total = 0;
  for (const f of files) {
    const abs = path.join(config.DATA_DIR, f);
    let size = 0, as = "";
    try { const st = await fs.promises.stat(abs); size = st.size; as = `${st.size} ${st.mtimeMs}`; } catch { continue; }
    total += size;
    if (size > DATA_FILE_WARN_BYTES) big.push(`${f} ${fmtBytes(size)}`);
    if (size > 0 && size <= 8 * 1024 ** 2 && readable.get(f) !== as) {
      // a file caught mid-write reads as broken: only believe it twice
      if (!(await parses(abs, size))) {
        await new Promise((r) => setTimeout(r, 400));
        if (!(await parses(abs, size))) { readable.delete(f); broken.push(f); continue; }
      }
      readable.set(f, as);
    }
  }
  // the stores kept in SQLite (lib/sqlitestore.js) are not files of their own
  let inSql = "";
  try {
    const db = require("./sqlitestore").status().databases.find((d) => path.resolve(path.dirname(d.file)) === path.resolve(config.DATA_DIR));
    if (db && db.stores) inSql = ` · ${db.stores.length} more in SQLite (${path.basename(db.file)} ${fmtBytes((db.bytes || 0) + (db.walBytes || 0))})`;
  } catch {}
  if (broken.length) return { status: "fail", summary: `${broken.join(", ")} can't be read`, detail: "the file is not valid JSON — restore it from a backup before the server next saves over it" };
  if (big.length) return { status: "warn", summary: `${files.length} data files, ${fmtBytes(total)}${inSql}`, detail: `large: ${big.join(", ")} — every save rewrites the whole file` };
  return { status: "ok", summary: `${files.length} data files, ${fmtBytes(total)}, all readable${inSql}` };
});

// An app: is the APK the server hands out the version the devices are told about,
// and the one the source says it should be? Read from the file itself.
const appCheck = (which) => () => slowly(which === "phone" ? "phoneapp" : "tvapp", async () => {
  // (without the checksum: that reads all 50 MB of it on the server's own thread)
  const s = require("./tvapp")[which].status({ hash: false });
  if (s.apk.error) {
    const none = /no APK/.test(s.apk.error);
    return { status: none ? "info" : "fail", summary: s.apk.error };
  }
  const worstP = s.problems.find((p) => p.level === "fail") || s.problems.find((p) => p.level === "warn");
  return {
    status: s.level,
    summary: `APK is ${s.apk.versionName} (build ${s.apk.versionCode}, ${fmtBytes(s.apk.sizeBytes)})${worstP ? " — out of step" : " — announced and built versions agree"}`,
    detail: s.problems.filter((p) => p.level !== "info").map((p) => p.text).join(" ‖ ") || null,
  };
});
const checkTvApp = appCheck("tv");
const checkPhoneApp = appCheck("phone");

// "torrents": false in config.json — the five checks below have nothing to
// watch, and must not "heal" an engine that is off on purpose.
const torrentsOff = () => !require("./torrentgate").enabled();
const offInfo = () => ({ status: "info", summary: "switched off in config.json (torrents: false)" });

const checkAria2 = async () => {
  if (torrentsOff()) return offInfo();
  const aria2 = require("../media/aria2");
  const downloads = require("../media/downloads");
  if (!aria2.available()) return { status: "info", summary: "aria2 is not installed — downloads to the server are off" };
  const q = downloads.queueHealth();
  const wantsEngine = q.activeCount > 0 || q.approvedWaiting > 0;
  if (!aria2.running()) {
    if (!wantsEngine) return { status: "ok", summary: "engine idle (starts with the next download)" };
    // jobs want it and it isn't up: the pump brings it back through ensure()
    downloads.pumpNow();
    note("engine respawn", `aria2 was down with ${q.activeCount + q.approvedWaiting} job(s) wanting it — pumped the queue`);
    return { status: "warn", summary: "engine was down while jobs were waiting", healed: "restarted it through the queue" };
  }
  const answers = () => withTimeout(aria2.ping().then(() => true).catch(() => false), 6000, false);
  // (asked twice: one that is only just starting, or busy for a moment, is not a dead one)
  if (await answers() || (await new Promise((r) => setTimeout(r, AGAIN_MS)), await answers())) return { status: "ok", summary: `engine answering · ${q.activeCount} of ${q.maxActive} slots busy` };
  // running but deaf: a hung daemon fails every poll, every add, forever
  aria2.shutdown();
  downloads.pumpNow();
  note("engine respawn", "aria2 stopped answering its RPC — killed and restarted");
  // put right already; it is a fault for a person when it keeps happening
  const now = Date.now();
  state.deaf = [...(state.deaf || []).filter((t) => now - t < 3600e3), now];
  const often = state.deaf.length;
  return { status: often > 2 ? "fail" : "warn", summary: often > 2 ? `Downloads keep stopping: the part that fetches them had to be started again ${often} times within an hour` : "It had stopped answering and was started again", healed: "killed and restarted it" };
};

const checkDownloads = async () => {
  if (torrentsOff()) return offInfo();
  const downloads = require("../media/downloads");
  const q = downloads.queueHealth();
  const now = Date.now();
  const healed = [];
  let status = "ok";
  const notes = [];
  for (const a of q.active) {
    const why = stallReason(a.job, a.rec, now);
    if (!why) continue;
    // The queue judges its own stalls (media/dlhealth.js) and moves a dead download to
    // the next copy. Restarting it here with the SAME copy would keep it looping; the
    // healer only says what it sees.
    if (q.healthManaged && a.rec && a.rec.health) {
      notes.push(`“${a.job.label || a.job.title}” ${why} — the queue is handling it (${a.rec.health.state}${a.rec.health.holdsSlot === false ? ", not holding a slot" : ""})`);
      status = "warn";
      continue;
    }
    if (downloads.restartJob(a.job.id, why)) {
      healed.push(`restarted “${a.job.label || a.job.title}” (${why})`);
      note("download restarted", `“${a.job.label || a.job.title}” — ${why}`);
    }
    status = "warn";
  }
  // (oldestApprovedAgeMs leaves out who waits only for their own three to finish. A slot
  // that has only just come free, or whose viewer has only just left, is filled by the queue.)
  if (!(q.oldestApprovedAgeMs > 0 && q.activeCount < q.maxActive)) state.slotFreeSince = 0;
  else if (!state.slotFreeSince) state.slotFreeSince = now;
  if (state.slotFreeSince && Math.min(q.oldestApprovedAgeMs, now - state.slotFreeSince) >= QUEUE_STUCK_MS) {
    downloads.pumpNow();
    healed.push(`pumped a queue with ${q.approvedWaiting} waiting and a free slot`);
    note("queue pumped", `${q.approvedWaiting} approved job(s) waited ${fmtAge(q.oldestApprovedAgeMs)} with a free slot`);
    status = "warn";
  }
  if (q.errorsLastHour >= 3) {
    status = "warn";
    notes.push(`${q.errorsLastHour} downloads failed in the last hour${q.lastError ? ` (last: ${q.lastError})` : ""}`);
  }
  if (q.pollerExpected && !q.pollerRunning) {
    downloads.pumpNow();
    healed.push("restarted the progress poller");
    note("poller restarted", `${q.activeCount} active job(s) had no progress poll running`);
    status = "warn";
  }
  // A second source being tried is not a fault — it is said, not warned about.
  const racing = q.active.filter((a) => a.racing);
  for (const a of racing) {
    notes.push(`“${a.job.label || a.job.title}” is trying a second source (${a.raceState === "racing" ? "both running" : "checking that it connects"}${a.job.race && a.job.race.why ? `: ${a.job.race.why}` : ""})`);
  }
  const summary =
    `${q.activeCount} downloading · ${q.approvedWaiting} queued · ${q.pending} waiting for approval · ${q.doneLastDay} finished in 24 h` +
    (racing.length ? ` · ${racing.length} trying a second source` : "") +
    (q.holding && q.approvedWaiting > 0 ? ` · holding at ${q.maxActive} while someone is watching` : "");
  return { status, summary, detail: notes.join("; ") || null, healed: healed.join("; ") || null };
};

// When anything in a staging folder was last written. (The folder's own date stands still
// while the files in it grow.)
const stagedAt = async (dir) => {
  let at = (await fs.promises.stat(dir)).mtimeMs;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    at = Math.max(at, e.isDirectory() ? await stagedAt(p) : (await fs.promises.stat(p)).mtimeMs);
  }
  return at;
};

// The staging folder is one for the whole computer: what no job here wants may be what
// another Aurora on it is downloading this very moment.
const checkStaging = async () => {
  if (torrentsOff()) return offInfo();
  const aria2 = require("../media/aria2");
  const downloads = require("../media/downloads");
  if (!aria2.available()) return { status: "info", summary: "no staging (aria2 not installed)" };
  let dirs = [];
  try { dirs = fs.readdirSync(aria2.STAGING_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return { status: "ok", summary: "staging folder empty" }; }
  const live = downloads.liveInfoHashes();
  const now = Date.now();
  const orphans = [];
  for (const name of dirs) {
    if (live.has(name.toLowerCase())) continue;
    try { if (now - await stagedAt(path.join(aria2.STAGING_ROOT, name)) > STAGING_ORPHAN_AGE_MS) orphans.push(name); } catch {}
  }
  for (const h of orphans) aria2.purge(h).catch(() => {});
  if (orphans.length) note("staging purged", `${orphans.length} folder(s) no job wanted`);
  return {
    status: "ok",
    summary: `${dirs.length} staging folder${dirs.length === 1 ? "" : "s"}${orphans.length ? `, ${orphans.length} orphaned` : ""}`,
    healed: orphans.length ? `purged ${orphans.length} orphaned folder(s)` : null,
  };
};

const UPSTREAMS = [
  ["catalogue (Cinemeta)", "https://v3-cinemeta.strem.io/meta/movie/tt0816692.json"],
  ["sources (Torrentio)", "https://torrentio.strem.fun/manifest.json"],
  ["artwork (metahub)", "https://images.metahub.space/poster/small/tt0816692/img"],
];
const checkUpstream = async () => {
  // (with nothing answering, every round looks whether the line is back)
  if (state.upstream && state.upstream.status !== "fail" && Math.abs(Date.now() - state.upstreamAt) < UPSTREAM_MS) return state.upstream;
  // "torrents": false — the source provider is not this server's business.
  const asked = torrentsOff() ? UPSTREAMS.filter(([, url]) => !/torrentio/.test(url)) : UPSTREAMS;
  const ask = () => Promise.all(
    asked.map(async ([name, url]) => {
      const t0 = Date.now();
      try {
        const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(6000), headers: { "User-Agent": "Aurora healer" } });
        // the answer's Date header against this machine's clock, for the Clock
        // check: no request is made for it — this one was being made anyway
        const t1 = Date.now();
        const theirs = Date.parse(res.headers.get("date") || "");
        const skew = Number.isFinite(theirs) && t1 - t0 < 4000 ? theirs + 500 - (t0 + t1) / 2 : null; // +500: the header is truncated to the second
        return { name, ok: res.ok, ms: t1 - t0, code: res.status, skew };
      } catch (e) {
        return { name, ok: false, ms: Date.now() - t0, code: (e && e.name) || "error" };
      }
    }),
  );
  let results = await ask();
  // (all of them at once is this machine's own line. A moment without it is no fault, and
  // the only outage whose alert arrives: during a real one nothing gets out.)
  if (!results.some((r) => r.ok)) {
    await new Promise((r) => setTimeout(r, AGAIN_MS));
    results = await ask();
  }
  const down = results.filter((r) => !r.ok);
  const out = {
    status: down.length === results.length ? "fail" : down.length ? "warn" : "ok",
    summary: down.length
      ? `${down.map((d) => `${d.name} not answering (${d.code})`).join(", ")} — ${down.length === results.length ? "the internet is out, or every provider is" : "search, sources or posters will suffer"}`
      : `all answering (${results.map((r) => `${r.name.split(" ")[0]} ${r.ms} ms`).join(", ")})`,
  };
  const skews = results.map((r) => r.skew).filter((v) => v != null);
  if (skews.length) state.clock = { skews, at: Date.now() };
  state.upstream = out;
  state.upstreamAt = Date.now();
  return out;
};

// Is the AI model about to be retired? (lib/llm.js watch(): OpenRouter's public
// model list, at most once a day and only with a key.) A warning, never a failure:
// the fallback model keeps the features answering.
const checkAiModel = async () => require("./llm").watch();

// Films with missing parts, as the night's reading found them (media/filecheck.js).
const checkFilms = async () => require("../media/filecheck").check();

const checkScanner = async () => {
  const scanner = require("../media/scanner");
  const config = require("../config");
  const at = scanner.index.scannedAt;
  if (!at) return { status: "warn", summary: "the library has never been scanned" };
  const age = Date.now() - at;
  const every = config.SCAN_INTERVAL_MS || 10 * 60 * 1000;
  if (age > every * 2 + 60 * 1000) {
    // (in the background: the walk off the event loop, every file re-dated)
    try { scanner.scanAsync({ full: true }).catch(() => {}); } catch {}
    note("scan run", `last scan was ${fmtAge(age)} ago (every ${fmtAge(every)})`);
    return { status: "warn", summary: `library scan was ${fmtAge(age - every)} overdue`, healed: "ran a scan" };
  }
  return { status: "ok", summary: `library scanned ${fmtAge(age)} ago · ${scanner.index.movies.length} movies, ${scanner.index.shows.length} series` };
};

const checkStreaming = async () => {
  if (torrentsOff()) return offInfo();
  const torrent = require("../media/torrent");
  const cl = torrent.clientIfLoaded && torrent.clientIfLoaded();
  if (!cl) return { status: "ok", summary: "streaming client idle" };
  const n = (cl.torrents || []).length;
  const stalled = (cl.torrents || []).filter((t) => !t.done && (t.numPeers || 0) === 0 && !t._auroraQuiesced).length;
  return {
    status: n >= 12 ? "warn" : "ok",
    summary: `${n} torrent${n === 1 ? "" : "s"} loaded${stalled ? `, ${stalled} with no peers` : ""}`,
    detail: n >= 12 ? "at the client's cap — the least-recently-used gets evicted" : null,
  };
};

const checkRealtime = async () => {
  const realtime = require("../realtime");
  const n = realtime.clientCount ? realtime.clientCount() : null;
  return { status: "info", summary: n == null ? "live connections unknown" : `${n} device${n === 1 ? "" : "s"} connected` };
};

// What a check is handed: the healer's hand for repairs, its event list, the
// slow-check cache, and the clock reading the upstream check took.
const context = () => ({
  repair: (name, o) => repairs.attempt(name, o),
  note,
  slowly,
  forget,
  reading: state.clock,
});

// The groups the admin page shows the checks in, in this order.
const GROUPS = ["Process & memory", "Logs", "Playback", "Streaming & transcoding", "Downloads", "Library & data", "Updates & delivery"];

// [id, name, group, fn]
const CHECKS = [
  ["process", "Memory and speed", "Process & memory", checkProcess],
  ["memtrend", "Memory over days", "Process & memory", statChecks.checkMemTrend],
  ["helpers", "Helper programs", "Process & memory", statChecks.checkHelpers],
  ["supervisor", "Starting again by itself", "Process & memory", sysChecks.checkSupervisor],

  ["errors", "Errors in the log", "Logs", logChecks.checkErrors],
  ["newerrors", "New errors", "Logs", logChecks.checkNewErrors],
  ["offenders", "The same error again and again", "Logs", logChecks.checkOffenders],
  ["errtrend", "How many errors", "Logs", logChecks.checkErrorTrend],
  ["clienterrors", "Errors on people's devices", "Logs", clientChecks.checkClientErrors], // lib/tel + its own alert

  ["playback", "Playing movies", "Playback", statChecks.checkPlayback],
  ["sessions", "People watching", "Playback", statChecks.checkSessions],
  ["realtime", "Devices", "Playback", checkRealtime],
  ["trailers", "Trailers on TV", "Playback", statChecks.checkTrailers],

  ["encoding", "Converting video", "Streaming & transcoding", checkEncoding],
  ["transcoding", "Converting while somebody watches", "Streaming & transcoding", statChecks.checkTranscoding],
  ["streaming", "Playing before the download is done", "Streaming & transcoding", checkStreaming],
  ["upstream", "Sites Aurora asks", "Streaming & transcoding", checkUpstream],

  ["downloads", "Download queue", "Downloads", checkDownloads],
  ["aria2", "Download engine", "Downloads", checkAria2],
  ["staging", "Unfinished downloads", "Downloads", checkStaging],
  ["dlstats", "How downloads end", "Downloads", statChecks.checkDownloadStats],

  ["disk", "Disk", "Library & data", checkDisk],
  ["library", "Library folders and files", "Library & data", sysChecks.checkLibrary],
  ["scanner", "Finding new files", "Library & data", checkScanner],
  ["films", "Damaged movies", "Library & data", checkFilms],
  ["temp", "Temporary files", "Library & data", checkTemp],
  ["data", "Data files", "Library & data", checkData],
  ["stores", "Damaged data files", "Library & data", sysChecks.checkStores],
  ["growth", "Files that keep growing", "Library & data", sysChecks.checkGrowth],
  ["backups", "Backups", "Library & data", sysChecks.checkBackups],

  ["updates", "Updates", "Updates & delivery", sysChecks.checkUpdates],
  ["delivery", "Alerts", "Updates & delivery", sysChecks.checkDelivery],
  ["clock", "Clock", "Updates & delivery", sysChecks.checkClock],
  ["tvapp", "TV app", "Updates & delivery", checkTvApp],
  ["phoneapp", "Phone app", "Updates & delivery", checkPhoneApp],
  ["aimodel", "Aurora's AI", "Updates & delivery", checkAiModel],
];

// A check flipping to fail (or recovering) goes out once, with a cooldown so a
// flapping check can't page anyone every minute. The ONE alert path of the healer. A
// check whose subject lib/health.js already announces (an unreachable drive, a stale
// backup) answers `quiet: true`, so nobody is paged twice for one fault. Only an answer
// ends a fault: "info" (nothing to judge by) is none, nor is a check that was too slow or
// threw (round() leaves those out).
const firstFinding = (r) => (r.findings || []).find((f) => f.level === "fail") || (r.findings || []).find((f) => f.level === "warn") || null;
const alertBody = (r) => {
  const f = firstFinding(r);
  const lines = [r.summary];
  if (f && f.text) lines.push(f.text);
  const did = (f && f.did) || r.healed;
  if (did) lines.push(`Did: ${did}`);
  if (f && f.press) lines.push(`Press: ${f.press.label} (Admin → Server → Checks)`);
  else if (f && f.setting) lines.push(f.setting);
  return lines.join("\n").slice(0, 900);
};
// Which checks were announced as failing is kept with the healer's records: a restart
// neither says the same fault a second time nor forgets to say that it is over.
const told = () => {
  if (!state.toldRead) {
    state.toldRead = true;
    try { for (const [id, v] of Object.entries(require("./healer-checks/store").data().notes.notified || {})) state.notified.set(id, v); } catch {}
  }
  return state.notified;
};
const tell = (id, status, at) => {
  told().set(id, { status, at });
  try {
    const st = require("./healer-checks/store").get();
    st.data.notes.notified = Object.fromEntries(state.notified);
    st.save();
  } catch {}
};
const sendAlert = (title, body) => { try { require("./notify").send(title, body); } catch {} };
const maybeNotify = (id, name, result, send = sendAlert) => {
  const prev = told().get(id) || { status: "ok", at: 0 };
  const now = Date.now();
  if (result.status === "fail" && prev.status !== "fail") {
    if (result.quiet) return;
    if (Math.abs(now - prev.at) > NOTIFY_COOLDOWN_MS) { // (abs: the clock may have been put back since)
      send(`Aurora healer: ${name}`, alertBody(result));
      tell(id, "fail", now);
    }
  } else if (result.status !== "fail" && result.status !== "info" && prev.status === "fail") {
    send(`Aurora healer: ${name} recovered`, result.summary);
    tell(id, result.status, now);
  }
};

// One round. `o` is for tests: { checks: [[id, name, group, fn]…], send }.
const round = async (o) => {
  const t0 = Date.now();
  const checks = [];
  const ctx = context();
  for (const [id, name, group, fn] of o.checks || CHECKS) {
    let r;
    let answered = true;
    const none = (summary) => { answered = false; return { status: "warn", summary }; };
    const c0 = Date.now();
    try {
      r = await withTimeout(fn(ctx), 20000, null) || none("the check itself took more than 20 s");
    } catch (e) {
      r = none(`the check threw: ${(e && e.message) || e}`);
    }
    checks.push({ id, name, group, ms: Date.now() - c0, ...r, alert: undefined });
    await breathe(); // (fifty checks of up to 7 ms: not in one go)
    if (answered) maybeNotify(id, name, r, o.send);
    // a check may hand over ONE finished alert of its own (healer-checks/clients.js,
    // rate-limited there)
    if (r && r.alert && r.alert.title) (o.send || sendAlert)(String(r.alert.title).slice(0, 120), String(r.alert.body || "").slice(0, 1200));
  }
  const overall = worst(checks.map((c) => c.status));
  const report = { at: Date.now(), tookMs: Date.now() - t0, overall, checks };
  state.last = report;
  state.history.push({ at: report.at, overall, fail: checks.filter((c) => c.status === "fail").length, warn: checks.filter((c) => c.status === "warn").length });
  if (state.history.length > HISTORY_MAX) state.history.shift();
  try { require("../realtime").broadcastAdmins({ type: "healer_update", report: status() }); } catch {}
  return report;
};
// One round at a time: whoever asks while one is under way gets its answer.
let under = null;
const run = (o = {}) => (under = under || round(o).finally(() => { under = null; }));

const status = () => {
  let auto = { auto: true, off: [] };
  let ai = false;
  try {
    const config = require("../config");
    const s = repairs.settings(config);
    auto = { auto: s.auto, off: [...s.off] };
    ai = require("./healer-checks/ai").enabled(config);
  } catch {}
  return {
    last: state.last,
    history: state.history.slice(-HISTORY_MAX),
    events: state.events.slice(-EVENTS_MAX),
    everyMs: CHECK_MS,
    groups: GROUPS,
    // the automatic repairs: the last twenty with their outcome, what may run, and whether it is switched off
    repairs: repairs.recent(),
    autoRepair: { on: auto.auto, off: auto.off, may: Object.keys(repairs.REPAIRS) },
    ai,
  };
};

const start = () => {
  if (state.timer) return;
  repairs._setDeps({ note }); // an automatic repair is written into the event list like every other action
  // (every 3 minutes on a low-power machine — lib/power.js)
  let every = CHECK_MS;
  try { every = require("./power").pick(CHECK_MS, 3 * CHECK_MS); } catch {}
  state.timer = setInterval(() => { run().catch((e) => console.error("[healer] round failed:", e && e.message)); }, every);
  state.timer.unref?.();
  // first round once boot has settled and the queue has resumed
  setTimeout(() => { run().catch(() => {}); }, 15000).unref?.();
  note("armed", `every ${CHECK_MS / 1000}s, ${CHECKS.length} checks: ${CHECKS.map((c) => c[0]).join(", ")}`);
};

module.exports = {
  start,
  run,
  status,
  forget,
  _internals: { checkAria2, checkDownloads, checkStreaming, checkUpstream, topMessages, stallReason, worst, fullIn, FINDING_STALL_MS, PROGRESS_STALL_MS, state, CHECKS, GROUPS, alertBody, slowly, context },
};
