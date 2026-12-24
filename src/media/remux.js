// Compatibility remux/transcode for library files, as HLS:
//   vcodec "copy"  video copied, audio -> AAC: for files whose AUDIO the browser
//                  can't decode (AC-3, E-AC-3, DTS...)
//   vcodec "h264"  video -> H.264 too, for files whose VIDEO the device can't
//                  decode (HEVC/AV1/10-bit on phones and most desktops)
// `ss` starts the job at an offset: the file is complete on disk, so any offset
// works (resume + far seek). Segments cache on disk; old jobs are pruned.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
const tonemap = require("./tonemap");
// A job folder is never deleted on the event loop (lib/rmqueue.js: renamed away at
// once, deleted in the background): one rmSync of a finished job can hold the whole
// server for 12 s.
const { removeDir, isLeftover } = require("../lib/rmqueue");

const HLS_ROOT = path.join(config.CACHE_DIR, "hls");
const MAX_CACHED_JOBS = 3;
const IDLE_MS = 150000; // kill a remux whose player stopped requesting (>2.5 min)

// Uncapped libx264 processes starve the event loop and "freeze" the whole server.
// How many may run is the machine's encode budget (encbudget.js), shared with the
// ladder's encoders and the torrent transcodes. Copy jobs are cheap and are not
// counted.
const budget = require("./encbudget");
const goodbye = require("./goodbye");
const FFMPEG_THREADS = require("../lib/cpucount").encodeThreads(); // (the CPUs this process may use; never one: lib/cpucount.js)
// "The server is busy": a refusal the routes answer 503 + Retry-After.
const busyError = (message) => Object.assign(new Error(message), { busy: true, retryAfter: 5 });
// Everything being encoded for viewers right now, in the budget's units: this
// module's jobs, the ladder's and the torrent side's all register themselves
// (cpuwork.js). An encoder whose viewer has gone is not counted, and is stopped when
// a job is let in (reclaimIdle).
const viewerLoad = () => { try { return require("./cpuwork").viewer.load(); } catch { return 0; } };
const reclaimIdle = () => { try { require("./cpuwork").viewer.reclaim(); } catch {} };

const jobs = new Map(); // dir -> {proc, done, heavy, lastAccess}

// Offsets we deliberately abandoned, and when. A request that arrives for one is a
// poll from the player we just moved off: re-creating that job would supersede the
// stream the viewer was switched to. Refused instead, for a short time, so seeking
// back to that offset later still works.
const retired = new Map(); // dir -> timestamp
const RETIRED_MS = 5000;

// Jobs that died on their own (ffmpeg's exit code not 0) at this exact place. A
// failed job's dir is deleted, so on a damaged file every playlist poll would start
// the same ffmpeg again, for as long as the player keeps asking. A poll never starts
// a job that has failed there (only a viewer's deliberate move, `seek`, may try it
// once more), and twice in a row is the answer for a while: refused, and the player
// goes its own way.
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

// Stop a job: kill ffmpeg, and delete its dir once the process has let go of its files
// (a headless EVENT playlist left behind would stall every future replay at its edge).
// Until then the dir is on its way out: whoever asks for the same place waits for that
// (ensure), or they would be given what is about to be deleted.
const leaving = new Map(); // dir -> resolves when its name is free again
const LEAVING_MS = 5000; // (a process that will not die is not waited for)
const stop = (dir, job) => {
  const until = Date.now() + LEAVING_MS;
  if (jobs.get(dir) === job) jobs.delete(dir);
  const p = job.proc;
  const gone = new Promise((done) => {
    const clear = () => setTimeout(() => { if (!jobs.has(dir)) removeDir(dir); free(); }, 150);
    // (Windows keeps a folder while anybody has a file of it open, and rmqueue asks again)
    const free = () => (Date.now() < until && !jobs.has(dir) && fs.existsSync(dir) ? setTimeout(free, 100) : done());
    if (p && p.exitCode == null && p.signalCode == null) p.once("close", clear); else clear();
    setTimeout(done, LEAVING_MS).unref?.();
  }).then(() => { if (leaving.get(dir) === gone) leaving.delete(dir); });
  leaving.set(dir, gone);
  require("../lib/children").killNow(p);
};
// …because a newer one replaced it, or its viewer left.
const retire = (d, j, why = "superseded") => {
  const now = Date.now();
  for (const [k, t] of retired) if (now - t >= RETIRED_MS) retired.delete(k);
  retired.set(d, now);
  if (!j.proc && j.made == null) return void (jobs.get(d) === j && jobs.delete(d));
  stop(d, j);
  console.log(`[remux] ${why} ${path.basename(d)}`);
};
const refused = (dir, seek) => !seek && Date.now() - (retired.get(dir) || 0) < RETIRED_MS;

