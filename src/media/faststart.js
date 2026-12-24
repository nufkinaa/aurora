// "Faststart", without touching the file: an MP4 whose index (the moov box) sits at
// the END is SERVED as if it sat at the front. A player cannot show a frame without
// the index, and asks three times to find it at the end (1.84 s to the first frame
// on a 180 ms line against 1.32 s).
//
//   on disk     ftyp | (free) | mdat ............ | moov
//   as served   ftyp | moov' | (free) | mdat ............
//
// moov' is the file's own moov with each chunk offset (stco / co64) moved by the
// moov's size. The length is the same, ranges work, nothing is written.
//
// And the NAME of its picture: HEVC in an MP4 is called "hev1" or "hvc1", and Apple's players
// (iPhone, iPad, Safari, AirPlay) show no picture at all for "hev1", which is what nearly every
// HEVC MP4 says. Served, it says "hvc1": four other bytes, the same picture (what ffmpeg's
// "-tag:v hvc1" does to a copy). Only where the index holds what the decoder needs to begin.
// Refused (the file is then served as it is) when anything is not this simple: a
// fragmented file, an index over MAX_MOOV_BYTES, a 32-bit offset that would
// overflow, a box with file offsets this code does not rewrite.
"use strict";
const fs = require("fs");
const filebytes = require("../lib/filebytes");

const MAX_MOOV_BYTES = 48 * 1024 * 1024;
const KEEP = 6; // patched indexes held at once
const IDLE_MS = 15 * 60 * 1000;

const type4 = (buf, at) => buf.toString("latin1", at, at + 4);

// The path down to the sample tables: only these boxes are opened. Others (user
// data, metadata) are carried as they are: some are not even well-formed inside, and
// none of the usual ones hold file offsets.
const CONTAINERS = new Set(["trak", "mdia", "minf", "stbl"]);
// Seen on that path, the file is left alone: boxes that hold absolute file
// offsets this code does not rewrite, and the mark of a fragmented file.
const OFFSET_BOXES = new Set(["saio", "iloc", "tfra", "sidx", "mvex"]);

const NAMES = { hev1: "hvc1", dvhe: "dvh1" };
// Do these boxes of a picture (hvcC) carry its parameter sets? "hvc1" promises that they do.
const hasSets = (buf, from, to) => {
  for (let pos = from; pos + 8 <= to; ) {
    const size = buf.readUInt32BE(pos);
    if (size < 8 || pos + size > to) return false;
    if (type4(buf, pos + 4) === "hvcC") {
      const seen = new Set();
      let at = pos + 8 + 22;
      if (at >= pos + size) return false;
      for (let n = buf[at++]; n > 0 && at + 3 <= pos + size; n--) {
        const kind = buf[at] & 63;
        let units = buf.readUInt16BE(at + 1);
        at += 3;
        if (units) seen.add(kind);
        while (units-- > 0 && at + 2 <= pos + size) at += 2 + buf.readUInt16BE(at);
      }
      return [32, 33, 34].every((k) => seen.has(k)); // VPS, SPS, PPS
    }
    pos += size;
  }
  return false;
};
/** Where in an stsd's payload the picture's name is one Apple does not take, and the name it takes:
 *  { at, name }, or null. */
const renameIn = (buf, from, to) => {
  if (from + 16 > to || buf.readUInt32BE(from + 4) !== 1) return null; // (several kinds in one track: left alone)
  const at = from + 8;
  const size = buf.readUInt32BE(at);
  const name = NAMES[type4(buf, at + 4)];
  // (a picture's entry: 8 bytes of box, 78 of its own, then its boxes)
  return name && at + size <= to && hasSets(buf, at + 86, at + size) ? { at: at + 4, name } : null;
};

