// DOLBY VISION PROFILE 5 → SDR, for the re-encodes (tonemap.js asks this module).
//
// Its picture has no HDR10 underneath: the three planes are I, P and T (IPT-PQ-C2,
// full range), and each was STRETCHED over the 10-bit codes, scene by scene, by curves
// that travel in the bitstream (the RPU, one NAL per picture). zscale read as BT.2020
// shows green and purple people; the fixed colour matrices without the curves show the
// right hues far too bright and tinted, differently in every scene. So:
//   1. the curves are read off the file once, without decoding it (readCurves: 2 GB/s),
//      and kept as small 1D tables with the times they change at (cache/dv5/<key>/);
//   2. lut1d applies them (sendcmd swaps the table on the picture where a scene begins);
//   3. one fixed 3D table, made here, holds everything after that: IPT → LMS (PQ) →
//      light → BT.2020 → tonemap.js's own hable curve → BT.709.
//
// The planes reach the tables untouched: mergeplanes only relabels Y, U, V as G, B, R,
// so there is no matrix to undo, every value is in 0..1 (ffmpeg's .cube reader scales
// by DOMAIN_MAX but never subtracts DOMAIN_MIN), and 16-bit integers do.
//
// The numbers: the matrices are the ones every profile 5 RPU carries (dovi_tool's
// profile 5 defaults; checked per film, see IPT) and libplacebo's LMS → BT.2020.
// Not applied: the trims for a dimmer screen (levels 2 and 8) and the per-scene peak
// (level 1); the HDR10 chain ignores their HDR10+ counterparts too.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const config = require("../config");
const lazy = require("../lib/lazy");
const cutShort = require("./cutshort");
const scannerLib = lazy(require, "./scanner");
const metadataLib = lazy(require, "./metadata");
const cpuworkLib = lazy(require, "./cpuwork");
const tonemapLib = lazy(require, "./tonemap");

const V = 1; // bump when a table or what is read changes: everything is made again
const DIR = () => path.join(config.CACHE_DIR, "dv5");

// ------------------------------------------------------------------ the 3D table
// IPT → LMS' (÷ 8192) and crosstalk-free LMS (÷ 16384), as the RPU states them.
const IPT = {
  ycc: [8192, 799, 1681, 8192, -933, 1091, 8192, 267, -5545],
  offset: [0, 1 << 27, 1 << 27],
  lms: [17081, -349, -349, -349, 17081, -349, -349, -349, 17081],
};
const LMS_TO_2020 = [[3.064397, -2.165961, 0.101557], [-0.656131, 1.785569, -0.12944], [0.017361, -0.047245, 1.029889]];
const BT2020_TO_709 = [[1.660491, -0.587641, -0.07285], [-0.12455, 1.1329, -0.008349], [-0.018151, -0.100579, 1.11873]];
const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const rows = (m, by) => [0, 3, 6].map((i) => [m[i] / by, m[i + 1] / by, m[i + 2] / by]);
const IPT_TO_LMS = rows(IPT.ycc, 8192);
const LMS_TO_709 = mul(mul(BT2020_TO_709, LMS_TO_2020), rows(IPT.lms, 16384));

const pqToNits = (e) => {
  const v = Math.pow(e < 0 ? 0 : e > 1 ? 1 : e, 32 / 2523);
  return 10000 * Math.pow(Math.max(v - 0.8359375, 0) / (18.8515625 - 18.6875 * v), 8192 / 1305);
};
// ffmpeg's tonemap=hable, and what zscale calls BT.709: zimg is display-referred, so it
// is the inverse of BT.1886 (a plain 1/2.4), not the camera's curve. Below zero it goes
// on mirrored; the result is clipped after the table, not in it.
const hable = (x) => (x * (x * 0.15 + 0.05) + 0.004) / (x * (x * 0.15 + 0.5) + 0.06) - 0.02 / 0.3;
const gamma709 = (l) => Math.sign(l) * Math.pow(Math.abs(l), 1 / 2.4);

