// Subtitle delivery: external SRT->WebVTT conversion and embedded-track
// extraction via ffmpeg, disk-cached so repeat loads are instant.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const cutShort = require("./cutshort");
const config = require("../config");
const scannerLib = require("../lib/lazy")(require, "./scanner");
const childrenLib = require("../lib/lazy")(require, "../lib/children");

const VTT_CACHE_DIR = path.join(config.CACHE_DIR, "vtt");
const inflight = new Map(); // cacheFile -> Promise<true: it is in the cache | false: it failed | null: that read left it out>

// A time as WebVTT wants it, to the digit: a browser leaves out a line timed "0:01:02,5".
const vttTime = (_, h, m, s, part = "") => `${h.padStart(2, "0")}:${m.padStart(2, "0")}:${s.padStart(2, "0")}.${part.padEnd(3, "0")}`;
// (the marks some files carry for other players, "{\an8}" and <font>, would be printed as words)
const srtToVtt = (srt) =>
  "WEBVTT\n\n" +
  srt
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
    .replace(/^(?!\d{2}:\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}:\d{2}\.\d{3}).*-->.*$/gm, (line) => line.replace(/(\d{1,2}):(\d{1,2}):(\d{1,2})(?:\s?[,.](\d{1,3}))?/g, vttTime))
    .replace(/\{\\[^}\n]*\}|<\/?font[^>\n]*>/gi, "");

// Decode subtitle bytes: strict UTF-8 first, then the legacy code page that yields
// real letters (Windows-1255 for Hebrew, Windows-1251 for Russian, 1252 for French and its
// neighbours: the same bytes are one alphabet in one page and another in the next), and strip
// any BOM.
// A UTF-16 file (Notepad's "Unicode") is told by its byte-order mark, or without one
// by every other byte being 0 in the first kilobyte of plain text.
const utf16Of = (buf) => {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return "utf-16le";
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return "utf-16be";
  const n = Math.min(buf.length - (buf.length % 2), 1024);
  if (n < 16) return null;
  let evenZero = 0, oddZero = 0;
  for (let i = 0; i < n; i += 2) { if (buf[i] === 0) evenZero++; if (buf[i + 1] === 0) oddZero++; }
  const half = n / 2;
  if (oddZero > half * 0.6 && evenZero < half * 0.05) return "utf-16le";
  if (evenZero > half * 0.6 && oddZero < half * 0.05) return "utf-16be";
  return null;
};

const decodeSubtitle = (buf) => {
  let text;
  const wide = utf16Of(buf);
  if (wide) {
    try {
      text = new TextDecoder(wide).decode(buf);
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      return text;
    } catch {}
  }
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      const heb = new TextDecoder("windows-1255").decode(buf);
      const rus = new TextDecoder("windows-1251").decode(buf);
      const hebLetters = (heb.match(/[\u05d0-\u05ea]/g) || []).length;
      const rusLetters = (rus.match(/[\u0410-\u044f\u0451\u0401]/g) || []).length;
      const count = (s, re) => (s.match(re) || []).length;
      const utf8 = new TextDecoder("utf-8").decode(buf);
      const west = new TextDecoder("windows-1252").decode(buf);
      // UTF-8 all the same, with a stray byte in it (an advert pasted in, a cut-off end)
      if (count(utf8, /\ufffd/g) * 10 < count(utf8, /[^\x00-\x7f\ufffd]/g)) text = utf8;
      // French, Spanish, German: such a letter stands among plain ones, not among its like
      else if (count(west, /[a-z][\xc0-\xff]|[\xc0-\xff][a-z]/gi) > count(west, /[\xc0-\xff]{2,}/g)) text = west;
      else text = rusLetters > hebLetters ? rus : heb;
    } catch {
      text = buf.toString("utf-8");
    }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
};

