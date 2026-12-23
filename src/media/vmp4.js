// An MP4 that starts at once, without touching the file.
//
// A plain MP4 cannot show its first picture before its WHOLE index has come and has been
// taken apart: 3.5 to 9 MB for a film, of which a start needs a few hundred bytes. On a TV
// that was two to five seconds of every start. Asked for with ?pk=1 (Aurora's own apps:
// ExoPlayer), the same film is served as a FRAGMENTED MP4 instead: a head of a few KB, one
// line per whole picture (sidx), and the index in small pieces, each in front of the film it
// is about.
//
//   on disk     ftyp | moov (megabytes) | mdat ......................................
//   as served   ftyp | moov' | sidx | moof₀ mdat₀{film 0} | moof₁ mdat₁{film 1} | …
//
// "film n" is a stretch of the file on disk, byte for byte, in the file's own order; the
// stretches follow each other without a gap. Not one sample is changed, moved or left out.
// Everything is worked out once from the index, so any range can be served.
//
// Refused (null: the file is served as it is) when anything is not this simple: more than
// one picture track, a sound or picture ExoPlayer treats differently in a fragmented file
// (TrueHD, PCM), an edit list that is more than a start, tables that contradict themselves,
// sound that lies far away from its picture.
"use strict";
const fs = require("fs");
const { performance } = require("perf_hooks");
const { boxes } = require("./mp4index");

const { children, child, topBoxes, type4 } = boxes;

const MAX_MOOV_BYTES = 48 * 1024 * 1024;
const MAX_SAMPLES = 3 * 1000 * 1000;
/** A stretch begins on a whole picture, and not more often than this. */
const LEAST_S = 1;
/** Sound of the same second may lie this far from its picture. */
const MAX_LEAD = 12 * 1024 * 1024;
const KEEP_BYTES = 64 * 1024 * 1024; // what is held at once, all films together
const IDLE_MS = 15 * 60 * 1000;

const VIDEO = new Set(["avc1", "avc3", "hvc1", "hev1", "dvh1", "dvhe", "dva1", "dvav", "av01", "vp09"]);
const AUDIO = new Set(["mp4a", "ac-3", "ec-3", "ac-4", "Opus", "fLaC", "alac", ".mp3", "dtsc", "dtse", "dtsh", "dtsl", "dtsx"]);
const TEXT = new Set(["tx3g", "wvtt", "stpp"]);
const SYNC = 0x02000000; // sample flags: depends on nothing
const NOT_SYNC = 0x01010000;

// ---------- writing boxes ----------
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(body.length + 8, 0);
  h.write(type, 4, "latin1");
  return Buffer.concat([h, body]);
};
const u32s = (...n) => {
  const b = Buffer.alloc(n.length * 4);
  n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4));
  return b;
};
const u64 = (v) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v), 0);
  return b;
};

// A header box (mvhd, tkhd, mdhd) with its length set to 0: "see the fragments".
const lengthless = (moov, b, at0, at1) => {
  const out = Buffer.from(moov.subarray(b.start - 8, b.end));
  if (out[8] === 1) out.fill(0, 8 + at1, 8 + at1 + 8);
  else out.fill(0, 8 + at0, 8 + at0 + 4);
  return out;
};

// Long loops let the server breathe.
const breather = () => {
  let t = performance.now();
  return async () => {
    if (performance.now() - t < 8) return;
    await new Promise((r) => setImmediate(r));
    t = performance.now();
  };
};

// ---------- one track's tables, written out ----------
const refuse = (why) => { throw Object.assign(new Error(why), { refused: true }); };

