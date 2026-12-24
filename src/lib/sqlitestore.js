// SQLite under the JSON stores (lib/jsonstore.js): the stores named in SQLITE_STORES
// keep their rows in one database per data folder (<folder>/aurora.db). Callers see
// no difference: `store.data` in memory, `save()`, `flush()`. Only what changed goes
// to the disk.
//
// ENGINE. Node's `node:sqlite` (Node 22.13+). Without it, or with "sqlite": false in
// config.json or AURORA_SQLITE=0, every store is a JSON file. WAL,
// synchronous=NORMAL: a power cut can lose the last seconds, never the file's
// integrity.
//
// ROWS. A store's data is split by its layout (LAYOUTS below):
//   ""          the top level is the collection (an array, or a map by key)
//   ["a", "b"]  data.a and data.b are collections; the rest is one "head" row
// A map row is keyed by its key, an array row by the identity of its element (a
// WeakMap), so a new session at the front of 8,000 is ONE insert. Order is kept
// exactly (`pos`). Rebuilding the rows always gives
// JSON.parse(JSON.stringify(store.data)).
//
// WRITES. One transaction per store write, on the event loop, usually under a
// millisecond; a worker thread brings the WAL to the disk (the part that fsyncs) and,
// now and then, into the main file (a checkpoint). The first write after a checkpoint
// begins the WAL anew and has to wait for an fsync itself: SQLite's order against damage by
// a power cut. So checkpoints are few: after every write there was one, and everybody waited
// for the disk at the next.
//
// FROM A JSON FILE, once per store: load it, write its rows in ONE transaction, read
// them back and compare, commit only on a match, rename the file to
// <name>.migrated-<date>-<time>. A failed step leaves the store a JSON file; a kill
// after the commit only leaves the rename to finish.
//
// A JSON FILE THAT COMES BACK (an older build ran, a restore): written AFTER the
// last SQLite write, it is the newer truth and is imported (what it replaces is kept
// as <name>.sqlite-before-<time>.json); older, it is set aside as
// <name>.conflict-<time>.
//
// GOING BACK. scripts/sqlite-export.js (server stopped) writes every store back as
// its JSON file; "sqlite": false does it at the next start.
//
// BACKUPS (lib/backup.js) hold each store as data/<name>.json from ONE consistent
// `VACUUM INTO` copy, plus that copy. Last-good copies stay JSON (<name>.good1 /
// .good2): they serve the recovery when the database is damaged.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { sleepSync, md5, mtimeOf, since } = require("./util");

const DB_NAME = "aurora.db";
const SCHEMA_VERSION = 1;
const BUSY_TIMEOUT_MS = 2000; // a writer waits at most this for another connection
const SYNC_EVERY_MS = 5000; // while something changed
const CHECKPOINT_EVERY_MS = 10 * 60 * 1000;
const WAL_LIMIT_BYTES = 64 * 1024 * 1024; // the WAL is truncated after a checkpoint beyond this
// With less room than this on the disk, after every write again: the WAL left growing takes the
// last of it, and then no store at all can be saved.
const LITTLE_ROOM_BYTES = 1024 ** 3;
const FALLBACK_AFTER_FAILURES = 3; // consecutive failed SQLite writes before a store goes back to JSON
const OPEN_TRIES = 20; // x 100 ms: a database locked for a moment is not damaged
const DAMAGE = /not a database|malformed|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i;

// How each store is split into rows. A store not listed here splits at the
// top level ("" : the array or map itself).
const LAYOUTS = {
  "reports.json": ["reports"],
  "auth-log.json": ["events"],
  "replacements.json": ["list"],
  "healer.json": ["fingerprints", "errHours", "days", "repairs", "repairLog", "growth", "notes", "declinedSeen"],
};
const layoutFor = (name) => LAYOUTS[String(name).toLowerCase()] || [""];
// Test seams: called inside a migration after each row, and between its
// commit and the rename of the JSON file (the crash tests kill the process there).
const hooks = { row: null, beforeRename: null };

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const stamp = (ms = Date.now()) => new Date(ms).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15); // 20261109-121700
// own property, even "__proto__"
const put = (o, k, v) => {
  if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else o[k] = v;
};

// ------------------------------------------------------------- the engine
let engine; // undefined: not tried; null: not available
let engineProblem = null;
const switchedOff = () => {
  if (/^(0|false|off|no)$/i.test(String(process.env.AURORA_SQLITE || "").trim())) return "AURORA_SQLITE=0";
  try {
    const c = JSON.parse(require("./textof")(fs.readFileSync(path.join(process.env.AURORA_HOME || path.join(__dirname, "..", ".."), "config.json"))));
    if (c && c.sqlite === false) return "\"sqlite\": false in config.json";
  } catch {}
  return null;
};
// node:sqlite prints an ExperimentalWarning once per process: nobody can act on it,
// so it is not printed.
const quietRequire = () => {
  const emit = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    const msg = typeof w === "string" ? w : w && w.message;
    if (/SQLite is an experimental feature/i.test(String(msg || ""))) return;
    return emit.call(this, w, ...rest);
  };
  try { return require("node:sqlite"); } finally { process.emitWarning = emit; }
};
const loadEngine = () => {
  if (engine !== undefined) return engine;
  engine = null;
  try {
    const m = quietRequire();
    if (!m || typeof m.DatabaseSync !== "function") throw new Error("no DatabaseSync");
    engine = m;
  } catch (e) {
    engineProblem = `node:sqlite is not available in Node ${process.versions.node} (${(e && e.message) || e})`;
  }
  return engine;
};
let sqliteVersion = null;