// One reshaped I, P, T (P and T centred on 0.5) → the BT.709 signal tonemapChain
// (tonemap.js) makes of the same light: npl=100, hable on the brightest channel.
// Not clipped: between a point inside the gamut and one outside it, the straight line
// lut3d draws has to pass through the true values.
const iptToSdr = (i, p, t, peak) => {
  const lms = IPT_TO_LMS.map((r) => pqToNits(r[0] * i + r[1] * (p - 0.5) + r[2] * (t - 0.5)) / 100);
  const rgb = LMS_TO_709.map((r) => r[0] * lms[0] + r[1] * lms[1] + r[2] * lms[2]);
  const sig = Math.max(rgb[0], rgb[1], rgb[2], 1e-6);
  const k = hable(sig) / hable(peak) / sig;
  return rgb.map((x) => gamma709(x * k));
};

// 49 points a side: against the exact formula 0.07 ΔE on average, at worst 0.3 on skin and
// 1.1 in the dark, and 40 ms for ffmpeg to read (33: 0.16, 0.4 and 2.0; 65: 0.04, 0.2 and
// 0.9, but 100 ms).
const LUT_SIZE = 49;
const DEFAULT_PEAK = 10; // × 100 nits: what the tonemap filter takes for an untagged source
const lutText = async (peak = DEFAULT_PEAK, size = LUT_SIZE) => {
  const out = [`# IPT-PQ-C2 (R = T, G = I, B = P) to BT.709, hable, peak ${peak * 100} nits`, `LUT_3D_SIZE ${size}`];
  const at = (n) => n / (size - 1);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        out.push(iptToSdr(at(g), at(b), at(r), peak).map((x) => Math.min(2, Math.max(-1, x)).toFixed(5)).join(" "));
      }
    }
    await new Promise((r) => setImmediate(r)); // (3 ms a layer: the server is not held for the whole of it)
  }
  return out.join("\n") + "\n";
};

const keep = async (file, text) => {
  const tmp = `${file}.${process.pid}.part`;
  await fs.promises.writeFile(tmp, text);
  await fs.promises.rename(tmp, file);
};
const exists = (file) => fs.promises.access(file).then(() => true, () => false);
const making = new Map(); // file -> promise
const once = (file, make) => {
  if (!making.has(file)) {
    making.set(file, (async () => {
      if (await exists(file)) return file;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await keep(file, await make());
      return file;
    })().finally(() => making.delete(file)));
  }
  return making.get(file);
};
const lutFile = (peak = DEFAULT_PEAK) => once(path.join(DIR(), `sdr-v${V}-${LUT_SIZE}-p${peak}.cube`), () => lutText(peak));

// ------------------------------------------------------------------ the RPU
const bitsOf = (buf) => {
  let at = 0;
  const end = buf.length * 8;
  const u = (n) => {
    if (at + n > end) throw new Error("short RPU");
    let v = 0;
    for (; n > 0; n--, at++) v = v * 2 + ((buf[at >> 3] >> (7 - (at & 7))) & 1);
    return v;
  };
  const ue = () => {
    let zeros = 0;
    while (!u(1)) if (++zeros > 31) throw new Error("bad RPU");
    return u(zeros) + 2 ** zeros - 1;
  };
  return {
    u, ue,
    s16: () => { const v = u(16); return v > 32767 ? v - 65536 : v; },
    se: () => { const v = ue(); return v & 1 ? (v + 1) / 2 : -v / 2; },
    align: () => { at = (at + 7) & ~7; },
    skip: (n) => { at += n; },
    at: () => at,
  };
};
const near = (a, b, by) => a.every((v, i) => Math.abs(v - b[i]) <= by);

