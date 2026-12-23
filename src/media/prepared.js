// PREPARED FILES: what the overnight preparation made (media/overnight.js), handed
// to the player where the device cannot play the title's file as it is. One file per
// (library title, kind), in data/cache/prepared/, with an index.json. The source's
// mtime is in the name, so a replaced file never plays a copy of the old one:
//   <id>-<mtime>-copy.mp4   the picture copied
//   <id>-<mtime>-h264.mp4   1080p (never upscaled) 8-bit H.264, tone mapped
// The sound of both: AAC stereo, and Dolby Digital 5.1 beside it where the film has
// more than two channels (overnightplan.js).
// /api/item/:id?caps=<device> carries `prepared` when one of these plays DIRECTLY on
// that device and the file itself would not (overnightplan.pickReady); it is opened
// from /stream/prepared/:id?k=<kind>. Only one of the film's tracks is in it, `audioIndex`:
// another track plays the usual way.
// Making one (start) is a background ffmpeg that can be paused and stopped at any
// moment: a .part file, renamed only when whole.
"use strict";
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
const plan = require("./overnightplan");
const lazy = require("../lib/lazy");
const scannerLib = lazy(require, "./scanner");
const cpuworkLib = lazy(require, "./cpuwork");
const procpauseLib = lazy(require, "../lib/procpause");

let DIR = path.join(config.CACHE_DIR, "prepared");
const USED_SAVE_MS = 10 * 60 * 1000; // a played file's "last played" is written at most this often
const STALL_MS = 10 * 60 * 1000; // no word from ffmpeg for this long (not paused): stuck
// At the very end the whole file is written once more so that it opens at once (+faststart), and
// ffmpeg says nothing about it: 40 GB on a spinning disk take a quarter of an hour.
const LAST_STEP_MS = 90 * 60 * 1000;
const stallAfter = (progress) => (progress >= 0.95 ? LAST_STEP_MS : STALL_MS);

// A drive that drops out while a film is read ends it there, and ffmpeg calls that a success (exit 0):
// half a film. It says so in words only: "Error demuxing input file 0: Input/output error" (6),
// "Error during demuxing: …" (7), "<file>: Input/output error" (4). A film whose own file is damaged
// ("Invalid data") plays no further than that either: its copy stays.
const cutShort = (said) => /Input\/output error|Error (?:during )?demuxing[^\n]*: (?!Invalid data)/.test(said);
const CUT_SHORT = "the file could not be read to its end";

// An MP4 opens at once when its index stands in front, but the index is known only at the end:
// "faststart" then writes the whole file a second time. For a big film that is copied, that is
// most of the disk's work and up to half of the wait, so the index's room is kept free from the
// beginning: the most a picture and a piece of sound can take, about twice what they do (7 MB for
// two hours). → bytes, or 0: the second writing (a small file, or one whose length nobody knows).
const FRONT_FROM = 2 * 1024 ** 3;
const indexRoom = (m, sizeBytes, tracks = 1) => {
  const secs = (m && m.duration) || 0;
  const fps = (m && m.video && m.video.fps) || 0;
  if (!(secs > 0 && fps > 0 && sizeBytes >= FRONT_FROM)) return 0;
  const pictures = secs * fps;
  const sounds = secs * 100;
  return Math.ceil(1024 ** 2 + pictures * 40 + tracks * (sounds * 6 + Math.min(pictures, sounds) * 20));
};
const NO_ROOM = /reserved_moov_size is too small/; // (it ends as if all were well, with a file nothing opens)

let store = null;
const theStore = () => {
  if (store) return store;
  fs.mkdirSync(DIR, { recursive: true });
  const { JsonStore } = require("../lib/jsonstore");
  store = new JsonStore(path.join(DIR, "index.json"), { files: {} });
  if (!store.data.files || typeof store.data.files !== "object") store.data.files = {};
  return store;
};
const files = () => theStore().data.files;
const keyOf = (id, kind) => `${id}|${kind}`;
const fileName = (id, srcMtime, kind) => `${String(id).replace(/[^\w.-]/g, "_")}-${Math.floor(srcMtime)}-${kind}.mp4`;

// The library file behind an id, with its mtime; null when it is not in the library.
const sourceOf = (id) => {
  try {
    const e = scannerLib().resolve(id);
    if (!e || e.kind !== "video" || !e.path) return null;
    let st = null;
    try { st = scannerLib().walkedStat(e.path); } catch {}
    if (!st) st = fs.statSync(e.path);
    return { path: e.path, mtime: Math.floor(st.mtimeMs), size: st.size };
  } catch {
    return null;
  }
};

