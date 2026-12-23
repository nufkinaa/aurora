// A copy of the household's data on every drive Aurora uses, built ON the daily
// backups (lib/backup.js): the same archive, the same check, the same rotation.
//
//   WHERE   <drive>/Aurora/.backups/aurora-backup-….tar.gz, a hidden folder, on every
//           drive that holds a library folder. The drive that already holds the daily
//           backups gets no second copy.
//   WHAT    the daily backup's files, but config.json WITHOUT ITS SECRETS and no .env.
//   WHEN    once a day at the time the admin chose, only when switched on (OFF by
//           default), never while somebody watches or a restore is under way.
//   HOW     the archive is made once; then, one drive after another, a low-priority
//           child process writes it under a temporary name, reads it back, checks it,
//           renames it, and only then rotates that drive's copies (7 dailies, 4
//           weeklies). A failed copy rotates nothing away.
//   SKIPS   a drive that does not answer is tried again every 30 minutes, a full one
//           is skipped with a note. 3 days of FAILED copies raise a health warning.
//   RESTORE the admin picks a copy; it is fetched, checked and staged in
//           data/.restore-pending, and the server restarts. At the next start, BEFORE
//           any store is read, lib/restoreboot.js copies the current data aside and
//           puts the copy's files in place. Without a supervisor there is no restore
//           from the page: nothing would start the server again.
//
// Why the secrets are left out, not encrypted: these copies are meant to outlive
// this machine, on disks somebody can pull out. A key kept here dies with the
// machine, a key on the drive protects nothing. Every secret in config.json can be
// set again in minutes, and the household's data needs none of them (passwords and
// sign-ins are only hashes).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const lazy = require("./lazy");
const backup = require("./backup");

const configLib = lazy(require, "../config");
const { driveOf } = require("./drives/mounts");
const { readJson, since } = require("./util");

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 3600 * SEC;
const DEFAULT_TIME = "04:00";
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const KEEP = { daily: 7, weekly: 4, monthly: 0 };
const TICK_MS = 5 * MIN;
const RETRY_MS = 30 * MIN;
const ALERT_AFTER_MS = 3 * DAY;
const TIMEOUT = { local: 60 * SEC, network: 120 * SEC, list: 45 * SEC };
const CONFIRM_WORD = "RESTORE";
const PENDING_FILE = "restore-pending.json";
const LAST_FILE = "restore-last.json";
const PENDING_DIR = ".restore-pending";
const MAIN = "main"; // the location id of the daily backups' own folder
// The words of the switch, said the same everywhere it is shown
const SWITCH_LABEL = "Keep a copy of the household's data on every drive";

const deps = {
  now: () => Date.now(),
  config: () => configLib(),
  drives: () => require("./drives"),
  ask: (...a) => require("./drives/run").ask(...a),
  watchingNow: () => { try { return require("./drives").deps.watchingNow(); } catch { return 0; } },
  settings: () => require("./settings"),
  supervisor: () => require("./supervisor"),
  tmpdir: () => os.tmpdir(),
  health: (fn) => { try { fn(require("./health")); } catch {} },
  restartSoon: (reason) => { const t = setTimeout(() => deps.supervisor().requestRestart(reason), 600); t.unref?.(); },
  version: () => { try { return require("../../package.json").version; } catch { return null; } },
};

const live = {
  running: null, // the round in flight (a promise)
  waiting: null, // why the round due now waits
  restoring: null, // { at, name, location } while a restore is being staged
  timer: null,
  state: null,
};

