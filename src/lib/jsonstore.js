// Persistent JSON stores: each one a whole object in memory, written whole to one
// file, so that a damaged file can never turn into an empty household.
//
// WRITING. save() schedules a write 1.5 s out, OFF the event loop (FileWriter); only
// flush() writes synchronously. save({ within: ms }) says "this may wait up to ms".
// Temp file, fsync, rename: the live file is always the old version or the new one.
// On Windows a rename is refused while a scanner has the file open: it is tried
// again until it goes through, and the store stays marked unsaved meanwhile.
// Unchanged content is not written.
//
// A LARGE STORE (profiles.json of 63 people with years behind them: 12 MB) is made into
// text a few ms at a time, requests answered in between (_writeSliced): in one go every
// star somebody gave held everybody's requests for 130 ms. AURORA_STORE_SLICES=0 (in .env)
// makes it in one go again; the file is the same either way.
//
// LAST GOOD COPIES. Beside every store that is not a cache: <name>.good1 (newer) and
// <name>.good2, taken at most every ten minutes, only from content that passed its
// shape check.
//
// LOADING. A store whose file is missing, empty, not JSON or of the wrong shape is NOT started empty:
//   1. the newest copy with the right shape is put back: a last-good one, or the file out
//      of the newest verified backup snapshot (lib/backup.js); else
//   2. a CRITICAL store (profiles, sessions, settings) goes into SAFE MODE: it runs on
//      its defaults in memory and is never written, until the admin decides. Any other
//      store starts from its defaults.
// Every recovery is logged, written to <data>/store-recovery.json with the window of
// time whose changes were lost, and announced once. No file and no copy anywhere is
// a first start.
//
// To start a store empty ON PURPOSE, deleting its file is not enough: create an
// empty <name>.start-empty beside it, or delete <name>.good1 / .good2 as well.
//
// SQLITE. The stores named in SQLITE_STORES keep their data in SQLite instead
// (lib/sqlitestore.js); to their callers nothing changes.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const sqlitestore = require("./sqlitestore");
const slices = require("./slices");
const { sleepSync, md5, mtimeOf, isRoot, makeDir } = require("./util");

const DEBOUNCE_MS = 1500;
const GOOD_EVERY_MS = 10 * 60 * 1000; // a last-good copy at most this often
// A large store in SQLite less often: the copy is the whole of it as text, made on
// the loop, and the rows are safe in the database either way.
const goodEvery = (bytes) => Math.min(12 * 3600 * 1000, GOOD_EVERY_MS * Math.max(1, bytes / (2 * 1048576)));
// Is another one due? (One from the future is: the clock stood ahead for a while.)
const goodDue = (at, every = GOOD_EVERY_MS) => Math.abs(Date.now() - at) >= every;
const GOOD_COPIES = 2;
const RENAME_TRIES = 6; // at once: 10 + 20 + 40 + 80 + 160 ms
const RETRY_LATER_MS = 2000; // and then again, without blocking
const RETRY_MOST_MS = 60 * 1000; // (a large store, the disk full: twice as long each time, up to this)
const RECOVERIES_KEPT = 50;
const LOCKED = /^(EPERM|EBUSY|EACCES)$/;
const FULL = /^(ENOSPC|EDQUOT)$/;
const SLICE_FROM = 512 * 1024; // of JSON: a store this large is made into text in slices
const SLICE_MS = 4;
const SLICE_TRIES = 3; // begun again when the store changed meanwhile; then in one go
const SLICES_MOST_MS = 5000; // a busy server gives few slices: what is not whole by then is finished in one go
const inSlices = () => process.env.AURORA_STORE_SLICES !== "0";
const BLOCK = 256 * 1024;

// Stores the household cannot be without. By file name, so that whoever
// constructs the store does not have to remember to say so.
const CRITICAL = new Set(["profiles.json", "sessions.json", "settings.json"]);
// Rebuilt by the server on its own (lib/backup.js leaves the same ones out):
// no last-good copies, no fsync, may start empty.
const REBUILDABLE = new Set(["metadata-cache.json", "online-metadata.json", "ocr-failed.json", "daily.json", "watchdog.json", "health.json"]);
// Kept in SQLite: the stores that grow, or that are rewritten while people watch,
// download or upload. The critical ones, the watch journal, the caches and the small
// config-like files stay JSON. A constructor's `sqlite: true|false` overrides this
// (tests).
const SQLITE_STORES = new Set([
  "watch-sessions.json",
  "downloads.json", "uploads.json", "reports.json", "replacements.json", "auth-log.json",
  "sub-audiosync.json", "sub-langs.json", "intro-auto.json", "intro-prints.json", "healer.json",
]);

// Every instance registers here so they can all be flushed on shutdown.
const instances = new Set();

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// What a store must look like to be believed, by file name. Returns null
// when fine, or a few words saying what is wrong.
const SHAPES = {
  "profiles.json": (d) => {
    if (!isObject(d)) return "not an object";
    if (!Array.isArray(d.profiles)) return "no list of profiles";
    if (!d.profiles.every((p) => isObject(p) && typeof p.id === "string" && p.id)) return "a profile has no id";
    if (!isObject(d.state)) return "no watch state";
    return null;
  },
  "sessions.json": (d) => (isObject(d) ? (Object.values(d).every((r) => isObject(r)) ? null : "a session row is not an object") : "not an object"),
  "settings.json": (d) => (isObject(d) ? null : "not an object"),
  // lib/watchjournal.js: playback rows between full writes of profiles.json
  "watch-journal.json": (d) => {
    if (!isObject(d)) return "not an object";
    if (d.v !== 1) return "an unknown version";
    if (!(d.base === null || typeof d.base === "string")) return "no base";
    if (!isObject(d.rows)) return "no rows";
    if (!Object.values(d.rows).every((r) => isObject(r))) return "a profile's rows are not an object";
    return null;
  },
};

// The generic check: the same kind of thing as the store's defaults (a list
// stays a list, an object an object).
const sameKind = (data, fallbackValue) => {
  if (Array.isArray(fallbackValue)) return Array.isArray(data) ? null : "not a list";
  if (isObject(fallbackValue)) return isObject(data) ? null : "not an object";
  return data === undefined ? "nothing in it" : null;
};

const kindFor = (filePath) => {
  const base = path.basename(filePath).toLowerCase();
  if (CRITICAL.has(base)) return "critical";
  if (REBUILDABLE.has(base)) return "cache";
  const dirs = path.resolve(filePath).split(path.sep); // (only the one inside data/: /mnt/cache/appdata/aurora/data is no cache)
  return dirs.lastIndexOf("cache") > dirs.lastIndexOf("data") ? "cache" : "state";
};

// Test seam: the file-system calls a write makes, replaceable one by one.
const io = {
  openSync: (...a) => fs.openSync(...a),
  writeSync: (...a) => fs.writeSync(...a),
  fsyncSync: (...a) => fs.fsyncSync(...a),
  closeSync: (...a) => fs.closeSync(...a),
  renameSync: (...a) => fs.renameSync(...a),
  readFileSync: (...a) => fs.readFileSync(...a),
  sleepSync,
};

// rename, tried again while the target is locked. Throws the last error.
const renameRetry = (from, to, tries = RENAME_TRIES) => {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      io.renameSync(from, to);
      return;
    } catch (e) {
      last = e;
      if (!e || !LOCKED.test(e.code || "")) break;
      if (i < tries - 1) io.sleepSync(10 * 2 ** i);
    }
  }
  throw last;
};

const fsyncDir = (dir) => {
  if (process.platform === "win32") return; // a directory cannot be opened for this on Windows
  let fd = null;
  try {
    fd = fs.openSync(dir, "r");
    fs.fsyncSync(fd);
  } catch {} finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
  }
};

