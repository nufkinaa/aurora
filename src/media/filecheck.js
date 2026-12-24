// DAMAGED FILMS, found before somebody presses Play: every video file of the library is looked
// through once (brokenparts.js, in a process of its own) and again when it changed.
//   WHEN      in the quiet hours the admin set for the night's work, once nobody has watched for
//             ten minutes; what came in the last three days at any such moment of the day. One
//             file at a time, and none while the night's own work reads one. Somebody starts to
//             watch: stopped within a second, and later it goes on from there.
//   KEPT      data/filecheck.json: a file's size and date when it was fine, and of a broken one
//             where. A file is known by its library id.
//   SAID      as one of the healer's checks (Admin → Server → Checks, and Home), on the title's
//             page and in the Library, and once per film in a message, after the quiet hours: no
//             film is worth waking anybody. Whoever watches is told nothing.
// Nothing is deleted, replaced or fetched here.
"use strict";
const path = require("path");
const config = require("../config");
const lazy = require("../lib/lazy");
const { plural } = require("../lib/util");
const overnightLib = lazy(require, "./overnight");
const planLib = lazy(require, "./overnightplan");
const scannerLib = lazy(require, "./scanner");
const drivesLib = lazy(require, "../lib/drives");
const busyfilesLib = lazy(require, "../lib/busyfiles");
const shutdownLib = lazy(require, "../lib/shutdown");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const LOOK_MS = 30 * 1000;
const GUARD_MS = 500; // while a file is being read: is anybody watching?
const SILENT_MS = 3 * MIN; // nothing heard from the reading process: a drive that hangs
const SETTLED_MS = 10 * MIN; // (a younger file may still be on its way)
const NEW_MS = 3 * DAY;
const SAY_ANYWAY_MS = 12 * HOUR; // (quiet hours all day long)
const PLACES_KEPT = 50;
const SAID_KEPT = 300;

// Everything that touches the clock, the house or a disk: replaceable (the tests).
const deps = {
  now: () => Date.now(),
  busy: () => overnightLib().busy().busy || shutdownLib().stopping(),
  working: () => overnightLib().working(), // the night's versions are made from the same disks
  night: (now) => planLib().inWindow(now, overnightLib().settings()),
  quietMs: () => planLib().timingOf(config.OVERNIGHT).quietStartMs,
  scanned: () => scannerLib().index.scannedAt, // (null: the folders were not read yet)
  files: () => {
    const scanner = scannerLib();
    const out = [];
    for (const file of scanner.allVideoPaths()) {
      const [id, st] = [scanner.idForPath(file), scanner.walkedStat(file)];
      if (id && st && st.size) out.push({ id, file, size: st.size, mtimeMs: st.mtimeMs, born: st.born });
    }
    return out;
  },
  away: () => require("../lib/libroots").missing().length > 0,
  inReach: (file) => {
    const o = drivesLib().onPath(file);
    return !(o && o.network && !o.answering) && !busyfilesLib().busyWhy(file);
  },
  item: (id) => scannerLib().findById(id),
  reader: (on) => {
    const cpuwork = require("./cpuwork");
    const child = require("child_process").fork(path.join(__dirname, "filecheck-child.js"), [], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true, execArgv: [] });
    cpuwork.background.lower(child, "file-check");
    child.unref();
    child.channel.unref();
    child.on("message", on);
    child.on("error", (e) => on({ error: e.message }));
    child.on("exit", () => on({ error: "the process that reads it ended" }));
    return { ask: (m) => child.send(m), end: () => require("../lib/children").killNow(child) };
  },
  tell: (message) => require("../lib/health").announce("films", "Damaged movies", "alert", "warn", message),
};

// ---------- what is kept ----------
let state = null;
const kept = () => {
  if (!state) {
    const { JsonStore } = require("../lib/jsonstore");
    state = new JsonStore(path.join(config.DATA_DIR, "filecheck.json"), () => ({ fine: {}, broken: {}, said: {} }), { kind: "cache" });
    for (const k of ["fine", "broken", "said"]) if (!state.data[k] || typeof state.data[k] !== "object") state.data[k] = {};
  }
  return state.data;
};
const save = () => state.save({ within: MIN });

let listed = { of: null, files: [] };
const theFiles = () => {
  const of = deps.scanned();
  if (!of || listed.of === of) return listed.files;
  const files = deps.files();
  listed = { of, files: files.map((f) => ({ ...f, sig: `${f.size}:${Math.round(f.mtimeMs)}` })) };
  // what has left the library is forgotten, unless a drive of it is only away
  if (files.length && !deps.away()) {
    const here = new Set(files.map((f) => f.id));
    let gone = 0;
    for (const map of [kept().fine, kept().broken]) for (const id of Object.keys(map)) if (!here.has(id)) { delete map[id]; gone++; }
    if (gone) save();
  }
  return listed.files;
};
const known = (f) => kept().fine[f.id] === f.sig || (kept().broken[f.id] || {}).sig === f.sig;