// ---------- settings (data/settings.json: the admin's choice, backed up with the rest) ----------
const getSettings = () => {
  let v = {};
  try { v = deps.settings().data.driveCopies || {}; } catch {}
  return { enabled: v.enabled === true, time: TIME_RE.test(String(v.time || "")) ? v.time : DEFAULT_TIME, enabledAt: Number.isFinite(v.enabledAt) ? v.enabledAt : null };
};
const setSettings = ({ enabled, time } = {}) => {
  if (time != null && !TIME_RE.test(String(time))) return { error: "The time must be HH:MM, 00:00 to 23:59." };
  if (enabled != null && typeof enabled !== "boolean") return { error: "enabled must be true or false." };
  const s = deps.settings();
  const cur = getSettings();
  const next = { enabled: enabled == null ? cur.enabled : enabled, time: time == null ? cur.time : time, enabledAt: cur.enabledAt };
  if (next.enabled && !cur.enabled) next.enabledAt = deps.now();
  if (!next.enabled) next.enabledAt = null;
  s.data.driveCopies = next;
  s.save();
  if (next.enabled !== cur.enabled) console.log(`[drive-copies] ${next.enabled ? `switched on by the admin (daily at ${next.time})` : "switched off by the admin"}`);
  if (!next.enabled) deps.health((h) => h.clear("drive-copies", "The copies on the drives are switched off."));
  return { ok: true, ...getSettings() };
};

// ---------- state (data/backup-state.json, key driveCopies: machine bookkeeping, not backed up) ----------
const config = () => deps.config();
const loadState = () => {
  if (!live.state) {
    const s = backup._internals.readState(config().DATA_DIR).driveCopies;
    live.state = s && typeof s === "object" ? { drives: {}, ...s } : { drives: {} };
    if (!live.state.drives || typeof live.state.drives !== "object") live.state.drives = {};
  }
  return live.state;
};
const saveState = () => backup._internals.writeState(config().DATA_DIR, { driveCopies: loadState() });
const driveState = (id) => {
  const st = loadState();
  if (!st.drives[id]) st.drives[id] = {};
  return st.drives[id];
};

// ---------- when ----------
// The newest moment the copy was due: today at `time` (server clock), or yesterday's
// when today's has not come yet.
// (each day's from `time`: the night the clocks go forward 02:30 is 03:30, and only that night)
const scheduled = (t, time, day = 0) => {
  const [h, m] = String(time).split(":").map(Number);
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, m).getTime();
};
const latestScheduled = (now, time) => { const t = scheduled(now, time); return t > now ? scheduled(now, time, -1) : t; };
const nextScheduled = (now, time) => scheduled(latestScheduled(now, time), time, 1);
// Is this drive's copy due? Not made since the last scheduled moment, and
// (after a failed or skipped try) its retry time has come.
const isDue = (rec, now, time) => {
  const at = latestScheduled(now, time);
  if (since(rec.lastOkAt, now) <= now - at) return false;
  if (rec.lastAttemptAt >= at && since(rec.lastAttemptAt, now) < RETRY_MS) return false;
  return true;
};

// ---------- where ----------
const isFsRoot = (p) => path.parse(path.resolve(p)).root === path.resolve(p);
// <drive>/Aurora/.backups: the Aurora folder a library folder sits in when there is
// one, else <mount>/Aurora. A Linux system disk ("/") is not written at its top: the
// folder goes beside its first library folder.
const dirFor = (drive) => {
  const libs = (drive.folders || []).filter((f) => f.kind === "movies" || f.kind === "shows").map((f) => f.dir);
  for (const dir of libs) {
    const parent = path.dirname(dir);
    if (path.basename(parent).toLowerCase() === "aurora") return path.join(parent, ".backups");
  }
  if (process.platform !== "win32" && isFsRoot(drive.mount) && libs.length) return path.join(path.dirname(libs[0]), "Aurora", ".backups");
  return path.join(drive.mount, "Aurora", ".backups");
};

