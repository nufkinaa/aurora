// An answer without a line: a Writable that behaves as a socket does, for the code that
// sends a film's bytes. It has COPIED what it was given by the time a write calls back
// (the kernel does the same); a PassThrough hands the very buffer on, which the sender
// (src/lib/filebytes.js) by then fills again. "data" says what came; `slowMs` a write.
"use strict";
const { Writable } = require("stream");

class Sink extends Writable {
  constructor({ highWaterMark = 16384, slowMs = 0, never = false } = {}) {
    super({ highWaterMark });
    this.slowMs = slowMs;
    this.never = never; // nobody reads: the first write never calls back
    this.got = [];
  }
  _write(chunk, enc, cb) {
    const copy = Buffer.from(chunk);
    this.got.push(copy);
    this.emit("data", copy);
    if (this.never) return;
    if (this.slowMs) setTimeout(cb, this.slowMs); else setImmediate(cb);
  }
  bytes() { return Buffer.concat(this.got); }
}
module.exports = { Sink };
