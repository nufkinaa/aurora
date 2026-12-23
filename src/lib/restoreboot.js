// A restore asked for on the admin page (lib/drivecopies.js) is put in place HERE,
// at the very start of the next run, before any store has read its file, so no
// running server can save its memory over the restored data. server.js calls
// applyPendingSync() right after the config is read.
//
//   data/restore-pending.json   what to restore (written by the admin's restore)
//   data/.restore-pending/<copy> the copy itself, fetched from its drive and checked
//   data/restore-last.json      how the last restore went (the admin shows it)
//
// The steps, each before the next:
//   1. the copy is checked again (every file against its manifest)
//   2. the data as it is now is copied ASIDE to data/before-restore-<time>/, and
//      snapshotted into the backups folder, so "undo" is one more restore
//   3. restore-last.json says "applying" and the request is removed (a crash from here
//      on can never restore twice)
//   4. each data file of the copy is written over its live one, atomically; the last-good
//      copies of those stores are removed (they hold the replaced state), and so is a
//      journal the copy does not have (it would be laid over the restored profiles)
//   5. how it went is written into the aside folder and into restore-last.json ("done")
// A failure in 2 changes nothing; one in 4 puts the aside copy back; a run that died in 4
// is put back the same way at the next start. config.json and .env are never touched. A
// request older than 30 minutes is not carried out (the restart it was for did not happen).
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const backup = require("./backup");
const { readJson } = require("./util");

const PENDING_FILE = "restore-pending.json";
const LAST_FILE = "restore-last.json";
const PENDING_DIR = ".restore-pending";
const MAX_AGE_MS = 30 * 60 * 1000;
const ASIDE_PREFIX = "before-restore-";
const OVER_FILE = ".over.json"; // in the aside folder: that restore has ended, and how; nothing is put back after that

const { tarPack, sha256, verifyBufferSync, nameFor, isState, INCLUDE_DIRS, BEFORE_RESTORE } = backup._internals;

const write = (file, data) => require("./jsonstore").atomicWriteSync(file, typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1));
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

// Every file a backup of `dataDir` holds, as [{ rel: "profiles.json" | "usage/x.jsonl", abs }].
const householdFiles = (dataDir) => {
  const out = [];
  let top = [];
  try { top = fs.readdirSync(dataDir, { withFileTypes: true }); } catch {}
  for (const e of top) {
    if (e.isFile() && isState(e.name)) out.push({ rel: e.name, abs: path.join(dataDir, e.name) });
  }
  const walk = (abs, rel) => {
    let es = [];
    try { es = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (/\.(tmp|partial)$/i.test(e.name)) continue;
      if (e.isDirectory()) walk(path.join(abs, e.name), `${rel}/${e.name}`);
      else if (e.isFile()) out.push({ rel: `${rel}/${e.name}`, abs: path.join(abs, e.name) });
    }
  };
  for (const d of INCLUDE_DIRS) walk(path.join(dataDir, d), d);
  return out;
};

// The data as it is now: copied file by file into `asideDir`, and packed as a
// snapshot (named like every other) into `backupDir`, with the stores kept in SQLite as
// the files they would be (no store is open yet, so the database is read here; the
// restore itself never touches it).
const putAside = (dataDir, asideDir, backupDir, now, version) => {
  fs.mkdirSync(asideDir, { recursive: true });
  const entries = [];
  const files = [];
  let mode = 0o666; // (of the snapshot: open to nobody who may not read all that is in it)
  for (const f of householdFiles(dataDir)) {
    let data;
    let st;
    try { data = fs.readFileSync(f.abs); st = fs.statSync(f.abs); } catch { continue; }
    const to = path.join(asideDir, ...f.rel.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data, { mode: st.mode & 0o777 });
    mode &= st.mode;
    entries.push({ name: `data/${f.rel}`, data, mtime: st.mtimeMs });
    files.push({ path: `data/${f.rel}`, size: data.length, sha256: sha256(data), mtime: new Date(st.mtimeMs).toISOString() });
  }
  const notIn = (what, why) => console.warn(`[restore] ${what} not in the snapshot of the data before the restore (${why}); what the restore replaces of it is kept beside the database`);
  try {
    for (const s of require("./sqlitestore").rowsAsFiles(dataDir, (name, why) => notIn(`${name} is`, why))) {
      const at = files.findIndex((f) => f.path === s.as);
      if (at >= 0) { files.splice(at, 1); entries.splice(at, 1); }
      entries.push({ name: s.as, data: s.data, mtime: s.mtime });
      files.push({ path: s.as, size: s.data.length, sha256: sha256(s.data), mtime: new Date(s.mtime).toISOString() });
    }
  } catch (e) {
    notIn("the stores in SQLite are", (e && e.message) || e);
  }
  let snapshot = null;
  try {
    const manifest = { format: "aurora-backup", formatVersion: 1, app: "aurora", version, createdAt: new Date(now).toISOString(), host: require("os").hostname(), platform: process.platform, kind: BEFORE_RESTORE, note: "The data as it was just before a restore (lib/restoreboot.js).", warnings: [], files };
    const gz = zlib.gzipSync(tarPack([{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2)), mtime: now }, ...entries]), { level: 6 });
    fs.mkdirSync(backupDir, { recursive: true });
    let t = now;
    while (fs.existsSync(path.join(backupDir, nameFor(t)))) t += 1000;
    const name = nameFor(t);
    const partial = path.join(backupDir, `.${name}.partial`);
    fs.writeFileSync(partial, gz, { mode: mode | 0o600 });
    if (!verifyBufferSync(fs.readFileSync(partial)).ok) throw new Error("it failed its check");
    fs.renameSync(partial, path.join(backupDir, name));
    snapshot = name;
  } catch (e) {
    console.warn(`[restore] the snapshot of the data before the restore could not be made (${(e && e.message) || e}); the copy in ${asideDir} is kept`);
  }
  return snapshot;
};