const targets = async () => {
  const drives = deps.drives();
  let list = [];
  try { list = await drives.list(); } catch { list = []; }
  const cfg = config();
  let mainOn = null;
  // (the daily backups switched off in config.json cover nothing)
  try { if (cfg.BACKUPS !== false) mainOn = drives.onPath(cfg.BACKUP_DIR); } catch {}
  return list.filter((d) => d.inUse && !d.gone).map((d) => {
    const covered = !!(mainOn && mainOn.drive && mainOn.drive.id === d.id);
    return { id: d.id, name: d.name, mount: d.mount, network: !!d.network, answering: d.answering !== false, paused: !!d.paused, free: d.free, total: d.total, covered, dir: covered ? cfg.BACKUP_DIR : dirFor(d) };
  });
};

// ---------- what (config.json without its secrets) ----------
const SECRET_KEY_RE = /(pass(word)?|secret|token|api[-_]?key|apikey|private[-_]?key|topic|credential)s?$/i;
const secretKeys = () => {
  try { return Object.entries(require("./configcheck").SCHEMA).filter(([, spec]) => spec[2] === true).map(([k]) => k); } catch { return ["adminPassword", "tmdbApiKey", "openrouterApiKey", "notifications", "healthPingUrl"]; }
};
// -> { buf, left: ["adminPassword", "passwordReset.email.smtp.user"…] } or { buf: null } when it does not parse
const stripSecrets = (raw) => {
  let cfg;
  try { cfg = JSON.parse(require("./textof")(raw)); } catch { return { buf: null, left: ["config.json (it could not be read, so it was left out)"] }; }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return { buf: null, left: ["config.json"] };
  const left = [];
  for (const k of secretKeys()) if (Object.prototype.hasOwnProperty.call(cfg, k)) { delete cfg[k]; left.push(k); }
  const sweep = (o, at) => {
    if (!o || typeof o !== "object") return;
    for (const k of Object.keys(o)) {
      if (SECRET_KEY_RE.test(k) && typeof o[k] !== "object") { delete o[k]; left.push(at + k); continue; }
      sweep(o[k], `${at}${k}.`);
    }
  };
  sweep(cfg, "");
  return { buf: Buffer.from(JSON.stringify(cfg, null, 2) + "\n"), left };
};

// The archive, made once per round in a temporary folder (`dir`).
const stage = async (now, dir) => {
  const cfg = config();
  await require("./jsonstore").writePending();
  const left = [".env"];
  const configFiles = [];
  try {
    const r = stripSecrets(await fs.promises.readFile(path.join(cfg.HOME, "config.json")));
    left.push(...r.left);
    if (r.buf) configFiles.push({ as: "config/config.json", data: r.buf });
  } catch {} // (there is none)
  const snap = await backup._internals.live.offLoop("createSnapshot", {
    dataDir: cfg.DATA_DIR,
    backupDir: dir,
    now,
    version: deps.version(),
    previousSummary: loadState().lastSummary || null,
    configFiles,
    manifestExtra: {
      kind: "drive-copy",
      secretsLeftOut: left,
      note: "A copy of the household's data from Aurora (src/lib/drivecopies.js). data/* goes into Aurora's data folder. config/config.json is the server's settings WITHOUT its secrets (the admin password, API keys, alert tokens) — put those back by hand; .env is not in this copy.",
    },
  });
  return { path: snap.path, name: snap.name, size: snap.size, sha256: snap.sha256, warnings: snap.warnings, summary: snap.summary, secretsLeftOut: left };
};

const short = (e) => String((e && e.message) || e || "").slice(0, 300);
const copyRows = (copies) => (copies || []).slice(0, 20).map((c) => ({ name: c.name, size: c.size, createdAt: c.createdAt, ok: !!c.ok, error: c.ok ? null : c.error || "damaged", summary: c.summary || null, version: c.version || null, kind: c.kind || null }));

const failedCopy = (rec, now, error) => Object.assign(rec, { result: "failed", why: null, note: null, error, lastFailedAt: now });