// An external subtitle file as it should be PLAYED: lined up when the background
// check found it off (the file on disk is never rewritten), and with the punctuation
// of a Hebrew/Arabic file authored for renderers without bidi put back. -> { text
// (WebVTT), how: [what was done] }
const playable = (subPath, content) => {
  const subsync = require("./subsync");
  const ext = path.extname(subPath).toLowerCase();
  const how = [];
  let text = content;
  let srt = ext === ".srt";
  // Lined up with the FILM'S AUDIO (media/subaudio.js) goes first, as it is what is
  // actually said; else with the video's own text track (media/sublang.js).
  let audio = null;
  let trackSync = true;
  try {
    const subaudio = require("./subaudio");
    audio = subaudio.planFor({ kind: "file", path: subPath });
    trackSync = subaudio.trackSyncAllowed({ kind: "file", path: subPath });
  } catch {}
  let sync = null;
  if (!audio && trackSync) { try { sync = require("./sublang").syncFor(subPath); } catch {} }
  if (audio && (ext === ".srt" || ext === ".vtt")) {
    const cues = subsync.parse(text);
    if (cues.length) {
      text = subsync.toSrt(require("./audiosync").applyPlan(cues, audio.plan));
      srt = true;
      how.push(`audio: ${audio.words}${audio.source === "resync" ? " (resync)" : ""}`);
    }
  } else if (sync && (ext === ".srt" || ext === ".vtt")) {
    const cues = subsync.parse(text);
    if (cues.length) {
      text = subsync.toSrt(subsync.retime(cues, sync.scale, sync.offset));
      srt = true;
      how.push(`${sync.how}: x${sync.scale.toFixed(4)} ${sync.offset >= 0 ? "+" : ""}${sync.offset.toFixed(2)}s`);
    }
  }
  const rtl = subsync.fixRtlPunctuation(text);
  if (rtl.changed) {
    text = rtl.text;
    how.push(`rtl punctuation x${rtl.changed}`);
  }
  return { text: srt ? srtToVtt(text) : text, how };
};

// Serve an external subtitle file as WebVTT, read without blocking. The dates the
// timing checks compare come from the library walk where it dated the file
// (media/scanner.js withLastWalk).
const serveExternal = async (subPath, res) => {
  let content;
  try {
    content = decodeSubtitle(await fs.promises.readFile(subPath));
  } catch {
    return res.status(404).send("Subtitle not found");
  }
  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  // revalidated (a cheap 304 by ETag) rather than kept for an hour: a timing
  // repair can land while somebody is watching, and the next load must get it
  res.setHeader("Cache-Control", "no-cache");
  let out;
  try { out = scannerLib().withLastWalk(() => playable(subPath, content), { knownOnly: true }); } catch { out = playable(subPath, content); }
  if (out.how.length) res.setHeader("X-Aurora-Subtitle-Repair", out.how.join("; ").slice(0, 200));
  res.send(out.text);
};

// Where an extracted track is kept (one file per video, mtime and track).
const cacheFileFor = (videoPath, mtime, trackIndex) =>
  path.join(VTT_CACHE_DIR, `${crypto.createHash("md5").update(`${videoPath}|${mtime}|${trackIndex}`).digest("hex")}.vtt`);

// Where a run writes a track until it is whole. Each run its own: the background and a viewer
// can be reading the same film.
let runs = 0;
const partOf = (file) => `${file}.${++runs}.part`;
// The whole track takes its place in the cache. -> is it there?
const keep = (part, file) => { try { fs.renameSync(part, file); return true; } catch { drop(part); return fs.existsSync(file); } };
const drop = (part) => { try { fs.unlinkSync(part); } catch {} };

