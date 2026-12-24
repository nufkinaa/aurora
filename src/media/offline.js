// Offline copies: an MP4 a device can decode on its own, per library video, at the
// quality the person asked for. Made once, cached under data/cache/offline, served
// by /offline/file/:id. Cheapest way first:
//   original   the file as it is; else, when the device decodes the VIDEO, a
//              REMUX (the video copied into an MP4, only the sound made another,
//              and only one the device does not decode)
//   1080 / 720 / 480   a re-encode to H.264 at that height (never upscaled)
// TWO LANES, one ffmpeg in each: the repackagings (the disk's speed), and the
// re-encodes, which wait for their place (cpuwork.js: BACKGROUND work, paused or
// shed under a viewer's encode).
// A person's own request goes ahead of every copy made ahead of time
// (preconvert.js): a waiting one is passed, a running one SET ASIDE. A job that
// waits says why (status().wait); one that produces nothing for STALL_MS is stopped
// as failed.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const config = require("../config");
const scanner = require("./scanner");
const metadata = require("./metadata");
const playpath = require("./playpath");
const soundLib = require("./sound");

const DIR = path.join(config.CACHE_DIR, "offline");
const DIRECT_CONTAINERS = new Set(["mp4", "m4v", "mov"]);
const DIRECT_AUDIO = new Set(["aac", "mp3"]);
const QUALITIES = ["original", "1080", "720", "480"];
// What a veryfast crf-23 encode tends to weigh, for the size shown BEFORE
// anything is made (kbit/s, video + stereo AAC). An estimate, said as one.
const KBPS = { 1080: 4200 + 128, 720: 2100 + 128, 480: 950 + 128 };

// The server's disk is small and these copies are DUPLICATES of files it already
// holds, for a device to fetch: removed half a day after a copy was last asked for,
// the oldest go first once the folder passes its cap, and nothing is made when the
// disk has no room for it.
const KEEP_MS = 12 * 3600 * 1000;
const MAX_BYTES = Math.max(1, Number(config.offlineCacheGb) || 8) * 1024 ** 3;
const IN_USE_MS = 30 * 60 * 1000;
const HEADROOM_BYTES = 5 * 1024 ** 3; // free space that must remain after a copy is made

// "<id>|<quality>" -> { state, progress, error, caps, keepMs, ahead, house, wanted,
//   lane, child, place, startedAt, queuedAt, lastOutputAt, shed, cancelled, stalled }
//   ahead   made ahead of time (preconvert.js): nobody is waiting for it
//   house   it was asked for ahead of time as well: a person's cancel does not stop it
//   wanted  who waits for it (a Set): a device that asks again (it paused, it was off the line)
//           is one still, or its cancel would leave the server making a copy for nobody
const jobs = new Map();
const queue = []; // { id, q, ahead, lane } — in the order asked; a person's go first (takeNext)
const lanes = { copy: null, encode: null }; // the job key running in each lane
let encodeAsk = null; // a place at cpuwork's gate is being asked for (which job gets it is chosen when it comes)

// What is asked for outlives a restart of the server: people's devices go on asking "is it ready?",
// and an "I know of no such copy" is the end of the download there; a copy made ahead of time is asked
// for once, when its film lands. Three times at most, in case it is the copy that ends the server.
const RECALLS = 3;
let kept = null;
const keptJobs = () => {
  const { JsonStore } = require("../lib/jsonstore");
  return kept || (kept = new JsonStore(path.join(config.CACHE_DIR, "offline-jobs.json"), { jobs: [] }));
};
let recalled = false;
const remember = () => {
  if (!recalled) return; // (what the last run left is not read yet)
  const s = keptJobs();
  s.data.jobs = [...jobs].filter(([, j]) => (j.wanted.size || j.house) && (j.state === "queued" || j.state === "working"))
    .map(([key, j]) => ({ key, caps: j.caps, keepMs: j.keepMs, house: j.house, wanted: [...j.wanted], queuedAt: j.queuedAt, recalls: j.recalls || 0 }));
  s.save();
};
const recall = () => {
  if (recalled || !scanner.index.scannedAt) return recalled;
  recalled = true;
  for (const j of keptJobs().data.jobs || []) {
    const [id, q] = j.key.split("|");
    const e = entryFor(id);
    if (!e || jobs.has(j.key) || j.recalls >= RECALLS || Date.now() - j.queuedAt > Math.max(KEEP_MS, j.keepMs) || fs.existsSync(outFileFor(id, e.path, q))) continue;
    const lane = isEncode(q) ? "encode" : "copy";
    const ahead = !j.wanted.length;
    jobs.set(j.key, { state: "queued", progress: 0, caps: j.caps, keepMs: j.keepMs, ahead, house: j.house, wanted: new Set(j.wanted), lane, queuedAt: j.queuedAt, recalls: j.recalls + 1 });
    queue.push({ id, q, ahead, lane });
    console.log(`[offline] ${id} at ${q}: the server was restarted ${ahead ? "before it was made" : "while somebody waited for it"} — queued again`);
    // (it hears of finished copies from its first use on, and tells the device)
    if (j.wanted.some((w) => w.startsWith("wish:"))) require("./offlinewish").prune();
  }
  pump();
  return true;
};

const STALL_MS = 10 * 60 * 1000; // no word from ffmpeg for this long (not paused): it is stuck

