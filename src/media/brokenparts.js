// Which parts of a film's file are broken? A piece that was never written is a stretch of
// zeros: the picture freezes there, and nobody knows before somebody watches it. A film has no
// such stretch of its own (79 whole files read to the last byte: one of 5 KB, and that was
// padding), apart from the padding of its container (mkv Void, mp4 free, avi JUNK), which is
// not counted. The same for a file that ends before its own index says it does, and for places
// the disk cannot read any more.
//
// Not the whole file is read: 4 KB every STRIDE, and only where those are zeros the stretch
// itself, to its first and last byte. A film of 4 GB is 4,000 small reads.
//
// Reading is `read(start, length) -> Promise<Buffer>`, as in mkvindex.js; how fast and in
// which process is the caller's (filecheck-child.js).
"use strict";
const { parseMkvIndex, ebml } = require("./mkvindex");
const { parseMp4Index, boxes } = require("./mp4index");

const KB = 1024;
const MB = 1024 * KB;
const LOOK = 4 * KB;
const CHUNK = 256 * KB;
const LEAST = 64 * KB; // a shorter stretch, or a shorter end, is no lost piece
const MOST_UNREADABLE = 12; // (each may take the disk half a minute)

// A film is cut into one to two thousand pieces when it is shared: at a four-thousandth of it
// no whole piece lies between two looks.
const strideOf = (size) => Math.min(2 * MB, Math.max(256 * KB, Math.ceil(size / 4000 / LOOK) * LOOK));

const NOUGHT = Buffer.alloc(CHUNK);
const isZero = (b) => b.equals(NOUGHT.subarray(0, b.length));
const firstByte = (b) => {
  for (let i = 0; i < b.length; i += LOOK) {
    if (isZero(b.subarray(i, i + LOOK))) continue;
    while (b[i] === 0) i++;
    return i;
  }
  return -1;
};
const lastByte = (b) => {
  for (let end = b.length; end > 0; end -= LOOK) {
    if (isZero(b.subarray(Math.max(0, end - LOOK), end))) continue;
    let i = end - 1;
    while (b[i] === 0) i--;
    return i;
  }
  return -1;
};

// ---------- what the file says about itself ----------
// { end: where it says it ends (0: it does not say), free: [[from, to]] of an MP4, index }
const about = async (read, size) => {
  const head = await read(0, Math.min(64, size));
  if (head.length >= 12 && head.readUInt32BE(0) === ebml.EBML_HEADER) {
    const own = ebml.readVint(head, 4, false);
    const at = own ? 4 + own.length + own.value : size;
    const seg = at + 12 <= size ? await read(at, 12) : Buffer.alloc(0);
    const len = seg.length === 12 && seg.readUInt32BE(0) === ebml.SEGMENT ? ebml.readVint(seg, 4, false) : null;
    // (all ones: written live, its length was never put in)
    const known = len && len.value < 2 ** (7 * len.length) - 1;
    return { end: known ? at + 4 + len.length + len.value : 0, free: [], index: await parseMkvIndex(read, size) };
  }
  if (head.length >= 12 && boxes.type4(head, 4) === "ftyp") {
    const tops = (await boxes.topBoxes(read, size)).filter((b) => /^[a-zA-Z0-9 ]{4}$/.test(b.type));
    const last = tops[tops.length - 1];
    const has = (type) => tops.some((b) => b.type === type);
    // (without its two large boxes the list stopped at a hole, and says nothing about the end;
    // only a film that was cut off inside its pictures has the one and not the other)
    const known = has("mdat") && (has("moov") || last.at + last.size > size);
    return {
      end: known ? last.at + last.size : 0,
      free: tops.filter((b) => /^(free|skip)$/.test(b.type)).map((b) => [b.at, b.at + b.size]),
      index: await parseMp4Index(read, size),
    };
  }
  return { end: 0, free: [], index: null };
};

// Is this stretch the inside of an element that is there to be empty? Its name and its length
// stand right before it (or its length ends in the first of the zeros), and it ends with it.
const isPadding = async (read, from, to) => {
  const at = Math.max(0, from - 16);
  const b = await read(at, from - at + 16);
  const ends = (stop) => Math.abs(stop - to) <= 8;
  for (let i = from - at - 1; i >= 0; i--) {
    if (b[i] === 0xec) {
      const len = ebml.readVint(b, i + 1, false);
      if (len && ends(at + i + 1 + len.length + len.value)) return true;
    }
    const name = boxes.type4(b, i);
    if (/^(free|skip)$/.test(name) && i >= 4) {
      const n = b.readUInt32BE(i - 4);
      if (ends(at + i - 4 + (n === 1 ? Number(b.readBigUInt64BE(i + 4)) : n))) return true;
    }
    if (name === "JUNK" && ends(at + i + 8 + b.readUInt32LE(i + 4))) return true;
  }
  return false;
};