// One RPU NAL → { curves, ipt, peak }. `curves`: per plane (I, P, T) its pieces
// [{ from, c: [c0, c1, c2] }] in codes of 0..1, null when it uses something no 1D table
// can hold (MMR, an enhancement layer); `ipt`: its matrices are profile 5's own (null:
// it carries none); `peak`: the film's brightest, in 100 nits, the way ffmpeg's tonemap
// takes it from an HDR10 file's tags. `state` carries what an RPU may leave out because
// an earlier one said it. Throws on a damaged one, and { unmappable } on a curve no
// profile 5 encoder is known to write.
const cannot = (what) => Object.assign(new Error(what), { unmappable: true });
const parseRpu = (nal, state = {}) => {
  const b = [];
  for (let i = 0, z = 0; i < nal.length; i++) {
    if (z >= 2 && nal[i] === 3) { z = 0; continue; } // emulation prevention
    b.push(nal[i]);
    z = nal[i] === 0 ? z + 1 : 0;
  }
  const r = bitsOf(b);
  if (r.u(16) !== 0x7c01 || r.u(8) !== 25 || r.u(6) !== 2) throw new Error("no RPU");
  const format = r.u(11);
  r.u(8); // the RPU's own profile and level
  if (r.u(1)) {
    r.u(1);
    const float = r.u(2) === 1;
    const seq = { float, denom: float ? 0 : r.ue(), depth: 10, residual: false };
    r.u(3);
    if (!(format & 0x700)) {
      seq.depth = 8 + r.ue();
      r.ue(); r.ue(); r.u(5);
      seq.residual = !r.u(1);
    }
    state.seq = seq;
  }
  const seq = state.seq;
  if (!seq) throw new Error("no RPU header");
  const maps = state.maps || (state.maps = new Map());
  const dm = r.u(1);
  let curves = null;
  if (r.u(1)) {
    curves = maps.get(r.ue()) || null;
  } else {
    const id = r.ue();
    r.ue(); r.ue();
    if (seq.residual) return { curves: null, ipt: null, peak: 0 };
    const top = 2 ** seq.depth - 1;
    const pivots = [0, 1, 2].map(() => {
      let p = 0;
      return Array.from({ length: r.ue() + 2 }, () => (p += r.u(seq.depth)) / top);
    });
    r.ue(); r.ue();
    const f32 = new DataView(new ArrayBuffer(4));
    const coef = () => {
      if (seq.float) { f32.setUint32(0, r.u(32)); return f32.getFloat32(0); }
      return r.se() + r.u(seq.denom) / 2 ** seq.denom;
    };
    curves = pivots.map((pv) => {
      const pieces = pv.slice(0, -1).map((from) => {
        if (r.ue() !== 0) throw cannot("MMR curves");
        const order = r.ue() + 1;
        if (order === 1 && r.u(1)) throw cannot("interpolated curves");
        return { from, c: Array.from({ length: order + 1 }, coef) };
      });
      pieces.to = pv[pv.length - 1];
      return pieces;
    });
    maps.set(id, curves);
  }
  if (!dm) return { curves, ipt: null, peak: 0 };
  r.ue(); r.ue(); r.ue();
  const ycc = Array.from({ length: 9 }, r.s16);
  const offset = [r.u(32), r.u(32), r.u(32)];
  const lms = Array.from({ length: 9 }, r.s16);
  const ipt = near(ycc, IPT.ycc, 8) && near(offset, IPT.offset, 1 << 17) && near(lms, IPT.lms, 16);
  r.skip(16 * 3 + 32 + 5 + 6 + 12);
  const mastered = pqToNits(r.u(12) / 4095);
  r.u(10);
  let cll = 0;
  try {
    const blocks = r.ue();
    r.align();
    for (let k = 0; k < blocks; k++) {
      const bits = r.ue() * 8;
      const level = r.u(8);
      const from = r.at();
      if (level === 6) { r.u(32); cll = r.u(16); }
      r.skip(from + bits - r.at());
    }
  } catch {} // (the light level is a nicety; the mastering peak stands in)
  return { curves, ipt, peak: Math.floor(cll / 100) || Math.min(100, Math.round(mastered / 100)) };
};