// A SubStation track (anime has them) comes out of ffmpeg with its drawings among the words
// ("m 0 0 l 100 0"), with "\h" and "{a note}", and with empty lines inside a cue, where the cue
// ends for a player. Kept as ffmpeg wrote it, said as it is meant. (ASCII only: also on UTF-8 bytes read as latin1.)
const CUE = /^(?=(?:\d+:)?\d\d:\d\d\.\d{3} --> )/m;
const DRAWING = /^ *m(?: +-?[\d.]+){2,}(?: +(?:[mnlbspc]|-?[\d.]+))* *$/;
const plainCues = (vtt) => vtt.split(CUE).map((cue) => {
  if (!/^\d/.test(cue)) return cue;
  const [time, ...lines] = cue.split("\n");
  const words = lines.map((l) => l.replace(/\{[^}]*\}/g, "").replace(/\\h/g, " ")).filter((l) => l.trim() && !DRAWING.test(l));
  return words.length ? `${time}\n${words.join("\n")}\n${cue.endsWith("\n\n") ? "\n" : ""}` : "";
}).join("");
const isSubStation = (videoPath, trackIndex) => {
  const meta = deps.meta(videoPath);
  return ((meta && meta.subtitleStreams) || []).some((s) => s.index === trackIndex && /^(?:ass|ssa)$/.test(s.codec));
};
const cachedText = (videoPath, trackIndex, file) => {
  const text = fs.readFileSync(file, "utf-8");
  return isSubStation(videoPath, trackIndex) ? plainCues(text) : text;
};

// Text tracks of a Matroska film by its own index, not out of the whole film
// (media/mkvsubs.js). -> { indices: the tracks it has, start, mkv: what ffmpeg reads } | null
const linesOf = async (videoPath, indices, mtime) => {
  const meta = /\.(?:mkv|webm)$/i.test(videoPath) ? deps.meta(videoPath) : null;
  // (what is known of the film a new one took the place of is no use)
  if (!meta || meta.mtime !== mtime || !Number.isFinite(meta.start) || !indices.length) return null;
  const lines = await deps.openLines(videoPath, indices, { count: (meta.subtitleStreams || []).length });
  return lines && { ...lines, start: meta.start };
};
// (the film's clock begins where its first stream does: ffmpeg takes that off when it reads the
// film, and cannot know it from the lines alone)
const inputOf = (videoPath, lines) => (lines ? ["-copyts", "-itsoffset", (-lines.start).toFixed(6), "-f", "matroska", "-i", "pipe:0"] : ["-i", videoPath]);
// (ended when what the index promised is not there)
const feed = (ffmpeg, lines) => {
  const wrong = () => ffmpeg.kill("SIGKILL");
  ffmpeg.stdin.on("error", () => {});
  if (lines.mkv.destroyed) return wrong();
  lines.mkv.on("error", wrong);
  lines.mkv.pipe(ffmpeg.stdin);
};