const readTrack = async (moov, trak, movieScale, breathe) => {
  const tkhd = child(moov, trak, "tkhd");
  const mdia = child(moov, trak, "mdia");
  const mdhd = mdia && child(moov, mdia, "mdhd");
  const hdlr = mdia && child(moov, mdia, "hdlr");
  const minf = mdia && child(moov, mdia, "minf");
  const stbl = minf && child(moov, minf, "stbl");
  const stsd = stbl && child(moov, stbl, "stsd");
  if (!tkhd || !mdhd || !hdlr || !stsd || stsd.end - stsd.start < 24) return null; // (nothing a player would show either)
  const handler = type4(moov, hdlr.start + 8);
  const codec = type4(moov, stsd.start + 12);
  const kind = handler === "vide" ? "video" : handler === "soun" ? "audio" : TEXT.has(codec) ? "text" : null;
  if (!kind) return null; // chapters, timecodes: no player shows them
  if (kind === "video" && !VIDEO.has(codec)) refuse(`picture ${codec}`);
  if (kind === "audio" && !AUDIO.has(codec)) refuse(`sound ${codec}`);
  if (moov.readUInt32BE(stsd.start + 4) !== 1) refuse("more than one description");

  const id = moov[tkhd.start] === 1 ? moov.readUInt32BE(tkhd.start + 20) : moov.readUInt32BE(tkhd.start + 12);
  const timescale = moov[mdhd.start] === 1 ? moov.readUInt32BE(mdhd.start + 20) : moov.readUInt32BE(mdhd.start + 12);
  if (!(timescale > 0)) refuse("no timescale");

  // the edit list: a wait before it begins, and a first sample it begins at
  let mediaStart = 0;
  let delay = 0;
  const edts = child(moov, trak, "edts");
  const elst = edts && child(moov, edts, "elst");
  if (elst) {
    const v1 = moov[elst.start] === 1;
    const n = moov.readUInt32BE(elst.start + 4);
    const step = v1 ? 20 : 12;
    if (elst.start + 8 + n * step > elst.end) refuse("edit list");
    const list = [];
    for (let i = 0; i < n; i++) {
      const p = elst.start + 8 + i * step;
      list.push(v1
        ? { dur: Number(moov.readBigUInt64BE(p)), time: Number(moov.readBigInt64BE(p + 8)), rate: moov.readInt16BE(p + 16) }
        : { dur: moov.readUInt32BE(p), time: moov.readInt32BE(p + 4), rate: moov.readInt16BE(p + 8) });
    }
    if (list.length && list[0].time === -1) delay = Math.round((list.shift().dur * timescale) / movieScale);
    if (list.length > 1 || (list.length && (list[0].time < 0 || list[0].rate !== 1))) refuse("edit list");
    if (list.length) mediaStart = list[0].time;
  }

  const table = (t) => child(moov, stbl, t);
  const u32 = (at) => moov.readUInt32BE(at);
  const [stts, ctts, stss, stsc, stsz, stco, co64] = ["stts", "ctts", "stss", "stsc", "stsz", "stco", "co64"].map(table);
  if (!stts || !stsc || !stsz || !(stco || co64)) refuse("tables missing");
  const same = u32(stsz.start + 4);
  const count = u32(stsz.start + 8);
  if (!count) return null;
  if (count > MAX_SAMPLES || (!same && stsz.start + 12 + count * 4 > stsz.end)) refuse("sizes");

  const sizes = new Uint32Array(count);
  let largest = 0;
  for (let i = 0; i < count; i++) {
    const s = same || u32(stsz.start + 12 + i * 4);
    sizes[i] = s;
    if (s > largest) largest = s;
  }
  await breathe();

  // when each is decoded
  const dts = new Float64Array(count);
  const durs = new Uint32Array(count);
  let i = 0;
  let t = 0;
  for (let k = 0, n = u32(stts.start + 4); k < n && i < count; k++) {
    if (stts.start + 16 + k * 8 > stts.end) refuse("times");
    const d = u32(stts.start + 12 + k * 8);
    for (let left = u32(stts.start + 8 + k * 8); left > 0 && i < count; left--) {
      dts[i] = t;
      durs[i++] = d;
      t += d;
    }
  }
  if (i < count) refuse("times end early");
  await breathe();

  // how much later it is shown (signed in both versions: writers do, and players read it so)
  let ctos = null;
  if (ctts) {
    ctos = new Int32Array(count);
    i = 0;
    for (let k = 0, n = u32(ctts.start + 4); k < n && i < count; k++) {
      if (ctts.start + 16 + k * 8 > ctts.end) refuse("offsets");
      const o = moov.readInt32BE(ctts.start + 12 + k * 8);
      for (let left = u32(ctts.start + 8 + k * 8); left > 0 && i < count; left--) ctos[i++] = o;
    }
    await breathe();
  }

  // where it lies
  const offs = new Float64Array(count);
  const chunks = co64 || stco;
  const chunkCount = u32(chunks.start + 4);
  if (chunks.start + 8 + chunkCount * (co64 ? 8 : 4) > chunks.end) refuse("places");
  const runs = u32(stsc.start + 4);
  if (!runs || stsc.start + 8 + runs * 12 > stsc.end) refuse("chunks");
  i = 0;
  let before = -1;
  for (let r = 0; r < runs && i < count; r++) {
    const at = stsc.start + 8 + r * 12;
    const last = r + 1 < runs ? u32(at + 12) - 1 : chunkCount;
    const per = u32(at + 4);
    if (!per) refuse("chunks");
    for (let c = u32(at) - 1; c < last && i < count; c++) {
      if (c < 0 || c >= chunkCount) refuse("chunks");
      let o = co64 ? Number(moov.readBigUInt64BE(chunks.start + 8 + c * 8)) : u32(chunks.start + 8 + c * 4);
      if (o <= before) refuse("out of order");
      for (let s = 0; s < per && i < count; s++) {
        offs[i] = o;
        o += sizes[i++];
      }
      before = o - 1;
    }
  }
  if (i < count) refuse("places end early");
  await breathe();

  let sync = null; // null: every one
  if (stss && kind === "video") {
    const n = u32(stss.start + 4);
    if (!n || stss.start + 8 + n * 4 > stss.end) refuse("whole pictures");
    sync = new Uint32Array(n);
    for (let k = 0; k < n; k++) sync[k] = u32(stss.start + 8 + k * 4) - 1;
    if (sync[0] !== 0) refuse("begins on half a picture");
  }
  const pixels = kind === "video" ? moov.readUInt16BE(stsd.start + 40) * moov.readUInt16BE(stsd.start + 42) : 0;
  // (with no word about it from the file, the player gives a picture this much room)
  if (kind === "video" && largest + 64 > pixels * (codec === "vp09" ? 0.375 : 0.75)) refuse("very large pictures");
  return { trak, mdia, minf, stbl, stsd, tkhd, mdhd, id, kind, timescale, mediaStart, delay, count, sizes, dts, durs, ctos, offs, sync, total: t };
};

