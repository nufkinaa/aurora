// What the library folders hold: every folder listing and the size and date of every file the index
// is made from, read in one pass, as plain data. The scanner then builds the index from this
// snapshot without a filesystem call. It runs in a worker thread (media/scanworker.js), so the event
// loop keeps serving while the disk is read; `patch` is the quick way for one title that changed.
//
//   walk({ movies, shows, statExts, prev, skipUnchanged }) -> snapshot
//     movies, shows   the library roots
//     statExts        the file extensions whose size and date are kept (videos, extras, subtitles)
//     prev, skipUnchanged
//                     a folder whose date has not moved since prev and that lists exactly the same
//                     entries keeps its files' sizes and dates from prev: one stat for the folder
//                     instead of one per file. The listing itself is always read, so a file system
//                     that does not date folders (FAT) still shows a new file at once. What it cannot
//                     see is a file rewritten in place under the same name: every few walks are full.
//
//   patch(prev, { movies, shows, statExts, folders }) -> snapshot
//     prev again, with only the title folders in `folders` (any path inside one will do) read anew,
//     and those that appeared in or left a root since. A film landed: one folder, not the library.
//     Null: one of `folders` could not be placed, walk it all.
//
//   snapshot = {
//     dirs:  { [folder]: [[name, kind], ...] }   kind 1 folder, 2 file, 0 other
//     dirAt: { [folder]: mtimeMs }               (folders it could read)
//     files: { [file]: [size, mtimeMs] }         (statExts only)
//     sums:  { [folder]: digest }                of its listing and its files' sizes and dates
//     hash:  the digest of all of them (equal: nothing on disk changed)
//     calls: { readdir, stat }, reused: folders taken from prev
//   }
// Which folders are read is exactly what the scanner reads: each root; under a films root every
// folder one level down (hidden ones skipped); under a shows root every folder at any depth.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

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
  snap.hash = digest(snap.sums);
  return snap;
};

const walk = ({ movies = [], shows = [], ...opts } = {}) => {
  const { out, read, deep } = reader(opts);
  for (const root of movies) for (const dir of titleFolders(root, read(root))) read(dir);
  for (const root of shows) for (const dir of titleFolders(root, read(root))) deep(dir);
  return finish(out);
};

const patch = (prev, { movies = [], shows = [], statExts = [], folders = [] } = {}) => {
  const { out, read, deep } = reader({ statExts });
  const wanted = folders.map((f) => path.resolve(f));
  const found = new Set();
  const touched = (dir) => wanted.filter((f) => f === dir || f.startsWith(dir + path.sep)).map((f) => found.add(f)).length > 0;
  const keep = (dir) => {
    const list = prev.dirs[dir];
    out.dirs[dir] = list;
    if (prev.dirAt[dir] != null) out.dirAt[dir] = prev.dirAt[dir];
    out.sums[dir] = prev.sums[dir];
    out.reused++;
    for (const [name, kind] of list) {
      const abs = path.join(dir, name);
      if (kind === DIR) { if (prev.dirs[abs]) keep(abs); } else if (prev.files[abs]) out.files[abs] = prev.files[abs];
    }
  };
  for (const root of movies) for (const dir of titleFolders(root, read(root))) if (!touched(dir) && prev.dirs[dir]) keep(dir); else read(dir);
  for (const root of shows) for (const dir of titleFolders(root, read(root))) if (!touched(dir) && prev.dirs[dir]) keep(dir); else deep(dir);
  // (a path that is there and under no title folder: written another way than the roots are)
  return wanted.some((f) => !found.has(f) && fs.existsSync(f)) ? null : finish(out);
};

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
const digest = (sums) => {
  const h = crypto.createHash("sha1");
  for (const dir of Object.keys(sums).sort()) h.update(`${dir}\u0000${sums[dir]}\u0001`);
  return h.digest("hex");
};

module.exports = { walk, patch, DIR, FILE };
