// Backups: one small archive a day of everything the household would lose with the
// data folder (profiles, history, lists, sign-ins, settings, download history,
// usage, config.json, .env). docs/operations.md has the steps for whoever runs the
// server.
//
// By default they are written to data/backups, on the SAME DISK as the data: that
// covers a corrupt file or a mistake, NOT a lost disk. "backupDir" and
// "backupMirrorDir" (config.json) point elsewhere. The archive holds the admin
// password and the API keys: treat it like those files.
//
// aurora-backup-YYYYMMDD-HHMMSS.tar.gz (UTC), a plain gzip'd ustar archive that any tool opens:
//   manifest.json        app version, when, and every file with its size and sha256
//   data/<file>          the stores as they were on disk (one kept in SQLite: as its
//                        JSON file would hold it)
//   sqlite/aurora.db     a consistent copy (VACUUM INTO) of the database; restores do
//                        not need it, the server imports the JSON files again
//   data/usage/…  data/avatars/…  data/franchises/…
//   config/config.json  config/.env
//
// Taken: every top-level *.json in the data folder EXCEPT the ones in EXCLUDE_FILES,
// plus INCLUDE_DIRS. "Everything except", so a new store is backed up without anyone
// listing it here. Caches, logs and the media library are not.
//
// Kept: 7 daily, 4 weekly, 3 monthly, and anything made in the last 24 hours
// (prune()). The mirror follows the same rule.
//
// A snapshot gets its name only after it was read back from disk and every file
// matched its checksum. Each store in it is then read the way the server reads it at
// boot, and the household is counted against the snapshot before: half the profiles
// or history gone is a warning, and a snapshot with a warning never rotates older
// ones away.
//
// restore() only unpacks into a NEW, empty folder; restore-live (the CLI below,
// server STOPPED) puts the data back after saving it as it is now.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { promisify } = require("util");
const { pad2, since, makeDir } = require("./util");

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const FORMAT = "aurora-backup";
const FORMAT_VERSION = 1;
const NAME_RE = /^aurora-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.tar\.gz$/;
const PARTIAL_RE = /^\.aurora-backup-\d{8}-\d{6}\.tar\.gz\.partial$/;
const EXCLUDE_FILES = new Set([
  "metadata-cache.json",
  "online-metadata.json",
  "ocr-failed.json",
  "daily.json",
  "watchdog.json",
  "health.json",
  // bookkeeping about this machine, not the household: the keeper (lib/keeper.js),
  // the restore drill, what the stores recovered from
  "keeper-state.json",
  "keeper-control.json",
  "backup-state.json",
  "store-recovery.json",
  // a restore staged for the next start, and how the last one went (lib/restoreboot.js)
  "restore-pending.json",
  "restore-last.json",
]);
const INCLUDE_DIRS = ["usage", "avatars", "franchises"]; // (franchises: the household's own orders, media/franchises)
// Is this file of the data folder part of a backup? A dot file is the machine's:
// .aurora-owner.json is the running server's lock, and a restored one would name an old
// pid. <store>.json.sqlite-before-<time>.json is what a restore replaced, kept by
// lib/jsonstore.js: once beside the data is enough.
const isState = (name) => /\.json$/i.test(name) && !name.startsWith(".") && !EXCLUDE_FILES.has(name.toLowerCase()) && !/\.sqlite-before-[\d-]+\.json$/i.test(name);
const MAX_TOTAL_BYTES = 1024 ** 3; // a snapshot is built in memory; state is kilobytes, not this
const DEFAULT_KEEP = { daily: 7, weekly: 4, monthly: 3 };
const DAY_MS = 24 * 3600 * 1000;
const BEFORE_RESTORE = "before-restore"; // manifest.kind: what a restore replaced (here and lib/restoreboot.js)

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ---------------------------------------------------------------- tar

const octal = (n, len) => n.toString(8).padStart(len - 1, "0") + "\0";

// Split a path over ustar's name (100 bytes) + prefix (155 bytes) fields.
const splitName = (name) => {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: "" };
  let cut = name.indexOf("/");
  while (cut !== -1) {
    const prefix = name.slice(0, cut);
    const rest = name.slice(cut + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) return { name: rest, prefix };
    cut = name.indexOf("/", cut + 1);
  }
  return null;
};

const tarHeader = (entryName, size, mtimeMs) => {
  const parts = splitName(entryName);
  if (!parts) throw new Error(`name too long for the archive: ${entryName}`);
  const h = Buffer.alloc(512);
  h.write(parts.name, 0, 100, "utf8");
  h.write(octal(0o644, 8), 100, 8, "ascii");
  h.write(octal(0, 8), 108, 8, "ascii");
  h.write(octal(0, 8), 116, 8, "ascii");
  h.write(octal(size, 12), 124, 12, "ascii");
  h.write(octal(Math.max(0, Math.floor(mtimeMs / 1000)), 12), 136, 12, "ascii");
  h.write("        ", 148, 8, "ascii"); // checksum counts as spaces while summing
  h.write("0", 156, 1, "ascii"); // a regular file
  h.write("ustar\0", 257, 6, "ascii");
  h.write("00", 263, 2, "ascii");
  h.write(parts.prefix, 345, 155, "utf8");
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return h;
};

// entries: [{ name, data: Buffer, mtime }] -> one tar Buffer
const tarPack = (entries) => {
  const out = [];
  for (const e of entries) {
    out.push(tarHeader(e.name, e.data.length, e.mtime || Date.now()));
    out.push(e.data);
    const pad = (512 - (e.data.length % 512)) % 512;
    if (pad) out.push(Buffer.alloc(pad));
  }
  out.push(Buffer.alloc(1024)); // end of archive: two empty blocks
  return Buffer.concat(out);
};

const cstr = (buf, start, len) => {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? len : end).toString("utf8");
};

// tar Buffer -> [{ name, data }]. Throws on anything that is not a clean
// archive of plain files (a damaged header, a size past the end).
const tarUnpack = (buf) => {
  const entries = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) return entries; // end marker
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    const want = parseInt(cstr(h, 148, 8).trim(), 8);
    if (!Number.isFinite(want) || want !== sum) throw new Error(`damaged archive (bad header at byte ${off})`);
    const size = parseInt(cstr(h, 124, 12).trim() || "0", 8);
    if (!Number.isFinite(size) || size < 0 || off + 512 + size > buf.length) throw new Error("damaged archive (a file runs past the end)");
    const type = String.fromCharCode(h[156] || 48);
    const prefix = cstr(h, 345, 155);
    const name = (prefix ? `${prefix}/` : "") + cstr(h, 0, 100);
    if (type === "0") entries.push({ name, data: buf.subarray(off + 512, off + 512 + size) });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("damaged archive (no end marker — the file is cut short)");
};

// ------------------------------------------------------------- naming

const nameFor = (ms) => {
  const d = new Date(ms);
  return `aurora-backup-${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}-${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}.tar.gz`;
};
// The time a snapshot's NAME says it was made (ms), or null when the name is
// not a snapshot's.
const timeOf = (name) => {
  const m = NAME_RE.exec(String(name));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const back = new Date(t);
  // 20261340-… is not a date; Date.UTC would quietly roll it over
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return t;
};
const isSnapshotName = (name) => timeOf(name) !== null;
// Newest first; what is dated more than a day ahead (made while the clock was wrong) comes
// after all others, or it would pass for the newest until that day.
const newestFirst = (snaps) => {
  const line = Date.now() + DAY_MS;
  return snaps.sort((a, b) => (a.createdAt > line) - (b.createdAt > line) || b.createdAt - a.createdAt);
};

// ---------------------------------------------------------- retention

