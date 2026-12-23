// A file's date, from the library walk when there is one (media/scanwalk.js), from
// the disk otherwise. The subtitle passes key what they know on file dates, and the
// scanner asks them about every track while it builds the index: thousands of
// blocking stats. While it builds, the dates come from the walk's snapshot:
//
//   within(lookup, fn)   run fn with `lookup(path)` answering first:
//                        { size, mtimeMs } | null (known not to exist) |
//                        undefined (the walk did not look: ask the disk)
//                        (of a drive that is away the last walk answers at any time: a
//                        look at a share that hangs never comes back)
//   mtimeMs(path)        the date, or null when the file is not there
"use strict";
const fs = require("fs");
const libroots = require("./libroots");
const scannerLib = require("./lazy")(require, "../media/scanner");

let active = null;

const within = (lookup, fn) => {
  const before = active;
  active = typeof lookup === "function" ? lookup : null;
  try {
    return fn();
  } finally {
    active = before;
  }
};

const mtimeMs = (p) => {
  if (active) {
    const hit = active(p);
    if (hit !== undefined) return hit ? hit.mtimeMs : null;
  }
  if (libroots.under(p)) {
    const f = scannerLib().walkedStat(p);
    return f && f.mtimeMs;
  }
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return null;
  }
};

module.exports = { within, mtimeMs, active: () => !!active };
