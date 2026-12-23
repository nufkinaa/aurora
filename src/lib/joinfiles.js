// Files that follow one another made one file: the keyframe groups of a piece of a film
// (media/jit.js). The first one GROWS by the others, so its own bytes are neither read nor
// written again; and what is read goes through a buffer that is used again, because V8
// collects its whole heap for every 25 MB or so of new ones, which cost more than the copying.
//
//   join(files, part) -> the name of the file that now holds everything: files[0], or `part`
//                        when files[0] could not be written to
//
// The others are left where they are. When it fails, files[0] is as long as it was, and there
// is no `part`.
"use strict";
const fs = require("fs");

// Somebody waits for the piece, and every read and write is a turn through the thread pool.
const STEP = 4 * 1024 * 1024;
let spare = null; // (the one that is used again; joins at the same moment make their own)

// Held open by another program (Windows: a scanner, a backup).
const HELD = ["EPERM", "EBUSY", "EACCES"];
const held = (e) => HELD.includes(e && e.code);
const HELD_TRIES = 2; // 120 ms in all: copying everything, as below, takes no longer

// `size`: what `first` holds by itself. A second try writes the same bytes to the same place.
const grow = async (first, size, more) => {
  const out = await fs.promises.open(first, "r+");
  const buf = spare || Buffer.allocUnsafeSlow(STEP);
  spare = null;
  try {
    let at = size;
    for (const file of more) {
      const from = await fs.promises.open(file, "r");
      try {
        for (let p = 0; ;) {
          const { bytesRead } = await from.read(buf, 0, STEP, p);
          if (!bytesRead) break;
          p += bytesRead;
          // (on a disk that is just full write() may take a part and say nothing)
          for (let w = 0; w < bytesRead;) {
            const { bytesWritten } = await out.write(buf, w, bytesRead - w, at);
            w += bytesWritten;
            at += bytesWritten;
          }
        }
      } finally { await from.close(); }
    }
  } catch (e) {
    await out.truncate(size).catch(() => {});
    throw e;
  } finally {
    spare = buf;
    await out.close();
  }
};

const join = async (files, part) => {
  const { size } = await fs.promises.stat(files[0]);
  for (let n = 0; ; n++) {
    try {
      await grow(files[0], size, files.slice(1));
      return files[0];
    } catch (e) {
      if (!held(e)) throw e;
      if (n >= HELD_TRIES) break;
      await new Promise((r) => setTimeout(r, 40 * (n + 1)));
    }
  }
  // it may be read, only not written to: all of them into a new file
  const out = await fs.promises.open(part, "w");
  try {
    for (const f of files) {
      const bytes = await fs.promises.readFile(f);
      await out.appendFile(f === files[0] ? bytes.subarray(0, size) : bytes);
    }
  } catch (e) {
    await out.close();
    await fs.promises.unlink(part).catch(() => {});
    throw e;
  }
  await out.close();
  return part;
};

module.exports = { join, held };