// Which snapshots stay. Pure: `list` is [{ name, createdAt? }] (createdAt defaults
// to the time in the name), `now` is ms. Returns { keep, remove } as names, newest
// first; anything not named like a snapshot is in neither.
//
// Kept: the newest; everything under a day old; anything dated in the future (a
// clock that jumped: never delete on a guess); then, newest to oldest, the newest
// snapshot of each of the last `daily` days, of `weekly` further weeks
// (Monday-based) and of `monthly` further months. "Further": a week or month whose
// newest snapshot an earlier rule keeps does not use up a place, so 7/4/3 really is
// fourteen snapshots. Days, weeks and months are counted among those THAT HAVE a
// snapshot: a server that was off for a month keeps its last seven dailies.
const prune = (list, now = Date.now(), keepRule = {}) => {
  const rule = { ...DEFAULT_KEEP };
  for (const k of Object.keys(DEFAULT_KEEP)) {
    const v = Number(keepRule && keepRule[k]);
    if (Number.isFinite(v) && v >= 0) rule[k] = Math.floor(v);
  }
  const snaps = [];
  for (const it of list || []) {
    const name = it && it.name;
    const fromName = timeOf(name);
    if (fromName === null) continue;
    snaps.push({ name, at: Number.isFinite(it.createdAt) ? it.createdAt : fromName });
  }
  snaps.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const keep = new Set(); // by the daily / weekly / monthly rules
  const dayOf = (t) => Math.floor(t / DAY_MS);
  const buckets = [
    [rule.daily, (t) => dayOf(t)],
    [rule.weekly, (t) => Math.floor((dayOf(t) + 3) / 7)], // 1970-01-01 was a Thursday
    [rule.monthly, (t) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }],
  ];
  for (const [count, keyOf] of buckets) {
    const earlier = new Set(keep);
    let taken = 0;
    let lastKey = null;
    for (const s of snaps) {
      if (taken >= count) break;
      if (s.at > now) continue;
      const k = keyOf(s.at);
      if (k === lastKey) continue; // not this period's newest
      lastKey = k;
      if (earlier.has(s.name)) continue; // already kept; this period costs nothing
      keep.add(s.name);
      taken++;
    }
  }
  // on top of the rules, never counted against them
  if (snaps.length) keep.add(snaps[0].name);
  for (const s of snaps) {
    if (s.at > now || now - s.at < DAY_MS) keep.add(s.name);
  }
  return {
    keep: snaps.filter((s) => keep.has(s.name)).map((s) => s.name),
    remove: snaps.filter((s) => !keep.has(s.name)).map((s) => s.name),
  };
};

// ------------------------------------------------------------ collect