// Patch every stco / co64 under `buf[from..to)` by `shift`. Returns false when
// the file must be refused.
const patch = (buf, from, to, shift, depth = 0) => {
  let pos = from;
  while (pos + 8 <= to) {
    let size = buf.readUInt32BE(pos);
    const type = type4(buf, pos + 4);
    let head = 8;
    if (size === 1) {
      if (pos + 16 > to) return false;
      const big = buf.readBigUInt64BE(pos + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      size = Number(big);
      head = 16;
    } else if (size === 0) size = to - pos;
    if (size < head || pos + size > to) return false;
    if (OFFSET_BOXES.has(type)) return false;
    if (type === "stco") {
      const n = buf.readUInt32BE(pos + head + 4);
      if (pos + head + 8 + n * 4 > pos + size) return false;
      for (let i = 0; i < n; i++) {
        const at = pos + head + 8 + i * 4;
        const v = buf.readUInt32BE(at) + shift;
        if (v > 0xffffffff) return false; // would need a 64-bit table: not rewritten here
        buf.writeUInt32BE(v, at);
      }
    } else if (type === "co64") {
      const n = buf.readUInt32BE(pos + head + 4);
      if (pos + head + 8 + n * 8 > pos + size) return false;
      for (let i = 0; i < n; i++) {
        const at = pos + head + 8 + i * 8;
        buf.writeBigUInt64BE(buf.readBigUInt64BE(at) + BigInt(shift), at);
      }
    } else if (type === "stsd") {
      const r = renameIn(buf, pos + head, pos + size);
      if (r) buf.write(r.name, r.at, "latin1");
    } else if (CONTAINERS.has(type) && depth < 8) {
      if (!patch(buf, pos + head, pos + size, shift, depth + 1)) return false;
    }
    pos += size;
  }
  return true;
};

// An index already in front: the name of the picture in it, found with a few small reads.
const MAX_STSD = 64 * 1024;
function* nameInFront(from, to) {
  const h = Buffer.alloc(16);
  const todo = [[from, to]];
  for (let reads = 0; todo.length && reads < 400; ) {
    const [pos, end] = todo.pop();
    if (pos + 8 > end) continue;
    reads++;
    if ((yield { buf: h, len: 16, pos }) < 8) return null;
    const size = h.readUInt32BE(0) || end - pos;
    const type = type4(h, 4);
    if (size < 8 || pos + size > end) return null; // (1, a 64-bit size: no index is that large)
    todo.push([pos + size, end]);
    if (CONTAINERS.has(type)) todo.push([pos + 8, pos + size]);
    else if (type === "stsd" && size <= MAX_STSD) {
      const b = Buffer.alloc(size - 8);
      if ((yield { buf: b, len: b.length, pos: pos + 8 }) !== b.length) return null;
      const r = renameIn(b, 0, b.length);
      if (r) return { at: pos + 8 + r.at, name: r.name };
    }
  }
  return null;
}

// The plan for one file, or null (serve it as it is): a few small reads and one read
// of the index, once per file while it is kept.
//   { size, head, moov (Buffer, patched), moovAt (where it sits on disk) }
// The served layout is [0, head) from disk · moov · disk [head, moovAt).
//   { size, head, name (Buffer) }
// The file as it is, with `name` in place of the bytes from `head` on.
// A generator that yields the reads it needs; `build` does them off the event loop (the
// index is up to 48 MB, seconds on a network disk).
function* steps(fileSize) {
  const h = Buffer.alloc(16);
  let pos = 0;
  const tops = [];
  while (pos + 8 <= fileSize && tops.length < 64) {
    if ((yield { buf: h, len: 16, pos }) < 8) return null;
    let size = h.readUInt32BE(0);
    const type = type4(h, 4);
    if (size === 1) {
      const big = h.readBigUInt64BE(8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(big);
    } else if (size === 0) size = fileSize - pos;
    if (size < 8 || pos + size > fileSize) return null;
    tops.push({ type, at: pos, size });
    pos += size;
  }
  if (pos !== fileSize) return null; // trailing bytes that are not a box
  if (!tops.length || tops[0].type !== "ftyp") return null;
  if (tops.some((b) => b.type === "moof" || b.type === "sidx" || b.type === "mfra")) return null;
  const moovs = tops.filter((b) => b.type === "moov");
  const mdats = tops.filter((b) => b.type === "mdat");
  if (moovs.length !== 1 || !mdats.length) return null;
  const mv = moovs[0];
  // already in front: only the picture's name may be another. Not the LAST box: not the simple case.
  if (mv.at < mdats[0].at) {
    const r = yield* nameInFront(mv.at + 8, mv.at + mv.size);
    return r ? { size: fileSize, head: r.at, name: Buffer.from(r.name, "latin1") } : null;
  }
  if (tops[tops.length - 1] !== mv) return null;
  if (mv.size > MAX_MOOV_BYTES) return null;
  const head = tops[0].size; // the moov goes right after ftyp
  const moov = Buffer.alloc(mv.size);
  if ((yield { buf: moov, len: mv.size, pos: mv.at }) !== mv.size) return null;
  if (type4(moov, 4) !== "moov") return null;
  if (!patch(moov, 8, moov.length, mv.size)) return null;
  return { size: fileSize, head, moov, moovAt: mv.at };
}
const build = async (filePath, fileSize) => {
  let fh = null;
  try {
    fh = await fs.promises.open(filePath, "r");
    const it = steps(fileSize);
    let r = it.next();
    while (!r.done) r = it.next((await fh.read(r.value.buf, 0, r.value.len, r.value.pos)).bytesRead);
    return r.value;
  } catch (e) {
    if (e instanceof RangeError) return null; // (a table that points outside itself)
    throw e;
  } finally {
    if (fh) { try { await fh.close(); } catch {} }
  }
};

// ---------- the few that are kept ----------
const plans = new Map(); // `${path}:${mtimeMs}:${size}` -> { plan | null, at }
// A plan already kept is answered at once; a file being looked at is looked at once. Rejects when the file could
// not be read this time: "as it is on disk" would be other bytes under the same address, for
// a player in the middle of the film.
const building = new Map(); // key -> Promise<plan|null>
const planFor = async (filePath, stat) => {
  if (!/\.(mp4|m4v|mov)$/i.test(filePath)) return null;
  const key = `${filePath}:${Math.floor(stat.mtimeMs)}:${stat.size}`;
  const hit = plans.get(key);
  if (hit) {
    hit.at = Date.now();
    return hit.plan;
  }
  if (!building.has(key)) {
    building.set(key, build(filePath, stat.size).then((plan) => {
      plans.set(key, { plan, at: Date.now() });
      // the oldest patched indexes go first; a "no" costs nothing to keep
      const held = [...plans].filter(([, v]) => v.plan && v.plan.moov).sort((a, b) => a[1].at - b[1].at);
      while (held.length > KEEP) plans.delete(held.shift()[0]);
      if (plans.size > 500) for (const [k, v] of plans) if (!v.plan || !v.plan.moov) plans.delete(k);
      return plan;
    }).finally(() => building.delete(key)));
  }
  return building.get(key);
};
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of plans) if (v.plan && v.plan.moov && now - v.at > IDLE_MS) plans.delete(k);
}, 60000).unref?.();

