// What can be known, and made ready, about a library file BEFORE it is played: asked
// for with its record (GET /api/item/:id).
//
//  • indexInfo: where an MP4's index (the moov box) sits and how big it is. A browser
//    shows no frame before it has that whole box, megabytes for a film, so the player
//    decides with this whether a thin line is better served a stream
//    (public/js/player/begin.js). A few 16-byte reads, remembered per file; each is a
//    seek on a disk that may be asleep, so nobody but the one who asks waits for them,
//    and that one for LOOK_WAIT_MS at most.
//
//  • warm: for a file the jit stream can serve from its own keyframe index (MKV), what
//    its first playlist waits for is done now: the segment table and what ffprobe
//    says of the picture and of the sound (twice 60 to 190 ms of a cold start). One at a time and never queued: a
//    skipped one is done by the playlist request.
"use strict";
const fs = require("fs");
const path = require("path");

const MP4_LIKE = new Set([".mp4", ".m4v", ".mov"]);
const scannerLib = require("./lazy")(require, "../media/scanner");

// A library file's size and date: from the scanner's last walk when it has
// them (no blocking stat on the way to answering a title page), else the disk.
const statOf = (filePath) => {
  try {
    const w = scannerLib().walkedStat(filePath);
    if (w) return w;
  } catch {}
  return fs.statSync(filePath);
};

// A look at a disk, for somebody whose page waits: null when it takes longer than this.
const LOOK_WAIT_MS = 400;
const inTime = async (look) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, LOOK_WAIT_MS, null); });
  try { return await Promise.race([look, late]); } finally { clearTimeout(timer); }
};

// ---------- where an MP4's index is ----------
const places = new Map(); // `${path}:${mtimeMs}` -> the promise of { bytes, front } | null
const indexInfo = async (filePath) => {
  try {
    if (!MP4_LIKE.has(path.extname(filePath).toLowerCase())) return null;
    const st = statOf(filePath);
    const key = `${filePath}:${Math.floor(st.mtimeMs)}`;
    if (!places.has(key)) {
      if (places.size > 2000) places.clear();
      places.set(key, readIndex(filePath, st.size).catch(() => { places.delete(key); return null; }));
    }
    return await inTime(places.get(key));
  } catch {
    return null;
  }
};
const readIndex = async (filePath, fileSize) => {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const h = Buffer.alloc(16);
    let pos = 0;
    let moov = null;
    let mdatAt = -1;
    let first = null;
    let fragmented = false;
    for (let n = 0; n < 64 && pos + 8 <= fileSize; n++) {
      if ((await fh.read(h, 0, 16, pos)).bytesRead < 8) break;
      let size = h.readUInt32BE(0);
      const type = h.toString("latin1", 4, 8);
      if (size === 1) size = Number(h.readBigUInt64BE(8));
      else if (size === 0) size = fileSize - pos;
      if (!(size >= 8)) break;
      if (first == null) first = type;
      if (type === "moov" && !moov) moov = { at: pos, size };
      if (type === "mdat" && mdatAt < 0) mdatAt = pos;
      if (type === "moof") fragmented = true;
      pos += size;
    }
    if (first !== "ftyp" || !moov || fragmented) return null;
    return { bytes: moov.size, front: mdatAt < 0 || moov.at < mdatAt };
  } finally {
    await fh.close();
  }
};

// ---------- the start, warmed ----------
const WARM_AGAIN_MS = 10 * 60 * 1000;
const warmedAt = new Map(); // key -> when
let warming = false;
// seams for the tests
let deps = {
  resolve: (id) => require("../media/scanner").resolve(id),
  jit: () => require("../media/jit"),
  ladder: () => require("../media/ladder"),
  ffmpeg: () => require("../config").ffmpegAvailable,
};

// Resolves "started" | "skipped: <why>" at once; the work itself is not waited for
// (`done`, when given, is called when it finishes — the tests use it).
const warm = (id, done = null) => {
  const skip = (why) => { if (done) done(`skipped: ${why}`); return `skipped: ${why}`; };
  try {
    if (!deps.ffmpeg()) return skip("no ffmpeg");
    if (warming) return skip("busy");
    const entry = deps.resolve(id);
    if (!entry || entry.kind !== "video") return skip("not a video");
    // an MP4's own index is megabytes: it is read when a player asks for the stream, not on a hunch
    if (MP4_LIKE.has(path.extname(entry.path).toLowerCase())) return skip("mp4");
    const st = statOf(entry.path);
    const key = `${id}-${Math.floor(st.mtimeMs)}`;
    const now = Date.now();
    if (now - (warmedAt.get(key) || 0) < WARM_AGAIN_MS) return skip("fresh");
    if (warmedAt.size > 500) warmedAt.clear();
    warmedAt.set(key, now);
    warming = true;
    (async () => {
      const jit = deps.jit();
      // Asynchronous reads: the index of an MKV sits at the far end of the file, and on a
      // spinning disk each read is a seek.
      const fh = await fs.promises.open(entry.path, "r");
      try {
        const readRange = async (start, len) => {
          const b = Buffer.alloc(len);
          await fh.read(b, 0, len, start);
          return b;
        };
        const table = await jit.tableFor(key, readRange, st.size);
        // (no table: jit will not serve this file — nothing more to make ready)
        if (table) {
          const ladder = deps.ladder();
          const facts = await ladder.probe(key, entry.path);
          if (ladder.withOthers) await ladder.withOthers(key, entry.path, facts, false);
        }
      } finally {
        await fh.close().catch(() => {});
      }
    })()
      .catch(() => {})
      .finally(() => { warming = false; if (done) done("done"); });
    return "started";
  } catch {
    return skip("error");
  }
};

module.exports = {
  inTime,
  indexInfo,
  warm,
  _internals: { setDeps: (d) => { deps = { ...deps, ...d }; }, reset: () => { warmedAt.clear(); places.clear(); warming = false; } },
};
