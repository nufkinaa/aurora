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
const { performance } = require("perf_hooks");
const { boxes } = require("./mp4index");

const { children, child, topBoxes, type4 } = boxes;

const MAX_MOOV_BYTES = 48 * 1024 * 1024;
const MAX_SAMPLES = 3 * 1000 * 1000;
/** A stretch begins on a whole picture, and not more often than this. */
const LEAST_S = 1;
/** Sound of the same second may lie this far from its picture. */
const MAX_LEAD = 12 * 1024 * 1024;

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
/** `n` numbers of 32 bits as they lie in the file from `at` on, all in one go. */
const numbers = (buf, at, n) => {
  const out = new Uint32Array(n);
  const b = Buffer.from(out.buffer);
  buf.copy(b, 0, at, at + n * 4);
  b.swap32();
  return out;
};
const word = (name) => Buffer.from(name, "latin1").readUInt32BE(0);
const [MOOF, MFHD, TRAF, TFHD, TFDT, TRUN, MDAT] = ["moof", "mfhd", "traf", "tfhd", "tfdt", "trun", "mdat"].map(word);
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

// ---------- one track's tables ----------
// A film has a million samples, and its tables say most of it in runs: when each is decoded and
// where it lies is kept as runs too, and worked out where it is asked.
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

  const sizes = same ? new Uint32Array(count).fill(same) : numbers(moov, stsz.start + 12, count);

  // when each is decoded
  const times = runsOf(numbers(moov, stts.start + 8, Math.min(u32(stts.start + 4), Math.floor((stts.end - stts.start - 8) / 8)) * 2), count);
  if (!times) refuse("times");
  await breathe();

  // how much later it is shown: signed, as writers mean it in both versions, and handed on without
  // a sign (the whole track later, and begun that much later: readers differ over a minus here)
  let ctos = null;
  if (ctts) {
    const held = Math.min(u32(ctts.start + 4), Math.floor((ctts.end - ctts.start - 8) / 8));
    ctos = new Int32Array(count);
    const { least, told } = offsetsOf(numbers(moov, ctts.start + 8, held * 2), ctos);
    if (told < count && held < u32(ctts.start + 4)) refuse("offsets");
    if (least < 0) {
      for (let s = 0; s < count; s++) ctos[s] -= least;
      mediaStart -= least;
    }
    await breathe();
  }

  // where it lies
  const chunks = co64 || stco;
  const chunkCount = u32(chunks.start + 4);
  if (chunks.start + 8 + chunkCount * (co64 ? 8 : 4) > chunks.end) refuse("places");
  const runs = u32(stsc.start + 4);
  if (!runs || stsc.start + 8 + runs * 12 > stsc.end) refuse("chunks");
  const places = numbers(moov, chunks.start + 8, chunkCount * (co64 ? 2 : 1));
  const lie = { n: 0, first: new Uint32Array(chunkCount + 1), at: new Float64Array(chunkCount), end: new Float64Array(chunkCount) };
  let i = 0;
  for (let r = 0; r < runs && i < count; r++) {
    const at = stsc.start + 8 + r * 12;
    const last = r + 1 < runs ? u32(at + 12) - 1 : chunkCount;
    const per = u32(at + 4);
    if (!per) refuse("chunks");
    for (let c = u32(at) - 1; c < last && i < count; c++) {
      if (c < 0 || c >= chunkCount || lie.n >= chunkCount) refuse("chunks");
      const o = co64 ? places[c * 2] * 2 ** 32 + places[c * 2 + 1] : places[c];
      if (lie.n && o < lie.end[lie.n - 1]) refuse("out of order");
      lie.first[lie.n] = i;
      lie.at[lie.n] = o;
      const stop = Math.min(count, i + per);
      lie.end[lie.n++] = o + sum(sizes, i, stop);
      i = stop;
    }
  }
  if (i < count) refuse("places end early");
  lie.first[lie.n] = count;
  await breathe();

  let sync = null; // the whole pictures
  if (kind === "video" && !stss) sync = new Uint32Array(count).map((_, k) => k);
  else if (kind === "video") {
    const n = u32(stss.start + 4);
    if (!n || stss.start + 8 + n * 4 > stss.end) refuse("whole pictures");
    sync = numbers(moov, stss.start + 8, n).map((k) => k - 1);
    if (sync[0] !== 0) refuse("begins on half a picture");
    if (sync.some((k, x) => k >= count || (x && k <= sync[x - 1]))) refuse("whole pictures out of order");
  }
  const pixels = kind === "video" ? moov.readUInt16BE(stsd.start + 40) * moov.readUInt16BE(stsd.start + 42) : 0;
  // (with no word about it from the file, the player gives a picture this much room)
  if (kind === "video" && sizes.reduce((a, b) => (a > b ? a : b)) + 64 > pixels * (codec === "vp09" ? 0.375 : 0.75)) refuse("very large pictures");
  return { trak, mdia, minf, stbl, stsd, tkhd, mdhd, id, kind, timescale, mediaStart, delay, count, sizes, times, ctos, lie, sync, seen: { c: -1, i: 0, o: 0 } };
};