// ------------------------------------------------------------- the codec
// Pure functions: data <-> { head, rows }. `state` carries what the last write left
// on disk, so a write can be just the difference:
//   { ids: Map(coll -> WeakMap(obj -> key)), rows: Map(coll -> Map(key -> { p: print, n: length, pos })),
//     head, nextKey, count, bytes }
// Only a row's print is kept, not its text: every store would be in memory twice.
const ck = (coll, k) => `${coll}\u0001${k}`;
const print = typeof crypto.hash === "function"
  ? (v) => (v.length < 24 ? v : crypto.hash("md5", v, "latin1"))
  : (v) => (v.length < 24 ? v : crypto.createHash("md5").update(v).digest("latin1"));
const newState = () => ({ ids: new Map(), rows: new Map(), head: null, nextKey: 1, count: 0, bytes: 0 });

// Positions that keep the order exactly while moving as few rows as possible: rows
// whose old position still fits keep it, the others (new, or moved) get one between
// their neighbours. Returns { pos: number[], renumbered }.
const positions = (known) => {
  const n = known.length;
  const keep = new Array(n).fill(false);
  let prev = -Infinity;
  for (let i = 0; i < n; i++) if (known[i] !== undefined && known[i] > prev) { keep[i] = true; prev = known[i]; }
  const pos = new Array(n);
  let i = 0;
  let left = -Infinity;
  while (i < n) {
    if (keep[i]) { pos[i] = known[i]; left = known[i]; i++; continue; }
    let j = i;
    while (j < n && !keep[j]) j++;
    const count = j - i;
    const right = j < n ? known[j] : Infinity;
    for (let t = 0; t < count; t++) {
      let p;
      if (left === -Infinity && right === Infinity) p = t + 1;
      else if (right === Infinity) p = left + t + 1;
      else if (left === -Infinity) p = right - count + t;
      else p = left + ((right - left) * (t + 1)) / (count + 1);
      pos[i + t] = p;
    }
    if (left !== -Infinity && right !== Infinity && (right - left) / (count + 1) < 1e-7 * Math.max(1, Math.abs(left), Math.abs(right))) {
      return { pos: known.map((_, x) => x + 1), renumbered: true };
    }
    i = j;
  }
  return { pos, renumbered: false };
};

// What `data` is as rows, against `state`: { head, nextKey, count, ops, changed }
// with ops = { up: [{ coll, k, pos, v }], move: [{ coll, k, pos }], del: [{ coll, k
// }], headChanged }. `fresh`: as a whole new copy, every row in `up`. Nothing in
// `state` changes here except the identity keys of new elements and the counter they
// come from: they are given out even when the write is refused then. `only` (a store
// that is one array): the elements that can have changed; the others are not looked at.
const plan = (data, colls, state, { fresh = false, only = null } = {}) => {
  const kinds = {};
  let headObj = null;
  let order = null;
  if (colls.length === 1 && colls[0] === "") {
    kinds[""] = Array.isArray(data) ? "array" : isObject(data) ? "object" : "none";
    if (kinds[""] === "none") headObj = data === undefined ? null : data;
  } else {
    headObj = {};
    order = [];
    if (isObject(data)) {
      for (const k of Object.keys(data)) {
        if (JSON.stringify(data[k]) === undefined) continue; // as JSON would leave it out
        order.push(k);
        if (colls.includes(k) && (Array.isArray(data[k]) || isObject(data[k]))) kinds[k] = Array.isArray(data[k]) ? "array" : "object";
        else put(headObj, k, data[k]);
      }
    } else {
      headObj = data === undefined ? null : data;
      order = null;
    }
  }
  let nextKey = state.nextKey;
  let count = 0;
  const up = [];
  const move = [];
  const del = [];
  const live = new Set(Object.keys(kinds).filter((c) => kinds[c] !== "none"));
  for (const coll of live) {
    const val = coll === "" ? data : data[coll];
    const old = fresh ? null : state.rows.get(coll) || null;
    const keys = [];
    const vals = [];
    if (Array.isArray(val)) {
      if (val.every((el) => el !== null && typeof el === "object")) {
        let wm = state.ids.get(coll);
        if (!wm) { wm = new WeakMap(); state.ids.set(coll, wm); }
        const seen = new Set();
        for (const el of val) {
          let k = wm.get(el);
          if (k === undefined || seen.has(el)) {
            k = String(nextKey++);
            if (!seen.has(el)) wm.set(el, k);
          }
          seen.add(el);
          keys.push(k);
          vals.push(only && old && !only.has(el) && old.has(k) ? null : JSON.stringify(el));
        }
      } else {
        for (let i = 0; i < val.length; i++) {
          const v = JSON.stringify(val[i]);
          keys.push(`#${i}`);
          vals.push(v === undefined ? "null" : v);
        }
      }
    } else {
      for (const k of Object.keys(val)) {
        const v = JSON.stringify(val[k]);
        if (v === undefined) continue;
        keys.push(k);
        vals.push(v);
      }
    }
    const n = keys.length;
    count += n;
    const known = new Array(n);
    const entries = new Array(n);
    let hits = 0;
    if (old) for (let i = 0; i < n; i++) { const e = old.get(keys[i]); entries[i] = e; if (e) { known[i] = e.pos; hits++; } }
    const { pos } = positions(known);
    for (let i = 0; i < n; i++) {
      const e = entries[i];
      const v = vals[i];
      const p = v === null ? e.p : print(v);
      if (!e || e.p !== p || (v !== null && e.n !== v.length)) up.push({ coll, k: keys[i], pos: pos[i], v, p });
      else if (e.pos !== pos[i]) move.push({ coll, k: keys[i], pos: pos[i] });
    }
    if (old && hits < old.size) {
      const here = new Set(keys);
      for (const k of old.keys()) if (!here.has(k)) del.push({ coll, k });
    }
  }
  state.nextKey = nextKey;
  // a collection that is gone (or not an array or a map now): all its rows
  if (!fresh) for (const [coll, old] of state.rows) if (!live.has(coll)) for (const k of old.keys()) del.push({ coll, k });
  const head = JSON.stringify({ v: 1, kinds, order, h: headObj });
  const headChanged = fresh || head !== state.head;
  return { head, nextKey, count, ops: { up, move, del, headChanged }, changed: headChanged || up.length > 0 || move.length > 0 || del.length > 0 };
};

