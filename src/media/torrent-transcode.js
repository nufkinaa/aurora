// On-the-fly transcode for torrent sources the browser can't decode (10-bit HEVC /
// x265 / AV1, or AC-3/DTS audio): the torrent file's sequential read stream goes
// straight into ffmpeg, which emits HLS (video H.264 or copied, audio stereo AAC).
// Segments cache on disk keyed by infoHash+fileIdx; old jobs are pruned.
//
// Reading from a stream means ffmpeg transcodes linearly: seeking is limited to what
// has been produced, or a new job at that offset.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
// A job folder is never deleted on the event loop (lib/rmqueue.js).
const { removeDir, isLeftover } = require("../lib/rmqueue");
const perf = require("../lib/perf");
const tonemap = require("./tonemap");

const HLS_ROOT = path.join(config.CACHE_DIR, "torrent-hls");
const MAX_CACHED_JOBS = 3;
const IDLE_MS = 150000; // kill a transcode whose player stopped requesting (>2.5 min)

// An uncapped pile of libx264 processes (a burst of TV-remote seeks, each with a new
// offset) saturates every core and starves the event loop.
const MAX_ACTIVE = 2; // live ffmpeg jobs of any kind here (copies too), at the least
// Re-encodes share the machine's encode budget with the library's (encbudget.js).
const budget = require("./encbudget");
const goodbye = require("./goodbye");
const busyError = (message) => Object.assign(new Error(message), { busy: true, retryAfter: 5 });
const FFMPEG_THREADS = require("../lib/cpucount").encodeThreads(); // (the CPUs this process may use; never one: lib/cpucount.js)
const activeCount = () => {
  let n = 0;
  for (const j of jobs.values()) if (j.proc) n++;
  return n;
};
// Keep node responsive even while ffmpeg runs flat-out.
const deprioritize = (proc) => {
  require("../lib/children").track(proc, "torrent-transcode");
  try { os.setPriority(proc.pid, require("../lib/prio").viewer()); } catch {}
};

const jobs = new Map(); // dir -> { proc, ready, done, lastAccess }

// 4K sources can't be transcoded in real time anyway — fold anything above
// 1080p down (never upscale smaller sources).
const SCALE = "scale=min(1920\\,iw):-2";

// Live library-side encodes (they share the CPU with ours).
const libraryEncodes = () => {
  try { return require("./remux").encodeLoad().active; } catch { return 0; }
};

// The video half of a job's ffmpeg arguments. `vf` is null for everything but a
// re-encode of an HDR source (tonemap.js), where it is the whole filter chain, scale
// included: never a second -vf.
const videoArgsFor = (vcodec, vf = null) =>
  vcodec === "copy"
    ? ["-c:v", "copy"]
    : [
        "-c:v", "libx264",
        // the same encode as remux.js — see the note there: crf 18 so a forced
        // re-encode looks like the file, superfast to keep real time
        "-preset", require("./encbudget").presetNow() /* superfast; ultrafast while this machine is behind real time */,
        "-crf", "18",
        "-pix_fmt", "yuv420p", // fold 10-bit down to 8-bit for browsers
        "-g", "48",
        "-threads", String(FFMPEG_THREADS),
        "-vf", vf || SCALE,
      ];

// Offsets we deliberately abandoned, and when. A request that arrives for one is a
// poll from the player we just moved off: re-creating that job would supersede the
// stream the viewer was switched to. Refused instead, for a short time, so seeking
// back to that offset later still works.
const retired = new Map(); // dir -> timestamp
const RETIRED_MS = 5000;

// Drop a job that a newer one replaced: kill ffmpeg, and delete its dir once the
// process has let go of its files. A headless EVENT playlist left on disk would
// stall every future replay at its edge.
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
  console.log(`[torrent-transcode] ${why} ${path.basename(d)}`);
};