// ---------- in words ----------
const clock = (sec) => {
  const m = Math.floor(sec / 60);
  return m < 1 ? "the start" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};
const lasts = (sec) => (sec < 90 ? `${Math.max(1, Math.round(sec))} s` : `${Math.round(sec / 60)} min`);
const listOf = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
/** Where a film is broken, as a sentence or two. */
const whereOf = (b) => {
  const out = [];
  const at = [...new Set(b.places.map(([t]) => clock(t)))];
  if (!b.starts) out.push("The beginning of the file is missing, so it does not start.");
  else if (at.length > 5) out.push(`The picture freezes at ${at.length} places, the first at ${at[0]}, ${lasts(b.sec)} in all.`);
  else if (at.length) out.push(`The picture freezes at ${listOf(at)}, ${b.places.length > 1 ? `${lasts(b.sec)} in all` : `for ${lasts(b.sec)}`}.`);
  if (b.short) out.push(b.lost ? `The last ${lasts(b.lost)} are missing.` : "The end of the file is missing.");
  return out.join(" ");
};
const HELPS = "A fresh copy helps.";

// The broken files that are in the library now: [{ id, name, episode, where, file }]
const films = () => {
  const out = [];
  for (const f of theFiles()) {
    const b = kept().broken[f.id];
    if (!b || b.sig !== f.sig) continue;
    const it = deps.item(f.id);
    if (!it) continue;
    const name = it.showId ? `${it.showTitle} S${it.season} E${it.episode}` : it.copyOf ? `${it.title} (another copy)` : it.title;
    out.push({ id: f.id, name, episode: !!it.showId, where: whereOf(b), at: b.at, mark: `${path.basename(f.file)}|${f.sig}` });
  }
  return out;
};
const things = (list) => plural(list.length, list.every((f) => !f.episode) ? "movie" : list.every((f) => f.episode) ? "episode" : "title");
const title = (list) => (list.length === 1 ? `${list[0].name} has broken parts` : `${things(list)} have broken parts`);
const names = (list, most = 5) => listOf([...list.slice(0, most).map((f) => f.name), ...(list.length > most ? [`${list.length - most} more`] : [])]);
/** Of one library file: where it is broken, or null. */
const whereIn = (id) => {
  const b = kept().broken[id];
  const f = b && theFiles().find((x) => x.id === id);
  return f && f.sig === b.sig ? whereOf(b) : null;
};

// Said once per film: what the night found in one message, when the quiet hours are over. (A
// film that only moved to another drive is the same one.)
const tellNew = (now, night) => {
  const { said, broken } = kept();
  if (!Object.keys(broken).length) return;
  const fresh = films().filter((f) => !said[f.mark]);
  if (!fresh.length || (night && !fresh.some((f) => now - f.at > SAY_ANYWAY_MS))) return;
  for (const f of fresh) said[f.mark] = now;
  const old = Object.keys(said).sort((a, b) => said[b] - said[a]).slice(SAID_KEPT);
  for (const k of old) delete said[k];
  save();
  deps.tell(fresh.length === 1 ? `${title(fresh)}. ${fresh[0].where} ${HELPS}` : `${title(fresh)}: ${names(fresh, 10)}. Where, the admin page says. A fresh copy of each helps.`);
};

// ---------- the work ----------
let run = null; // { f, from, found, heard }
let reader = null;
let guard = null;
let left = null; // where a stopped look goes on: { id, sig, from, found }
let lastBusy = 0;
const later = new Map(); // id -> { sig, until, seen }: not now

const next = (now, night) => {
  let best = null;
  for (const f of theFiles()) {
    if (known(f)) continue;
    const wait = later.get(f.id);
    if (wait && wait.sig === f.sig && now < wait.until) continue;
    const came = Math.max(0, ...[f.born, f.mtimeMs].filter((t) => t <= now));
    if (now - came < SETTLED_MS || !(night || now - came < NEW_MS) || (best && came <= best.came) || !deps.inReach(f.file)) continue;
    best = { ...f, came };
  }
  return best;
};

const stop = () => {
  clearInterval(guard);
  guard = null;
  if (run) left = { id: run.f.id, sig: run.f.sig, from: run.from, found: run.found };
  run = null;
  const r = reader;
  reader = null;
  if (r) r.end();
};
const putAside = (f, ms, seen = false) => later.set(f.id, { sig: f.sig, until: deps.now() + ms, seen });

