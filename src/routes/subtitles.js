// Subtitles on demand for a library title: the player asks for a language its file
// doesn't carry, the providers (OpenSubtitles, Wizdom) are searched by IMDb id, the
// best few are written as sidecars next to the video, for everyone, and the fresh
// tracks are answered so the player can switch one on without a reload. The library
// index is rebuilt so the new files have ids the stream route can serve.
const express = require("express");
const scanner = require("../media/scanner");
const websubs = require("../media/websubs");
const imdb = require("../media/imdb");

const metadata = require("../media/metadata");

const router = express.Router();

// The name of the release a library file came from: the torrent's own file name when
// Aurora downloaded it (downloads keep it as `release`), else the file's name, which
// for a file added by hand usually IS the release name.
const releaseOf = (videoPath) => {
  try {
    const job = require("../media/downloads").rawJobs().find((j) => j && j.destPath === videoPath && j.release);
    if (job) return job.release;
  } catch {}
  return require("path").basename(videoPath);
};
const LANG = {
  he: { code: "heb", name: /hebrew/i },
  en: { code: "eng", name: /english/i },
  ru: { code: "rus", name: /russian/i },
};
const PER_FETCH = 2; // distinct files per language, plenty for one request
const inflight = new Map(); // "<id>|<lang>" -> promise (.patient: the background's), so a double press is one fetch

// Requests that land in the same 400 ms share one look at their folders.
let scanTimer = null;
let scanWaiters = [];
let scanPaths = [];
const rescanSoon = (file) =>
  new Promise((resolve) => {
    scanWaiters.push(resolve);
    scanPaths.push(file);
    if (scanTimer) return;
    scanTimer = setTimeout(async () => {
      scanTimer = null;
      const waiters = scanWaiters;
      scanWaiters = [];
      const paths = scanPaths;
      scanPaths = [];
      await scanner.scanOf(paths).catch(() => {});
      for (const w of waiters) w();
    }, 400);
  });

const fetchFor = async (id, lang, { patient = false } = {}) => {
  const item = scanner.findById(id);
  const entry = scanner.resolve(id);
  if (!item || !entry || !entry.path) return { error: "not in the library" };
  const isEpisode = !!item.showId;
  const show = isEpisode ? scanner.findById(item.showId) : null;
  let imdbId = (show && show.imdbId) || item.imdbId || null;
  if (!imdbId) {
    try {
      imdbId = await imdb.resolve(show ? show.title : item.title, isEpisode ? "show" : "movie", (show || item).year);
    } catch {}
  }
  if (!imdbId) return { error: "no IMDb match for this title" };
  // What is being watched, so the files timed for it come first: the release name, and
  // the file's frame rate and length for the timing repairs.
  const facts = (await metadata.probeAsync(entry.path).catch(() => null)) || {};
  const release = releaseOf(entry.path);
  const fps = facts.video && facts.video.fps;
  const tracks = await websubs.list(isEpisode ? "series" : "movie", imdbId, item.season, item.episode, { release, fps, lang: LANG[lang].code, patient });
  const before = new Set((item.subtitles || []).map((t) => t.url));
  let written = [];
  let unanswered = !!tracks.unanswered;
  // the best ones; when none of them is a subtitle (a mislabelled file), the next ones
  for (let at = 0; at < PER_FETCH * 2 && at < tracks.length && !written.length; at += PER_FETCH) {
    const r = await websubs.writeSidecars(tracks.slice(at, at + PER_FETCH), entry.path, { facts: { fps, duration: facts.duration } });
    written = r.written;
    if (r.failed) unanswered = true;
  }
  // (`unanswered`: a provider did not say, or did not hand its file over, so "none" is
  // not known: media/subai.js)
  if (!written.length) return { tracks: [], ...(unanswered ? { unanswered } : {}) };
  await rescanSoon(entry.path); // (sidecars get their ids here)
  // the fresh files are lined up against the video's own text track, if it has one, in
  // the background (media/sublang.js)
  try {
    const sublang = require("../media/sublang");
    for (const job of scanner.subtitleSyncWork()) if (job.path === entry.path) sublang.enqueue(job);
  } catch {}
  // …and with what is SAID in the film (media/subaudio.js), first in line:
  // somebody is about to watch it
  try {
    const subaudio = require("../media/subaudio");
    for (const job of scanner.audioSyncWork()) if (job.video === entry.path) subaudio.enqueue({ ...job, front: true });
  } catch {}
  const fresh = scanner.findById(id);
  // (another language's: somebody else's fetch, that landed with this one)
  const added = ((fresh && fresh.subtitles) || []).filter((t) => !before.has(t.url) && !t.embedded && (!t.lang || t.lang === lang));
  return { tracks: added.map((t) => ({ ...t, lang })) };
};

