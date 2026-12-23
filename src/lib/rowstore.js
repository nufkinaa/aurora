// A large cache on disk of which only a part is in memory (title details, "More like
// this" rows, the recommender's title index). Each entry is a row of one SQLite file
// (<folder>/cache.db): a change writes that row, a read that is not in memory takes
// a few tens of microseconds, and memory is bounded by BYTES, the least recently
// used going first. As a JsonStore such a file, 27 MB, was parsed, kept and written
// whole for every title that changed.
//
//   const s = new RowStore("meta", { dir, max: 6000, keepBytes: 8 MB,
//                                    note: (v) => ({ at: v.at }), legacy: { file, rows } })
//   s.get(k)      the value, or undefined (memory first, then the disk; sync)
//   s.set(k, v)   kept at once, on disk within SAVE_MS
//   s.note(k)     what `note` said about it, in memory for every row, no read
//   s.has / delete / size / keys() / each((v, k) => …) / rev / flush()
//
// A value handed out may be handed out again: treat it as read-only.
//
// For caches only: it is not fsynced, and after a power cut a damaged file is thrown
// away and refilled. Anything a person would miss belongs in a JsonStore. Without
// node:sqlite every row is in memory and the whole is one JSON file.
"use strict";
const fs = require("fs");
const path = require("path");
const sqlitestore = require("./sqlitestore");
const { JsonStore, beforeFlushAll, foreignOwnerOf } = require("./jsonstore");