/** When sample `i` is shown, in seconds of the film. */
const shownAt = (tr, i) => (tr.dts[i] + (tr.ctos ? tr.ctos[i] : 0) - tr.mediaStart + tr.delay) / tr.timescale;

/** The last of a track's samples decoded no later than `sec`. */
const sampleAt = (tr, sec) => {
  const want = sec * tr.timescale + tr.mediaStart - tr.delay;
  let lo = 0;
  let hi = tr.count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tr.dts[mid] <= want) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

// ---------- the head ----------
const trackHead = (moov, tr) => {
  const keep = (b) => moov.subarray(b.start - 8, b.end);
  const minfKids = children(moov, tr.minf.start, tr.minf.end).filter((b) => b.type !== "stbl").map(keep);
  const mdiaKids = children(moov, tr.mdia.start, tr.mdia.end).filter((b) => b.type !== "mdhd" && b.type !== "minf").map(keep);
  const none = u32s(0, 0);
  return box("trak",
    lengthless(moov, tr.tkhd, 20, 28),
    ...(tr.mediaStart ? [box("edts", box("elst", u32s(0x01000000, 1), u64(0), u64(tr.mediaStart), u32s(0x00010000)))] : []),
    box("mdia", lengthless(moov, tr.mdhd, 16, 24), ...mdiaKids,
      box("minf", ...minfKids, box("stbl", keep(tr.stsd), box("stts", none), box("stsc", none), box("stsz", u32s(0, 0, 0)), box("stco", none)))));
};

/**
 * The plan for one file; throws `refused` when it is better served as it is.
 *   size    of what is served
 *   head    Buffer: ftyp, moov', sidx
 *   pack    Buffer: every moof with the 8 bytes its mdat begins with, one after the other
 *   packAt  where in `pack` each stretch's begins (n + 1)
 *   cuts    where on disk each stretch begins (n + 1)
 *   starts  where in what is served each stretch begins (n + 1)
 *   times   the second each stretch begins at
 */
