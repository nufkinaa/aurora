// The text subtitle tracks of a Matroska file, read by the file's OWN INDEX. A subtitle's
// lines lie scattered through the whole film, and ffmpeg reads all of it to collect them
// (22 s for 4 GB on a hard disk, minutes for a big one). But mkvmerge and ffmpeg both write
// an index entry (Cues) for every subtitle line, so only the lines need to be read.
//
//   open(file, indices, { count }) -> Promise<{ indices, mkv: Readable } | null>
//     indices   the subtitle streams wanted (ffmpeg's 0:s:N), the most wanted first; back
//               come those that will be there. count: how many the probe saw
//     mkv       a small Matroska file with those tracks and every line of theirs, copied
//               byte for byte with their times, as they are read: ffmpeg makes the same
//               WebVTT out of it as out of the film (media/subtitles.js). It errors when
//               the index turns out wrong half-way (a damaged file)
//
// Null when it is not CERTAIN that every line of the most wanted one is there, or when
// reading the film from end to end is quicker (a small file with tracks in forty languages:
// there the most wanted one alone is tried first). Certain is a track whose number of lines, as mkvmerge wrote it
// (NUMBER_OF_FRAMES), is that of its index entries; or a file ffmpeg's own muxer wrote: that
// gives every line an entry. (A second one of the same track at the same instant might go
// without; it lies right behind the first, so there the blocks behind each line are read too.)
//
// In a worker thread, one read after the other on that thread: the server's own file reads
// never wait for it.
"use strict";
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const { PassThrough } = require("stream");
const fs = require("fs");
const { ebml } = require("./mkvindex");
const { readVint, readUint, walk, EBML_HEADER, SEGMENT, SEEKHEAD, INFO, TRACKS, CUES, CLUSTER } = ebml;

const TAGS = 0x1254c367;
const TRACK = 0xae;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const SIMPLE_BLOCK = 0xa3;
const TIMESTAMP = 0xe7;
const SUBTITLE = 17; // a track's type
const AFTER = new Set([BLOCK_GROUP, SIMPLE_BLOCK, CLUSTER, CUES, TAGS, 0xec, 0x1043a770, 0x1941a469]); // what may follow a line (and: a gap, chapters, attachments)
const TEXT = /^S_(?:TEXT\/(?:UTF8|ASS|SSA|WEBVTT)|ASS|SSA)$/;

const HEAD = 64 * 1024;
const WINDOW = 16 * 1024; // the languages of one line lie next to each other
const MAX_ELEMENT = 32 * 1024 * 1024; // Tracks, Tags, Cues
const MAX_LINE = 4 * 1024 * 1024;
const A_READ = 300 * 1024; // what one read costs: as much as this many bytes read on (hard disk and SSD alike)
const STALL_MS = 60 * 1000;

const size8 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); b[0] = 1; return b; };
const element = (id, body, size = size8(body.length)) => {
  const hex = id.toString(16);
  return Buffer.concat([Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex"), size, body]);
};
const UNKNOWN_SIZE = Buffer.from("01ffffffffffffff", "hex");
const uint = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); return b; };
// the first child `id` of the element whose data is `n` bytes at `d`: [data, size] | null
const child = (b, d, n, id) => { let at = null; walk(b, d, d + n, (x, d2, n2) => { if (x === id) { at = [d2, n2]; return false; } }); return at; };
const headAt = (b, p) => {
  const id = readVint(b, p, true);
  const n = id && readVint(b, p + id.length, false);
  return n ? { id: id.value, data: p + id.length + n.length, size: n.value, end: p + id.length + n.length + n.value } : null;
};
const uidOf = (b, d, n) => b.toString("hex", d, d + n).replace(/^(?:00)+/, "");

const wrong = (what) => Object.assign(new Error(what), { index: true });

