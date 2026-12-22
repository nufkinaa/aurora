// Reading a library file for a viewer, the way a spinning disk likes it.
// fs.createReadStream reads 64 KB at a time, so five viewers of one hard disk keep
// its head moving between five places.
//
// Here every read is bigger, and reads from ONE spinning disk take turns: at most a
// few at once, the rest in order of arrival. Each stream has at most one read
// outstanding, so the queue is round robin between the viewers. Disks are told apart
// by lib/disktype.js diskKey, else by the file's device number.
//
//   createReadStream(file, { start, end, highWaterMark, limit, dev })
//
// is a drop-in for the fs one for what the stream route uses: a byte range, "error"
// on a failed open or read, destroy() closes the file.
"use strict";
const fs = require("fs");
const { Readable } = require("stream");

const READ_BYTES = 1024 * 1024;
const PER_DISK = 2;

// device -> { busy, queue }
const gates = new Map();
const gateFor = (dev) => {
  let g = gates.get(dev);
  if (!g) gates.set(dev, (g = { busy: 0, queue: [], reads: 0, waits: 0 }));
  return g;
};
const acquire = (g, limit) => new Promise((resolve) => {
  if (g.busy < limit) { g.busy++; return resolve(); }
  g.waits++;
  g.queue.push(resolve);
});
const releaseGate = (g) => {
  const next = g.queue.shift();
  if (next) next(); // the slot passes straight to the next reader in line
  else g.busy--;
};

class DiskReadStream extends Readable {
  constructor(file, { start = 0, end = Infinity, highWaterMark = READ_BYTES, limit = PER_DISK, dev = null, fd = null } = {}) {
    // the stream's own buffer holds one read: the socket's backpressure
    // reaches the disk after at most one chunk in hand
    super({ highWaterMark });
    this.file = file;
    this.pos = start;
    this.end = end; // inclusive, as in fs.createReadStream
    this.chunk = highWaterMark;
    this.limit = Math.max(1, limit | 0);
    this.dev = dev;
    this.fd = fd;
    this.bytesRead = 0;
  }

  _construct(cb) {
    if (this.fd != null) return cb();
    fs.open(this.file, "r", (err, fd) => {
      if (err) return cb(err);
      this.fd = fd;
      if (this.dev != null) return cb();
      fs.fstat(fd, (e, st) => {
        this.dev = e ? "?" : st.dev;
        cb();
      });
    });
  }

  _read() {
    const left = this.end - this.pos + 1;
    if (left <= 0) return this.push(null);
    const len = Math.min(this.chunk, left);
    const g = gateFor(this.dev);
    acquire(g, this.limit).then(() => {
      if (this.destroyed || this.fd == null) return releaseGate(g);
      g.reads++;
      const buf = Buffer.allocUnsafe(len);
      fs.read(this.fd, buf, 0, len, this.pos, (err, n) => {
        releaseGate(g);
        if (err) return this.destroy(err);
        if (!n) return this.push(null); // the file is shorter than it was
        this.pos += n;
        this.bytesRead += n;
        this.push(n < len ? buf.subarray(0, n) : buf);
      });
    });
  }

  _destroy(err, cb) {
    const fd = this.fd;
    this.fd = null;
    if (fd == null) return cb(err);
    fs.close(fd, () => cb(err));
  }
}

const createReadStream = (file, opts) => new DiskReadStream(file, opts);

// How a disk is read, by its kind (lib/disktype.js), from measurements:
//   hdd      1 MB reads, 2 at once per disk: 13 → 45 viewers at 12 Mbit/s on a
//            7,200 rpm disk
//   ssd      plain fs.createReadStream (null): turns cost throughput on an NVMe disk
//            (1.5–2.2 GB/s against 3.1–3.4), and 1 MB reads made starts slower
//   network, unknown   the middle: 512 KB reads, 4 at once per disk
const POLICY = {
  hdd: { read: READ_BYTES, limit: PER_DISK },
  ssd: null,
  network: { read: 512 * 1024, limit: 4 },
  unknown: { read: 512 * 1024, limit: 4 },
};
const policyFor = (kind) => (kind in POLICY ? POLICY[kind] : POLICY.unknown);
const limitFor = (kind) => { const p = policyFor(kind); return p ? p.limit : null; };

// For the admin page / tests: per disk, reads in flight, waiting, and totals.
const stats = () => {
  const out = {};
  for (const [dev, g] of gates) out[String(dev)] = { busy: g.busy, waiting: g.queue.length, reads: g.reads, waits: g.waits };
  return out;
};

module.exports = { createReadStream, stats, policyFor, limitFor };
