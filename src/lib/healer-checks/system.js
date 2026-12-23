// The slow-moving things around the server: library folders and their files,
// backups, the state of the code on disk, whether alerts can still get out, the
// clock, and how fast Aurora's own records grow.
//
// The `judge…`/pure functions decide, the `check…` functions gather. Anything that
// walks a folder or opens files goes through ctx.slowly (the healer's
// every-few-minutes cache).
"use strict";
// Circular imports, asked for once instead of on every call (lib/lazy.js).
const lazy = require("../lazy");
const librootsLib = lazy(require, "../libroots");
const drivesLib = lazy(require, "../drives");
const fs = require("fs");
const path = require("path");
const { fmtBytes, fmtAge, plural, lookSoon, pressFor } = require("./util");
const { readJson } = require("../util");
const { isTitle, visible } = require("../../media/scanwalk");
const { breathe } = require("../slices");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const slowlyOr = (ctx) => ctx.slowly || ((id, fn) => fn());

// ------------------------------------------------------------ library folders

// observed: [{ kind, dir, ok, entries, indexed }]: `entries` is how many things the
// folder holds now, `indexed` how many titles the library has from it. prev: { dir:
// { ok, since } } (persisted, mutated here).
//   missing     the folder cannot be read at all
//   suspicious  it reads as EMPTY while the library has titles from it: what an
//               unmounted drive's mount point looks like
//   back        it was missing last time and is fine now
// "Away" is sticky: a library scan drops the titles of an away folder from the
// index, and that must not turn "the drive is unplugged" into "the folder is just
// empty". It ends when the folder has something in it again, when the owner has had the
// library rescanned since (`rescannedAt`: "I really did empty it"), or after a week.
// A folder whose drive Aurora itself has set aside for a moment (`paused`) is not judged.
const EMPTY_ACCEPTED_MS = 7 * 24 * 3600 * 1000;
const judgeRoots = (prev, observed, now, rescannedAt = 0) => {
  const out = { missing: [], suspicious: [], back: [], fine: [] };
  for (const r of observed) {
    if (r.paused) { out.fine.push(r); continue; }
    const was = prev[r.dir];
    const stillAway = !!was && was.ok === false && now - (was.since || now) < EMPTY_ACCEPTED_MS && !(rescannedAt > was.since);
    const emptyButIndexed = r.ok && r.entries === 0 && (r.indexed > 0 || stillAway);
    const good = r.ok && !emptyButIndexed;
    const seen = { ...r, indexed: r.indexed || (was && was.indexed) || 0 };
    if (!r.ok) out.missing.push(seen);
    else if (emptyButIndexed) out.suspicious.push(seen);
    else out.fine.push(r);
    if (good && was && was.ok === false && r.entries > 0) out.back.push({ ...r, awayMs: now - (was.since || now) });
    if (!was || was.ok !== good) prev[r.dir] = { ok: good, since: now, indexed: seen.indexed };
    else if (!good && seen.indexed > (was.indexed || 0)) was.indexed = seen.indexed;
  }
  for (const dir of Object.keys(prev)) if (!observed.some((r) => r.dir === dir)) delete prev[dir];
  return out;
};

// files: [{ name, root, size, mtimeMs, duration, exists }] for what the index holds.
// A file under a folder that is away is not judged.
//   gone       in the index, not on disk (its folder IS readable)
//   empty      zero bytes
//   truncated  too small to be a video, or far too small for its length
// A file changed in the last ten minutes may still be copying: left alone.
const TINY = 64 * 1024;
const tooSmall = (f) => f.size < TINY || (f.duration >= 60 && f.size / f.duration < 3000);
const judgeFiles = (files, awayRoots, now) => {
  const away = new Set(awayRoots);
  const out = { gone: [], empty: [], truncated: [], checked: 0 };
  for (const f of files) {
    if (away.has(f.root)) continue;
    out.checked++;
    if (!f.exists) { out.gone.push(f.name); continue; }
    if (now - (f.mtimeMs || 0) < 10 * MIN) continue;
    if (f.size === 0) out.empty.push(f.name);
    else if (tooSmall(f)) out.truncated.push(f.name);
  }
  return out;
};

const readdirSoon = (p, ms) => lookSoon(p, (dir) => fs.promises.readdir(dir, { withFileTypes: true }), ms);
// What lib/drives knows of the drive a library folder is on (it asks the network ones
// from a process of its own, with a deadline): "down", "paused", or null: look yourself.
const driveSays = (dir) => {
  try {
    const o = drivesLib().onPath(dir);
    return !o || !o.network || o.answering ? null : o.paused ? "paused" : "down";
  } catch { return null; }
};

// Every video file the index holds in the folders that can be read now, with its size and
// date, and which entries of those folders the index knows. The scanner has walked all of
// it a few minutes ago (scanner.walkedStat), so the disk is asked only about what is not
// where the walk saw it, or looks wrong: a file that was still being copied then may be
// whole by now.
//   tops: library folder -> its entries, read this round
const gatherFiles = async (scanner, tops, budget = 6000) => {
  const items = [];
  for (const m of scanner.index.movies || []) items.push(m);
  for (const s of scanner.index.shows || []) for (const se of s.seasons || []) for (const ep of se.episodes || []) items.push(ep);
  const roots = [...tops].map(([dir, ents]) => ({ dir, start: path.join(dir, path.sep), here: new Set(ents.map((e) => e.name)), known: new Set() }));
  const files = [];
  const silent = new Set();
  let n = 0;
  for (const it of items) {
    if (++n % 500 === 0) await breathe();
    const e = scanner.resolve(it.id);
    const root = e && roots.find((r) => e.path.startsWith(r.start));
    if (!root) continue; // (in a folder that is away: not judged)
    const top = e.path.slice(root.start.length).split(path.sep, 1)[0];
    root.known.add(top);
    const f = { name: path.basename(e.path), root: root.dir, duration: it.duration || 0, size: 0, mtimeMs: 0, exists: false };
    const saw = (st) => Object.assign(f, { size: st.size, mtimeMs: st.mtimeMs, exists: true });
    const walked = root.here.has(top) && scanner.walkedStat ? scanner.walkedStat(e.path) : null;
    if (walked) saw(walked);
    if (!walked || tooSmall(f)) {
      if (silent.has(root) || budget-- <= 0) continue;
      const st = await lookSoon(e.path, (p) => fs.promises.stat(p));
      if (st === undefined) { silent.add(root); continue; }
      if (st) saw(st); else f.exists = false;
    }
    files.push(f);
  }
  return { files, known: new Map(roots.map((r) => [r.dir, r.known])) };
};