// What the file says about itself: its subtitle tracks and where their lines are.
// -> { head, info, tracks: [{ index, no, body, sure }], spots, behind } | null
const plan = (get, indices, count) => {
  const head = get(0, HEAD);
  const top = headAt(head, 0);
  if (!top || top.id !== EBML_HEADER) return null;
  const seg = headAt(head, top.end);
  if (!seg || seg.id !== SEGMENT) return null;
  const at = new Map();
  walk(head, seg.data, head.length, (id, d, n) => {
    if (id === CLUSTER) return false;
    if (id !== SEEKHEAD || d + n > head.length) return;
    walk(head, d, d + n, (x, d2, n2) => {
      const to = child(head, d2, n2, 0x53ab);
      const pos = child(head, d2, n2, 0x53ac);
      if (to && pos) at.set(readUint(head, ...to), seg.data + readUint(head, ...pos));
    });
  });
  const part = (id) => {
    const h = at.has(id) ? headAt(get(at.get(id), 16), 0) : null;
    if (!h || h.id !== id || h.size > MAX_ELEMENT) return null;
    const b = get(at.get(id) + h.data, h.size);
    return b.length === h.size ? b : null;
  };
  const info = part(INFO);
  const list = part(TRACKS);
  const cues = part(CUES);
  if (!info || !list || !cues) return null;

  const subs = [];
  walk(list, 0, list.length, (id, d, n) => {
    const field = (x) => (id === TRACK ? child(list, d, n, x) : null);
    const type = field(0x83);
    const no = field(0xd7);
    const uid = field(0x73c5);
    const codec = field(0x86);
    if (!type || readUint(list, ...type) !== SUBTITLE) return;
    subs.push({
      index: subs.length, no: no && readUint(list, ...no), uid: uid && uidOf(list, ...uid),
      text: !!codec && TEXT.test(list.toString("latin1", codec[0], codec[0] + codec[1])),
      body: list.subarray(d, d + n), lines: null, entries: 0,
    });
  });
  if (count != null && subs.length !== count) return null;
  const mine = indices.map((i) => subs[i]).filter((t) => t && t.text && t.no != null);
  const byNo = new Map(mine.map((t) => [t.no, t]));

  // how many lines each has, where the muxer said so
  const tags = part(TAGS);
  if (tags) {
    walk(tags, 0, tags.length, (id, d, n) => {
      const target = id === 0x7373 ? child(tags, d, n, 0x63c0) : null;
      const uid = target && child(tags, ...target, 0x63c5);
      const t = uid && mine.find((x) => x.uid === uidOf(tags, ...uid));
      if (!t) return;
      walk(tags, d, d + n, (x, d2, n2) => {
        const name = x === 0x67c8 ? child(tags, d2, n2, 0x45a3) : null;
        if (!name || !/^NUMBER_OF_FRAMES\b/.test(tags.toString("latin1", name[0], name[0] + name[1]))) return;
        const value = child(tags, d2, n2, 0x4487);
        if (value) t.lines = Number(tags.toString("latin1", value[0], value[0] + value[1]));
      });
    });
  }

  const spots = []; // { no, time, cluster, rel }: every line, by the index
  walk(cues, 0, cues.length, (id, d, n) => {
    if (id !== 0xbb) return;
    let time = null;
    walk(cues, d, d + n, (x, d2, n2) => {
      if (x === 0xb3) time = readUint(cues, d2, n2);
      if (x !== 0xb7) return;
      let t = null, cluster = null, rel = null;
      walk(cues, d2, d2 + n2, (y, d3, n3) => {
        if (y === 0xf7) t = byNo.get(readUint(cues, d3, n3));
        else if (y === 0xf1) cluster = readUint(cues, d3, n3);
        else if (y === 0xf0) rel = readUint(cues, d3, n3);
      });
      if (!t) return;
      t.entries++;
      if (time == null || cluster == null || rel == null) t.blind = true;
      else spots.push({ no: t.no, time, cluster: seg.data + cluster, rel });
    });
  });
  spots.sort((a, b) => a.cluster - b.cluster || a.rel - b.rel);
  const app = child(info, 0, info.length, 0x4d80);
  const lavf = !!app && /^Lavf/.test(info.toString("latin1", app[0], app[0] + app[1]));
  const tracks = mine
    .map((t) => ({ ...t, counted: t.lines === t.entries }))
    .filter((t) => !t.blind && (t.counted || (lavf && t.lines == null && t.entries > 0)));
  return { head: head.subarray(0, top.end), info, tracks, spots };
};

// The small Matroska file, piece by piece. Yields { indices } first (nothing at all: not by
// the index), then Buffers. Throws when the file is not what its index says.
function* read(file, indices, { count = null } = {}) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const get = (pos, n) => {
      const b = Buffer.alloc(Math.max(0, Math.min(n, size - pos)));
      let got = 0;
      while (got < b.length) {
        const r = fs.readSync(fd, b, got, b.length - got, pos + got);
        if (!r) break;
        got += r;
      }
      return b.subarray(0, got);
    };
    const p = plan(get, indices, count);
    if (!p || !p.tracks.length || p.tracks[0].index !== indices[0]) return;
    for (const tracks of p.tracks.length > 1 ? [p.tracks, p.tracks.slice(0, 1)] : [p.tracks]) {
      if (yield* linesOf(p, tracks, get, size)) return;
    }
  } finally {
    fs.closeSync(fd);
  }
}