// The same for a store that is one map, when the caller knows which of its keys
// changed (store.save({ keys })): a save then costs what changed, not what there is.
// A new key goes to the end.
const planKeys = (data, keys, state) => {
  const old = state.rows.get("") || new Map();
  const up = [];
  const del = [];
  let count = state.count;
  let end = null;
  for (const k of keys) {
    const e = old.get(k);
    const v = Object.prototype.hasOwnProperty.call(data, k) ? JSON.stringify(data[k]) : undefined;
    if (v === undefined) { if (e) { del.push({ coll: "", k }); count--; } continue; }
    const p = print(v);
    if (e && e.p === p && e.n === v.length) continue;
    if (!e) {
      if (end === null) { end = 0; for (const x of old.values()) if (x.pos > end) end = x.pos; }
      count++;
    }
    up.push({ coll: "", k, pos: e ? e.pos : ++end, v, p });
  }
  return { head: state.head, nextKey: state.nextKey, count, ops: { up, move: [], del, headChanged: false }, changed: up.length > 0 || del.length > 0 };
};

// `state` once a plan has been written (`fresh`: it replaced everything).
const applied = (state, p, { fresh = false } = {}) => {
  if (fresh) { state.rows = new Map(); state.bytes = 0; state.head = null; }
  const mapOf = (coll) => { let m = state.rows.get(coll); if (!m) { m = new Map(); state.rows.set(coll, m); } return m; };
  let bytes = state.bytes - (state.head ? state.head.length : 0) + p.head.length;
  for (const r of p.ops.up) {
    const m = mapOf(r.coll);
    const e = m.get(r.k);
    const n = r.v.length;
    if (e) { bytes += n - e.n; e.p = r.p; e.n = n; e.pos = r.pos; } else { bytes += n; m.set(r.k, { p: r.p, n, pos: r.pos }); }
  }
  for (const r of p.ops.move) { const e = mapOf(r.coll).get(r.k); if (e) e.pos = r.pos; }
  for (const r of p.ops.del) {
    const m = state.rows.get(r.coll);
    const e = m && m.get(r.k);
    if (e) { bytes -= e.n; m.delete(r.k); if (!m.size) state.rows.delete(r.coll); }
  }
  state.head = p.head;
  state.nextKey = p.nextKey;
  state.count = p.count;
  state.bytes = bytes;
};

// rows (in coll, pos order; v already parsed as `val`) + head -> data.
// With `state`, array elements are registered for identity on the way.
const rebuild = (headText, rows, state = null) => {
  const head = JSON.parse(headText);
  if (!head || head.v !== 1 || !isObject(head.kinds)) throw new Error("an unknown head row");
  const colls = {};
  for (const [coll, kind] of Object.entries(head.kinds)) if (kind === "array") colls[coll] = []; else if (kind === "object") colls[coll] = {};
  for (const r of rows) {
    const c = colls[r.coll];
    if (c === undefined) throw new Error(`a row of an unknown collection (${r.coll || "top"})`);
    if (Array.isArray(c)) {
      c.push(r.val);
      if (state && !r.k.startsWith("#") && r.val !== null && typeof r.val === "object") {
        let wm = state.ids.get(r.coll);
        if (!wm) { wm = new WeakMap(); state.ids.set(r.coll, wm); }
        wm.set(r.val, r.k);
      }
    } else put(c, r.k, r.val);
  }
  if ("" in head.kinds) return head.kinds[""] === "none" ? head.h : colls[""];
  if (!Array.isArray(head.order)) return head.h;
  const out = {};
  for (const k of head.order) put(out, k, k in colls && Object.prototype.hasOwnProperty.call(colls, k) ? colls[k] : head.h[k]);
  return out;
};