// What a system keeps at the top of a drive for itself: with a whole drive as the library
// folder, a film deleted by hand lies in one of these.
const NOT_TITLES = /^(\$recycle\.bin|recycler|system volume information|lost\+found|#recycle|@recycle|@eadir)$/i;

// Top-level folders of a library folder that hold video files, none of which the
// index knows: a film or a show copied in and not picked up. Folders touched since
// the last scan wait. (A copy keeps the date of the original: when it arrived is ctime.)
const gatherUnscanned = async (scanner, tops, known, config, olderThanMs, now = Date.now()) => {
  const exts = (config.VIDEO_EXTENSIONS || [".mkv", ".mp4"]).map((x) => x.toLowerCase());
  const isVideo = (name) => visible(name) && exts.includes(path.extname(name).toLowerCase());
  const out = [];
  let budget = 4000;
  for (const [root, ents] of tops) {
    const have = known.get(root) || new Set();
    let silent = false;
    const list = async (p) => {
      const ents = silent ? null : await lookSoon(p, (dir) => fs.promises.readdir(dir, { withFileTypes: true }));
      if (ents === undefined) silent = true;
      return ents || [];
    };
    for (const d of ents) {
      if (!d.isDirectory() || have.has(d.name) || !isTitle(d.name) || budget <= 0) continue;
      const dir = path.join(root, d.name);
      const vids = [];
      const walk = async (p, depth) => {
        for (const e of await list(p)) {
          if (budget-- <= 0) return;
          if (e.isFile() && isVideo(e.name)) vids.push(path.join(p, e.name));
          else if (e.isDirectory() && depth < 2 && !e.name.startsWith(".")) await walk(path.join(p, e.name), depth + 1);
        }
      };
      await walk(dir, 0);
      if (!vids.length || vids.some((v) => scanner.idForPath(v))) continue;
      const st = silent ? null : await lookSoon(vids[0], (p) => fs.promises.stat(p));
      if (st && now - Math.max(st.mtimeMs, st.ctimeMs) > olderThanMs) out.push(d.name);
    }
  }
  return out;
};

// When somebody last pressed Rescan and it went through. (The healer's own do not count.)
const rescannedByHand = () => {
  const run = require("../adminactions").list().runs.find((r) => r.action === "rescan" && r.by === "admin" && r.status === "ok");
  return run ? run.startedAt : 0;
};

// The scan (index.scannedAt) before which files were found that a rescan puts right; 0: none.
let wantsScanAfter = 0;

const checkLibrary = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const config = ctx.config || require("../../config");
  const st = ctx.store || require("./store").get();
  const scanner = ctx.scanner || require("../../media/scanner");
  const roots = ctx.roots || librootsLib().roots();
  if (!roots.length) return { status: "info", summary: "no library folders are configured" };
  // every round: can each folder be read, and does it hold anything?
  const observed = [];
  const tops = new Map(); // folder -> its entries
  // how many titles the library has from it: only a folder that is not simply fine needs it
  const titlesIn = (r) => ((r.kind === "movies" ? scanner.index.movies : scanner.index.shows) || []).filter((it) => {
    const e = scanner.resolve(it.id) || (it.seasons && it.seasons[0] && it.seasons[0].episodes[0] && scanner.resolve(it.seasons[0].episodes[0].id));
    return e && librootsLib().isUnder(e.path, [r.dir]);
  }).length;
  for (const r of roots) {
    const says = driveSays(r.dir);
    if (says === "paused") { observed.push({ kind: r.kind, dir: r.dir, paused: true }); continue; }
    const ents = says ? null : await readdirSoon(r.dir, ctx.waitMs);
    if (ents) tops.set(r.dir, ents);
    const entries = ents ? ents.filter((e) => !e.name.startsWith(".")).length : 0;
    observed.push({ kind: r.kind, dir: r.dir, ok: !!ents, entries, indexed: entries && st.data.roots[r.dir] ? 0 : titlesIn(r) });
  }
  const before = JSON.stringify(st.data.roots);
  const j = judgeRoots(st.data.roots, observed, now, ctx.rescannedAt === undefined ? rescannedByHand() : ctx.rescannedAt);
  if (JSON.stringify(st.data.roots) !== before) st.save();
  const findings = [];
  const healed = [];
  let quiet = true; // an unreachable folder is already announced by the health alerts (Disk)
  for (const r of j.missing) {
    findings.push({ level: "fail", title: "A library folder is not there", text: `The ${r.kind} folder ${r.dir} cannot be read — the drive is unplugged, asleep or not mounted. Nothing on it can be played until it is back. Its titles are NOT deleted: progress, watch history and the downloads list are kept, and the library is rescanned the moment the folder returns.`, evidence: `${plural(r.indexed, "title")} in the library come from it`, setting: "Plug the drive back in (or wake / mount it). Nothing else is needed." });
  }
  for (const r of j.suspicious) {
    quiet = false; // health sees a readable folder here and says nothing
    findings.push({ level: "fail", title: "A library folder looks empty", text: `The ${r.kind} folder ${r.dir} can be opened but is EMPTY, while the library has ${plural(r.indexed, "title")} from it. That is what a drive that is not mounted looks like. It is being treated as a missing drive, not as a library somebody emptied.`, evidence: `0 entries on disk, ${r.indexed} in the library`, setting: "Mount the drive. If you really did empty the folder, press Rescan the library.", press: pressFor("rescan") });
  }
  for (const r of j.back) {
    const f = { level: "info", title: "A library folder is back", text: `The ${r.kind} folder ${r.dir} is readable again after ${fmtAge(r.awayMs)}.` };
    if (ctx.repair) {
      const rep = ctx.repair("rescan", { subject: r.dir, why: `${r.dir} came back after ${fmtAge(r.awayMs)}` });
      f.did = rep.sentence;
      if (rep.ran) healed.push(`rescanned the library (${r.dir} came back)`);
      else f.press = rep.press;
    }
    findings.push(f);
  }
  // every few minutes: the files themselves
  const away = [...j.missing, ...j.suspicious, ...observed.filter((r) => r.paused)].map((r) => r.dir);
  if (wantsScanAfter && scanner.index.scannedAt !== wantsScanAfter && ctx.forget) ctx.forget("library-files"); // it has been: look again
  const deep = await slowlyOr(ctx)("library-files", async () => {
    const scannedAt = scanner.index.scannedAt || 0;
    for (const dir of away) tops.delete(dir);
    const { files, known } = ctx.files ? { files: ctx.files, known: new Map() } : await gatherFiles(scanner, tops);
    const verdict = judgeFiles(files, away, Date.now());
    let unscanned = [];
    try { unscanned = ctx.unscanned || await gatherUnscanned(scanner, tops, known, config, 2 * (config.SCAN_INTERVAL_MS || 10 * MIN) + MIN, now); } catch {}
    wantsScanAfter = verdict.gone.length || unscanned.length ? scannedAt : 0;
    return { ...verdict, unscanned };
  }, 10 * MIN);
  const list = (a) => `${a.slice(0, 4).map((n) => `“${n}”`).join(", ")}${a.length > 4 ? ` and ${a.length - 4} more` : ""}`;
  if (deep.gone.length) findings.push({ level: "warn", title: "Files in the library that are no longer on disk", text: `${list(deep.gone)} ${deep.gone.length === 1 ? "is" : "are"} listed in the library but the file is gone (its folder is fine). They will fail to play until the library is rescanned.`, evidence: plural(deep.gone.length, "file"), press: pressFor("rescan") });
  if (deep.empty.length) findings.push({ level: "warn", title: "Empty video files", text: `${list(deep.empty)} ${deep.empty.length === 1 ? "is" : "are"} zero bytes long — a copy or a download that never wrote anything.`, evidence: plural(deep.empty.length, "file"), setting: "Delete the file and get it again (ask for it in Aurora)." });
  if (deep.truncated.length) findings.push({ level: "warn", title: "Video files that look cut short", text: `${list(deep.truncated)} ${deep.truncated.length === 1 ? "is" : "are"} far too small for a video of that length — probably a copy that was interrupted.`, evidence: plural(deep.truncated.length, "file"), setting: "Replace the file with a complete copy." });
  if (deep.unscanned.length) findings.push({ level: "warn", title: "New folders the library has not picked up", text: `${list(deep.unscanned)} ${deep.unscanned.length === 1 ? "has" : "have"} video files in ${deep.unscanned.length === 1 ? "it" : "them"} but ${deep.unscanned.length === 1 ? "is" : "are"} not in the library after two scans.`, evidence: plural(deep.unscanned.length, "folder"), press: pressFor("rescan") });
  const status = findings.some((f) => f.level === "fail") ? "fail" : findings.some((f) => f.level === "warn") ? "warn" : "ok";
  const bad = j.missing.length + j.suspicious.length;
  return {
    status, quiet,
    summary: bad
      ? `${bad} of ${roots.length} library folders ${bad === 1 ? "is" : "are"} away: ${[...j.missing, ...j.suspicious].map((r) => r.dir).join(", ")}`
      : `${plural(roots.length, "library folder")} readable · ${plural(deep.checked, "file")} checked: ${deep.gone.length} gone, ${deep.empty.length + deep.truncated.length} damaged, ${deep.unscanned.length} not yet in the library`,
    findings, healed: healed.join("; ") || null,
  };
};