// Boot sweep: a playlist WITHOUT #EXT-X-ENDLIST whose ffmpeg died with the previous
// server run is a stump, and every replay of it would stall at its edge. MUST run
// only AFTER this process wins the port (server.js's listen callback): a second
// instance that will fail to bind would otherwise delete the LIVE instance's
// transcodes.
const bootSweep = () => {
  try {
    for (const e of fs.readdirSync(HLS_ROOT, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const abs = path.join(HLS_ROOT, e.name);
      if (isLeftover(e.name)) { removeDir(abs); continue; }
      let done = false;
      try { done = fs.readFileSync(path.join(abs, "index.m3u8"), "utf-8").includes("#EXT-X-ENDLIST"); } catch {}
      if (!done) {
        removeDir(abs);
        console.log(`[torrent-transcode] boot-swept stump ${e.name}`);
      }
    }
  } catch {}
};

// Fire-and-forget fetch of the end of the file, where an MKV's seek index lives (see
// the call site). The data is discarded: the point is to make WebTorrent prioritise
// those pieces. Dropped after two minutes, so a starved swarm can't leave it
// hanging.
const TAIL_BYTES = 3 * 1024 * 1024;
const warmTail = (file) => {
  if (!file || !file.length || file.length <= TAIL_BYTES) return;
  let s;
  try {
    s = file.createReadStream({ start: file.length - TAIL_BYTES });
  } catch {
    return;
  }
  const giveUp = setTimeout(() => { try { s.destroy(); } catch {} }, 120000);
  giveUp.unref?.();
  s.on("data", () => {});
  s.on("end", () => clearTimeout(giveUp));
  s.on("error", () => clearTimeout(giveUp));
};

// ffmpeg's very first read on a seek is the container PROBE at byte 0 (~5MB by
// default); on a mid-download torrent those pieces compete with the target region it
// wants next. Warmed in PARALLEL with the tail. Usually instant: streams that began
// at 0 already hold the head on disk.
const HEAD_BYTES = 6 * 1024 * 1024;
const warmHead = (file) => {
  if (!file || !file.length) return;
  let s;
  try {
    s = file.createReadStream({ start: 0, end: Math.min(HEAD_BYTES, file.length) - 1 });
  } catch {
    return;
  }
  const giveUp = setTimeout(() => { try { s.destroy(); } catch {} }, 120000);
  giveUp.unref?.();
  s.on("data", () => {});
  s.on("end", () => clearTimeout(giveUp));
  s.on("error", () => clearTimeout(giveUp));
};

// Film audio is mastered far quieter than web video: -21 to -29 LUFS in this
// library, where YouTube/Netflix normalise to -14..-16. A flat +4 dB with a
// true-peak limiter fixes the level while PRESERVING dynamics; `loudnorm` pumps a
// quiet scene up and flattens the film. `level=disabled` stops the limiter
// auto-normalising to full scale, and `latency=true` compensates its lookahead so
// audio can't drift from the picture.
const AUDIO_GAIN = "volume=4dB,alimiter=limit=0.7:level=disabled:latency=true";

// `fmt` "fmp4" gets a -f4 suffix: a TS job and an fMP4 job at the same offset must
// never share a dir. `audio`: which of the file's audio streams the job carries (0 =
// the first), one job per chosen track.
const jobKey = (infoHash, fileIdx, ss = 0, fmt = null, audio = 0) =>
  `${infoHash}-${fileIdx}-${ss}` + (fmt === "fmp4" ? "-f4" : "") + (audio ? `-a${audio}` : "");
const jobDir = (infoHash, fileIdx, ss = 0, fmt = null, audio = 0) => path.join(HLS_ROOT, jobKey(infoHash, fileIdx, ss, fmt, audio));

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
      // In use? Leave it. `proc` alone isn't enough: a transcode that already FINISHED has
      // proc === null while the viewer is still watching its segments, and pruning its dir
      // would make playback 404.
      const j = jobs.get(d.abs);
      if (j && (j.proc || Date.now() - (j.lastAccess || 0) < IDLE_MS)) continue;
      removeDir(d.abs);
      jobs.delete(d.abs); // drop the finished-job Map entry along with its dir
    }
  } catch {}
};