// Every write makes a new file: it is as open to the machine's other users as the one it
// takes the place of (an owner may have closed it: chmod 600).
const NEW_FILE = 0o666;
const modeIn = (st) => (st.mode & 0o777) | 0o200;
const modeOf = (file) => { try { return modeIn(fs.statSync(file)); } catch { return NEW_FILE; } };
const modeOfAsync = (file) => fs.promises.stat(file).then(modeIn, () => NEW_FILE);
// And it belongs to the same user; one that was not there, to whoever has the folder. Only root
// can give a file away, and only root has to: after a restore with sudo a closed file would be
// root's, and the server's own user could not read it.
const ownerFor = (file) => { try { return fs.statSync(file); } catch { return fs.statSync(path.dirname(file)); } };
const giveBack = (fd, file) => { if (isRoot()) { try { const { uid, gid } = ownerFor(file); fs.fchownSync(fd, uid, gid); } catch {} } };
const giveBackAsync = async (fh, file) => { if (isRoot()) { try { const { uid, gid } = ownerFor(file); await fh.chown(uid, gid); } catch {} } };

// Write `text` to `file` so that the file is always whole: temp file, fsync (unless
// `durable: false`), rename with retries, fsync of the folder. The temp file never
// survives a failure. Throws when it cannot be done.
const atomicWriteSync = (file, text, { durable = true } = {}) => {
  const dir = path.dirname(file);
  makeDir(dir);
  const tmp = `${file}.${process.pid}.tmp`;
  let fd = null;
  try {
    fd = io.openSync(tmp, "w", modeOf(file));
    giveBack(fd, file);
    // (on a disk that is just running full Linux writes a part, and says how much)
    const bytes = Buffer.isBuffer(text) ? text : Buffer.from(text);
    for (let at = 0; at < bytes.length;) at += io.writeSync(fd, bytes, at);
    if (durable) io.fsyncSync(fd);
    io.closeSync(fd);
    fd = null;
    renameRetry(tmp, file);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
  if (durable) fsyncDir(dir);
};

// ------------------------------------------------- writing OFF the loop
// On a disk under pressure every synchronous step of a write can hold the event loop
// for seconds. Writes from a timer go through the libuv threadpool, with the same
// crash-safety. Only flush() writes synchronously, and it stops a rename under way
// first, so an older write is never renamed over a newer one.
const realSetTimeout = setTimeout; // (the backoff below must not be a test's fake timer)
const pause = (ms) => new Promise((r) => realSetTimeout(r, ms));
let tmpSeq = 0;

// Test seam for the asynchronous path.
const aio = {
  open: (...a) => fs.promises.open(...a),
  rename: (...a) => fs.promises.rename(...a),
  unlink: (...a) => fs.promises.unlink(...a),
  mkdir: (...a) => fs.promises.mkdir(...a),
  readFile: (...a) => fs.promises.readFile(...a),
};

const fsyncDirAsync = async (dir) => {
  if (process.platform === "win32") return;
  let fh = null;
  try { fh = await fs.promises.open(dir, "r"); await fh.sync(); } catch {} finally { if (fh) { try { await fh.close(); } catch {} } }
};

// One file, written atomically and asynchronously: one write in flight, the latest
// text waiting behind it, and a synchronous write that supersedes whatever is under
// way.
class FileWriter {
  constructor(file, { durable = true } = {}) {
    this.file = file;
    this.durable = durable;
    this.seq = 0; // every write, either kind, takes the next number
    this.syncSeq = 0; // the number of the last synchronous write
    this.inflight = null;
    this.next = null; // { text, waiters: [{ res, rej }] }
    this.renaming = null; // the temp file of an asynchronous rename under way
  }

  // Resolves true once `text` (or a newer text) is on disk, "superseded" when
  // a synchronous write overtook it; rejects when the write failed. `text`: a string,
  // or a list of buffers.
  write(text) {
    if (this.inflight) {
      if (this.next) this.next.text = text;
      else this.next = { text, waiters: [] };
      const n = this.next;
      return new Promise((res, rej) => n.waiters.push({ res, rej }));
    }
    return this._run(text);
  }

  _run(text) {
    const seq = ++this.seq;
    const p = this._writeAsync(text, seq);
    this.inflight = p;
    const after = () => {
      this.inflight = null;
      const n = this.next;
      this.next = null;
      if (n) this._run(n.text).then((v) => n.waiters.forEach((w) => w.res(v)), (e) => n.waiters.forEach((w) => w.rej(e)));
    };
    p.then(after, after);
    return p;
  }

  async _writeAsync(text, seq) {
    const file = this.file;
    const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
    const overtaken = () => this.syncSeq > seq;
    let fh = null;
    try {
      await aio.mkdir(path.dirname(file), { recursive: true });
      fh = await aio.open(tmp, "w", await modeOfAsync(file));
      await giveBackAsync(fh, file);
      for (const part of Array.isArray(text) ? text : [text]) await fh.writeFile(part);
      if (this.durable) await fh.sync();
      await fh.close();
      fh = null;
      for (let i = 0; ; i++) {
        if (overtaken()) { try { await aio.unlink(tmp); } catch {} return "superseded"; }
        this.renaming = tmp;
        try {
          await aio.rename(tmp, file);
          break;
        } catch (e) {
          if (!e || !LOCKED.test(e.code || "") || i >= RENAME_TRIES - 1) throw e;
        } finally {
          this.renaming = null;
        }
        await pause(10 * 2 ** i);
      }
    } catch (e) {
      if (fh) { try { await fh.close(); } catch {} }
      try { await aio.unlink(tmp); } catch {}
      if (overtaken()) return "superseded";
      throw e;
    }
    if (this.durable) await fsyncDirAsync(path.dirname(file));
    return overtaken() ? "superseded" : true; // (a flush() that waited for this rename has written since)
  }

  // Written now, on the loop; whatever was waiting is superseded. A rename under way may
  // be stuck behind slow reads for as long as they take: its file is taken away, so that
  // the older text cannot land on the newer one.
  writeSync(text) {
    for (let i = 0; this.renaming && i < 600 && fs.existsSync(this.renaming); i++) {
      try { fs.unlinkSync(this.renaming); } catch { io.sleepSync(5); }
    }
    if (this.next) {
      const n = this.next;
      this.next = null;
      for (const w of n.waiters) w.res("superseded");
    }
    this.syncSeq = ++this.seq;
    atomicWriteSync(this.file, text, { durable: this.durable });
  }

  idle() { return this.inflight ? this.inflight.then(() => this.idle(), () => this.idle()) : Promise.resolve(); }
}

// Read one file as a store would: { ok, data, raw } or { ok: false, problem }. `problem`
// is "missing", "empty", "not valid JSON" or the shape's words.
//
// A file that is only LOCKED for the moment (Windows: EPERM / EBUSY / EACCES) is
// asked for again for up to two seconds: a good store must never be "recovered" from
// an older copy because something else was reading it during the boot.
const READ_TRIES = 20;
const readChecked = (file, check) => {
  let raw;
  for (let i = 0; ; i++) {
    try {
      raw = io.readFileSync(file, "utf-8");
      break;
    } catch (e) {
      if (e && LOCKED.test(e.code || "") && i < READ_TRIES - 1) { io.sleepSync(100); continue; }
      return { ok: false, problem: e.code === "ENOENT" ? "missing" : `unreadable (${e.code || e.message})` };
    }
  }
  if (!raw.trim()) return { ok: false, problem: "empty" };
  let data;
  const marked = raw.charCodeAt(0) === 0xfeff; // edited by hand: Notepad and PowerShell put a mark in front of UTF-8
  try { data = JSON.parse(marked ? raw.slice(1) : raw); } catch { return { ok: false, problem: "not valid JSON" }; }
  const bad = check ? check(data) : null;
  if (bad) return { ok: false, problem: `the wrong shape (${bad})` };
  return { ok: true, data, raw, marked };
};

const digest = (text) => (text.length < 4096 ? text : `${text.length}:${md5(text)}`);
const md5In = (dig) => (/^\d+:[0-9a-f]{32}$/.test(dig) ? dig.slice(-32) : null); // (a short text is its own digest)

// JSON.stringify(data) in parts, cut between its entries; one level further in where
// there are only a few (profiles.json: every person's state is a part).
const plain = (v) => Array.isArray(v) || (isObject(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v)) && typeof v.toJSON !== "function");
const partsOf = function* (v, further = true) {
  const list = Array.isArray(v);
  const keys = list ? v : Object.keys(v);
  const into = further && keys.length <= 32;
  let lead = list ? "[" : "{";
  for (let i = 0; i < keys.length; i++) {
    const el = list ? v[i] : v[keys[i]];
    const name = list ? "" : `${JSON.stringify(keys[i])}:`;
    if (into && plain(el)) {
      yield lead + name;
      yield* partsOf(el, false);
    } else {
      const text = JSON.stringify(el);
      if (text === undefined && !list) continue;
      yield lead + name + (text === undefined ? "null" : text);
    }
    lead = ",";
  }
  yield (lead === "," ? "" : lead) + (list ? "]" : "}");
};
// The same text as UTF-8, and its digest: { blocks, size, digest }. For lib/slices.js;
// null once `still()` says no. From `until` (performance.now()) on it no longer pauses.
const textSlowly = function* (data, still, until) {
  const hash = crypto.createHash("md5");
  const blocks = [];
  let size = 0;
  let text = "";
  const cut = () => { const b = Buffer.from(text); hash.update(b); blocks.push(b); size += text.length; text = ""; };
  for (const part of partsOf(data)) {
    text += part;
    if (text.length >= BLOCK) cut();
    if (performance.now() > until) continue;
    yield;
    if (!still()) return null;
  }
  cut();
  return { blocks, size, digest: `${size}:${hash.digest("hex")}` };
};