const FILE = "cache.db";
const SAVE_MS = 2000;
const FALLBACK_SAVE_MS = 60 * 1000; // (the whole file each time)
const LEGACY_KEEP_MS = 7 * 24 * 3600 * 1000; // the JSON file it was made from stays this long, for an older build
const DAMAGE = /not a database|malformed|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS made (name TEXT PRIMARY KEY, at INTEGER NOT NULL, version INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, name TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, n INTEGER NOT NULL, note TEXT, v TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS rows_key ON rows (name, k);
CREATE INDEX IF NOT EXISTS rows_list ON rows (name, at, k, n, note);
`;

const stores = new Set();
const dbs = new Map(); // folder -> { db, q } | null (not available)

const connect = (dir) => {
  const sqlite = sqlitestore.switchedOff() ? null : sqlitestore.loadEngine();
  if (!sqlite) return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE);
  const open = () => {
    const db = new sqlite.DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF");
      db.exec(SCHEMA);
      return db;
    } catch (e) { try { db.close(); } catch {} throw e; }
  };
  let db;
  try { db = open(); } catch (e) {
    if (!DAMAGE.test(String(e && e.message))) throw e;
    console.warn(`[cache] ${FILE} is damaged (${e.message}): started again, it fills itself`);
    discard(file);
    db = open();
  }
  return {
    db,
    q: {
      list: db.prepare("SELECT k, n, note FROM rows WHERE name = ? ORDER BY at"),
      all: db.prepare("SELECT k, v FROM rows WHERE name = ? ORDER BY at"),
      get: db.prepare("SELECT v FROM rows WHERE name = ? AND k = ?"),
      put: db.prepare("INSERT INTO rows (name, k, at, n, note, v) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (name, k) DO UPDATE SET at = excluded.at, n = excluded.n, note = excluded.note, v = excluded.v"),
      del: db.prepare("DELETE FROM rows WHERE name = ? AND k = ?"),
      made: db.prepare("SELECT at, version FROM made WHERE name = ?"),
      make: db.prepare("INSERT OR REPLACE INTO made (name, at, version) VALUES (?, ?, ?)"),
      clear: db.prepare("DELETE FROM rows WHERE name = ?"),
    },
  };
};
const discard = (file) => { for (const ext of ["", "-wal", "-shm"]) { try { fs.unlinkSync(file + ext); } catch {} } };
const dbFor = (dir) => {
  if (!dbs.has(dir)) {
    let d = null;
    try { d = connect(dir); } catch (e) { console.warn(`[cache] ${path.join(dir, FILE)} cannot be used (${e.message}): the caches stay in memory and JSON files`); }
    dbs.set(dir, d);
  }
  return dbs.get(dir);
};

class RowStore {
  constructor(name, { dir, version = 1, max = Infinity, keepBytes = Infinity, note = null, legacy = null } = {}) {
    this.name = name;
    this.dir = path.resolve(dir);
    this.version = version; // of what a row holds: rows of another version are dropped at the start
    this.max = max;
    this.keepBytes = keepBytes;
    this.noteOf = note;
    this.rev = 0; // moves with every change
    this.rows = new Map(); // every row: key -> { n: bytes of JSON, note } — oldest first
    this.hot = new Map(); // in memory: key -> { v, n } — least recently used first
    this.hotBytes = 0;
    this.unsaved = new Map(); // key -> value (undefined: to be deleted)
    this.timer = null;
    this.reads = 0;
    this.readMs = 0;
    this.d = dbFor(this.dir);
    this.readOnly = false;
    if (this.d) this._openOrStartAgain(legacy); else this._openJson(legacy);
    stores.add(this);
    try { require("./caches").register(`${name}: on disk`, () => ({ entries: this.rows.size, max: Number.isFinite(max) ? max : null, bytes: this.hotBytes })); } catch {}
  }

  // Opening the file does not look at all of it: after a power cut (it is not fsynced)
  // a page further in may be damaged, and a cache must not keep the server from starting.
  _openOrStartAgain(legacy) {
    for (const again of [true, false]) {
      try { if (this.d) return this._open(legacy); } catch (e) {
        this.rows.clear();
        this.unsaved.clear();
        this._failed(e);
        this.d = again && !this.readOnly && DAMAGE.test(String(e && e.message)) ? dbFor(this.dir) : null;
      }
    }
    this._openJson(legacy);
  }

  _open(legacy) {
    this.readOnly = !!foreignOwnerOf(path.join(this.dir, FILE));
    const made = this.d.q.made.get(this.name);
    if (made && made.version !== this.version && !this.readOnly) this.d.q.clear.run(this.name);
    for (const r of this.d.q.list.all(this.name)) this.rows.set(r.k, { n: r.n, note: r.note == null ? null : JSON.parse(r.note) });
    if (this.readOnly) return;
    // once: what the JSON file of an older build holds (and again when an older build
    // has written it since)
    const mtime = legacy ? mtimeOf(legacy.file) : 0;
    if (mtime && (!made || mtime > made.at)) {
      const t0 = Date.now();
      let n = 0;
      try {
        for (const [k, v] of Object.entries(legacy.rows(JSON.parse(fs.readFileSync(legacy.file, "utf8"))) || {})) { if (v != null) { this.unsaved.set(k, v); n++; } }
      } catch (e) { console.warn(`[cache] ${path.basename(legacy.file)} could not be read (${e.message}): ${this.name} starts empty`); }
      this.flush();
      if (n) console.log(`[cache] ${this.name}: ${n} entries moved from ${path.basename(legacy.file)} into ${FILE} in ${Date.now() - t0} ms`);
    } else if (mtime && Date.now() - made.at > LEGACY_KEEP_MS) {
      try { fs.unlinkSync(legacy.file); } catch {}
    }
    if (!made || made.version !== this.version || mtime > made.at) this.d.q.make.run(this.name, Math.max(Date.now(), Math.ceil(mtime)), this.version);
  }

  _openJson(legacy) {
    this.keepBytes = Infinity;
    const file = path.join(this.dir, `${this.name}-rows.json`);
    const fresh = !fs.existsSync(file);
    this.json = new JsonStore(file, {});
    if (fresh && legacy) { try { this.json.data = { ...legacy.rows(JSON.parse(fs.readFileSync(legacy.file, "utf8"))) }; } catch {} }
    for (const [k, v] of Object.entries(this.json.data)) { this.rows.set(k, { n: 0, note: this._note(v) }); this.hot.set(k, { v, n: 0 }); }
  }

  _note(v) { return this.noteOf ? this.noteOf(v) || null : null; }

  get size() { return this.rows.size; }
  has(k) { return this.rows.has(k); }
  note(k) { const r = this.rows.get(k); return r ? r.note : undefined; }
  keys() { return this.rows.keys(); }

  // `keep: false`: read it, but leave memory as it is (a walk over many rows)
  get(k, { keep = true } = {}) {
    const row = this.rows.get(k);
    if (!row) return undefined;
    const hot = this.hot.get(k);
    if (hot) {
      if (keep) { this.hot.delete(k); this.hot.set(k, hot); }
      return hot.v;
    }
    if (this.unsaved.has(k)) return this.unsaved.get(k);
    const t0 = performance.now();
    let v;
    try {
      const r = this.d.q.get.get(this.name, k);
      if (r) v = JSON.parse(r.v);
    } catch (e) { this._failed(e); }
    this.reads++;
    this.readMs += performance.now() - t0;
    if (v === undefined) { this.rows.delete(k); return undefined; }
    if (keep) this._keep(k, v, row.n);
    return v;
  }

  // every value, oldest first, without keeping any in memory
  each(fn) {
    if (!this.d) { for (const [k, { v }] of this.hot) fn(v, k); return; }
    this.flush();
    for (const r of this.d.q.all.iterate(this.name)) fn(JSON.parse(r.v), r.k);
  }

  set(k, v) {
    this.rev++;
    this._forget(k);
    this.rows.delete(k);
    this.rows.set(k, { n: 0, note: this._note(v) });
    this.unsaved.set(k, v);
    if (this.json) this.hot.set(k, { v, n: 0 });
    while (this.rows.size > this.max) this.delete(this.rows.keys().next().value);
    this._soon();
    return this;
  }

  delete(k) {
    if (!this.rows.delete(k)) return false;
    this.rev++;
    this._forget(k);
    this.unsaved.set(k, undefined);
    this._soon();
    return true;
  }

  _forget(k) {
    const hot = this.hot.get(k);
    if (!hot) return;
    this.hot.delete(k);
    this.hotBytes -= hot.n;
  }

  _keep(k, v, n) {
    if (n > this.keepBytes) return;
    this._forget(k);
    this.hot.set(k, { v, n });
    this.hotBytes += n;
    this._trim(this.keepBytes);
  }

  _trim(bytes) {
    for (const k of this.hot.keys()) { if (this.hotBytes <= bytes) break; this._forget(k); }
  }

  // Give back what is in memory (the watchdog's tidy-up). -> bytes of JSON
  drop() {
    if (!this.d) return 0;
    const was = this.hotBytes;
    this._trim(0);
    return was;
  }

  _soon() {
    if (this.timer || this.readOnly) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.d ? SAVE_MS : FALLBACK_SAVE_MS);
    this.timer.unref?.();
  }

  // What changed, on disk now: one transaction.
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.unsaved.size || this.readOnly) return;
    const work = this.unsaved;
    if (this.json) {
      this.unsaved = new Map();
      for (const [k, v] of work) { if (v === undefined) delete this.json.data[k]; else this.json.data[k] = v; }
      this.json.persist();
      return;
    }
    const { db, q } = this.d;
    const sizes = new Map();
    try {
      db.exec("BEGIN IMMEDIATE");
      let at = Date.now();
      for (const [k, v] of work) {
        if (v === undefined) { q.del.run(this.name, k); continue; }
        const text = JSON.stringify(v);
        const row = this.rows.get(k);
        const note = row ? row.note : this._note(v);
        sizes.set(k, text.length);
        q.put.run(this.name, k, at++, text.length, note == null ? null : JSON.stringify(note), text);
        if (!row) this.rows.set(k, { n: text.length, note });
      }
      db.exec("COMMIT");
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch {}
      this._failed(e);
      return;
    }
    this.unsaved = new Map();
    for (const [k, v] of work) if (v !== undefined && this.rows.has(k)) { this.rows.get(k).n = sizes.get(k); this._keep(k, v, sizes.get(k)); }
  }

  // The file is damaged: thrown away, and what is in memory written again.
  _failed(e) {
    const why = String((e && e.message) || e);
    if (this.readOnly || !DAMAGE.test(why)) { // (another server's file is not ours to throw away)
      if (this.saidAt && Date.now() - this.saidAt < 3600e3) return;
      this.saidAt = Date.now();
      console.warn(`[cache] ${this.name}: ${why}`);
      return;
    }
    console.warn(`[cache] ${FILE} is damaged (${why}): started again, it fills itself`);
    try { this.d.db.close(); } catch {}
    discard(path.join(this.dir, FILE));
    dbs.delete(this.dir);
    const d = dbFor(this.dir);
    for (const s of stores) {
      if (s.dir !== this.dir || s.json) continue;
      for (const [k, { v }] of s.hot) if (!s.unsaved.has(k)) s.unsaved.set(k, v);
      for (const k of [...s.rows.keys()]) if (!s.unsaved.has(k)) s.rows.delete(k);
      s.d = d;
      if (d) { try { d.q.make.run(s.name, Date.now(), s.version); } catch {} }
      else { s.json = new JsonStore(path.join(s.dir, `${s.name}-rows.json`), {}); s.keepBytes = Infinity; }
      s.rev++;
      s._soon();
    }
  }
}

const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

beforeFlushAll(() => { for (const s of stores) s.flush(); });
// (tests, a tool that is done with a folder)
const closeAll = () => {
  for (const s of stores) { try { s.flush(); } catch {} }
  stores.clear();
  for (const d of dbs.values()) { if (d) { try { d.db.close(); } catch {} } }
  dbs.clear();
};
// at the end of the process only the file is let go of (jsonstore has flushed)
process.on("exit", () => { for (const d of dbs.values()) if (d) { try { d.db.close(); } catch {} } });
try {
  require("./watchdog").onSoftHeal(() => {
    let n = 0;
    for (const s of stores) n += s.drop();
    return n > 1048576 ? `${Math.round(n / 1048576)} MB of cached rows let go` : null;
  });
} catch {}

// How much each store is read: many reads for few rows means keepBytes is too small for them.
const stats = () => [...stores].map((s) => ({ name: s.name, rows: s.size, inMemory: s.hot.size, bytes: s.hotBytes, reads: s.reads, readMs: Math.round(s.readMs) }));

module.exports = { RowStore, FILE, closeAll, stats };
