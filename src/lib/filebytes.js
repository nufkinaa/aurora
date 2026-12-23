// A stretch of a file into an answer, through read buffers that are used again.
//
// fs.createReadStream takes a NEW buffer for every read. That memory lies outside V8's
// heap, but V8 hears of it: every 25 MB or so of film it collects the whole heap to find
// the dead buffers, on several threads, and with a real household's heap (180 MB) that
// costs more than reading and sending together. Here two buffers a viewer take turns: the
// next piece is read while the last one is on its way to the socket.
//
// THE RULE: a buffer is filled again only when the write that carried it has called back,
// which is when the kernel has copied its bytes. Filled sooner, somebody would see another
// piece of film. So nothing may stand between that does not call back in the same way: the
// compression middleware does not (lib/sendfilms.js keeps what it packs away from here).
//
//   send(res, file, { start, end, read, gate, each, tail, onError })
//
//   start, end   the bytes, both included
//   read         how much at a time; two buffers of this size at most are held
//   gate         { dev, limit }: reads of one disk take turns (lib/diskread.js), or null
//   each         (chunk, write) => {}: what goes out for a chunk instead of the chunk as
//                it is (media/packed.js puts pieces of an index in between). What it
//                passes on must be the chunk, a part of it, or a buffer nobody changes.
//   tail         called when the last byte has been handed over; default: res.end()
//   onError      a failed open or read, or a file that ended early (ESHORT). Not called
//                once the answer has closed.
//
// AURORA_FILM_BUFFERS=0 in the server's environment: a new buffer for every read, as before.
"use strict";
const fs = require("fs");
const { turnOf } = require("./diskread");

const AGAIN = process.env.AURORA_FILM_BUFFERS !== "0";

// ---------- the buffers ----------
const KEEP_BYTES = 32 * 1024 * 1024; // free ones held for the next viewer
const IDLE_MS = 60 * 1000;
const free = new Map(); // size -> [Buffer]
let freeBytes = 0;
let made = 0;
let sent = 0;
let lastUse = 0;
let sweeper = null;
const take = (size) => {
  lastUse = Date.now();
  const list = free.get(size);
  if (list && list.length) { freeBytes -= size; return list.pop(); }
  made++;
  return Buffer.allocUnsafeSlow(size);
};
const give = (buf) => {
  const size = buf.length;
  if (!AGAIN || freeBytes + size > KEEP_BYTES) return; // V8's to collect
  let list = free.get(size);
  if (!list) free.set(size, (list = []));
  list.push(buf);
  freeBytes += size;
  if (!sweeper) {
    sweeper = setInterval(() => {
      if (Date.now() - lastUse < IDLE_MS) return;
      free.clear();
      freeBytes = 0;
      clearInterval(sweeper);
      sweeper = null;
    }, IDLE_MS);
    sweeper.unref?.();
  }
};
// 64 KB and the powers of two above it: a stretch of 70 KB does not make a size of its own
const sizeFor = (read, want) => {
  let s = 64 * 1024;
  while (s < read && s < want) s *= 2;
  return Math.min(s, Math.max(read, 64 * 1024));
};

// ---------- sending ----------
const send = (res, file, { start, end, read = 512 * 1024, gate = null, each = null, tail = null, onError }) => {
  if (res.destroyed) return; // (they left already: "close" has been, and will not come again)
  sent++;
  const size = sizeFor(read, end - start + 1);
  const idle = []; // of this viewer's two buffers, those that may be filled
  let mine = 0; // how many it holds
  let pos = start;
  let fd = null;
  let reading = false;
  let over = false;

  const shut = () => {
    if (fd != null && !reading) { const f = fd; fd = null; fs.close(f, () => {}); }
    while (idle.length) give(idle.pop());
  };
  const stop = () => { if (!over) { over = true; res.removeListener("close", stop); } shut(); };
  const fail = (err) => { stop(); onError(err); };

  // n bytes of buf go out; it may be filled again when the last write that carries a part of it has called back
  const hand = (buf, n) => {
    let out = 1; // those writes, and this function itself
    let lost = false;
    const back = (err) => {
      if (err) lost = true;
      if (--out) return;
      if (lost) return stop(); // the connection is gone; the buffer is left to V8
      if (AGAIN) idle.push(buf); else mine--;
      if (over) shut(); else next();
    };
    const write = (piece) => { out++; res.write(piece, back); };
    const chunk = n === buf.length ? buf : buf.subarray(0, n);
    if (each) each(chunk, write); else write(chunk);
    return back;
  };

  const next = () => {
    if (over || reading || fd == null || pos > end) return;
    const buf = idle.pop() || (mine < 2 ? (mine++, take(size)) : null);
    if (!buf) return; // both are on their way: the viewer's pace is the disk's pace
    reading = true;
    const go = (done) => {
      const left = () => { reading = false; idle.push(buf); shut(); };
      if (over) { done?.(); return left(); }
      fs.read(fd, buf, 0, Math.min(size, end - pos + 1), pos, (err, n) => {
        done?.();
        if (over) return left();
        reading = false;
        if (err || !n) { idle.push(buf); return fail(err || Object.assign(new Error("the file is shorter than it was"), { code: "ESHORT" })); }
        pos += n;
        const back = hand(buf, n);
        if (pos > end) {
          if (!over) { stop(); (tail || (() => res.end()))(); }
        } else next();
        back();
      });
    };
    if (gate) turnOf(gate.dev, gate.limit, go); else go(null);
  };

  res.on("close", stop);
  fs.open(file, "r", (err, f) => {
    if (over) { if (!err) fs.close(f, () => {}); return; }
    if (err) return fail(err);
    fd = f;
    next();
  });
};

module.exports = { send, AGAIN, stats: () => ({ made, sent, freeBytes }), _internals: { sizeFor } };