// ---------- the look through it ----------
/**
 * @param read    (start, length) -> Promise<Buffer>
 * @param from    begin here: an earlier look was stopped there, `found` is what it had
 * @param onAt    (at, found) after every look
 * @returns { runs: [[from, to]], short: bytes missing at the end, places: [[sec, sec]], lost: sec missing at the end, starts }
 */
const lookThrough = async (read, size, { from = 0, found = [], duration = 0, onAt = () => {} } = {}) => {
  const runs = found.map((r) => [...r]);
  const said = await about(read, size).catch(() => ({ end: 0, free: [], index: null }));
  // (an index that names places behind the end of the file)
  const far = said.index ? said.index.cues[said.index.cues.length - 1].offset : 0;
  if (far >= size) said.end = Math.max(said.end, far + LEAST);
  // What stands behind the film's own end is no film.
  const whole = said.end < size && said.end > size * 0.9 ? said.end : size;
  const stride = strideOf(size);

  const stretch = async (at) => {
    const floor = runs.length ? runs[runs.length - 1][1] : 0;
    let start = at;
    while (start > floor) {
      const b = await read(Math.max(floor, start - CHUNK), Math.min(CHUNK, start - floor));
      const k = lastByte(b);
      start -= k < 0 ? b.length : b.length - 1 - k;
      if (k >= 0) break;
    }
    let end = at;
    while (end < size) {
      const b = await read(end, Math.min(CHUNK, size - end));
      const k = firstByte(b);
      end += k < 0 ? b.length : k;
      if (k >= 0) break;
    }
    return [start, end];
  };
  const add = (a, b) => {
    const last = runs[runs.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else runs.push([a, b]);
  };

  let unreadable = 0;
  let since = 0; // unreadable places since the last one that could be read
  for (let at = from; at < whole;) {
    let next = at + stride;
    try {
      const b = await read(at, Math.min(LOOK, size - at));
      since = 0;
      if (isZero(b)) {
        const [a, z] = await stretch(at);
        if (z - a >= LEAST && !said.free.some(([f, t]) => a >= f && z <= t) && !(await isPadding(read, a, z))) add(a, z);
        next = Math.max(next, Math.floor(z / stride) * stride);
      }
    } catch {
      add(at, Math.min(next, size));
      since++;
      if (++unreadable >= MOST_UNREADABLE) break;
    }
    // (the last piece is a short one: the end is looked at too)
    at = next >= whole && at < whole - LOOK ? whole - LOOK : next;
    onAt(at, runs);
  }
  // Nothing after it could be read either: that is a drive that has gone, not a damaged film.
  if (since) throw new Error("the file could not be read to its end");

  const short = said.end - size >= LEAST ? said.end - size : 0;
  return { runs, short, ...times(said, size, runs, short, duration) };
};

// ---------- where that is in the film ----------
// From each stretch's first byte to the next keyframe after it: only there the picture is back.
// Without a readable index: by its share of the file.
const times = ({ index, end }, size, runs, short, duration) => {
  const length = index ? index.durationSec : duration;
  const all = end || size;
  const cues = index ? index.cues : [];
  const timeAt = (offset) => {
    const i = cues.findIndex((c) => c.offset > offset);
    if (!cues.length) return (offset / all) * length;
    if (i === 0) return 0;
    const a = cues[i < 0 ? cues.length - 1 : i - 1];
    const b = i < 0 ? { t: length, offset: all } : cues[i];
    return b.offset > a.offset ? a.t + ((offset - a.offset) / (b.offset - a.offset)) * (b.t - a.t) : a.t;
  };
  const backAt = (offset) => {
    if (!cues.length) return timeAt(offset);
    const c = cues.find((x) => x.offset >= offset);
    return c ? c.t : length;
  };
  const places = [];
  for (const [a, b] of runs) {
    const [t0, t1] = [timeAt(a), backAt(b)].map((t) => Math.round(Math.min(length, t) * 10) / 10);
    const last = places[places.length - 1];
    if (last && t0 <= last[1]) last[1] = Math.max(last[1], t1);
    else places.push([t0, Math.max(t0, t1)]);
  }
  return { places, lost: short ? Math.round(length - timeAt(size)) : 0, starts: !(runs.length && runs[0][0] < 16) };
};

module.exports = { lookThrough, strideOf };