// ------------------------------------------------------------------ the 1D tables
const POINTS = 129;
// What lut1d's input stands for: a 10-bit code v arrives as v × 64 of 65535.
const CODE_GAIN = 65535 / (1023 * 64);
const curveAt = (pieces, x) => {
  const v = Math.min(pieces.to, Math.max(pieces[0].from, x));
  let k = pieces.length - 1;
  while (k > 0 && v < pieces[k].from) k--;
  const c = pieces[k].c;
  return Math.min(1, Math.max(0, c[0] + v * (c[1] + v * (c[2] || 0))));
};
const FLAT = [0, 1, 2].map(() => Object.assign([{ from: 0, c: [0, 1] }], { to: 1 })); // no curve: the code is the value
const tableOf = (curves) => {
  const t = new Float32Array(POINTS * 3);
  for (let i = 0; i < POINTS; i++) {
    const x = Math.min(1, (i / (POINTS - 1)) * CODE_GAIN);
    for (let k = 0; k < 3; k++) t[i * 3 + k] = curveAt(curves[k], x);
  }
  return t;
};
const tableText = (t) => {
  const out = [`LUT_1D_SIZE ${POINTS}`];
  for (let i = 0; i < t.length; i += 3) out.push(`${t[i + 2].toFixed(6)} ${t[i].toFixed(6)} ${t[i + 1].toFixed(6)}`); // R = T, G = I, B = P
  return out.join("\n") + "\n";
};

// Collects a film's curves in the order its pictures are SHOWN and keeps the changes.
// add() takes them in the order they are stored; every later one is shown no earlier
// than the newest `dts`, which is what lets a picture go.
const TOLERANCE = 0.0005; // half a 10-bit code
const collector = () => {
  const cuts = []; // { t: seconds, table }
  const waiting = [];
  let lastT = null;
  let same = null; // the curves the last kept table was made from (or found equal to)
  let frames = 0;
  const show = ({ t, curves }) => {
    frames++;
    if (curves !== same) {
      const table = tableOf(curves);
      const last = cuts.length ? cuts[cuts.length - 1].table : null;
      // a film whose curves move on every picture gets coarser steps, not 170,000 files
      const tol = TOLERANCE * 2 ** Math.floor(cuts.length / 3000);
      if (!last || table.some((v, i) => Math.abs(v - last[i]) > tol)) cuts.push({ t: lastT === null ? 0 : (lastT + t) / 2, table });
      same = curves;
    }
    lastT = t;
  };
  const flush = (until = Infinity) => {
    waiting.sort((a, b) => a.t - b.t);
    while (waiting.length && waiting[0].t < until) show(waiting.shift());
  };
  return {
    peak: 0, // (readCurves: the film's, in 100 nits)
    cuts, flush, frames: () => frames, until: () => lastT || 0,
    add: (t, dts, curves) => { waiting.push({ t, curves }); if (dts !== null) flush(dts); else if (waiting.length > 32) flush(waiting[0].t + 1e-6); },
  };
};

