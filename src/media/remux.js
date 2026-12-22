// Compatibility remux/transcode for library files, as HLS:
//   vcodec "copy" - video copied (no quality loss, fast), audio -> stereo AAC.
//     For files whose AUDIO the browser can't decode (AC-3, E-AC-3, DTS...).
//   vcodec "h264" - video -> H.264 too, for files whose VIDEO the device can't
//     decode (HEVC/AV1/10-bit on phones and most desktops).
// `ss` starts the job at an offset — the file is complete on disk, so unlike
// torrent streams any offset works (resume + far seek).
// Segments cache on disk; old jobs are pruned to bound disk usage.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
const tonemap = require("./tonemap");
// A job folder is never deleted on the event loop (lib/rmqueue.js: renamed
// away at once, deleted in the background — one rmSync of a finished job
// held the whole server for 12.8 s, measured by the load test 2026-10-18).
const { removeDir, isLeftover } = require("../lib/rmqueue");

const HLS_ROOT = path.join(config.CACHE_DIR, "hls");
const MAX_CACHED_JOBS = 3;
const IDLE_MS = 150000; // kill a remux whose player stopped requesting (>2.5 min)

// Server-survival guards (same rationale as torrent-transcode.js): uncapped
// libx264 processes starve the event loop and "freeze" the whole server.
// How many may run is the machine's encode budget (encbudget.js: its CPU
// threads and its measured encode speed, each job weighed by what it costs;
// or the admin's fixed number) — shared with the ladder's encoders and the
// torrent transcodes. Copy jobs are cheap and are not counted.
const budget = require("./encbudget");
const goodbye = require("./goodbye");
const FFMPEG_THREADS = require("../lib/cpucount").encodeThreads(); // (the CPUs this process may use; never one: lib/cpucount.js)
// "The server is busy": a refusal the routes answer 503 + Retry-After, the
// same on every route (the older single-rendition route used to say 500).
const busyError = (message) => Object.assign(new Error(message), { busy: true, retryAfter: 5 });
// Everything being encoded for viewers right now, in the budget's units:
// this module's jobs, the ladder's and the torrent side's all register
// themselves (cpuwork.js).
// (An encoder whose viewer has gone is not counted — viewer.load — and is
// stopped when a job is let in: reclaimIdle.)
const viewerLoad = () => { try { return require("./cpuwork").viewer.load(); } catch { return 0; } };
const reclaimIdle = () => { try { require("./cpuwork").viewer.reclaim(); } catch {} };

const jobs = new Map(); // dir -> {proc, done, heavy, lastAccess}

// Offsets we deliberately abandoned, and when. A request that arrives for one is
// a poll from the player we just moved off; re-creating that job would supersede
// the brand-new stream the viewer was switched to (measured on the torrent side:
// it still reproduced one poll after the retire). Refuse instead. Short-lived,
// so genuinely seeking back to that offset later still works.
const retired = new Map(); // dir -> timestamp
const RETIRED_MS = 5000;

// Jobs that died on their own (ffmpeg's exit code not 0) at this exact place:
// a failed job's dir is deleted, so the player's next playlist poll used to
// start the same ffmpeg again — on a file damaged a few seconds past the
// offset, that was a new encoder every few seconds for as long as the player
// kept asking (36 and 47 encoder starts in 150 s,
// 2026-11-28), and the picture never moved on. Now a poll never starts a job
// that has failed there (only a viewer's deliberate move — `seek` — may try
// it once more), and twice in a row is the answer for a while: the request is
// refused, and the player goes its own way.
const failed = new Map(); // dir -> { n, at }
const FAIL_LIMIT = 2;
const FAIL_MS = 10 * 60 * 1000;
const failedHere = (dir, { seek = false, now = Date.now() } = {}) => {
  const f = failed.get(dir);
  return !!f && f.n >= (seek ? FAIL_LIMIT : 1) && now - f.at < FAIL_MS;
};
const noteFailed = (dir, now = Date.now()) => {
  const f = failed.get(dir);
  failed.set(dir, { n: (f && now - f.at < FAIL_MS ? f.n : 0) + 1, at: now });
  if (failed.size > 500) for (const [k, v] of failed) if (now - v.at >= FAIL_MS) failed.delete(k);
};

// Drop a job that a newer one replaced: kill ffmpeg, and delete its dir once the
// process has let go of its files (a headless EVENT playlist left behind would
// stall every future replay at its edge).
const retire = (d, j, why = "superseded") => {
  const now = Date.now();
  for (const [k, t] of retired) if (now - t >= RETIRED_MS) retired.delete(k);
  retired.set(d, now);
  if (jobs.get(d) === j) jobs.delete(d);
  const old = j.proc;
  if (!old) return;
  old.once("close", () => {
    setTimeout(() => removeDir(d), 150);
  });
  require("../lib/children").killNow(old);
  console.log(`[remux] ${why} ${path.basename(d)}`);
};

