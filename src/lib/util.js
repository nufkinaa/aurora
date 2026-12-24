// Small pure helpers used all over the server.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const pad2 = (n) => String(n || 0).padStart(2, "0");
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
// "21:05", the machine's clock
const clockOf = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
// "2026-12-22": the household's day, whatever the time zone
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const GB = 1024 ** 3;
const fmtGb = (b) => (b >= 100 * GB ? `${Math.round(b / GB)} GB` : b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1024 ** 2))} MB`);
// The p-th percentile of a list, or null.
const pct = (arr, p) => {
  if (!arr || !arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

// A JSON file's content, or null.
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
// When a file last changed (ms), 0 when it is not there.
const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
// How long ago `t` was (ms). Never (Infinity) without one, and for a time more than an
// hour ahead: it was written while the clock was wrong, and waiting for it to come
// could take months.
const since = (t, now = Date.now()) => (t && t < now + 3600e3 ? now - t : Infinity);
const isRoot = () => !!process.getuid && process.getuid() === 0;
// A folder of the server's, with those above it. Made by a command run with sudo, they belong
// to whoever has the folder they are in: in one of root's the server's own user could write nothing.
const makeDir = (dir) => {
  const first = fs.mkdirSync(dir, { recursive: true }); // (undefined: it was there)
  if (!first || !isRoot()) return;
  try {
    const { uid, gid } = fs.statSync(path.dirname(first));
    const long = path.toNamespacedPath; // (as Windows gives `first` back)
    for (let d = path.resolve(dir); long(d).length >= long(first).length; d = path.dirname(d)) fs.chownSync(d, uid, gid);
  } catch {}
};
const md5 = (text) => crypto.createHash("md5").update(text).digest("hex");
const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };
// Reads of an open file, as the readers of a film's index ask for them (a short read leaves zeros).
const rangeReader = (fh) => async (start, len) => {
  const b = Buffer.alloc(len);
  await fh.read(b, 0, len, start);
  return b;
};
// Paths compare the way the file system does: case-blind on Windows.
const pathKey = (p) => {
  const r = path.resolve(String(p || ""));
  return process.platform === "win32" ? r.toLowerCase() : r;
};

// Names compare by their words: lower case, a-z and digits, single spaces.
const wordsOf = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// …by the letters of every alphabet: a-z alone folds every Hebrew title to "", and so to each other.
const allWordsOf = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// wordsOf, with apostrophes dropped first (don't -> dont, not "don t"): titles.
const titleKey = (s) => wordsOf(String(s || "").replace(/['’]/g, ""));
// A name to file something under. One without any Latin letter (a Hebrew folder) goes by
// its own letters and vowel signs: by a-z and digits all of those would be the same empty name.
const nameKey = (s, gap = "") => {
  const t = String(s || "").toLowerCase();
  return t.replace(/[a-z]/.test(t) ? /[^a-z0-9]+/g : /[^\p{L}\p{M}\p{N}]+/gu, gap).trim();
};
// A library folder and a title are the same thing with or without "(2005)": a show
// folder made by hand often lacks it, and an episode must not start a second copy.
const folderKey = (name) => nameKey(String(name || "").replace(/\s*\((?:19|20)\d{2}\)\s*$/, ""));
// ...but "Dune (2021)" is not the folder of the Dune of 1984 (a year apart is one title dated twice).
const isFolderOf = (name, title, year) => {
  if (folderKey(name) !== folderKey(title)) return false;
  const own = /\(((?:19|20)\d{2})\)\s*$/.exec(String(name));
  const y = parseInt(year, 10);
  return !own || !y || Math.abs(Number(own[1]) - y) <= 1;
};
// Lower case, in the letters a plain keyboard has: "Shōgun" -> "shogun", "Æon Flux" -> "aeon flux".
// (By a-z alone the first is "sh gun", and no folder is called that.)
const LETTERS = { æ: "ae", œ: "oe", ø: "o", ł: "l", ß: "ss" };
const plainLetters = (s) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[æœøłß]/g, (c) => LETTERS[c]);
// A string from a client: no control characters, at most n long.
const tidy = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]/g, "").slice(0, n);

// A device's build or model, as an app says it: plain letters only.
const deviceWord = (v, n) => String(v == null ? "" : v).replace(/[^\w .·()+-]/g, "").slice(0, n);
// A library title for a list: without its episodes, which are three quarters
// of the answer and only read from /api/item/:id (episodeCount stays).
const listEntry = (i) => {
  if (!i || !i.seasons) return i;
  const { seasons, ...rest } = i;
  return rest;
};

// `defaults` with the numbers `raw` (a config.json object) overrides; anything
// that is not a non-negative number is ignored.
const numbersOver = (defaults, raw) => {
  const out = { ...defaults };
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(defaults)) {
      const v = raw[k];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
    }
  }
  return out;
};
// A stable 0..1 per (seed, id): FNV-1a + a mulberry step.
const rand01 = (seed, id) => {
  let h = 2166136261;
  const str = `${seed}|${id}`;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let t = (h + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

module.exports = {
  plainLetters,
  pad2, plural, clockOf, dayKey, fmtGb, pct,
  readJson, mtimeOf, since, md5, sleepSync, pathKey, isRoot, makeDir,
  wordsOf, allWordsOf, titleKey, folderKey, isFolderOf, tidy, deviceWord, listEntry,
  numbersOver, rand01, nameKey, rangeReader,
};