// Every listed embedded text track of a video in ONE pass over the file: a subtitle
// stream is spread through the whole of it, so forty tracks one at a time would be
// forty full reads. Written to the cache the player's requests are answered from;
// tracks already cached are read, not extracted.
//   -> Promise<{ [trackIndex]: vttText }>   (a track that failed is missing)
// opts.spawned(child): handed the ffmpeg process (the background budget lowers and
// pauses it, media/cpuwork.js). opts.lines: what linesOf gave, to read instead.
const extractRun = (videoPath, indices, opts = {}) =>
  new Promise((resolve) => {
    let mtime = 0;
    try { mtime = fs.statSync(videoPath).mtimeMs; } catch { return resolve({}); }
    const out = {};
    const todo = [];
    for (const i of indices) {
      const f = cacheFileFor(videoPath, mtime, i);
      try { out[i] = cachedText(videoPath, i, f); } catch { todo.push(i); }
    }
    if (!todo.length || !config.ffmpegAvailable) return resolve(out);
    makeRoom();
    fs.mkdirSync(VTT_CACHE_DIR, { recursive: true });
    const { lines } = opts;
    const args = ["-v", "error", "-nostdin", ...inputOf(videoPath, lines)];
    const parts = new Map(todo.map((i) => [i, partOf(cacheFileFor(videoPath, mtime, i))]));
    for (const [i, part] of parts) args.push("-map", `0:s:${lines ? lines.indices.indexOf(i) : i}`, "-f", "webvtt", "-y", part);
    let proc;
    try {
      proc = spawn(config.FFMPEG, args, { stdio: [lines ? "pipe" : "ignore", "ignore", "pipe"], windowsHide: true });
    } catch {
      return resolve(out);
    }
    if (lines) { deps.lower(proc.pid); feed(proc, lines); }
    else {
      reading.set(videoPath, proc);
      if (opts.spawned) { try { opts.spawned(proc); } catch {} }
    }
    let stderr = "";
    proc.stderr.on("data", (d) => { if (stderr.length < 4000) stderr += d; });
    // (half an hour of its own: while it stands paused for somebody's film, hours maybe, it does not count)
    let left = opts.timeoutMs || 30 * 60 * 1000;
    const step = Math.min(left, 30 * 1000);
    const killer = setInterval(() => {
      if (require("./cpuwork").background.isPaused(proc) || (left -= step) > 0) return;
      try { proc.kill("SIGKILL"); } catch {}
    }, step);
    const finish = (code) => {
      clearInterval(killer);
      if (reading.get(videoPath) === proc) reading.delete(videoPath);
      for (const i of todo) {
        const f = cacheFileFor(videoPath, mtime, i);
        if (code === 0) keep(parts.get(i), f);
        else drop(parts.get(i));
        try { out[i] = cachedText(videoPath, i, f); } catch {}
      }
      if (proc.overtaken && code !== 0) return resolve(extractAll(videoPath, indices, opts));
      if (code !== 0) console.error(`[subs] extracting ${todo.length} track(s) from ${path.basename(videoPath)} failed:`, stderr.trim().slice(-200) || code);
      resolve(out);
    };
    let cut = false; // (half the subtitles: not to be kept)
    proc.stderr.on("data", (d) => { if (cutShort(String(d))) cut = true; });
    proc.on("error", () => finish(-1));
    proc.on("close", (code) => finish(cut ? -1 : code));
  });

// The same, by the film's index for the tracks it has one for; and none that a player is
// having read this moment: a read of the whole film leaves them all in the cache. A player
// whose own read is one of the whole film does not wait for the background's (it may stand
// paused for hours): it stops it and reads (overtake).
const reading = new Map(); // videoPath -> the background's ffmpeg, on the whole film
const extractAll = async (videoPath, indices, opts = {}) => {
  let mtime = 0;
  try { mtime = fs.statSync(videoPath).mtimeMs; } catch { return {}; }
  const fileOf = (i) => cacheFileFor(videoPath, mtime, i);
  const players = async () => { while (indices.some((i) => inflight.has(fileOf(i)))) await Promise.all(indices.map((i) => inflight.get(fileOf(i)))); };
  await players();
  const todo = indices.filter((i) => !fs.existsSync(fileOf(i)));
  const lines = config.ffmpegAvailable ? await linesOf(videoPath, todo, mtime) : null;
  if (lines) await extractRun(videoPath, lines.indices, { ...opts, lines });
  await players(); // (one that came meanwhile)
  return extractRun(videoPath, indices, opts);
};
const overtake = (videoPath) => {
  const proc = reading.get(videoPath);
  if (!proc) return;
  proc.overtaken = true;
  proc.kill("SIGKILL");
};

