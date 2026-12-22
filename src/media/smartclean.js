// Smart cleanup: the other half of smart downloads (media/smartdl.js). An
// episode that smart downloads fetched FOR someone leaves the disk once that
// person is done with it, so a binge does not fill the drive with episodes
// nobody plays twice.
//
// elia, 2026-12-22: "we need more merciful system for episodes you watched,
// not by much, but not delete them right after a user finished the episode,
// and … not delete the episode if another user watches the same show and will
// get to that episode soon." So, looked at once an hour, an episode goes only
// when ALL of this holds:
//   - smart downloads fetched it (never a file somebody asked for, never
//     anything that was already in the library, never one somebody ALSO asked
//     for by hand);
//   - the person it was fetched for finished it two days ago or longer
//     (KEEP_MS; half a day when the disk is nearly full) and has gone on to a
//     later episode;
//   - nobody else is on their way to it: no one is part-way through it, and
//     no one who watched the show in the last three weeks is within eight
//     episodes before it (COMING_*);
//   - nobody is playing the file right now (lib/fileinuse.js);
//   - the person did not switch this off (prefs.smartCleanup === false).
// Deletion goes through libfiles.deleteVideoFile, which refuses anything
// outside a library root and takes the episode's sidecar subtitles with it.
const path = require("path");
const fs = require("fs");
const config = require("../config");
const scanner = require("./scanner");
const discover = require("./discover");
const downloads = require("./downloads");
const profiles = require("../profiles");
const libfiles = require("../lib/libfiles");
const { fileInUse } = require("../lib/fileinuse");
const realtime = require("../realtime");

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const KEEP_MS = 2 * DAY;
const KEEP_TIGHT_MS = 12 * HOUR;
const COMING_MS = 21 * DAY;
const COMING_EPISODES = 8;
const PARTWAY_MS = 60 * DAY; // left half-way longer ago than this: nobody is coming back for it
const WATCHED_S = 60;        // in an episode this long = really watching it
const EVERY_MS = HOUR;

const before = (a, b) => a.season < b.season || (a.season === b.season && a.episode < b.episode);
const same = (a, b) => a.season === b.season && a.episode === b.episode;
const watched = (r) => r.finished || r.position >= WATCHED_S;

// How many episodes lie between `a` (watched) and `b` (the file), by the
// show's real list when it is known; without it a new season counts as near
// only at its start.
const apart = (a, b, order) => {
  const at = (x) => (order || []).findIndex((e) => Number(e.season) === x.season && Number(e.episode) === x.episode);
  const i = at(a);
  const j = at(b);
  if (i >= 0 && j >= 0) return j - i;
  if (a.season === b.season) return b.episode - a.episode;
  return b.season === a.season + 1 ? b.episode : Infinity;
};

// The whole rulebook, pure: every input is handed in.
//   job          the smart download as stored
//   requester    { id, name, prefs }
//   mine         the requester's rows of this show:
//                [{ season, episode, position, finished, updatedAt }]
//   others       [rows] of every other person who has any of this show
//   order        the show's episodes in order ([{ season, episode }]) or null
//   manualShare  true when a non-smart job points at the same file
//   inUse        true when somebody is reading the file's bytes right now
//   tight        true when the disk is nearly full
const decide = ({ job, requester, mine = [], others = [], order = null, manualShare = false, inUse = false, tight = false, now = Date.now() }) => {
  const keep = (why) => ({ clean: false, why });
  if (!job || !job.smart) return keep("not a smart download");
  if (job.status !== "done" || !job.destPath) return keep("not finished downloading");
  if (!requester || (job.profile !== requester.id && job.profile !== requester.name)) return keep("fetched for someone else");
  if (requester.prefs && requester.prefs.smartCleanup === false) return keep("switched off");
  const ep = { season: Number(job.season), episode: Number(job.episode) };
  const own = mine.find((r) => same(r, ep));
  if (!own || !own.finished) return keep("not finished");
  if (!mine.some((r) => before(ep, r) && watched(r))) return keep("nothing later watched yet");
  if (now - (own.updatedAt || 0) < (tight ? KEEP_TIGHT_MS : KEEP_MS)) return keep("finished a short while ago");
  if (manualShare) return keep("someone asked for it by hand");
  for (const rows of others) {
    const theirs = rows.find((r) => same(r, ep));
    if (theirs && theirs.finished) continue;
    if (theirs && watched(theirs) && now - (theirs.updatedAt || 0) < PARTWAY_MS) return keep("someone else is part-way through it");
    const last = rows.filter(watched).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (!last || !(last.updatedAt > 0) || now - last.updatedAt >= COMING_MS || !before(last, ep)) continue;
    if (apart(last, ep, order) <= COMING_EPISODES) return keep("someone else gets to it soon");
  }
  if (inUse) return keep("someone is playing it right now");
  return { clean: true, why: "watched and moved on" };
};

