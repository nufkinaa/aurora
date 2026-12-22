// "Is somebody reading this file right now?" asked by PATH, before anything deletes
// a library file or folder. lib/inuse.js answers: the stream routes stamp the
// LIBRARY ID of every file whose bytes are asked for. This module turns a path (or a
// folder) into those ids.
//
// A file in use is never deleted: a manual delete is refused with MESSAGE (HTTP 409,
// code "streaming"), an automatic one waits for its next round. Pulling it out ends
// somebody's film mid-scene, and on Windows the delete fails half-way on the open
// handle.
const path = require("path");
const inuse = require("./inuse");
const { pathKey: norm } = require("./util");

const MESSAGE = "Someone is playing this right now — try again when they have stopped.";
const FOLDER_MESSAGE = "Someone is playing a file in this folder right now — try again when they have stopped.";

// The library ids stamped inside the window, each with its file's path.
// (The stamps are few: one per file played in the last minutes.)
const recentPaths = (t = Date.now()) => {
  const scanner = require("../media/scanner");
  const out = [];
  const seen = (inuse._internals && inuse._internals.seen) || new Map();
  for (const id of seen.keys()) {
    if (!inuse.streamingNow(id, t)) continue;
    const entry = scanner.resolve(id);
    if (entry && entry.path) out.push({ id, path: entry.path });
  }
  return out;
};

// Is the file at `abs` being read right now?
const fileInUse = (abs, t = Date.now()) => {
  if (!abs) return false;
  const scanner = require("../media/scanner");
  const id = scanner.idForPath(abs) || scanner.idForPath(path.resolve(abs));
  if (id && inuse.streamingNow(id, t)) return true;
  const want = norm(abs);
  return recentPaths(t).some((r) => norm(r.path) === want);
};

// Is any file inside the folder `dir` (at any depth) being read right now?
const folderInUse = (dir, t = Date.now()) => {
  if (!dir) return false;
  const base = norm(dir);
  return recentPaths(t).some((r) => {
    const rel = path.relative(base, norm(r.path));
    return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
};

module.exports = { fileInUse, folderInUse, MESSAGE, FOLDER_MESSAGE };