// A copy is a quality AND a sound. The sound rides in the quality as a VARIANT
// ("720~a1" is 720p with the file's second audio stream), so everything keyed by the
// quality (jobs, the queue, the file name, /offline/file?q=) covers it. A plain
// "720" is the first audio stream (older apps send nothing else). An original that is
// repackaged says what became of its sound (originalOf):
//   ~own   copied (AC-3, E-AC-3 with its Atmos, FLAC…)
//   ~full  made AAC with the film's channels, for the phone app
//   ~mc    the same for a browser that has the speakers
//   none   AAC already, or made stereo AAC
//   normQuality(q, a?) → "720" | "720~a2" …   splitV(v) → { q: "720", a: 2, s: "" }
const VARIANT_RE = /^(original|1080|720|480)(?:~a(\d{1,2}))?(?:~(own|full|mc))?$/;
const variant = (q, a = 0, s = "") => `${q}${a > 0 ? `~a${a}` : ""}${q === "original" && s ? `~${s}` : ""}`;
const normQuality = (q, a = 0) => {
  const m = VARIANT_RE.exec(String(q));
  if (!m) return normQuality("720", a);
  return variant(m[1], m[2] != null ? Number(m[2]) : Number(a) > 0 ? Math.min(63, Math.floor(Number(a))) : 0, m[3]);
};
const splitV = (v) => {
  const m = VARIANT_RE.exec(String(v));
  return m ? { q: m[1], a: Number(m[2]) || 0, s: m[3] || "" } : { q: String(v), a: 0, s: "" };
};
const jobKey = (id, q) => `${id}|${q}`;

const entryFor = (id) => {
  const e = scanner.resolve(id);
  return e && e.kind === "video" && fs.existsSync(e.path) ? e : null;
};

const mtimeOf = (p) => {
  try { return Math.floor(fs.statSync(p).mtimeMs); } catch {}
  const seen = scanner.walkedStat(p); // (its drive is away for a moment: its date as the last walk saw it)
  return seen ? Math.floor(seen.mtimeMs) : 0;
};

// 720 has no quality in its file name: older copies are still found.
const outFileFor = (id, srcPath, q = "720") =>
  path.join(DIR, `${id}-${mtimeOf(srcPath)}${q === "720" ? "" : `-${String(q).replace(/~/g, "-")}`}.mp4`);

// Can a browser play the file as it is? Only when we KNOW the codecs are H.264 +
// AAC/MP3 in an MP4-family container; an unprobed MP4 is assumed fine (ffprobe
// missing means no transcode is possible anyway).
const isDirect = (srcPath) => {
  const ext = path.extname(srcPath).slice(1).toLowerCase();
  if (!DIRECT_CONTAINERS.has(ext)) return false;
  const m = metadata.getCached(srcPath);
  if (!m) return true;
  const v = m.video && m.video.codec;
  const a = (m.audioStreams || [])[0];
  if (v && v !== "h264") return false;
  if (a && a.codec && !DIRECT_AUDIO.has(a.codec)) return false;
  return true;
};

// How "original" is reached for this file on this device: served as is, remuxed
// (video copied), or not at all (the device can't decode the video). `caps.hevc`:
// the client says its browser plays HEVC in MP4.
const originalMode = (srcPath, caps = {}) => {
  if (isDirect(srcPath)) return "direct";
  const m = metadata.getCached(srcPath);
  const v = m && m.video && m.video.codec;
  if (!v) return null; // unprobed: no way to promise it plays
  const tenBit = m.video.bitDepth && m.video.bitDepth > 8;
  if (v === "h264" && !tenBit) return "remux";
  if (v === "hevc" && caps.hevc && !playpath.ownDecoderOnly(m.video)) return "remux";
  return null;
};

// The same for a device that has said what it plays (`caps.id`: its report, media/avcaps.js;
// `caps.mc`: a browser with more than two speakers). Wherever the phone app plays the file, the
// copy IS the file: every layer of the picture, every sound and language. Else the picture is
// copied, and of the sound only what the device does not decode is made another, with the film's
// own channels.
//   → { mode: "direct" | "remux", track, sound, play? } or null
const SOUND_IN_MP4 = new Set(["aac", "mp3", "ac3", "eac3", "flac", "opus"]);
const deviceOf = (caps) => (caps && caps.id ? require("./avcaps").lookup(String(caps.id)) : null);
const factsOf = (srcPath, m) =>
  playpath.factsOfItem({
    container: path.extname(srcPath).slice(1), width: m.width, height: m.height, video: m.video,
    audioTracks: scanner.audioTracksOf(m), audio: (m.audioStreams || [])[0],
  });
const originalOf = (srcPath, caps = {}, audio = 0) => {
  const m = metadata.getCached(srcPath);
  const device = deviceOf(caps);
  const facts = device && m && m.video ? factsOf(srcPath, m) : null;
  const first = facts && playpath.decide(facts, device, { track: audio });
  // a browser with the speakers gets the film's channels; any other has always had stereo
  const forWeb = (t) => (caps.mc && t && !DIRECT_AUDIO.has(t.codec) && t.channels > 2 ? "mc" : "");
  if (!first) {
    const mode = originalMode(srcPath, caps);
    if (!mode) return null;
    // (another of its sounds than the first: a repackaging with that one)
    if (mode === "direct" && !audio) return { mode, track: 0, sound: "" };
    return { mode: "remux", track: audio, sound: forWeb(m && (m.audioStreams || [])[audio]) };
  }
  const track = playpath.bestTrack(first, audio);
  const play = track === audio ? first : playpath.decide(facts, device, { track });
  const web = device.client === "web";
  // (a browser keeps an MP4, and hears only the first sound of a file; and HEVC in one may be
  // named the way Safari refuses, which a repackaging puts right)
  const keeps = track === 0 && DIRECT_CONTAINERS.has(path.extname(srcPath).slice(1).toLowerCase()) && facts.video.codec !== "hevc";
  if (play.mode === "direct" && (!web || keeps)) return { mode: "direct", track, sound: "", play };
  if (playpath.decide({ ...facts, container: "mp4", audio: [] }, device).mode !== "direct") return null;
  const t = facts.audio.find((x) => x.index === track);
  // (Dolby Vision that is nothing without its own decoder says so no longer in a copied MP4)
  if (web && playpath.ownDecoderOnly(facts.video)) return null;
  if (web) return { mode: "remux", track, sound: forWeb(t) };
  const heard = play.tracks.find((x) => x.index === track);
  return { mode: "remux", track, sound: !t || (heard && heard.audio !== "convert" && SOUND_IN_MP4.has(t.codec)) ? "own" : "full" };
};
/** The copy a request comes to (a quality and a sound), and for an original how it is made. */
const variantOf = (srcPath, v, caps) => {
  const { q, a } = splitV(v);
  const way = q === "original" ? originalOf(srcPath, caps, a) : null;
  return { v: way ? variant(q, way.track, way.sound) : v, way };
};