const build = async (readRange, fileSize) => {
  const breathe = breather();
  const tops = await topBoxes(readRange, fileSize);
  if (!tops.length || tops[0].type !== "ftyp" || tops[0].size > 4096) refuse("not an MP4");
  if (tops.some((b) => b.type === "moof" || b.type === "sidx")) refuse("fragmented already");
  const mv = tops.filter((b) => b.type === "moov");
  if (mv.length !== 1 || mv[0].size > MAX_MOOV_BYTES || mv[0].at + mv[0].size > fileSize) refuse("index");
  const ftyp = await readRange(0, tops[0].size);
  const moov = await readRange(mv[0].at, mv[0].size);
  if (!moov || moov.length < mv[0].size || moov.readUInt32BE(0) !== mv[0].size) refuse("index");
  const kids = children(moov, 8, moov.length);
  const mvhd = kids.find((b) => b.type === "mvhd");
  if (!mvhd || kids.some((b) => b.type === "mvex")) refuse("index");
  const movieScale = moov[mvhd.start] === 1 ? moov.readUInt32BE(mvhd.start + 20) : moov.readUInt32BE(mvhd.start + 12);
  if (!(movieScale > 0)) refuse("no timescale");

  const tracks = [];
  for (const k of kids) {
    if (k.type !== "trak") continue;
    const tr = await readTrack(moov, k, movieScale, breathe);
    if (tr) tracks.push(tr);
  }
  const videos = tracks.filter((t) => t.kind === "video");
  if (videos.length !== 1) refuse(`${videos.length} pictures`);
  const v = videos[0];
  const sounds = tracks.filter((t) => t.kind === "audio");
  if (new Set(tracks.map((t) => t.id)).size !== tracks.length) refuse("track numbers");
  let end = 0;
  for (const t of tracks) end = Math.max(end, t.offs[t.count - 1] + t.sizes[t.count - 1]);
  if (end > fileSize) refuse("the file is cut short");

  // ---- the stretches: each from the first byte of what is seen and heard at a whole picture ----
  const cuts = [Math.min(...tracks.map((t) => t.offs[0]))];
  const times = [Math.max(0, shownAt(v, 0))];
  const keys = v.sync || { length: v.count };
  let firstOfLast = 0; // the last stretch's own whole picture
  for (let k = 1; k < keys.length; k++) {
    const i = v.sync ? v.sync[k] : k;
    const sec = shownAt(v, i);
    if (sec - times[times.length - 1] < LEAST_S) continue;
    let from = v.offs[i];
    for (const a of sounds) from = Math.min(from, a.offs[sampleAt(a, sec)]);
    if (v.offs[i] - from > MAX_LEAD) refuse("sound far from its picture");
    if (from <= v.offs[firstOfLast]) continue; // (it would take the one before along)
    cuts.push(from);
    times.push(sec);
    firstOfLast = i;
    if (!(k & 1023)) await breathe();
  }
  if (times.length < 2 || times.length > 65000) refuse("too few whole pictures");
  cuts.push(end);
  const n = times.length;

  // ---- each stretch's index ----
  const at = tracks.map(() => 0); // the next sample of each track
  const nextSync = { k: 0 };
  const parts = [];
  const packAt = new Float64Array(n + 1);
  for (let f = 0; f < n; f++) {
    const trafs = [];
    for (let j = 0; j < tracks.length; j++) {
      const tr = tracks[j];
      const first = at[j];
      let i = first;
      const steady = tr.durs[first];
      let even = true;
      const truns = []; // [first sample, one past the last, whole picture first?]
      let from = i;
      let next = -1; // where the sample after this one lies when nothing is between them
      let whole = false;
      while (i < tr.count && tr.offs[i] < cuts[f + 1]) {
        const isKey = tr.kind === "video" && (!tr.sync || tr.sync[nextSync.k] === i);
        if (isKey) nextSync.k++;
        if (i > from && (tr.offs[i] !== next || isKey)) {
          truns.push([from, i, whole]);
          from = i;
        }
        if (i === from) whole = isKey;
        if (tr.durs[i] !== steady) even = false;
        next = tr.offs[i] + tr.sizes[i];
        i++;
      }
      if (i > from) truns.push([from, i, whole]);
      at[j] = i;
      if (truns.length) trafs.push({ tr, first, steady, even, truns });
    }
    const each = (g) => 4 + (g.even ? 0 : 4) + (g.tr.ctos ? 4 : 0);
    let size = 8 + 16;
    for (const g of trafs) {
      g.size = 8 + 24 + 20;
      for (const [a, b, w] of g.truns) g.size += 20 + (w ? 4 : 0) + (b - a) * each(g);
      size += g.size;
    }
    const b = Buffer.allocUnsafe(size + 8);
    let p = 0;
    const w32 = (x) => { p = b.writeUInt32BE(x >>> 0, p); };
    const name = (s) => { p += b.write(s, p, "latin1"); };
    w32(size); name("moof");
    w32(16); name("mfhd"); w32(0); w32(f + 1);
    for (const g of trafs) {
      const { tr } = g;
      w32(g.size); name("traf");
      // default-base-is-moof, a default duration, default flags
      w32(24); name("tfhd"); w32(0x020028); w32(tr.id); w32(g.steady); w32(tr.kind === "video" ? NOT_SYNC : SYNC);
      w32(20); name("tfdt"); w32(0x01000000); p = b.writeBigUInt64BE(BigInt(tr.dts[g.first] + tr.delay), p);
      const flags = 0x01 | 0x200 | (g.even ? 0 : 0x100) | (tr.ctos ? 0x01000800 : 0);
      for (const [from, to, whole] of g.truns) {
        w32(20 + (whole ? 4 : 0) + (to - from) * each(g)); name("trun");
        w32(flags | (whole ? 4 : 0));
        w32(to - from);
        w32(size + 8 + tr.offs[from] - cuts[f]);
        if (whole) w32(SYNC);
        for (let i = from; i < to; i++) {
          if (!g.even) w32(tr.durs[i]);
          w32(tr.sizes[i]);
          if (tr.ctos) p = b.writeInt32BE(tr.ctos[i], p);
        }
      }
    }
    if (p !== size) throw new Error("moof size");
    w32(cuts[f + 1] - cuts[f] + 8); name("mdat");
    parts.push(b);
    packAt[f + 1] = packAt[f] + b.length;
    await breathe();
  }
  if (tracks.some((t, j) => at[j] !== t.count)) refuse("samples left over");

  // ---- the head ----
  const lengthS = Math.max(...tracks.map((t) => (t.total - t.mediaStart + t.delay) / t.timescale));
  const moovNew = box("moov",
    lengthless(moov, mvhd, 16, 24),
    ...tracks.map((t) => trackHead(moov, t)),
    box("mvex",
      box("mehd", u32s(0x01000000), u64(Math.round(lengthS * movieScale))),
      ...tracks.map((t) => box("trex", u32s(0, t.id, 1, 0, 0, t.kind === "video" ? NOT_SYNC : SYNC)))));
  const tick = (sec) => Math.round(sec * v.timescale);
  const lengthOf = (f) => (packAt[f + 1] - packAt[f]) + (cuts[f + 1] - cuts[f]);
  const refs = Buffer.alloc(n * 12);
  const filmEnd = Math.max(shownAt(v, v.count - 1) + v.durs[v.count - 1] / v.timescale, times[n - 1] + 1 / v.timescale);
  for (let f = 0; f < n; f++) {
    const len = lengthOf(f);
    if (len > 0x7fffffff) refuse("a very long stretch");
    refs.writeUInt32BE(len, f * 12);
    refs.writeUInt32BE(Math.max(1, tick(f + 1 < n ? times[f + 1] : filmEnd) - tick(times[f])), f * 12 + 4);
    refs.writeUInt32BE(0x90000000, f * 12 + 8);
  }
  const sidx = box("sidx", u32s(0x01000000, v.id, v.timescale), u64(tick(times[0])), u64(0), u32s(n), refs);
  const head = Buffer.concat([ftyp, moovNew, sidx]);
  const starts = new Float64Array(n + 1);
  starts[0] = head.length;
  for (let f = 0; f < n; f++) starts[f + 1] = starts[f] + lengthOf(f);
  return { size: starts[n], head, pack: Buffer.concat(parts), packAt, cuts: Float64Array.from(cuts), starts, times };
};