const sum = (sizes, from, to) => {
  let n = 0;
  for (let i = from; i < to; i++) n += sizes[i];
  return n;
};
/** [how many, how long] over and over → the runs: `first` sample of each, when that one is decoded
 *  (`at`), and how `long` each of its samples is. The one after the last run is the track's end. */
const runsOf = (table, count) => {
  const n = table.length / 2;
  const first = new Uint32Array(n + 1);
  const at = new Float64Array(n + 1);
  const long = new Uint32Array(n);
  let r = 0;
  let i = 0;
  let t = 0;
  for (let k = 0; k < n && i < count; k++) {
    const many = Math.min(table[k * 2], count - i);
    if (!many) continue;
    first[r] = i;
    at[r] = t;
    long[r++] = table[k * 2 + 1];
    i += many;
    t += many * table[k * 2 + 1];
  }
  if (i < count) return null;
  first[r] = count;
  at[r] = t;
  return { n: r, first, at, long };
};
const offsetsOf = (table, out) => {
  let least = 0;
  let i = 0;
  for (let k = 0; k < table.length && i < out.length; k += 2) {
    const o = table[k + 1] | 0;
    for (let left = table[k]; left > 0 && i < out.length; left--) out[i++] = o;
    if (o < least) least = o;
  }
  return { least, told: i };
};
/** The last of the first `n` in a list that goes up that is no more than `x` (0 when none is). */
const lastUpTo = (list, n, x) => {
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};
/** When sample `i` is decoded, in the track's own time. */
const decodedAt = ({ times }, i) => {
  const r = lastUpTo(times.first, times.n, i);
  return times.at[r] + (i - times.first[r]) * times.long[r];
};
/** When sample `i` is shown, in seconds of the film. */
const shownAt = (tr, i) => (decodedAt(tr, i) + (tr.ctos ? tr.ctos[i] : 0) - tr.mediaStart + tr.delay) / tr.timescale;