const sourceHeight = (srcPath) => {
  const m = metadata.getCached(srcPath);
  return (m && m.height) || 0;
};

// What is in the folder: [{ file, size, usedAt }], oldest use first.
const listCopies = () => {
  let names = [];
  try { names = fs.readdirSync(DIR); } catch { return []; }
  const out = [];
  for (const name of names) {
    const file = path.join(DIR, name);
    try {
      const st = fs.statSync(file);
      if (st.isFile()) out.push({ file, name, size: st.size, usedAt: st.mtimeMs });
    } catch {}
  }
  return out.sort((a, b) => a.usedAt - b.usedAt);
};

// Which copies go, given the folder's contents: pure, so it can be tested.
// `busy(file)`: a job is writing it right now, or it is on its way to a device.
const toRemove = (copies, { now = Date.now(), keepMs = KEEP_MS, maxBytes = MAX_BYTES, busy = () => false } = {}) => {
  const gone = [];
  let total = 0;
  const kept = [];
  for (const c of copies) {
    if (busy(c.file)) { total += c.size; continue; }
    // a .part with no job behind it is a crashed conversion; a copy nobody
    // has asked for in half a day has done its job
    if (c.name.endsWith(".part") || now - c.usedAt > keepMs) gone.push(c);
    else { kept.push(c); total += c.size; }
  }
  for (const c of kept) { // oldest use first
    if (total <= maxBytes) break;
    // asked for in the last half hour: a device is probably fetching it right now, and a
    // copy bigger than the whole cap must still get delivered (a copy dated in the
    // future is a kept one, not one in use)
    if (now >= c.usedAt && now - c.usedAt < IN_USE_MS) continue;
    gone.push(c);
    total -= c.size;
  }
  return gone;
};

// Copies going out to a device right now. Over a slow line one takes hours, on one request.
const going = new Map(); // file -> to how many
const sending = (file, res) => {
  if (res.destroyed) return;
  going.set(file, (going.get(file) || 0) + 1);
  res.once("close", () => {
    const n = going.get(file) - 1;
    if (n) return going.set(file, n);
    going.delete(file);
    touchCopy(file); // (its line may only have dropped: the rest is asked for in a moment)
  });
};

const sweep = () => {
  const busy = new Set(going.keys());
  for (const key of [lanes.copy, lanes.encode]) {
    if (!key) continue;
    const [id, q] = key.split("|");
    const e = entryFor(id);
    if (e) { const out = outFileFor(id, e.path, q); busy.add(out); busy.add(out + ".part"); }
  }
  const gone = toRemove(listCopies(), { busy: (f) => busy.has(f) });
  let freed = 0;
  for (const c of gone) {
    try { fs.unlinkSync(c.file); freed += c.size; } catch {} // in use on Windows: next round
  }
  if (freed) console.log(`[offline] cleared ${gone.length} copy(ies), ${(freed / 1e9).toFixed(2)} GB back`);
  return freed;
};

// A copy that is being fetched stays: every request for it moves its date. Never
// backwards: a copy made ahead of time carries a date in the future, its keep-until.
const touchCopy = (file) => {
  try {
    const now = new Date();
    if (fs.statSync(file).mtimeMs < now.getTime()) fs.utimesSync(file, now, now);
  } catch {}
};

// Is there room to make a copy of about `bytes`? (null when the disk can't be asked)
const roomFor = (bytes) => {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const s = fs.statfsSync(DIR);
    return s.bavail * s.bsize - bytes >= HEADROOM_BYTES;
  } catch { return null; }
};

const SHORT = "the server is short on disk space — try a smaller size, or again later";
// About what a copy will weigh: the file itself, or what the size says for its length.
const weightOf = (srcPath, v) => {
  const { q } = splitV(v);
  const m = q === "original" ? null : metadata.getCached(srcPath);
  return (m && m.duration ? Math.round((KBPS[q] * 1000 / 8) * m.duration) : 0) || fs.statSync(srcPath).size;
};
// ...and what the copy being made in the other lane still has to write
const stillToWrite = (lane) => {
  const job = lanes[lane] ? jobs.get(lanes[lane]) : null;
  return job && job.state === "working" ? (job.weight || 0) * (1 - (job.progress || 0)) : 0;
};

// What a repackaging costs: the picture is copied in seconds, but a sound the device
// can't play (AC-3, DTS, E-AC-3: most films) is converted, at roughly 20× real time
// on a busy server. A 2-hour film is minutes.
const AUDIO_SPEED = 20;
const repackNote = (srcPath, duration, way = null) => {
  const m = metadata.getCached(srcPath);
  const a = m && (m.audioStreams || [])[way ? way.track : 0];
  if (!a || DIRECT_AUDIO.has(a.codec) || (way && way.sound === "own") || !(duration > 0)) return "The picture untouched, repackaged in seconds.";
  const secs = duration / AUDIO_SPEED;
  const t = secs < 60 ? "under a minute" : `about ${Math.round(secs / 60)} min`;
  return `The picture untouched; the sound is converted on the server first — ${t} for this one.`;
};