// ---------- the few that are kept ----------
const plans = new Map(); // key -> { p: Promise<plan | null>, bytes, at }
const isMp4 = (filePath) => /\.(mp4|m4v|mov)$/i.test(filePath);

const read = async (filePath, size) => {
  const fh = await fs.promises.open(filePath, "r");
  try {
    return await build(async (start, len) => {
      const b = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(b, 0, len, start);
      return bytesRead === len ? b : b.subarray(0, bytesRead);
    }, size);
  } finally {
    await fh.close().catch(() => {});
  }
};

/** The plan for a file, or null when it is served as it is. Throws only when the file could not be
 *  read this time: an answer that changes from one request to the next would be another film. */
const planFor = (filePath, stat) => {
  if (!isMp4(filePath)) return Promise.resolve(null);
  const key = `${filePath}|${stat.size}|${stat.mtimeMs}`;
  const hit = plans.get(key);
  if (hit) {
    hit.at = Date.now();
    plans.delete(key);
    plans.set(key, hit);
    return hit.p;
  }
  const mine = { p: null, bytes: 0, at: Date.now() };
  mine.p = read(filePath, stat.size).catch((e) => {
    if (e.refused || e instanceof RangeError) return null; // (a table that points outside itself)
    plans.delete(key);
    throw e;
  }).then((plan) => {
    if (plan) {
      mine.bytes = plan.pack.length + plan.head.length;
      let sum = 0;
      for (const x of plans.values()) sum += x.bytes;
      for (const [k, x] of plans) {
        if (sum <= KEEP_BYTES) break;
        if (x === mine || !x.bytes) continue;
        sum -= x.bytes;
        plans.delete(k);
      }
    }
    return plan;
  });
  plans.set(key, mine);
  if (plans.size > 1000) for (const [k, x] of plans) if (!x.bytes && x !== mine) plans.delete(k);
  return mine.p;
};
setInterval(() => {
  const now = Date.now();
  for (const [k, x] of plans) if (x.bytes && now - x.at > IDLE_MS) plans.delete(k);
}, 60000).unref?.();