// The file's RPUs through a collector: one ffmpeg that copies them out (nothing is
// decoded; it reads the file at the disk's speed) and prints every packet's times
// beside them. Resolves { ok, why } when the whole file has been read; `seen` is
// filled as it goes.
const io = {
  spawn: (args) => spawn(config.FFMPEG, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }),
};
const RPU_ONLY = ["-map", "0:v:0", "-c", "copy", "-bsf:v", "filter_units=pass_types=62"];
const readCurves = (file, seen, { onChild = null } = {}) =>
  new Promise((resolve) => {
    let child;
    // the first packet of the untouched stream goes beside them, as a framemd5 line: it
    // tells which layout the file has (below), so it must not wait in a buffer
    try {
      child = io.spawn(["-v", "error", "-nostdin", "-copyts", "-i", file,
        ...RPU_ONLY, "-f", "data", "pipe:1", ...RPU_ONLY, "-f", "framecrc", "pipe:2",
        "-map", "0:v:0", "-c", "copy", "-frames:v", "1", "-flush_packets", "1", "-f", "framemd5", "pipe:2"]);
    } catch (e) { return resolve({ ok: false, why: e.message }); }
    if (onChild) onChild(child);
    const state = {};
    const times = []; // { t, dts, size } of RPU packets whose bytes have not come yet
    let bytes = Buffer.alloc(0);
    let text = "";
    let tb = 0;
    let first = null; // the very first packet's time
    let prev = null; // the packet before the one being read
    let shifted = null;
    let last = null; // the last RPU's bytes and what they said
    let failed = null;
    let cut = false; // the drive dropped out: this is half a film
    let ipt = null;
    const take = () => {
      while (!failed && times.length && first !== null && bytes.length >= times[0].size) {
        const at = times.shift();
        const nal = bytes.subarray(0, at.size);
        bytes = bytes.subarray(at.size);
        // mkvmerge before version 57 put every RPU at the head of the NEXT packet: the
        // first packet then has none, and each one read belongs to the packet before.
        if (shifted === null) { shifted = at.t !== first.t; prev = first; }
        const own = shifted ? prev : at;
        prev = at;
        try {
          if (!last || !last.nal.equals(nal)) {
            const start = nal.lastIndexOf(START_CODE);
            const got = parseRpu(nal.subarray(start < 0 ? 0 : start + 3), state);
            last = { nal: Buffer.from(nal), curves: got.curves };
            if (got.peak && !seen.peak) seen.peak = got.peak;
            if (got.ipt !== null && ipt === null) ipt = got.ipt;
          }
        } catch (e) {
          if (e.unmappable) { failed = e.message; break; }
          if (!last) continue;
          // (one damaged RPU: the picture keeps the scene's curves)
        }
        if (ipt === false) failed = "not IPT";
        else if (!last.curves) failed = "no curves";
        else seen.add(own.t, at.dts, last.curves);
      }
      if (failed) { bytes = Buffer.alloc(0); try { child.kill("SIGKILL"); } catch {} }
    };
    child.stdout.on("data", (d) => { if (!failed) { bytes = bytes.length ? Buffer.concat([bytes, d]) : d; take(); } });
    child.stderr.on("data", (d) => {
      text += d;
      const lines = text.split("\n");
      text = lines.pop();
      for (const line of lines) {
        const base = /^#tb 0: (\d+)\/(\d+)/.exec(line);
        if (base) { tb = Number(base[1]) / Number(base[2]); continue; }
        const m = /^0,\s*(-?\d+|NOPTS),\s*(-?\d+|NOPTS),\s*-?\d+,\s*(\d+), (0x[0-9a-f]{8}\b|[0-9a-f]{32}\b)/.exec(line);
        if (!m) { if (cutShort(line)) cut = true; continue; }
        const sec = (s) => (s === "NOPTS" ? null : Number(s) * tb);
        const p = { dts: sec(m[1]), t: sec(m[2]) !== null ? sec(m[2]) : sec(m[1]) || 0, size: Number(m[3]) };
        if (m[4].length === 32) { if (first === null) first = p; } else times.push(p);
      }
      take();
    });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      seen.flush();
      if (failed) return resolve({ ok: false, why: failed });
      // (killed, cut short, or nothing came: another time. A file with a damaged end: what it has)
      if (code === null || cut || (code !== 0 && !seen.frames())) return resolve({ ok: false, why: `ffmpeg exited ${code}`, retry: true });
      resolve({ ok: true, why: seen.frames() ? null : "no RPU" });
    };
    child.once("error", () => finish(-1));
    child.once("close", finish);
  });
const START_CODE = Buffer.from([0, 0, 1]);