// The choices for one title, sizes included, for the client's sheet.
const options = (id, caps = {}) => {
  const e = entryFor(id);
  if (!e) return { error: "not found", options: [] };
  const m = metadata.getCached(e.path);
  const duration = (m && m.duration) || 0;
  const srcSize = (() => { try { return fs.statSync(e.path).size; } catch { return 0; } })();
  const h = sourceHeight(e.path);
  const w = (m && m.width) || 0;
  const out = [];
  const way = originalOf(e.path, caps);
  if (way) {
    const { mode } = way;
    out.push({
      quality: "original",
      label: "Original quality",
      detail: [h ? (w >= 3200 || h >= 2000 ? "4K" : w >= 1600 || h >= 1000 ? "1080p" : w >= 1100 || h >= 700 ? "720p" : `${h}p`) : null, m && m.video && m.video.codec ? String(m.video.codec).toUpperCase() : null].filter(Boolean).join(" · "),
      sizeBytes: srcSize,
      estimated: mode !== "direct",
      instant: true,
      // (every sound of the film is in it: none has to be chosen)
      ...(mode === "direct" && way.play ? { whole: true } : {}),
      note: mode === "direct" ? "The file as it is — nothing to convert." : repackNote(e.path, duration, way),
      ready: mode === "direct" || fs.existsSync(outFileFor(id, e.path, variant("original", way.track, way.sound))),
    });
  }
  if (config.ffmpegAvailable) {
    // never offer an "upscale": a 720p source has no 1080p option. The
    // smallest stays regardless (the encode itself never scales up).
    const wanted = ["1080", "720", "480"].filter((q) => q === "480" || !h || Number(q) <= h * 1.15);
    for (const q of wanted) {
      out.push({
        quality: q,
        label: `${q}p`,
        detail: "H.264 · stereo — plays on anything",
        sizeBytes: duration ? Math.round((KBPS[q] * 1000 / 8) * duration) : 0,
        estimated: true,
        instant: false,
        note: "Converted on the server first; that takes a while for a long movie.",
        ready: fs.existsSync(outFileFor(id, e.path, q)),
      });
    }
  }
  // the sounds a copy can carry (one each): listed when there is a choice
  const streams = (m && m.audioStreams) || [];
  const audio = streams.length > 1
    ? streams.map((a, i) => ({ index: i, language: a.language || null, title: a.title || null, codec: a.codec || null, channels: a.channels || 2, commentary: !!a.commentary }))
    : [];
  return { options: out, duration, ffmpeg: !!config.ffmpegAvailable, audio };
};

// The choices for a title that is NOT in the library yet (a device's wish,
// offlinewish.js). All that is known is what the download says: its size (the
// original) and its resolution label; the re-encodes are estimated from the running
// time when the client knows it. The picture's codec is unknown until it lands, so
// Original says what happens if this device cannot play it.
const wishOptions = ({ type, imdbId, season, episode, duration = 0 } = {}) => {
  let job = null;
  try {
    const want = type === "show" ? "show" : "movie";
    job = require("./downloads").list().find((j) =>
      ["pending", "approved", "downloading", "done"].includes(j.status) && j.type === want && imdbId && j.imdbId === imdbId &&
      (want !== "show" || (Number(j.season) === Number(season) && Number(j.episode) === Number(episode)))) || null;
  } catch {}
  const secs = Number(duration) > 0 ? Number(duration) : 0;
  const per = (q) => `about ${((KBPS[q] * 1000 / 8) * 3600 / 1024 ** 3).toFixed(1)} GB an hour`;
  const res = job && job.quality ? String(job.quality) : "";
  const h = /2160|4k/i.test(res) ? 2160 : /1080/.test(res) ? 1080 : /720/.test(res) ? 720 : /480/.test(res) ? 480 : 0;
  const out = [{
    quality: "original",
    label: "Original quality",
    detail: [h ? (h >= 2000 ? "4K" : `${h}p`) : null, "as downloaded"].filter(Boolean).join(" · "),
    sizeBytes: (job && job.sizeBytes) || 0,
    estimated: true,
    instant: true,
    note: "The picture untouched. If this device can't play it, it is saved at 1080p instead.",
    ready: false,
  }];
  if (config.ffmpegAvailable) {
    for (const q of ["1080", "720", "480"].filter((x) => x === "480" || !h || Number(x) <= h * 1.15)) {
      out.push({
        quality: q,
        label: `${q}p`,
        detail: "H.264 · stereo — plays on anything",
        sizeBytes: secs ? Math.round((KBPS[q] * 1000 / 8) * secs) : 0,
        estimated: true,
        instant: false,
        note: secs ? "Converted on the server once it arrives; that takes a while for a long movie." : `Converted on the server once it arrives — ${per(q)}.`,
        ready: false,
      });
    }
  }
  return { options: out, duration: secs, ffmpeg: !!config.ffmpegAvailable, download: job ? { id: job.id, status: job.status, progress: job.progress || 0 } : null };
};

// Why a job that is not running yet (or is paused) makes no progress, for the person
// looking at "Preparing…" (status().wait) and the log.
//   → { reason: "behind" | "viewers" | "busy" | "paused", text, before } or null
const waitOf = (key, job) => {
  if (!job) return null;
  if (job.state === "working") {
    return job.place && typeof job.place.paused === "function" && job.place.paused()
      ? { reason: "paused", text: "paused while somebody's stream is being converted — it carries on by itself", before: 0 }
      : null;
  }
  if (job.state !== "queued") return null;
  const lane = job.lane || "encode";
  // the people's requests in this lane that go before this one
  const mine = queue.findIndex((x) => jobKey(x.id, x.q) === key);
  const before = mine < 0 ? 0 : queue.slice(0, mine).filter((x) => x.lane === lane && (job.ahead || !x.ahead)).length;
  const more = before > 0 ? ` (${before} more before yours)` : "";
  const runningKey = lanes[lane];
  const runningJob = runningKey ? jobs.get(runningKey) : null;
  if (runningKey && runningKey !== key && !(runningJob && runningJob.ahead && !job.ahead)) {
    return { reason: "behind", text: `waiting for the server — another copy is being made${more}`, before: before + 1 };
  }
  if (lane === "encode" && !lanes.encode) {
    if (!cpuwork.viewer.quiet()) return { reason: "viewers", text: `waiting for the server — it is converting somebody's stream right now; yours starts when that is done${more}`, before };
    if (!cpuwork.background.mayStart("encode")) return { reason: "busy", text: `waiting for the server — it is finishing other background work${more}`, before };
  }
  return before > 0 ? { reason: "behind", text: `waiting for the server — another copy is being made${more}`, before } : null;
};

