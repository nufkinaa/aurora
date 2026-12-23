// The language of subtitle tracks the FILE does not name, read off their text, so
// the menu need not say "Track 1", "Track 2".
//
// Once per file, in the background, every such track is extracted (ONE ffmpeg pass
// for all of a file's tracks, into the cache the player is served from) and
// media/subnames.js detectLanguage reads the language. A sidecar whose name says no
// language ("Movie.srt") is read the same way, without ffmpeg.
//
// Kept per path + mtime in data/sub-langs.json. A file that failed is tried again a day later, three
// times in all: it may have been the server's stop in the middle, a full disk, or a viewer it stood
// aside for until its time was up.
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const subnames = require("./subnames");
const statsnap = require("../lib/statsnap");
const { awake } = require("../lib/awake");

const V = 1; // bump when detection changes: everything is read again
const store = new JsonStore(path.join(config.DATA_DIR, "sub-langs.json"), {});
const events = new EventEmitter();

// (during a library scan, from the walk instead of the disk: lib/statsnap.js)
const mtimeOf = (p) => statsnap.mtimeMs(p);
const fresh = (e, mtime) => e && e.v === V && e.mtime === mtime;

// Cue texts of a WebVTT / SRT body.
const cueTexts = (text) => {
  const out = [];
  for (const block of String(text || "").replace(/\r\n?/g, "\n").split(/\n\s*\n+/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const t = lines.slice(at + 1).join("\n").trim();
    if (t) out.push(t);
  }
  return out;
};

// What one track's text says: { lang (3-letter), sdh, cues }
const readTrack = (text) => {
  const cues = cueTexts(text);
  const det = subnames.detectLanguage(cues.join("\n"));
  return { lang: det ? det.lang : null, sdh: subnames.sdhShare(cues) >= 0.1, cues: cues.length };
};

// A track with a small fraction of the dialogue of another in its language is
// the "forced" one (signs, foreign-language lines).
const markForced = (tracks) => {
  const most = {};
  for (const t of Object.values(tracks)) if (t.lang) most[t.lang] = Math.max(most[t.lang] || 0, t.cues);
  for (const t of Object.values(tracks)) {
    if (t.lang && most[t.lang] >= 100 && t.cues < most[t.lang] * 0.25) t.forced = true;
  }
  return tracks;
};

// ---------- what is known ----------

// Detected facts for a video's embedded tracks: { [subIndex]: { lang, sdh, forced, cues } } | null
const forVideo = (videoPath, mtime = mtimeOf(videoPath)) => {
  const e = store.data[videoPath];
  return fresh(e, mtime) && e.tracks ? e.tracks : null;
};
// …and for a sidecar file: { lang, sdh, cues } | null
const forFile = (subPath, mtime = mtimeOf(subPath)) => {
  const e = store.data[subPath];
  return fresh(e, mtime) && e.track ? e.track : null;
};
const TRIES = 3;
const RETRY_MS = 24 * 3600 * 1000;
const settled = (e) => !e.failed || Number(e.failed) >= TRIES || Date.now() - Date.parse(e.at) < RETRY_MS;
const known = (p, mtime = mtimeOf(p)) => {
  const e = store.data[p];
  return !!fresh(e, mtime) && settled(e);
};
// how often this has failed now, the file being the same
const failedAgain = (e, same) => (same ? Number(e.failed) || 0 : 0) + 1;

// ---------- timing: a sidecar lined up against the video's own track ----------
// (media/subsync.js align). Kept per sidecar path + mtime under "sync:<path>", with
// the video's mtime too: a new copy of the video is judged again.
//   -> { scale, offset, how } when the sidecar should be moved, else null
const syncFor = (subPath) => {
  const e = store.data[`sync:${subPath}`];
  if (!e || e.v !== V || e.mtime !== mtimeOf(subPath) || e.videoMtime !== mtimeOf(e.video)) return null;
  return e.result && e.result.apply ? { scale: e.result.scale, offset: e.result.offset, how: e.result.why } : null;
};
// What the check said about a sidecar: "moved" (it is served lined up), "in-time",
// "unmatched" (a reference existed and nothing lined up: another cut or a wrong
// file), or null (not checked / no reference).
const syncVerdict = (subPath) => {
  if (!subPath) return null;
  const e = store.data[`sync:${subPath}`];
  if (!e || e.v !== V || e.mtime !== mtimeOf(subPath) || !e.result) return null;
  if (e.result.apply) return "moved";
  if (e.result.why === "already in time") return "in-time";
  if (e.result.why === "no strong match with the reference") return "unmatched";
  return null;
};
const syncKnown = (subPath, videoPath) => {
  const e = store.data[`sync:${subPath}`];
  return !!e && e.v === V && e.mtime === mtimeOf(subPath) && e.video === videoPath && e.videoMtime === mtimeOf(videoPath) && settled(e);
};

// Files Aurora moved to another drive (old path -> { path, was, now }: the dates there and
// here): what was read in them is still so.
const moved = (files) => {
  const keys = [];
  const take = (from, to, dates) => {
    store.data[to] = { ...store.data[from], ...dates };
    delete store.data[from];
    keys.push(from, to);
  };
  for (const [old, f] of files) {
    const e = store.data[old];
    if (e && e.mtime === f.was) take(old, f.path, { mtime: f.now });
    const s = store.data[`sync:${old}`];
    const film = s && files.get(s.video);
    if (film && s.mtime === f.was && s.videoMtime === film.was) take(`sync:${old}`, `sync:${f.path}`, { mtime: f.now, video: film.path, videoMtime: film.now });
  }
  if (keys.length) store.save({ keys });
};

// The embedded text tracks of a probe result that nothing names.
const unnamedTracks = (meta) =>
  ((meta && meta.subtitleStreams) || []).filter((s) => s.text && !subnames.normLang(s.language) && !subnames.subtitleName({ title: s.title }).lang);

// ---------- the queue ----------

const queue = [];
const queued = new Set();
let running = null;

// job: { kind: "video", path, indices } | { kind: "file", path }
//    | { kind: "sync", path (the video), ref (its text track), subs: [sidecar paths] }
const jobKey = (job) => `${job.kind}:${job.path}`;
const enqueue = (job) => {
  if (!job || !job.path || queued.has(jobKey(job)) || running === jobKey(job)) return;
  if (job.kind === "sync" ? job.subs.every((s) => syncKnown(s, job.path)) : known(job.path)) return;
  queued.add(jobKey(job));
  queue.push(job);
  pump();
};

// `mtime`: the file's when the reading of it began (a film takes minutes, and another copy may
// have taken its place meanwhile: that one is read too, not described by this one's answer)
const save = (p, mtime, entry) => {
  store.data[p] = { v: V, mtime, at: new Date().toISOString(), ...entry };
  // a background job's result: a burst of them is one write (at most 30 s
  // late; a hard kill loses at most that much, and it is worked out again)
  store.save({ within: 30 * 1000, keys: [p] });
};

const runFile = async (job) => {
  const mtime = mtimeOf(job.path);
  try {
    // (read without blocking the event loop: this is background work)
    const text = require("./subtitles").decodeSubtitle(await fs.promises.readFile(job.path));
    save(job.path, mtime, { track: readTrack(text) });
  } catch {
    const e = store.data[job.path];
    save(job.path, mtime, { failed: failedAgain(e, fresh(e, mtime)) });
  }
};

const runVideo = async (job) => {
  const subtitles = require("./subtitles");
  const place = await require("./cpuwork").background.gate("sublang", { label: path.basename(job.path), pausable: true });
  let mtime;
  let texts = {};
  try {
    if (!(await awake(job.path, { waitMs: 30 * 1000 }))) return; // (it waited for its place)
    mtime = mtimeOf(job.path);
    texts = await subtitles.extractAll(job.path, job.indices, { spawned: (child) => place.attach(child) });
  } finally {
    place.release();
  }
  const tracks = {};
  for (const i of job.indices) {
    if (texts[i] == null) continue;
    tracks[i] = readTrack(texts[i]);
    await new Promise(setImmediate); // (some 8 ms each, and a file can have forty)
  }
  if (!Object.keys(tracks).length) {
    const e = store.data[job.path];
    return save(job.path, mtime, { failed: failedAgain(e, fresh(e, mtime)) });
  }
  save(job.path, mtime, { tracks: markForced(tracks) });
  const named = Object.values(tracks).filter((t) => t.lang).length;
  console.log(`[subs] ${path.basename(job.path)}: ${named} of ${job.indices.length} untagged track(s) named from their text`);
};

// Line each sidecar up against the video's own text track.
const runSync = async (job) => {
  const subtitles = require("./subtitles");
  const subsync = require("./subsync");
  const place = await require("./cpuwork").background.gate("sublang", { label: path.basename(job.path), pausable: true });
  let videoMtime;
  let texts = {};
  try {
    if (!(await awake(job.path, { waitMs: 30 * 1000 }))) return; // (it waited for its place)
    videoMtime = mtimeOf(job.path);
    texts = await subtitles.extractAll(job.path, [job.ref], { spawned: (child) => place.attach(child) });
  } finally {
    place.release();
  }
  const ref = texts[job.ref] != null ? subsync.parse(texts[job.ref]) : null;
  for (const sub of job.subs) {
    const mtime = mtimeOf(sub);
    const was = store.data[`sync:${sub}`];
    let result = { apply: false, why: "no reference track" };
    if (ref && ref.length) {
      try {
        const cues = subsync.parse(subtitles.decodeSubtitle(await fs.promises.readFile(sub)));
        result = subsync.align(cues, ref);
      } catch (e) {
        result = { apply: false, why: e.message };
      }
    }
    store.data[`sync:${sub}`] = {
      v: V, mtime, video: job.path, videoMtime, ref: job.ref, at: new Date().toISOString(), result,
      ...(texts[job.ref] == null ? { failed: failedAgain(was, !!was && was.mtime === mtime && was.videoMtime === videoMtime) } : {}),
    };
    if (result.apply) {
      console.log(`[subs] ${path.basename(sub)}: ${result.why} — x${result.scale.toFixed(4)} ${result.offset >= 0 ? "+" : ""}${result.offset.toFixed(2)} s (${result.matched}/${result.total} lines match the video's own track, ${result.identity} as it was)`);
    }
  }
  // a background job's result: a burst of them is one write (at most 30 s
  // late; a hard kill loses at most that much, and it is worked out again)
  store.save({ within: 30 * 1000, keys: job.subs.map((sub) => `sync:${sub}`) });
};

const pump = () => {
  if (running || !queue.length) return;
  const job = queue.shift();
  queued.delete(jobKey(job));
  running = jobKey(job);
  // (nothing is asked of a drive that does not answer: the next scan brings the job again)
  awake(job.path, { waitMs: 30 * 1000 })
    .then((there) => there && (job.kind === "file" ? runFile(job) : job.kind === "sync" ? runSync(job) : runVideo(job)))
    .catch((e) => console.error(`[subs] language detection failed for ${path.basename(job.path)}:`, e.message))
    .finally(() => {
      running = null;
      events.emit("detected", job.path); // (a sync verdict reorders a menu too: scanner.js)
      setImmediate(pump);
    });
};

const idle = () => !running && !queue.length;

module.exports = { rev: () => store.rev, forVideo, forFile, known, syncFor, syncKnown, syncVerdict, moved, unnamedTracks, enqueue, events, idle, _internals: { cueTexts, readTrack, markForced, store } };