// ------------------------------------------------------ the recovery record
// <dir>/store-recovery.json: what was recovered, from what, and what was lost. A
// plain file, not a JsonStore: it must not depend on what it reports about.
const recoveryFile = (dir) => path.join(dir, "store-recovery.json");
const readRecoveries = (dir) => {
  try {
    const list = JSON.parse(fs.readFileSync(recoveryFile(dir), "utf-8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const writeRecoveries = (dir, list) => {
  try { atomicWriteSync(recoveryFile(dir), JSON.stringify(list.slice(-RECOVERIES_KEPT), null, 1)); } catch {}
};
const recordRecovery = (dir, rec) => {
  const list = readRecoveries(dir);
  list.push(rec);
  writeRecoveries(dir, list);
};

// The backup system's copy of a store: (filePath) -> { text, at, name } | null. Lazy
// and fenced: the stores load before anything else, and a broken backup folder must
// never stop a boot.
let backupLookup = (filePath) => {
  try { return require("./backup").newestGoodCopySync(filePath); } catch { return null; }
};

// ------------------------------------------------- one writer per data folder
// THE RUNNING SERVER OWNS ITS DATA FOLDER: it claims it once it holds its port
// (claimOwnership). From then on any OTHER process (a test, a tool, a second copy
// that lost the port) with a store in that folder or below it writes nothing there,
// and says so once. A test suite run inside the live folder would otherwise flush
// its fixtures over the household's profiles. With no live owner, writes go ahead.
const OWNER_FILE = ".aurora-owner.json";
let ownedDir = null;
const ownerCache = new Map(); // dir -> { at, foreign: bool, pid }
const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === "EPERM"; }
};
// Is the process that claimed the folder still running? Its number alone does not say:
// after a power cut, or a shutdown of Windows (which stops the server without a word), the
// claim is still there, and by the next start another program may have the number. A
// server that believed it saved nothing until its next restart.
const bornAt = (pid) => { // which process this is, beyond its number (Linux)
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return `${fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()}/${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`;
  } catch {
    return null;
  }
};
const programOf = new Map(); // pid -> its program's name (Windows; asked once, it takes half a second)
const otherProgram = (pid, exe) => {
  if (process.platform !== "win32") return false;
  if (!programOf.has(pid)) {
    const r = require("child_process").spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    programOf.set(pid, (/^"([^"]+)","\d+"/.exec(String(r.stdout || "").trim()) || [])[1] || null);
  }
  const name = programOf.get(pid);
  return !!name && name.toLowerCase() !== String(exe || "node.exe").toLowerCase();
};
const ownerRuns = (owner) => {
  const pid = Number(owner.pid);
  if (!pidAlive(pid)) return false;
  const born = owner.born ? bornAt(pid) : null;
  if (born) return born === owner.born;
  if (Number(owner.up) > os.uptime()) return false; // the machine was started again since
  return !otherProgram(pid, owner.exe);
};
const foreignOwnerOf = (filePath) => {
  let dir = path.dirname(path.resolve(filePath));
  for (let i = 0; i < 4; i++) {
    const hit = ownerCache.get(dir);
    let rec = hit && Date.now() - hit.at < 2000 ? hit : null;
    if (!rec) {
      let owner = null;
      try { owner = JSON.parse(fs.readFileSync(path.join(dir, OWNER_FILE), "utf8")); } catch {}
      const pid = owner && Number(owner.pid);
      rec = { at: Date.now(), foreign: !!(owner && pid !== process.pid && ownerRuns(owner)), pid, exists: !!owner };
      ownerCache.set(dir, rec);
    }
    if (rec.exists) return rec.foreign ? rec.pid : null;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
};
const claimOwnership = (dir) => {
  const abs = path.resolve(dir);
  const file = path.join(abs, OWNER_FILE);
  const other = foreignOwnerOf(path.join(abs, "x"));
  if (other) throw new Error(`another Aurora (pid ${other}) owns ${abs}`);
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), up: os.uptime(), born: bornAt(process.pid), exe: path.basename(process.execPath) }));
  ownedDir = abs;
  ownerCache.delete(abs);
  return file;
};
// The same for a server that starts: a claim that could not be written (a full disk) is said, and tried
// again until it can be. (Not one that is refused: while another server has the folder, waiting for it
// to stop would take the folder from it when it is only being restarted.)
const claimWhenPossible = (dir, everyMs = 30000) => {
  let said = "";
  const go = () => {
    try {
      claimOwnership(dir);
      if (said) console.log("[store] the data folder is this server's now");
    } catch (e) {
      if (e.message !== said) console.error("[store]", (said = e.message));
      if (e.code) setTimeout(go, everyMs).unref();
    }
  };
  go();
};
const releaseOwnership = () => {
  if (!ownedDir) return;
  const file = path.join(ownedDir, OWNER_FILE);
  try { const o = JSON.parse(fs.readFileSync(file, "utf8")); if (Number(o.pid) === process.pid) fs.unlinkSync(file); } catch {}
  ownedDir = null;
};
const refusedOnce = new Set();
// Why the stores of a folder are not in SQLite, said once per folder.
const sqlOffSaid = new Set();
const noteSqlOff = (dir, why) => {
  const key = path.resolve(dir);
  if (sqlOffSaid.has(key)) return;
  sqlOffSaid.add(key);
  if (/^switched off/.test(why)) console.log(`[store] SQLite ${why}: the stores stay JSON files`);
  else console.warn(`[store] SQLite cannot be used (${why}): the stores stay JSON files`);
};