// Start (or reuse) a transcode of a WebTorrent `file` to HLS.
//   vcodec "h264" -> transcode video (needed for HEVC/AV1/10-bit)
//   vcodec "copy" -> copy video, only transcode the audio
// Resolves with the job dir once the playlist appears.
//
// ffmpeg reads the torrent's sequential read stream via stdin, NOT the on-disk file:
// WebTorrent fills pieces in swarm order, so that file has holes near the front
// until late. createReadStream delivers bytes strictly in order and blocks until
// each is verified. MKV demuxes linearly from a pipe fine.
//
// A re-encode first learns the stream's colours, so an HDR source can be tone mapped
// (tonemap.js), from ffprobe on the stream itself and never from a release NAME: a
// wrong guess would darken an SDR picture. No answer within 6 s, or a failed probe =
// unknown = no tone mapping. Copy jobs skip all of this.
const ensure = (file, absPath, infoHash, fileIdx, vcodec = "h264", ...rest) => {
  if (vcodec === "copy" || !config.FFMPEG || !tonemap.enabled()) {
    return ensureJob(null, file, absPath, infoHash, fileIdx, vcodec, ...rest);
  }
  // A job that is already there (every playlist refresh, every segment-side
  // touch) needs no colours — it is reused as it is, synchronously as before.
  const [ss0, , fmt0, , audio0] = rest;
  const dir = jobDir(
    infoHash, fileIdx,
    Math.max(0, Math.floor(Number(ss0) || 0)),
    fmt0 === "fmp4" ? "fmp4" : null,
    Math.max(0, Math.min(31, parseInt(audio0, 10) || 0)),
  );
  const live = jobs.get(dir);
  if ((live && live.proc) || fs.existsSync(path.join(dir, "index.m3u8"))) {
    return ensureJob(null, file, absPath, infoHash, fileIdx, vcodec, ...rest);
  }
  let complete = false;
  try { complete = !!file.done; } catch {}
  const input = complete ? absPath : `http://127.0.0.1:${config.PORT}/stream/torrent/${infoHash}/${fileIdx}`;
  return tonemap
    .sourceFacts(`${infoHash}:${fileIdx}`, input, { http: !complete })
    .then((f) => ensureJob(f, file, absPath, infoHash, fileIdx, vcodec, ...rest));
};