// ------------------------------------------------------------ backups

// x: { enabled, newestAt, newestVerified, newestOkAt, sameDisk, maxAgeH, count, firstSeenAt }
// or { enabled, away, newestOkAt }. (firstSeenAt, and the newest backup seen while there is
// nothing to look at: lib/health.js)
const judgeBackups = (x, now) => {
  if (!x.enabled) return { status: "info", stale: false, text: "switched off in config.json (\"backups\": false)" };
  if (!x.count && !(x.firstSeenAt && now - x.firstSeenAt > x.maxAgeH * HOUR)) return { status: "ok", stale: false, none: true, text: "no backup has been made yet" };
  const age = now - (x.newestOkAt || 0);
  const stale = !x.newestOkAt || age > x.maxAgeH * HOUR;
  return { status: stale || x.newestVerified === false ? "warn" : "ok", stale, age, broken: x.newestVerified === false, text: null };
};

// The restore drill (lib/backup.js drill), judged. x: { drill, drillOkAt, oldestAt
// }: the last attempt, the last one that worked, the age of the oldest snapshot. {
// words, finding? }
//   the last test failed                      fail
//   never tested, and backups are a week old  warn (the weekly round should have)
//   last good test over 30 days ago           warn
const DRILL_STALE_MS = 30 * DAY;
const judgeDrill = (x, now) => {
  const last = x.drill || null;
  if (last && last.ok === false && last.snapshot) {
    return { words: "the last restore test FAILED", finding: { level: "fail", title: "A test restore of the backup failed", text: `Restoring ${last.snapshot} into a temporary folder did not work: ${last.error}. If the data were lost today this backup might not bring it back.`, evidence: `tested ${fmtAge(now - last.at)} ago`, press: pressFor("backup-now"), setting: "Server → Backups: make a copy now, then try one." } };
  }
  const okAt = (last && last.ok ? last.at : 0) || x.drillOkAt || 0;
  if (!okAt) {
    if (x.oldestAt && now - x.oldestAt > 8 * DAY) return { words: "a restore has never been tested", finding: { level: "warn", title: "No restore has ever been tested", text: "There are backups, but none has been restored yet, even as a test. A test takes a few seconds and touches nothing live.", press: pressFor("backup-drill") } };
    return { words: "a restore has not been tested yet" };
  }
  if (now - okAt > DRILL_STALE_MS) return { words: `a restore was last tested ${fmtAge(now - okAt)} ago`, finding: { level: "warn", title: "The restore test is overdue", text: `A restore was last tested ${fmtAge(now - okAt)} ago (it should run every week by itself).`, evidence: `last good test ${fmtAge(now - okAt)} ago`, press: pressFor("backup-drill") } };
  return { words: `a restore was tested ${fmtAge(now - okAt)} ago` };
};