const abs = (rec) => path.join(DIR, rec.file);
const exists = (rec) => { try { return fs.statSync(abs(rec)).isFile(); } catch { return false; } };

/** Every prepared file (the index's records), newest first. */
const list = () => Object.entries(files()).map(([key, r]) => ({ key, ...r })).sort((a, b) => (b.madeAt || 0) - (a.madeAt || 0));
const usedBytes = () => list().reduce((n, r) => n + (r.bytes || 0), 0);

/** The ready files of one title: on disk, made from the file that is there now. */
const ready = (id) => {
  const src = sourceOf(id);
  if (!src) return [];
  return plan.KINDS.map((k) => files()[keyOf(id, k)]).filter((r) => r && r.srcMtime === src.mtime && exists(r));
};

/**
 * What a device plays for this title instead of its file, or null.
 *   caps      the device's report (media/avcaps.js)
 *   original  the decision for the file as it is (media/playpath.js)
 *   prefs     the person's, as that decision had them
 * → { url, kind, audioIndex, height, sizeBytes, play, why }
 */
const forItem = (id, caps, original, prefs) => {
  try {
    const have = ready(id);
    if (!have.length) return null;
    const pick = plan.pickReady(have, caps, original, prefs);
    if (!pick) return null;
    return {
      url: `/stream/prepared/${encodeURIComponent(id)}?k=${pick.kind}`,
      kind: pick.kind,
      audioIndex: pick.audioIndex || 0,
      height: (pick.facts && pick.facts.height) || 0,
      sizeBytes: pick.bytes || 0,
      play: pick.play,
      why: pick.kind === "h264" ? "a 1080p H.264 copy made overnight — no live encode" : "a copy made overnight — the picture as it is, the sound AAC: no live repackaging",
    };
  } catch {
    return null;
  }
};

/** The file for /stream/prepared/:id?k=, or null — and the record notes it was played. */
const fileFor = (id, kind) => {
  if (!plan.KINDS.includes(kind)) return null;
  const rec = files()[keyOf(id, kind)];
  if (!rec) return null;
  const src = sourceOf(id);
  if (!src || src.mtime !== rec.srcMtime || !exists(rec)) return null;
  const now = Date.now();
  if (now - (rec.usedAt || 0) > USED_SAVE_MS) { rec.usedAt = now; theStore().save(); }
  return abs(rec);
};

/** Remove one prepared file (and its record). → bytes freed */
const remove = (key, why = "") => {
  const rec = files()[key];
  if (!rec) return 0;
  let freed = 0;
  try { freed = fs.statSync(abs(rec)).size; } catch {}
  try { fs.unlinkSync(abs(rec)); } catch (e) { if (e && e.code !== "ENOENT") { console.warn(`[prepared] could not remove ${rec.file}: ${e.message} — next round`); return 0; } }
  delete files()[key];
  theStore().save();
  console.log(`[prepared] removed ${rec.label || rec.id} (${rec.kind}, ${(freed / 1e9).toFixed(2)} GB)${why ? ` — ${why}` : ""}`);
  return freed;
};

/** At boot and now and then: files nobody indexed (a crash mid-write, a lost index) go; records with no file go. */
const reconcile = (busy = new Set()) => {
  let names = [];
  try { fs.mkdirSync(DIR, { recursive: true }); names = fs.readdirSync(DIR); } catch { return { removed: 0, dropped: 0 }; }
  const known = new Set(Object.values(files()).map((r) => r.file));
  let removed = 0;
  for (const n of names) {
    if (n === "index.json" || n.startsWith("index.json")) continue;
    if (busy.has(n) || busy.has(n.replace(/\.part$/, ""))) continue;
    if (n.endsWith(".part") || (!known.has(n) && n.endsWith(".mp4"))) {
      try { fs.unlinkSync(path.join(DIR, n)); removed++; } catch {}
    }
  }
  let dropped = 0;
  for (const [k, r] of Object.entries(files())) if (!exists(r)) { delete files()[k]; dropped++; }
  if (dropped) theStore().save();
  if (removed || dropped) console.log(`[prepared] tidied the folder: ${removed} stray file${removed === 1 ? "" : "s"}, ${dropped} record${dropped === 1 ? "" : "s"} without a file`);
  return { removed, dropped };
};