// -> true when done, false (and nothing given) when the whole film is read quicker
function* linesOf(p, tracks, get, size) {
  const wanted = new Set(tracks.map((t) => t.no));
  const spots = p.spots.filter((s) => wanted.has(s.no));
  // (one read for every line that lies more than a window from the one before)
  let planned = 0;
  let upTo = 0;
  for (const s of spots) { const pos = s.cluster + s.rel; if (pos > upTo) { planned++; upTo = pos + WINDOW; } }
  if (planned * A_READ > size) return false;
  yield { indices: tracks.map((t) => t.index) };
  const behind = !tracks.every((t) => t.counted);
  let win = Buffer.alloc(0);
  let winAt = 0;
  const need = (pos, n) => {
    if (pos < winAt || pos + n > winAt + win.length) { win = get(pos, Math.max(n, WINDOW)); winAt = pos; }
    return win.subarray(pos - winAt, pos - winAt + n);
  };
  // the block at `pos`: its track, its time within the cluster, its length
  const blockAt = (pos) => {
    const b = need(pos, 64);
    const h = headAt(b, 0);
    const at = !h ? null : h.id === SIMPLE_BLOCK ? [h.data] : h.id === BLOCK_GROUP ? child(b, h.data, Math.min(h.size, b.length - h.data), BLOCK) : null;
    const no = at && readVint(b, at[0], false);
    return no && at[0] + no.length + 2 <= b.length ? { no: no.value, rel: b.readInt16BE(at[0] + no.length), size: h.end } : null;
  };
  const clusterAt = (pos) => {
    const b = need(pos, 64);
    const h = headAt(b, 0);
    const t = h && h.id === CLUSTER && child(b, h.data, b.length - h.data, TIMESTAMP);
    return t ? { at: pos, data: pos + h.data, first: pos + t[0] + t[1], time: readUint(b, ...t), blocks: [] } : null;
  };
  // The cluster a line is in, told from the line: the index counts from the end of the cluster's
  // head, 5 to 12 bytes long. (Reading the head itself is a second read for every line.)
  const clusterOf = (s) => {
    const fits = [];
    need(s.cluster + 5 + s.rel, 64);
    for (let n = 5; n <= 12; n++) {
      const pos = s.cluster + n + s.rel;
      const b = blockAt(pos);
      if (!b || b.no !== s.no || b.size > MAX_LINE) continue;
      const after = headAt(need(pos + b.size, 12), 0);
      if (after && AFTER.has(after.id)) fits.push({ at: s.cluster, data: s.cluster + n, time: s.time - b.rel, blocks: [] });
    }
    return fits.length === 1 ? fits[0] : clusterAt(s.cluster);
  };

  const held = [Buffer.concat([
    p.head,
    element(SEGMENT, element(INFO, p.info), UNKNOWN_SIZE),
    element(TRACKS, Buffer.concat(tracks.map((t) => element(TRACK, t.body)))),
  ])];
  const taken = new Set();
  let c = null; // the cluster in hand
  const take = (pos, b) => {
    const bytes = b.size <= MAX_LINE ? need(pos, b.size) : null;
    if (!bytes || bytes.length < b.size) throw wrong("a line is cut off");
    taken.add(pos);
    c.blocks.push(Buffer.from(bytes));
  };
  const close = () => { if (c && c.blocks.length) held.push(element(CLUSTER, Buffer.concat([element(TIMESTAMP, uint(c.time)), ...c.blocks]))); };
  for (const s of spots) {
    if (!c || c.at !== s.cluster) {
      close();
      yield Buffer.concat(held.splice(0));
      c = clusterOf(s);
    }
    if (!c) throw wrong("no cluster where the index says");
    const pos = c.data + s.rel;
    if (taken.has(pos)) continue;
    const b = blockAt(pos);
    if (!b || b.no !== s.no || c.time + b.rel !== s.time) throw wrong("not the line the index says");
    take(pos, b);
    // what ffmpeg gave no entry of its own lies right behind, maybe in the next cluster
    for (let q = pos + b.size; behind && q < size;) {
      const next = clusterAt(q);
      const at = next ? next.first : q;
      const n = blockAt(at);
      if (!n || !wanted.has(n.no)) break;
      if (next) { close(); c = next; }
      take(at, n);
      q = at + n.size;
    }
  }
  close();
  yield Buffer.concat(held);
  return true;
}

if (!isMainThread && parentPort && workerData && workerData.mkvsubs) {
  try {
    for (const x of read(workerData.file, workerData.indices, workerData)) parentPort.postMessage(x);
    parentPort.postMessage({ end: true });
  } catch (e) {
    parentPort.postMessage({ failed: (e && e.message) || String(e) });
  }
}

const open = (file, indices, { count = null } = {}) =>
  new Promise((resolve) => {
    let w;
    try { w = new Worker(__filename, { workerData: { mkvsubs: true, file, indices, count }, execArgv: [] }); } catch { return resolve(null); }
    let mkv = null;
    let timer = null;
    const over = (why) => {
      clearTimeout(timer);
      w.removeAllListeners();
      w.on("error", () => {});
      w.terminate();
      if (!mkv) resolve(null);
      else if (why) mkv.destroy(new Error(why));
      else mkv.end();
    };
    // (a drive that stopped answering)
    const watch = () => { clearTimeout(timer); timer = setTimeout(() => over("the drive does not answer"), STALL_MS); };
    watch();
    w.on("message", (m) => {
      watch();
      if (m.indices) { mkv = new PassThrough(); mkv.on("error", () => {}); resolve({ indices: m.indices, mkv }); }
      else if (m.end) over(null);
      else if (m.failed) over(m.failed);
      else mkv.write(Buffer.from(m.buffer, m.byteOffset, m.byteLength));
    });
    w.once("error", (e) => over(e.message));
    w.once("exit", () => over("the reader ended"));
  });

module.exports = { open, _read: read, _ebml: ebml };