// Boot sweep: unfinished playlists from a previous server run are stumps that
// stall every replay at their edge — any playlist without #EXT-X-ENDLIST is
// garbage. MUST run only AFTER this process wins the port (called from
// server.js's listen callback), never at module load: a second/stale instance
// that will fail to bind would otherwise delete the LIVE instance's
// in-progress transcodes (legitimately ENDLIST-less) before exiting.
const bootSweep = () => {
  try {
    for (const e of fs.readdirSync(HLS_ROOT, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const abs = path.join(HLS_ROOT, e.name);
      if (isLeftover(e.name)) { removeDir(abs); continue; } // a removal a previous run did not finish
      let done = false;
      try { done = fs.readFileSync(path.join(abs, "index.m3u8"), "utf-8").includes("#EXT-X-ENDLIST"); } catch {}
      if (!done) {
        removeDir(abs);
        console.log(`[remux] boot-swept stump ${e.name}`);
      }
    }
  } catch {}
  // The server is up: find out, in the background, whether this ffmpeg can
  // tone-map HDR re-encodes and how fast (tonemap.js — ~2s of CPU, three
  // times in the first five minutes, never again).
  tonemap.warmUp();
};

const activeTranscodes = () => {
  let n = 0;
  for (const j of jobs.values()) if (j.proc && j.heavy) n++;
  return n;
};

// Offset + copy jobs are PTS-HONEST now (S3, 2026-08-26): `-copyts` keeps the
// source's original timestamps, so the media clock IS the movie clock —
// video starts at the keyframe at/below ss, audio exactly at ss (measured:
// -ss 100 → video 93.75, audio 99.97), and the playlist routes publish the
// start position (X-Aurora-Start + EXT-X-START via streamprobe.segmentStart).
// Resetting timestamps was the whole disease both earlier failures shared;
// copyts resets nothing, so neither can recur. History preserved below so
// nobody re-fights those battles:
// Two measured failures, one per era:
// - 2026-07-25: `-ss` + `-c:v copy` emitted a partly NEGATIVE timeline
//   (fragment 0 at PTS -2.81..1.57) — MSE dropped it, hls.js re-appended in a
//   loop, playback starved after every skip.
// - 2026-08-25: with `-avoid_negative_ts make_zero` the starvation is GONE
//   (sandbox-verified, sustained playback) — but the copied timeline starts
//   at a POSITIVE offset (seg0 PTS began at 9.3s for -ss 22), and the
//   player's `startPosition: 0` made hls.js hunt a position that doesn't
//   exist for ~20s before its gap-jump kicked in; the clock then lies to the
//   scrubber by the same offset. make_zero only fixes negatives.
// effectiveVcodec is the identity now, kept because the playlist and segment
// routes must compute the SAME job dir from the same inputs or every
// segment 404s.
const effectiveVcodec = (vcodec) => vcodec;

// Level-match film audio to web expectations — see the note in
// torrent-transcode.js for the measurements behind these numbers.
const AUDIO_GAIN = "volume=4dB,alimiter=limit=0.7:level=disabled:latency=true";

// The video codec a job is asked for: "copy", "h264", or a CAPPED encode for
// a slow connection — "h264-720" / "h264-480": the same libx264 job folded
// down to that height under a bitrate ceiling (about 2.4 and 1.1 Mbit/s all
// in, against 6–15 for an untouched file). The name rides the URL's ?v= and
// the job dir, so a capped job and a full one never share segments.
const CAPS = {
  "h264-720": { h: 720, maxrate: "2200k", bufsize: "4400k", audio: "128k" },
  "h264-480": { h: 480, maxrate: "1000k", bufsize: "2000k", audio: "96k" },
};
const capOf = (vcodec) => CAPS[vcodec] || null;
const isHeavy = (vcodec) => vcodec === "h264" || !!CAPS[vcodec];
// What a route may pass through from ?v= (anything else is the full encode).
const vcodecFromQuery = (v) => (v === "copy" ? "copy" : CAPS[v] ? v : "h264");

// 4K sources can't be transcoded in real time anyway — fold anything above
// 1080p down (never upscale smaller sources). A capped job (slow connection)
// folds to its height instead.
const scaleFor = (cap) => (cap ? `scale=-2:min(${cap.h}\\,ih)` : "scale=min(1920\\,iw):-2");

// The video half of a job's ffmpeg arguments. `vf` is null for every job
// except a re-encode of an HDR source (see tonemap.js), where it is the whole
// filter chain — scale included, so there is never a second -vf. With null
// these are, byte for byte, the arguments from before tone mapping existed
// (test/tonemap.test.js holds them to that).
const videoArgsFor = (vcodec, vf = null) => {
  const cap = capOf(vcodec);
  return isHeavy(vcodec)
    ? [
        "-c:v", "libx264",
        // Only a device that cannot decode the file's own codec (HEVC, AV1,
        // 10-bit) ever gets this encode — "Original" is a bit-exact copy
        // everywhere else. So when it does happen it must look like the file:
        // crf 18 is visually transparent for H.264 (23 showed blocking and
        // smeared grain — elia: "I don't want low-bitrate artifacts"), and
        // superfast keeps real time on a modest CPU where veryfast would not.
        "-preset", require("./encbudget").presetNow() /* superfast; ultrafast while this machine is behind real time */,
        "-crf", "18",
        "-pix_fmt", "yuv420p", // fold 10-bit down to 8-bit for browsers
        "-g", "48",
        "-threads", String(FFMPEG_THREADS),
        // A capped job also holds a bitrate ceiling, so the stream fits the
        // line it is going down.
        ...(cap
          ? ["-vf", vf || scaleFor(cap), "-maxrate", cap.maxrate, "-bufsize", cap.bufsize]
          : ["-vf", vf || scaleFor(null)]),
      ]
    : ["-c:v", "copy"];
};

// Encoders running for the quality ladder (jit.js — the encoded renditions
// of a master playlist). They share the two slots: a ladder encode is a
// libx264 process like any job here. 0 unless a client uses the ladder.
const ladderEncodes = () => {
  try { return require("./jit").encodeCount(); } catch { return 0; }
};

// Live torrent-side ffmpeg jobs (they share the CPU with ours).
const torrentEncodes = () => {
  try { return require("./torrent-transcode")._internals.activeCount(); } catch { return 0; }
};

// Could this library file be HDR? Asked before a re-encode only, to keep the
// colour probe (one ffprobe, ~0.1s, cached) away from every SDR title. The
// scanner's cached probe answers for most files: `hdr` null = SDR. Entries
// cached before the scanner kept `hdr` lack the key — 8-bit is never HDR,
// 10-bit is asked. No entry at all: ask. The probe decides, not this.
const maybeHdr = (videoPath) => {
  try {
    const v = (require("./metadata").getCached(videoPath) || {}).video;
    if (!v) return true;
    if ("hdr" in v) return !!v.hdr;
    return !(v.bitDepth < 10);
  } catch {
    return true;
  }
};

// Job dir name. The bare `${id}-${mtime}` form is the original audio-only
// remux (existing cached jobs stay valid); transcodes and offset jobs get a
// suffixed dir so a cached video-copy job is never served where h264 is needed.
// `fmt` "fmp4" gets its own -f4 suffix: Apple mandates fMP4 segments for
// HEVC-in-HLS (S4), and a TS job and an fMP4 job at the same offset must
// never share a dir.
// `audio`: which of the file's audio streams the job carries (0 = the
// first, the default) — a multi-dub file is one job per chosen track.
// `snd`: the sound's tag (soundOf below — "" for stereo, as every job always
// was; "-s6" for the film's own 5.1).
const dirName = (id, mtime, vcodec = "copy", ss = 0, fmt = null, audio = 0, snd = "") =>
  (vcodec === "copy" && !ss && !fmt
    ? `${id}-${Math.floor(mtime)}`
    : `${id}-${Math.floor(mtime)}-${vcodec}-${ss}`) + (fmt === "fmp4" ? "-f4" : "") + (audio ? `-a${audio}` : "") + (/^-s[3-6]$/.test(snd || "") ? snd : "");

const jobDir = (id, mtime, vcodec, ss, fmt, audio = 0, snd = "") => path.join(HLS_ROOT, dirName(id, mtime, vcodec, ss, fmt, audio, snd));

// THE SOUND of a job (media/sound.js): `want` "mc" (the URL's &snd=mc — the
// device takes the film's own channels) keeps 5.1 as 5.1 at 192k per pair;
// otherwise stereo at 192k — the lighter encodes included, which carried
// 128k / 96k until 2026-11-29. Read from the library's probe of the file
// (cached), so the playlist and the segment routes name the same folder.
const soundOf = (videoPath, audio = 0, want = null) => {
  const sound = require("./sound");
  const w = sound.wantFromQuery(want);
  if (!w) return sound.plan({});
  return sound.plan({ ...sound.trackOf(require("./metadata").getCached(videoPath), audio), want: w });
};

// Keep an actively-watched job alive (called on segment/playlist requests),
// and remember who is reading it (`viewer`, the routes' viewerOf): whose
// goodbye may stop it (release, below).
// `file`: the segment asked for (segNNNNN) — how far the readers have got,
// for the ahead-of-the-reader rule below.
const touch = (id, mtime, vcodec, ss, fmt, audio = 0, viewer = null, file = null, snd = "") => {
  const job = jobs.get(jobDir(id, mtime, vcodec, ss, fmt, audio, snd));
  if (job) {
    job.lastAccess = Date.now();
    goodbye.note(job, viewer);
    const m = file && /^seg(\d{5})\./.exec(file);
    if (m) {
      const k = parseInt(m[1], 10);
      if (!(job.readSeg >= k)) job.readSeg = k;
      noteFetch(job, k, Date.now());
      if (job.paused || job.leadLow) pace(job); // (a reader catching up: resumed / raised at once if it must be)
    }
  }
};

// ---------- not further ahead of the reader than needed ----------
// A job ran to the end of the film once started: a copy at ~20x real time
// wrote the whole film into data/cache/hls (the load test: 1.4 GB in ten
// minutes for two viewers, on the system disk, slowing every store's fsync),
// and an encode spent the CPU on the whole film for a viewer who may stop
// after ten minutes. Now a job AHEAD_MAX segments ahead of the furthest
// segment any of its readers has asked for is PAUSED (lib/procpause.js: the
// OS suspends the process — SIGSTOP, or NtSuspendProcess on Windows — so the
// playlist, the files and ffmpeg's state are exactly where they were) and
// resumed when the reader is AHEAD_MIN segments from the end of what is
// made. If the OS will not pause it, it runs on, as before.
// (An encode's segments are about 2 s at 24 fps and 3.84 s at 25: a playlist
// that never ends keeps ffmpeg on -hls_init_time's cut. So 50 is two to three
// minutes of film, and 20 about one.)
const AHEAD_MAX = 50;
const AHEAD_MIN = 20;
// ---------- an Apple player's playlist never stands still ----------
// A job's playlist has no end while ffmpeg runs, so an iPhone re-reads it as
// one does a live stream's — and Apple's player takes such a playlist that
// stops growing for a stream that has died: it asks for no more pieces, plays
// out what it holds, and the picture stops for good with minutes of finished
// film on the server's disk. A paused encoder IS a playlist that stops
// growing, for the ~30 segments between AHEAD_MAX and AHEAD_MIN: on production
// an iPhone froze every two to five minutes of a converted film, each time
// with its encoder paused (18 of 18 freezes, 2026-12-22).
// So what an Apple player is SHOWN is a little less than what is made: the
// newest EDGE_HOLD segments past its reading are on the list, the rest is a
// reserve, and one more is let out for every segment's length that goes by —
// the list keeps growing at the film's own speed while the encoder sleeps.
// The pause and the resume are counted from what is shown, so the encoder is
// awake again well before the reserve is used up. Other players (hls.js,
// ExoPlayer) do not mind a playlist that stands still and get all of it.
const EDGE_HOLD = 12; // (under AHEAD_MIN: AHEAD_MIN - EDGE_HOLD segments are left in reserve when the encoder wakes)
const EDGE_MAX_SEC = 600; // a film left on pause: shown (and so made) this far ahead of its reader, no further
const EDGE_FRESH_MS = 30 * 1000; // a player that has not asked for this long no longer counts
const PAUSE_RETRY_MS = 60 * 1000;
const RESUME_RETRY_MS = 5 * 1000;
const procpause = require("../lib/procpause");
const madeCount = async (dir) => {
  try {
    const text = await fs.promises.readFile(path.join(dir, "index.m3u8"), "utf8");
    let n = 0;
    for (let i = text.indexOf("#EXTINF"); i >= 0; i = text.indexOf("#EXTINF", i + 7)) n++;
    return n;
  } catch { return 0; }
};
// Is this an Apple player? (Its HLS requests say AppleCoreMedia, or the
// browser's own name on an iPhone / iPad / Mac Safari.)
const isApplePlayer = (ua) => /AppleCoreMedia|\b(iPhone|iPad|iPod)\b|Apple ?TV/i.test(String(ua || "")) || (/Macintosh/.test(String(ua || "")) && /Version\/[\d.]+ .*Safari\//.test(String(ua || "")));
// Where the reader would be if the list were its reading: EDGE_HOLD behind the
// newest segment shown. -1 when no Apple player is asking.
const shownFrom = (job, now) => (job.edge && now - job.edge.askedAt < EDGE_FRESH_MS ? job.edge.n - 1 - EDGE_HOLD : -1);
// How many of the `durs.length` segments made are shown now. Never fewer than before.
const shownCount = (job, durs, now) => {
  const read = job.readSeg >= 0 ? job.readSeg : 0;
  const was = job.edge || null;
  let n = Math.max(was ? was.n : 0, read + 1 + EDGE_HOLD);
  let at = was ? was.at : now;
  if (was && n === was.n) {
    // one more for every segment's length gone by (several, if nobody asked for a while)
    let aheadSec = 0;
    for (let i = read + 1; i < n && i < durs.length; i++) aheadSec += durs[i];
    while (n < durs.length && now - at >= durs[n - 1] * 1000 && aheadSec < EDGE_MAX_SEC) {
      at += durs[n - 1] * 1000;
      aheadSec += durs[n];
      n++;
    }
  } else at = now;
  n = Math.min(n, durs.length);
  if (was && n < was.n) n = was.n;
  job.edge = { n, at: n === (was && was.n) ? was.at : at, askedAt: now };
  return n;
};
// The playlist an Apple player is given: `text` as ffmpeg wrote it, without
// the reserve. A job that is done (or not ours) is given whole.
const steadyPlaylist = (dir, text, now = Date.now()) => {
  const job = jobs.get(dir);
  if (!job || !job.proc || job.done || /#EXT-X-ENDLIST/.test(text)) return text;
  const lines = text.split("\n");
  const durs = [];
  const ends = []; // the line after each segment's own
  let d = null;
  lines.forEach((l, i) => {
    const m = /^#EXTINF:([\d.]+)/.exec(l);
    if (m) d = parseFloat(m[1]) || 0;
    else if (d != null && l.trim() && l[0] !== "#") { durs.push(d); ends.push(i + 1); d = null; }
  });
  if (!durs.length) return text;
  const n = shownCount(job, durs, now);
  if (job.paused && durs.length - n < AHEAD_MIN - EDGE_HOLD) pace(job).catch(() => {});
  return n >= durs.length ? text : `${lines.slice(0, ends[n - 1]).join("\n")}\n`;
};
const pace = async (job) => {
  if (!job.proc || job.done || job.pacing) return;
  job.pacing = true;
  try {
    const made = await madeCount(job.dir);
    const now = Date.now();
    const read = Math.max(job.readSeg >= 0 ? job.readSeg : 0, shownFrom(job, now));
    const ahead = made - 1 - read;
    // well ahead of its reader: the lowest CPU priority until the reader is
    // near again (lib/leadprio.js — Windows), so others' first segments come first
    if (!job.paused) { try { require("../lib/leadprio").step(job, job.proc && job.proc.pid, ahead); } catch {} }
    if (!job.paused && ahead >= AHEAD_MAX) {
      // (a pause the OS refused is not asked again for this job for a minute:
      // on Windows every ask is a PowerShell — lib/procpause.js has the bounds)
      if (now < (job.pauseRetryAt || 0)) return;
      if (await procpause.suspend(job.proc && job.proc.pid)) {
        job.paused = true;
        console.log(`[remux] paused ${path.basename(job.dir)} (${ahead} segments ahead of its reader)`);
      } else job.pauseRetryAt = now + PAUSE_RETRY_MS;
    } else if (job.paused && ahead < AHEAD_MIN) {
      // a resume that failed stays "paused" and is tried again — but not on
      // every segment request (the reader's asks call pace() too)
      if (now < (job.resumeRetryAt || 0)) return;
      if (!job.proc || await procpause.resume(job.proc.pid)) {
        job.paused = false;
        console.log(`[remux] resumed ${path.basename(job.dir)} (its reader is ${ahead} segments from the end)`);
      } else {
        job.resumeRetryAt = now + RESUME_RETRY_MS;
        console.warn(`[remux] resuming ${path.basename(job.dir)} failed — tried again in ${RESUME_RETRY_MS / 1000} s`);
      }
    }
  } finally {
    job.pacing = false;
  }
};
setInterval(() => {
  for (const job of jobs.values()) if (job.proc && !job.done) pace(job).catch(() => {});
}, 5000).unref?.();
// The same for the playlist route, which knows the job by the dir ensure()
// answered with.
const noteViewer = (dir, viewer) => goodbye.note(jobs.get(dir), viewer);
// Which run of the job this is (its start time): the same folder can be made a
// second time — after a restart of the server, or an idle stop — and then
// begins again at its first segment. The player compares it (X-Aurora-Job).
// null: nothing is being made here (a finished film's folder is complete).
const jobStamp = (dir) => { const j = jobs.get(dir); return j && !j.done ? j.startedAt || null : null; };

// A viewer LEFT this file (the TV's player closed, or went on to the next
// episode — api.playBye): its offset jobs that nobody else is in stop now,
// instead of holding an encoder slot until the idle sweep (IDLE_MS) or the
// next seek. Whose goodbye it is: media/goodbye.js. Stopped like a
// superseded offset (retire: killed, the stump removed, and a late poll from
// the player that just left refused for a few seconds). → how many stopped.
const release = (id, mtime, viewer, now = Date.now()) => {
  const prefix = `${id}-${Math.floor(mtime)}`;
  const mine = [];
  for (const [d, j] of jobs) {
    const base = path.basename(d);
    if (base === prefix || base.startsWith(`${prefix}-`)) mine.push([d, j]);
  }
  const stop = goodbye.toStop(mine, viewer, now);
  for (const d of stop) {
    const j = jobs.get(d);
    if (j) retire(d, j, "its viewer left:");
  }
  return stop.length;
};

// Kill remuxes whose player has gone away so ffmpeg doesn't keep running.
setInterval(() => {
  const now = Date.now();
  for (const [dir, job] of jobs) {
    if (job.proc && now - (job.lastAccess || 0) > IDLE_MS) {
      require("../lib/children").killNow(job.proc);
      jobs.delete(dir);
      // (after the process has let go of its files)
      const p = job.proc;
      if (p && p.exitCode === null) p.once("close", () => removeDir(dir)); else removeDir(dir);
      console.log(`[remux] idle-killed ${path.basename(dir)}`);
    }
  }
}, 30000).unref?.();

const pruneOld = (keepDir) => {
  try {
    const dirs = fs
      .readdirSync(HLS_ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !isLeftover(e.name))
      .map((e) => {
        const abs = path.join(HLS_ROOT, e.name);
        return { abs, mtime: fs.statSync(abs).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const d of dirs.slice(MAX_CACHED_JOBS)) {
      if (d.abs === keepDir) continue;
      // In use? Leave it. `proc` alone isn't enough: a job that already FINISHED
      // has proc === null while the viewer is still watching its segments, and
      // two more seeks were enough to prune that dir out from under them.
      const j = jobs.get(d.abs);
      if (j && (j.proc || Date.now() - (j.lastAccess || 0) < IDLE_MS)) continue;
      removeDir(d.abs);
      jobs.delete(d.abs); // drop the finished-job Map entry along with its dir
    }
  } catch {}
};

// Ensure an HLS remux/transcode job exists for this video. Resolves with the
// job dir once the playlist file is available (job continues in background).
//
// A re-encode of a file that may be HDR first learns the file's colours
// (tonemap.sourceFacts — one cached ffprobe, never a rejection), then runs the
// same synchronous job logic as everything else. Copy jobs, SDR files and
// AURORA_TONEMAP=0 go straight through, exactly as before.
const ensure = (videoPath, id, opts = {}) => {
  if (!isHeavy(opts.vcodec || "copy") || !tonemap.enabled() || !maybeHdr(videoPath)) {
    return ensureJob(videoPath, id, opts, null);
  }
  let mtime = 0;
  try {
    mtime = fs.statSync(videoPath).mtimeMs;
  } catch {
    return ensureJob(videoPath, id, opts, null); // rejects "Video not found"
  }
  // A job that is already there (every playlist refresh) needs no colours —
  // it is reused as it is, synchronously as before.
  const dir = jobDir(
    id, mtime, opts.vcodec,
    Math.max(0, Math.floor(Number(opts.ss) || 0)),
    opts.fmt === "fmp4" ? "fmp4" : null,
    Math.max(0, Math.min(31, parseInt(opts.audio, 10) || 0)),
    soundOf(videoPath, Math.max(0, Math.min(31, parseInt(opts.audio, 10) || 0)), opts.snd).tag,
  );
  const live = jobs.get(dir);
  if ((live && live.proc) || fs.existsSync(path.join(dir, "index.m3u8"))) {
    return ensureJob(videoPath, id, opts, null);
  }
  return tonemap.sourceFacts(`${videoPath}:${mtime}`, videoPath).then((f) => ensureJob(videoPath, id, opts, f));
};

const ensureJob = (videoPath, id, { vcodec = "copy", ss = 0, seek = false, fmt = null, vtag = false, audio = 0, snd = null, viewer = null } = {}, hdrFacts = null) => {
  audio = Math.max(0, Math.min(31, parseInt(audio, 10) || 0));
  const sound = soundOf(videoPath, audio, snd);
  let mtime = 0;
  try {
    mtime = fs.statSync(videoPath).mtimeMs;
  } catch {
    return Promise.reject(new Error("Video not found"));
  }
  ss = Math.max(0, Math.floor(Number(ss) || 0));
  vcodec = effectiveVcodec(vcodec, ss);
  if (fmt !== "fmp4") fmt = null;
  // Disk guard (learned 2026-08-26 the ENOSPC way: a full disk truncates
  // store writes into "corrupt" pieces and kills segment muxing with noise
  // instead of answers). Refuse loudly while there is still headroom.
  // (the free space as last read, kept fresh off the event loop: lib/disk.js freeBytesCached)
  if (require("../lib/disk").freeBytesCached(HLS_ROOT) < 2 * 1024 * 1024 * 1024) {
    return Promise.reject(new Error("Server disk is nearly full — free space to stream"));
  }
  const heavy = isHeavy(vcodec);
  const cap = capOf(vcodec);

  const dir = jobDir(id, mtime, vcodec, ss, fmt, audio, sound.tag);
  const playlist = path.join(dir, "index.m3u8");

  // A poll from the stream we just moved off (see `retired`) must not resurrect
  // it: its dir is being torn down, so there is nothing here worth serving.
  if (!seek && Date.now() - (retired.get(dir) || 0) < RETIRED_MS) {
    return Promise.reject(new Error("Transcode was superseded"));
  }

  // A new job for a file whose previous job is still running means the player
  // moved on (far seek / resume) — the old ffmpeg is abandoned but would hold
  // its concurrency slot and keep writing segments for up to IDLE_MS, which
  // made the 2-slot cap reject the very next seek ("part isn't ready yet").
  //
  // The kill is DEFERRED for any job that already has a playlist, because that
  // is probably the stream the viewer is watching right now and its player keeps
  // polling that playlist while the seek waits. Deleting it up-front made the
  // poll re-create the job, which then superseded the job the seek wanted — the
  // seek failed and playback restarted with an empty buffer (diagnosed on the
  // torrent side; identical structure here). A job with no playlist yet has no
  // viewer, so it can go immediately and free its slot.
  // Only the viewer's own: a job somebody else is watching the same film from
  // goes on (two devices in one film used to stop each other's stream).
  // ONLY a deliberate move by the viewer (`seek`) retires another offset — a
  // background playlist poll that re-creates a died job would otherwise kill the
  // seek in flight (diagnosed on the torrent side; identical structure here).
  const samePrefix = `${id}-${Math.floor(mtime)}`;
  const victims = [];
  if (seek) {
    for (const [d, j] of jobs) {
      if (d === dir || !j.proc || (viewer && goodbye.othersIn(j, viewer))) continue;
      const base = path.basename(d);
      if (base !== samePrefix && !base.startsWith(`${samePrefix}-`)) continue;
      if (fs.existsSync(path.join(d, "index.m3u8"))) victims.push([d, j]);
      else retire(d, j);
    }
  }

  const retireVictims = () => {
    for (const [d, j] of victims) if (jobs.get(d) === j) retire(d, j);
  };

  // Finished or in-progress job with a playlist already on disk. Checked AFTER
  // the loop above so a deliberate move still retires what it replaces no matter
  // which request lands first (the player fires its claim and its playlist load
  // together).
  if (fs.existsSync(playlist)) {
    // A playlist request means a player is still on this stream — mark it in
    // use, or the idle sweeper kills ffmpeg mid-watch. Only segment requests
    // used to count, and hls.js stops fetching those once its buffer is full
    // (or the viewer pauses), which reaped the transcode out from under it.
    const running = jobs.get(dir);
    if (running) running.lastAccess = Date.now();
    retireVictims();
    return Promise.resolve(dir);
  }

  // Reuse an in-flight job only if it's still valid (running, or playlist still
  // present) — a finished job whose dir was pruned leaves a stale promise.
  if (jobs.has(dir)) {
    const j = jobs.get(dir);
    if (j.proc) {
      j.lastAccess = Date.now();
      j.ready.then(retireVictims, () => {});
      return j.ready;
    }
    jobs.delete(dir);
  }

  // (failed here: never again for a poll, and after twice not for a seek
  // either, for a while — see `failed`; a 404, as for anything this file
  // cannot be served as: the player does not ask again)
  if (failedHere(dir, { seek })) return Promise.reject(Object.assign(new Error("This part of the file could not be prepared — it failed here"), { status: 404 }));

  // Hard cap on simultaneous h264 transcodes — refuse rather than spawning
  // another libx264 and freezing the machine. The jobs THIS request is taking
  // over from don't count: they are the same viewer's old position, kept alive
  // only until this one is ready (see above). Counting them meant one viewer
  // watching a transcode could never seek — their own stream held a slot and
  // their seek was refused with "busy transcoding" (measured live).
  const handoff = victims.reduce((n, [, j]) => n + (j.heavy ? 1 : 0), 0);
  const handoffCost = victims.reduce((n, [, j]) => n + (j.heavy && j.proc ? j.cost || budget.unit() : 0), 0);
  // What this job would cost the machine: the source's size, codec and frame
  // rate (the scanner's probe), the height it is folded to, tone mapping when
  // the source is HDR.
  const srcMeta = heavy ? require("./metadata").getCached(videoPath) || {} : {};
  const spec = {
    srcW: srcMeta.width, srcH: srcMeta.height, codec: srcMeta.video && srcMeta.video.codec, fps: srcMeta.fps || (srcMeta.video && srcMeta.video.fps),
    outH: cap ? cap.h : 0, tonemap: !!(hdrFacts && tonemap.enabled() && tonemap.isHdr(hdrFacts)), legacy: true,
  };
  const cost = heavy ? budget.costFor(spec) : 0;
  const memMb = heavy ? budget.memOf(spec) : 0;
  // A capped job is a courtesy to a slow line, not a need: the same title
  // plays without it. It never takes the LAST of the room — that stays free
  // for a device that cannot play its file any other way.
  if (heavy) {
    const a = budget.admit({ cost, memMb, running: Math.max(0, viewerLoad() - handoffCost), essential: !cap, replacing: handoff > 0 });
    if (!a.ok) {
      try { require("../lib/signals").hit("no-encoder", cap ? "lighter" : "transcode"); } catch {}
      return Promise.reject(busyError(cap ? "Server is busy — the lighter stream isn't available right now" : "Server is busy transcoding other streams — try again in a moment"));
    }
    reclaimIdle();
  }

  fs.mkdirSync(dir, { recursive: true });
  pruneOld(dir);

  // An HDR source being re-encoded gets ONE filter chain: this job's own
  // scale first, then the tone map (tonemap.js decides, and says no for SDR,
  // for a host that is too slow, and with AURORA_TONEMAP=0). null = the
  // arguments this job always had.
  const vf = heavy
    ? tonemap.vfFor(hdrFacts, {
        scale: scaleFor(cap),
        outHeight: cap ? cap.h : 0,
        // another encode already running, here or on the torrent side: two
        // tone-mapped 2160p jobs at once measured 1.1x real time each
        busy: activeTranscodes() + ladderEncodes() - handoff + torrentEncodes() > 0,
        label: path.basename(videoPath),
      })
    : null;
  const videoArgs = videoArgsFor(vcodec, vf);

  const proc = spawn(
    config.FFMPEG,
    [
      "-v", "error",
      // -ss before -i: fast input seek; the file is complete so any offset
      // works. Copy jobs add -noaccurate_seek: without it ffmpeg trims audio
      // to exactly ss while the copied video rolls back to its keyframe —
      // seg0's audio then starts MID-FRAGMENT and hls.js refuses to append
      // it until the next playlist reload (a reproducible ~20s stall,
      // 2026-08-26). Aligned from the keyframe, playback starts instantly,
      // landing at most one GOP early — same direction as the player's own
      // target-2s bias, and the PTS-honest clock stays exact.
      ...(ss > 0 ? (heavy ? ["-ss", String(ss)] : ["-noaccurate_seek", "-ss", String(ss)]) : []),
      // an encode's decoder: a few threads, not one per CPU (ladder.decodeThreads —
      // the same speed, 20–40% less memory)
      ...(heavy ? ["-threads", String(require("./ladder")._internals.decodeThreads({ width: srcMeta.width, height: srcMeta.height }))] : []),
      "-i", videoPath,
      "-map", "0:v:0", "-map", `0:a:${audio}`,
      ...videoArgs,
      // An ENCODE's sound starts at 0 with its picture, whatever the file has
      // there. Where the source has no audio for the first seconds after the
      // seek point (a damaged stretch, a late-starting track), the first
      // segments used to come out video-only — and hls.js, having built its
      // buffers for a film with no sound, cannot add an audio track when the
      // sound turns up in segment 3: every append failed and the player went
      // round its recovery loop forever (found 2026-10-05 switching quality
      // 22s into a file with a bad cluster there). first_pts=0 fills the hole
      // with silence. Encodes only: a copy job keeps the source's own clock.
      // the sound (soundOf: the film's own channels when asked, 192k per pair;
      // stereo 192k — the capped encodes too: never under 192k, elia
      // 2026-11-29; see ladder.js rateFor)
      ...require("./sound").args(sound),
      "-af", heavy ? `aresample=async=1:first_pts=0,${AUDIO_GAIN}` : AUDIO_GAIN,
      // PTS must start at 0: native HLS players (iPhone) use raw segment PTS
      // for the clock; the muxer's default ~1.4s delay skewed subtitles and
      // the scrubber on iOS relative to desktop. Measured 2026-07-24.
      "-muxdelay", "0", "-muxpreload", "0",
      // Offset copy jobs keep the source's real timestamps (see the
      // effectiveVcodec note) — the media timeline becomes content time.
      ...(ss > 0 && !heavy && fmt !== "fmp4" ? ["-copyts"] : []),
      "-f", "hls",
      "-hls_time", "6",
      // Short first segments so playback can start as soon as ~2s is encoded
      // instead of waiting for a full 6s segment. (Going below 2 buys nothing:
      // segments can only split on keyframes and -g 48 makes a 2s GOP.)
      "-hls_init_time", "2",
      "-hls_playlist_type", "event",
      "-hls_flags", "independent_segments+temp_file",
      // fMP4 segments when asked (Apple requires them for HEVC-in-HLS — S4);
      // TS otherwise, which hls.js's transmuxer prefers.
      ...(fmt === "fmp4"
        ? ["-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4", // (a bare name — see the playlist argument below)
           // Apple requires the hvc1 sample tag for HEVC fMP4 (ffmpeg
           // defaults to hev1, which iOS refuses).
           ...(vtag && !heavy ? ["-tag:v", "hvc1"] : []),
           "-hls_segment_filename", path.join(dir, "seg%05d.m4s")]
        : ["-hls_segment_filename", path.join(dir, "seg%05d.ts")]),
      // ffmpeg puts the fMP4 init file in the PLAYLIST's folder, which it finds
      // by the last "/" in this argument. A full path for the init file was
      // joined onto that folder and failed every fMP4 job on Linux ("Could not
      // write header", production 2026-10-10); it only worked on Windows because
      // a back-slashed playlist path has no "/" to find. So: a bare init name,
      // and the playlist with forward slashes — the same on both.
      fmt === "fmp4" ? playlist.replace(/\\/g, "/") : playlist,
    ],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }
  );
  // Keep node responsive: ffmpeg yields CPU to the server under contention.
  require("../lib/children").track(proc, "remux");
  // It starts at NORMAL priority and steps down to the viewers' own
  // (lib/prio.js: below normal where it can be raised again; on Linux without
  // root it stays at normal) once its playlist is out — see job.ready below.
  // It used to be below normal from its first instruction: on a busy Windows
  // box a below-normal process may not run for a long time, and a COPY start
  // or a TV seek waited 20 s and failed "Remux did not start in time" (seen
  // by the TV 5.7.1 rig: three seeks in a row after a freeze, and a fresh
  // copy start while the PC was loaded) — the same starvation jit's
  // producers had before they kept normal priority for their first segment.
  // a re-encode is somebody watching: background work stands back (cpuwork.js)
  // `idle` while PAUSED far ahead of its reader (procpause, see pace): a
  // suspended encoder takes no CPU, and it used to count all the same — on a
  // small machine (one or two encoders) the next viewer who needed an encode
  // was refused for as long as it slept: "Server is busy" on every rendition,
  // the picture frozen for minutes (measured: tools/stall-rig, a 4-CPU
  // instance). It counts again the moment it is resumed.
  if (heavy) { try { require("./cpuwork").viewer.track(proc, { kind: "transcode", label: path.basename(videoPath), cost, memMb, encoder: vf ? "x264 on the CPU, tone-mapped" : "x264 on the CPU", why: "the single-rendition route (the TV's offsets) encodes on the CPU", idle: () => !!(jobs.get(dir) && jobs.get(dir).proc === proc && jobs.get(dir).paused) }); } catch {} }

  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d.toString()));

  const job = { proc, done: false, heavy, cost, lastAccess: Date.now(), startedAt: Date.now(), dir, readSeg: -1, paused: false };
  job.ready = new Promise((resolve, reject) => {
    // resolve as soon as the playlist appears so playback starts immediately
    const started = Date.now();
    const check = setInterval(() => {
      if (fs.existsSync(playlist)) {
        clearInterval(check);
        resolve(dir);
      } else if (Date.now() - started > 20000) {
        clearInterval(check);
        reject(new Error("Remux did not start in time"));
      }
    }, 100); // the playlist gate is on every seek's critical path — poll tight

    proc.on("error", (err) => {
      clearInterval(check);
      reject(err);
    });
    proc.on("close", (code) => {
      job.done = true;
      job.proc = null;
      // code null = killed on purpose (idle sweeper) — not a failure.
      if (code !== 0 && code !== null) {
        console.error(`Remux failed for ${videoPath}:`, stderr.slice(-300));
        noteFailed(dir);
        // a tone-mapped job that died in its filters: this source goes back
        // to the plain encode for every later job (see tonemap.veto)
        if (vf) tonemap.veto(hdrFacts, stderr);
        clearInterval(check);
        // A partial playlist is a stump that stalls on every replay — evict
        // and delete so the next request re-remuxes from scratch.
        if (jobs.get(dir) === job) jobs.delete(dir);
        if (!fs.existsSync(playlist)) {
          reject(new Error("Remux failed"));
        } else {
          removeDir(dir);
        }
      } else if (code === 0) {
        failed.delete(dir);
        console.log(`Remux complete: ${path.basename(videoPath)}`);
      }
    });
  });

  // Evict a failed job (kill ffmpeg, drop from the Map) so one bad file doesn't
  // stay permanently unplayable via a cached rejected promise.
  job.ready.catch(() => {
    if (jobs.get(dir) === job) jobs.delete(dir);
    require("../lib/children").killNow(proc);
  });

  // Retire the job(s) this one replaced, but only now that this playlist exists
  // (see the supersede loop). If this job never gets there, they keep running —
  // whatever the viewer was already watching survives the failed seek.
  if (victims.length) job.ready.then(retireVictims, () => {});

  // Somebody is waiting for this job's first segment (a TV's start, seek or
  // resume): CPU encoders far enough ahead of their own viewers stand still
  // until it is out (lib/startfirst.js). A re-encode is one of those itself,
  // once its own playlist is there and its viewer two segments behind.
  const sf = require("../lib/startfirst");
  const first = sf.wait(path.basename(dir));
  job.ready.then(() => {
    job.readyDone = true;
    first.end();
    // its first segment is out: from here it yields to the server and to
    // whoever else is waiting (unless held, or lowered far ahead — those put
    // back their own priority)
    if (job.proc === proc && !job.sfHeld && !job.leadLow) { try { os.setPriority(proc.pid, require("../lib/prio").viewer()); } catch {} }
  }, () => first.end());
  if (heavy) {
    try {
      sf.track(job, {
        child: proc, label: path.basename(dir),
        aheadSec: () => aheadOf(job, Date.now()),
        waited: () => !job.readyDone,
        pausedElsewhere: () => !!job.paused,
        refresh: () => readEnds(job),
        priority: () => (job.leadLow ? os.constants.priority.PRIORITY_LOW : require("../lib/prio").viewer()),
      });
    } catch {}
  }

  goodbye.note(job, viewer);
  jobs.set(dir, job);
  return job.ready;
};

// ---------- how far ahead of its viewer (lib/startfirst.js) ----------
// The film a job has made (the playlist's segment ends, cumulative — read
// when asked, off the loop) beyond where its viewer is WATCHING, estimated
// from the end of the first segment it fetched at the time of fetching,
// moving at real time: never ahead of the truth (the viewer started inside
// that segment, after it arrived, and stands still when it pauses or
// stalls), so "made beyond it" is never overstated. A fetch that skips ahead
// (a seek inside the playlist) moves the estimate on. -Infinity while that
// cannot be said: no playlist read yet, nothing fetched yet.
const readEnds = async (job) => {
  if (job.endsReading) return;
  job.endsReading = true;
  try {
    const text = await fs.promises.readFile(path.join(job.dir, "index.m3u8"), "utf8");
    const ends = [];
    let t = 0;
    for (const m of text.matchAll(/#EXTINF:([\d.]+)/g)) { t += parseFloat(m[1]) || 0; ends.push(t); }
    job.segEnds = ends;
  } catch {} finally { job.endsReading = false; }
};
const watchedAt = (job, now) => {
  const rd = job.rd;
  if (!rd || !job.segEnds) return null;
  const end = job.segEnds[rd.seg];
  if (end == null) return null;
  return Math.max(rd.base, end + (now - rd.at) / 1000);
};
const aheadOf = (job, now) => {
  if (!job.proc || job.done || !job.readyDone || !job.segEnds || !job.segEnds.length) return -Infinity;
  const p = watchedAt(job, now);
  return p == null ? -Infinity : job.segEnds[job.segEnds.length - 1] - p;
};
const noteFetch = (job, k, now) => {
  const rd = job.rd;
  if (rd && k < rd.last + 2) { rd.last = Math.max(rd.last, k); return; }
  const was = rd ? watchedAt(job, now) : null;
  job.rd = { seg: k, at: now, last: k, base: was == null ? -Infinity : was };
};

// A job dir name as dirName() writes it — including the capped encodes
// (id-mtime-h264-480-30). The segment route refuses anything else, so a name
// this pattern doesn't know is a stream whose every segment 404s.
const DIR_RE = /^[a-z0-9]+-\d+(-(?:h264(?:-(?:720|480))?|copy)-\d+)?(-f4)?(-a\d+)?(-s[3-6])?$/;
const validDir = (dir) => DIR_RE.test(dir);

const filePath = (dir, file) => {
  // strict names only: index.m3u8 / segNNNNN.ts / fMP4's segNNNNN.m4s + init.mp4
  if (!/^(index\.m3u8|seg\d{5}\.(ts|m4s)|init\.mp4)$/.test(file)) return null;
  if (!validDir(dir)) return null;
  const abs = path.join(HLS_ROOT, dir, file);
  return fs.existsSync(abs) ? abs : null;
};

const liveCount = () => { let n = 0; for (const j of jobs.values()) if (j.proc) n++; return n; };
// Every ffmpeg running here, with its age and how long since a player last
// asked for it (the healer's "stuck helper" check).
const helpers = (now = Date.now()) => {
  const out = [];
  for (const [dir, j] of jobs) if (j.proc) out.push({ kind: "remux", name: path.basename(dir), startedAt: j.startedAt || 0, idleMs: now - (j.lastAccess || now), enc: !!j.heavy });
  return out;
};
// For the healer: how many encode slots are taken, of how many.
// (`own`: this module's alone — jit.js adds its own to it for its cap)
// `max`: how many standard transcodes fit this machine right now (the
// number the admin page shows); `load` / `capacity`: the same in the
// budget's own units, for whoever wants the detail.
const encodeLoad = () => ({ active: activeTranscodes() + ladderEncodes(), own: activeTranscodes(), max: budget.slots(), load: Math.round(viewerLoad() * 100) / 100, capacity: budget.capacity() });
// A folder's size, asked of the OS off the event loop (the sweeps below).
const dirBytes = async (abs) => {
  let n = 0;
  let newest = 0;
  let list = [];
  try { list = await fs.promises.readdir(abs); } catch { return { size: 0, newest: 0 }; }
  for (const f of list) {
    try {
      const st = await fs.promises.stat(path.join(abs, f));
      n += st.size;
      if (st.mtimeMs > newest) newest = st.mtimeMs;
    } catch {}
  }
  return { size: n, newest };
};
// Finished streams nobody is watching any more, removed (the healer calls
// this when the disk is tight; in normal times the newest few are kept so a
// re-open is instant). Resolves with the bytes freed, roughly. Async: the
// sizes are asked off the event loop, the folders removed in the background.
const sweepIdle = async () => {
  let freed = 0;
  let list = [];
  try { list = await fs.promises.readdir(HLS_ROOT, { withFileTypes: true }); } catch { return 0; }
  for (const e of list) {
    if (!e.isDirectory()) continue;
    const abs = path.join(HLS_ROOT, e.name);
    const j = jobs.get(abs);
    if (j && (j.proc || Date.now() - (j.lastAccess || 0) < IDLE_MS)) continue;
    freed += (await dirBytes(abs)).size;
    const again = jobs.get(abs); // (taken again while we looked?)
    if (again && (again.proc || Date.now() - (again.lastAccess || 0) < IDLE_MS)) continue;
    removeDir(abs);
    jobs.delete(abs);
  }
  return freed;
};
// A finished stream is kept so that re-opening the title is instant — but
// "the newest three" has no clock on it: three films streamed once in August
// were still holding 1.6 GB in October (found 2026-10-06). A stream nobody
// has touched for a day is not coming back to it; the healer calls this
// every round. Never a folder with a live job. Returns bytes freed, roughly.
const sweepStale = async (maxAgeMs = 24 * 3600 * 1000) => {
  let freed = 0;
  let list = [];
  try { list = await fs.promises.readdir(HLS_ROOT, { withFileTypes: true }); } catch { return 0; }
  for (const e of list) {
    if (!e.isDirectory()) continue;
    const abs = path.join(HLS_ROOT, e.name);
    const j = jobs.get(abs);
    if (j && (j.proc || Date.now() - (j.lastAccess || 0) < IDLE_MS)) continue;
    let dirM = 0;
    try { dirM = (await fs.promises.stat(abs)).mtimeMs; } catch { continue; }
    const { size, newest } = await dirBytes(abs);
    if (Date.now() - Math.max(dirM, newest) < maxAgeMs) continue;
    const again = jobs.get(abs);
    if (again && (again.proc || Date.now() - (again.lastAccess || 0) < IDLE_MS)) continue;
    removeDir(abs);
    jobs.delete(abs);
    freed += size;
  }
  return freed;
};
module.exports = { AHEAD_MAX, AHEAD_MIN, EDGE_HOLD, pace, isApplePlayer, steadyPlaylist, ensure, touch, soundOf, noteViewer, jobStamp, release, filePath, dirName, effectiveVcodec, vcodecFromQuery, bootSweep, liveCount, helpers, encodeLoad, sweepIdle, sweepStale, HLS_ROOT, _internals: { CAPS, capOf, isHeavy, validDir, videoArgsFor, scaleFor, maybeHdr, jobs, aheadOf, noteFetch, readEnds, failed, failedHere, noteFailed, FAIL_LIMIT, FAIL_MS } };