// Where the device should fetch from, and whether it exists yet.
const status = (id, quality, caps = {}) => {
  const e = entryFor(id);
  if (!e) return { state: "error", error: "not found" };
  recall();
  // (jobs and files are keyed by the variant; answers say the plain quality)
  const { v: q, way } = variantOf(e.path, normQuality(quality), caps);
  const { q: base, a: audio } = splitV(q);
  if (base === "original") {
    if (!way) return { state: "error", error: "this device can't play the original's video — pick 1080p or lower" };
    if (way.mode === "direct") {
      const m = metadata.getCached(e.path);
      const { why, ...play } = way.play || {};
      return {
        state: "ready", quality: base, direct: true, url: `/stream/video/${id}`, sizeBytes: fs.statSync(e.path).size,
        // what is in it, for a device that plays it with no server to ask
        ...(way.play ? { whole: { ext: path.extname(e.path).slice(1).toLowerCase(), video: m.video, tracks: scanner.audioTracksOf(m) || [], play } } : {}),
      };
    }
  }
  const file = outFileFor(id, e.path, q);
  const key = jobKey(id, q);
  let job = jobs.get(key);
  // made once, then cleared by the sweep (or by hand): it is made again, or "ready"
  // with no file behind it sends a device to a 404 for good
  if (job && job.state === "ready" && !fs.existsSync(file)) { jobs.delete(key); job = null; }
  if (fs.existsSync(file) && (!job || job.state !== "working")) {
    return { state: "ready", quality: base, ...(audio ? { audio } : {}), direct: false, url: `/offline/file/${id}?q=${encodeURIComponent(q)}`, sizeBytes: fs.statSync(file).size };
  }
  if (job) {
    const wait = waitOf(key, job);
    return { state: job.state, quality: base, ...(audio ? { audio } : {}), progress: job.progress || 0, error: job.error || null, lane: job.lane || null, ...(wait ? { wait } : {}) };
  }
  if (!config.ffmpegAvailable) return { state: "unavailable", error: "the server has no ffmpeg, so this file can't be converted for this device" };
  return { state: "idle", quality: base };
};

// `keepMs`: keep the finished copy at least this long (preconvert.js), stamped as a
// date in the future, which the sweep reads as "used then".
// A request WITHOUT keepMs is a person's: it goes ahead of every copy made ahead of
// time, and one of those running in its lane is set aside for it. `person: true`
// with a keepMs: a device's wish (offlinewish.js), kept until the phone comes back
// and still ahead of the copies made ahead of time. `who`: whose request it is
// (a session, a wish); a caller that does not say is somebody else every time.
let nobody = 0;
const prepare = (id, quality, caps = {}, { keepMs = 0, person: asPerson = null, who = null } = {}) => {
  const e = entryFor(id);
  const q = e ? variantOf(e.path, normQuality(quality), caps).v : normQuality(quality);
  const key = jobKey(id, q);
  const person = asPerson != null ? !!asPerson : !(keepMs > 0);
  recall();
  // a copy that failed before is tried again when somebody asks again
  const old = jobs.get(key);
  if (old && old.state === "error") jobs.delete(key);
  const st = status(id, q, caps);
  if (st.state === "ready") return st;
  if (st.state === "working" || st.state === "queued") {
    const job = jobs.get(key);
    job.keepMs = Math.max(job.keepMs || 0, keepMs);
    if (!person) job.house = true;
    if (person) {
      job.wanted.add(who || `?${++nobody}`);
      if (job.ahead) {
        // the copy being made ahead of time is the one this person wants: it
        // is theirs now, with their place in the line
        job.ahead = false;
        for (const x of queue) if (jobKey(x.id, x.q) === key) x.ahead = false;
        console.log(`[offline] ${id} at ${q}: the copy being made ahead of time is now asked for by somebody — it goes first`);
        // (a repackaging already under way is somebody's now: up to their level —
        // where a priority can be raised again; elsewhere it stays where it is)
        if (job.state === "working" && job.child && job.lane === "copy" && require("../lib/prio").canRaise()) cpuwork.viewer.level(job.child);
      }
      makeRoomFor(key);
      pump();
      return status(id, q, caps);
    }
    return st;
  }
  if (st.state === "unavailable" || st.state === "error") return st;
  // Room first: clear what is not needed, then refuse rather than fill the disk the
  // library and the downloads live on.
  sweep();
  if (roomFor(weightOf(e.path, q)) === false) {
    console.warn(`[offline] ${id} at ${q}: not made — the server is short on disk space`);
    return { state: "error", quality: splitV(q).q, error: SHORT };
  }
  const lane = isEncode(q) ? "encode" : "copy";
  jobs.set(key, { state: "queued", progress: 0, caps, keepMs, ahead: !person, house: !person, wanted: new Set(person ? [who || `?${++nobody}`] : []), lane, queuedAt: Date.now() });
  queue.push({ id, q, ahead: !person, lane });
  if (person) makeRoomFor(key);
  pump();
  const out = status(id, q, caps);
  if (out.state === "queued") {
    console.log(`[offline] ${id} at ${q} queued (${person ? "asked for by somebody" : "made ahead of time"}, ${lane === "copy" ? "a repackaging" : "an encode"})${out.wait ? ` — waits: ${out.wait.reason}` : ""}`);
  }
  return out;
};

// A person's job is waiting in its lane: a copy made ahead of time that holds
// the lane is set aside (stopped; it is queued again and starts over later).
const makeRoomFor = (key) => {
  const job = jobs.get(key);
  if (!job || job.ahead || job.state !== "queued") return;
  const holder = lanes[job.lane] ? jobs.get(lanes[job.lane]) : null;
  if (!holder || !holder.ahead || holder.state !== "working" || !holder.child || holder.shed) return;
  holder.shed = true;
  console.log(`[offline] setting aside the copy made ahead of time (${lanes[job.lane]}) — ${key} was asked for by somebody`);
  try { holder.child.kill("SIGKILL"); } catch {}
};