class JsonStore {
  // opts: { kind: "critical" | "state" | "cache", shape: (data) => null | "what is wrong",
  //         backupLookup,
  //         prepare: () => void            called just before each write (a store
  //                                        whose data is built from elsewhere fills it in)
  //         afterWrite: (text, token, sum) => void
  //                                        called once the disk holds `text` (null for a
  //                                        store written in slices), with what prepare
  //                                        returned and the text's md5 (null: not known)
  //         digestOnLoad: true             keep the md5 of the text this run started
  //                                        from in `loadedMd5` }
  // All optional; the kind and the shape follow the file's name.
  constructor(filePath, fallback, opts = {}) {
    this.filePath = filePath;
    this.name = path.basename(filePath);
    this.kind = opts.kind || kindFor(filePath);
    this._prepare = typeof opts.prepare === "function" ? opts.prepare : null;
    this._afterWrite = typeof opts.afterWrite === "function" ? opts.afterWrite : null;
    this._digestOnLoad = !!opts.digestOnLoad;
    this.loadedMd5 = null; // (digestOnLoad) md5 of what this run started from
    this.saveTimer = null;
    this.saveDueAt = 0; // when the scheduled write fires
    this._writer = new FileWriter(filePath, { durable: this.kind !== "cache" });
    this._busy = null; // the asynchronous write under way (a promise)
    this._again = false; // asked for again while it was under way
    this._goodBusy = false;
    this.retryTimer = null;
    this.rev = 0; // how many times save() was asked for: a cheap "has this changed" for caches built from it
    this.dirty = false; // changed in memory since the last successful write
    this._keys = null; // save({ keys }): the only keys changed since then; null = look at everything
    this.unsavedSince = 0; // a write is failing since then (0 = fine)
    this.failures = 0;
    this.safeMode = null; // { since, problem, keptAs } — never written while set
    this.recovered = null; // how this run's data was recovered, if it was
    this._unread = false; // the file could not be read, nor copied: see _keepUnread
    this.lastSavedAt = 0;
    this.lastGoodAt = 0;
    this.writes = 0;
    this.skipped = 0;
    this._written = null; // digest of what the disk holds
    this._size = 0; // the length of its text, as last seen
    const fallbackValue = () => (typeof fallback === "function" ? fallback() : fallback);
    const named = opts.shape || SHAPES[this.name.toLowerCase()] || null;
    const proto = fallbackValue();
    this._check = (data) => (named ? named(data) : null) || sameKind(data, proto);
    this._backupLookup = opts.backupLookup || backupLookup;
    // where the data lives: "json" (its file) or "sqlite" (lib/sqlitestore.js)
    this.backend = "json";
    this._sql = null;
    this._sqlWanted = opts.sqlite !== undefined ? !!opts.sqlite : SQLITE_STORES.has(this.name.toLowerCase());
    this.data = this._load(fallbackValue);
    instances.add(this);
  }

  _goodPath(n) { return `${this.filePath}.good${n}`; }

  _load(fallbackValue) {
    const file = this.filePath;
    this._sweepTemp();
    // "start this one empty": said by a marker file, on purpose
    const marker = `${file}.start-empty`;
    if (fs.existsSync(marker)) {
      console.warn(`[store] ${this.name}: starting empty on request (${path.basename(marker)})`);
      this._startEmptyMarker = marker;
      const empty = fallbackValue();
      if (this._sqlWanted) this._startEmptySql(empty);
      return empty;
    }
    if (this._sqlWanted) return this._loadSql(fallbackValue);
    return this._loadJson(fallbackValue);
  }

  // ------------------------------------------------ the SQLite side of a load
  // Whatever happens here, the store ends up with its data: from SQLite, or from its
  // JSON file through every recovery _loadJson knows. Never empty because SQLite
  // failed.
  _loadSql(fallbackValue) {
    const foreign = !!foreignOwnerOf(this.filePath);
    const got = sqlitestore.backendFor(this.filePath, { foreign });
    const sql = got.backend;
    if (!sql) {
      if (got.why) noteSqlOff(path.dirname(this.filePath), got.why);
      // Its rows are the truth all the same. The last-good copy is older, and once this run
      // had saved it, the next start would take it over them.
      if (got.held && mtimeOf(this.filePath) <= got.held.updatedAt) {
        const data = JSON.parse(got.held.text);
        if (!this._check(data)) return data;
      }
      return this._loadJson(fallbackValue);
    }
    const look = sql.inspect(this.filePath);
    if (got.mode === "handback") {
      // switched off: a store whose truth is the database is written back
      // as its JSON file, then runs as one
      if (look.migrated && look.json !== "newer" && !foreign) {
        const r = sql.load();
        if (r.ok && !this._check(r.data)) {
          try {
            atomicWriteSync(this.filePath, JSON.stringify(r.data));
            console.warn(`[store] ${this.name}: SQLite is ${got.why} — handed back to ${this.name} (${r.rows} rows)`);
            sql.db.event(this.name, "handback", `${r.rows} rows`);
          } catch (e) {
            console.error(`[store] ${this.name}: SQLite is ${got.why}, and handing it back to ${this.name} failed (${e.message}) — kept in SQLite for this run`);
            this.backend = "sqlite";
            this._sql = sql;
            return r.data;
          }
        }
      }
      return this._loadJson(fallbackValue);
    }
    // a newer JSON file that cannot be read is no reason to leave good rows:
    // it is set aside, and SQLite stays the truth
    if (look.migrated && look.json === "newer") {
      const r = readChecked(this.filePath, this._check);
      if (!r.ok) {
        console.warn(`[store] ${this.name}: a ${this.name} newer than its SQLite rows was found, but it is ${r.problem} — SQLite stays the truth`);
        look.json = foreign ? "none" : "older";
      }
    }
    if (look.migrated && look.json !== "newer") {
      if (!foreign && look.json === "leftover") this._renameJson(sql, "migrated"); // a kill between the commit and the rename
      else if (!foreign && look.json === "older") this._renameJson(sql, "conflict");
      const r = sql.load();
      let problem = r.ok ? null : r.problem;
      if (r.ok) {
        const bad = this._check(r.data);
        if (!bad) {
          this.backend = "sqlite";
          this._sql = sql;
          if (!foreign) this._noteGoodAtLoadSql(r.data, look.reg);
          return r.data;
        }
        problem = `the wrong shape (${bad})`;
      }
      // its rows cannot be used: the same recovery as a damaged file
      const keptAs = foreign ? null : this._keepRows(sql);
      const data = this._loadJson(fallbackValue, { ok: false, problem: `${problem} in ${sqlitestore.DB_NAME}`, keptAs, damagedAt: look.reg.updated_at });
      return this._adoptSql(sql, data, { why: "recovered", foreign });
    }
    // Not in the database yet (the switch), or a JSON file newer than it.
    let override = null;
    if (!look.migrated && sql.db.damaged && !fs.existsSync(this.filePath) && this._migratedCopies().length) {
      override = { ok: false, problem: `${sqlitestore.DB_NAME} was damaged (${sql.db.damaged.problem})`, keptAs: sql.db.damaged.keptAs, damagedAt: Date.now() };
    }
    const data = this._loadJson(fallbackValue, override);
    if (this.safeMode) return data; // never moved while nothing good was found
    return this._adoptSql(sql, data, { why: look.migrated ? "import" : "migrate", foreign });
  }

  // `data` becomes the store's content in SQLite (verified; Backend.replaceAll). On
  // success the JSON file is kept under another name; on failure nothing has changed
  // and the store runs on its JSON file.
  _adoptSql(sql, data, { why, foreign }) {
    if (foreign) return data; // a process that does not own the folder moves nothing
    const file = this.filePath;
    const hadJson = fs.existsSync(file);
    let sourceText = null;
    if (hadJson) { try { sourceText = fs.readFileSync(file, "utf8"); } catch {} }
    let text;
    try { text = JSON.stringify(data); } catch { text = null; }
    if (why === "import") {
      // what SQLite held is kept when the file replaces something different
      try {
        const cur = sql.exportText();
        if (cur !== null && cur !== text) {
          const keep = `${file}.sqlite-before-${sqlitestore.stamp()}.json`;
          atomicWriteSync(keep, cur);
          console.warn(`[store] ${this.name}: its JSON file is newer than its SQLite rows — importing it; what SQLite held is kept as ${path.basename(keep)}`);
        }
      } catch (e) {
        console.error(`[store] ${this.name}: NOT imported into SQLite (what it held could not be kept first: ${e.message}) — it runs on its JSON file`);
        return data;
      }
    }
    const r = sql.replaceAll(data, { from: hadJson ? this.name : why, sourceText });
    if (!r.ok) {
      console.error(`[store] ${this.name}: NOT moved into SQLite (${r.problem}) — it stays a JSON file, unchanged`);
      sql.db.event(this.name, `${why}-failed`, r.problem);
      return data;
    }
    this.backend = "sqlite";
    this._sql = sql;
    let kept = null;
    if (sqlitestore._internals.hooks.beforeRename) sqlitestore._internals.hooks.beforeRename(this.name);
    if (hadJson) kept = this._renameJson(sql, "migrated", { quiet: true });
    const words = why === "migrate" ? "moved into SQLite" : why === "import" ? "imported into SQLite" : "recovered into SQLite";
    console.log(`[store] ${this.name}: ${words} — ${r.rows} rows, verified (row count and checksum), ${r.ms.toFixed(1)} ms${kept ? `; the JSON file is kept as ${kept}` : ""}`);
    sql.db.event(this.name, why, `${r.rows} rows, md5 ${r.md5}, ${r.ms.toFixed(1)} ms${kept ? `, kept ${kept}` : ""}`);
    return data;
  }