// The pieces that make up served bytes [start, end] (inclusive) of a plan:
// [{ buf, from, to }] (a slice of the patched index) or
// [{ file: true, from, to }] (bytes of the file on disk, inclusive). PURE.
const pieces = (plan, start, end) => {
  const out = [];
  const put = plan.moov || plan.name;
  const M = put.length;
  const moved = plan.moov ? M : 0; // (a name takes the place of the old one)
  const add = (a, b, make) => { if (a <= b) out.push(make(a, b)); };
  // [0, head): the file's own start
  add(Math.max(start, 0), Math.min(end, plan.head - 1), (a, b) => ({ file: true, from: a, to: b }));
  // [head, head + M): the patched index
  add(Math.max(start, plan.head), Math.min(end, plan.head + M - 1), (a, b) => ({ buf: put, from: a - plan.head, to: b - plan.head }));
  // [head + M, size): the rest of the file; with an index put in front, from `head` up to where it was
  add(Math.max(start, plan.head + M), Math.min(end, plan.size - 1), (a, b) => ({ file: true, from: a - moved, to: b - moved }));
  return out;
};

// Write served bytes [start, end] of a plan to `res`, in order; honours
// back-pressure and a client that goes away. `onError`: a read failed, or the file became
// shorter. `reading`: { read, gate } for lib/filebytes.js.
const pipe = (filePath, plan, start, end, res, onError, reading = {}) => {
  const list = pieces(plan, start, end);
  let closed = false;
  res.on("close", () => { closed = true; });
  const next = () => {
    if (closed) return;
    const p = list.shift();
    if (!p) return res.end();
    if (p.buf) {
      const ok = res.write(p.buf.subarray(p.from, p.to + 1));
      return ok ? next() : res.once("drain", next);
    }
    filebytes.send(res, filePath, { start: p.from, end: p.to, ...reading, tail: next, onError });
  };
  next();
};

module.exports = { planFor, pieces, pipe, _internals: { build, plans, KEEP } };