// ------------------------------------------------------------- one database
const SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL, applied_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stores (
  name TEXT PRIMARY KEY,
  head TEXT NOT NULL,
  next_key INTEGER NOT NULL,
  rows INTEGER NOT NULL,
  migrated_at INTEGER NOT NULL,
  migrated_from TEXT,
  source_md5 TEXT,
  content_md5 TEXT,
  updated_at INTEGER NOT NULL,
  writes INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rows (
  store TEXT NOT NULL,
  coll TEXT NOT NULL,
  k TEXT NOT NULL,
  pos REAL NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (store, coll, k)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rows_order ON rows (store, coll, pos);
CREATE TABLE IF NOT EXISTS events (at INTEGER NOT NULL, store TEXT, what TEXT NOT NULL, detail TEXT);
`;

const dbs = new Map(); // abs dir -> Db

class Db {
  constructor(dir) {
    this.dir = path.resolve(dir);
    this.file = path.join(this.dir, DB_NAME);
    this.db = null;
    this.problem = null; // why it cannot be used
    this.damaged = null; // it was damaged at open and set aside: { problem, keptAs }
    this.held = null; // it cannot be opened: what is in it (heldIn)
    this.readOnly = false;
    this.dirty = false;
    this.checkpointedAt = 0;
    this.littleRoom = LITTLE_ROOM_BYTES;
    this.worker = null;
    this.workerFailed = false;
    this.timer = null;
    this.seq = 0;
    this.waiting = new Map();
    this.stmts = {};
  }

  // `create`: may create the file. Returns this when usable.
  open({ create = true, readOnly = false } = {}) {
    if (this.db) return this;
    const sqlite = loadEngine();
    if (!sqlite) { this.problem = engineProblem; return null; }
    const existed = fs.existsSync(this.file);
    if (!existed && !create) { this.problem = "no database yet"; return null; }
    try {
      // Damage (not a database, malformed, a failed quick_check) is set aside; anything
      // else (locked for a moment by a scanner) is asked again for up to two seconds and
      // never taken for damage.
      let bad = null;
      for (let i = 0; ; i++) {
        try {
          this._connect(sqlite, readOnly);
          bad = existed ? this._check() : null;
          break;
        } catch (e) {
          try { if (this.db) this.db.close(); } catch {}
          this.db = null;
          const msg = (e && e.message) || String(e);
          if (DAMAGE.test(msg)) { bad = msg; break; }
          if (i >= OPEN_TRIES - 1) throw e;
          sleepSync(100);
        }
      }
      if (bad) {
        if (readOnly) throw new Error(`the database is damaged (${bad})`);
        this._setAside(bad);
        this._connect(sqlite, readOnly);
      }
      if (!readOnly) this._schema();
      const v = this._version();
      if (v > SCHEMA_VERSION) {
        this.readOnly = true;
        throw new Error(`the database was made by a newer Aurora (schema ${v}, this one knows ${SCHEMA_VERSION}) — run that version's scripts/sqlite-export.js before going back`);
      }
      this._prepare();
      if (!sqliteVersion) { try { sqliteVersion = this.db.prepare("SELECT sqlite_version() AS v").get().v; } catch {} }
      return this;
    } catch (e) {
      this.problem = (e && e.message) || String(e);
      try { if (this.db) this.db.close(); } catch {}
      this.db = null;
      return null;
    }
  }

  _connect(sqlite, readOnly) {
    this.db = new sqlite.DatabaseSync(this.file);
    this.readOnly = !!readOnly;
    this.db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    if (!readOnly) {
      const mode = this.db.prepare("PRAGMA journal_mode = WAL").get();
      if (!mode || String(Object.values(mode)[0]).toLowerCase() !== "wal") throw new Error(`WAL is not possible here (journal mode ${mode && Object.values(mode)[0]}) — a network folder?`);
      this.db.exec("PRAGMA synchronous = NORMAL");
      // checkpoints are the worker's (below); on the loop only if it cannot run
      this.db.exec("PRAGMA wal_autocheckpoint = 0");
    } else {
      this.db.exec("PRAGMA query_only = 1");
    }
  }

  // null when fine, or what is wrong
  _check() {
    try {
      const r = this.db.prepare("PRAGMA quick_check").all();
      const words = r.map((x) => String(Object.values(x)[0]));
      return words.length === 1 && words[0] === "ok" ? null : words.slice(0, 3).join("; ");
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (DAMAGE.test(msg)) return msg;
      throw e; // not damage (locked, busy): asked again
    }
  }

  // A damaged database is never written over: it is moved aside with its WAL, and a
  // new one is started. Its stores come back through the boot's recovery (last-good
  // copies, the newest backup).
  _setAside(problem) {
    try { this.db.close(); } catch {}
    this.db = null;
    const keptAs = `${this.file}.corrupt-${Date.now()}`;
    for (const ext of ["", "-wal", "-shm"]) { try { fs.renameSync(this.file + ext, keptAs + ext); } catch {} }
    this.damaged = { problem, keptAs: path.basename(keptAs) };
    console.error(`Corrupt store ${this.file} — backed up to ${keptAs} (${problem}); a new database is started and each store in it is recovered on its own`);
  }

  _schema() {
    this.db.exec(SCHEMA);
    const n = this.db.prepare("SELECT COUNT(*) AS n FROM schema_version").get().n;
    if (!n) this.db.prepare("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)").run(SCHEMA_VERSION, Date.now());
  }

  _version() {
    try { return this.db.prepare("SELECT MAX(version) AS v FROM schema_version").get().v || 0; } catch { return 0; }
  }

  _prepare() {
    const d = this.db;
    this.stmts = {
      reg: d.prepare("SELECT * FROM stores WHERE name = ?"),
      regs: d.prepare("SELECT name, rows, migrated_at, migrated_from, updated_at, writes FROM stores ORDER BY name"),
      rows: d.prepare("SELECT coll, k, pos, v FROM rows WHERE store = ? ORDER BY coll, pos"),
      count: d.prepare("SELECT COUNT(*) AS n FROM rows WHERE store = ?"),
    };
    if (this.readOnly) return;
    Object.assign(this.stmts, {
      up: d.prepare("INSERT INTO rows (store, coll, k, pos, v) VALUES (?, ?, ?, ?, ?) ON CONFLICT (store, coll, k) DO UPDATE SET pos = excluded.pos, v = excluded.v"),
      move: d.prepare("UPDATE rows SET pos = ? WHERE store = ? AND coll = ? AND k = ?"),
      del: d.prepare("DELETE FROM rows WHERE store = ? AND coll = ? AND k = ?"),
      clear: d.prepare("DELETE FROM rows WHERE store = ?"),
      head: d.prepare("UPDATE stores SET head = ?, next_key = ?, rows = ?, updated_at = ?, writes = writes + 1 WHERE name = ?"),
      register: d.prepare("INSERT OR REPLACE INTO stores (name, head, next_key, rows, migrated_at, migrated_from, source_md5, content_md5, updated_at, writes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"),
      event: d.prepare("INSERT INTO events (at, store, what, detail) VALUES (?, ?, ?, ?)"),
    });
  }

  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    let r;
    try {
      r = fn();
      this.db.exec("COMMIT");
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw e;
    }
    this.dirty = true;
    this._schedule();
    return r;
  }

  event(store, what, detail) {
    if (this.readOnly || !this.db) return;
    try { this.stmts.event.run(Date.now(), store, what, detail == null ? null : String(detail).slice(0, 2000)); this.dirty = true; this._schedule(); } catch {}
  }

  registry(name) {
    try { return this.stmts.reg.get(name) || null; } catch { return null; }
  }

  readRows(name) {
    return this.stmts.rows.all(name);
  }

  // ---- what waits for the disk, off the loop
  _schedule() {
    if (this.timer || this.readOnly) return;
    this.timer = setTimeout(() => { this.timer = null; this.checkpoint(); }, SYNC_EVERY_MS);
    this.timer.unref?.();
  }

  _startWorker() {
    if (this.worker || this.workerFailed) return this.worker;
    try {
      const { Worker } = require("worker_threads");
      // (no execArgv: a preload given to the server, -r …, must not run again in here)
      this.worker = new Worker(path.join(__dirname, "sqlitestore-worker.js"), { workerData: { file: this.file }, execArgv: [] });
      this.worker.on("message", (m) => {
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id);
        if (!this.waiting.size && this.worker) this.worker.unref(); // idle: never what keeps a process alive
        if (m.ok) w.res(m); else w.rej(new Error(m.error));
      });
      const down = (why) => {
        if (!this.worker) return;
        this.worker = null;
        this.workerFailed = true;
        for (const w of this.waiting.values()) w.rej(new Error(why));
        this.waiting.clear();
        // checkpoints go back to SQLite's own, on the loop
        try { if (this.db && !this.readOnly) this.db.exec("PRAGMA wal_autocheckpoint = 1000"); } catch {}
      };
      this.worker.on("error", (e) => { console.error(`[sqlite] the checkpoint worker failed (${e && e.message}); SQLite checkpoints on its own from now on`); down("worker failed"); });
      this.worker.on("exit", (code) => { if (this.worker && !this.closing) console.warn(`[sqlite] the checkpoint worker stopped (exit code ${code}); SQLite checkpoints on its own from now on`); down("worker exited"); });
      // (after the listeners: adding a "message" listener refs the worker again)
      this.worker.unref();
    } catch (e) {
      this.workerFailed = true;
      try { if (this.db && !this.readOnly) this.db.exec("PRAGMA wal_autocheckpoint = 1000"); } catch {}
    }
    return this.worker;
  }

  ask(msg) {
    const w = this._startWorker();
    if (!w) return Promise.reject(new Error("no worker"));
    const id = ++this.seq;
    return new Promise((res, rej) => {
      this.waiting.set(id, { res, rej });
      w.ref(); // an answer being waited for keeps the process up
      w.postMessage({ ...msg, id });
    });
  }

  checkpoint() {
    if (!this.db || this.readOnly || !this.dirty) return Promise.resolve(false);
    this.dirty = false;
    let walBytes = 0;
    try { walBytes = fs.statSync(`${this.file}-wal`).size; } catch {}
    const long = walBytes > WAL_LIMIT_BYTES;
    const due = since(this.checkpointedAt) >= CHECKPOINT_EVERY_MS;
    if (due) this.checkpointedAt = Date.now();
    return this.ask(long || due ? { op: "checkpoint", mode: long ? "TRUNCATE" : "PASSIVE" } : { op: "sync", littleRoom: this.littleRoom }).then(() => true, () => {
      // no worker: SQLite's own autocheckpoint has taken over
      return false;
    });
  }

  // At shutdown: everything into the main file, on the loop (the process is
  // ending; nothing is waiting).
  checkpointNow() {
    if (!this.db || this.readOnly) return;
    try { this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); this.dirty = false; } catch {}
  }

  close() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.worker) { try { this.worker.terminate(); } catch {} this.worker = null; }
    if (this.db) { try { this.db.close(); } catch {} this.db = null; }
  }

  sizes() {
    const s = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
    return { bytes: s(this.file), walBytes: s(`${this.file}-wal`) };
  }
}