  // The JSON file out of the way, kept: <name>.migrated-<time> (moved into SQLite) or
  // <name>.conflict-<time> (older than SQLite's rows).
  _renameJson(sql, as, { quiet = false } = {}) {
    const to = `${this.filePath}.${as}-${sqlitestore.stamp()}`;
    try {
      renameRetry(this.filePath, to);
    } catch (e) {
      console.error(`[store] ${this.name}: could not rename ${this.name} to ${path.basename(to)} (${e.code || e.message}) — tried again at the next start`);
      return null;
    }
    if (as === "conflict") console.warn(`[store] ${this.name}: a ${this.name} older than its SQLite rows was found — SQLite stays the truth; the file is kept as ${path.basename(to)}`);
    else if (!quiet) console.log(`[store] ${this.name}: the JSON file it was moved from is now ${path.basename(to)}`);
    sql.db.event(this.name, `renamed-${as}`, path.basename(to));
    return path.basename(to);
  }

  // Rows that cannot be used are written out raw before anything replaces them.
  _keepRows(sql) {
    try {
      const rows = sql.db.readRows(this.name);
      const keep = `${this.filePath}.corrupt-${Date.now()}`;
      fs.writeFileSync(keep, rows.map((r) => JSON.stringify(r)).join("\n"));
      return path.basename(keep);
    } catch {
      return null;
    }
  }

  // The <name>.migrated-* files beside it, newest first.
  _migratedCopies() {
    try {
      const dir = path.dirname(this.filePath);
      const pre = `${this.name}.migrated-`;
      return fs.readdirSync(dir).filter((n) => n.startsWith(pre)).sort().reverse().map((n) => path.join(dir, n));
    } catch {
      return [];
    }
  }

  // "Start empty" for a store that is (or would be) in SQLite.
  _startEmptySql(empty) {
    if (foreignOwnerOf(this.filePath)) return;
    const got = sqlitestore.backendFor(this.filePath);
    if (!got.backend || got.mode !== "use") return;
    const r = got.backend.replaceAll(empty, { from: "start-empty" });
    if (!r.ok) { console.error(`[store] ${this.name}: could not start it empty in SQLite (${r.problem}) — it runs on its JSON file`); return; }
    if (fs.existsSync(this.filePath)) this._renameJson(got.backend, "migrated", { quiet: true });
    this.backend = "sqlite";
    this._sql = got.backend;
    try { fs.unlinkSync(this._startEmptyMarker); } catch {}
    this._startEmptyMarker = null;
  }

  // As _noteGoodAtLoad, for a store loaded from SQLite.
  _noteGoodAtLoadSql(data, reg) {
    if (this.kind === "cache") return;
    try { if (!this._goodSince(reg.updated_at)) this._writeGood(JSON.stringify(data)); } catch {}
  }

  // Is there a last-good copy not older than `at`, or taken in the last ten minutes?
  _goodSince(at) {
    const good = (this.lastGoodAt = mtimeOf(this._goodPath(1)));
    return !goodDue(good) || (good >= at && good < Date.now());
  }

  // The JSON side of a load. `override`: what to make of the live copy instead of
  // reading the file ({ ok: false, problem, keptAs, damagedAt }: the store's SQLite
  // rows could not be used).
  _loadJson(fallbackValue, override = null) {
    const file = this.filePath;
    const live = override || readChecked(file, this._check);
    if (live.ok) {
      if (this._digestOnLoad) this.loadedMd5 = md5(live.raw);
      this._written = null;
      this._size = live.raw.length;
      if (live.marked) { this.dirty = true; this._retryLater(); } // written again without it: a backup reads the file too
      if (this.kind !== "cache") this._noteGoodAtLoad(live.raw);
      return live.data;
    }
    if (this.kind === "cache") {
      // as it always was: set a damaged one aside, start from defaults
      if (live.problem !== "missing") this._setAside(live.problem, "starting from defaults");
      return fallbackValue();
    }

    // ---- not a cache, and the live file cannot be used
    const damagedAt = override ? override.damagedAt || 0 : mtimeOf(file);
    const candidates = [];
    // (a date still to come says nothing: this machine's clock stood ahead then)
    const dated = (at) => (at < Date.now() + 3600 * 1000 ? at : 0);
    for (let n = GOOD_COPIES; n >= 1; n--) {
      const r = readChecked(this._goodPath(n), this._check);
      // (each was taken after the one behind it, whatever their dates say)
      const at = Math.max(dated(mtimeOf(this._goodPath(n))), candidates.length ? candidates[0].at : 0);
      if (r.ok) candidates.unshift({ from: `its last good copy (${path.basename(this._goodPath(n))})`, source: "last-good", data: r.data, at });
    }
    if (candidates.length || live.problem !== "missing" || this.kind === "critical") {
      let b = null;
      try { b = this._backupLookup(file); } catch { b = null; }
      if (b && typeof b.text === "string") {
        let data;
        let ok = true;
        try { data = JSON.parse(b.text); } catch { ok = false; }
        if (ok && !this._check(data)) candidates.push({ from: `the backup ${b.name}`, source: "backup", data, at: dated(b.at || 0) });
      }
      // (a last-good copy is taken at a write only, and not at each: after a busy evening
      // and a quiet week the backup knows more)
      candidates.sort((x, y) => y.at - x.at);
    }
    // a store that was moved into SQLite: the JSON file it was moved from (older than
    // anything above, better than nothing)
    if (!candidates.length) {
      for (const m of this._migratedCopies()) {
        const r = readChecked(m, this._check);
        if (r.ok) { candidates.push({ from: `the file it was moved into SQLite from (${path.basename(m)})`, source: "migrated", data: r.data, at: mtimeOf(m) }); break; }
      }
    }
    if (!candidates.length && live.problem === "missing") return fallbackValue(); // a first start

    const keptAs = override ? override.keptAs || null : live.problem === "missing" || live.problem === "empty" ? null : this._copyAside();
    this._unread = !override && !keptAs && /^unreadable/.test(live.problem);
    const dir = path.dirname(file);
    if (candidates.length) {
      const c = candidates[0];
      const lostMs = damagedAt && c.at ? Math.max(0, damagedAt - c.at) : null;
      const rec = { at: Date.now(), store: this.name, problem: live.problem, from: c.from, source: c.source, sourceAt: c.at || null, damagedAt: damagedAt || null, lostMs, keptAs: keptAs ? path.basename(keptAs) : null, safeMode: false, announced: false, acknowledged: false };
      // the literal the healer's "store-corrupt" signature reads
      console.error(`Corrupt store ${file} — backed up to ${keptAs || "(nothing to keep: it was " + live.problem + ")"}, RESTORED from ${c.from}${lostMs != null ? `; changes from the ${fmtSpan(lostMs)} before the damage are lost` : ""}`);
      const text = JSON.stringify(c.data);
      this._size = text.length;
      if (this._digestOnLoad) this.loadedMd5 = md5(text);
      this.recovered = rec;
      recordRecovery(dir, rec);
      if (this._mayWrite()) {
        try {
          atomicWriteSync(file, text);
          this._written = digest(text);
        } catch (e) {
          console.error(`Failed to save ${this.filePath}: ${e.message} (the restored copy is in memory; it will be written again)`);
          this.dirty = true;
          this._retryLater();
        }
      }
      return c.data;
    }

    if (this.kind === "critical") {
      const rec = { at: Date.now(), store: this.name, problem: live.problem, from: null, source: "none", sourceAt: null, damagedAt: damagedAt || null, lostMs: null, keptAs: keptAs ? path.basename(keptAs) : null, safeMode: true, announced: false, acknowledged: false };
      this.safeMode = { since: rec.at, problem: live.problem, keptAs: rec.keptAs };
      console.error(`Corrupt store ${file} — backed up to ${keptAs || "(nothing to keep: it was " + live.problem + ")"}, and NO good copy exists (no last-good copy, no backup). SAFE MODE: ${this.name} runs on defaults in memory and is NOT written until the admin decides (admin page → Server → Checks).`);
      this.recovered = rec;
      recordRecovery(dir, rec);
      return fallbackValue();
    }

    const rec = { at: Date.now(), store: this.name, problem: live.problem, from: null, source: "defaults", sourceAt: null, damagedAt: damagedAt || null, lostMs: null, keptAs: keptAs ? path.basename(keptAs) : null, safeMode: false, announced: false, acknowledged: false };
    console.error(`Corrupt store ${file} — backed up to ${keptAs || "(nothing to keep: it was " + live.problem + ")"}, starting from defaults (no good copy exists)`);
    this.recovered = rec;
    recordRecovery(dir, rec);
    return fallbackValue();
  }