const checkBackups = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const config = ctx.config || require("../../config");
  const st = ctx.store || require("./store").get();
  const x = ctx.backup || await slowlyOr(ctx)("backups", async () => {
    const backup = require("../backup");
    if (!config.BACKUPS) return { enabled: false };
    let maxAgeH = 48;
    let firstSeenAt = 0;
    let lastSeen = 0;
    try {
      const health = require("../health")._internals;
      maxAgeH = health.thresholds(config.HEALTH || {}).backupMaxAgeHours;
      ({ firstSeenAt, newestBackupAt: lastSeen } = health.live.store.data);
    } catch {}
    const says = driveSays(config.BACKUP_DIR);
    const list = says ? [] : await backup.listVerified();
    // A folder that cannot be reached is not an empty one (a NAS that restarts). One more
    // backup into it would only fail, and that is told as urgent.
    if (says || (!list.length && lastSeen && !(await readdirSoon(config.BACKUP_DIR)))) return { enabled: true, away: says || "down", newestOkAt: lastSeen || null };
    const newest = list[0] || null;
    const ok = list.find((s) => s.verified) || null;
    const loc = backup.locations(config);
    const state = backup._internals.readState(config.DATA_DIR);
    return {
      enabled: true, firstSeenAt, count: list.length, newestAt: newest ? newest.createdAt : null, newestVerified: newest ? !!newest.verified : null, newestName: newest ? newest.name : null, newestOkAt: ok ? ok.createdAt : null,
      // "same disk" = no location at all is off the data's volume (the backup folder, or the second one)
      sameDisk: loc.offDisk ? false : true, mirrorDir: loc.mirrorDir, mirror: backup._internals.live.mirror || null,
      drill: state.lastDrill || null, drillOkAt: state.lastDrillOkAt || null, oldestAt: list.length ? Math.min(...list.map((s) => s.createdAt)) : null,
      maxAgeH,
    };
  }, 10 * MIN);
  if (x.away) return { status: x.away === "paused" ? "ok" : "warn", quiet: true, summary: `${x.away === "paused" ? "the drive with the backups is being tuned" : "the backup folder cannot be reached just now"}${x.newestOkAt ? ` · the newest working backup in it is ${fmtAge(now - x.newestOkAt)} old` : ""}` };
  const j = judgeBackups(x, now);
  if (j.text && !j.none) return { status: j.status, summary: j.text, quiet: true };
  const findings = [];
  let healed = null;
  if (j.none) {
    // first day of a new server: the daily round makes one; nothing to say yet
    return { status: "ok", summary: j.text, quiet: true };
  }
  if (j.broken) findings.push({ level: "warn", title: "The newest backup is damaged", text: `The newest snapshot (${x.newestName}) does not pass its check — a file inside does not match its checksum. An older good one is ${x.newestOkAt ? `${fmtAge(now - x.newestOkAt)} old` : "not available"}.`, evidence: "checksum mismatch", press: pressFor("backup-now") });
  if (j.stale) {
    const f = { level: "warn", title: "The backups are old", text: `The newest working backup is ${x.newestOkAt ? `${fmtAge(j.age)} old` : "missing"}; one should be made every day (the line is ${x.maxAgeH} hours).`, evidence: `${plural(x.count, "snapshot")} in the folder` };
    if (ctx.repair) {
      const r = ctx.repair("backup-now", { subject: "stale", why: `the newest working backup is ${x.newestOkAt ? fmtAge(j.age) : "missing"} (line: ${x.maxAgeH} h)` });
      f.did = r.sentence;
      if (r.ran) { healed = "started a backup"; if (ctx.forget) ctx.forget("backups"); }
      else f.press = r.press;
    } else f.press = pressFor("backup-now");
    findings.push(f);
  }
  // same disk as the data: worth knowing, said ONCE as a finding, then only in the summary
  if (x.sameDisk !== false && !st.data.notes.backupSameDisk) {
    st.data.notes.backupSameDisk = now;
    st.save();
    findings.push({ level: "info", title: "Backups share a disk with the data", text: "Every backup is on the same disk as the data it copies. That protects against a damaged file or a mistake, not against losing the disk.", setting: "Set \"backupMirrorDir\" in config.json to a folder on another drive, a NAS or a synced folder: every snapshot is then copied there too. (Said once; it stays under Server → Checks.)" });
  }
  // the second location, when one is set, must really be receiving copies
  let status = j.status;
  if (x.mirror && x.mirror.ok === false) {
    status = status === "ok" ? "warn" : status;
    findings.push({ level: "warn", title: "The second backup location is not being written", text: `The last snapshot could not be copied to ${x.mirror.dir || x.mirrorDir}: ${x.mirror.error}. Until it is reachable the backups exist only in the first folder.`, evidence: "copy or check failed", press: pressFor("backup-now") });
  }
  // a backup nobody has ever restored is a hope, not a backup
  const d = judgeDrill(x, now);
  if (d.finding) {
    findings.push(d.finding);
    if (d.finding.level === "fail") status = "fail";
    else if (d.finding.level === "warn" && status === "ok") status = "warn";
  }
  return {
    status, quiet: true, // health alerts already announce a stale backup (and a failed restore test)
    summary: `newest working backup ${x.newestOkAt ? `${fmtAge(now - x.newestOkAt)} old` : "missing"}${x.count ? ` · newest snapshot ${x.newestVerified ? "passes its check" : "FAILS its check"}` : ""} · ${plural(x.count, "snapshot")}${x.sameDisk !== false ? " · on the same disk as the data" : " · on a different disk from the data"} · ${d.words}`,
    findings, healed,
  };
};

// ------------------------------------------------------------ update state

// What package-lock.json says should be installed against what npm recorded as
// installed (node_modules/.package-lock.json). Developer-only packages are skipped
// (the server installs with --omit=dev), optional ones too. Returns the names out of
// step. Versions, not file dates: a checkout or a copy resets every date.
const lockDrift = (lock, installed) => {
  const want = (lock && lock.packages) || {};
  const have = (installed && installed.packages) || null;
  if (!have) return null; // never installed with a modern npm: nothing to compare
  const out = [];
  for (const [p, meta] of Object.entries(want)) {
    if (!p || !p.startsWith("node_modules/") || !meta || meta.dev || meta.optional || meta.devOptional || meta.peer) continue;
    const got = have[p];
    if (!got) out.push(`${p.slice(13)} (missing)`);
    else if (meta.version && got.version && meta.version !== got.version) out.push(`${p.slice(13)} (${got.version} installed, ${meta.version} wanted)`);
  }
  return out;
};

