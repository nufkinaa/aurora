// Deleting a large file without standing still for it. Linux gives a deleted file's space
// back when the last one who has it open lets go of it, and for a film of 15 GB that is 124
// reads of the disk, one after another: a second and more on a hard disk. So the film is held
// open while its name goes, and let go of off the event loop.
//
//   heldOpen(file, remove)   runs remove(), which deletes `file`, and gives what it gives
//   spaceBack()              → when the space of all of them is free again: who measures the
//                              disk next asks this first
"use strict";
const fs = require("fs");

const closing = new Set();
const heldOpen = (file, remove) => {
  let fd = null;
  if (process.platform !== "win32") { try { fd = fs.openSync(file, "r"); } catch {} }
  try {
    return remove();
  } finally {
    if (fd != null) {
      const p = new Promise((done) => fs.close(fd, done)).then(() => closing.delete(p));
      closing.add(p);
    }
  }
};
const spaceBack = () => Promise.all(closing);

module.exports = { heldOpen, spaceBack };