// Boot sweep: any playlist without #EXT-X-ENDLIST from a previous run is a stump
// that stalls every replay at its edge. MUST run only AFTER this process wins the
// port (server.js's listen callback): a second instance that will fail to bind would
// otherwise delete the LIVE instance's in-progress transcodes.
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
  // The server is up: find out, in the background, whether this ffmpeg can tone-map
  // HDR re-encodes and how fast (tonemap.js).
  tonemap.warmUp();
};

const activeTranscodes = () => {
  let n = 0;
  for (const j of jobs.values()) if (j.proc && j.heavy) n++;
  return n;
};

// Offset + copy jobs: `-copyts` keeps the source's original timestamps, so the media
// clock IS the movie clock. Video starts at the keyframe at/below ss, audio exactly
// at ss, and the playlist says where to start (X-Aurora-Start + EXT-X-START,
// streamprobe.segmentStart).
// Never reset timestamps here: plain `-ss` + `-c:v copy` gives a partly NEGATIVE
// timeline, which MSE drops, and `-avoid_negative_ts make_zero` one at a POSITIVE
// offset, where hls.js hunts a position that doesn't exist for ~20 s.
// effectiveVcodec is the identity, kept because the playlist and segment routes must
// compute the SAME job dir from the same inputs or every segment 404s.
const effectiveVcodec = (vcodec) => vcodec;

// Level-match film audio to web expectations — see the note in
// torrent-transcode.js for the measurements behind these numbers.
const AUDIO_GAIN = "volume=4dB,alimiter=limit=0.7:level=disabled:latency=true";

// The video codec a job is asked for: "copy", "h264", or a CAPPED encode for a slow
// connection, "h264-720" / "h264-480": the same job folded down to that height under
// a bitrate ceiling (about 2.4 and 1.1 Mbit/s all in). The name rides the URL's ?v=
// and the job dir, so a capped job and a full one never share segments.
const CAPS = {
  "h264-720": { h: 720, maxrate: "2200k", bufsize: "4400k", audio: "128k" },
  "h264-480": { h: 480, maxrate: "1000k", bufsize: "2000k", audio: "96k" },
};
const capOf = (vcodec) => CAPS[vcodec] || null;
const isHeavy = (vcodec) => vcodec === "h264" || !!CAPS[vcodec];
// What a route may pass through from ?v= (anything else is the full encode).
const vcodecFromQuery = (v) => (v === "copy" ? "copy" : CAPS[v] ? v : "h264");

// 4K can't be transcoded in real time: fold anything above 1080p down (never upscale
// smaller sources). A capped job folds to its height instead.
const scaleFor = (cap) => (cap ? `scale=-2:min(${cap.h}\\,ih)` : "scale=min(1920\\,iw):-2");