// Under a tenth of the drive free, or under 40 GB: the short grace.
const isTight = (dir) => {
  try {
    const s = require("../lib/disk").spaceSync(dir);
    return !!s && s.free != null && (s.free < 40e9 || (s.total > 0 && s.free / s.total < 0.1));
  } catch {
    return false;
  }
};
const orderOf = (imdbId) => {
  try {
    const m = discover.metaCached("series", imdbId);
    return m && m.seasons ? m.seasons.filter((s) => Number(s.number) > 0).flatMap((s) => s.episodes || []) : null;
  } catch {
    return null;
  }
};

const sweep = async ({ now = Date.now(), tight = isTight } = {}) => {
  const jobs = downloads.smartOnDisk().filter((j) => j.imdbId);
  if (!jobs.length) return { cleaned: [] };
  const people = profiles.list();
  const all = downloads.rawJobs();
  const roots = [...config.LIBRARIES.movies, ...config.LIBRARIES.shows];
  const shows = new Map(); // imdbId -> { order, rows: Map(profile id -> rows) }
  const showOf = (imdbId) => {
    if (!shows.has(imdbId)) {
      shows.set(imdbId, { order: orderOf(imdbId), rows: new Map(people.map((p) => [p.id, profiles.showHistory(p.id, imdbId)])) });
    }
    return shows.get(imdbId);
  };
  const cleaned = [];
  const gone = [];
  for (const job of jobs) {
    const requester = people.find((p) => job.profile === p.id || job.profile === p.name);
    if (!requester) continue;
    const show = showOf(job.imdbId);
    const verdict = decide({
      job,
      requester,
      mine: show.rows.get(requester.id) || [],
      others: [...show.rows].filter(([id, rows]) => id !== requester.id && rows.length).map(([, rows]) => rows),
      order: show.order,
      manualShare: all.some((j) => j !== job && !j.smart && j.destPath === job.destPath),
      inUse: fileInUse(job.destPath),
      tight: tight(path.dirname(job.destPath)),
      now,
    });
    if (!verdict.clean) continue;
    try {
      const r = libfiles.deleteVideoFile(job.destPath, roots, config.SUBTITLE_EXTENSIONS);
      gone.push(job.destPath);
      cleaned.push({ job: job.id, label: job.label, freedBytes: r.freedBytes });
      console.log(`[smart] cleaned ${job.label || path.basename(job.destPath)} for ${requester.name} — freed ${Math.round(r.freedBytes / 1e6)} MB`);
    } catch (err) {
      // A file still open on Windows refuses to unlink: the next hour asks again.
      if (fs.existsSync(job.destPath)) console.warn(`[smart] could not clean ${job.label || job.destPath} yet: ${err.message}`);
    }
  }
  if (cleaned.length) {
    scanner.scan(gone);
    downloads.pruneGone(); // the jobs whose files just left drop off every downloads page
    realtime.libraryUpdated();
  }
  return { cleaned };
};

let timer = null;
const start = () => {
  if (timer) return;
  const run = () => sweep().catch((e) => console.warn("[smart] cleanup failed:", e && e.message ? e.message : e));
  setTimeout(run, 10 * 60 * 1000).unref();
  timer = setInterval(run, EVERY_MS);
  timer.unref();
};

module.exports = { sweep, start, _internals: { decide, before, apart, KEEP_MS, KEEP_TIGHT_MS, COMING_MS, COMING_EPISODES, PARTWAY_MS } };