const dbFor = (dir, opts) => {
  const abs = path.resolve(dir);
  let d = dbs.get(abs);
  if (d && d.db) return d;
  if (d && d.held) return null; // (each store would ask for two seconds)
  if (!d) { d = new Db(abs); dbs.set(abs, d); }
  const opened = d.open(opts);
  if (!opened && !opts.readOnly) d.held = heldIn(d);
  return opened;
};
// A database that is there and whole, and cannot be opened: SQLite must write beside it even to
// read, and its folder is closed to writing (a disk the system made read-only after a fault).
// -> what it holds (exportFromFile), read from a copy, or null
const heldIn = (d) => {
  if (d.readOnly || !fs.existsSync(d.file)) return null; // (readOnly: a newer Aurora made it)
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-db-"));
    const copy = path.join(tmp, DB_NAME);
    for (const ext of ["", "-wal"]) {
      if (!fs.existsSync(d.file + ext)) continue;
      fs.copyFileSync(d.file + ext, copy + ext);
      fs.chmodSync(copy + ext, 0o600);
    }
    return exportFromFile(copy);
  } catch {
    return null;
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }
};

// ------------------------------------------------------------- one store
// What lib/jsonstore.js holds for a store kept in SQLite.
class Backend {
  constructor(db, name) {
    this.db = db;
    this.name = name;
    this.colls = layoutFor(name);
    this.state = newState();
    this.failures = 0;
  }