// Extract an embedded text subtitle track as WebVTT, streaming to the response while
// also caching to disk.
// A track somebody pressed Resync on is served moved to the audio
// (media/subaudio.js); the extraction cache stays the file's. Revalidated (no-cache,
// a 304 by ETag), so such a correction reaches the other devices on their next load.
const serveEmbedded = (videoPath, trackIndex, res) => {
  if (!config.ffmpegAvailable)
    return res.status(503).send("ffmpeg not available");
  const audio = embeddedPlan(videoPath, trackIndex);
  if (audio) {
    return vttText({ videoPath, trackIndex, original: true }).then((text) => {
      if (text == null) return res.status(500).send("Failed to extract subtitle");
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Aurora-Subtitle-Repair", `audio: ${audio.words} (resync)`.slice(0, 200));
      res.send(moveEmbedded(text, audio));
    }, () => res.status(500).send("Failed to extract subtitle"));
  }
  return extractEmbedded(videoPath, trackIndex, res);
};

const embeddedPlan = (videoPath, trackIndex) => {
  try { return require("./subaudio").planFor({ kind: "emb", video: videoPath, index: trackIndex }); } catch { return null; }
};
const moveEmbedded = (text, audio) => {
  const subsync = require("./subsync");
  return srtToVtt(subsync.toSrt(require("./audiosync").applyPlan(subsync.parse(text), audio.plan)));
};