// One drive: the copy, its check, its rotation — in a child process.
const copyTo = async (t, staged, now) => {
  const rec = driveState(t.id);
  rec.lastAttemptAt = now;
  rec.dir = t.dir;
  const skip = (why, note) => { Object.assign(rec, { result: "skipped", why, note, error: null }); };
  if (t.paused) { skip("paused", "The drive is being tuned — tried again in half an hour."); return rec; }
  if (!t.answering) { skip("not-answering", "The drive isn't answering — tried again every half hour."); return rec; }
  const res = await deps.ask("backupCopy", { dir: t.dir, src: staged.path, sha256: staged.sha256, size: staged.size, now, keep: KEEP, noPrune: staged.warnings.length > 0 },
    { timeoutMs: t.network ? TIMEOUT.network : TIMEOUT.local, key: `${t.id}:drive-copy`, low: true });
  if (res && res.ok && res.result && res.result.ok) {
    const r = res.result;
    Object.assign(rec, { result: "ok", why: null, note: staged.warnings.length ? "Copied, but older copies were kept: this backup has warnings." : null, error: null, lastOkAt: now, lastName: r.name, lastSize: r.size, free: r.free, total: r.total, removed: r.removed || [], copies: copyRows(r.copies) });
  } else if (res && res.ok && res.result && res.result.skipped === "full") {
    skip("full", "The drive is full — no copy today; older copies are kept.");
    Object.assign(rec, { free: res.result.free, total: res.result.total, copies: copyRows(res.result.copies) });
  } else if (res && (res.timeout || res.busy)) {
    skip("not-answering", `The drive did not answer in ${Math.round((t.network ? TIMEOUT.network : TIMEOUT.local) / SEC)} s — tried again in half an hour.`);
  } else {
    failedCopy(rec, now, short(res && res.error) || "the copy failed");
  }
  return rec;
};

const restoringNow = () => !!live.restoring || fs.existsSync(path.join(config().DATA_DIR, PENDING_FILE));