// ---------- serving ----------
/** The stretch that holds the served byte `pos`. */
const stretchAt = (plan, pos) => {
  let lo = 0;
  let hi = plan.starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (plan.starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/** Served bytes [start, end] into `res`: one read of the file from its first to its last byte, and the
 *  pieces of the index put in between on the way. */
const pipe = (filePath, plan, start, end, res, onError, open = fs.createReadStream) => {
  const { head, pack, packAt, cuts, starts } = plan;
  let pos = start; // the next served byte
  let ok = true;
  const out = (b) => {
    pos += b.length;
    ok = res.write(b);
  };
  if (pos < head.length) out(head.subarray(pos, Math.min(head.length, end + 1)));
  if (pos > end) return res.end();
  let f = stretchAt(plan, pos);
  const n = cuts.length - 1;
  const indexOf = () => packAt[f + 1] - packAt[f];
  // what of this stretch's index is still to come goes out; true: its film follows
  const index = () => {
    const into = pos - starts[f];
    if (into < indexOf()) out(pack.subarray(packAt[f] + into, Math.min(packAt[f + 1], packAt[f] + into + end + 1 - pos)));
    return pos <= end;
  };
  if (!index()) return res.end();
  const from = cuts[f] + (pos - starts[f] - indexOf());
  const l = stretchAt(plan, end);
  const to = cuts[l] + Math.max(0, end - starts[l] + 1 - (packAt[l + 1] - packAt[l])) - 1; // the last byte of film
  const s = open(filePath, { start: from, end: Math.max(from, to) });
  let left = from; // the next byte of the file
  s.on("data", (chunk) => {
    let c = chunk;
    while (c.length && pos <= end) {
      const here = Math.min(c.length, cuts[f + 1] - left, end + 1 - pos);
      out(here === c.length ? c : c.subarray(0, here));
      left += here;
      c = c.subarray(here);
      while (pos <= end && f + 1 < n && left === cuts[f + 1] && pos === starts[f + 1]) {
        f++;
        if (!index()) break;
      }
    }
    if (!ok && !res.destroyed) {
      s.pause();
      res.once("drain", () => s.resume());
    }
  });
  s.on("error", onError);
  s.on("end", () => (pos > end ? res.end() : res.destroy())); // (the file ended early: never a short answer that looks whole)
  res.on("close", () => s.destroy());
};

module.exports = { planFor, pipe, _internals: { build, stretchAt, plans } };