const walk = async (abs, rel, out) => {
  let entries;
  try { entries = await fs.promises.readdir(abs, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const e of entries) {
    if (/\.(tmp|partial)$/i.test(e.name)) continue;
    const childAbs = path.join(abs, e.name);
    const childRel = `${rel}/${e.name}`;
    if (e.isDirectory()) await walk(childAbs, childRel, out);
    else if (e.isFile()) out.push({ abs: childAbs, as: `data/${childRel}` });
  }
};

// The files a snapshot of `dataDir` takes: [{ abs, as }].
const collect = async (dataDir, configFiles = []) => {
  const out = [];
  let top = [];
  try { top = await fs.promises.readdir(dataDir, { withFileTypes: true }); } catch {}
  top.sort((a, b) => (a.name < b.name ? -1 : 1));
  // A journal goes BEFORE the store it is laid over (lib/watchjournal.js): a full
  // write of profiles.json landing between the two reads gives an older journal over a
  // newer file, which the boot merges right. The other order could pair an emptied
  // journal with the older file.
  const first = (n) => (/-journal\.json$/i.test(n) ? 0 : 1);
  top.sort((a, b) => first(a.name) - first(b.name) || (a.name < b.name ? -1 : 1));
  for (const e of top) {
    if (!e.isFile() || !isState(e.name)) continue;
    out.push({ abs: path.join(dataDir, e.name), as: `data/${e.name}` });
  }
  for (const dir of INCLUDE_DIRS) await walk(path.join(dataDir, dir), dir, out);
  for (const c of configFiles) {
    try {
      if (c.data || (await fs.promises.stat(c.abs)).isFile()) out.push(c);
    } catch {}
  }
  return out;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------- what a snapshot holds, counted

// One store's file as the server would find it at a start: { d } or { bad: "is not valid JSON" }.
const readStore = (name, buf) => {
  if (!buf.length) return { bad: "is empty" };
  let d;
  try { d = JSON.parse(buf.toString("utf8")); } catch { return { bad: "is not valid JSON" }; }
  const check = require("./jsonstore").SHAPES[name.toLowerCase()];
  const bad = check ? check(d) : null;
  return bad ? { bad: `has the wrong shape (${bad})` } : { d };
};

// entries: Map of archive name -> Buffer. Reads every store the way the server does
// at boot and counts the household: { profiles, historyRows, sessions, stores,
// newestChangeAt, problems: ["data/x.json …"] }.
const summarize = (entries, manifest = null) => {
  const out = { profiles: null, historyRows: null, sessions: null, stores: 0, newestChangeAt: null, problems: [] };
  let profileState = null;
  let journalRows = null;
  for (const [name, buf] of entries) {
    const m = /^data\/([^/]+\.json)$/.exec(name);
    if (!m) continue;
    out.stores++;
    const { d, bad } = readStore(m[1], buf);
    if (bad) { out.problems.push(`${name} ${bad}`); continue; }
    if (m[1] === "profiles.json") {
      out.profiles = d.profiles.length;
      let rows = 0;
      for (const st of Object.values(d.state || {})) {
        if (!st || typeof st !== "object") continue;
        rows += Object.keys(st.progress || {}).length + Object.keys(st.titles || {}).length;
      }
      out.historyRows = rows;
      profileState = d.state || {};
    } else if (m[1] === "watch-journal.json") {
      journalRows = d.rows;
    } else if (m[1] === "sessions.json") {
      out.sessions = Object.keys(d).length;
    }
  }
  // history rows the journal holds that profiles.json does not have yet
  if (profileState && journalRows && typeof journalRows === "object") {
    for (const [pid, r] of Object.entries(journalRows)) {
      const st = profileState[pid];
      if (!st || !r || typeof r !== "object") continue;
      for (const kind of ["progress", "titles"]) {
        for (const [key, row] of Object.entries(r[kind] || {})) if (row && !(st[kind] && Object.prototype.hasOwnProperty.call(st[kind], key))) out.historyRows++;
      }
    }
  }
  if (manifest && Array.isArray(manifest.files)) {
    for (const f of manifest.files) {
      if (!/^data\//.test(f.path)) continue;
      const t = Date.parse(f.mtime || "");
      if (Number.isFinite(t) && (out.newestChangeAt == null || t > out.newestChangeAt)) out.newestChangeAt = t;
    }
  }
  return out;
};

// Half the profiles (of two or more) or half the history rows (of twenty or more)
// gone is not how a household changes in a day. Returns sentences, [] when fine.
const shrinkage = (prev, cur) => {
  const out = [];
  if (!prev || !cur) return out;
  const fell = (a, b, min) => typeof a === "number" && typeof b === "number" && a >= min && b < a * 0.5;
  if (fell(prev.profiles, cur.profiles, 2)) out.push(`the profiles went from ${prev.profiles} to ${cur.profiles}`);
  if (fell(prev.historyRows, cur.historyRows, 20)) out.push(`the watch-history rows went from ${prev.historyRows} to ${cur.historyRows}`);
  return out;
};

// --------------------------------------------------- create / verify

// Check an archive against its own manifest: every listed file present with the
// right size and sha256, and nothing unlisted. { ok, manifest, files, bytes } or {
// ok: false, error }.
const verifyBuffer = async (gz) => {
  let entries;
  try {
    entries = tarUnpack(await gunzip(gz));
  } catch (e) {
    return { ok: false, error: `cannot be read: ${e.message}` };
  }
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  const raw = byName.get("manifest.json");
  if (!raw) return { ok: false, error: "no manifest.json inside" };
  let manifest;
  try { manifest = JSON.parse(raw.toString("utf8")); } catch { return { ok: false, error: "manifest.json is not valid JSON" }; }
  if (!manifest || manifest.format !== FORMAT || !Array.isArray(manifest.files)) return { ok: false, error: "not an Aurora backup" };
  let bytes = 0;
  for (const f of manifest.files) {
    const data = byName.get(f.path);
    if (!data) return { ok: false, error: `${f.path} is missing from the archive` };
    if (data.length !== f.size) return { ok: false, error: `${f.path} is ${data.length} bytes, the manifest says ${f.size}` };
    if (sha256(data) !== f.sha256) return { ok: false, error: `${f.path} does not match its checksum` };
    bytes += data.length;
  }
  const known = new Set(manifest.files.map((f) => f.path));
  for (const name of byName.keys()) {
    if (name !== "manifest.json" && !known.has(name)) return { ok: false, error: `${name} is in the archive but not in its manifest` };
  }
  return { ok: true, manifest, files: manifest.files.length, bytes, entries: byName };
};

// The same check without promises — for the one caller that cannot wait:
// a store loading at boot (copyFromSnapshotsSync).
const verifyBufferSync = (gz) => {
  let entries;
  try {
    entries = tarUnpack(zlib.gunzipSync(gz));
  } catch (e) {
    return { ok: false, error: `cannot be read: ${e.message}` };
  }
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  const raw = byName.get("manifest.json");
  if (!raw) return { ok: false, error: "no manifest.json inside" };
  let manifest;
  try { manifest = JSON.parse(raw.toString("utf8")); } catch { return { ok: false, error: "manifest.json is not valid JSON" }; }
  if (!manifest || manifest.format !== FORMAT || !Array.isArray(manifest.files)) return { ok: false, error: "not an Aurora backup" };
  for (const f of manifest.files) {
    const data = byName.get(f.path);
    if (!data || data.length !== f.size || sha256(data) !== f.sha256) return { ok: false, error: `${f.path} does not match the manifest` };
  }
  return { ok: true, manifest, entries: byName };
};

const verify = async (archivePath) => {
  let gz;
  try { gz = await fs.promises.readFile(archivePath); } catch (e) { return { ok: false, unopened: true, error: `cannot be opened: ${e.message}` }; }
  const r = await verifyBuffer(gz);
  if (r.ok) delete r.entries;
  return r;
};

// Make one snapshot of `dataDir` in `backupDir`. Each file is read ONCE and its
// checksum taken from those same bytes, so a store saved again meanwhile cannot make
// the archive disagree with its manifest (stores are replaced by rename, so a read
// never sees half a file). Written under a temporary name, read back and checked,
// and only then named.
//
// opts: { dataDir, backupDir, configFiles?, version?, now?, hooks?, manifestExtra? }
// (configFiles: [{ as, abs }], or [{ as, data }] for one that is not taken as it is on the
// disk: the drive copies leave the secrets out of config.json, lib/drivecopies.js)
// returns { name, path, size, sha256, files, bytes, warnings, manifest, summary }
const createSnapshot = async (opts) => {
  const { dataDir, backupDir } = opts;
  if (!dataDir || !backupDir) throw new Error("dataDir and backupDir are required");
  const now = opts.now || Date.now();
  const hooks = opts.hooks || {};
  const wanted = await collect(dataDir, opts.configFiles || []);
  const entries = [];
  const files = [];
  const warnings = [];
  let total = 0;
  let mode = 0o666; // the archive is open to nobody who may not read all that is in it (config.json and .env hold passwords)
  for (const w of wanted) {
    let data = w.data ? Buffer.from(w.data) : null;
    let st = { mtimeMs: now, mode };
    try {
      if (!data) {
        data = await fs.promises.readFile(w.abs);
        st = await fs.promises.stat(w.abs);
      }
    } catch (e) {
      if (e.code !== "ENOENT") warnings.push(`${w.as} could not be read (${e.code || e.message})`);
      continue; // gone between listing and reading: it was being replaced or removed
    }
    // A store that does not parse is copied all the same (it may be all there is), but
    // said: the caller must not rotate good snapshots away for copies of a broken file.
    if (/^data\/[^/]+\.json$/.test(w.as) && data.length) {
      let ok = true;
      try { JSON.parse(data.toString("utf8")); } catch { ok = false; }
      if (!ok) {
        await sleep(250); // a writer that does not rename could be mid-save
        try {
          const again = await fs.promises.readFile(w.abs);
          JSON.parse(again.toString("utf8"));
          data = again;
          ok = true;
        } catch {}
      }
      if (!ok) warnings.push(`${w.as} is not valid JSON — it was copied as it is`);
    }
    total += data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error("the state to back up is over 1 GB — something that is not state is in the data folder");
    if (!splitName(w.as)) { warnings.push(`${w.as} has a name too long to archive — skipped`); total -= data.length; continue; }
    mode &= st.mode;
    files.push({ path: w.as, size: data.length, sha256: sha256(data), mtime: new Date(st.mtimeMs).toISOString() });
    entries.push({ name: w.as, data, mtime: st.mtimeMs });
    if (hooks.afterRead) await hooks.afterRead(w);
  }
  // The stores kept in SQLite: each one's content as data/<name>.json, exactly what
  // its file would hold, all from ONE consistent VACUUM INTO copy, plus that copy as
  // sqlite/aurora.db.
  let sqlEntries = [];
  const broken = (name, why) => warnings.push(`${name} could not be read out of the database (${why}) — this snapshot does not hold it`);
  try { sqlEntries = require("./sqlitestore").backupEntries(dataDir, broken); } catch (e) { warnings.push(`the stores in SQLite could not be copied (${(e && e.message) || e}) — this snapshot does not hold them`); }
  for (const e of sqlEntries) {
    // (an older JSON file still lying beside the database, its renaming refused at the
    // start: the rows are the truth, backupEntries leaves out what a newer file replaces)
    const old = entries.findIndex((x) => x.name === e.as);
    if (old >= 0) { total -= entries[old].data.length; entries.splice(old, 1); files.splice(old, 1); }
    total += e.data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error("the state to back up is over 1 GB — something that is not state is in the data folder");
    files.push({ path: e.as, size: e.data.length, sha256: sha256(e.data), mtime: new Date(e.mtime).toISOString() });
    entries.push({ name: e.as, data: e.data, mtime: e.mtime });
  }
  // The household in numbers, against the snapshot before: a store of the wrong shape,
  // or a household that has halved, is said and stops older snapshots being rotated
  // away.
  const summary = summarize(new Map(entries.map((e) => [e.name, e.data])), { files });
  for (const p of summary.problems) if (!/is not valid JSON$/.test(p)) warnings.push(p);
  const shrunk = shrinkage(opts.previousSummary || null, summary);
  if (shrunk.length) warnings.push(`the household's data shrank sharply since the last backup (${shrunk.join("; ")}) — if that was not done on purpose, an older backup holds what is missing`);
  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    app: "aurora",
    version: opts.version || null,
    createdAt: new Date(now).toISOString(),
    host: os.hostname(),
    platform: process.platform,
    note: "data/* goes into Aurora's data folder, config/* next to server.js. See src/lib/backup.js for the restore steps.",
    ...(opts.manifestExtra || {}),
    warnings,
    summary: { profiles: summary.profiles, historyRows: summary.historyRows, sessions: summary.sessions, stores: summary.stores, newestChangeAt: summary.newestChangeAt },
    files,
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2));
  const gz = await gzip(tarPack([{ name: "manifest.json", data: manifestBuf, mtime: now }, ...entries]));

  makeDir(backupDir);
  const name = nameFor(now);
  const final = path.join(backupDir, name);
  if (fs.existsSync(final)) throw new Error(`${name} already exists`);
  const partial = path.join(backupDir, `.${name}.partial`);
  try {
    await fs.promises.writeFile(partial, gz, { mode: mode | 0o600 });
    if (hooks.afterWrite) await hooks.afterWrite(partial);
    const check = await verify(partial); // from the disk, not from memory
    if (!check.ok) throw Object.assign(new Error(`the new snapshot failed its check: ${check.error}`), { verifyFailed: true });
    await fs.promises.rename(partial, final);
  } catch (e) {
    try { await fs.promises.unlink(partial); } catch {}
    throw e;
  }
  return { name, path: final, size: gz.length, sha256: sha256(gz), files: files.length, bytes: total, warnings, manifest, summary };
};

// A snapshot's numbers: from its manifest, or counted from its files when an older
// one carries none. null when it cannot be read.
const summaryOf = async (archivePath) => {
  let gz;
  try { gz = await fs.promises.readFile(archivePath); } catch { return null; }
  const r = await verifyBuffer(gz);
  if (!r.ok) return null;
  if (r.manifest.summary && typeof r.manifest.summary === "object") return r.manifest.summary;
  return summarize(r.entries, r.manifest);
};

// Copy a finished snapshot to a second folder: written under a temporary name there,
// read back and checked THERE, then named. { ok, path } or { ok: false, error }.
const mirrorSnapshot = async (snapshotPath, mirrorDir) => {
  const name = path.basename(snapshotPath);
  if (!isSnapshotName(name)) return { ok: false, error: "not a snapshot" };
  const final = path.join(mirrorDir, name);
  const partial = path.join(mirrorDir, `.${name}.partial`);
  try {
    await fs.promises.mkdir(mirrorDir, { recursive: true });
    await fs.promises.copyFile(snapshotPath, partial);
    const check = await verify(partial);
    if (!check.ok) throw new Error(`the copy failed its check: ${check.error}`);
    await fs.promises.rename(partial, final);
    return { ok: true, path: final };
  } catch (e) {
    try { await fs.promises.unlink(partial); } catch {}
    return { ok: false, error: String((e && e.message) || e).slice(0, 300) };
  }
};

// One store's file out of the newest snapshot that passes its check and holds one the
// store can load (a damaged file is backed up too, as it is), read synchronously (a
// store loading at boot cannot wait): { text, at, name } or null. `dirs` are searched
// together, newest first; a snapshot made just before a restore only after all others.
const copyFromSnapshotsSync = (storeName, dirs) => {
  const snaps = [];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const createdAt = timeOf(n);
      if (createdAt !== null) snaps.push({ name: n, createdAt, path: path.join(dir, n) });
    }
  }
  newestFirst(snaps);
  let tried = 0;
  let replaced = null;
  for (const sn of snaps) {
    if (tried++ >= 20) break;
    let gz;
    try { gz = fs.readFileSync(sn.path); } catch { continue; }
    const r = verifyBufferSync(gz);
    if (!r.ok) continue;
    const data = r.entries.get(`data/${storeName}`);
    if (!data || readStore(storeName, data).bad) continue;
    const hit = { text: data.toString("utf8"), at: sn.createdAt, name: sn.name };
    if (r.manifest.kind !== BEFORE_RESTORE) return hit;
    if (!replaced) replaced = hit;
  }
  return replaced;
};