  _copyAside() {
    try {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      fs.copyFileSync(this.filePath, backup);
      return backup;
    } catch {
      return null;
    }
  }

  // A file that could not be read at the start (another program holds it; it is closed to
  // this user) may well be whole: kept before anything is written over it. False: not yet.
  _keepUnread() {
    if (!this._unread || this.backend !== "json") return true;
    if (fs.existsSync(this.filePath)) {
      let to = this._copyAside();
      if (!to) {
        to = `${this.filePath}.corrupt-${Date.now()}`;
        try { io.renameSync(this.filePath, to); } catch { return false; }
      }
      const { at } = this.recovered;
      this.recovered.keptAs = path.basename(to);
      console.warn(`[store] ${this.name}: the file that could not be read at the start is kept as ${this.recovered.keptAs}`);
      const dir = path.dirname(this.filePath);
      writeRecoveries(dir, readRecoveries(dir).map((r) => (r.store === this.name && r.at === at ? { ...r, keptAs: this.recovered.keptAs } : r)));
    }
    this._unread = false;
    return true;
  }

  // A cache that cannot be read: kept beside it, said, forgotten.
  _setAside(problem, then) {
    const filePath = this.filePath;
    const backup = this._copyAside();
    if (backup) console.error(`Corrupt store ${filePath} — backed up to ${backup}, ${then}`);
  }

  // Temp files of writes that never finished (a kill before the rename): this store's,
  // older than a minute.
  _sweepTemp() {
    try {
      const dir = path.dirname(this.filePath);
      const base = this.name;
      for (const n of fs.readdirSync(dir)) {
        if (!n.startsWith(`${base}.`) || !n.endsWith(".tmp")) continue;
        const p = path.join(dir, n);
        try { if (Date.now() - fs.statSync(p).mtimeMs > 60 * 1000) fs.unlinkSync(p); } catch {}
      }
    } catch {}
  }

  // A live file that just loaded fine IS a good state: make sure a copy of
  // it exists (a settings file may not be saved again for months). A large one is
  // copied while the server goes on starting.
  _noteGoodAtLoad(text) {
    if (this._goodSince(mtimeOf(this.filePath))) return;
    if (text.length < SLICE_FROM) this._writeGood(text);
    else this._writeGoodAsync(text);
  }

