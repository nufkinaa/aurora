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
//                     A file that was new then may have been in the middle of being
//                     copied, which does not date its folder: looked at again.
//   patch(prev, { movies, shows, statExts, folders }) -> snapshot
//     prev again, with only the title folders in `folders` read anew, and those
//     that appeared in or left a root. Null: one could not be placed, walk it all.
//     patchSteps: the same, a little at a time (lib/slices.js).
//   keep(prev, snap, folder)
//     what prev knew of a folder and everything in it, put into snap
//   snapshot = {
//     at:    when it was begun
//     dirs:  { [folder]: [[name, kind], ...] }   kind 1 folder, 2 file, 0 other
//     dirAt: { [folder]: mtimeMs }               (folders it could read)
//     files: { [file]: [size, mtimeMs, born] }   (statExts only; born: when this copy was made)
//     sums:  { [folder]: digest }                of its listing and its files' sizes and dates
//     hash:  the digest of all of them (equal: nothing on disk changed)
//     devs:  { [root]: device }                  of the roots that hold anything (lib/libroots.js)
//     unread: [folder]                           there, but the drive did not hand it over
//     calls: { readdir, stat }, reused: folders taken from prev
//   }
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const slices = require("../lib/slices");

const DIR = 1;
const FILE = 2;

// Hidden things are not looked at: a Mac leaves a "._Film.mkv" beside every film it copies to
// a shared disk. ("...And Found.mkv" is a name.)
const visible = (name) => !/^\.(?!\.)/.test(name);
// Folders of the machine's, where a library folder is a whole drive or share.
const MACHINE = /^(\$recycle\.bin|system volume information|lost\+found|#recycle|@recycle|@eadir)$/i;
const isTitle = (name) => !name.startsWith(".") && !MACHINE.test(name);
// An error that says "it is not there" or "not for you"; any other is the drive's.
const GONE = /^(ENOENT|ENOTDIR|EPERM|EACCES)$/;
const FRESH_MS = 10 * 60 * 1000;

const reader = ({ movies = [], shows = [], statExts = [], prev = null, skipUnchanged = false }) => {
  const exts = new Set(statExts.map((e) => String(e).toLowerCase()));
  const dirs = Object.create(null);
  const dirAt = Object.create(null);
  const files = Object.create(null);
  const sums = Object.create(null);
  const calls = { readdir: 0, stat: 0 };
  const roots = new Set([...movies, ...shows]);
  const usable = skipUnchanged && prev && prev.dirs && prev.dirAt && prev.files;
  const out = { at: Date.now(), dirs, dirAt, files, sums, devs: {}, unread: [], exts: [...exts], calls, reused: 0 };

  const statFile = (abs, dir) => {
    calls.stat++;
    try {
      const st = fs.statSync(abs);
      files[abs] = [st.size, st.mtimeMs, Math.floor(st.birthtimeMs)];
    } catch (e) {
      if (!GONE.test(e.code) && !out.unread.includes(dir)) out.unread.push(dir);
    }
  };
  const read = (dir) => {
    if (dirs[dir]) return dirs[dir];
    let entries;
    calls.readdir++;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      if (!GONE.test(e.code)) out.unread.push(dir);
      sums[dir] = "";
      return (dirs[dir] = []);
    }
    const list = entries.filter((e) => visible(e.name)).map((e) => [e.name, e.isDirectory() ? DIR : e.isFile() ? FILE : 0]);
    dirs[dir] = list;
    let at = null;
    calls.stat++;
    try {
      const st = fs.statSync(dir);
      at = st.mtimeMs;
      if (list.length && roots.has(dir)) out.devs[dir] = st.dev;
    } catch {}
    if (at != null) dirAt[dir] = at;
    const before = usable && at != null && prev.dirAt[dir] === at ? prev.dirs[dir] : null;
    const same = !!before && sameList(before, list);
    if (same) out.reused++;
    for (const [name, kind] of list) {
      if (kind !== FILE || !exts.has(path.extname(name).toLowerCase())) continue;
      const abs = path.join(dir, name);
      const known = same ? prev.files[abs] : null;
      if (known && prev.at - known[1] > FRESH_MS) files[abs] = known;
      else statFile(abs, dir);
    }
    sums[dir] = sumOf(dir, list, files);
    return list;
  };
  const deep = (dir) => {
    for (const [name, kind] of read(dir)) if (kind === DIR) deep(path.join(dir, name));
  };
  return { out, read, deep };
};
const titleFolders = (root, list) => list.filter(([name, kind]) => kind === DIR && isTitle(name)).map(([name]) => path.join(root, name));
const finish = (snap) => {
  snap.hash = slices.finish(digestSteps(snap.sums));
  return snap;
};

const walk = ({ movies = [], shows = [], ...opts } = {}) => {
  const { out, read, deep } = reader({ movies, shows, ...opts });
  for (const root of movies) for (const dir of titleFolders(root, read(root))) read(dir);
  for (const root of shows) for (const dir of titleFolders(root, read(root))) deep(dir);
  return finish(out);
};

const keep = (prev, out, dir) => {
  const list = prev.dirs[dir];
  if (!list) return;
  out.dirs[dir] = list;
  if (prev.dirAt[dir] != null) out.dirAt[dir] = prev.dirAt[dir];
  out.sums[dir] = prev.sums[dir];
  out.reused++;
  for (const [name, kind] of list) {
    const abs = path.join(dir, name);
    if (kind === DIR) keep(prev, out, abs); else if (prev.files[abs]) out.files[abs] = prev.files[abs];
  }
};

const patchSteps = function* (prev, { movies = [], shows = [], statExts = [], folders = [] } = {}) {
  const { out, read, deep } = reader({ movies, shows, statExts });
  const wanted = folders.map((f) => path.resolve(f));
  const found = new Set();
  const touched = (dir) => wanted.filter((f) => f === dir || f.startsWith(dir + path.sep)).map((f) => found.add(f)).length > 0;
  for (const [roots, again] of [[movies, read], [shows, deep]]) {
    for (const root of roots) for (const dir of titleFolders(root, read(root))) {
      if (!touched(dir) && prev.dirs[dir]) keep(prev, out, dir); else again(dir);
      yield;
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

module.exports = { walk, patch, patchSteps, keep, finish, visible, isTitle, DIR, FILE };