// A person's Cancel. The copy stops when nobody else is waiting for it; one that is
// also being made ahead of time goes back to being that.
const cancel = (id, quality, caps = {}, { who = null } = {}) => {
  const e = entryFor(id);
  const q = e ? variantOf(e.path, normQuality(quality), caps).v : normQuality(quality);
  const key = jobKey(id, q);
  recall();
  const job = jobs.get(key);
  if (!job || (job.state !== "queued" && job.state !== "working")) return { state: "idle", quality: splitV(q).q, cancelled: false };
  if (!job.wanted.delete(who)) job.wanted.delete([...job.wanted].find((x) => x.startsWith("?")));
  remember();
  if (job.wanted.size) return { ...status(id, q, job.caps || {}), cancelled: false };
  if (job.house) {
    job.ahead = true;
    for (const x of queue) if (jobKey(x.id, x.q) === key) x.ahead = true;
    return { ...status(id, q, job.caps || {}), cancelled: false };
  }
  if (job.state === "queued") {
    for (let i = queue.length - 1; i >= 0; i--) if (jobKey(queue[i].id, queue[i].q) === key) queue.splice(i, 1);
    jobs.delete(key);
    console.log(`[offline] ${id} at ${q}: cancelled before it started`);
  } else {
    job.cancelled = true;
    console.log(`[offline] ${id} at ${q}: cancelled — stopping it`);
    try { if (job.child) job.child.kill("SIGKILL"); } catch {}
  }
  pump();
  return { state: "idle", quality: splitV(q).q, cancelled: true };
};

// The ffmpeg arguments for one job: this is where "original" becomes a copy instead
// of an encode. `threads` (the background cap, cpuwork.js) is set on decoder,
// filters and encoder alike, or ffmpeg takes every core for each. `room`: prepared.indexRoom.
const argsFor = (srcPath, tmp, v, { threads = 0, vf = null, room = 0 } = {}) => {
  const { q, a: audio, s: as } = splitV(v);
  const m = metadata.getCached(srcPath);
  const cap = threads > 0 ? ["-threads", String(threads)] : [];
  // (the sound asked for — the first when none was)
  const head = ["-v", "error", "-nostdin", "-y", ...cap, ...(threads > 0 ? ["-filter_threads", String(threads)] : []), "-i", srcPath, "-map", "0:v:0", "-map", `0:a:${audio}?`];
  const tail = [...(room > 0 ? ["-moov_size", String(room)] : ["-movflags", "+faststart"]), "-progress", "pipe:1", "-f", "mp4", tmp];
  if (q === "original") {
    const hevc = m && m.video && m.video.codec === "hevc";
    const t = m && (m.audioStreams || [])[audio];
    const copied = as === "own" || (!as && t && DIRECT_AUDIO.has(t.codec));
    return [
      ...head,
      "-c:v", "copy",
      ...(hevc ? ["-tag:v", "hvc1"] : []), // the tag Apple (and Chrome) want on HEVC in MP4
      ...(copied ? ["-c:a", "copy"] : soundLib.args(soundLib.plan({ ...soundLib.trackOf(m, audio), want: as ? "mc" : null }))),
      // (what says "Dolby Vision" in an MP4 is written only when asked for like this)
      ...(as === "own" || as === "full" ? ["-strict", "-2"] : []),
      ...tail,
    ];
  }
  return [
    ...head,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", ...cap,
    "-vf", vf || `scale=-2:'min(${Number(q)},ih)'`,
    "-pix_fmt", "yuv420p",
    // the sound: stereo AAC at 192k, never lower. Two channels because this copy is one
    // file for every phone of the house, and 5.1 is unchecked on an iPhone's AVPlayer.
    "-c:a", "aac", "-b:a", "192k", "-ac", "2",
    ...tail,
  ];
};

// Does this job re-encode the picture (heavy), or only repackage it (the
// disk's speed)?
const isEncode = (v) => splitV(v).q !== "original";

// An HDR film made smaller is made SDR, its colours mapped, or it comes out grey. Null: this
// server cannot.
const colours = (e, q, meta) => {
  const height = 2 * Math.round(Math.min(Number(splitV(q).q), meta.height || Infinity) / 2);
  return require("./tonemap").mapped(e.path, `scale=-2:${height}`, { whole: true }).catch(() => null);
};

const cpuwork = require("./cpuwork");
const spawner = { spawn }; // (replaceable: the tests start no ffmpeg)

// The next job for a lane: a person's first, then the copies made ahead of
// time, each in the order asked. `take`: off the queue.
const nextIndex = (lane) => {
  let at = queue.findIndex((x) => x.lane === lane && !x.ahead);
  if (at < 0) at = queue.findIndex((x) => x.lane === lane);
  return at;
};
const takeNext = (lane) => {
  for (;;) {
    const at = nextIndex(lane);
    if (at < 0) return null;
    const ent = queue.splice(at, 1)[0];
    const key = jobKey(ent.id, ent.q);
    const job = jobs.get(key);
    const e = entryFor(ent.id);
    if (!job || job.state !== "queued") continue; // cancelled, or taken already
    if (!e) { job.state = "error"; job.error = "the file is no longer in the library"; continue; }
    return { ...ent, ahead: !!job.ahead, key, job, e };
  }
};

const failStart = (job, key, err) => {
  job.state = "error";
  job.error = (err && err.message) || String(err);
  job.child = null;
  console.warn(`[offline] failed ${key.split("|")[0]} at ${key.split("|")[1]}: could not start — ${job.error}`);
};

const pump = () => {
  pumpCopy();
  pumpEncode();
  remember();
};

// Repackagings: one at a time, at once, whatever else is happening.
const pumpCopy = () => {
  while (!lanes.copy) {
    const n = takeNext("copy");
    if (!n) return;
    lanes.copy = n.key;
    try {
      start({ ...n, place: null });
      return;
    } catch (err) {
      lanes.copy = null;
      failStart(n.job, n.key, err);
    }
  }
};