const ended = (m) => {
  const { f } = run;
  const now = deps.now();
  const r = m.result;
  run = null;
  left = null;
  const wait = later.get(f.id);
  if (m.changed) putAside(f, HOUR);
  else if (!r) {
    console.warn(`[filecheck] ${path.basename(f.file)} could not be read: ${m.error}`);
    putAside(f, DAY);
  } else if (!r.runs.length && !r.short) {
    kept().fine[f.id] = f.sig;
    delete kept().broken[f.id];
    later.delete(f.id);
    save();
  } else if (now - f.came < DAY && !(wait && wait.sig === f.sig && wait.seen)) {
    // A file somebody is still copying by hand has its full length at once, and zeros where the
    // rest is to come: of a new one only what is there an hour later too is believed.
    putAside(f, HOUR, true);
  } else {
    const b = { sig: f.sig, at: now, places: r.places.slice(0, PLACES_KEPT), sec: Math.round(r.places.reduce((n, [a, z]) => n + z - a, 0) * 10) / 10, short: r.short, lost: r.lost, starts: r.starts };
    kept().broken[f.id] = b;
    delete kept().fine[f.id];
    later.delete(f.id);
    save();
    console.warn(`[filecheck] ${path.basename(f.file)} is damaged: ${plural(r.runs.length, "broken part")}${r.short ? `, ${r.short} bytes missing at the end` : ""}. ${whereOf(b)}`);
  }
};

const begin = (f) => {
  const half = left && left.id === f.id && left.sig === f.sig ? left : { from: 0, found: [] };
  const job = (run = { f, from: half.from, found: half.found, heard: deps.now() });
  if (!reader) {
    const mine = (reader = deps.reader((m) => {
      if (reader !== mine || !run) { if (reader === mine && m.error) reader = null; return; }
      run.heard = deps.now();
      if (m.found) { run.from = m.at; run.found = m.found; return; }
      if (m.error) { reader = null; mine.end(); }
      ended(m);
      look();
    }));
  }
  const it = deps.item(f.id);
  reader.ask({ file: f.file, size: f.size, mtimeMs: f.mtimeMs, from: job.from, found: job.found, duration: (it && it.duration) || 0 });
  if (!guard) { guard = setInterval(watch, GUARD_MS); guard.unref?.(); }
};

// While a file is being read, twice a second.
const watch = () => {
  const now = deps.now();
  if (deps.busy()) { lastBusy = now; return stop(); }
  if (!run) return;
  if (deps.working() || (now - run.f.came >= NEW_MS && !deps.night(now))) return stop();
  if (now - run.heard < SILENT_MS) return;
  console.warn(`[filecheck] ${path.basename(run.f.file)}: its drive does not answer`);
  putAside(run.f, DAY);
  stop();
};

/** One look: is there something to say, something to read, and may it be read now? */
const look = () => {
  if (run) return;
  const now = deps.now();
  if (deps.busy()) lastBusy = now;
  const night = deps.night(now);
  tellNew(now, night);
  const f = now - lastBusy >= deps.quietMs() && !deps.working() ? next(now, night) : null;
  if (f) begin(f);
  else if (reader) stop();
};

// ---------- for the admin ----------
/** The healer's check (lib/healer.js). */
const check = () => {
  if (!config.FILE_CHECK) return { status: "info", summary: "switched off in config.json (fileCheck: false)" };
  const files = theFiles();
  if (!files.length) return { status: "ok", summary: "no movies yet" };
  const done = files.filter(known).length;
  const far = done < files.length ? `${done} of ${plural(files.length, "file")} looked through, the rest follows at night` : `${plural(done, "file")} looked through`;
  const bad = films();
  if (!bad.length) return { status: "ok", summary: `None found, ${far}` };
  return {
    status: "warn", quiet: true, // (it sends its own message, tellNew)
    says: title(bad),
    why: bad.length === 1 ? `${bad[0].where} ${HELPS}` : `${names(bad)}. A fresh copy of each helps.`,
    summary: `${title(bad)}, ${far}`,
    findings: bad.slice(0, 30).map((f) => ({ level: "warn", title: `${f.name} has broken parts`, text: `${f.name}: ${f.where.replace(/^The /, "the ")} ${HELPS}` })),
  };
};

let timer = null;
const start = () => {
  if (timer || !config.FILE_CHECK) return;
  lastBusy = deps.now(); // (who was watching before the start is not known)
  timer = setInterval(() => { try { look(); } catch (e) { console.warn(`[filecheck] ${e.message}`); } }, LOOK_MS);
  timer.unref?.();
};

module.exports = {
  start, check, whereIn,
  _internals: { deps, look, watch, whereOf, status: () => ({ run, left, later }), use: (store) => { stop(); state = store; left = null; lastBusy = 0; later.clear(); listed = { of: null, files: [] }; } },
};