// Every snapshot in `backupDir`, newest first. Files with any other name are
// not listed (and so can never be pruned, served or restored through here).
const list = async (backupDir) => {
  let names = [];
  try { names = await fs.promises.readdir(backupDir); } catch { return []; }
  const out = [];
  for (const name of names) {
    const createdAt = timeOf(name);
    if (createdAt === null) continue;
    try {
      const st = await fs.promises.stat(path.join(backupDir, name));
      if (!st.isFile()) continue;
      out.push({ name, path: path.join(backupDir, name), size: st.size, createdAt, mtimeMs: st.mtimeMs });
    } catch {}
  }
  return newestFirst(out);
};

// Delete what the retention rule does not keep, and half-written leftovers older
// than an hour. Returns the names removed.
const applyRetention = async (backupDir, now = Date.now(), keepRule = {}) => {
  const snaps = await list(backupDir);
  const { remove } = prune(snaps, now, keepRule);
  const removed = [];
  for (const name of remove) {
    if (!isSnapshotName(name)) continue; // belt and braces
    try { await fs.promises.unlink(path.join(backupDir, name)); removed.push(name); } catch {}
  }
  try {
    for (const name of await fs.promises.readdir(backupDir)) {
      if (!PARTIAL_RE.test(name)) continue;
      const abs = path.join(backupDir, name);
      try { if (now - (await fs.promises.stat(abs)).mtimeMs > 3600 * 1000) await fs.promises.unlink(abs); } catch {}
    }
  } catch {}
  return removed;
};

// ------------------------------------------------------------ restore