let driftMemo = { key: "", drift: null };
const gatherDrift = (root) => {
  const a = path.join(root, "package-lock.json");
  const b = path.join(root, "node_modules", ".package-lock.json");
  let key = "";
  try { key = `${fs.statSync(a).mtimeMs}|${fs.existsSync(b) ? fs.statSync(b).mtimeMs : 0}`; } catch { return null; }
  if (key === driftMemo.key) return driftMemo.drift;
  const drift = lockDrift(readJson(a), readJson(b));
  driftMemo = { key, drift };
  return drift;
};

// Is the fix to the torrent library in place? (tools/patch-webtorrent.js writes the
// marker; an `npm install` puts the unpatched file back.)
const patchApplied = (root) => {
  try { return /AURORA-PATCH/.test(fs.readFileSync(path.join(root, "node_modules", "webtorrent", "lib", "torrent.js"), "utf8")); } catch { return null; }
};

// x: { available, behind, restartNeeded, running, local, offline, drift: [..]|null, patched: true|false|null }
const judgeUpdates = (x) => {
  const findings = [];
  if (x.restartNeeded) findings.push({ level: "warn", title: "A restart is pending", text: `The code on disk is newer than the code that is running (${String(x.running || "").slice(0, 7)} is running, ${String(x.local || "").slice(0, 7)} is on disk). Fixes that were pulled are not live until Aurora restarts.`, evidence: "running commit ≠ on-disk commit", press: pressFor("restart") });
  if (x.drift && x.drift.length) findings.push({ level: "warn", title: "Dependencies are out of step", text: `${plural(x.drift.length, "package")} in node_modules ${x.drift.length === 1 ? "does" : "do"} not match package-lock.json: ${x.drift.slice(0, 4).join(", ")}${x.drift.length > 4 ? "…" : ""}. An update changed the dependencies and they were not installed.`, evidence: `${x.drift.length} out of step`, press: pressFor("npm-install") });
  if (x.available) findings.push({ level: "info", title: "An update is available", text: `GitHub has a newer version${x.behind ? ` (${plural(x.behind, "commit")} ahead of this server)` : ""}.`, press: pressFor("update-all") });
  return findings;
};

const checkUpdates = async (ctx = {}) => {
  const config = ctx.config || require("../../config");
  const x = ctx.update || await slowlyOr(ctx)("updates", async () => {
    const uc = require("../updatecheck");
    const r = await uc.check(false); // its own cache: GitHub is asked once an hour at most
    let behind = null;
    if (r.available && r.remote) {
      // only when that commit is already here (after a fetch); never a fetch from this check
      const n = await uc._internals.git(["rev-list", "--count", `HEAD..${r.remote}`]);
      if (n && /^\d+$/.test(n)) behind = Number(n);
    }
    return { available: !!r.available, behind, restartNeeded: !!r.restartNeeded, running: r.running, local: r.local, offline: r.error === "offline", drift: gatherDrift(config.ROOT), patched: require("../torrentgate").enabled() ? patchApplied(config.ROOT) : null };
  });
  const findings = judgeUpdates(x);
  let healed = null;
  if (x.patched === false) {
    const f = { level: "warn", title: "The download engine's patch is missing", text: "The small fix Aurora applies to its torrent library is not in place — an install put the original file back. Without it, streaming from a torrent can wedge under load. Once re-applied it takes effect at the next restart.", evidence: "no AURORA-PATCH marker in node_modules/webtorrent/lib/torrent.js" };
    if (ctx.repair) {
      const r = ctx.repair("patch-webtorrent", { subject: "missing", why: "the patch marker is missing from the installed torrent library" });
      f.did = r.sentence;
      if (r.ran) { healed = "re-applied the download engine patch (live after a restart)"; if (ctx.forget) ctx.forget("updates"); }
      else f.press = r.press;
    } else f.press = pressFor("patch-webtorrent");
    findings.push(f);
  }
  const bits = [
    x.offline ? "GitHub could not be asked" : x.available ? `an update is available${x.behind ? ` (${x.behind} commits)` : ""}` : "up to date with GitHub",
    x.restartNeeded ? "restart pending" : "running the code that is on disk",
    x.drift == null ? "dependencies not comparable" : x.drift.length ? `${x.drift.length} dependencies out of step` : "dependencies match the lock file",
  ];
  return { status: findings.some((f) => f.level === "warn") ? "warn" : "ok", summary: bits.join(" · "), findings, healed };
};

// ------------------------------------------------------------ alert delivery

// channels: ["ntfy", …]; outcomes: { ntfy: { lastOkAt, lastFailAt, lastError, failsInARow } }
// push: { ok, fail, gone, subs }
const judgeDelivery = (channels, outcomes, push, now) => {
  const findings = [];
  if (!channels.length) {
    findings.push({ level: "info", title: "Alerts have nowhere to go", text: "No alert channel is set up, so nobody is told when something breaks — it only shows on this page.", setting: "Add \"notifications\": { \"ntfy\": { \"topic\": \"…\" } } (or Telegram) to config.json." });
  }
  for (const ch of channels) {
    const o = outcomes[ch];
    if (!o || (!o.lastOkAt && !o.lastFailAt)) continue;
    if (o.lastFailAt > (o.lastOkAt || 0)) {
      findings.push({ level: "warn", title: `Alerts through ${ch} are failing`, text: `The last alert sent through ${ch} did not get out (${o.lastError || "no reason given"}), ${fmtAge(now - o.lastFailAt)} ago${o.lastOkAt ? `; the last one that did was ${fmtAge(now - o.lastOkAt)} ago` : "; none has ever got through since the server started keeping count"}. If something breaks now, you may not hear about it.`, evidence: `${o.failsInARow || 1} failed in a row`, setting: "Check \"notifications\" in config.json, then prove it:", press: pressFor("notify-test") });
    }
  }
  if (push && push.fail >= 5 && push.fail > push.ok) {
    findings.push({ level: "warn", title: "Phone notifications are failing in bulk", text: `${push.fail} of the last ${push.fail + push.ok} notifications to phones and browsers failed in the last day.`, evidence: `${push.ok} sent, ${push.fail} failed, ${push.gone} subscriptions dropped`, setting: "Look at the Clock line, and set \"pushContact\" in config.json to \"mailto:you@example.com\"." });
  }
  return findings;
};