// Put the aside copy back: what the restore added that was not there before removed, and
// every file in place as it was. One that cannot be written does not keep the others from
// it: { n: files in place, stuck: [names] }.
const rollBack = (dataDir, asideDir, added = []) => {
  let n = 0;
  const stuck = [];
  for (const rel of added) { try { fs.unlinkSync(path.join(dataDir, ...rel.split("/"))); } catch {} }
  const walk = (abs, rel) => {
    let es = [];
    try { es = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(abs, e.name), r);
      else if (e.isFile()) {
        const to = path.join(dataDir, ...r.split("/"));
        try {
          const was = fs.readFileSync(path.join(abs, e.name));
          let there = null;
          try { there = fs.readFileSync(to); } catch {}
          if (!there || !there.equals(was)) write(to, was);
          n++;
        } catch { stuck.push(r); }
      }
    }
  };
  walk(asideDir, "");
  return { n, stuck };
};
const putBackWords = ({ stuck }, rec) => (stuck.length ? `${stuck.join(", ")} could not be put back as before: ${rec.beforeSnapshot || `data/${rec.aside}`} holds everything from before` : "the data from before was put back");

const cleanPending = (dataDir) => {
  try { fs.unlinkSync(path.join(dataDir, PENDING_FILE)); } catch {}
  try { fs.rmSync(path.join(dataDir, PENDING_DIR), { recursive: true, force: true }); } catch {}
};

const say = (dataDir, rec) => { try { write(path.join(dataDir, LAST_FILE), rec); return true; } catch { return false; } };
// How it went, said twice: left at "applying" (a scanner holds the file, the disk is full)
// the next start, weeks later, would put the household back to before the restore.
const end = (dataDir, rec) => {
  try { fs.writeFileSync(path.join(dataDir, rec.aside, OVER_FILE), JSON.stringify(rec)); } catch {}
  if (!say(dataDir, rec)) setTimeout(() => say(dataDir, rec), 10000).unref();
};