  get file() { return this.db.file; }

  registry() { return this.db.registry(this.name); }

  // What the boot should do. { migrated, json: "none"|"leftover"|"newer"|"older", reg }
  inspect(jsonFile) {
    const reg = this.registry();
    if (!reg) return { migrated: false, json: fs.existsSync(jsonFile) ? "newer" : "none", reg: null };
    if (!fs.existsSync(jsonFile)) return { migrated: true, json: "none", reg };
    // Written after the last row: the newer truth, even when it is byte for byte the file
    // the rows once came from (the same backup put back a second time).
    if (mtimeOf(jsonFile) > reg.updated_at) return { migrated: true, json: "newer", reg };
    let text = null;
    try { text = fs.readFileSync(jsonFile, "utf8"); } catch {}
    return { migrated: true, json: text !== null && reg.source_md5 && md5(text) === reg.source_md5 ? "leftover" : "older", reg };
  }

  // The rows, parsed: { ok, data } or { ok: false, problem }.
  load() {
    const reg = this.registry();
    if (!reg) return { ok: false, problem: "not in the database" };
    let rows;
    try { rows = this.db.readRows(this.name); } catch (e) { return { ok: false, problem: `its rows cannot be read (${e.message})` }; }
    if (rows.length !== reg.rows) return { ok: false, problem: `${reg.rows} rows were written, ${rows.length} are there` };
    for (const r of rows) {
      try { r.val = JSON.parse(r.v); } catch { return { ok: false, problem: `a row is not valid JSON (${r.coll}/${r.k})` }; }
    }
    const state = newState();
    let data;
    try { data = rebuild(reg.head, rows, state); } catch (e) { return { ok: false, problem: e.message }; }
    state.nextKey = reg.next_key;
    state.head = reg.head;
    let bytes = reg.head.length;
    for (const r of rows) {
      let m = state.rows.get(r.coll);
      if (!m) { m = new Map(); state.rows.set(r.coll, m); }
      m.set(r.k, { p: print(r.v), n: r.v.length, pos: r.pos });
      bytes += r.v.length;
    }
    state.count = rows.length;
    state.bytes = bytes;
    this.state = state;
    this.reg = reg;
    this.seen = reg.writes;
    return { ok: true, data, rows: rows.length };
  }

  // The content as the JSON file would hold it (from the database, not from
  // memory). null when not in the database.
  exportText() {
    const r = new Backend(this.db, this.name).load();
    return r.ok ? JSON.stringify(r.data) : null;
  }

  // The whole store replaced by `data`, verified before it is committed: row count,
  // and the content read back and compared. `data` must be the object the store will
  // hold (its array elements are registered for identity). Returns { ok, rows, ms } or
  // { ok: false, problem }.
  replaceAll(data, { from = null, sourceText = null } = {}) {
    if (this.db.readOnly) return { ok: false, problem: "the database is read-only here" };
    const t0 = process.hrtime.bigint();
    const text = JSON.stringify(data);
    if (typeof text !== "string") return { ok: false, problem: "nothing serialisable" };
    const want = md5(text);
    const state = newState();
    const p = plan(data, this.colls, state, { fresh: true });
    const rowsIn = p.ops.up;
    const s = this.db.stmts;
    const now = Date.now();
    try {
      this.db.tx(() => {
        s.clear.run(this.name);
        s.register.run(this.name, p.head, p.nextKey, rowsIn.length, now, from, sourceText != null ? md5(sourceText) : null, want, now);
        for (let i = 0; i < rowsIn.length; i++) {
          const r = rowsIn[i];
          s.up.run(this.name, r.coll, r.k, r.pos, r.v);
          if (hooks.row) hooks.row(i, this.name);
        }
        // read back, inside the same transaction
        const n = s.count.get(this.name).n;
        if (n !== rowsIn.length) throw new Error(`${rowsIn.length} rows written, ${n} read back`);
        const back = this.db.readRows(this.name);
        for (const r of back) r.val = JSON.parse(r.v);
        const reg = s.reg.get(this.name);
        const got = md5(JSON.stringify(rebuild(reg.head, back)));
        if (got !== want) throw new Error(`the content read back differs (md5 ${got.slice(0, 8)} instead of ${want.slice(0, 8)})`);
      });
    } catch (e) {
      return { ok: false, problem: (e && e.message) || String(e) };
    }
    applied(state, p, { fresh: true });
    this.state = state;
    this.seen = 0;
    this.failures = 0;
    return { ok: true, rows: rowsIn.length, ms: Number(process.hrtime.bigint() - t0) / 1e6, md5: want };
  }