const checkDelivery = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const st = ctx.store || require("./store").get();
  const notify = ctx.notify || require("../notify");
  const channels = notify.channels();
  // what this process saw, over what the last one left behind
  const seen = notify.outcomes ? notify.outcomes() : {};
  const known = st.data.delivery;
  let changed = false;
  for (const [ch, o] of Object.entries(seen)) {
    const k = known[ch] || {};
    const next = { lastOkAt: Math.max(o.lastOkAt || 0, k.lastOkAt || 0), lastFailAt: Math.max(o.lastFailAt || 0, k.lastFailAt || 0), lastError: o.lastFailAt >= (k.lastFailAt || 0) ? o.lastError : k.lastError, failsInARow: o.failsInARow };
    if (JSON.stringify(next) !== JSON.stringify(k)) { known[ch] = next; changed = true; }
  }
  if (changed) st.save();
  const signals = ctx.signals || require("../signals");
  const tally = signals.byKey("push", DAY, now);
  const push = { ok: tally.get("ok") || 0, gone: tally.get("gone") || 0, fail: [...tally].filter(([k]) => k.startsWith("fail:")).reduce((n, [, c]) => n + c, 0), subs: 0 };
  try { push.subs = ctx.subs != null ? ctx.subs : (require("../push")._internals.store.data.subs || []).length; } catch {}
  const findings = judgeDelivery(channels, known, push, now);
  const chLine = channels.length
    ? channels.map((ch) => { const o = known[ch]; return !o || (!o.lastOkAt && !o.lastFailAt) ? `${ch}: nothing sent yet` : o.lastFailAt > (o.lastOkAt || 0) ? `${ch}: last send FAILED ${fmtAge(now - o.lastFailAt)} ago` : `${ch}: last sent ${fmtAge(now - o.lastOkAt)} ago`; }).join(" · ")
    : "no alert channel";
  return {
    status: findings.some((f) => f.level === "warn") ? "warn" : channels.length ? "ok" : "info",
    summary: `${chLine} · push: ${plural(push.subs, "device")}, ${push.ok} sent and ${push.fail} failed in 24 h`,
    findings,
  };
};

// ------------------------------------------------------------ clock

// skews: [ms], (a server's Date header) − (this machine's clock), from HTTPS answers
// the healer already had. The median, so one provider with a wrong clock does not
// decide. Date headers are whole seconds: anything under a few seconds is noise.
const judgeClock = (skews) => {
  const s = (skews || []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return { status: "info", skewMs: null };
  const skewMs = s[Math.floor(s.length / 2)];
  const off = Math.abs(skewMs);
  return { status: off > 120000 ? "fail" : off > 45000 ? "warn" : "ok", skewMs };
};

const checkClock = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const reading = ctx.reading === undefined ? null : ctx.reading; // { skews, at }
  if (!reading || !reading.skews || !reading.skews.length || now - reading.at > 30 * MIN) {
    return { status: "info", summary: "no reading yet — the clock is compared with the Upstream check's answers, and none has arrived" };
  }
  const j = judgeClock(reading.skews);
  const sec = Math.round(Math.abs(j.skewMs) / 1000);
  const dir = j.skewMs > 0 ? "behind" : "ahead";
  if (j.status === "ok") return { status: "ok", summary: `within ${Math.max(sec, 1)} s of the outside world (${reading.skews.length} answers compared)` };
  return {
    status: j.status,
    summary: `the server's clock is ${fmtSkew(sec)} ${dir}`,
    findings: [{ level: j.status, title: "The server's clock is wrong", text: `This machine's clock is ${fmtSkew(sec)} ${dir} of the real time. More than about two minutes breaks notifications to phones (their signature expires) and sign-in with Google.`, evidence: `${j.skewMs > 0 ? "+" : "−"}${sec} s against ${reading.skews.length} outside servers`, setting: "Windows: Settings → Time & language → Date & time → Sync now (and switch on “Set time automatically”). Linux: timedatectl set-ntp true." }],
  };
};
const fmtSkew = (sec) => (sec >= 120 ? `${Math.round(sec / 60)} minutes` : `${sec} seconds`);

// ------------------------------------------------------------ data growth

// What is "big" for each kind of thing Aurora keeps.
const SANE = { store: 25 * 1024 ** 2, db: 250 * 1024 ** 2, usage: 120 * 1024 ** 2, log: 200 * 1024 ** 2, perf: 20 * 1024 ** 2 };
const OLD_LOG_SAY_BYTES = 50 * 1024 ** 2; // an old set-aside log this big is named, with how to delete it

// SQLite's log beside its database goes up to 64 MB and starts over
// (lib/sqlitestore.js): that is not growth.
const STARTS_OVER = /-wal$/;

// samples: [{ at, bytes }] oldest first. Fast = grew by half AND by 5 MB in a day.
const growthOf = (samples, now) => {
  const s = (samples || []).filter((x) => now - x.at <= DAY + HOUR);
  if (s.length < 2 || now - s[0].at < 6 * HOUR) return { fast: false, perDay: null };
  const first = s[0];
  const last = s[s.length - 1];
  const perDay = ((last.bytes - first.bytes) / Math.max(1, last.at - first.at)) * DAY;
  return { fast: perDay >= 5 * 1024 ** 2 && first.bytes > 0 && perDay / first.bytes >= 0.5, perDay };
};

// items: [{ name, kind, bytes }]; history: { name: [{at, bytes}] } (mutated: one sample an hour, two days kept)
const judgeGrowth = (items, history, now) => {
  const big = [];
  const fast = [];
  for (const it of items) {
    const h = history[it.name] || (history[it.name] = []);
    if (!h.length || now - h[h.length - 1].at >= HOUR) h.push({ at: now, bytes: it.bytes });
    while (h.length > 50) h.shift();
    if (it.bytes > (SANE[it.kind] || SANE.store)) big.push(it);
    const g = growthOf(h, now);
    if (g.fast && !STARTS_OVER.test(it.name)) fast.push({ ...it, perDay: g.perDay });
  }
  for (const k of Object.keys(history)) if (!items.some((i) => i.name === k)) delete history[k];
  return { big, fast };
};