// Unpack a snapshot into a NEW folder (missing or empty), never into live data. The
// archive is checked first; a damaged one unpacks nothing.
const restore = async (archivePath, { into } = {}) => {
  if (!into) throw new Error("restore needs a folder to unpack into");
  const target = path.resolve(into);
  let existing = null;
  try { existing = await fs.promises.readdir(target); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (existing && existing.length) throw new Error(`${target} is not empty — restore only unpacks into a new folder`);
  const gz = await fs.promises.readFile(archivePath);
  const check = await verifyBuffer(gz);
  if (!check.ok) throw new Error(`this snapshot is damaged (${check.error}) — nothing was unpacked`);
  const names = ["manifest.json", ...check.manifest.files.map((f) => f.path)];
  for (const name of names) {
    // names come from a file: nothing may climb out of the target folder
    if (!name || name.includes("\\") || name.includes("\0") || path.posix.isAbsolute(name) || /^[A-Za-z]:/.test(name) || name.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) {
      throw new Error(`unsafe path in the archive: ${name}`);
    }
    const abs = path.resolve(target, ...name.split("/"));
    if (abs !== target && !abs.startsWith(target + path.sep)) throw new Error(`unsafe path in the archive: ${name}`);
  }
  await fs.promises.mkdir(target, { recursive: true });
  for (const name of names) {
    const abs = path.resolve(target, ...name.split("/"));
    await fs.promises.mkdir(path.dirname(abs), { recursive: true });
    await fs.promises.writeFile(abs, check.entries.get(name));
  }
  return { into: target, files: check.manifest.files.length, bytes: check.bytes, manifest: check.manifest };
};

// ------------------------------------------- the live server's side

// Reading, hashing and packing a big household's data is pure work: the live server has it
// done by a thread (backup-worker.js), started when it is needed and gone ten seconds
// after. The CLI does it itself.
const thread = { w: null, jobs: new Map(), seq: 0, rest: null };
const offLoop = (op, ...args) => new Promise((resolve, reject) => {
  clearTimeout(thread.rest);
  if (!thread.w) {
    // (no execArgv: a preload given to the server, -r …, must not run again in there)
    const w = new (require("worker_threads").Worker)(path.join(__dirname, "backup-worker.js"), { execArgv: [] });
    const over = (e) => {
      if (thread.w !== w) return;
      thread.w = null;
      for (const j of thread.jobs.values()) j.reject(e);
      thread.jobs.clear();
    };
    w.on("message", (m) => {
      const j = thread.jobs.get(m.id);
      thread.jobs.delete(m.id);
      if (!thread.jobs.size) {
        w.unref();
        thread.rest = setTimeout(() => { thread.w = null; w.terminate(); }, 10000);
        thread.rest.unref?.();
      }
      if (m.error) j.reject(new Error(m.error)); else j.resolve(m.value);
    });
    w.on("error", over);
    w.on("exit", () => over(new Error("the thread that makes the backups stopped")));
    thread.w = w;
  }
  thread.jobs.set(++thread.seq, { resolve, reject });
  thread.w.ref(); // an answer being waited for keeps the process up
  thread.w.postMessage({ id: thread.seq, op, args });
});

const live = {
  offLoop,
  running: null, // the snapshot in flight (a promise), so two never overlap
  last: null, // { at, ok, name?, error?, warnings?, removed? }
  checks: null, // "path|size|mtime" -> { ok, error, files, version, at } (checkOf)
  checking: new Map(), // the same key -> the check under way
  patience: { times: 6, gapMs: 10 * 1000 }, // for a drive that does not answer (silent)
};

const liveOpts = () => {
  const config = require("../config");
  let version = null;
  try { version = require("../../package.json").version; } catch {}
  return {
    dataDir: config.DATA_DIR,
    backupDir: config.BACKUP_DIR,
    mirrorDir: config.BACKUP_MIRROR_DIR || null,
    version,
    configFiles: [
      { abs: path.join(config.HOME, "config.json"), as: "config/config.json" },
      { abs: path.join(config.HOME, ".env"), as: "config/.env" },
    ],
  };
};

// A network place is known by its name and never asked: a dead one would hold the event
// loop, and everybody's film, for 21 seconds (Windows) or for good (NFS).
const netKey = (p) => {
  const root = path.parse(path.resolve(p)).root.toLowerCase();
  if (root.startsWith("\\\\")) return `root:${root}`;
  const on = require("./drives").onPath(p);
  return on && on.network ? `net:${on.drive.id}` : null;
};
// Do the data folder and the backup folder sit on the same volume? (Then the backup
// does not survive the disk.) null when it can't be told. By the device id the OS
// gives a folder, so another mount of the same tree is another volume; where it
// gives none, Windows paths fall back to the drive letter or \\server\share. `deps`
// is for tests: { stat: (p) => ({ dev }), exists: (p) => bool, platform }.
const volumeKey = (p, deps = {}) => {
  const net = deps.stat ? null : netKey(p);
  if (net) return net;
  const exists = deps.exists || fs.existsSync;
  const stat = deps.stat || fs.statSync;
  const platform = deps.platform || process.platform;
  const P = platform === "win32" ? path.win32 : path.posix;
  let cur = P.resolve(p);
  while (!exists(cur) && P.dirname(cur) !== cur) cur = P.dirname(cur);
  let dev = null;
  try { dev = stat(cur).dev; } catch { dev = null; }
  if (dev) return `dev:${dev}`;
  if (platform === "win32") {
    const root = P.parse(cur).root;
    if (root) return `root:${root.toLowerCase()}`;
  }
  return null;
};
const sameVolume = (a, b, deps = {}) => {
  try {
    const ka = volumeKey(a, deps);
    const kb = volumeKey(b, deps);
    if (!ka || !kb) return null;
    return ka === kb;
  } catch {
    return null;
  }
};

const tellHealth = (fn) => { try { fn(require("./health")); } catch {} };
// (the healer remembers what it saw of the backups for ten minutes)
const lookAgain = () => { try { require("./healer").forget("backups"); } catch {} };

// Is `dir` on a drive that does not answer (a NAS that is switched off)? Asked before a
// backup goes there: the copying would wait for ever, and with it every later backup and
// the daily round. One that is only slow, or starting again, has a minute.
const silent = async (dir) => {
  for (let i = 1; ; i++) {
    const o = await require("./drives").confirm(dir);
    if (!o || !o.network || o.answering) return false;
    if (i >= live.patience.times) return true;
    await new Promise((r) => setTimeout(r, live.patience.gapMs));
  }
};
const SILENT = "its drive does not answer";
const mirrorFailed = (dir, error) => {
  console.error(`[backup] the copy to the second location failed (${dir}): ${error}`);
  tellHealth((h) => h.raise("backup-mirror", "warn",
    `The backup was made, but its copy to the second location (${dir}) failed: ${error}. Until that folder is reachable again the backups exist only beside the data.`, "Backups"));
};

// Snapshot the live data folder now. `prune: true` also applies retention, unless
// the snapshot carries warnings: an older one may then hold the last good copy.
const createNow = ({ prune: doPrune = true } = {}) => {
  if (live.running) return live.running;
  live.running = (async () => {
    const config = require("../config");
    const opts = liveOpts();
    try {
      if (await silent(opts.backupDir)) throw new Error(SILENT);
      // Stores save 1.5 s after a change: write the pending ones first, so the snapshot
      // holds what the server knows.
      await require("./jsonstore").writePending();
      // the household as the newest good snapshot counted it, to compare with
      let previousSummary = null;
      try {
        for (const s of await list(opts.backupDir)) {
          previousSummary = await live.offLoop("summaryOf", s.path);
          if (previousSummary) break;
        }
      } catch {}
      const snap = await live.offLoop("createSnapshot", { ...opts, previousSummary });
      let removed = [];
      if (doPrune && !snap.warnings.length) removed = await applyRetention(opts.backupDir, Date.now(), config.BACKUP_KEEP);
      const away = opts.mirrorDir && (await silent(opts.mirrorDir)) ? { ok: false, error: SILENT, dir: opts.mirrorDir, at: Date.now() } : null;
      if (away) {
        mirrorFailed(away.dir, away.error);
        opts.mirrorDir = null;
        live.mirror = away;
      }
      // the second location: copied, checked there, kept by the same rule
      let mirror = null;
      if (opts.mirrorDir) {
        mirror = await live.offLoop("mirrorSnapshot", snap.path, opts.mirrorDir);
        mirror.dir = opts.mirrorDir;
        mirror.at = Date.now();
        if (mirror.ok) {
          if (doPrune && !snap.warnings.length) { try { await applyRetention(opts.mirrorDir, Date.now(), config.BACKUP_KEEP); } catch {} }
          tellHealth((h) => h.clear("backup-mirror", `The second backup location (${opts.mirrorDir}) is being written again.`));
        } else {
          mirrorFailed(opts.mirrorDir, mirror.error);
        }
        live.mirror = mirror;
      }
      live.last = { at: Date.now(), ok: true, name: snap.name, size: snap.size, files: snap.files, warnings: snap.warnings, removed, summary: snap.summary, mirror: mirror || away };
      console.log(`[backup] ${snap.name} — ${snap.files} files, ${(snap.size / 1024).toFixed(0)} KB, verified${mirror && mirror.ok ? ", copied to the second location" : ""}${removed.length ? `; removed ${removed.length} old` : ""}`);
      if (snap.warnings.length) {
        console.error(`[backup] ${snap.name} has warnings: ${snap.warnings.join("; ")}`);
        tellHealth((h) => h.raise("backup-failed", "critical",
          `The latest backup does not look right: ${snap.warnings[0]}. Older backups were kept and may hold the last good copy — look at this before more time passes.`, "Backups"));
      } else {
        tellHealth((h) => h.clear("backup-failed", "Backups are working again: a new one was made and verified."));
      }
      lookAgain();
      return live.last;
    } catch (e) {
      const error = String((e && e.message) || e).slice(0, 300);
      live.last = { at: Date.now(), ok: false, error };
      console.error(`[backup] failed: ${error}`);
      tellHealth((h) => h.raise("backup-failed", "critical",
        `The backup could not be made (${error}). The previous backups are untouched. Check that the backup folder (${opts.backupDir}) is reachable and has room.`, "Backups"));
      throw e;
    } finally {
      live.running = null;
    }
  })();
  return live.running;
};

// Does a snapshot pass its check? Reading all fourteen takes many seconds in a big
// house, so the answer is remembered until the file changes, for a week at most; good
// ones across a restart too (backup-state.json). `fresh`: read it now.
const CHECK_AGAIN_MS = 7 * DAY_MS;
const keyOf = (s) => `${s.path}|${s.size}|${s.mtimeMs}`;
const checkOf = (s, { fresh = false } = {}) => {
  const { DATA_DIR } = require("../config");
  if (!live.checks) live.checks = new Map(Object.entries(readState(DATA_DIR).checks || {}));
  const key = keyOf(s);
  const seen = live.checks.get(key);
  if (seen && !fresh && since(seen.at) < CHECK_AGAIN_MS) return seen;
  if (live.checking.has(key)) return live.checking.get(key);
  const p = (async () => {
    let r = await live.offLoop("verify", s.path);
    if (r.unopened) { await sleep(500); r = await live.offLoop("verify", s.path); }
    const v = { ok: r.ok, error: r.ok ? null : r.error, files: r.ok ? r.files : null, version: r.ok ? r.manifest.version : null, at: Date.now() };
    // one that could not even be opened (a scanner holds it, the share is away) is not
    // known to be damaged: asked again the next time
    if (r.unopened) live.checks.delete(key);
    else live.checks.set(key, v);
    writeState(DATA_DIR, { checks: Object.fromEntries([...live.checks].filter(([, c]) => c.ok)) });
    return v;
  })().finally(() => live.checking.delete(key));
  live.checking.set(key, p);
  return p;
};

// The admin's list: each snapshot of a folder (the daily backups' own) with its size,
// date, and whether it passes its check.
const listVerified = async ({ fresh = false, dir = require("../config").BACKUP_DIR } = {}) => {
  const snaps = await list(dir);
  const out = [];
  for (const s of snaps) {
    const v = await checkOf(s, { fresh });
    out.push({ name: s.name, size: s.size, createdAt: s.createdAt, verified: v.ok, error: v.error, files: v.files, version: v.version });
  }
  const there = new Set(snaps.map(keyOf));
  if (live.checks) for (const k of live.checks.keys()) if (k.startsWith(dir + path.sep) && !there.has(k)) live.checks.delete(k);
  return out;
};

// When the newest snapshot that passes its check was made (ms), or null.
const newestVerifiedAt = async () => {
  for (const s of await list(require("../config").BACKUP_DIR)) if ((await checkOf(s)).ok) return s.createdAt;
  return null;
};

// The absolute path of a snapshot to hand out, or null. The name has to BE one of
// the names in the folder's listing, so "..", separators and drive letters never
// reach fs.
const pathForDownload = async (name) => {
  if (typeof name !== "string" || !isSnapshotName(name)) return null;
  const config = require("../config");
  const hit = (await list(config.BACKUP_DIR)).find((s) => s.name === name);
  return hit ? hit.path : null;
};

// Where the snapshots go, judged: is at least one location on another volume
// than the data? { dir, mirrorDir, sameDiskAsData, mirrorSameDisk, offDisk }
const locations = (config, deps = {}) => {
  const same = sameVolume(config.DATA_DIR, config.BACKUP_DIR, deps);
  const mirrorDir = config.BACKUP_MIRROR_DIR || null;
  const mirrorSame = mirrorDir ? sameVolume(config.DATA_DIR, mirrorDir, deps) : null;
  return { dir: config.BACKUP_DIR, mirrorDir, sameDiskAsData: same, mirrorSameDisk: mirrorSame, offDisk: same === false || (!!mirrorDir && mirrorSame === false) };
};

const ADVICE = "Every backup sits on the same disk as the data it copies. That guards against a damaged file or a mistake, not against losing the disk — set \"backupMirrorDir\" in config.json to a folder on another drive, a NAS or a synced folder (or move \"backupDir\" there).";

const status = async () => {
  const config = require("../config");
  const loc = locations(config);
  let mirrorCount = null;
  if (loc.mirrorDir) { try { mirrorCount = (await list(loc.mirrorDir)).length; } catch { mirrorCount = null; } }
  return {
    enabled: config.BACKUPS,
    dir: config.BACKUP_DIR,
    sameDiskAsData: loc.sameDiskAsData,
    mirror: loc.mirrorDir ? { dir: loc.mirrorDir, sameDiskAsData: loc.mirrorSameDisk, snapshots: mirrorCount, last: live.mirror || null } : null,
    offDisk: loc.offDisk,
    advice: loc.offDisk ? null : ADVICE,
    drill: readState(config.DATA_DIR).lastDrill || null,
    keep: { ...DEFAULT_KEEP, ...(config.BACKUP_KEEP || {}) },
    running: !!live.running,
    last: live.last,
    snapshots: await listVerified(),
  };
};

// The newest snapshot that passes its check, out of these folders. One made just
// before a restore holds what somebody wanted to be rid of: only when there is no
// other. { pick, count }
const newestGood = async (dirs) => {
  const all = [];
  for (const dir of dirs.filter(Boolean)) for (const s of await list(dir)) all.push({ ...s, dir });
  newestFirst(all);
  let replaced = null;
  for (const s of all) {
    const v = await verify(s.path);
    if (!v.ok) continue;
    if (v.manifest.kind !== BEFORE_RESTORE) return { pick: s, count: all.length };
    if (!replaced) replaced = s;
  }
  return { pick: replaced, count: all.length };
};

// ------------------------------------------------- the restore drill

// <data>/backup-state.json: when a restore was last tried, and how it went.
// A plain small file (not a store: nothing here is worth a last-good copy).
const stateFile = (dataDir) => path.join(dataDir, "backup-state.json");
const readState = (dataDir) => {
  try {
    const d = JSON.parse(fs.readFileSync(stateFile(dataDir), "utf8"));
    return d && typeof d === "object" ? d : {};
  } catch {
    return {};
  }
};
const writeState = (dataDir, patch) => {
  try { require("./jsonstore").atomicWriteSync(stateFile(dataDir), JSON.stringify({ ...readState(dataDir), ...patch }, null, 1), { durable: false }); } catch {}
};

// Prove a restore works, without touching live data: the newest snapshot that passes
// its check is unpacked into a temporary folder, every store in it is read the way
// the server does at boot, the household is counted, and the folder is removed.
// Returns { ok, at, snapshot, from, profiles, historyRows, sessions, stores,
//           newestChangeAt, problems, tookMs }; ok false with `error` when there is
//           nothing to restore or the restore failed.
const drill = async ({ backupDirs, tmpRoot } = {}) => {
  const t0 = Date.now();
  const { readChecked, SHAPES } = require("./jsonstore");
  const { pick, count } = await newestGood(backupDirs || []);
  if (!pick) return { ok: false, at: Date.now(), error: count ? "no snapshot passes its check" : "there is no snapshot to restore", tookMs: Date.now() - t0 };
  const into = await fs.promises.mkdtemp(path.join(tmpRoot || os.tmpdir(), "aurora-restore-drill-"));
  try {
    const r = await restore(pick.path, { into: path.join(into, "restored") });
    const dataDir = path.join(r.into, "data");
    const problems = [];
    const entries = new Map();
    let names = [];
    try { names = await fs.promises.readdir(dataDir); } catch {}
    for (const n of names.sort()) {
      if (!n.toLowerCase().endsWith(".json")) continue;
      const file = path.join(dataDir, n);
      const got = readChecked(file, SHAPES[n.toLowerCase()] || null);
      if (!got.ok) problems.push(`${n} is ${got.problem}`);
      else entries.set(`data/${n}`, await fs.promises.readFile(file));
    }
    const sum = summarize(entries, r.manifest);
    if (!names.includes("profiles.json")) problems.push("profiles.json is not in the snapshot");
    return {
      ok: problems.length === 0, at: Date.now(), snapshot: pick.name, from: pick.dir, snapshotAt: pick.createdAt,
      profiles: sum.profiles, historyRows: sum.historyRows, sessions: sum.sessions, stores: sum.stores,
      newestChangeAt: sum.newestChangeAt, problems, files: r.files, tookMs: Date.now() - t0,
      ...(problems.length ? { error: problems[0] } : {}),
    };
  } catch (e) {
    return { ok: false, at: Date.now(), snapshot: pick.name, from: pick.dir, error: String((e && e.message) || e).slice(0, 300), tookMs: Date.now() - t0 };
  } finally {
    try { await fs.promises.rm(into, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
};

const drillSentence = (r) => {
  if (!r) return "no restore has been tested yet";
  if (!r.ok) return `the restore test FAILED${r.snapshot ? ` on ${r.snapshot}` : ""}: ${r.error}`;
  const n = (v, one, many) => (v == null ? `no ${many}` : `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`);
  return `${r.snapshot} restores: ${n(r.profiles, "profile", "profiles")}, ${n(r.historyRows, "history row", "history rows")}, newest change ${r.newestChangeAt ? new Date(r.newestChangeAt).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "unknown"}`;
};

// The live server's drill: both locations (or the one that answers), the result
// remembered and said.
const answering = async () => {
  const { BACKUP_DIR, BACKUP_MIRROR_DIR } = require("../config");
  const dirs = [];
  for (const dir of [BACKUP_DIR, BACKUP_MIRROR_DIR]) if (dir && !(await silent(dir))) dirs.push(dir);
  if (!dirs.length) throw new Error(`the backups cannot be read: ${SILENT}`);
  return dirs;
};
const drillNow = async () => {
  const backupDirs = await answering();
  const config = require("../config");
  const r = await live.offLoop("drill", { backupDirs });
  const prev = readState(config.DATA_DIR);
  writeState(config.DATA_DIR, { lastDrill: r, lastDrillOkAt: r.ok ? r.at : prev.lastDrillOkAt || null });
  lookAgain();
  if (r.ok) {
    console.log(`[backup] restore drill OK — ${drillSentence(r)} (${r.tookMs} ms, live data untouched)`);
    tellHealth((h) => h.clear("backup-drill", "A restore from the newest backup was tested and works again."));
  } else {
    console.error(`[backup] restore drill FAILED — ${r.error}`);
    if (r.snapshot) tellHealth((h) => h.raise("backup-drill", "critical", `A test restore of the newest backup failed (${r.error}). The backups may not be usable — make a new one and try it again (Admin, Server, Backups).`, "Backups"));
  }
  return r;
};

// Once a week, from the daily round.
const DRILL_EVERY_MS = 7 * DAY_MS;
const drillIfDue = async (now = Date.now()) => {
  const config = require("../config");
  if (!config.BACKUPS) return "switched off (\"backups\": false)";
  const last = readState(config.DATA_DIR).lastDrill;
  if (last && last.ok && since(last.at, now) < DRILL_EVERY_MS) return `not due (tested ${Math.round((now - last.at) / DAY_MS)} day(s) ago)`;
  if (!last) {
    if (await silent(config.BACKUP_DIR)) throw new Error(`the backups cannot be read: ${SILENT}`);
    // a new house: its first copy may be older than its first profile
    const [first] = await list(config.BACKUP_DIR);
    const held = first && await live.offLoop("summaryOf", first.path).catch(() => null);
    if (held && !held.profiles && !(held.problems || []).length) return "nobody has a profile in the newest copy yet";
  }
  const r = await drillNow();
  if (!r.ok && !r.snapshot) return r.error; // nothing to test yet: not a failure of the round
  if (!r.ok) throw new Error(r.error);
  return drillSentence(r);
};

// ------------------------------------------------------ a real restore

// Put a snapshot's data files back into `dataDir`. For a STOPPED server (the CLI
// checks). First the data as it is now is snapshotted into `backupDir`; then every
// data/ file is written over its live counterpart, each atomically; when one of them
// cannot be written (a full disk, a file held open) those already replaced are put
// back. Then the last-good copies of the replaced stores are removed (they must not
// "recover" the replaced state later), and a journal the snapshot does not have (it
// would be laid over the restored profiles). Other files the snapshot does not have
// are left alone. config.json / .env only with `withConfig`.
// Returns { restored, preRestore, summary, configRestored }.
const restoreLive = async ({ archivePath, dataDir, backupDir, root, withConfig = false, version = null, now = Date.now() } = {}) => {
  if (!archivePath || !dataDir || !backupDir) throw new Error("restoreLive needs archivePath, dataDir and backupDir");
  const { atomicWriteSync, foreignOwnerOf, OWNER_FILE } = require("./jsonstore");
  // (one that hangs, or listens on another port than this shell knows, answers nobody and would
  // still save its memory over the restored files)
  const owner = foreignOwnerOf(path.join(dataDir, "x"));
  if (owner) throw new Error(`Aurora is running (process ${owner}) and holds ${dataDir}. Stop it first — nothing was changed. (If process ${owner} is not Aurora, delete ${OWNER_FILE} in that folder.)`);
  const gz = await fs.promises.readFile(archivePath);
  const check = await verifyBuffer(gz);
  if (!check.ok) throw new Error(`this snapshot is damaged (${check.error}) — nothing was changed`);
  // the way back, before anything is touched
  let pre;
  try {
    pre = await createSnapshot({ dataDir, backupDir, version, now, manifestExtra: { kind: BEFORE_RESTORE }, configFiles: root ? [{ abs: path.join(root, "config.json"), as: "config/config.json" }, { abs: path.join(root, ".env"), as: "config/.env" }] : [] });
  } catch (e) {
    throw new Error(`could not snapshot the current state first (${(e && e.message) || e}) — nothing was changed`);
  }
  const todo = [];
  for (const f of check.manifest.files) {
    const parts = f.path.split("/");
    if (parts.some((seg) => !seg || seg === "." || seg === "..") || f.path.includes("\\")) throw new Error(`unsafe path in the archive: ${f.path}`);
    if (parts[0] === "data" && parts.length === 2 && !isState(parts[1])) continue; // (what an older backup took too: the server's lock file, what a restore had set aside)
    if (parts[0] === "data") todo.push({ abs: path.join(dataDir, ...parts.slice(1)), from: f.path });
    else if (parts[0] === "config" && withConfig && root && parts.length === 2) todo.push({ abs: path.join(root, parts[1]), from: f.path, config: true });
  }
  const done = [];
  try {
    for (const t of todo) {
      const had = fs.existsSync(t.abs);
      t.before = had ? fs.readFileSync(t.abs) : null;
      atomicWriteSync(t.abs, check.entries.get(t.from));
      done.push(t);
    }
  } catch (e) {
    let stuck = 0;
    for (const t of done) { try { if (t.before) atomicWriteSync(t.abs, t.before); else fs.unlinkSync(t.abs); } catch { stuck++; } }
    throw new Error(`${(e && e.message) || e} — ${stuck ? `${stuck} file(s) could not be put back as they were: restore ${pre.name}, it holds everything from before` : "nothing was changed: the files already replaced were put back"}`);
  }
  for (const t of todo) if (!t.config) for (const ext of [".good1", ".good2", ".start-empty"]) { try { fs.unlinkSync(t.abs + ext); } catch {} }
  const replaced = new Set(todo.map((t) => t.abs));
  require("./sqlitestore").restored(dataDir, [...replaced].map((p) => path.relative(dataDir, p)));
  for (const n of fs.readdirSync(dataDir)) {
    if (!/-journal\.json$/i.test(n) || replaced.has(path.join(dataDir, n))) continue;
    for (const ext of ["", ".good1", ".good2"]) { try { fs.unlinkSync(path.join(dataDir, n + ext)); } catch {} }
  }
  const configRestored = todo.filter((t) => t.config).length;
  const restored = todo.length - configRestored;
  return { restored, configRestored, preRestore: pre.name, summary: check.manifest.summary || summarize(check.entries, check.manifest), snapshot: path.basename(archivePath) };
};

// For a store that cannot be read at boot (lib/jsonstore.js): its file out of the
// newest good snapshot, from either location. Only for the live data folder's own
// top-level stores.
const newestGoodCopySync = (filePath) => {
  const config = require("../config");
  if (!config.BACKUPS && !fs.existsSync(config.BACKUP_DIR)) return null;
  if (path.resolve(path.dirname(filePath)) !== path.resolve(config.DATA_DIR)) return null;
  return copyFromSnapshotsSync(path.basename(filePath), [config.BACKUP_DIR, config.BACKUP_MIRROR_DIR].filter(Boolean));
};

// The daily round's task (lib/daily.js): throwing makes it try again an hour later.
const runDaily = async () => {
  const config = require("../config");
  if (!config.BACKUPS) return "switched off (\"backups\": false)";
  // (a server's first minutes: a snapshot without a single profile would fail its restore test for a week)
  if (!fs.existsSync(path.join(config.DATA_DIR, "profiles.json"))) return "nobody has a profile yet: nothing to keep";
  const r = await createNow({ prune: true });
  return `${r.name}, ${r.files} files, ${(r.size / 1024).toFixed(0)} KB${r.warnings.length ? `, ${r.warnings.length} warning(s)` : ""}`;
};

module.exports = {
  createSnapshot, verify, restore, list, prune, applyRetention,
  createNow, listVerified, newestVerifiedAt, pathForDownload, status, runDaily,
  drill, drillNow, drillIfDue, drillSentence, restoreLive, newestGoodCopySync, mirrorSnapshot, summaryOf, locations,
  _internals: { sha256, PARTIAL_RE, tarPack, tarUnpack, splitName, nameFor, timeOf, isSnapshotName, collect, sameVolume, volumeKey, summarize, shrinkage, copyFromSnapshotsSync, verifyBufferSync, readState, writeState, newestGood, isState, EXCLUDE_FILES, INCLUDE_DIRS, DEFAULT_KEEP, NAME_RE, DRILL_EVERY_MS, BEFORE_RESTORE, live },
};

// ---------------------------------------------------------------- CLI
//   node src/lib/backup.js list
//   node src/lib/backup.js create
//   node src/lib/backup.js verify  <file or snapshot name>
//   node src/lib/backup.js restore <file or snapshot name> <new folder>
//   node src/lib/backup.js drill                      test a restore (temp folder;
//   live data untouched)
//   node src/lib/backup.js restore-live <snapshot name | newest> [--yes] [--with-config]
//                                                     put a snapshot back; the server must be STOPPED
// All but restore-live are safe beside a live server: `create` reads the stores as
// they are on disk (at most 1.5 s behind) and never writes to them.
if (require.main === module) {
  (async () => {
    const [cmd, a, b] = process.argv.slice(2);
    const config = require("../config");
    const resolveArchive = (x) => (x && !/[\\/]/.test(x) && isSnapshotName(x) ? path.join(config.BACKUP_DIR, x) : path.resolve(String(x || "")));
    if (cmd === "list") {
      const snaps = await list(config.BACKUP_DIR);
      console.log(`Backups in ${config.BACKUP_DIR}:`);
      if (!snaps.length) console.log("  (none yet)");
      for (const s of snaps) console.log(`  ${s.name}  ${(s.size / 1024).toFixed(0).padStart(7)} KB  ${new Date(s.createdAt).toISOString()}`);
    } else if (cmd === "create") {
      const snap = await createSnapshot(liveOpts());
      console.log(`Wrote ${snap.path} — ${snap.files} files, ${(snap.size / 1024).toFixed(0)} KB, verified.`);
      for (const w of snap.warnings) console.log(`  warning: ${w}`);
    } else if (cmd === "verify" && a) {
      const r = await verify(resolveArchive(a));
      console.log(r.ok ? `OK — ${r.files} files, ${r.bytes} bytes, made ${r.manifest.createdAt} by Aurora ${r.manifest.version || "?"}` : `FAILED — ${r.error}`);
      if (!r.ok) process.exitCode = 1;
    } else if (cmd === "restore" && a && b) {
      const r = await restore(resolveArchive(a), { into: b });
      console.log(`Unpacked ${r.files} files into ${r.into}.`);
      console.log("Nothing live was touched. To put it back: stop Aurora, rename data to data.before-restore,");
      console.log(`copy ${path.join(r.into, "data")} to a new data folder, start Aurora. (Full steps: top of src/lib/backup.js.)`);
    } else if (cmd === "drill") {
      const r = await drill({ backupDirs: [config.BACKUP_DIR, config.BACKUP_MIRROR_DIR] });
      writeState(config.DATA_DIR, { lastDrill: r, lastDrillOkAt: r.ok ? r.at : readState(config.DATA_DIR).lastDrillOkAt || null });
      console.log(r.ok ? `OK — ${drillSentence(r)}. (${r.files} files unpacked into a temporary folder and removed; live data untouched.)` : `FAILED — ${r.error}`);
      for (const p of r.problems || []) console.log(`  problem: ${p}`);
      if (!r.ok) process.exitCode = 1;
    } else if (cmd === "restore-live" && a) {
      const args = process.argv.slice(3);
      const yes = args.includes("--yes");
      const withConfig = args.includes("--with-config");
      let archive = resolveArchive(a);
      if (a === "newest") {
        const { pick } = await newestGood([config.BACKUP_DIR, config.BACKUP_MIRROR_DIR]);
        if (!pick) throw new Error("there is no snapshot that passes its check");
        archive = pick.path;
      }
      // a running server would write its memory over the restored files
      const up = await new Promise((resolve) => {
        const req = require("http").get({ host: "127.0.0.1", port: config.PORT, path: "/healthz", timeout: 1500 }, (res) => { res.resume(); resolve(true); });
        req.on("timeout", () => { req.destroy(); resolve(false); });
        req.on("error", () => resolve(false));
      });
      if (up) throw new Error(`Aurora is running on port ${config.PORT}. Stop it first (node scripts/keeper.js --stop, or close its window): a running server would save its memory over the restored files.`);
      const sum = await summaryOf(archive);
      if (!sum) throw new Error("that snapshot does not pass its check — nothing was changed");
      console.log(`Snapshot ${path.basename(archive)} holds: ${sum.profiles == null ? "no" : sum.profiles} profile(s), ${sum.historyRows == null ? "no" : sum.historyRows} history row(s), newest change ${sum.newestChangeAt ? new Date(sum.newestChangeAt).toISOString() : "unknown"}.`);
      console.log(`Its data files will REPLACE the ones in ${config.DATA_DIR}${withConfig ? ", and config.json / .env beside server.js" : " (config.json and .env are left alone)"}.`);
      console.log("First a snapshot of the data as it is now is made, so this can be undone.");
      if (!yes) {
        if (!process.stdin.isTTY) throw new Error("not confirmed — run it in a terminal, or add --yes");
        const answer = await new Promise((resolve) => {
          const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
          rl.question('Type "restore" to go ahead: ', (x) => { rl.close(); resolve(x); });
        });
        if (String(answer).trim().toLowerCase() !== "restore") { console.log("Nothing was changed."); return; }
      }
      const r = await restoreLive({ archivePath: archive, dataDir: config.DATA_DIR, backupDir: config.BACKUP_DIR, root: config.HOME, withConfig, version: liveOpts().version });
      console.log(`Restored ${r.restored} data file(s)${r.configRestored ? ` and ${r.configRestored} config file(s)` : ""} from ${r.snapshot}.`);
      console.log(`The state from before is in ${r.preRestore} — restore that one to undo this. Start Aurora now.`);
    } else {
      console.log("usage: node src/lib/backup.js list | create | verify <file> | restore <file> <new folder> | drill | restore-live <snapshot | newest> [--yes] [--with-config]");
      process.exitCode = 1;
    }
  })().catch((e) => {
    console.error(`backup: ${e.message}`);
    process.exit(1);
  });
}