/** Free space where the prepared files live (null when it cannot be read). */
const freeBytes = () => {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const s = fs.statfsSync(DIR);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
};

// ------------------------------------------------------------- making one
/**
 * The ffmpeg arguments (pure, so the tests can read them).
 *   kind "copy": -c:v copy (+ the hvc1 tag Apple and Chrome want on HEVC in MP4)
 *   kind "h264": libx264 veryfast crf 21, High profile, `vf` (the scale, and
 *                the tone map for an HDR source)
 *   `surround`: the Dolby Digital 5.1 track beside the stereo one
 *   `room`: indexRoom
 */
const argsFor = ({ src, tmp, kind, codec = null, audioIndex = 0, threads = 0, vf = null, surround = false, room = 0 }) => {
  const cap = threads > 0 ? ["-threads", String(threads)] : [];
  const track = `0:a:${Math.max(0, audioIndex | 0)}?`;
  const head = ["-v", "error", "-nostdin", "-y", ...cap, ...(threads > 0 ? ["-filter_threads", String(threads)] : []), "-i", src,
    "-map", "0:v:0", ...[track, ...(surround ? [track] : [])].flatMap((t) => ["-map", t]), "-sn", "-dn", "-map_chapters", "-1"];
  const tail = ["-c:a:0", "aac", "-b:a:0", "192k", "-ac:a:0", "2",
    ...(surround ? ["-c:a:1", "ac3", "-b:a:1", "640k", "-ac:a:1", "6", "-disposition:a:0", "default", "-disposition:a:1", "0"] : []),
    ...(room > 0 ? ["-moov_size", String(room)] : ["-movflags", "+faststart"]), "-progress", "pipe:1", "-f", "mp4", tmp];
  if (kind === "copy") return [...head, "-c:v", "copy", ...(codec === "hevc" ? ["-tag:v", "hvc1"] : []), ...tail];
  return [...head, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "8M", "-bufsize", "16M", ...cap,
    "-profile:v", "high", "-vf", vf || "scale=-2:'min(1080,ih)'", "-pix_fmt", "yuv420p", ...tail];
};

const tight = new Set(); // files whose index did not fit in its room: the second writing, next time
const seams = { spawn: (cmd, args, opts) => spawn(cmd, args, opts), now: () => Date.now() };

/**
 * Start making one. `job`: { id, kind, label, reason, persons, facts (the
 * source's), audioIndex, duration }. → a controller:
 *   { done: Promise<{ ok, bytes?, ms?, error?, stopped? }>, progress(), paused(),
 *     pause(), resume(), stop(why), pid }
 * or { error } when it cannot even start.
 */