// (a drive that hangs: no answer ever came)
router.use(["/api/subtitles/fetch", "/api/subtitles/resync"], (req, res, next) => {
  const entry = scanner.resolve(String((req.body || {}).id || ""));
  if (!entry || !entry.path) return next();
  require("./stream").lookFirst(entry.path, req, res, next); // (the dates of its files are asked for)
});
router.post("/api/subtitles/fetch", async (req, res) => {
  const id = String((req.body || {}).id || "");
  const lang = String((req.body || {}).lang || "");
  if (!Object.hasOwn(LANG, lang)) return res.status(400).json({ error: "lang must be he, en or ru" });
  if (!id) return res.status(400).json({ error: "id required" });
  const key = `${id}|${lang}`;
  let p = inflight.get(key);
  if (!p) {
    p = fetchFor(id, lang).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  try {
    // (the background has time, a player has not: what comes later reaches it as a
    // translation does)
    const r = await (p.patient ? Promise.race([p, new Promise((done) => setTimeout(done, websubs.SEARCH_WAIT_MS, { tracks: [], unanswered: true }))]) : p);
    console.log(`[subs] fetch ${lang} for ${id.slice(0, 12)}: ${r.error ? r.error : `${(r.tracks || []).length} track(s)`}`);
    // No Hebrew from the providers either: one is translated in the background when the
    // server has an AI key (media/subai.js); the player hears "subtitle_sync" when it is
    // ready.
    if (lang === "he" && !(r.tracks && r.tracks.length)) {
      let ai = null;
      try { ai = require("../media/subai").asked(id, { unanswered: r.unanswered }); } catch {}
      if (ai) return res.json({ tracks: [], ai });
    }
    if (r.error) return res.status(404).json(r);
    res.json(r);
  } catch (e) {
    res.status(502).json({ error: e.message || "subtitle providers unreachable" });
  }
});

// ---------- Resync: the subtitle on screen against what is said ----------
// media/subaudio.js. The player sends the title, the track's address (as the title
// lists it) and the audio track it is playing (0-based among the file's audio
// streams); this starts the alignment (or joins the one running for that subtitle)
// and answers at once. The player then asks /api/subtitles/resync/status with the
// same body until it is done, and reloads the track: the corrected timing is served
// from then on, to every device. /undo puts the file's own timing back, for
// everyone.
//
// The track is "/stream/subtitle/<id>" or "/stream/embedded/<video id>/<n>". A
// player may hold it as the address it LOADED (absolute, with a query, a trailing
// slash), so the path is taken out of whatever came.
const trackPathOf = (track) => {
  let s = String(track || "").trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try { s = new URL(s).pathname; } catch {}
  }
  s = s.replace(/[?#].*$/, "").replace(/\/+$/, "");
  try { s = decodeURIComponent(s); } catch {}
  return s;
};
let refusedSaid = 0;
const refused = (id, track, item, why) => {
  const now = Date.now();
  if (now - refusedSaid > 10000) {
    refusedSaid = now;
    const listed = ((item && item.subtitles) || []).map((t) => t.url).slice(0, 8);
    console.warn(`[subs] resync refused (${why}): id=${String(id).slice(0, 40)} track=${String(track).slice(0, 120)} listed=${JSON.stringify(listed)}`);
  }
  return { error: "that subtitle is not one of this title's", status: 404 };
};
// Is the track this title's? The listing in hand says so for nearly every call. When
// it does not, the FILES decide, never only a build of the library that may be older
// than the files:
//   * a sidecar: one of the video's own subtitle files as the disk has them now
//     (scanner.subtitleFilesOf), found by the id its address carries, even when the
//     registry does not hold that id;
//   * a track inside the file: of THIS file (its registered id, or the id its path had
//     before a "Get another version" pinned it to the title's), a text stream the probe
//     of the file knows.
// A track of another title, a file that is no subtitle, a made-up id: refused.
const subOf = (id, track) => {
  const entry = scanner.resolve(id);
  if (!entry || !entry.path || entry.kind !== "video") return { error: "not in the library", status: 404 };
  const item = scanner.findById(id) || { id, subtitles: [] };
  const want = trackPathOf(track);
  const listed = (item.subtitles || []).find((t) => trackPathOf(t.url) === want);
  const emb = /^\/stream\/embedded\/([^/]+)\/(\d+)$/.exec(want);
  if (emb) {
    // the video's own text track: by its stream index, of THIS file
    const index = Number(emb[2]);
    const same = emb[1] === id || (scanner.resolve(emb[1]) || {}).path === entry.path || emb[1] === scanner.ownIdOf(entry.path);
    if (!same) return refused(id, track, item, "another video's track");
    if (!listed) {
      const meta = require("../media/metadata").getCached(entry.path);
      const known = ((meta && meta.subtitleStreams) || []).some((s) => s && s.text && s.index === index);
      if (!known) return refused(id, track, item, "not listed");
    }
    return { videoPath: entry.path, sub: { kind: "emb", video: entry.path, index }, item, track: listed || { url: want, embedded: true } };
  }
  const ext = /^\/stream\/subtitle\/([^/]+)$/.exec(want);
  if (!ext) return refused(id, track, item, "not a subtitle address");
  const file = scanner.resolve(ext[1]);
  if (listed && file && file.kind === "subtitle" && file.path) {
    return { videoPath: entry.path, sub: { kind: "file", path: file.path }, item, track: listed };
  }
  // the files decide: one of this video's subtitle files, by the id it carries
  const own = scanner.subtitleFilesOf(entry.path).find((f) => f.id === ext[1]);
  if (own) return { videoPath: entry.path, sub: { kind: "file", path: own.path }, item, track: listed || { url: want } };
  if (!file || file.kind !== "subtitle" || !file.path) return refused(id, track, item, "no such subtitle file");
  return refused(id, track, item, "not this title's");
};
const audioOf = (item, audio) => {
  const n = Number(audio);
  const count = (item.audioTracks || []).length || 1;
  return Number.isInteger(n) && n >= 0 && n < Math.max(1, count) ? n : 0;
};

router.post("/api/subtitles/resync", (req, res) => {
  const body = req.body || {};
  const r = subOf(String(body.id || ""), body.track);
  if (r.error) return res.status(r.status).json({ error: r.error });
  const subaudio = require("../media/subaudio");
  const job = subaudio.resync({ videoPath: r.videoPath, sub: r.sub, audio: audioOf(r.item, body.audio) });
  res.status(202).json(subaudio.publicJob(job));
});

router.post("/api/subtitles/resync/status", (req, res) => {
  const body = req.body || {};
  const r = subOf(String(body.id || ""), body.track);
  if (r.error) return res.status(r.status).json({ error: r.error });
  const subaudio = require("../media/subaudio");
  const job = subaudio.jobFor(r.sub);
  if (!job) return res.json({ state: "none", timing: subaudio.timingOf(r.sub) });
  res.json({ ...subaudio.publicJob(job), timing: subaudio.timingOf(r.sub) });
});

router.post("/api/subtitles/resync/undo", (req, res) => {
  const body = req.body || {};
  const r = subOf(String(body.id || ""), body.track);
  if (r.error) return res.status(r.status).json({ error: r.error });
  require("../media/subaudio").undo({ videoPath: r.videoPath, sub: r.sub });
  res.json({ ok: true });
});

module.exports = router;
// (media/subai.js asks the providers the same way before it translates, with time)
module.exports.fetchFor = async (id, lang) => {
  const key = `${id}|${lang}`;
  for (let p; (p = inflight.get(key)); ) {
    const r = await p;
    if (p.patient || !r.unanswered) return r;
  }
  const p = fetchFor(id, lang, { patient: true }).finally(() => inflight.delete(key));
  p.patient = true;
  inflight.set(key, p);
  return p;
};