// ------------------------------------------------------------------ kept per film
// An option's value inside a filter chain: escaped for the option list, then quoted for
// the graph. And the same path as a command's argument, which is parsed once.
const slashed = (p) => (path.sep === "\\" ? p.replace(/\\/g, "/") : p);
const quoted = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const optValue = (p) => quoted(slashed(p).replace(/[\\':]/g, "\\$&"));
const argValue = (p) => quoted(slashed(p));

let parts = 0;
// One after another. A film read twice (a quiet read that ended as a stream's began) is written
// once: an encode may be opening those tables already. `again`: the part of a film read
// so far, which a later start replaces.
let writing = Promise.resolve();
const writeFilm = (...a) => (writing = writing.catch(() => {}).then(() => writeTables(...a)));
const writeTables = async (dir, cuts, peak, { again = false } = {}) => {
  if (!again && (await readFilm(dir))) return;
  const part = `${dir}-${++parts}.part`;
  await fs.promises.rm(part, { recursive: true, force: true });
  await fs.promises.mkdir(part, { recursive: true });
  const files = new Map(); // a table's text -> its number (scenes that share one)
  const lines = [];
  const at = (t) => Math.max(0, t).toFixed(6);
  for (const [i, c] of cuts.entries()) {
    const text = tableText(c.table);
    if (!files.has(text)) {
      files.set(text, files.size);
      await fs.promises.writeFile(path.join(part, `${files.size - 1}.cube`), text);
    }
    const next = cuts[i + 1];
    lines.push(`${at(c.t)}${next ? `-${at(next.t)}` : ""} [enter] lut1d file ${argValue(path.join(dir, `${files.get(text)}.cube`))};`);
  }
  await fs.promises.writeFile(path.join(part, "curves.cmd"), lines.join("\n") + "\n");
  // (`dir`: the commands name their tables by full path; a moved data folder is read again)
  await fs.promises.writeFile(path.join(part, "index.json"), JSON.stringify({ v: V, dir, cuts: cuts.length, tables: files.size, peak }));
  await fs.promises.rm(dir, { recursive: true, force: true });
  // (Windows refuses while a virus scanner reads the new tables: once more in a moment, or a film of
  // tens of GB has been read for nothing)
  for (let left = 40; ; left--) {
    try { return await fs.promises.rename(part, dir); } catch (e) {
      if (!left || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
};
// What the chain takes: the first table, the commands (none when the film has one set
// of curves) and the peak.
const filmAt = (dir, idx) => ({ first: path.join(dir, "0.cube"), cmd: idx.cuts > 1 ? path.join(dir, "curves.cmd") : null, peak: idx.peak });
const readFilm = async (dir) => {
  try {
    const idx = JSON.parse(await fs.promises.readFile(path.join(dir, "index.json"), "utf8"));
    if (idx.v !== V || (idx.cuts > 0 && idx.dir !== dir)) return null;
    return idx;
  } catch { return null; }
};
const plainFile = () => once(path.join(DIR(), `plain-v${V}.cube`), () => tableText(tableOf(FLAT)));
const plain = async () => ({ first: await plainFile(), cmd: null, peak: DEFAULT_PEAK });

const keyOf = (file, st) => crypto.createHash("md5").update(`${file}|${Math.floor(st.mtimeMs)}|${st.size}|${V}`).digest("hex").slice(0, 20);
const films = new Map(); // key -> { done: promise, seen, quiet, early: promise, child, instead, had } being read
const failed = new Map(); // key -> when reading it failed (not for every segment again)
const RETRY_MS = 5 * 60 * 1000;
// Quiet reads go one after another: an episode list asks for a whole season's pictures at once,
// and the disk is the one people are watching from.
let line = Promise.resolve();
const myTurn = () => {
  const before = line;
  let done;
  line = new Promise((r) => { done = r; });
  return before.then(() => done);
};

/** The curves that are here already, for something that is not worth reading a film for now: `early`
 *  when there are none yet (they are then read when it is quiet). */
const curvesHere = async (file) => {
  const dir = path.join(DIR(), keyOf(file, await fs.promises.stat(file)));
  const kept = await readFilm(dir);
  if (kept) return answer(kept, dir);
  curvesOf(file, { quiet: true }).catch(() => {});
  return { ...(await plain()), early: true };
};

const answer = async (idx, dir) => (idx.why && idx.why !== "no RPU" ? null : idx.cuts > 0 ? filmAt(dir, idx) : plain());
// The curves of a library file → { first, cmd, peak }, or null when this film cannot be
// mapped (its RPU says something other than profile 5's colours). Read once, kept.
//   waitMs  a stream is waiting: after this long it starts with what has been read so
//           far (`early` in the answer: the last scene's curves then go on to the end of
//           the film, so whatever is made with it must not be kept)
//   quiet   nobody waits: behind the viewers' encodes, at the lowest priority
const curvesOf = async (file, { waitMs = 0, quiet = false } = {}) => {
  const st = await fs.promises.stat(file);
  const key = keyOf(file, st);
  const dir = path.join(DIR(), key);
  const kept = await readFilm(dir);
  if (kept) return answer(kept, dir);
  let job = films.get(key);
  // A stream does not wait for a quiet read's turn: it reads for itself, and the quiet read, waiting
  // or half-way through the film, stops and takes what the stream's finds (`instead`). Side by side
  // they were the same tens of GB twice, from the disk that film is playing from.
  if (!job || (job.quiet && !quiet)) {
    if (Date.now() - (failed.get(key) || 0) < RETRY_MS) throw new Error("its curves could not be read a moment ago");
    const before = job;
    job = { seen: collector(), quiet, early: null, had: before ? before.seen : null };
    const own = job;
    films.set(key, own);
    own.done = (async () => {
      const next = quiet ? await myTurn() : null;
      let place = null;
      try {
        if (quiet) place = await cpuworkLib().background.gate("light", { label: `${path.basename(file)} (Dolby Vision curves)` });
        const at = Date.now();
        const meanwhile = quiet && (await readFilm(dir));
        if (meanwhile) return await answer(meanwhile, dir);
        if (own.instead) return own.instead;
        const got = await readCurves(file, own.seen, { onChild: (c) => { own.child = c; require("../lib/children").track(c, "dv5"); if (place) place.attach(c); } });
        if (!got.ok && got.retry && own.instead) return own.instead;
        if (!got.ok && got.retry) throw new Error(got.why);
        const cuts = got.ok ? own.seen.cuts : [];
        const peak = own.seen.peak || DEFAULT_PEAK;
        if (cuts.length) await writeFilm(dir, cuts, peak);
        else {
          await fs.promises.mkdir(dir, { recursive: true });
          await keep(path.join(dir, "index.json"), JSON.stringify({ v: V, cuts: 0, why: got.why }));
        }
        console.log(`[dv5] ${path.basename(file)}: ${cuts.length ? `${cuts.length} sets of curves over ${own.seen.frames()} pictures, peak ${peak * 100} nits` : got.why}, read in ${((Date.now() - at) / 1000).toFixed(1)} s`);
        return await answer((await readFilm(dir)) || { cuts: 0 }, dir);
      } finally {
        if (place) place.release();
        if (next) next();
        if (films.get(key) === own) films.delete(key);
      }
    })();
    own.done.catch(() => { failed.set(key, Date.now()); });
    if (before) { before.instead = own.done; if (before.child) before.child.kill("SIGKILL"); }
  }
  if (!waitMs) return job.done;
  if (job.early) return job.early;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, waitMs, "late"); });
  const got = await Promise.race([job.done, late]).finally(() => clearTimeout(timer));
  if (got !== "late") return got;
  if (!job.early) {
    job.early = (async () => {
      // (the quiet read it stopped may have come further)
      const seen = job.had && job.had.until() > job.seen.until() ? job.had : job.seen;
      const cuts = seen.cuts.slice();
      if (!cuts.length) return { ...(await plain()), early: true };
      const peak = seen.peak || DEFAULT_PEAK;
      await writeFilm(`${dir}-early`, cuts, peak, { again: true });
      console.log(`[dv5] ${path.basename(file)}: started with the curves of its first ${Math.round(seen.until())} s; the rest is still being read`);
      return { ...filmAt(`${dir}-early`, { cuts: cuts.length, peak }), early: true };
    })();
  }
  return job.early;
};

// ------------------------------------------------------------------ the chain
// `film` { first, cmd, peak } from curvesOf, `lut` from lutFile(film.peak).
// `shift`: what the job's own clock is behind the file's, in seconds (a job that starts
// at -ss counts from 0 there); the commands are in the file's time.
const chain = ({ scale, film, lut, shift = 0 }) => [
  // Relabelled first: a newer swscale refuses a frame tagged with its real matrix, and
  // as "limited range" 10-bit codes become 16-bit ones by a plain shift whatever the
  // file says (CODE_GAIN counts on it). Nothing converts by these labels.
  "setparams=range=tv:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
  scale,
  // full-size chroma straight from the scaler, in 16 bits: lut3d and zscale are twice as
  // fast there as at 10 or 12, and the average of four 10-bit pixels keeps its fraction
  "format=yuv444p16le",
  "mergeplanes=0x000102:gbrp16le",
  ...(film.cmd && shift ? [`setpts=PTS+trunc(${shift.toFixed(6)}/TB)`] : []),
  ...(film.cmd ? [`sendcmd=f=${optValue(film.cmd)}`] : []),
  `lut1d=file=${optValue(film.first)}`,
  ...(film.cmd && shift ? [`setpts=PTS-trunc(${shift.toFixed(6)}/TB)`] : []),
  `lut3d=file=${optValue(lut)}:interp=tetrahedral`,
  "zscale=min=gbr:rin=pc:tin=bt709:pin=bt709:t=bt709:p=bt709:m=bt709:r=tv",
  "format=yuv420p",
].join(",");
const FILTERS = ["setparams", "mergeplanes", "sendcmd", "lut1d", "lut3d", "zscale", "setpts"];

// ------------------------------------------------------------------ ahead of time
const isDv5 = async (file, { fresh = false } = {}) => {
  const v = (metadataLib().getCached(file) || {}).video;
  if (v ? v.hdr !== "dolby-vision" : !fresh) return false;
  if (v && v.dvProfile != null) return v.dvProfile === 5;
  // (a record from before the profile was kept, or a file that landed a moment ago)
  return tonemapLib().hdrKind(await tonemapLib().probeVideo(file)) === "dv5";
};
const prepare = async (file, o) => {
  if (!config.FFMPEG || !tonemapLib().enabled() || !(await isDv5(file, o))) return false;
  const film = await curvesOf(file, { quiet: true });
  if (film) await lutFile(film.peak);
  await tonemapLib().probeDv5(); // (timed once per machine: not while somebody waits for the picture)
  return true;
};
// A download that landed (downloads.js): its curves, before anybody presses Play.
const landed = (file) => {
  setTimeout(() => { prepare(file, { fresh: true }).catch((e) => console.warn(`[dv5] ${path.basename(file)}: ${e.message}`)); }, 5000).unref?.();
};
// Now and then: the library's profile 5 films that have no curves yet (a file copied in by
// hand), and the tables of films that are gone (never while a library folder cannot be read).
const sweep = async () => {
  if (!config.FFMPEG || !tonemapLib().enabled()) return;
  const scanner = scannerLib();
  const ids = [ // (a film's other versions too: the 2160p beside a 1080p is one of them)
    ...(scanner.index.movies || []).flatMap((m) => [m.id, ...(m.copies || [])]),
    ...(scanner.index.shows || []).flatMap((s) => (s.seasons || []).flatMap((x) => (x.episodes || []).map((e) => e.id))),
  ];
  const keepNames = new Set();
  for (const id of ids) {
    const e = scanner.resolve(id);
    if (!e || e.kind !== "video") continue;
    try {
      if (!(await prepare(e.path))) continue;
      keepNames.add(keyOf(e.path, await fs.promises.stat(e.path)));
    } catch {}
  }
  try { if (!ids.length || require("../lib/libroots").missing().length > 0) return; } catch { return; }
  let names = [];
  try { names = await fs.promises.readdir(DIR(), { withFileTypes: true }); } catch {}
  for (const n of names) {
    if (!n.isDirectory() || keepNames.has(n.name)) continue;
    const dir = path.join(DIR(), n.name);
    // (a day old: an encode that started on half-read curves still reads from its own folder)
    try { if (Date.now() - (await fs.promises.stat(dir)).mtimeMs > 24 * 3600 * 1000) await fs.promises.rm(dir, { recursive: true, force: true }); } catch {}
  }
};
const start = () => {
  const round = () => { sweep().catch(() => {}); };
  setTimeout(round, 4 * 60 * 1000).unref?.();
  setInterval(round, 6 * 3600 * 1000).unref?.();
};

module.exports = {
  chain, curvesOf, curvesHere, plain, lutFile, landed, start, FILTERS,
  _internals: { IPT, iptToSdr, lutText, parseRpu, curveAt, tableOf, tableText, collector, readCurves, writeFilm, optValue, argValue, keyOf, sweep, io, FLAT, POINTS, LUT_SIZE, DIR },
};