const folderBytes = async (dir, budget = { left: 5000 }) => {
  let total = 0;
  const ents = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of ents) {
    if (budget.left-- <= 0) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await folderBytes(p, budget);
    else { const st = await fs.promises.stat(p).catch(() => null); if (st) total += st.size; }
  }
  return total;
};

const checkGrowth = async (ctx = {}) => {
  const config = ctx.config || require("../../config");
  const st = ctx.store || require("./store").get();
  const r = await slowlyOr(ctx)("growth", async () => {
    const items = ctx.items ? ctx.items.slice() : [];
    if (!ctx.items) {
      const names = await fs.promises.readdir(config.DATA_DIR).catch(() => []);
      for (const f of names) {
        // An old set-aside log (server-stdout.log.1; the keeper names its own .r1/.r2) is
        // reported below, never touched. aurora.db and its WAL are the SQLite stores.
        const kind = /\.json$/.test(f) ? "store" : /\.db(-wal)?$/.test(f) ? "db" : /\.log$/.test(f) ? "log" : /\.log\.\d+$/.test(f) ? "old-log" : null;
        if (!kind) continue;
        const s = await fs.promises.stat(path.join(config.DATA_DIR, f)).catch(() => null);
        if (s && s.isFile()) items.push({ name: f, kind, bytes: s.size });
      }
      items.push({ name: "usage/", kind: "usage", bytes: await folderBytes(path.join(config.DATA_DIR, "usage")) });
      items.push({ name: "cache/perf/", kind: "perf", bytes: await folderBytes(path.join(config.CACHE_DIR, "perf")) });
    }
    // the one thing here that is DESIGNED to be trimmed: usage keeps three monthly files
    // (lib/usage.js prune)
    let trimmed = null;
    try {
      const usage = ctx.usage || require("../usage");
      const before = (await fs.promises.readdir(usage.DIR).catch(() => [])).filter((f) => /^events-\d{4}-\d{2}\.jsonl$/.test(f)).length;
      if (before > (usage.KEEP_MONTHS || 3)) { usage.prune(); trimmed = `deleted ${plural(before - (usage.KEEP_MONTHS || 3), "old month")} of usage statistics (three are kept)`; }
    } catch {}
    const j = judgeGrowth(items, st.data.growth, Date.now());
    st.save();
    return { items, ...j, trimmed };
  }, 30 * MIN);
  const findings = [];
  // An old log nothing rotates: said, with how to delete it, and left alone (deleting
  // what nobody has looked at cannot be undone).
  for (const it of r.items.filter((i) => i.kind === "old-log" && i.bytes >= OLD_LOG_SAY_BYTES)) {
    const where = path.join(config.DATA_DIR || "data", it.name);
    findings.push({
      level: "warn", title: `An old log of ${fmtBytes(it.bytes)} in data/ — you can delete it`,
      text: `${it.name} (${fmtBytes(it.bytes)}) is an old log set aside before this version, which rotates its own as .r1/.r2 and caps them. Aurora does not need it and will not delete it.`,
      evidence: fmtBytes(it.bytes),
      setting: `Delete it by hand when you have looked at it: ${process.platform === "win32" ? `del "${where}"` : `rm '${where}'`}`,
    });
  }
  for (const it of r.big) {
    if (it.kind === "old-log") continue;
    findings.push({
      level: "warn", title: `${it.name} is large`, text: it.kind === "log"
        ? `${it.name} has grown to ${fmtBytes(it.bytes)}. It is written by whatever starts Aurora (pm2 or a start script), not by Aurora — the healer does not touch it.`
        : it.kind === "usage"
          ? `The usage statistics folder holds ${fmtBytes(it.bytes)}. Each month is capped at 30 MB and only three months are kept, so this should not happen.`
          : it.kind === "db"
            ? `${it.name} is ${fmtBytes(it.bytes)}. It holds the stores kept in SQLite (viewing sessions, history, downloads, statistics); only changes are written, but this is far more than they should need.`
            : `${it.name} is ${fmtBytes(it.bytes)}. It is rewritten whole on every save, so saving gets slower as it grows.`,
      evidence: fmtBytes(it.bytes),
      setting: it.kind === "log" ? "Stop Aurora, delete or rotate the file, start it again (pm2: pm2 flush)." : "Nothing to press — tell whoever maintains Aurora; this file should not get this big.",
    });
  }
  for (const it of r.fast) {
    if (r.big.some((b) => b.name === it.name)) continue;
    findings.push({ level: "warn", title: `${it.name} is growing fast`, text: `${it.name} is growing by about ${fmtBytes(it.perDay)} a day (now ${fmtBytes(it.bytes)}).`, evidence: `${fmtBytes(it.perDay)} per day`, setting: it.kind === "log" ? "Something is logging in a loop — Server → Server log says what." : "Server → Server log may say what is writing so much." });
  }
  const total = r.items.reduce((n, i) => n + i.bytes, 0);
  const top = r.items.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((i) => `${i.name} ${fmtBytes(i.bytes)}`).join(", ");
  return {
    status: findings.length ? "warn" : "ok",
    summary: `${fmtBytes(total)} of records, statistics and logs${top ? ` (${top})` : ""}`,
    findings, healed: r.trimmed,
  };
};

// ------------------------------------------------------------ data safety