  // Rotate in one more last-good copy: written beside the others, read back
  // and parsed, and only then given its name.
  _writeGood(text) {
    const g1 = this._goodPath(1);
    const g2 = this._goodPath(2);
    const tmp = `${g1}.${process.pid}.tmp`;
    try {
      const fd = fs.openSync(tmp, "w", modeOf(this.filePath));
      try { giveBack(fd, this.filePath); fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      const back = fs.readFileSync(tmp, "utf-8");
      if (back !== text) throw new Error("the copy did not read back as written");
      if (fs.existsSync(g1)) { try { renameRetry(g1, g2); } catch {} }
      renameRetry(tmp, g1);
      this.lastGoodAt = Date.now();
      return true;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch {}
      return false;
    }
  }

  // Never in safe mode (see the note at the top), nor in a folder another server owns.
  _mayWrite() {
    if (this.safeMode) return false;
    const other = foreignOwnerOf(this.filePath);
    if (!other) {
      if (this._keepUnread()) return true;
      this._failed(new Error("the file there can be neither read nor moved"));
      return false;
    }
    if (!refusedOnce.has(this.filePath)) {
      refusedOnce.add(this.filePath);
      console.warn(`[store] ${this.name}: not written — the running server (pid ${other}) owns this data folder`);
    }
    this.dirty = false;
    return false;
  }

  _prepared() {
    if (!this._prepare) return undefined;
    try { return this._prepare(); } catch (err) { console.error(`Failed to prepare ${this.filePath}:`, err.message); return undefined; }
  }

  // What is to be written, now: { text, digest, token, rev } — or null (it may not be
  // written; nothing serialisable).
  _snapshot() {
    if (!this._mayWrite()) return null;
    const token = this._prepared();
    let text;
    try {
      text = JSON.stringify(this.data);
    } catch (err) {
      console.error(`Failed to save ${this.filePath}:`, err.message);
      return null;
    }
    if (typeof text !== "string") return null;
    this._size = text.length;
    return { text, digest: digest(text), token, rev: this.rev };
  }

  _unchanged(snap) {
    if (snap.digest !== this._written || this._writer.inflight || !fs.existsSync(this.filePath)) return false;
    if (this.rev === snap.rev) this.dirty = false;
    this.unsavedSince = 0; // (a change that could not be written was taken back)
    this.failures = 0;
    this.skipped++;
    this._wrote(snap);
    return true;
  }

  _failed(err) {
    // not forgotten: marked unsaved, and tried again shortly
    this.failures++;
    this._noRoom = FULL.test(err.code || "");
    if (!this.unsavedSince) this.unsavedSince = Date.now();
    if (this.failures === 1 || this.failures % 30 === 0) console.error(`Failed to save ${this.filePath}:`, `${err.message}${this.failures > 1 ? ` (attempt ${this.failures}; still trying)` : " (will be tried again)"}`);
    this.dirty = true;
    this._retryLater();
  }

  // The disk holds snap.text now. good: "sync" | "async" — how a due
  // last-good copy is taken.
  _succeeded(snap, good) {
    if (this.unsavedSince) console.log(`[store] ${this.name} saved again after ${this.failures} failed attempt${this.failures === 1 ? "" : "s"}`);
    this._written = snap.digest;
    if (this.rev === snap.rev) this.dirty = false;
    this.unsavedSince = 0;
    this.failures = 0;
    this.lastSavedAt = Date.now();
    this.writes++;
    if (this._startEmptyMarker) { try { fs.unlinkSync(this._startEmptyMarker); } catch {} this._startEmptyMarker = null; }
    if (this.kind !== "cache" && goodDue(this.lastGoodAt)) {
      let fine = false;
      try { fine = !this._check(this.data); } catch {}
      if (fine) {
        if (good === "sync") this._writeGood(snap.text);
        else this._writeGoodAsync(snap.blocks || snap.text);
      }
    }
    this._wrote(snap);
  }

  // ------------------------------------------------ writing into SQLite
  // One transaction of what changed since the last write (Backend.write), on the loop:
  // no fsync (that is a worker's; only the first after a checkpoint has one, every ten
  // minutes at most), so it is short. Unsaved and tried again
  // on a failure; after a few in a row the store goes back to its JSON file for the
  // rest of the run, and the next start imports it again.
  // good: "sync" | "async", how a due last-good copy is taken.
  _writeSql(good) {
    if (!this._mayWrite()) return false;
    const token = this._prepared();
    const rev = this.rev;
    let r;
    try {
      r = this._sql.write(this.data, this.dirty ? this._keys : null);
    } catch (err) {
      this._failed(err);
      if (this.failures >= sqlitestore._internals.FALLBACK_AFTER_FAILURES) this._fallBackToJson(err);
      return false;
    }
    if (this.unsavedSince) console.log(`[store] ${this.name} saved again after ${this.failures} failed attempt${this.failures === 1 ? "" : "s"}`);
    if (this.rev === rev) this.dirty = false;
    this.unsavedSince = 0;
    this.failures = 0;
    this.lastSavedAt = Date.now();
    if (r === "unchanged") this.skipped++;
    else this.writes++;
    if (this._startEmptyMarker) { try { fs.unlinkSync(this._startEmptyMarker); } catch {} this._startEmptyMarker = null; }
    let text = null;
    if (r !== "unchanged" && this.kind !== "cache" && goodDue(this.lastGoodAt, goodEvery(this._sql.bytes()))) {
      let fine = false;
      try { fine = !this._check(this.data); } catch {}
      if (fine) {
        try { text = JSON.stringify(this.data); } catch {}
        if (text) { if (good === "sync") this._writeGood(text); else this._writeGoodAsync(text); }
      }
    }
    if (this._afterWrite) {
      try { if (text === null) text = JSON.stringify(this.data); } catch {}
      if (text !== null) this._wrote({ text, token });
    }
    return true;
  }

  _fallBackToJson(err) {
    console.error(`[store] ${this.name}: ${sqlitestore.DB_NAME} will not take writes (${err && err.message}) — ${this.name} is written as a JSON file from now on; the next start moves it back into SQLite`);
    try { this._sql.db.event(this.name, "fallback-json", err && err.message); } catch {}
    this.backend = "json";
    this._written = null;
    this.failures = 0;
    this.unsavedSince = this.unsavedSince || Date.now();
    this.dirty = true;
  }

  // Synchronous: returns true when the disk holds what memory holds.
  _writeNow() {
    if (this.backend === "sqlite") return this._writeSql("sync");
    const snap = this._snapshot();
    if (!snap) return false;
    if (this._unchanged(snap)) return true;
    try {
      this._writer.writeSync(snap.text);
    } catch (err) {
      this._failed(err);
      return false;
    }
    this._succeeded(snap, "sync");
    return true;
  }

  // Asynchronous (what the timers use): the snapshot is taken now, the writing happens
  // off the loop. One at a time; asked again meanwhile, it runs once more. Returns a
  // promise of "disk holds it".
  _writeAsync() {
    if (this.backend === "sqlite") return Promise.resolve(this._writeSql("async"));
    if (this._busy) { this._again = true; return this._busy; }
    let p;
    if (this._size >= SLICE_FROM && inSlices() && plain(this.data)) p = this._writeSliced();
    else {
      const snap = this._snapshot();
      if (!snap) return Promise.resolve(false);
      if (this._unchanged(snap)) return Promise.resolve(true);
      p = this._put(snap);
    }
    this._busy = p;
    p.then(() => {
      this._busy = null;
      if (this._again) {
        this._again = false;
        this._writeDue();
      }
    });
    return p;
  }

  _put(snap) {
    return this._writer.write(snap.blocks || snap.text).then(
      (r) => { if (r !== "superseded") this._succeeded(snap, "async"); return true; },
      (err) => { this._failed(err); return false; },
    );
  }

  // The text is made without holding the loop, and begun again when the store changed (or
  // flush() wrote it) before it was whole: half of a change is never written. Changed all
  // the time, it is written in one go after a few tries, as a small store is.
  async _writeSliced() {
    if (!this._mayWrite()) return false;
    const until = performance.now() + SLICES_MOST_MS;
    for (let i = 0; i < SLICE_TRIES; i++) {
      const token = this._prepared();
      const { rev, data } = this;
      const { syncSeq } = this._writer;
      const still = () => this.rev === rev && this.data === data && this._writer.syncSeq === syncSeq;
      let got;
      try { got = await slices.slowly(textSlowly(data, still, until), { ms: SLICE_MS * 2 ** i }); } catch { break; } // (nothing serialisable: said below)
      if (got && still()) { // (no await from here to the write: a flush() in between would be written over)
        this._size = got.size;
        const snap = { ...got, token, rev };
        return this._unchanged(snap) || this._put(snap);
      }
      if (!this.dirty) return true; // flush() was faster
    }
    const snap = this._snapshot();
    return snap ? this._unchanged(snap) || this._put(snap) : false;
  }

  // Write now, off the loop (no debounce). Returns the promise.
  persist() {
    this._unarm();
    this.rev++;
    this._keys = null;
    this.dirty = true;
    return this._writeAsync();
  }

  // Resolves when no write of this store is under way.
  async idle() {
    for (let i = 0; i < 1000 && (this._busy || this._writer.inflight || this._goodBusy); i++) {
      if (this._busy) await this._busy;
      else if (this._writer.inflight) await this._writer.idle();
      else await pause(5);
    }
  }

  // The last-good copy, off the loop (a temp file of its own; the same
  // read-back check before it is given its name).
  // `text`: a string, or a list of buffers.
  async _writeGoodAsync(text) {
    if (this._goodBusy) return false;
    this._goodBusy = true;
    const g1 = this._goodPath(1);
    const g2 = this._goodPath(2);
    const tmp = `${g1}.${process.pid}.a${++tmpSeq}.tmp`;
    let fh = null;
    try {
      const blocks = Array.isArray(text) ? text : [Buffer.from(text)];
      fh = await aio.open(tmp, "w", await modeOfAsync(this.filePath));
      await giveBackAsync(fh, this.filePath);
      for (const b of blocks) await fh.writeFile(b);
      await fh.sync();
      await fh.close();
      fh = null;
      const back = await aio.readFile(tmp);
      let at = 0;
      if (!blocks.every((b) => back.subarray(at, (at += b.length)).equals(b)) || at !== back.length) throw new Error("the copy did not read back as written");
      if (fs.existsSync(g1)) { try { await aio.rename(g1, g2); } catch {} }
      await aio.rename(tmp, g1);
      this.lastGoodAt = Date.now();
      return true;
    } catch {
      if (fh) { try { await fh.close(); } catch {} }
      try { await aio.unlink(tmp); } catch {}
      return false;
    } finally {
      this._goodBusy = false;
    }
  }

  _wrote({ text = null, digest: dig = "", token }) {
    if (!this._afterWrite) return;
    try { this._afterWrite(text, token, md5In(dig)); } catch (err) { console.error(`[store] ${this.name}: after-write step failed:`, err.message); }
  }

  _retryLater() {
    if (this.retryTimer) return;
    // Every attempt at a large store on a disk with a little room left takes that room from the
    // small ones, and writes gigabytes an hour for nothing. (What is saved meanwhile is tried at once;
    // a file another program holds is let go of any moment.)
    const wait = this._size < SLICE_FROM || !this._noRoom ? RETRY_LATER_MS : Math.min(RETRY_MOST_MS, RETRY_LATER_MS * 2 ** Math.max(0, this.failures - 1));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this._writeDue();
    }, wait);
    this.retryTimer.unref?.();
  }

  // A write whose time has come (it had to wait for another one, or failed). A save that
  // may wait (`within`: up to an hour) goes along with it: it does not hold it up.
  _writeDue() {
    if (!this.dirty) return;
    this._unarm();
    this._writeAsync();
  }

  _unarm() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.saveDueAt = 0;
  }

  // save(): written DEBOUNCE_MS from the first of a burst.
  // save({ within }): written at the latest `within` ms from now; a write due sooner
  // stands, one due later is brought forward.
  // save({ keys: ["a", "b"] }): a store that is one map says which keys changed (set
  // or deleted), one that is an array which of its elements changed (put in, taken out
  // or moved ones are seen anyway), and in SQLite only those rows are worked out. Leave it
  // out when not sure, or when the order of the map's keys matters.
  save(opts) {
    this.rev++;
    if (opts && opts.keys) { if (!this.dirty) this._keys = new Set(opts.keys); else if (this._keys) for (const k of opts.keys) this._keys.add(k); }
    else this._keys = null;
    this.dirty = true;
    const within = opts && Number.isFinite(opts.within) ? Math.max(0, opts.within) : DEBOUNCE_MS;
    const due = Date.now() + within;
    if (this.saveTimer) {
      if (this.saveDueAt <= due) return;
      clearTimeout(this.saveTimer);
    }
    this.saveDueAt = due;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveDueAt = 0;
      this._writeAsync();
    }, within);
    // A write on a long cadence (up to an hour away) does not keep a process alive by
    // itself: a tool or a test that is done exits, and "beforeExit" below writes what is
    // pending.
    if (within > DEBOUNCE_MS) this.saveTimer.unref?.();
  }

  // Write immediately (e.g. on shutdown)
  flush() {
    this._unarm();
    return this._writeNow();
  }

  // The admin's decision for a store in safe mode: carry on from what is in memory
  // now. The damaged file stays kept beside it. Writes resume.
  leaveSafeMode() {
    if (!this.safeMode) return false;
    const was = this.safeMode;
    this.safeMode = null;
    console.warn(`[store] ${this.name}: leaving safe mode on the admin's decision — starting fresh (the damaged file is kept as ${was.keptAs || "nothing: it was empty"})`);
    this.dirty = true;
    this.flush();
    return true;
  }
}

