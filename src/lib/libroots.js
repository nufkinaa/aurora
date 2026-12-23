// Are the library folders there? An unplugged, sleeping or unmounted drive makes its
// folder unreadable or, on Linux, an EMPTY mount point, and every "does this file
// still exist?" then hears "no". That is not a deleted file, and nothing may be
// thrown away because of it.
//
//   missing()        the configured library folders that cannot be read now
//   under(absPath)   is this path inside one of them?
//
// Whoever prunes records of "gone" files asks under() first and keeps what it cannot
// see. Cached for a few seconds: synchronous stats on a hot path. That they are all
// there for one second only: the file that is asked about has gone a moment ago.
"use strict";
const fs = require("fs");
const path = require("path");
const { pathKey: norm } = require("./util");

const CACHE_MS = 15000;
let cache = { at: 0, list: [] };

const roots = () => {
  const config = require("../config");
  const out = [];
  for (const kind of ["movies", "shows"]) for (const dir of (config.LIBRARIES && config.LIBRARIES[kind]) || []) out.push({ kind, dir });
  return out;
};

// Nothing in it, on another device than when there was: the mount point of a drive that is
// not mounted. (Emptied by its owner, it is on the same one.)
const unmounted = (dir, dev) => {
  const was = require("../media/scanner").rootDev(dir);
  return was !== undefined && was !== dev;
};
const readable = (dir) => {
  // a folder on a network drive: as of lib/drives' last check (never a
  // blocking stat of a mount that may be hung)
  try { const r = require("./drives").rootReadable(dir); if (r !== undefined) return r; } catch {}
  try {
    const st = fs.statSync(dir);
    return st.isDirectory() && (fs.readdirSync(dir).length > 0 || !unmounted(dir, st.dev));
  } catch { return false; }
};

const missing = (now = Date.now()) => {
  if (now - cache.at < (cache.list.length ? CACHE_MS : 1000)) return cache.list;
  cache = { at: now, list: roots().filter((r) => !readable(r.dir)) };
  return cache.list;
};

// PURE: is `abs` inside one of `dirs`?
const isUnder = (abs, dirs) => {
  const a = norm(abs);
  return dirs.some((d) => { const r = norm(d); return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep); });
};
const under = (abs) => {
  const gone = missing();
  return gone.length > 0 && isUnder(abs, gone.map((r) => r.dir));
};

module.exports = { roots, missing, under, isUnder, readable, _reset: () => { cache = { at: 0, list: [] }; } };