const ensureJob = (hdrFacts, file, absPath, infoHash, fileIdx, vcodec = "h264", ss = 0, seek = false, fmt = null, vtagHvc1 = false, audio = 0) => {
  audio = Math.max(0, Math.min(31, parseInt(audio, 10) || 0));
  if (!config.FFMPEG) return Promise.reject(new Error("ffmpeg not available"));
  const ensureStart = Date.now();
  ss = Math.max(0, Math.floor(Number(ss) || 0));
  // Offset + copy: `-copyts` keeps the ORIGINAL content timestamps (video starts at
  // the keyframe at/below ss, audio exactly AT ss), so the media clock IS the movie
  // clock and the scrubber and subtitles are exact. The playlist route tells the
  // player where playback begins (X-Aurora-Start + EXT-X-START, from
  // streamprobe.segmentStart). Resetting timestamps here breaks playback (remux.js).

  // Disk guard: a full disk truncates store writes into "corrupt" pieces and kills
  // segment muxing with noise instead of answers. Refuse loudly while there is still
  // headroom (lib/disk.js keeps the figure fresh off the event loop).
  if (require("../lib/disk").freeBytesCached(HLS_ROOT) < 2 * 1024 * 1024 * 1024) {
    return Promise.reject(new Error("Server disk is nearly full — free space to stream"));
  }
  if (fmt !== "fmp4") fmt = null;
  const dir = jobDir(infoHash, fileIdx, ss, fmt, audio);
  const playlist = path.join(dir, "index.m3u8");

  // A poll from the stream we just moved off (see `retired`) must not resurrect
  // it: its dir is being torn down, so there is nothing here worth serving.
  if (!seek && Date.now() - (retired.get(dir) || 0) < RETIRED_MS) {
    return Promise.reject(new Error("Transcode was superseded"));
  }


  // A new job for the same file supersedes the old one: the player moved on, and the
  // abandoned ffmpeg would hold one of the slots for minutes.
  //
  // WHEN it dies matters. A job that already HAS a playlist is very likely the one the
  // viewer is watching, and the abandoned player keeps polling it while the seek
  // waits: killed up-front, that poll re-creates it, and the re-created job supersedes
  // the one the seek is waiting for. So a job with no playlist yet is killed at once,
  // and one with a playlist is retired only once THIS job is ready (below); a seek the
  // swarm can't serve leaves playback where it was.
  //
  // This runs BEFORE the reuse check below so it can't depend on which request arrives
  // first: the player fires its claim and its playlist load together.
  //
  // ONLY a deliberate move by the viewer (`seek`) retires another offset. A background
  // playlist poll must never: a poll is not the viewer moving.
  const victims = [];
  if (seek) {
    for (const [d, j] of jobs) {
      if (d === dir || !j.proc) continue;
      const base = path.basename(d);
      if (!base.startsWith(`${infoHash}-${fileIdx}-`)) continue;
      if (fs.existsSync(path.join(d, "index.m3u8"))) victims.push([d, j]);
      else retire(d, j);
    }
  }

  const retireVictims = () => {
    for (const [d, j] of victims) if (jobs.get(d) === j) retire(d, j);
  };

  // Reuse an existing job only if it's still valid: process still running, or its
  // playlist still on disk. A finished job whose dir was pruned away leaves a stale
  // resolved promise pointing at a deleted file: drop it and re-create.
  if (jobs.has(dir)) {
    const j = jobs.get(dir);
    if (j.proc || fs.existsSync(playlist)) {
      j.lastAccess = Date.now();
      j.ready.then(retireVictims, () => {}); // this offset is live: the old ones can go
      return j.ready;
    }
    jobs.delete(dir);
  }
  if (fs.existsSync(playlist)) { retireVictims(); return Promise.resolve(dir); }

  // Hard cap on simultaneous transcodes: refuse (the player shows "busy, retry")
  // rather than freeze the machine. The job THIS request is taking over from doesn't
  // count: it is the same viewer's old position, and counting it would mean one viewer
  // could never seek. A re-encode must also fit the budget by cost (encbudget.js).
  const victimCost = victims.reduce((n, v) => { const j = Array.isArray(v) ? v[1] : v; return n + (j && j.proc && j.cost ? j.cost : 0); }, 0);
  const spec = { srcW: hdrFacts && hdrFacts.width, srcH: hdrFacts && hdrFacts.height, codec: hdrFacts && hdrFacts.codec, fps: hdrFacts && hdrFacts.fps, tonemap: !!(hdrFacts && tonemap.enabled() && tonemap.isHdr(hdrFacts)), legacy: true };
  const cost = vcodec !== "copy" ? budget.costFor(spec) : 0;
  const memMb = vcodec !== "copy" ? budget.memOf(spec) : 0;
  let room = activeCount() - victims.length < Math.max(MAX_ACTIVE, budget.slots());
  if (room && vcodec !== "copy") {
    let load = 0;
    // (an encoder whose viewer has gone is not counted, and is stopped when this one is let in)
    try { load = require("./cpuwork").viewer.load(); } catch {}
    room = budget.admit({ cost, memMb, running: Math.max(0, load - victimCost), essential: true, replacing: victims.length > 0 }).ok;
    if (room) { try { require("./cpuwork").viewer.reclaim(); } catch {} }
  }
  if (!room) {
    try { require("../lib/signals").hit("no-encoder", "torrent"); } catch {}
    return Promise.reject(busyError("Server is busy transcoding other streams — try again in a moment"));
  }

  fs.mkdirSync(dir, { recursive: true });
  pruneOld(dir);

  // An HDR source gets ONE filter chain — the scale, then the tone map — when
  // tonemap.js says this host can afford it; null leaves the job as it was.
  const vf = vcodec === "copy"
    ? null
    : tonemap.vfFor(hdrFacts, {
        scale: SCALE,
        // another encode already running, here or on the library side: two tone-mapped 2160p
        // jobs at once make 1.1x real time each
        busy: activeCount() - victims.length + libraryEncodes() > 0,
        label: `${infoHash.slice(0, 8)}/${fileIdx}`,
      });
  const videoArgs = videoArgsFor(vcodec, vf);

  // Two input modes:
  //  • Normal play (ss=0): the torrent's in-order read stream, piped in.
  //  • Seek/resume (ss>0): the pipe can't seek. If the file is COMPLETE on disk,
  //    -ss the local file. Otherwise ffmpeg reads the torrent THROUGH OUR OWN
  //    HTTP RANGE ROUTE: every read blocks until WebTorrent delivers those exact
  //    bytes (and prioritizes them), so seeking to ANY minute works, at swarm
  //    speed. Never -ss on the sparse on-disk file: it reads zero-holes as data.
  const seeking = ss > 0;
  // `file.done` is set by webtorrent once every piece of the file is verified, and
  // unlike the File.downloaded getter it can't throw. A throw here would send an
  // instant local seek down the slow blocking-HTTP path.
  let complete = false;
  try { complete = !!file.done; } catch {}
  if (!complete) {
    try { complete = file.length > 0 && file.downloaded >= file.length; } catch {}
  }
  // How much of the file webtorrent considers VERIFIED right now, for the seek perf
  // event below. It explains "it says downloaded but the seek is slow": after a
  // restart the torrent re-hash-checks the whole file, and until that finishes every
  // read blocks on verification.
  let downloadedPct = -1;
  try { downloadedPct = Math.round((file.downloaded / file.length) * 100); } catch {}
  // FOCUS THE SWARM while a seek lands: a full-file selection spends the bandwidth
  // everywhere EXCEPT the three regions the seek needs. Without it only deliberate
  // reads hold priorities (the old stream's readahead, warmHead/warmTail, ffmpeg's
  // target reads). Restored the moment this job resolves or fails (the .finally
  // below).
  const focusSwarm = seeking && !complete;
  if (focusSwarm) {
    try { file.deselect(); } catch {}
  } else if (seeking) {
    try { file.select(); } catch {}
  }
  // MKV keeps its seek index (Cues) in the LAST ~0.1-1.7 MB of the file, so ffmpeg
  // cannot resolve `-ss` until those bytes exist, and the tail is typically the last
  // thing a swarm delivers. Pull it in parallel with ffmpeg's own reads: a read stream
  // is what makes WebTorrent mark those pieces critical.
  if (seeking && !complete) {
    warmTail(file);
    warmHead(file);
  }

  // Copy seeks add -noaccurate_seek: audio must start at the keyframe WITH the copied
  // video, or seg0's audio begins mid-fragment and hls.js holds the whole fragment
  // until the next playlist reload (~20 s; the full note is in remux.js).
  const seekArgs = vcodec === "copy" ? ["-noaccurate_seek", "-ss", String(ss)] : ["-ss", String(ss)];
  const inputArgs = seeking
    ? complete
      ? [...seekArgs, "-i", absPath]
      : [...seekArgs, "-seekable", "1",
         // A single failed read on this (deliberately blocking) route would otherwise kill
         // the whole transcode: let ffmpeg re-open the connection. http-protocol options
         // only, so they stay inside this branch.
         "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5",
         // (the pass through the sign-in wall: lib/internalpass.js)
         ...require("../lib/internalpass").ffArgs(),
         "-i", `http://127.0.0.1:${config.PORT}/stream/torrent/${infoHash}/${fileIdx}`]
    : ["-fflags", "+genpts", "-i", "pipe:0"];

  const spawnedAt = Date.now();
  const proc = spawn(
    config.FFMPEG,
    [
      "-v", "error",
      ...inputArgs,
      "-map", "0:v:0", "-map", `0:a:${audio}?`,
      ...videoArgs,
      "-c:a", "aac", "-ac", "2", "-b:a", "192k", "-af", AUDIO_GAIN,
      // The mpegts muxer's default delay starts segments at PTS ~1.4s. hls.js normalizes
      // that to 0, but NATIVE HLS (iPhone) uses raw PTS: its clock would run 1.4s off,
      // shifting subtitles and the scrubber.
      "-muxdelay", "0", "-muxpreload", "0",
      // Offset copy jobs keep the source's real timestamps (see the note at
      // the top of ensure) — the media timeline becomes content time.
      ...(seeking && vcodec === "copy" && fmt !== "fmp4" ? ["-copyts"] : []),
      "-f", "hls",
      "-hls_time", "4", // shorter segments → first frames reach the player sooner
      // A short FIRST segment starts playback after ~2s of encoded content. Going below 2
      // buys nothing: segments split on keyframes, -g 48 = 2s.
      "-hls_init_time", "2",
      "-hls_playlist_type", "event",
      "-hls_flags", "independent_segments+temp_file",
      // fMP4 segments when asked (Apple requires them for HEVC-in-HLS — S4)
      ...(fmt === "fmp4"
        ? ["-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4", // (a bare name — see the playlist argument below)
           // HEVC in fMP4 must carry the hvc1 sample tag for Apple: ffmpeg defaults to
           // hev1, which iOS refuses (black screen).
           ...(vtagHvc1 && vcodec === "copy" ? ["-tag:v", "hvc1"] : []),
           "-hls_segment_filename", path.join(dir, "seg%05d.m4s")]
        : ["-hls_segment_filename", path.join(dir, "seg%05d.ts")]),
      // ffmpeg puts the fMP4 init file in the PLAYLIST's folder, which it finds by the
      // last "/" in this argument. A full path for the init file is joined onto that
      // folder and fails on Linux; it works on Windows only because a back-slashed
      // playlist path has no "/" to find. So: a bare init name, and the playlist with
      // forward slashes.
      fmt === "fmp4" ? playlist.replace(/\\/g, "/") : playlist,
    ],
    { stdio: [seeking ? "ignore" : "pipe", "ignore", "pipe"], windowsHide: true }
  );
  deprioritize(proc);
  // a re-encode is somebody watching: background work stands back (cpuwork.js)
  if (vcodec !== "copy") { try { require("./cpuwork").viewer.track(proc, { kind: "torrent-transcode", label: file && file.name ? String(file.name).slice(0, 60) : infoHash, cost, memMb }); } catch {} }

  let rs = null;
  let inputBytes = 0; // how much of the file actually reached ffmpeg
  if (!seeking) {
    try {
      // recoveringStream, not createReadStream: webtorrent's read path wedges; this one
      // serves verified pieces straight from disk and self-heals the rest. file._torrent =
      // owner.
      rs = require("./torrent").recoveringStream(file, { torrent: file._torrent });
    } catch (err) {
      require("../lib/children").killNow(proc);
      return Promise.reject(err);
    }
    rs.on("data", (c) => { inputBytes += c.length; });
    rs.on("error", () => {});
    proc.stdin.on("error", () => {}); // EPIPE once ffmpeg exits — expected
    rs.pipe(proc.stdin);
  }

  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d.toString()));

  const job = { proc, cost, done: false, lastAccess: Date.now() };
  job.ready = new Promise((resolve, reject) => {
    const started = Date.now();
    // Seeks into not-yet-downloaded territory legitimately wait on the swarm (ffmpeg
    // reads via the blocking HTTP route): up to 5 minutes. "Skip to any minute" matters
    // more than a snappy failure.
    const startTimeout = seeking && !complete ? 300000 : 45000;
    const check = setInterval(() => {
      if (fs.existsSync(playlist)) {
        clearInterval(check);
        // The breakdown that makes a slow seek diagnosable from the perf log.
        if (seek) {
          perf.event(infoHash, "seek_ensure_detail", Date.now() - ensureStart, {
            ss, vcodec, complete, downloadedPct,
            mode: seeking ? (complete ? "local" : "http") : "pipe",
            spawnToPlaylistMs: Date.now() - spawnedAt,
          });
        }
        resolve(dir);
      } else if (Date.now() - started > startTimeout) {
        clearInterval(check);
        reject(new Error("The swarm couldn't deliver that part in time"));
      } else {
        // A client is awaiting this seek: keep the idle sweeper away while ffmpeg blocks on
        // swarm reads (touch() only fires on segment requests, which don't exist yet).
        job.lastAccess = Date.now();
      }
    }, 100); // the playlist gate is on every seek's critical path — poll tight

    proc.on("error", (err) => {
      clearInterval(check);
      reject(err);
    });
    proc.on("close", (code) => {
      job.done = true;
      job.proc = null;
      try { rs && rs.destroy(); } catch {}
      // Killed on purpose (idle sweeper / superseded by a newer seek) BEFORE producing a
      // playlist: reject promptly, so an awaiting client isn't left hanging for the full
      // start timeout.
      if (code === null && !fs.existsSync(playlist)) {
        clearInterval(check);
        if (jobs.get(dir) === job) jobs.delete(dir);
        reject(new Error("Transcode was superseded"));
        return;
      }
      if (code !== 0 && code !== null) {
        console.error(`[torrent-transcode] ffmpeg exited ${code} (${infoHash.slice(0, 8)}…):`, stderr.slice(-300));
        // a tone-mapped job that died in its filters: this source goes back
        // to the plain encode for every later job (see tonemap.veto)
        if (vf) tonemap.veto(hdrFacts, stderr);
        // A hard ffmpeg death on torrent bytes is the corruption tripwire: if this torrent's
        // verified map was restored from disk, stop trusting it, and the next add
        // re-verifies the whole store.
        try { require("./torrent").distrustBitfield(infoHash); } catch {}
        clearInterval(check);
        // Never keep a partial job: a playlist stump would replay a few seconds then stall
        // forever on every retry. Evict + delete, so the next request starts from scratch.
        if (jobs.get(dir) === job) jobs.delete(dir);
        if (!fs.existsSync(playlist)) {
          reject(new Error("Transcode failed"));
        } else {
          removeDir(dir);
        }
        return;
      }
      // STARVATION GUARD (pipe mode): if the input stream died early, ffmpeg sees EOF,
      // exits 0 and finalizes a VALID-looking short playlist, a 9-second "complete movie".
      // A "success" that consumed meaningfully less than the whole file is a failure:
      // evict + delete.
      if (code === 0 && !seeking && rs && file.length > 0 && inputBytes < file.length * 0.95) {
        console.error(`[torrent-transcode] input starved: ${inputBytes}/${file.length} bytes reached ffmpeg — evicting truncated output (${infoHash.slice(0, 8)}…)`);
        clearInterval(check);
        if (jobs.get(dir) === job) jobs.delete(dir);
        removeDir(dir);
      }
    });
  });

  // Evict a failed job so the next request can retry cleanly (otherwise the
  // rejected promise stays cached in the Map and every retry 504s instantly).
  job.ready.catch(() => {
    if (jobs.get(dir) === job) jobs.delete(dir);
    try { rs && rs.destroy(); } catch {}
    require("../lib/children").killNow(proc);
    if (proc.exitCode === null) proc.once("close", () => removeDir(dir)); else removeDir(dir);
  });

  // Retire the job(s) this one replaced, but only now that this playlist exists (see
  // the supersede loop). If this job never gets there, they keep running.
  if (victims.length) job.ready.then(retireVictims, () => {});

  // The landing is over (either way) — resume the whole-file download the
  // focusSwarm block above paused.
  if (focusSwarm) {
    const restore = () => { try { file.select(); } catch {} };
    job.ready.then(restore, restore);
  }

  jobs.set(dir, job);
  console.log(`[torrent-transcode] ${infoHash.slice(0, 8)}… file ${fileIdx} (${vcodec}${ss ? ` @${ss}s` : ""})`);
  return job.ready;
};