// Encodes: one at a time, each when cpuwork gives it a place. WHICH job gets the
// place is chosen when the place comes, so a person who asks while a copy made ahead
// of time waits is not behind it.
const pumpEncode = () => {
  if (lanes.encode || encodeAsk || nextIndex("encode") < 0) return;
  const peek = () => { const at = nextIndex("encode"); return at < 0 ? null : queue[at]; };
  if (!cpuwork.background.mayStart("encode")) {
    const p = peek();
    console.log(`[offline] ${p.id} at ${p.q} is waiting — ${cpuwork.viewer.quiet() ? "the server is finishing other background work" : "somebody's stream is being encoded"}`);
  }
  const meta = {
    // (read when the place is granted: the job that is about to get it)
    get label() {
      const p = lanes.encode ? null : peek();
      const key = lanes.encode || (p && jobKey(p.id, p.q));
      const job = key ? jobs.get(key) : null;
      const e = key ? entryFor(key.split("|")[0]) : null;
      return `${job && job.ahead ? "play-ready copy" : "copy"} of ${e ? path.basename(e.path) : "a movie"}`;
    },
    pausable: true,
    // shed (the viewers' encoders fell behind): stop, and back to the front of this queue
    onShed: () => {
      const job = lanes.encode ? jobs.get(lanes.encode) : null;
      if (!job) return;
      job.shed = true;
      try { if (job.child) job.child.kill("SIGKILL"); } catch {}
    },
  };
  let ask;
  try { ask = cpuwork.background.gate("encode", meta); } catch (err) { console.warn(`[offline] could not ask for a place to encode: ${err.message}`); return; }
  encodeAsk = ask;
  ask.then(async (place) => {
    encodeAsk = null;
    for (;;) {
      const n = takeNext("encode");
      if (!n) { place.release(); return; }
      lanes.encode = n.key;
      try {
        const m = metadata.getCached(n.e.path);
        const vf = m && m.video && m.video.hdr ? await colours(n.e, n.q, m) : null;
        if (jobs.get(n.key) !== n.job) { lanes.encode = null; continue; } // (cancelled meanwhile)
        // reading a film's colours can take minutes: the viewers may need the place by now, or
        // somebody asked for a copy while this one is only made ahead of time
        const person = n.job.ahead && queue.some((x) => x.lane === "encode" && !x.ahead);
        if (n.job.shed || person) {
          lanes.encode = null;
          queue.unshift({ id: n.id, q: n.q, ahead: !!n.job.ahead, lane: "encode" });
          if (!n.job.shed) continue;
          n.job.shed = false;
          place.release();
          return pump();
        }
        start({ ...n, place, vf });
        return;
      } catch (err) {
        lanes.encode = null;
        failStart(n.job, n.key, err);
      }
    }
  }).catch((err) => {
    encodeAsk = null;
    console.warn(`[offline] the wait for a place to encode failed: ${(err && err.message) || err}`);
    setTimeout(pump, 5000).unref();
  });
};

const start = ({ id, q, ahead, e, job, place, vf = null }) => {
  const prepared = require("./prepared");
  fs.mkdirSync(DIR, { recursive: true });
  const out = outFileFor(id, e.path, q);
  const tmp = out + ".part";
  const meta = metadata.getCached(e.path);
  const duration = meta && meta.duration ? meta.duration : 0;
  const lane = job.lane || (place ? "encode" : "copy");
  // (there was room when it was asked for; the copies before it in the line have been made since)
  job.weight = weightOf(e.path, q);
  const need = job.weight + stillToWrite(lane === "copy" ? "encode" : "copy");
  if (roomFor(need) === false && (sweep(), roomFor(need) === false)) throw new Error(SHORT);
  job.state = "working";
  job.progress = 0;
  job.shed = false;
  job.cancelled = false;
  job.stalled = false;
  job.startedAt = Date.now();
  job.lastOutputAt = job.startedAt;
  job.place = place || null;
  const room = isEncode(q) || job.noRoom ? 0 : prepared.indexRoom(meta, fs.statSync(e.path).size);
  console.log(`[offline] preparing ${id} at ${q} (${path.basename(e.path)})${ahead ? " — made ahead of time" : ""}`);
  const child = require("../lib/children").track(
    spawner.spawn(config.FFMPEG, argsFor(e.path, tmp, q, { threads: place ? cpuwork.background.threads() : 0, vf, room }), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }),
    "offline",
  );
  job.child = child;
  if (place) place.attach(child);
  // a repackaging: quick, and nobody's stream. Made ahead of time: the lowest
  // priority. A person's: at the viewers' level, or it starves behind any stream being
  // encoded on every core.
  else if (ahead) cpuwork.background.lower(child);
  else cpuwork.viewer.level(child);
  let buf = "";
  child.stdout.on("data", (d) => {
    job.lastOutputAt = Date.now();
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const m = /^out_time_ms=(\d+)/.exec(line) || /^out_time_us=(\d+)/.exec(line);
      if (m && duration) job.progress = Math.min(0.99, Number(m[1]) / 1e6 / duration);
    }
  });
  let err = "";
  child.stderr.on("data", (d) => { job.lastOutputAt = Date.now(); err = (err + d).slice(-2000); }); // (a damaged film says something at every picture)
  let ended = false;
  let refused = 0;
  const finish = (code, failure) => {
    if (ended) return;
    ended = true;
    if (!failure && code === 0 && prepared.cutShort(err)) failure = prepared.CUT_SHORT;
    if (lanes[lane] === jobKey(id, q)) lanes[lane] = null;
    job.child = null;
    job.place = null;
    if (code !== 0 && !job.cancelled && require("../lib/shutdown").stopping()) {
      // stopped with the server: not a failure, it goes on after the restart (recall)
      try { fs.unlinkSync(tmp); } catch {}
      return;
    }
    const mine = jobs.get(jobKey(id, q)) === job;
    if (job.cancelled || !mine) {
      try { fs.unlinkSync(tmp); } catch {}
      if (mine) jobs.delete(jobKey(id, q));
      console.log(`[offline] ${id} at ${q}: stopped (cancelled)`);
      return pump();
    }
    if (job.shed) {
      // stopped to make room (viewers, or somebody's own request): nothing
      // failed, it is queued again
      try { fs.unlinkSync(tmp); } catch {}
      job.shed = false;
      job.state = "queued";
      job.progress = 0;
      job.queuedAt = Date.now();
      queue.unshift({ id, q, ahead: !!job.ahead, lane });
      console.log(`[offline] ${id} at ${q} was set aside — queued again`);
      return pump();
    }
    if (room && prepared.NO_ROOM.test(err)) {
      // more pictures or pieces of sound than its facts said: once more, the index moved in at the end
      try { fs.unlinkSync(tmp); } catch {}
      job.noRoom = true;
      job.state = "queued";
      job.progress = 0;
      queue.unshift({ id, q, ahead: !!job.ahead, lane });
    } else if (!failure && code === 0 && fs.existsSync(tmp)) {
      try { fs.renameSync(tmp, out); } catch (e) {
        // (Windows refuses while a virus scanner still reads the new file: tried for a minute)
        ended = false;
        if (/^(EPERM|EBUSY|EACCES)$/.test(e.code) && ++refused < 240) return void setTimeout(finish, 250, code, null);
        return finish(code, e.message);
      }
      if (job.keepMs > 0) {
        try { const until = new Date(Date.now() + job.keepMs - KEEP_MS); fs.utimesSync(out, until, until); } catch {}
      }
      job.state = "ready";
      job.progress = 1;
      let mb = 0;
      try { mb = fs.statSync(out).size / 1e6; } catch {}
      console.log(`[offline] ready ${id} at ${q} (${mb.toFixed(0)} MB in ${((Date.now() - job.startedAt) / 1000).toFixed(0)}s)`);
      for (const fn of readyListeners) { try { fn(id, q); } catch {} }
    } else if (vf && code && !failure && !job.stalled && require("./tonemap").vetoFile(e.path, err)) {
      // the colours were what failed: once more without them, as this film was always made
      try { fs.unlinkSync(tmp); } catch {}
      job.state = "queued";
      job.progress = 0;
      queue.unshift({ id, q, ahead: !!job.ahead, lane });
    } else {
      try { fs.unlinkSync(tmp); } catch {}
      job.state = "error";
      job.error = job.stalled
        ? "the conversion stopped making progress — try again, or pick a smaller size"
        : failure || err.trim().split("\n").pop() || `ffmpeg exited ${code}`;
      console.warn(`[offline] failed ${id} at ${q}: ${job.error}`);
    }
    pump();
  };
  child.on("close", (code) => finish(code, null));
  child.on("error", (e2) => finish(null, e2.message));
};