const fmtSpan = (ms) => {
  const m = Math.round(ms / 60000);
  if (m < 2) return `${Math.max(1, Math.round(ms / 1000))} seconds`;
  if (m < 120) return `${m} minutes`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hours` : `${Math.round(h / 24)} days`;
};

// Flush every store with something unwritten, on shutdown. Hooks registered with
// beforeFlushAll run first (profiles.js folds the watch journal into profiles.json,
// so an older build started after this one finds everything there).
const flushHooks = [];
const beforeFlushAll = (fn) => { if (typeof fn === "function") flushHooks.push(fn); };
const flushAll = () => {
  for (const fn of flushHooks) { try { fn(); } catch (e) { console.error("[store] before-flush step failed:", e && e.message); } }
  for (const s of instances) if (s.saveTimer || s.dirty || s._busy) s.flush();
  sqlitestore.checkpointAll(); // the SQLite WAL into its main file
};

// For a copy made beside the running server (lib/backup.js): what is pending goes to the
// disk, off the loop. No hooks and no checkpoint: the copy holds the watch journal as well,
// and SQLite's part of it reads the WAL.
const writePending = async () => {
  for (const s of [...instances]) {
    if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; s.saveDueAt = 0; }
    if (s.dirty || s._busy) { await s._writeAsync(); await s.idle(); }
  }
};

// ----------------------------------------------------- for the admin page

const statusOf = (s) => {
  let bytes = null;
  const inSql = s.backend === "sqlite" && s._sql;
  if (inSql) bytes = s._sql.bytes(); // its rows' JSON, as the file would be
  else { try { bytes = fs.statSync(s.filePath).size; } catch {} }
  return {
    name: s.name, kind: s.kind, bytes,
    backend: s.backend || "json", ...(inSql ? { rows: s._sql.rows() } : {}),
    safeMode: s.safeMode ? { ...s.safeMode } : null,
    unsavedSince: s.unsavedSince || null,
    failures: s.failures,
    lastSavedAt: s.lastSavedAt || null,
    lastGoodAt: s.lastGoodAt || null,
    writes: s.writes, skipped: s.skipped,
  };
};

// { stores, safeMode: [names], unsaved: [names], recoveries } — recoveries
// from the record files of every folder a store lives in, newest first.
const status = () => {
  const stores = [...instances].map(statusOf).sort((a, b) => (a.name < b.name ? -1 : 1));
  const dirs = new Set([...instances].filter((s) => s.kind !== "cache").map((s) => path.dirname(s.filePath)));
  const recoveries = [];
  for (const dir of dirs) for (const r of readRecoveries(dir)) recoveries.push(r);
  recoveries.sort((a, b) => b.at - a.at);
  return {
    stores,
    safeMode: stores.filter((s) => s.safeMode).map((s) => s.name),
    unsaved: stores.filter((s) => s.unsavedSince).map((s) => s.name),
    recoveries,
    sqlite: sqlitestore.status(),
  };
};

const inSafeMode = (name) => {
  for (const s of instances) if (s.safeMode && (!name || s.name === name)) return true;
  return false;
};

const leaveSafeMode = (name) => {
  let done = false;
  for (const s of instances) if (s.name === name && s.safeMode) done = s.leaveSafeMode() || done;
  return done;
};

// One sentence a person can act on, per recovery.
const recoverySentence = (r) => {
  const lost = r.lostMs != null ? ` Changes made in the ${fmtSpan(r.lostMs)} before the damage are lost.` : "";
  const kept = r.keptAs ? ` The damaged file is kept as ${r.keptAs}.` : "";
  if (r.safeMode) {
    return `${r.store} could not be read (${r.problem}) and no good copy exists — no last-good copy and no backup. Aurora is running in SAFE MODE for it: it shows its defaults and saves nothing to that file, so the damaged file cannot be replaced by an empty one.${kept} Decide on the admin page (Server → Checks): put back a backup, or start it empty.`;
  }
  if (r.source === "defaults") return `${r.store} could not be read (${r.problem}) and no good copy existed, so it started empty.${kept}`;
  return `${r.store} could not be read (${r.problem}) and was restored from ${r.from}.${lost}${kept}`;
};

// Say each recovery ONCE. `tell(recovery, sentence)` does the telling; what was told
// is marked in the record, so a restart does not say it again.
const announceRecoveries = (tell) => {
  const dirs = new Set([...instances].filter((s) => s.kind !== "cache").map((s) => path.dirname(s.filePath)));
  let n = 0;
  for (const dir of dirs) {
    const list = readRecoveries(dir);
    let changed = false;
    for (const r of list) {
      if (r.announced) continue;
      try { tell(r, recoverySentence(r)); } catch {}
      r.announced = true;
      changed = true;
      n++;
    }
    if (changed) writeRecoveries(dir, list);
  }
  return n;
};

// The admin has read them: nothing is deleted, they stop being findings.
const acknowledgeRecoveries = () => {
  const dirs = new Set([...instances].filter((s) => s.kind !== "cache").map((s) => path.dirname(s.filePath)));
  let n = 0;
  for (const dir of dirs) {
    const list = readRecoveries(dir);
    let changed = false;
    for (const r of list) if (!r.acknowledged) { r.acknowledged = true; changed = true; n++; }
    if (changed) writeRecoveries(dir, list);
  }
  return n;
};

// Persist pending writes on normal shutdown so recent progress/state isn't lost.
let flushed = false;
const onExit = () => {
  if (flushed) return;
  flushed = true;
  flushAll();
  releaseOwnership();
};
// A process that only requires a store (a tool, a test) still flushes on a signal.
// The server replaces this with its own shutdown (lib/shutdown.js), which calls
// ownSignals(false).
let own = true;
const ownSignals = (on) => { own = !!on; };
process.on("SIGINT", () => { if (!own) return; onExit(); process.exit(0); });
process.on("SIGTERM", () => { if (!own) return; onExit(); process.exit(0); });
process.on("beforeExit", onExit);
process.on("exit", releaseOwnership);

module.exports = {
  JsonStore, FileWriter, flushAll, writePending, beforeFlushAll, ownSignals, atomicWriteSync, readChecked, md5,
  claimOwnership, claimWhenPossible, foreignOwnerOf, OWNER_FILE,
  status, inSafeMode, leaveSafeMode, announceRecoveries, acknowledgeRecoveries, recoverySentence,
  REBUILDABLE, SHAPES, SQLITE_STORES,
  _internals: { instances, io, aio, kindFor, readRecoveries, partsOf, setBackupLookup: (fn) => { backupLookup = fn; }, DEBOUNCE_MS, GOOD_EVERY_MS, RETRY_LATER_MS },
};