// The video half of a job's ffmpeg arguments. `vf` is null for every job except a
// re-encode of an HDR source (tonemap.js), where it is the whole filter chain, scale
// included, so there is never a second -vf.
const videoArgsFor = (vcodec, vf = null) => {
  const cap = capOf(vcodec);
  return isHeavy(vcodec)
    ? [
        "-c:v", "libx264",
        // Only a device that cannot decode the file's own codec ever gets this encode, so it
        // must look like the file: crf 18 is visually transparent for H.264 (23 shows
        // blocking and smeared grain), and superfast keeps real time on a modest CPU where
        // veryfast would not.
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

// Encoders running for the quality ladder (jit.js): a ladder encode is a libx264
// process like any job here, and shares the budget.
const ladderEncodes = () => {
  try { return require("./jit").encodeCount(); } catch { return 0; }
};

// Live torrent-side ffmpeg jobs (they share the CPU with ours).
const torrentEncodes = () => {
  try { return require("./torrent-transcode")._internals.activeCount(); } catch { return 0; }
};

// Could this library file be HDR? Asked before a re-encode only, to keep the colour
// probe (one ffprobe, ~0.1s, cached) away from every SDR title. The scanner's cached
// probe answers for most files: `hdr` null = SDR. Old entries lack the key: 8-bit is
// never HDR, 10-bit is asked. No entry at all: ask. The probe decides, not this.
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

// Job dir name. The bare `${id}-${mtime}` form is the audio-only remux; transcodes
// and offset jobs get a suffixed dir, so a video-copy job is never served where h264
// is needed. `fmt` "fmp4" gets -f4: a TS job and an fMP4 job at the same offset must
// never share a dir. `audio`: which of the file's audio streams the job carries (0 =
// the first), one job per chosen track. `snd`: the sound's tag (soundOf below: ""
// for stereo, "-s6" for the film's own 5.1, "-sd6" as Dolby Digital).
const SOUND_TAG = require("./sound").TAG_RE;
const dirName = (id, mtime, vcodec = "copy", ss = 0, fmt = null, audio = 0, snd = "") =>
  (vcodec === "copy" && !ss && !fmt
    ? `${id}-${Math.floor(mtime)}`
    : `${id}-${Math.floor(mtime)}-${vcodec}-${ss}`) + (fmt === "fmp4" ? "-f4" : "") + (audio ? `-a${audio}` : "") + (SOUND_TAG.test(snd || "") ? snd : "");

const jobDir = (id, mtime, vcodec, ss, fmt, audio = 0, snd = "") => path.join(HLS_ROOT, dirName(id, mtime, vcodec, ss, fmt, audio, snd));

// THE SOUND of a job (media/sound.js): `want` "mc" (the URL's &snd=mc: the device
// takes the film's own channels) keeps 5.1 as 5.1 at 192k per pair, "dd" as Dolby
// Digital; otherwise stereo
// at 192k, the lighter encodes included. Read from the library's cached probe, so
// the playlist and the segment routes name the same folder.
const soundOf = (videoPath, audio = 0, want = null) => {
  const sound = require("./sound");
  const w = sound.wantFromQuery(want);
  if (!w) return sound.plan({});
  return sound.plan({ ...sound.trackOf(require("./metadata").getCached(videoPath), audio), want: w });
};

// Keep an actively-watched job alive (called on segment/playlist requests), and
// remember who is reading it (`viewer`, the routes' viewerOf): whose goodbye may
// stop it (release, below). `file`: the segment asked for (segNNNNN), for the
// ahead-of-the-reader rule below.
const touch = (id, mtime, vcodec, ss, fmt, audio = 0, viewer = null, file = null, snd = "") => {
  const job = jobs.get(jobDir(id, mtime, vcodec, ss, fmt, audio, snd)) || adopt(jobDir(id, mtime, vcodec, ss, fmt, audio, snd));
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

// A stream that was made to its end before this server started: its reader asks for pieces
// only, and to pruneOld and the sweeps it is nobody's until it is known here.
const adopt = (dir) => {
  if (leaving.has(dir) || !fs.existsSync(path.join(dir, "index.m3u8"))) return null;
  const job = { proc: null, done: true, dir, readSeg: -1, lastAccess: Date.now() };
  jobs.set(dir, job);
  return job;
};

// ---------- not further ahead of the reader than needed ----------
// Left alone, a copy at ~20x real time writes the whole film into data/cache/hls,
// and an encode spends the CPU on all of it for a viewer who may stop after ten
// minutes. So a job AHEAD_MAX segments ahead of the furthest segment any reader has
// asked for is PAUSED (lib/procpause.js: the OS suspends the process, so the
// playlist, the files and ffmpeg's state are exactly where they were) and resumed
// when the reader is AHEAD_MIN segments from the end of what is made. If the OS will
// not pause it, it runs on.
const AHEAD_MAX = 50; // ~5 minutes of a copy (6 s segments), ~2 of an encode (a keyframe every 48 frames)
const AHEAD_MIN = 20; // 2 minutes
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
const pace = async (job) => {
  if (!job.proc || job.done || job.pacing) return;
  job.pacing = true;
  try {
    const made = await madeCount(job.dir);
    const read = job.readSeg >= 0 ? job.readSeg : 0;
    const ahead = made - 1 - read;
    const now = Date.now();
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
// A stream that runs is not refused when the disk gets short (ensureJob: only a new one is), and
// a copy writes its film as fast as it is watched. Before there is no room to save anything in,
// the oldest one ends: its own folder is the room, and its player asks again from where it is.
const LAST_ROOM = 1024 * 1024 * 1024;
let roomAt = 0; // (its folder needs a moment to go)
const keepRoom = (now = Date.now()) => {
  const [dir, job] = [...jobs].find(([, j]) => j.proc) || [];
  if (!job || now < roomAt || require("../lib/disk").freeBytesCached(HLS_ROOT) >= LAST_ROOM) return;
  roomAt = now + 20000;
  retire(dir, job, "the disk is full, ended");
};
setInterval(() => {
  keepRoom();
  for (const job of jobs.values()) if (job.proc && !job.done) pace(job).catch(() => {});
}, 5000).unref?.();
// The same for the playlist route, which knows the job by the dir ensure()
// answered with.
const noteViewer = (dir, viewer) => goodbye.note(jobs.get(dir), viewer);

// A viewer LEFT this file (the TV's player closed, or went on to the next episode:
// api.playBye): its offset jobs that nobody else is in stop now, instead of holding
// an encoder until the idle sweep. Whose goodbye it is: media/goodbye.js. Stopped
// like a superseded offset (retire), so a late poll from the player that just left
// is refused for a few seconds. → how many stopped.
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

// Kill remuxes whose player has gone away so ffmpeg doesn't keep running, and clear away
// what a broken one left for its last reader.
setInterval(() => {
  const now = Date.now();
  for (const [dir, job] of jobs) {
    if ((job.proc || job.made != null) && now - (job.lastAccess || 0) > IDLE_MS) {
      stop(dir, job);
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
      // In use? Leave it. `proc` alone isn't enough: a job that already FINISHED has proc
      // === null while the viewer is still watching its segments.
      const j = jobs.get(d.abs);
      if (j && (j.proc || Date.now() - (j.lastAccess || 0) < IDLE_MS)) continue;
      removeDir(d.abs);
      jobs.delete(d.abs); // drop the finished-job Map entry along with its dir
    }
  } catch {}
};

// Ensure an HLS remux/transcode job exists for this video. Resolves with the job dir
// once the playlist file is available (the job continues in the background).
//
// A re-encode of a file that may be HDR first learns the file's colours
// (tonemap.sourceFacts: one cached ffprobe, never a rejection). Copy jobs and SDR
// files go straight through.
const ensure = (videoPath, id, opts = {}) => {
  let mtime = 0;
  try {
    mtime = fs.statSync(videoPath).mtimeMs;
  } catch {
    return ensureJob(videoPath, id, opts, null); // rejects "Video not found"
  }
  const audio = Math.max(0, Math.min(31, parseInt(opts.audio, 10) || 0));
  const dir = jobDir(id, mtime, opts.vcodec, Math.max(0, Math.floor(Number(opts.ss) || 0)), opts.fmt === "fmp4" ? "fmp4" : null, audio, soundOf(videoPath, audio, opts.snd).tag);
  if (opts.seek) retired.delete(dir); // (they are here again: what their player asks next is no late poll)
  if (leaving.has(dir) && !refused(dir, opts.seek)) return leaving.get(dir).then(() => ensure(videoPath, id, opts));
  if (!isHeavy(opts.vcodec || "copy") || !tonemap.enabled() || !maybeHdr(videoPath)) return ensureJob(videoPath, id, opts, null);
  // A job that is already there (every playlist refresh) needs no colours:
  // it is reused as it is, synchronously.
  const live = jobs.get(dir);
  // started while its Dolby Vision curves were still being read (media/dv5.js), and left
  // since: made again, with all of them
  if (live && live.early && !live.proc && Date.now() - live.lastAccess > IDLE_MS) {
    jobs.delete(dir);
    removeDir(dir);
  }
  if ((live && live.proc) || fs.existsSync(path.join(dir, "index.m3u8"))) {
    return ensureJob(videoPath, id, opts, null);
  }
  return tonemap.sourceFacts(`${videoPath}:${mtime}`, videoPath).then((f) => ensureJob(videoPath, id, opts, f));
};

const ensureJob = (videoPath, id, opts, hdrFacts) => {
  let { vcodec = "copy", ss = 0, seek = false, fmt = null, vtag = false, audio = 0, snd = null, viewer = null } = opts;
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
  const heavy = isHeavy(vcodec);
  const cap = capOf(vcodec);

  const dir = jobDir(id, mtime, vcodec, ss, fmt, audio, sound.tag);
  const playlist = path.join(dir, "index.m3u8");

  // A poll from the stream we just moved off (see `retired`) must not resurrect
  // it: its dir is being torn down, so there is nothing here worth serving.
  if (refused(dir, seek)) {
    return Promise.reject(new Error("Transcode was superseded"));
  }

  // A new job for a file whose previous job is still running means the player moved
  // on: the abandoned ffmpeg would hold its slot for up to IDLE_MS.
  // The kill is DEFERRED for a job that has a playlist: its player keeps polling it
  // while the seek waits, and a poll after the kill re-creates the job, which
  // supersedes the one the seek wants. A job with no playlist yet goes immediately.
  // Never a job somebody else is watching.
  // ONLY a deliberate move by the viewer (`seek`) retires another offset, never a background poll.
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

  // Finished or in-progress job with a playlist already on disk. Checked AFTER the
  // loop above, so a deliberate move still retires what it replaces no matter which
  // request lands first (the player fires its claim and its playlist load together).
  const there = jobs.get(dir) || adopt(dir);
  // One that broke off: a player gets its list until it has read all there is, and then the
  // refusal below; a person's jump tries again, if it has not failed too often.
  const spent = !!there && there.made != null && (seek ? !(viewer && goodbye.othersIn(there, viewer)) : there.readSeg >= there.made - 1);
  if (spent && !failedHere(dir, { seek })) {
    stop(dir, there);
    return ensure(videoPath, id, opts);
  }
  if (!spent && fs.existsSync(playlist)) {
    // A playlist request means a player is still on this stream: mark it in use. hls.js
    // stops fetching segments once its buffer is full or the viewer pauses, and the idle
    // sweeper would reap the transcode mid-watch.
    if (there) there.lastAccess = Date.now();
    retireVictims();
    return Promise.resolve(dir);
  }

  // Reuse an in-flight job only if it's still valid (running, or playlist still
  // present) — a finished job whose dir was pruned leaves a stale promise.
  if (there && there.proc) {
    there.lastAccess = Date.now();
    goodbye.note(there, viewer); // (whoever waits for its first picture is in it)
    there.ready.then(retireVictims, () => {});
    return there.ready;
  }
  if (there && !spent) jobs.delete(dir);

  // (failed here: never again for a poll, and after twice not for a seek either, for a
  // while: see `failed`. A 404, so the player does not ask again)
  if (failedHere(dir, { seek })) return Promise.reject(Object.assign(new Error("This part of the file could not be prepared — it failed here"), { status: 404 }));

  // Disk guard: a full disk kills segment muxing with noise instead of answers. A new job is
  // refused loudly while there is still headroom (lib/disk.js keeps the figure fresh off the
  // event loop); one that runs goes on, and its viewer with it.
  if (require("../lib/disk").freeBytesCached(HLS_ROOT) < 2 * 1024 * 1024 * 1024) {
    return Promise.reject(busyError("Server disk is nearly full — free space to stream")); // (keepRoom makes some)
  }

  // Hard cap on simultaneous h264 transcodes. The jobs THIS request is taking over
  // from don't count: they are the same viewer's old position, and counting them would
  // mean one viewer watching a transcode could never seek.
  const handoff = victims.reduce((n, [, j]) => n + (j.heavy ? 1 : 0), 0);
  const handoffCost = victims.reduce((n, [, j]) => n + (j.heavy && j.proc ? j.cost || budget.unit() : 0), 0);
  // What this job would cost the machine: the source's size, codec and frame rate (the
  // scanner's probe), the height it is folded to, tone mapping when the source is HDR.
  const srcMeta = heavy ? require("./metadata").getCached(videoPath) || {} : {};
  const spec = {
    srcW: srcMeta.width, srcH: srcMeta.height, codec: srcMeta.video && srcMeta.video.codec, fps: srcMeta.fps || (srcMeta.video && srcMeta.video.fps),
    outH: cap ? cap.h : 0, tonemap: !!(hdrFacts && tonemap.enabled() && tonemap.isHdr(hdrFacts)), legacy: true,
  };
  const cost = heavy ? budget.costFor(spec) : 0;
  const memMb = heavy ? budget.memOf(spec) : 0;
  // A capped job is a courtesy to a slow line: the same title plays without it. It
  // never takes the LAST of the room, which stays free for a device that cannot play
  // its file any other way.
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

  // An HDR source being re-encoded gets ONE filter chain: this job's own scale first,
  // then the tone map (tonemap.js decides). null = no tone mapping.
  const vf = heavy
    ? tonemap.vfFor(hdrFacts, {
        scale: scaleFor(cap),
        outHeight: cap ? cap.h : 0,
        // another encode already running, here or on the torrent side: two tone-mapped 2160p
        // jobs at once make 1.1x real time each
        busy: activeTranscodes() + require("./jit").encodesBeside() - handoff + torrentEncodes() > 0,
        from: ss,
        label: path.basename(videoPath),
      })
    : null;
  const videoArgs = videoArgsFor(vcodec, vf);
  if (!heavy && fmt !== "fmp4" && ((require("./metadata").getCached(videoPath) || {}).video || {}).codec === "h264") videoArgs.push(...require("./tsheaders"));

  const proc = spawn(
    config.FFMPEG,
    [
      "-v", "error",
      // -ss before -i: fast input seek. Copy jobs add -noaccurate_seek: without it ffmpeg
      // trims audio to exactly ss while the copied video rolls back to its keyframe,
      // seg0's audio starts MID-FRAGMENT, and hls.js refuses to append it until the next
      // playlist reload (~20 s). Aligned from the keyframe, playback starts at once, at
      // most one GOP early.
      ...(ss > 0 ? (heavy ? ["-ss", String(ss)] : ["-noaccurate_seek", "-ss", String(ss)]) : []),
      // an encode's decoder: a few threads, not one per CPU (ladder.decodeThreads —
      // the same speed, 20–40% less memory)
      ...(heavy ? ["-threads", String(require("./ladder")._internals.decodeThreads({ width: srcMeta.width, height: srcMeta.height }))] : []),
      "-i", videoPath,
      // (a film without any sound is a film; another of its sounds than the first is there, or
      // this is not what was asked for)
      "-map", "0:v:0", "-map", `0:a:${audio || "0?"}`,
      ...videoArgs,
      // An ENCODE's sound starts at 0 with its picture, whatever the file has there. Where
      // the source has no audio for the first seconds after the seek point, the first
      // segments would come out video-only, and hls.js, having built its buffers for a
      // film with no sound, cannot add a track when the sound turns up: every append
      // fails. first_pts=0 fills the hole with silence. Encodes only: a copy job keeps the
      // source's own clock. The sound itself: soundOf.
      ...require("./sound").args(sound),
      "-af", heavy ? `aresample=async=1:first_pts=0,${AUDIO_GAIN}` : AUDIO_GAIN,
      // PTS must start at 0: native HLS players (iPhone) use raw segment PTS for the
      // clock, and the muxer's default ~1.4s delay skews subtitles and the scrubber there.
      "-muxdelay", "0", "-muxpreload", "0",
      // Offset copy jobs keep the source's real timestamps (see the
      // effectiveVcodec note) — the media timeline becomes content time.
      ...(ss > 0 && !heavy && fmt !== "fmp4" ? ["-copyts"] : []),
      "-f", "hls",
      "-hls_time", "6",
      // Short first segments, so playback can start as soon as ~2s is encoded. Going below
      // 2 buys nothing: segments split on keyframes, and -g 48 makes a 2s GOP.
      "-hls_init_time", "2",
      "-hls_playlist_type", "event",
      "-hls_flags", "independent_segments+temp_file",
      // fMP4 segments when asked (Apple requires them for HEVC-in-HLS); TS otherwise,
      // which hls.js's transmuxer prefers.
      ...(fmt === "fmp4"
        ? ["-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4", // (a bare name — see the playlist argument below)
           // Apple requires the hvc1 sample tag for HEVC fMP4 (ffmpeg
           // defaults to hev1, which iOS refuses).
           ...(vtag && !heavy ? ["-tag:v", "hvc1"] : []),
           "-hls_segment_filename", path.join(dir, "seg%05d.m4s")]
        : ["-hls_segment_filename", path.join(dir, "seg%05d.ts")]),
      // ffmpeg puts the fMP4 init file in the PLAYLIST's folder, which it finds by the
      // last "/" in this argument. A full path for the init file is joined onto that
      // folder and fails on Linux; it works on Windows only because a back-slashed
      // playlist path has no "/" to find. So: a bare init name, and the playlist with
      // forward slashes.
      fmt === "fmp4" ? playlist.replace(/\\/g, "/") : playlist,
    ],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }
  );
  // Keep node responsive: ffmpeg yields CPU to the server under contention.
  require("../lib/children").track(proc, "remux");
  // It starts at NORMAL priority and steps down to the viewers' own (lib/prio.js) once
  // its playlist is out (job.ready below): on a busy Windows box a below-normal
  // process may not run for a long time, and a copy start or a seek would time out.
  // A re-encode is somebody watching: background work stands back (cpuwork.js). `idle`
  // while PAUSED far ahead of its reader (procpause, see pace): a suspended encoder
  // takes no CPU, and counted all the same it would have the next viewer refused for
  // as long as it sleeps.
  if (heavy) { try { require("./cpuwork").viewer.track(proc, { kind: "transcode", label: path.basename(videoPath), cost, memMb, encoder: vf ? "x264 on the CPU, tone-mapped" : "x264 on the CPU", why: "the single-rendition route (the TV's offsets) encodes on the CPU", idle: () => !!(jobs.get(dir) && jobs.get(dir).proc === proc && jobs.get(dir).paused) }); } catch {} }

  let stderr = "";
  proc.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000))); // (a damaged film complains about every frame)

  const job = { proc, done: false, heavy, cost, lastAccess: Date.now(), startedAt: Date.now(), dir, readSeg: -1, paused: false, early: !!(vf && hdrFacts.dv5 && hdrFacts.dv5.film.early) };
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
    }, 15); // (somebody waits for exactly this, at every start and every jump)

    proc.on("error", (err) => {
      clearInterval(check);
      reject(err);
    });
    proc.on("close", async (code, signal) => {
      job.done = true;
      job.proc = null;
      // Its drive dropped out: ffmpeg wrote an end where the film could be read no further.
      // As a finished job it would end there for everybody who plays it, for good.
      if (code === 0 && require("./cutshort")(stderr)) {
        code = 1;
        try { fs.writeFileSync(playlist, fs.readFileSync(playlist, "utf8").replace("#EXT-X-ENDLIST", "")); } catch {}
      }
      // (a job that was stopped on purpose is not in the Map any more; one that still is and
      // has no exit code crashed, or the system killed it: a failure as well)
      if (code !== 0 && (code !== null || jobs.get(dir) === job)) {
        console.error(`Remux failed for ${videoPath}:`, stderr.slice(-300) || signal);
        noteFailed(dir);
        // a tone-mapped job that died in its filters: this source goes back
        // to the plain encode for every later job (see tonemap.veto)
        if (vf) tonemap.veto(hdrFacts, stderr);
        clearInterval(check);
        reject(new Error("Remux failed")); // (nothing, when its playlist was out)
        if (jobs.get(dir) !== job) return;
        // A partial playlist stalls every replay at its edge. But whoever reads it now may be
        // minutes behind that edge: they get what there is of it first (ensureJob), and the
        // idle sweep above clears it away after them.
        job.made = Infinity; // (until it is counted)
        job.made = await madeCount(dir);
        if (job.readSeg < 0 && jobs.get(dir) === job) stop(dir, job);
      } else if (code === 0) {
        failed.delete(dir);
        console.log(`Remux complete: ${path.basename(videoPath)}`);
      } else {
        clearInterval(check);
        reject(new Error("Transcode was superseded")); // (nothing, when its playlist was out)
      }
    });
  });

  // Evict a failed job (kill ffmpeg, drop from the Map) so one bad file doesn't
  // stay permanently unplayable via a cached rejected promise.
  job.ready.catch(() => { if (jobs.get(dir) === job) stop(dir, job); });

  // Retire the job(s) this one replaced, but only now that this playlist exists (see
  // the supersede loop). If this job never gets there, they keep running.
  if (victims.length) job.ready.then(retireVictims, () => {});

  // Somebody is waiting for this job's first segment (a TV's start, seek or resume):
  // CPU encoders far enough ahead of their own viewers stand still until it is out
  // (lib/startfirst.js). A re-encode is one of those itself, once its own playlist is
  // there and its viewer two segments behind.
  const sf = require("../lib/startfirst");
  const first = sf.wait(path.basename(dir));
  job.ready.then(() => {
    job.readyDone = true;
    first.end();
    // its first segment is out: from here it yields to the server and to whoever else is
    // waiting (unless held, or lowered far ahead: those put back their own priority)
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
// The film a job has made (the playlist's segment ends, read when asked, off the
// loop) beyond where its viewer is WATCHING. That is estimated from the end of the
// first segment it fetched, moving at real time from then: never overstated, as the
// viewer started inside that segment and stands still when it pauses or stalls. A
// fetch that skips ahead moves the estimate on. -Infinity while it cannot be said:
// no playlist read yet, nothing fetched yet.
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

// A job dir name as dirName() writes it. The segment route refuses anything else, so
// a name this pattern doesn't know is a stream whose every segment 404s. (A file's date is
// below 0 before 1970: a family film from tape, dated the day it was shot.)
const DIR_RE = /^[a-z0-9]+--?\d+(-(?:h264(?:-(?:720|480))?|copy)-\d+)?(-f4)?(-a\d+)?(-sd?[3-6])?$/;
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
// For the healer: how many encode slots are taken, of how many. `own`: this module's
// alone (jit.js adds its own to it for its cap); `max`: how many standard transcodes
// fit this machine right now; `load` / `capacity`: the same in the budget's own
// units.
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
// Finished streams nobody is watching, removed (the healer calls this when the disk
// is tight; otherwise the newest few are kept so a re-open is instant). Resolves
// with the bytes freed, roughly. Sizes are asked off the event loop, the folders
// removed in the background.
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
// A finished stream is kept so that re-opening the title is instant, but "the newest
// three" has no clock on it: a stream nobody has touched for a day goes. The healer
// calls this every round. Never a folder with a live job. Returns bytes freed,
// roughly.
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
module.exports = { AHEAD_MAX, AHEAD_MIN, pace, ensure, touch, soundOf, noteViewer, release, filePath, dirName, effectiveVcodec, vcodecFromQuery, bootSweep, liveCount, helpers, encodeLoad, sweepIdle, sweepStale, HLS_ROOT, _internals: { CAPS, capOf, isHeavy, validDir, videoArgsFor, scaleFor, maybeHdr, jobs, keepRoom, aheadOf, noteFetch, readEnds, failed, failedHere, noteFailed, FAIL_LIMIT, FAIL_MS } };
