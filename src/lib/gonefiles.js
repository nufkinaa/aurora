// Forgetting files that are gone. The subtitle stores keep an entry per file path,
// and a library whose titles are replaced leaves its entries behind (more than half
// of 26,000 on one server). Once a day each path is looked for, off the loop; a file
// missing for KEEP_MS is forgotten. A library folder that cannot be read, or seems
// empty, says nothing about its files (lib/libroots.js).
"use strict";
const fs = require("fs");

const KEEP_MS = 14 * 24 * 3600 * 1000;
const AT_ONCE = 8;

// entries: a store's map; fileOf(key, entry) -> the path an entry is about.
// -> { gone: how many are missing, forgotten: [keys], changed: [keys] }; entries are
// marked (`gone`: since when) and deleted in place.
const sweep = async (entries, fileOf, { now = Date.now(), stat = fs.promises.stat, roots = require("./libroots") } = {}) => {
  const keys = Object.keys(entries);
  // A drive that does not answer is not asked: each question would wait for ever, on one
  // of the few threads that read files for everybody.
  const missing = () => roots.missing().map((r) => r.dir);
  const away = missing();
  const seen = new Map(); // key -> is it there? (undefined: cannot say)
  let i = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (i < keys.length) {
      const k = keys[i++];
      const file = entries[k] && fileOf(k, entries[k]);
      if (!file || (away.length && roots.isUnder(file, away))) continue;
      try { await stat(file); seen.set(k, true); } catch (e) { if (e && (e.code === "ENOENT" || e.code === "ENOTDIR")) seen.set(k, false); }
    }
  }));
  const out = { gone: 0, forgotten: [], changed: [] };
  const all = roots.roots().map((r) => r.dir);
  const live = all.filter((dir) => [...seen].some(([k, there]) => there && roots.isUnder(fileOf(k, entries[k] || {}) || "", [dir])));
  const silent = [...away, ...missing(), ...all.filter((dir) => !live.includes(dir))];
  for (const [k, there] of seen) {
    const e = entries[k];
    if (!e) continue;
    if (there) { if (e.gone) { delete e.gone; out.changed.push(k); } continue; }
    if (silent.length && roots.isUnder(fileOf(k, e), silent)) continue;
    out.gone++;
    if (!e.gone) { e.gone = now; out.changed.push(k); } else if (now - e.gone >= KEEP_MS) { delete entries[k]; out.forgotten.push(k); out.changed.push(k); }
  }
  return out;
};

// The daily round: both subtitle stores.
const daily = async () => {
  const words = [];
  for (const [what, lib, fileOf] of [
    ["timing", "../media/subaudio", (k) => (k.startsWith("file:") ? k.slice(5) : k.slice(4, k.lastIndexOf("#")))],
    ["language", "../media/sublang", (k) => (k.startsWith("sync:") ? k.slice(5) : k)],
  ]) {
    const { store } = require(lib)._internals;
    const r = await sweep(store.data, fileOf);
    if (r.changed.length) store.save({ within: 30 * 1000, keys: r.changed });
    if (r.forgotten.length) words.push(`${r.forgotten.length} ${what}`);
  }
  return words.length ? `forgot ${words.join(" and ")} entries of files that are gone` : null;
};

module.exports = { sweep, daily, KEEP_MS };