// Somebody waits for a copy to be made (offlinewish.js: tell the device).
const readyListeners = new Set();
const onReady = (fn) => { readyListeners.add(fn); return () => readyListeners.delete(fn); };

// Nothing from ffmpeg for STALL_MS, and not paused on purpose: stopped, as a failure
// the phone can show.
let looked = Date.now();
const checkStalls = (now = Date.now()) => {
  const stopped = [];
  const slept = now - looked > 3 * 60 * 1000; // (the computer, and ffmpeg with it: that time was no silence)
  looked = now;
  for (const key of [lanes.copy, lanes.encode]) {
    const job = key ? jobs.get(key) : null;
    if (!job || job.state !== "working" || !job.child || job.stalled) continue;
    if (slept || (job.place && typeof job.place.paused === "function" && job.place.paused())) { job.lastOutputAt = now; continue; }
    if (now - (job.lastOutputAt || job.startedAt || now) < require("./prepared").stallAfter(job.progress || 0)) continue;
    job.stalled = true;
    console.warn(`[offline] ${key.replace("|", " at ")} made no progress for ${Math.round(STALL_MS / 60000)} minutes — stopping it`);
    try { job.child.kill("SIGKILL"); } catch {}
    stopped.push(key);
  }
  return stopped;
};
setInterval(() => { try { checkStalls(); } catch {} }, 60 * 1000).unref();

// The prepared file for /offline/file/:id, or null. (The copy lies on the server's own disk: a device goes on
// fetching it while the drive of the film itself is away.)
const fileFor = (id, quality) => {
  const e = scanner.resolve(id);
  if (!e || e.kind !== "video") return null;
  const file = outFileFor(id, e.path, normQuality(quality));
  if (!fs.existsSync(file)) return null;
  touchCopy(file);
  return file;
};

// hourly, and once shortly after boot (leftovers from before a restart)
setTimeout(sweep, 60 * 1000).unref();
// (a device that is off asks nothing: its copy is gone on with all the same)
const recallSoon = () => { if (!recall()) setTimeout(recallSoon, 60 * 1000).unref(); };
setTimeout(recallSoon, 60 * 1000).unref();
setInterval(sweep, 3600 * 1000).unref();

// For the healer: the conversion in progress (if any; the encode first, the one that
// can run long) and what is queued. `waiting`: the oldest request still in the
// queue, so a job that never starts is seen too.
const load = () => {
  const running = lanes.encode || lanes.copy;
  const j = running ? jobs.get(running) : null;
  let oldest = null;
  for (const x of queue) {
    const jj = jobs.get(jobKey(x.id, x.q));
    if (jj && !jj.ahead && jj.queuedAt && (!oldest || jj.queuedAt < oldest)) oldest = jj.queuedAt;
  }
  return { running: running || null, since: j ? j.startedAt : null, progress: j ? j.progress || 0 : 0, queued: queue.length, waitingSince: oldest };
};

module.exports = { normQuality, status, prepare, cancel, fileFor, sending, options, wishOptions, sweep, load, onReady, DIR, MAX_BYTES, QUALITIES, STALL_MS, _internals: { repackNote, toRemove, KEEP_MS, isDirect, originalMode, originalOf, argsFor, normQuality, outFileFor, DIRECT_CONTAINERS, isEncode, spawner, jobs, queue, lanes, pump, checkStalls, waitOf, _reset: () => { if (kept) kept.flush(); kept = null; recalled = false; jobs.clear(); queue.length = 0; lanes.copy = null; lanes.encode = null; encodeAsk = null; } } };