// Mark a job as still-in-use (called on every playlist/segment request) so the idle
// sweeper doesn't kill a stream the player is watching. `viewer` (the routes'
// viewerOf): who is reading it, and so whose goodbye may stop it (release, below).
const touch = (infoHash, fileIdx, ss = 0, fmt = null, audio = 0, viewer = null) => {
  const job = jobs.get(jobDir(infoHash, fileIdx, ss, fmt, audio));
  if (job) {
    job.lastAccess = Date.now();
    goodbye.note(job, viewer);
  }
};
const noteViewer = (dir, viewer) => goodbye.note(jobs.get(dir), viewer);

// A viewer LEFT this torrent file (the TV's player closed): its offset transcodes
// nobody else is in stop now rather than at the idle sweep (media/goodbye.js has
// whose goodbye it is). → how many stopped.
const release = (infoHash, fileIdx, viewer, now = Date.now()) => {
  if (!/^[a-f0-9]{40}$/i.test(String(infoHash)) || !/^\d+$/.test(String(fileIdx))) return 0;
  const prefix = `${String(infoHash).toLowerCase()}-${fileIdx}-`;
  const mine = [];
  for (const [d, j] of jobs) if (path.basename(d).toLowerCase().startsWith(prefix)) mine.push([d, j]);
  const stop = goodbye.toStop(mine, viewer, now);
  for (const d of stop) {
    const j = jobs.get(d);
    if (j) retire(d, j, "its viewer left:");
  }
  return stop.length;
};