/** The last of a track's samples decoded no later than `sec`. */
const sampleAt = (tr, sec) => {
  const want = sec * tr.timescale + tr.mediaStart - tr.delay;
  const { n, first, at, long } = tr.times;
  const r = lastUpTo(at, n, want);
  const last = first[r + 1] - 1;
  if (!long[r]) return at[r] <= want ? last : first[r];
  let i = Math.max(first[r], Math.min(last, first[r] + Math.floor((want - at[r]) / long[r])));
  while (i < last && at[r] + (i + 1 - first[r]) * long[r] <= want) i++;
  while (i > first[r] && at[r] + (i - first[r]) * long[r] > want) i--;
  return i;
};
/** Where sample `i` lies. (Asked in the film's order: counted on from the one asked before.) */
const placeOf = (tr, i) => {
  const { lie, sizes, seen } = tr;
  const c = lastUpTo(lie.first, lie.n, i);
  if (seen.c !== c || seen.i > i) Object.assign(seen, { c, i: lie.first[c], o: lie.at[c] });
  seen.o += sum(sizes, seen.i, i);
  seen.i = i;
  return seen.o;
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

/** The plan for one file (media/packed.js says what a plan is); throws `refused` when it is better
 *  served as it is. */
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
  for (const { lie } of tracks) end = Math.max(end, lie.end[lie.n - 1]);
  if (end > fileSize) refuse("the file is cut short");

  // ---- the stretches: each from the first byte of what is seen and heard at a whole picture ----
  const cuts = [Math.min(...tracks.map((t) => t.lie.at[0]))];
  const times = [Math.max(0, shownAt(v, 0))];
  const keys = v.sync;
  let last = v.lie.at[0]; // where the last stretch's own whole picture lies
  for (let k = 1; k < keys.length; k++) {
    const i = keys[k];
    const sec = shownAt(v, i);
    if (sec - times[times.length - 1] < LEAST_S) continue;
    const own = placeOf(v, i);
    let from = own;
    for (const a of sounds) from = Math.min(from, placeOf(a, sampleAt(a, sec)));
    if (own - from > MAX_LEAD) refuse("sound far from its picture");
    if (from <= last) continue; // (it would take the one before along)
    cuts.push(from);
    times.push(sec);
    last = own;
    if (!(k & 1023)) await breathe();
  }
  if (times.length < 2 || times.length > 65000) refuse("too few whole pictures");
  cuts.push(end);
  const n = times.length;

  // ---- each stretch's index ----
  const next = tracks.map((t) => ({ i: 0, c: 0, o: t.lie.at[0] })); // each track's next sample, its chunk and place
  let nextKey = 0;
  const parts = [];
  const packAt = new Float64Array(n + 1);
  for (let f = 0; f < n; f++) {
    const trafs = [];
    const cut = cuts[f + 1];
    for (let j = 0; j < tracks.length; j++) {
      const tr = tracks[j];
      const { lie, sizes, sync, times: { first: runs, long } } = tr;
      let { i, c, o } = next[j];
      const first = i;
      const truns = []; // [first sample, one past the last, where it lies, whole picture first?]
      let from = i;
      let place = o;
      let end = o; // where the sample after this one lies when nothing is between them
      let whole = false;
      while (c < lie.n && o < cut) {
        if (o !== end && i > from) {
          truns.push([from, i, place, whole]);
          from = i;
          place = o;
          whole = false;
        }
        // what of this chunk lies before the cut: `i` up to `to`
        const stop = lie.first[c + 1];
        let to = stop;
        end = lie.end[c];
        if (end >= cut) for (to = i, end = o; to < stop && end < cut; to++) end += sizes[to];
        for (; sync && sync[nextKey] >= i && sync[nextKey] < to; nextKey++) {
          if (sync[nextKey] > from) truns.push([from, sync[nextKey], place, whole]);
          from = sync[nextKey];
          place = placeOf(tr, from);
          whole = true;
        }
        i = to;
        if (i === stop) o = ++c < lie.n ? lie.at[c] : Infinity;
        else o = end;
      }
      if (i > from) truns.push([from, i, place, whole]);
      next[j] = { i, c, o };
      if (!truns.length) continue;
      const run = lastUpTo(runs, tr.times.n, first);
      const steady = long[run];
      let even = true;
      for (let r = run + 1; r < tr.times.n && runs[r] < i; r++) if (long[r] !== steady) even = false;
      trafs.push({ tr, first, run, steady, even, truns });
    }
    // A whole picture is named sample by sample (0x400): the flags a run may give for its first
    // sample alone (0x004) count for ExoPlayer in the first run of a fragment only.
    const each = (g, whole) => 4 + (g.even ? 0 : 4) + (whole ? 4 : 0) + (g.tr.ctos ? 4 : 0);
    let size = 8 + 16;
    for (const g of trafs) {
      g.size = 8 + 24 + 20;
      for (const [a, b, , w] of g.truns) g.size += 20 + (b - a) * each(g, w);
      size += g.size;
    }
    // (all of it is 32 bits wide: written as this machine's own numbers, and turned round in one go,
    // all stretches together)
    const b = new Uint32Array((size + 8) / 4);
    let p = 0;
    b[p++] = size; b[p++] = MOOF;
    b[p++] = 16; b[p++] = MFHD; b[p++] = 0; b[p++] = f + 1;
    for (const g of trafs) {
      const { tr, even } = g;
      const { sizes, ctos, times: { first: runs, long } } = tr;
      let r = g.run;
      b[p++] = g.size; b[p++] = TRAF;
      // default-base-is-moof, a default duration, default flags
      b[p++] = 24; b[p++] = TFHD; b[p++] = 0x020028; b[p++] = tr.id; b[p++] = g.steady; b[p++] = tr.kind === "video" ? NOT_SYNC : SYNC;
      const begins = decodedAt(tr, g.first) + tr.delay;
      b[p++] = 20; b[p++] = TFDT; b[p++] = 0x01000000; b[p++] = Math.floor(begins / 2 ** 32); b[p++] = begins;
      const flags = 0x01 | 0x200 | (even ? 0 : 0x100) | (ctos ? 0x800 : 0);
      for (const [from, to, place, whole] of g.truns) {
        b[p++] = 20 + (to - from) * each(g, whole); b[p++] = TRUN;
        b[p++] = flags | (whole ? 0x400 : 0);
        b[p++] = to - from;
        b[p++] = size + 8 + place - cuts[f];
        if (even && !whole && !ctos) {
          b.set(sizes.subarray(from, to), p);
          p += to - from;
          continue;
        }
        for (let i = from; i < to; i++) {
          if (!even) {
            while (runs[r + 1] <= i) r++;
            b[p++] = long[r];
          }
          b[p++] = sizes[i];
          if (whole) b[p++] = i === from ? SYNC : NOT_SYNC;
          if (ctos) b[p++] = ctos[i];
        }
      }
    }
    if (p * 4 !== size) throw new Error("moof size");
    b[p++] = cut - cuts[f] + 8; b[p++] = MDAT;
    parts.push(Buffer.from(b.buffer));
    packAt[f + 1] = packAt[f] + b.byteLength;
    await breathe();
  }
  if (tracks.some((t, j) => next[j].i !== t.count)) refuse("samples left over");

  // ---- the head ----
  const lengthS = Math.max(...tracks.map((t) => (t.times.at[t.times.n] - t.mediaStart + t.delay) / t.timescale));
  const moovNew = box("moov",
    lengthless(moov, mvhd, 16, 24),
    ...tracks.map((t) => trackHead(moov, t)),
    box("mvex",
      box("mehd", u32s(0x01000000), u64(Math.round(lengthS * movieScale))),
      ...tracks.map((t) => box("trex", u32s(0, t.id, 1, 0, 0, t.kind === "video" ? NOT_SYNC : SYNC)))));
  const tick = (sec) => Math.round(sec * v.timescale);
  const lengthOf = (f) => (packAt[f + 1] - packAt[f]) + (cuts[f + 1] - cuts[f]);
  const refs = Buffer.alloc(n * 12);
  const filmEnd = Math.max(shownAt(v, v.count - 1) + v.times.long[v.times.n - 1] / v.timescale, times[n - 1] + 1 / v.timescale);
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
  return { size: starts[n], head, pack: Buffer.concat(parts).swap32(), packAt, cuts: Float64Array.from(cuts), starts, places: { t: times, at: starts.subarray(0, n) } };
};

module.exports = { build };