// The file's other text tracks, for the same pass (deps.textTracks below).
const MAX_SIBLINGS = 63;
const deps = {
  keep: { max: 20000, down: 19000 }, // files in the cache: about 1 GB
  textTracks: (videoPath) => {
    try {
      const meta = require("./metadata").getCached(videoPath);
      return meta && Array.isArray(meta.subtitleStreams) ? meta.subtitleStreams.filter((x) => x && x.text).map((x) => x.index) : [];
    } catch { return []; }
  },
  meta: (videoPath) => { try { return require("./metadata").getCached(videoPath); } catch { return null; } },
  openLines: (...a) => require("./mkvsubs").open(...a),
  spawn: (...a) => spawn(...a),
  // Below normal for the CPU, and on Linux the idle I/O class: the read is the whole
  // film, on the disk the viewer's own stream comes from. Not the lowest CPU class, as
  // somebody is waiting: on a busy small box that made the first one 29 s instead of
  // 15.
  lower: (pid) => {
    const os = require("os");
    try { os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    require("../lib/idleio").idleIo(pid);
  },
};

// The extraction itself (the file's own timing).
//
// By the film's index when it has one for the track (linesOf). Else one text track is a read
// of the whole film, so the first request for any of a file's tracks extracts ALL
// of them in that one read: the asked one streamed to the response, every other one into
// the cache, and a request for one meanwhile waits on the same read. The player's hls.js can
// ask for all of them at once, and an episode can have 43. Below normal priority
// (deps.lower): the picture comes first.
const extractEmbedded = (videoPath, trackIndex, res, { alone = false, whole = false } = {}) => {

  let mtime = 0;
  let size = 0;
  try {
    ({ mtimeMs: mtime, size } = fs.statSync(videoPath));
  } catch {
    return res.status(404).send("Video not found");
  }

  const cacheFile = cacheFileFor(videoPath, mtime, trackIndex);

  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");

  const subStation = isSubStation(videoPath, trackIndex);
  const sendCached = () => {
    if (!subStation) return res.sendFile(cacheFile);
    try { res.send(cachedText(videoPath, trackIndex, cacheFile)); } catch { res.status(500).send("Failed to extract subtitle"); }
  };
  if (fs.existsSync(cacheFile)) return sendCached();

  if (inflight.has(cacheFile)) {
    inflight.get(cacheFile).then((ok) => {
      if (ok) sendCached();
      // (that one read by the film's index, for its own track only; now others are waiting too: one
      // read of the film for all of them)
      else if (ok === null) extractEmbedded(videoPath, trackIndex, res, { whole: true });
      else if (!alone) extractEmbedded(videoPath, trackIndex, res, { alone: true });
      else res.status(500).send("Failed to extract subtitle");
    });
    return;
  }

  makeRoom();
  fs.mkdirSync(VTT_CACHE_DIR, { recursive: true });
  // the file's other text tracks not yet in the cache nor being read
  const siblings = alone ? [] : deps.textTracks(videoPath)
    .filter((i) => i !== trackIndex)
    .map((i) => ({ i, file: cacheFileFor(videoPath, mtime, i) }))
    .filter((x) => !fs.existsSync(x.file) && !inflight.has(x.file))
    .slice(0, MAX_SIBLINGS);
  // Every line goes out as it is read: the apps put up what has come so far, and the whole read takes as long as
  // the disk needs for the film. Gathered by ffmpeg (32 KB) or for the compression, all of it comes at the end.
  res.setHeader("Cache-Control", "no-cache, no-transform");

  const jobs = new Map(); // track -> { file, done }: what others wait for
  for (const x of [{ i: trackIndex, file: cacheFile }, ...siblings]) inflight.set(x.file, new Promise((done) => jobs.set(x.i, { file: x.file, done })));
  const settle = (i, ok) => {
    const job = jobs.get(i);
    jobs.delete(i);
    inflight.delete(job.file);
    job.done(ok);
  };
  let sent = 0; // bytes of the track the client has
  let held = ""; // (SubStation: the cue that is not whole yet)
  const fail = (why) => {
    for (const i of [...jobs.keys()]) settle(i, false);
    console.error(`ffmpeg failed extracting track ${trackIndex} from ${videoPath}:`, why);
    if (!res.headersSent) res.status(500).send("Failed to extract subtitle");
    else res.end();
  };

  const read = (lines) => {
    // (what does not come by the index is another read, when somebody asks for it)
    if (lines) for (const i of [...jobs.keys()]) if (!lines.indices.includes(i)) settle(i, null);
    const parts = [...jobs].map(([i, { file }]) => ({ i, file, part: partOf(file) }));
    const [own, ...others] = parts;
    if (!lines) overtake(videoPath);
    const nth = (i) => (lines ? lines.indices.indexOf(i) : i);
    const args = ["-v", "error", "-nostdin", ...inputOf(videoPath, lines), "-map", `0:s:${nth(trackIndex)}`, "-flush_packets", "1", "-f", "webvtt", "-"];
    for (const x of others) args.push("-map", `0:s:${nth(x.i)}`, "-f", "webvtt", "-y", x.part);
    const ffmpeg = deps.spawn(config.FFMPEG, args, { stdio: [lines ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true });
    deps.lower(ffmpeg.pid);
    if (lines) feed(ffmpeg, lines);

    const fileStream = fs.createWriteStream(own.part);
    let kept = true; // (a full drive: nothing is better than half a track in the cache)
    fileStream.on("error", (e) => {
      kept = false;
      ffmpeg.stdout.resume(); // (Node stops the whole flow when a pipe's end breaks, the viewer's too)
      console.error(`[subs] ${path.basename(videoPath)}: track ${trackIndex} could not be cached: ${e.message}`);
    });
    ffmpeg.stdout.pipe(fileStream);
    let seen = 0; // (a second run says again what the first one said)
    ffmpeg.stdout.on("data", (c) => {
      const fresh = c.subarray(Math.min(c.length, sent - seen));
      seen += c.length;
      if (!fresh.length) return;
      sent += fresh.length;
      // Not held back by a client that takes it slowly (a phone gone to sleep): others
      // wait for the same read. Client gone? The extraction goes on, for the cache.
      if (!subStation) { if (!res.destroyed) res.write(fresh); return; }
      const cues = (held + fresh.toString("latin1")).split(CUE);
      held = cues.pop();
      if (cues.length && !res.destroyed) res.write(Buffer.from(plainCues(cues.join("")), "latin1"));
    });

    try { childrenLib().track(ffmpeg, "subtitle"); } catch {}
    // Bounded: only the end of what it said is logged. And a time limit: a hung read
    // would keep every later request for this subtitle waiting for ever. (Ten minutes, or
    // what the film takes at 20 MB a second: a disc's copy on a USB drive.)
    let stderr = "";
    ffmpeg.stderr.on("data", (d) => { stderr = (stderr + d.toString()).slice(-4000); });
    const hung = setTimeout(() => { try { ffmpeg.kill("SIGKILL"); } catch {} }, Math.max(10 * 60 * 1000, size / 20000));
    hung.unref?.();
    let over = false;
    const end = (code) => {
      if (over) return;
      over = true;
      clearTimeout(hung);
      if (cutShort(stderr)) code = -1; // (half the subtitles: not to be kept)
      fileStream.end(() => {
        if (code === 0) {
          for (const x of parts) settle(x.i, (x !== own || kept) && keep(x.part, x.file));
          if (!kept) drop(own.part);
          return res.end(Buffer.from(plainCues(held), "latin1"));
        }
        for (const x of parts) drop(x.part);
        // the index was wrong (a damaged film): out of the film itself
        if (lines) return start(null);
        if (!others.length || (sent && code === null)) return fail(stderr.trim().slice(-300) || "(no stderr)");
        // one of the others could not be written (a mislabelled track; a full
        // drive, half-way): the asked one alone, or the rest of it
        for (const x of others) settle(x.i, false);
        start(null);
      });
    };
    ffmpeg.on("error", (err) => {
      console.error("ffmpeg spawn error:", err.message);
      stderr = err.message;
      end(-1);
    });
    ffmpeg.on("close", end);
  };
  // (no process to be had: whoever waits must hear of it)
  const start = (lines) => { try { read(lines); } catch (e) { fail(e.message); } };
  if (whole) start(null);
  else linesOf(videoPath, [...jobs.keys()], mtime).then(start, () => start(null));
};

// A subtitle's WebVTT as TEXT (null when it can't be had), for the AirPlay subtitle
// playlist, which adds the timestamp map Apple's players want (routes/stream.js).
// `original`: the embedded track as the file has it, without a Resync's correction
// (what the alignment itself reads).
const vttText = async ({ subPath = null, videoPath = null, trackIndex = 0, original = false } = {}) => {
  if (videoPath && !subPath && !original) {
    const audio = embeddedPlan(videoPath, trackIndex);
    if (audio) {
      const text = await vttText({ videoPath, trackIndex, original: true });
      return text == null ? null : moveEmbedded(text, audio);
    }
  }
  if (subPath) {
    try {
      // as the player gets it (serveExternal): lined up and with the
      // punctuation repaired, so the Apple TV shows the same timing
      return playable(subPath, decodeSubtitle(fs.readFileSync(subPath))).text;
    } catch {
      return null;
    }
  }
  if (!videoPath || !config.ffmpegAvailable) return null;
  let mtime = 0;
  try { mtime = fs.statSync(videoPath).mtimeMs; } catch { return null; }
  const cacheFile = cacheFileFor(videoPath, mtime, trackIndex);
  const read = () => { try { return cachedText(videoPath, trackIndex, cacheFile); } catch { return null; } };
  if (fs.existsSync(cacheFile)) return read();
  // run the extraction into a sink that keeps nothing: what is wanted is
  // the cache file it leaves behind
  await new Promise((done) => {
    const sink = { headersSent: false, destroyed: false, setHeader() {}, status: () => sink, write() {}, send: done, sendFile: done, end: done };
    extractEmbedded(videoPath, trackIndex, sink);
  });
  return read();
};

// Some 55 KB each and up to 64 a film, those of films long deleted too: the oldest go.
const makeRoom = () => { require("../lib/dirsweep").trim(VTT_CACHE_DIR, deps.keep).catch(() => 0); };

const clearCache = () => {
  try {
    fs.rmSync(VTT_CACHE_DIR, { recursive: true, force: true });
  } catch {}
};

module.exports = { serveExternal, serveEmbedded, vttText, clearCache, extractAll, decodeSubtitle, srtToVtt, playable, _deps: deps };