  // One write: only the difference. Returns "written" | "unchanged"; throws when the
  // database refused it (memory is untouched, and the next write carries the same
  // difference again).
  //
  // Another process may have written the same store since (two tools on a folder no
  // server owns): the difference would be wrong, so the store is written whole, and
  // the last writer wins as with a JSON file. `keys`: only these keys of the map
  // (planKeys), or elements of the array, changed.
  write(data, keys = null) {
    const few = keys && isObject(data) && this.colls[0] === "" && this.state.head && JSON.parse(this.state.head).kinds[""] === "object";
    let p = few ? planKeys(data, keys, this.state) : plan(data, this.colls, this.state, { only: keys && Array.isArray(data) ? keys : null });
    if (!p.changed) return "unchanged";
    const s = this.db.stmts;
    let whole = false;
    let seen = 0;
    this.db.tx(() => {
      const cur = s.reg.get(this.name);
      if (!cur) throw new Error("the store is not registered in the database");
      seen = cur.writes;
      if (cur.writes !== this.seen) {
        whole = true;
        p = plan(data, this.colls, { ...newState(), ids: this.state.ids, nextKey: Math.max(this.state.nextKey, cur.next_key) }, { fresh: true });
        s.clear.run(this.name);
      }
      for (const r of p.ops.up) s.up.run(this.name, r.coll, r.k, r.pos, r.v);
      for (const r of p.ops.move) s.move.run(r.pos, this.name, r.coll, r.k);
      for (const r of p.ops.del) s.del.run(this.name, r.coll, r.k);
      s.head.run(p.head, p.nextKey, p.count, Date.now(), this.name);
    });
    applied(this.state, p, { fresh: whole });
    this.seen = seen + 1;
    this.failures = 0;
    this.lastOps = { up: p.ops.up.length, move: p.ops.move.length, del: p.ops.del.length, whole };
    return "written";
  }

  rows() { return this.state.count; }
  bytes() { return this.state.bytes; }
}

// The backend for a store file, or null (with the reason in `why`, and in `held` what the
// database that cannot be opened holds of the store: { text, updatedAt }).
// mode: "use" (normal), "handback" (switched off: only to hand stores back).
const backendFor = (filePath, { foreign = false } = {}) => {
  const off = switchedOff();
  const dir = path.dirname(path.resolve(filePath));
  const name = path.basename(filePath);
  if (off) {
    // switched off: only an existing database is opened, to hand back
    if (!fs.existsSync(path.join(dir, DB_NAME))) return { backend: null, mode: "off", why: `switched off (${off})` };
    const db = dbFor(dir, { create: false, readOnly: foreign });
    if (!db) return { backend: null, mode: "off", why: `switched off (${off})` };
    return { backend: new Backend(db, name), mode: "handback", why: `switched off (${off})` };
  }
  if (!loadEngine()) return { backend: null, mode: "none", why: engineProblem };
  // a process that does not own the folder only reads, and never creates
  const db = dbFor(dir, { create: !foreign, readOnly: foreign });
  if (!db) {
    const d = dbs.get(dir);
    const why = (d && d.problem) || "the database cannot be opened";
    return { backend: null, mode: "none", why: foreign && why === "no database yet" ? null : why, held: d && d.held && d.held[name] };
  }
  return { backend: new Backend(db, name), mode: "use", why: null };
};

// ------------------------------------------------------------- exports
// Every store a database file holds, as the JSON its file would hold:
// { name: { text, rows, updatedAt } }. Read in one transaction. One that cannot be read
// (a damaged row) is `broken`'s, (name, why), and is not among them.
const exportFromFile = (file, broken) => {
  const sqlite = loadEngine();
  if (!sqlite) throw new Error(engineProblem);
  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db.exec("BEGIN");
    const out = {};
    try {
      const regs = db.prepare("SELECT name, head, rows, updated_at FROM stores").all();
      const rowsOf = db.prepare("SELECT coll, k, pos, v FROM rows WHERE store = ? ORDER BY coll, pos");
      for (const reg of regs) {
        try {
          const rows = rowsOf.all(reg.name);
          if (rows.length !== reg.rows) throw new Error(`${reg.rows} rows were written, ${rows.length} are there`);
          for (const r of rows) r.val = JSON.parse(r.v);
          out[reg.name] = { text: JSON.stringify(rebuild(reg.head, rows)), rows: rows.length, updatedAt: reg.updated_at };
        } catch (e) { broken(reg.name, (e && e.message) || String(e)); }
      }
    } finally {
      try { db.exec("COMMIT"); } catch {}
    }
    return out;
  } finally {
    db.close();
  }
};

