// When a copy will not download: which copy to try next, whether the file a torrent
// hands us is the right one, and what an engine error means. Pure;
// media/downloads.js does the I/O.
//
// THE NEXT COPY (chooseFallback), in this order:
//   1. never one already tried, reported bad here (media/badreleases.js), or
//      being replaced or fetched by another download; nor a pre-release copy, a
//      dub or burned-in subtitles unless the copy it replaces had them;
//   2. the SAME resolution, then one step down, then one step up when it is not
//      much bigger;
//   3. inside a step: a season pack ALREADY downloading (one more file costs
//      nothing), then the best seeded by order of magnitude, then the list's
//      own ranking;
//   4. of about the size asked for; an ordinary copy (ORDINARY_BYTES) far smaller than
//      that, as every copy is beside a remux of 60 GB, when nothing nearer is left;
//   5. at most MAX_SOURCES copies per job; then it waits and tries again later.
"use strict";
const path = require("path");
const config = require("../config");

const MAX_SOURCES = 4;        // the original + three others
const ORDINARY_BYTES = { movie: 1e9, show: 200e6 };

const lc = (s) => String(s || "").toLowerCase();

const resolutionOf = (q) => {
  const s = lc(q);
  if (/2160|4k|uhd/.test(s)) return "2160p";
  if (/1080/.test(s)) return "1080p";
  if (/720/.test(s)) return "720p";
  if (/480|sd\b/.test(s)) return "480p";
  return null;
};
const LADDER = ["480p", "720p", "1080p", "2160p"];
// The resolutions to look at, best fit first.
const steps = (want) => {
  const i = LADDER.indexOf(want);
  if (i < 0) return [null];
  const out = [want];
  if (i > 0) out.push(LADDER[i - 1]);
  if (i < LADDER.length - 1) out.push(LADDER[i + 1]);
  return out;
};
const bucket = (seeders) => Math.round(Math.log10((Number(seeders) || 0) + 1));

// → { source, step, warm } or { source: null, reason }.
//   job       { infoHash, quality, sizeBytes, type, dubbed?, hardsub? }
//   streams   getSources' list (its order IS the ranking), with `badHere` marks
//   tried     Set of lower-case infoHashes this job has already used
//   exclude   Set of lower-case infoHashes never to pick (the copy being replaced)
//   live      [{ infoHash, fileIdx, running }] other live downloads' files
//   accept    optional (source) → bool, e.g. the "Wrong language" rule
//   original  the job's own source as listed (for dub / hardsub), if known
const chooseFallback = ({ job, streams, tried, exclude, live, accept, original }) => {
  const list = (streams || []).filter((s) => s && /^[a-z0-9]{32,40}$/i.test(String(s.infoHash || "")));
  const own = lc(job.infoHash);
  const me = original || list.find((s) => lc(s.infoHash) === own) || {};
  const size = Number(job.sizeBytes) || Number(me.sizeBytes) || 0;
  const triedSet = tried || new Set();
  const never = exclude || new Set();
  const liveFiles = new Set((live || []).map((l) => `${lc(l.infoHash)}|${l.fileIdx || 0}`));
  const runningHashes = new Set((live || []).filter((l) => l.running !== false).map((l) => lc(l.infoHash)));
  const reportsSeeders = list.some((s) => (s.seeders || 0) > 0);
  const skipped = { tried: 0, bad: 0, kind: 0, size: 0, dead: 0, busy: 0, lang: 0 };
  const ok = [];
  const small = [];
  list.forEach((s, rank) => {
    const h = lc(s.infoHash);
    if (h === own || triedSet.has(h) || never.has(h)) { skipped.tried++; return; }
    if (s.badHere) { skipped.bad++; return; }
    if (s.cam || s.prerelease || (s.dubbed && !me.dubbed && !job.dubbed)) { skipped.kind++; return; }
    if (!(s.sizeBytes > 0)) { skipped.size++; return; }               // the disk gate could not count it
    const far = size > 0 && s.sizeBytes < size * 0.25;
    if (size > 0 && (s.sizeBytes > size * 3 || (far && s.sizeBytes < ORDINARY_BYTES[job.type === "show" ? "show" : "movie"]))) { skipped.size++; return; }
    if (reportsSeeders && !(s.seeders > 0)) { skipped.dead++; return; }
    if (liveFiles.has(`${h}|${s.fileIdx || 0}`)) { skipped.busy++; return; }
    if (accept && !accept(s)) { skipped.lang++; return; }
    (far ? small : ok).push({ s, rank });
  });
  const want = resolutionOf(job.quality || me.quality);
  for (const from of [ok, small]) for (const step of steps(want)) {
    let pool = from.filter(({ s }) => step == null || resolutionOf(s.quality) === step);
    // one step UP only when it is not much bigger than what was asked for
    if (want && step && LADDER.indexOf(step) > LADDER.indexOf(want) && size > 0) pool = pool.filter(({ s }) => s.sizeBytes <= size * 1.5);
    // burned-in subtitles only when nothing clean is left at this step
    const clean = pool.filter(({ s }) => !s.hardsub || me.hardsub);
    if (clean.length) pool = clean;
    if (!pool.length) continue;
    const warm = pool.find(({ s }) => runningHashes.has(lc(s.infoHash)));
    if (warm) return { source: warm.s, step, warm: true };
    pool.sort((a, b) => bucket(b.s.seeders) - bucket(a.s.seeders) || a.rank - b.rank);
    return { source: pool[0].s, step, warm: false };
  }
  const bits = [
    skipped.tried && `${skipped.tried} already tried`,
    skipped.bad && `${skipped.bad} reported or found bad here`,
    skipped.dead && `${skipped.dead} with no seeders`,
    skipped.size && `${skipped.size} the wrong size`,
    skipped.kind && `${skipped.kind} cinema copies or dubs`,
    skipped.busy && `${skipped.busy} already downloading`,
    skipped.lang && `${skipped.lang} in the wrong language`,
  ].filter(Boolean).join(", ");
  return { source: null, reason: list.length ? `no other copy is usable${bits ? ` (${bits})` : ""}` : "there is no other copy of this title" };
};