// Kill transcodes whose player has stopped requesting segments (tab closed,
// navigated away), or ffmpeg goes on through the whole file for nobody.
setInterval(() => {
  const now = Date.now();
  for (const [dir, job] of jobs) {
    if (job.proc && now - job.lastAccess > IDLE_MS) {
      const p = job.proc;
      require("../lib/children").killNow(p);
      jobs.delete(dir);
      if (p.exitCode === null) p.once("close", () => removeDir(dir)); else removeDir(dir);
      console.log(`[torrent-transcode] idle-killed ${path.basename(dir)}`);
    }
  }
}, 30000).unref?.();

// Validate + resolve a request for a playlist or segment file.
const filePath = (infoHash, fileIdx, ss, file, fmt = null, audio = 0) => {
  if (!/^[a-f0-9]{40}$/i.test(infoHash) || !/^\d+$/.test(String(fileIdx)) || !/^\d+$/.test(String(ss))) return null;
  if (!/^(index\.m3u8|seg\d{5}\.(ts|m4s)|init\.mp4)$/.test(file)) return null;
  const abs = path.join(HLS_ROOT, jobKey(infoHash, fileIdx, ss, fmt === "fmp4" ? "fmp4" : null, audio), file);
  return fs.existsSync(abs) ? abs : null;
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
    let newest = 0;
    let size = 0;
    try { newest = (await fs.promises.stat(abs)).mtimeMs; } catch { continue; }
    let files = [];
    try { files = await fs.promises.readdir(abs); } catch {}
    for (const f of files) {
      try {
        const st = await fs.promises.stat(path.join(abs, f));
        size += st.size;
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      } catch {}
    }
    if (Date.now() - newest < maxAgeMs) continue;
    const again = jobs.get(abs);
    if (again && (again.proc || Date.now() - (again.lastAccess || 0) < IDLE_MS)) continue;
    removeDir(abs);
    jobs.delete(abs);
    freed += size;
  }
  return freed;
};
module.exports = { ensure, touch, noteViewer, release, filePath, bootSweep, sweepStale, HLS_ROOT, _internals: { jobKey, jobDir, videoArgsFor, SCALE, activeCount, jobs } };