// -> { applied, ... } | { skipped: why } | { failed: error } — never throws.
const applyPendingSync = ({ dataDir, backupDir, version = null, now = Date.now() } = {}) => {
  try {
    if (!dataDir) return { skipped: "no data folder" };
    // a run that died while putting a copy in place: put the data back as it was
    const last = readJson(path.join(dataDir, LAST_FILE));
    if (last && last.status === "applying" && last.aside) {
      const asideDir = path.join(dataDir, last.aside);
      const over = path.join(asideDir, OVER_FILE);
      if (!fs.existsSync(asideDir) || fs.existsSync(over)) say(dataDir, readJson(over) || { ...last, status: "done" });
      else {
        const back = rollBack(dataDir, asideDir, last.added || []);
        const words = putBackWords(back, last);
        end(dataDir, { ...last, status: "failed", error: `the server stopped while the copy was being put in place; ${words}`, rolledBack: back.n, endedAt: now });
        console.error(`[restore] the restore of ${last.name} was interrupted — ${words} (${back.n} files)`);
      }
    }
    const reqFile = path.join(dataDir, PENDING_FILE);
    if (!fs.existsSync(reqFile)) return { skipped: "nothing to restore" };
    const req = readJson(reqFile);
    if (!req || !backup._internals.isSnapshotName(req.name)) { cleanPending(dataDir); return { skipped: "the request could not be read" }; }
    const base = { name: req.name, location: req.location || null, locationName: req.locationName || null, createdAt: req.createdAt || null, requestedAt: req.requestedAt || null, summary: req.summary || null };
    if (!(now - (req.requestedAt || 0) <= MAX_AGE_MS)) {
      cleanPending(dataDir);
      say(dataDir, { ...base, status: "expired", at: now, error: "the restart it was asked for did not come within 30 minutes; nothing was changed" });
      console.warn(`[restore] a restore of ${req.name} was asked for at ${new Date(req.requestedAt || 0).toISOString()} and not carried out (too old) — nothing was changed`);
      return { skipped: "too old" };
    }
    // another live Aurora holds this folder: not now (it would write over us)
    try {
      const other = require("./jsonstore").foreignOwnerOf(path.join(dataDir, "x"));
      if (other) { console.warn(`[restore] another Aurora (pid ${other}) holds ${dataDir} — the restore waits`); return { skipped: "another server holds the data folder" }; }
    } catch {}
    const archive = path.join(dataDir, PENDING_DIR, req.name);
    let check;
    try {
      const gz = fs.readFileSync(archive);
      if (req.sha256 && sha256(gz) !== req.sha256) throw new Error("the fetched copy changed since it was checked");
      check = verifyBufferSync(gz);
      if (!check.ok) throw new Error(check.error);
    } catch (e) {
      cleanPending(dataDir);
      const error = `the copy failed its check (${(e && e.message) || e}); nothing was changed`;
      say(dataDir, { ...base, status: "failed", at: now, error });
      console.error(`[restore] ${req.name}: ${error}`);
      return { failed: error };
    }
    // the names come from a file: plain data/ paths only
    const todo = [];
    for (const f of check.manifest.files) {
      const parts = String(f.path).split("/");
      if (parts[0] !== "data") continue; // config/* is never put back from here
      if (parts.length < 2 || parts.some((s) => !s || s === "." || s === "..") || f.path.includes("\\") || f.path.includes("\0") || /^[A-Za-z]:/.test(parts[1])) {
        cleanPending(dataDir);
        say(dataDir, { ...base, status: "failed", at: now, error: `unsafe path in the copy (${f.path}); nothing was changed` });
        return { failed: "unsafe path" };
      }
      if (parts.length === 2 && !isState(parts[1])) continue; // (what an older backup took too: the server's lock file, what a restore had set aside)
      todo.push({ rel: parts.slice(1).join("/"), data: check.entries.get(f.path) });
    }
    const asideDir = path.join(dataDir, `${ASIDE_PREFIX}${stamp(now)}`);
    let rec;
    try {
      const beforeSnapshot = putAside(dataDir, asideDir, backupDir || path.join(dataDir, "backups"), now, version);
      const had = new Set(householdFiles(dataDir).map((f) => f.rel));
      rec = { ...base, status: "applying", at: now, aside: path.basename(asideDir), beforeSnapshot, added: todo.map((t) => t.rel).filter((r) => !had.has(r)) };
      if (!say(dataDir, rec)) throw new Error(`${LAST_FILE} cannot be written`);
    } catch (e) {
      cleanPending(dataDir);
      try { fs.rmSync(asideDir, { recursive: true, force: true }); } catch {}
      const error = `the data of now could not be kept first (${(e && e.message) || e}); nothing was changed`;
      say(dataDir, { ...base, status: "failed", at: now, error });
      console.error(`[restore] ${req.name}: ${error}`);
      return { failed: error };
    }
    cleanPending(dataDir);
    let written = 0;
    try {
      for (const t of todo) {
        const abs = path.join(dataDir, ...t.rel.split("/"));
        write(abs, t.data);
        for (const extra of [`${abs}.good1`, `${abs}.good2`, `${abs}.start-empty`]) { try { fs.unlinkSync(extra); } catch {} }
        written++;
      }
      require("./sqlitestore").restored(dataDir, todo.map((t) => t.rel));
      // a journal the copy does not have would be laid over the restored store at boot
      const restored = new Set(todo.map((t) => t.rel));
      const dropped = [];
      for (const name of fs.readdirSync(dataDir)) {
        if (!/-journal\.json$/i.test(name) || restored.has(name)) continue;
        try { fs.unlinkSync(path.join(dataDir, name)); dropped.push(name); } catch {}
        for (const extra of [".good1", ".good2"]) { try { fs.unlinkSync(path.join(dataDir, name + extra)); } catch {} }
      }
      end(dataDir, { ...rec, status: "done", files: written, dropped, endedAt: Date.now() });
      console.log(`[restore] ${req.name} (made ${req.createdAt ? new Date(req.createdAt).toISOString() : "?"}) is in place: ${written} files. The data from before is in data/${rec.aside}${rec.beforeSnapshot ? ` and ${rec.beforeSnapshot}` : ""}.`);
      return { applied: true, files: written, aside: rec.aside, beforeSnapshot: rec.beforeSnapshot };
    } catch (e) {
      const error = (e && e.message) || String(e);
      const back = rollBack(dataDir, asideDir, rec.added);
      const words = putBackWords(back, rec);
      end(dataDir, { ...rec, status: "failed", error: `${error} — ${words}`, rolledBack: back.n, endedAt: Date.now() });
      console.error(`[restore] ${req.name} could not be put in place (${error}) — ${words} (${back.n} files)`);
      return { failed: error };
    }
  } catch (e) {
    console.error(`[restore] ${(e && e.message) || e}`);
    return { failed: String((e && e.message) || e) };
  }
};

module.exports = { applyPendingSync, _internals: { householdFiles, putAside, rollBack } };