// A round: every drive whose copy is due (or every drive, `force`).
const run = ({ force = false, why = "the daily copy" } = {}) => {
  if (live.running) return live.running;
  live.running = (async () => {
    const now = deps.now();
    const { time } = getSettings();
    const all = (await targets()).filter((t) => !t.covered);
    const due = all.filter((t) => force || isDue(driveState(t.id), now, time));
    // (every one of them is away or being tuned: noted, and no archive of everything is made for nobody)
    if (due.length && !due.some((t) => t.answering && !t.paused)) {
      for (const t of due) await copyTo(t, null, now);
      loadState().lastRun = { at: now, ok: true, why, made: 0, skipped: due.length, failed: 0, drives: due.length };
      saveState();
      return loadState().lastRun;
    }
    if (!due.length) return { made: 0, skipped: 0, failed: 0, drives: 0 };
    let dir = null;
    let staged;
    const tidy = () => { if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
    try {
      dir = fs.mkdtempSync(path.join(deps.tmpdir(), "aurora-drive-copies-"));
      staged = await stage(now, dir);
    } catch (e) {
      tidy();
      const st = loadState();
      st.lastRun = { at: now, ok: false, error: short(e), why };
      // (no drive got its copy: each is tried again and judged as after a copy that failed)
      for (const t of due) failedCopy(driveState(t.id), now, short(e)).lastAttemptAt = now;
      saveState();
      console.error(`[drive-copies] the copy could not be made: ${short(e)}`);
      judge(all, now);
      throw e;
    }
    let made = 0; let skipped = 0; let failed = 0;
    try {
      for (const t of due) {
        if (restoringNow()) break; // (a restore was asked for meanwhile)
        const rec = await copyTo(t, staged, now);
        if (rec.result === "ok") made++;
        else if (rec.result === "skipped") skipped++;
        else failed++;
        saveState();
      }
    } finally { tidy(); }
    const st = loadState();
    // (also when it had shrunk: said once and rotated nothing away, as the daily backup
    // does; against the numbers from before, every copy after it would do so for good)
    if (made && staged.summary.profiles != null) st.lastSummary = staged.summary;
    st.lastRun = { at: now, ok: failed === 0, why, name: staged.name, size: staged.size, warnings: staged.warnings, made, skipped, failed, drives: due.length, secretsLeftOut: staged.secretsLeftOut };
    saveState();
    console.log(`[drive-copies] ${staged.name} (${Math.round(staged.size / 1024)} KB): copied to ${made} of ${due.length} drive(s)${skipped ? `, ${skipped} skipped` : ""}${failed ? `, ${failed} FAILED` : ""}`);
    judge(all, now);
    return st.lastRun;
  })().finally(() => { live.running = null; });
  return live.running;
};

// A health warning only for a copy that keeps FAILING (not a drive that is
// down or full: the drives card already says so, and that is not this).
const judge = (all, now) => {
  const s = getSettings();
  const bad = all.filter((t) => {
    const rec = driveState(t.id);
    if (rec.result !== "failed") return false;
    return now - (rec.lastOkAt || s.enabledAt || now) >= ALERT_AFTER_MS;
  });
  // (one that failed and is away for now, unplugged or not mounted, keeps its warning: it holds a library folder)
  const cfg = config();
  const on = (id, dir) => !!dir && !!driveOf(dir, [{ mount: id }]);
  const away = Object.entries(loadState().drives).some(([id, rec]) => rec.result === "failed" && !all.some((t) => t.id === id)
    && Object.values(cfg.LIBRARIES || {}).flat().some((dir) => on(id, dir)) && !on(id, cfg.BACKUP_DIR));
  deps.health((h) => {
    if (bad.length) h.raise("drive-copies", "warn", `The copy of the household's data could not be written to ${bad.map((t) => t.mount).join(", ")} for 3 days (${driveState(bad[0].id).error}). The older copies there are kept.`, "Backups");
    else if (!away) h.clear("drive-copies", "The copies of the household's data on the drives are being written again.");
  });
};

// The timer's look: switched on, due, nobody watching, no restore, no other backup running.
const tick = async () => {
  const s = getSettings();
  if (!s.enabled) { live.waiting = null; return "off"; }
  if (live.running) return "running";
  if (restoringNow()) { live.waiting = "a restore is under way"; return "restoring"; }
  const now = deps.now();
  const all = (await targets()).filter((t) => !t.covered);
  if (!all.some((t) => isDue(driveState(t.id), now, s.time))) {
    live.waiting = null;
    judge(all, now); // (the drive that failed may have been taken out of use: then no copy is due that would say so)
    return "not due";
  }
  if (deps.watchingNow() > 0) { live.waiting = "someone is watching — the copy waits until nobody is"; return "watching"; }
  if (backup._internals.live.running) { live.waiting = "the daily backup is running"; return "busy"; }
  live.waiting = null;
  await run({ why: "the daily copy" }).catch(() => {});
  return "ran";
};

const start = () => {
  if (live.timer) return;
  const first = setTimeout(() => tick().catch(() => {}), 4 * MIN);
  first.unref?.();
  live.timer = setInterval(() => tick().catch(() => {}), TICK_MS);
  live.timer.unref?.();
};
const stop = () => { if (live.timer) clearInterval(live.timer); live.timer = null; };

// "Make a copy now": every drive, whatever the clock says (but not during a restore).
const runNow = async () => {
  if (restoringNow()) return { error: "A restore is under way — no copies are made until it is done.", status: 409 };
  try {
    const r = await run({ force: true, why: "made by the admin" });
    return { ok: true, run: r };
  } catch (e) {
    return { error: `The copy could not be made: ${short(e)}`, status: 500 };
  }
};

// ---------- for the admin ----------
const status = async () => {
  const s = getSettings();
  const cfg = config();
  const now = deps.now();
  const ts = await targets();
  const st = loadState();
  const main = await backup.listVerified({ dir: cfg.BACKUP_DIR });
  const drives = ts.map((t) => {
    if (t.covered) {
      const newest = main.find((m) => m.verified);
      return {
        id: t.id, name: t.name, mount: t.mount, network: t.network, dir: t.dir, covered: true, answering: t.answering,
        status: newest ? "ok" : "never", lastOkAt: newest ? newest.createdAt : null, lastSize: newest ? newest.size : null, lastName: newest ? newest.name : null,
        note: "The daily backups are on this drive already.",
        copies: main.slice(0, 20).map((m) => ({ name: m.name, size: m.size, createdAt: m.createdAt, ok: !!m.verified, error: m.verified ? null : m.error })),
      };
    }
    const rec = st.drives[t.id] || {};
    const status = rec.result === "ok" ? "ok" : rec.result === "failed" ? "failed" : rec.result === "skipped" ? "skipped" : "never";
    return {
      id: t.id, name: t.name, mount: t.mount, network: t.network, dir: t.dir, covered: false, answering: t.answering,
      status, why: rec.why || null, note: rec.note || null, error: rec.error || null,
      lastOkAt: rec.lastOkAt || null, lastAttemptAt: rec.lastAttemptAt || null, lastName: rec.lastName || null, lastSize: rec.lastSize || null,
      free: rec.free != null ? rec.free : t.free, total: rec.total != null ? rec.total : t.total,
      copies: rec.copies || [],
    };
  });
  let supervised = null;
  try { supervised = deps.supervisor().detect(); } catch {}
  const allDone = drives.filter((d) => !d.covered).every((d) => d.lastOkAt && d.lastOkAt >= latestScheduled(now, s.time));
  return {
    label: SWITCH_LABEL,
    enabled: s.enabled, time: s.time, enabledAt: s.enabledAt,
    serverClock: `${String(new Date(now).getHours()).padStart(2, "0")}:${String(new Date(now).getMinutes()).padStart(2, "0")}`,
    nextAt: s.enabled ? (allDone ? nextScheduled(now, s.time) : Math.max(now, latestScheduled(now, s.time))) : null,
    running: !!live.running, waiting: s.enabled ? live.waiting : null, restoring: restoringNow(),
    keep: KEEP, lastRun: st.lastRun || null,
    mainDir: cfg.BACKUP_DIR,
    drives,
    supervised,
    lastRestore: readJson(path.join(cfg.DATA_DIR, LAST_FILE)),
    confirmWord: CONFIRM_WORD,
  };
};

const locationOf = async (location) => {
  const cfg = config();
  const ts = await targets();
  if (location === MAIN) {
    const t = ts.find((x) => x.covered);
    return { id: MAIN, name: t ? `${t.name} (the daily backups)` : "The daily backups", dir: cfg.BACKUP_DIR, network: false, answering: true };
  }
  const t = ts.find((x) => x.id === location);
  if (!t) return null;
  if (t.covered) return { id: MAIN, name: `${t.name} (the daily backups)`, dir: cfg.BACKUP_DIR, network: false, answering: true };
  return t;
};

// "See what it holds": one copy, read back and checked, with its numbers and files.
const inspect = async ({ location, name } = {}) => {
  if (!backup._internals.isSnapshotName(name)) return { error: "That is not the name of a copy.", status: 400 };
  const loc = await locationOf(location);
  if (!loc) return { error: "That drive is not one Aurora uses — reload.", status: 404 };
  if (loc.answering === false) return { error: "That drive isn't answering right now.", status: 503 };
  const res = await deps.ask("backupInspect", { dir: loc.dir, name }, { timeoutMs: TIMEOUT.list, key: `${loc.id}:drive-copy-read`, low: true });
  if (!res || !res.ok) return { error: res && res.timeout ? "The drive did not answer in time." : `The copy could not be read: ${short(res && res.error)}`, status: 502 };
  const r = res.result;
  if (!r.ok) return { ok: false, location: loc.id, locationName: loc.name, name, createdAt: r.createdAt, size: r.size, damaged: true, error: `This copy is damaged: ${r.error}` };
  return { ok: true, location: loc.id, locationName: loc.name, name, createdAt: r.createdAt, size: r.size, version: r.manifest.version, host: r.manifest.host, kind: r.manifest.kind, summary: r.manifest.summary, warnings: r.manifest.warnings, secretsLeftOut: r.manifest.secretsLeftOut, files: r.manifest.files };
};

// Fetched, checked, staged; the next start puts it in place (lib/restoreboot.js), so
// no store of the running server can write its memory over it.
const restore = async ({ location, name, confirm } = {}) => {
  if (String(confirm || "").trim().toUpperCase() !== CONFIRM_WORD) return { error: `Nothing was restored — type ${CONFIRM_WORD} to confirm.`, status: 400 };
  let by = null;
  try { by = deps.supervisor().detect(); } catch {}
  if (!by) return { error: `${deps.supervisor().NOT_SUPERVISED} Nothing was restored: the server could not start again by itself. With Aurora stopped, run: node src/lib/backup.js restore-live <copy>.`, status: 409 };
  if (restoringNow()) return { error: "A restore is already under way.", status: 409 };
  if (live.running) return { error: "A copy is being written to the drives right now — try again in a minute.", status: 409 };
  if (backup._internals.live.running) return { error: "The daily backup is running right now — try again in a minute.", status: 409 };
  // From here on, the look too: on a slow drive it takes minutes, and a second press (or
  // another copy chosen meanwhile) would wipe what this one has fetched.
  live.restoring = { at: deps.now(), name, location };
  const look = await inspect({ location, name }).catch((e) => ({ error: `Nothing was restored: ${short(e)}`, status: 500 }));
  if (!look.ok) live.restoring = null;
  if (look.status) return look; // (could not be read at all)
  if (!look.ok) return { error: `Nothing was restored: ${look.error}`, status: 409 };
  const cfg = config();
  const pendingDir = path.join(cfg.DATA_DIR, PENDING_DIR);
  let requestedAt = null;
  try {
    fs.rmSync(pendingDir, { recursive: true, force: true });
    const loc = await locationOf(location);
    const dst = path.join(pendingDir, name);
    const res = await deps.ask("backupFetch", { dir: loc.dir, name, dst }, { timeoutMs: TIMEOUT.network, key: `${loc.id}:drive-copy-read`, low: true });
    if (!res || !res.ok) throw new Error(res && res.timeout ? "the drive did not answer in time" : short(res && res.error));
    const v = await backup._internals.live.offLoop("verify", dst);
    if (!v.ok) throw new Error(`the fetched copy failed its check: ${v.error}`);
    requestedAt = deps.now();
    require("./jsonstore").atomicWriteSync(path.join(cfg.DATA_DIR, PENDING_FILE), JSON.stringify({
      name, archive: path.join(PENDING_DIR, name), sha256: res.result.sha256, location: look.location, locationName: look.locationName,
      createdAt: look.createdAt, summary: look.summary, requestedAt, by,
    }, null, 1));
  } catch (e) {
    live.restoring = null;
    try { fs.rmSync(pendingDir, { recursive: true, force: true }); } catch {}
    return { error: `Nothing was restored: ${short(e)}`, status: 500 };
  }
  console.log(`[drive-copies] restore of ${name} from ${look.locationName} staged by the admin — restarting through ${by}`);
  deps.restartSoon(`restore of ${name} from a backup`);
  return { ok: true, restarting: true, by, name, createdAt: look.createdAt, summary: look.summary, requestedAt };
};

module.exports = {
  start, stop, tick, run, runNow, status, inspect, restore, setSettings,
  SWITCH_LABEL, KEEP,
  deps,
  _internals: { live, latestScheduled, nextScheduled, isDue, dirFor, stripSecrets, targets, stage, copyTo, loadState, judge, RETRY_MS, PENDING_FILE, LAST_FILE, PENDING_DIR, reset: () => { live.state = null; live.running = null; live.waiting = null; live.restoring = null; } },
};