// ---------- is this the right file? ----------
// (what the library lists: a .ts or .wmv would land and never be seen there)
const VIDEO = config.VIDEO_EXTENSIONS;
const DANGER = [".exe", ".scr", ".bat", ".cmd", ".com", ".lnk", ".msi", ".vbs", ".js", ".jar", ".apk", ".ps1"];
const ARCHIVE = /\.(zip|rar|7z|r\d\d|tar|gz)$/i;
const JUNK = /(?<![^\s._\-\[(\\/])(?:sample|trailer|teaser|extras?|featurettes?|behind[\s._-]the[\s._-]scenes|deleted[\s._-]scenes|bonus)(?![^\s._\-\])\\/])/gi;
const MIN_FILM_BYTES = 150e6;   // a real film is never under this, even at 480p
const MIN_EPISODE_BYTES = 30e6; // …an episode, at 480p, half an hour

const isVideo = (f) => VIDEO.includes(path.extname(String(f.path || "")).toLowerCase());
const plain = (s) => lc(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// A sample or an extra, by its name: not by a word of the title itself ("Extras", "Trailer
// Park Boys"), nor by the folder everything lies in ("Film (2010) + Extras (1080p)/Film
// (2010).mkv"), which is the first `shared` characters of the path.
const isJunk = (f, title = "", shared = 0) => {
  const own = ` ${plain(title)} `;
  const words = String(f.path || "").slice(shared).replace(/\.[a-z0-9]{2,4}$/i, "").match(JUNK);
  return !!words && words.some((w) => !own.includes(` ${plain(w)} `));
};
const sharedFolder = (files) => {
  const dirs = files.map((f) => String(f.path || "").replace(/[^\\/]*$/, ""));
  let n = 0;
  for (let i = 0; i < dirs[0].length && dirs.every((d) => d[i] === dirs[0][i]); i++) if (/[\\/]/.test(dirs[0][i])) n = i + 1;
  return n;
};
// Does the name say which episode it is? true / false / null (it does not say).
const episodeMatch = (f, season, episode) => {
  const name = path.basename(String(f.path || ""));
  const s = Number(season);
  const e = Number(episode);
  if (!(s > 0) || !(e > 0)) return null;
  // (a double episode is "E03E04", "E03-E04" or "E03-04", and cartoons come three and four
  // to a file: the last number counts — never the ".1080" of "S01E02.1080p", which once
  // read as episodes 2 to 108)
  const all = [...name.matchAll(/s(\d{1,2})[\s._-]*e(\d{1,3})(?:(?:-?e|-)(\d{1,3})(?![\dp]))*/gi)];
  const x = [...name.matchAll(/(?:^|[^0-9a-z])(\d{1,2})x(\d{2,3})(?:[^0-9]|$)/gi)];
  if (!all.length && !x.length) return null;
  for (const m of all) {
    const ms = Number(m[1]);
    const e1 = Number(m[2]);
    const e2 = m[3] ? Number(m[3]) : e1;   // S01E01E02 / S01E01-02: a double episode
    if (ms === s && e >= e1 && e <= Math.max(e1, e2)) return true;
  }
  for (const m of x) if (Number(m[1]) === s && Number(m[2]) === e) return true;
  return false;
};

// The files a torrent turned out to have → is the file we were told to fetch
// the right one?
//   files  [{ index (1-based), path, length }]
//   job    { type, title, season, episode, sizeBytes (listed), fileIndex (wanted) }
// → { verdict: "ok" | "switch" | "fake", fileIndex, why }
const checkFiles = (files, job) => {
  const list = (files || []).filter((f) => f && f.index > 0);
  if (!list.length) return { verdict: "ok", fileIndex: job.fileIndex, why: null };
  const show = job.type === "show";
  const floor = show ? MIN_EPISODE_BYTES : MIN_FILM_BYTES;
  // The size the source was LISTED with is the best yardstick: the provider's size for
  // that file. Not used when it is the size of the WHOLE pack.
  const total = list.reduce((n, f) => n + (Number(f.length) || 0), 0);
  const allVideos = list.filter(isVideo);
  const listed = Number(job.sizeBytes) > 0 && !(allVideos.length > 1 && Number(job.sizeBytes) >= total * 0.9) ? Number(job.sizeBytes) : 0;
  const bigEnough = (f) => (listed > 0 ? f.length >= listed * 0.25 : true);
  const shared = sharedFolder(list);
  const junk = (f) => isJunk(f, job.title, shared);
  const videos = allVideos.filter((f) => !junk(f));
  const bySize = (a, b) => b.length - a.length;
  const wanted = list.find((f) => f.index === Number(job.fileIndex));
  const right = (f) => f && isVideo(f) && !junk(f) && bigEnough(f) && (!show || episodeMatch(f, job.season, job.episode) !== false);
  if (right(wanted)) return { verdict: "ok", fileIndex: wanted.index, why: null };

  // the right file is another one in the same torrent
  let pick = null;
  if (show) {
    pick = videos.filter((f) => episodeMatch(f, job.season, job.episode) === true && bigEnough(f)).sort(bySize)[0] || null;
    // a single-episode torrent that does not name its episode: its one real video
    if (!pick && videos.length === 1 && bigEnough(videos[0]) && episodeMatch(videos[0], job.season, job.episode) !== false) pick = videos[0];
  } else {
    // a film: the biggest real video — when it is clearly the feature
    // (over the floor no film is under, or the size it was listed with)
    pick = videos.filter((f) => bigEnough(f) && (listed > 0 || f.length >= floor)).sort(bySize)[0] || null;
  }
  if (pick && (!wanted || pick.index !== wanted.index)) {
    const why = !wanted ? "the file it was listed with is not in the torrent"
      : junk(wanted) && isVideo(wanted) ? "the listed file is a sample or an extra"
      : !isVideo(wanted) ? "the listed file is not a video"
      : !bigEnough(wanted) ? "the listed file is far smaller than it should be"
      : "the listed file is another episode";
    return { verdict: "switch", fileIndex: pick.index, why };
  }

  // the listed file names this very episode, and only the episode's own title makes it
  // look like an extra ("S02E07 The Trailer")
  if (show && !pick && wanted && isVideo(wanted) && bigEnough(wanted) && episodeMatch(wanted, job.season, job.episode) === true && !/sample/i.test(path.basename(String(wanted.path)))) return { verdict: "ok", fileIndex: wanted.index, why: null };

  // nothing in it is the real thing: a fake
  const biggest = list.slice().sort(bySize)[0];
  const ext = path.extname(String(biggest.path || "")).toLowerCase();
  if (DANGER.includes(ext)) return { verdict: "fake", fileIndex: null, why: `it is a program (${ext}), not a video` };
  if (!allVideos.length) return { verdict: "fake", fileIndex: null, why: ARCHIVE.test(String(biggest.path || "")) ? "it is a packed archive, not a video" : "there is no video in it that the library can show" };
  if (!videos.length) return { verdict: "fake", fileIndex: null, why: "its only video is a sample" };
  if (listed > 0 && !videos.some(bigEnough)) return { verdict: "fake", fileIndex: null, why: "its video is far smaller than the copy was listed as — a sample or a fake" };
  // a video, but not clearly this one: take what was listed (most packs name
  // their episodes; when this one does not, the listing is the best answer)
  if (show && !videos.some((f) => episodeMatch(f, job.season, job.episode) !== false)) return { verdict: "fake", fileIndex: null, why: "this episode is not in it" };
  if (wanted && isVideo(wanted) && !junk(wanted)) return { verdict: "ok", fileIndex: wanted.index, why: null };
  return { verdict: "switch", fileIndex: videos.sort(bySize)[0].index, why: "the listed file is not the video" };
};

// After the bytes are in: what the file itself says (media/downloads.js seams.probe:
// { video: bool, duration: s, invalid: bool }). → null when it is fine, else why it
// is not a film. A probe that timed out is never held against a copy. `job.minutes`: how
// long the catalogue says the film is (0: not known): a short film is short.
const checkProbe = (facts, job, sizeBytes = 0) => {
  if (!facts) return null;
  if (facts.invalid) return "the file is damaged or not a video at all";
  if (!facts.video) return "it has no picture";
  const d = Number(facts.duration) || 0;
  // a sample: short AND small (a real short episode is still a normal size)
  const floor = job.type === "show" ? 90 : Math.min(10 * 60, job.minutes > 0 ? job.minutes * 30 : Infinity);
  if (d > 0 && d < floor && (Number(sizeBytes) || 0) < 300e6) return `it is only ${Math.max(1, Math.round(d / 60))} min long — a sample, not the ${job.type === "show" ? "episode" : "film"}`;
  return null;
};

// ---------- what an engine error means ----------
// aria2's error codes (aria2c manual, "EXIT STATUS"). → "disk" (wait for room,
// another copy will not help), "broken" (this copy's data or details are bad:
// blocklist it), "dup" (the torrent is already in the engine: join it), "source" (it
// simply did not work: try another copy).
// 16, 17 and 18 only say that a file could not be made or written: a full drive does
// that, and so does a name too long for Windows. `room`: whether there is room (null: unknown).
const classifyError = (code, message = "", room = null) => {
  const c = Number(code);
  const m = String(message || "");
  if (c === 9 || /disk space|no space left|disk full|ENOSPC/i.test(m)) return "disk";
  if ([16, 17, 18].includes(c)) return room ? "source" : "disk";
  if ([10, 25, 26, 27, 32].includes(c) || /checksum|bencode|malformed|corrupt/i.test(m)) return "broken";
  if ([11, 12].includes(c) || /already registered|same (file|infohash)/i.test(m)) return "dup";
  return "source";
};

module.exports = {
  MAX_SOURCES, resolutionOf, chooseFallback, checkFiles, checkProbe, classifyError,
  _internals: { isVideo, isJunk, episodeMatch, MIN_FILM_BYTES, MIN_EPISODE_BYTES },
};
