// What the library folders hold, as plain data: every folder listing and the size
// and date of every file the index is made from. The scanner builds the index from
// this snapshot without a filesystem call. Runs in a worker thread
// (media/scanworker.js).
//
//   walk({ movies, shows, statExts, prev, skipUnchanged }) -> snapshot
//     movies, shows   the library roots
//     statExts        the file extensions whose size and date are kept
//     prev, skipUnchanged
//                     a folder unchanged since prev keeps its files' sizes and
//                     dates: one stat instead of one per file. The listing is
//                     always read, as some file systems do not date folders. A
//                     file rewritten in place is missed: every few walks are full.
//   patch(prev, { movies, shows, statExts, folders }) -> snapshot
//     prev again, with only the title folders in `folders` read anew, and those
//     that appeared in or left a root. Null: one could not be placed, walk it all.
//     patchSteps: the same, a little at a time (lib/slices.js).
//   snapshot = {
//     dirs:  { [folder]: [[name, kind], ...] }   kind 1 folder, 2 file, 0 other
//     dirAt: { [folder]: mtimeMs }               (folders it could read)
//     files: { [file]: [size, mtimeMs] }         (statExts only)
//     sums:  { [folder]: digest }                of its listing and its files' sizes and dates
//     hash:  the digest of all of them (equal: nothing on disk changed)
//     calls: { readdir, stat }, reused: folders taken from prev
//   }
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const slices = require("../lib/slices");

const DIR = 1;
const FILE = 2;

const reader = ({ statExts = [], prev = null, skipUnchanged = false }) => {
  const exts = new Set(statExts.map((e) => String(e).toLowerCase()));
  const dirs = Object.create(null);
  const dirAt = Object.create(null);
  const files = Object.create(null);
  const sums = Object.create(null);
  const calls = { readdir: 0, stat: 0 };
  const usable = skipUnchanged && prev && prev.dirs && prev.dirAt && prev.files;
  const out = { dirs, dirAt, files, sums, exts: [...exts], calls, reused: 0 };

  const statFile = (abs) => {
    calls.stat++;
    try {
      const st = fs.statSync(abs);
      files[abs] = [st.size, st.mtimeMs];
    } catch {}
  };
  const read = (dir) => {
    if (dirs[dir]) return dirs[dir];
    let entries;
    calls.readdir++;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      sums[dir] = "";
      return (dirs[dir] = []);
    }
    const list = entries.map((e) => [e.name, e.isDirectory() ? DIR : e.isFile() ? FILE : 0]);
    dirs[dir] = list;
    let at = null;
    calls.stat++;
    try { at = fs.statSync(dir).mtimeMs; } catch {}
    if (at != null) dirAt[dir] = at;
    const before = usable && at != null && prev.dirAt[dir] === at ? prev.dirs[dir] : null;
    const same = !!before && sameList(before, list);
    if (same) out.reused++;
    for (const [name, kind] of list) {
      if (kind !== FILE || !exts.has(path.extname(name).toLowerCase())) continue;
      const abs = path.join(dir, name);
      const known = same ? prev.files[abs] : null;
      if (known) files[abs] = known;
      else statFile(abs);
    }
    sums[dir] = sumOf(dir, list, files);
    return list;
  };
  const deep = (dir) => {
    for (const [name, kind] of read(dir)) if (kind === DIR) deep(path.join(dir, name));
  };
  return { out, read, deep };
};
const titleFolders = (root, list) => list.filter(([name, kind]) => kind === DIR && !name.startsWith(".")).map(([name]) => path.join(root, name));
const finish = (snap) => {
  snap.hash = slices.finish(digestSteps(snap.sums));
  return snap;
};

const walk = ({ movies = [], shows = [], ...opts } = {}) => {
  const { out, read, deep } = reader(opts);
  for (const root of movies) for (const dir of titleFolders(root, read(root))) read(dir);
  for (const root of shows) for (const dir of titleFolders(root, read(root))) deep(dir);
  return finish(out);
};

const patchSteps = function* (prev, { movies = [], shows = [], statExts = [], folders = [] } = {}) {
  const { out, read, deep } = reader({ statExts });
  for (const part of ["dirs", "dirAt", "files", "sums"]) Object.assign(out[part], prev[part]);
  const drop = (dir) => {
    for (const [name] of out.dirs[dir] || []) {
      const abs = path.join(dir, name);
      if (out.dirs[abs]) drop(abs);
      delete out.files[abs];
    }
    for (const part of ["dirs", "dirAt", "sums"]) delete out[part][dir];
  };
  const wanted = folders.map((f) => path.resolve(f));
  const found = new Set();
  const touched = (dir) => wanted.filter((f) => f === dir || f.startsWith(dir + path.sep)).map((f) => found.add(f)).length > 0;
  for (const [roots, again] of [[movies, read], [shows, deep]]) {
    for (const root of roots) {
      const before = prev.dirs[root] || [];
      const had = new Set(titleFolders(root, before));
      for (const [name, kind] of before) if (kind !== DIR) delete out.files[path.join(root, name)];
      for (const part of ["dirs", "dirAt", "sums"]) delete out[part][root];
      yield;
      for (const dir of titleFolders(root, read(root))) {
        yield;
        had.delete(dir);
        if (!touched(dir) && prev.dirs[dir] && out.dirs[dir]) { out.reused++; continue; }
        drop(dir);
        again(dir);
      }
      for (const dir of had) drop(dir); // (gone from the root)
    }
  }
  // (a path that is there and under no title folder: written another way than the roots are)
  if (wanted.some((f) => !found.has(f) && fs.existsSync(f))) return null;
  out.hash = yield* digestSteps(out.sums);
  return out;
};
const patch = (...args) => slices.finish(patchSteps(...args));

const sameList = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  return true;
};

// (Folder dates are left out: a folder whose date moved but whose entries did not changes nothing the index shows.)
const sumOf = (dir, list, files) => {
  const h = crypto.createHash("sha1");
  for (const [name, kind] of [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const f = files[path.join(dir, name)];
    h.update(`${name}\u0000${kind}\u0000${f ? `${f[0]} ${f[1]}` : ""}\u0001`);
  }
  return h.digest("base64");
};
const digestSteps = function* (sums) {
  const h = crypto.createHash("sha1");
  for (const dir of Object.keys(sums).sort()) { h.update(`${dir}\u0000${sums[dir]}\u0001`); yield; }
  return h.digest("hex");
};

module.exports = { walk, patch, patchSteps, DIR, FILE };