// lib/jsonstore.js status(), judged. x: { stores, safeMode: [names], unsaved:
// [names], recoveries: [{ at, store, safeMode, source, acknowledged, … }] }
//   a store in SAFE MODE            fail: it is not being saved, by design,
//                                   until the admin decides
//   a store that cannot be saved    fail once it has lasted a minute
//   a recovery nobody has read yet  warn, with what was lost
const judgeStores = (x, now, sentence = (r) => `${r.store} was recovered`) => {
  const findings = [];
  for (const name of x.safeMode || []) {
    const s = (x.stores || []).find((y) => y.name === name) || {};
    findings.push({
      level: "fail", title: `${name} is in safe mode`,
      text: `${name} could not be read when Aurora started (${(s.safeMode && s.safeMode.problem) || "damaged"}) and no good copy exists — no last-good copy and no backup. Aurora shows its defaults for it and writes NOTHING to that file, so the damaged file cannot be replaced by an empty one.${name === "profiles.json" ? " People see an empty house, and what they watch now is not kept." : name === "settings.json" ? " The sign-in wall is closed meanwhile." : " Everyone has to sign in again, and sign-ins are not kept across a restart."}`,
      evidence: s.safeMode && s.safeMode.keptAs ? `the damaged file is kept as ${s.safeMode.keptAs}` : "the file was empty",
      setting: "Server → Checks: put back a backup, or press \"Start it empty\".",
    });
  }
  for (const name of x.unsaved || []) {
    const s = (x.stores || []).find((y) => y.name === name) || {};
    const forMs = now - (s.unsavedSince || now);
    if (forMs < MIN) continue; // a scanner holding the file for a moment
    findings.push({ level: "fail", title: `${name} cannot be saved`, text: `Aurora has been unable to write ${name} for ${fmtAge(forMs)} (${plural(s.failures || 0, "attempt")}). It keeps trying; what changed since exists only in memory and would be lost if the server stopped now.`, evidence: `unsaved for ${fmtAge(forMs)}`, setting: "Look at the Disk line and the folder's permissions; do not restart until this stops." });
  }
  const fresh = (x.recoveries || []).filter((r) => !r.acknowledged && !r.safeMode);
  for (const r of fresh.slice(0, 5)) {
    findings.push({ level: "warn", title: `${r.store} was damaged and recovered`, text: sentence(r), evidence: `${fmtAge(now - r.at)} ago`, setting: "Server → Checks → I have read it, once you have." });
  }
  const worstLevel = findings.some((f) => f.level === "fail") ? "fail" : findings.length ? "warn" : "ok";
  const kept = (x.stores || []).filter((s) => s.kind !== "cache");
  const summary = worstLevel === "ok"
    ? `${plural(kept.length, "store")} saved and readable, each with a last-good copy · ${plural((x.recoveries || []).length, "recovery", "recoveries")} on record`
    : [x.safeMode && x.safeMode.length ? `SAFE MODE: ${x.safeMode.join(", ")}` : null, findings.some((f) => /cannot be saved/.test(f.title)) ? "a store cannot be saved" : null, fresh.length ? `${plural(fresh.length, "recovery", "recoveries")} to read` : null].filter(Boolean).join(" · ");
  return { status: worstLevel, summary, findings };
};

const checkStores = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const js = require("../jsonstore");
  const x = ctx.stores || js.status();
  return { ...judgeStores(x, now, js.recoverySentence), quiet: true }; // announced once at boot through the health alerts
};

// ------------------------------------------------------------ the supervisor

// Who restarts the server (lib/supervisor.js info()), judged:
//   nothing supervises it        a crash or a hang lasts until somebody
//                                notices: the finding names the fix
//   the keeper has given up      fail (the server is up only because a slow retry
//                                worked)
//   3+ crashes or hangs in a day warn, with the last reason
//   started by hand              supervised, but gone after a reboot: info
const RESTARTS_WARN = 3;
const judgeSupervisor = (x) => {
  const findings = [];
  if (!x || !x.supervised) {
    findings.push({
      level: "warn", title: "Nothing restarts Aurora if it stops",
      text: "Nothing on this computer starts Aurora again. If it crashes, it stays down until somebody starts it, and that is why Restart is off.",
      evidence: "no keeper, pm2 or systemd in this process's environment",
      setting: "Start Aurora through its keeper: start-aurora.cmd (Windows) or the systemd unit in deploy/linux — the steps are in docs/operations.md.",
    });
    return { status: "warn", summary: "nothing starts Aurora again if it stops", findings };
  }
  const bits = [`supervised by ${x.byWords || x.by}`];
  let status = "ok";
  if (x.restartsLastDay != null) bits.push(`${plural(x.restartsLastDay, "restart")} in the last day`);
  if (x.lastExitWords) bits.push(`last: ${x.lastExitWords}`);
  if (x.state === "parked") {
    status = "fail";
    findings.push({ level: "fail", title: "Aurora keeps crashing", text: `The keeper gave up on quick restarts because the server kept dying${x.lastExitWords ? ` (it last ${x.lastExitWords})` : ""}. It is up now from a slow retry and may go down again.`, evidence: `${x.crashesLastDay == null ? "several" : x.crashesLastDay} crashes or hangs in the last day`, setting: "Read the end of data/server-stderr.log (or Server → Server log) for the error that repeats." });
  } else if ((x.crashesLastDay || 0) >= RESTARTS_WARN) {
    status = "warn";
    findings.push({ level: "warn", title: "Aurora has been restarted after crashes", text: `The server crashed or stopped answering ${x.crashesLastDay} times in the last day and was started again each time${x.lastExitWords ? ` (it last ${x.lastExitWords})` : ""}. Viewers were interrupted for a few seconds each time.`, evidence: `${x.crashesLastDay} crashes or hangs in 24 h`, setting: "Server → Server log → Errors shows what happens just before each restart." });
  }
  if (x.by === "keeper" && x.survivesReboot === false) {
    findings.push({ level: "info", title: "The keeper was started by hand", text: "Aurora restarts after a crash or a hang, but nothing starts it after the machine reboots.", setting: "Install the Scheduled Task (Windows) or the systemd unit (Linux): docs/operations.md." });
  }
  return { status, summary: bits.join(" · "), findings };
};

const checkSupervisor = async (ctx = {}) => {
  let x = ctx.supervisor;
  if (x === undefined) {
    let boots = [];
    try { boots = require("../health").status().boots || []; } catch {}
    x = require("../supervisor").info({ boots });
  }
  return judgeSupervisor(x);
};

module.exports = {
  checkLibrary, checkBackups, checkUpdates, checkDelivery, checkClock, checkGrowth, checkSupervisor, checkStores,
  _internals: { judgeSupervisor, judgeStores, judgeDrill, judgeRoots, judgeFiles, judgeBackups, lockDrift, judgeUpdates, judgeDelivery, judgeClock, growthOf, judgeGrowth, patchApplied, gatherDrift, SANE, OLD_LOG_SAY_BYTES },
};