const start = async (job, { threads = 0 } = {}) => {
  const src = sourceOf(job.id);
  if (!src) return { error: "the title is no longer in the library" };
  if (!config.FFMPEG) return { error: "this server has no ffmpeg" };
  const facts = job.facts || {};
  const out = plan.renditionFacts(job.kind, facts, { tonemap: true, track: job.audioIndex || 0 });
  if (!out) return { error: `no ${job.kind} copy can be made of this file` };
  let vf = null;
  if (job.kind === "h264") {
    vf = await require("./tonemap").mapped(src.path, `scale=-2:${out.height}`, { whole: true }).catch(() => null);
    if (!vf) return { error: "the picture is HDR and this server cannot tone map it — a grey copy would be worse than the live encode" };
  }
  fs.mkdirSync(DIR, { recursive: true });
  const name = fileName(job.id, src.mtime, job.kind);
  const final = path.join(DIR, name);
  const tmp = final + ".part";
  const room = tight.has(name) ? 0 : indexRoom({ ...facts, duration: job.duration }, plan.estimateBytes(job.kind, { sizeBytes: src.size, duration: job.duration, height: out.height }), out.audio.length);
  const args = argsFor({ src: src.path, tmp, kind: job.kind, codec: facts.video && facts.video.codec, audioIndex: job.audioIndex || 0, threads, vf, surround: out.audio.length > 1, room });
  const startedAt = seams.now();
  let child;
  try {
    child = seams.spawn(config.FFMPEG, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return { error: `ffmpeg would not start: ${e.message}` };
  }
  try { require("../lib/children").track(child, "prepared"); } catch {}
  try { cpuworkLib().background.lower(child, "prepared"); } catch {}
  const st = { progress: 0, paused: false, stopped: null, lastOutputAt: startedAt, err: "" };
  const duration = job.duration || 0;
  let buf = "";
  if (child.stdout) child.stdout.on("data", (d) => {
    st.lastOutputAt = seams.now();
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const m = /^out_time_(?:ms|us)=(\d+)/.exec(line);
      if (m && duration > 0) st.progress = Math.min(0.99, Number(m[1]) / 1e6 / duration);
    }
  });
  if (child.stderr) child.stderr.on("data", (d) => { st.lastOutputAt = seams.now(); st.err = (st.err + d.toString()).slice(-600); });
  const stall = setInterval(() => {
    if (st.paused || st.stopped) return;
    if (seams.now() - st.lastOutputAt > stallAfter(st.progress)) { st.stuck = true; st.stopped = "it made no progress"; try { child.kill("SIGKILL"); } catch {} }
  }, 30 * 1000);
  stall.unref?.();
  const done = new Promise((resolve) => {
    let ended = false;
    const finish = async (code, failure) => {
      if (ended) return;
      ended = true;
      clearInterval(stall);
      const ms = seams.now() - startedAt;
      if (!failure && code === 0 && cutShort(st.err)) failure = CUT_SHORT;
      if (!failure && NO_ROOM.test(st.err)) { tight.add(name); failure = "its index did not fit"; }
      if (!st.stopped && !failure && code === 0 && fs.existsSync(tmp)) {
        try {
          // (Windows refuses while a virus scanner reads the new file: tried for a minute)
          for (let left = 120; ; left--) {
            try { fs.renameSync(tmp, final); break; } catch (e) {
              if (!left || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
              await new Promise((r) => setTimeout(r, 500));
            }
          }
          const bytes = fs.statSync(final).size;
          const key = keyOf(job.id, job.kind);
          // a record made for the file that was here before goes with this one
          const old = files()[key];
          if (old && old.file !== name) { try { fs.unlinkSync(path.join(DIR, old.file)); } catch {} }
          files()[key] = {
            id: job.id, kind: job.kind, file: name, bytes, srcMtime: src.mtime, madeAt: seams.now(), usedAt: 0, ms,
            label: job.label || null, reason: job.reason || null, persons: (job.persons || []).slice(0, 20),
            audioIndex: job.audioIndex || 0, facts: out, episode: !!job.episode,
          };
          theStore().save();
          return resolve({ ok: true, bytes, ms });
        } catch (e) {
          try { fs.unlinkSync(tmp); } catch {}
          return resolve({ ok: false, error: `could not keep the file: ${e.message}`, ms });
        }
      }
      try { fs.unlinkSync(tmp); } catch {}
      // (stuck is a fault of this file, not somebody's wish: it is not tried again at once)
      if (st.stopped && !st.stuck) return resolve({ ok: false, stopped: st.stopped, ms });
      if (st.stuck) return resolve({ ok: false, error: st.stopped, ms });
      resolve({ ok: false, error: failure || st.err.trim().split("\n").pop() || `ffmpeg exited ${code}`, ms });
    };
    child.on("close", (code) => finish(code, null));
    child.on("error", (e) => finish(null, e.message));
  });
  const ctl = {
    pid: child.pid,
    file: name,
    done,
    progress: () => st.progress,
    paused: () => st.paused,
    // → Promise<boolean>: paused (false: it could not be — the caller stops it then)
    pause: async () => {
      if (st.paused || st.stopped) return st.paused;
      const ok = await procpauseLib().suspend(child.pid).catch(() => false);
      if (ok) st.paused = true;
      return ok;
    },
    resume: async () => {
      if (!st.paused) return true;
      const ok = await procpauseLib().resume(child.pid).catch(() => false);
      st.paused = false;
      st.lastOutputAt = seams.now();
      return ok;
    },
    stop: (why = "stopped") => {
      if (st.stopped) return;
      st.stopped = why;
      try { child.kill("SIGKILL"); } catch {}
    },
  };
  return ctl;
};

module.exports = {
  get DIR() { return DIR; }, list, usedBytes, ready, forItem, fileFor, remove, reconcile, freeBytes, start, stallAfter, cutShort, CUT_SHORT, indexRoom, NO_ROOM, sourceOf, keyOf,
  _internals: { argsFor, fileName, seams, theStore, setStore: (s) => { store = s; }, files, setDir: (d) => { DIR = d; store = null; } },
};