let snapSeq = 0;
// A consistent copy of `dir`'s database (VACUUM INTO, a connection of its own: whoever has
// it open goes on writing). Returns the copy's path (a temp file the caller removes).
const snapshotTo = (dir, to) => {
  const abs = path.resolve(dir);
  const file = path.join(abs, DB_NAME);
  if (!fs.existsSync(file)) return null;
  const target = to || path.join(os.tmpdir(), `aurora-db-snapshot-${process.pid}-${Date.now()}-${++snapSeq}.db`);
  try { fs.unlinkSync(target); } catch {}
  const sqlite = loadEngine();
  if (!sqlite) throw new Error(engineProblem);
  const db = new sqlite.DatabaseSync(file);
  let whole = false;
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db.prepare("VACUUM INTO ?").run(target);
    whole = true;
  } finally {
    db.close();
    // (the disk full: half a copy would stay there, one more at every try)
    if (!whole) { try { fs.unlinkSync(target); } catch {} }
  }
  return target;
};

// The stores of `dataDir` whose truth is the database, as the files they would be in a
// backup: [{ as: "data/<name>.json", data: Buffer, mtime }]. A JSON file newer than its
// rows is not among them. `file`: a copy of the database to read them from.
const rowsAsFiles = (dataDir, broken, file = path.join(dataDir, DB_NAME)) => {
  if (!fs.existsSync(file) || !loadEngine()) return [];
  return Object.entries(exportFromFile(file, broken))
    .filter(([name, s]) => !(mtimeOf(path.join(dataDir, name)) > s.updatedAt))
    .map(([name, s]) => ({ as: `data/${name}`, data: Buffer.from(s.text), mtime: s.updatedAt }));
};

// A restore has written these files into `dataDir`: each is newer than its store's rows
// now (Backend.inspect), also when the clock stood ahead at the rows' last write, or stands
// behind now.
const restored = (dataDir, names) => {
  const file = path.join(dataDir, DB_NAME);
  if (!fs.existsSync(file) || !loadEngine()) return;
  let db = null;
  try {
    db = new engine.DatabaseSync(file);
    for (const { name, updated_at: at } of db.prepare("SELECT name, updated_at FROM stores").all()) {
      const json = path.join(dataDir, name);
      if (names.includes(name) && mtimeOf(json) <= at) fs.utimesSync(json, new Date(), new Date(at + 1000));
    }
  } catch {} finally { try { db.close(); } catch {} } // (a damaged one is set aside at the start: the files are the truth then)
};

// For lib/backup.js: what a snapshot of `dataDir` holds for the stores in SQLite:
// rowsAsFiles of one consistent copy, and the copy itself as sqlite/aurora.db. Empty when
// there is no database. When the copy cannot be made (no room in the temp folder) the rows
// are read where they are: no restore needs the copy.
const backupEntries = (dataDir, broken) => {
  const abs = path.resolve(dataDir);
  if (!loadEngine()) return [];
  let snap = null;
  try { snap = snapshotTo(abs); } catch {}
  if (!snap) return rowsAsFiles(abs, broken);
  try {
    const out = rowsAsFiles(abs, broken, snap);
    out.push({ as: `sqlite/${DB_NAME}`, data: fs.readFileSync(snap), mtime: Date.now() });
    return out;
  } finally {
    for (const ext of ["", "-wal", "-shm", "-journal"]) { try { fs.unlinkSync(snap + ext); } catch {} }
  }
};

// ------------------------------------------------------------- status
const status = () => {
  const off = switchedOff();
  const out = { engine: loadEngine() ? `node:sqlite (SQLite ${sqliteVersion || "?"})` : null, problem: off ? `switched off (${off})` : engine ? null : engineProblem, databases: [] };
  for (const d of dbs.values()) {
    if (!d.db) { if (d.problem) out.databases.push({ file: d.file, problem: d.problem }); continue; }
    let stores = [];
    try { stores = d.stmts.regs.all().map((r) => ({ name: r.name, rows: r.rows, migratedAt: r.migrated_at, migratedFrom: r.migrated_from, updatedAt: r.updated_at, writes: r.writes })); } catch {}
    out.databases.push({ file: d.file, ...d.sizes(), readOnly: d.readOnly, checkpointer: d.worker ? "worker" : d.workerFailed ? "sqlite" : "idle", damaged: d.damaged, stores });
  }
  return out;
};

// At shutdown (jsonstore flushAll): the WAL into the main file.
const checkpointAll = () => { for (const d of dbs.values()) d.checkpointNow(); };
const closeAll = () => { for (const d of dbs.values()) d.close(); dbs.clear(); };
process.on("exit", closeAll);

module.exports = {
  DB_NAME,
  loadEngine, switchedOff, backendFor, exportFromFile, snapshotTo, backupEntries, rowsAsFiles, restored, status, checkpointAll, closeAll, stamp, md5,
  _internals: { hooks, plan, applied, rebuild, positions, newState, Backend, Db, dbs, dbFor, ck, FALLBACK_AFTER_FAILURES },
};
