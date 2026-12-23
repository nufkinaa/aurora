// Smart cleanup: an episode that smart downloads (media/smartdl.js) fetched FOR
// someone leaves the disk once that person is done with it. Looked at once an hour;
// it goes only when ALL of this holds:
//   - smart downloads fetched it (never a file somebody also asked for by hand);
//   - it is not the show's first episode: that one waits for the next person to begin the show,
//     and goes like a film (media/untouched.js: the admin's list, after the days set there);
//   - the person finished it KEEP_MS ago (KEEP_TIGHT_MS when the disk is nearly
//     full) and has gone on to a later episode;
//   - nobody else is part-way through it;
//   - nobody is a few episodes before it (COMING_*), whoever saw it long ago included:
//     they are watching the show again;
//   - no phone or browser has yet to fetch it ("Save it to this device", media/offlinewish.js);
//   - nobody is playing the file right now (lib/fileinuse.js), and it is not on its
//     way to another drive (lib/busyfiles.js);
//   - the admin did not pin the show or the episode ("Always keep it", media/untouched.js);
//   - the person did not switch this off (prefs.smartCleanup === false).
// Deletion goes through libfiles.deleteVideoFile, which refuses anything outside a library root.
const path = require("path");
const fs = require("fs");
const config = require("../config");
const scanner = require("./scanner");
const discover = require("./discover");
const downloads = require("./downloads");
const profiles = require("../profiles");
const libfiles = require("../lib/libfiles");
const { spaceBack } = require("../lib/heldopen");
const { fileInUse } = require("../lib/fileinuse");
const { busyWhy } = require("../lib/busyfiles");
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
// The one a show begins with: S1 E1, or what the show's list has first (a pilot counted as 0).
const isFirst = (job, order) => {
  const at = { season: Number(job.season), episode: Number(job.episode) };
  const first = (order || [])[0];
  return same(at, { season: 1, episode: 1 }) || (!!first && same(at, { season: Number(first.season), episode: Number(first.episode) }));
};

// How many episodes lie between `a` (watched) and `b` (the file), by the show's real
// list when it is known; without it a new season counts as near only at its start.
const apart = (a, b, order) => {
  const at = (x) => (order || []).findIndex((e) => Number(e.season) === x.season && Number(e.episode) === x.episode);
  const i = at(a);
  const j = at(b);
  if (i >= 0 && j >= 0) return j - i;
  if (a.season === b.season) return b.episode - a.episode;
  return b.season === a.season + 1 ? b.episode : Infinity;
};

// Where somebody is in a show: the last thing they watched of it, or null when that is long ago.
const placeOf = (rows, now) => {
  // (a season ticked off as seen in one go has one time: they are at its last episode)
  const last = rows.filter(watched).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || (before(a, b) ? 1 : -1))[0];
  return last && now - last.updatedAt < COMING_MS ? last : null;
};
// Will they get to `ep` soon: is it a few episodes further on?
const comesTo = (at, ep, order) => !!at && before(at, ep) && apart(at, ep, order) <= COMING_EPISODES;

// The whole rulebook, pure: every input is handed in.
//   job, requester  the smart download as stored; { id, name, prefs }
//   mine         the requester's rows of this show:
//                [{ season, episode, position, finished, updatedAt }]
//   others       [rows] of every other person who has any of this show
//   order        the show's episodes in order ([{ season, episode }]) or null
//   firstShare   true when the same file holds the show's first episode (two in one file)
//   manualShare  true when a non-smart job points at the same file
//   toFetch      true when a device is still to save it
//   inUse        true when somebody is reading the file's bytes right now
//   tight        true when the disk is nearly full
const decide = ({ job, requester, mine = [], others = [], order = null, firstShare = false, manualShare = false, toFetch = false, inUse = false, tight = false, now = Date.now() }) => {
  const keep = (why) => ({ clean: false, why });
  if (!job || !job.smart) return keep("not a smart download");
  if (job.status !== "done" || !job.destPath) return keep("not finished downloading");
  if (!requester || (job.profile !== requester.id && job.profile !== requester.name)) return keep("fetched for someone else");
  if (requester.prefs && requester.prefs.smartCleanup === false) return keep("switched off");
  if (firstShare || isFirst(job, order)) return keep("the show's first episode");
  const ep = { season: Number(job.season), episode: Number(job.episode) };
  const own = mine.find((r) => same(r, ep));
  if (!own || !own.finished) return keep("not finished");
  if (!mine.some((r) => before(ep, r) && watched(r))) return keep("nothing later watched yet");
  if (now - (own.updatedAt || 0) < (tight ? KEEP_TIGHT_MS : KEEP_MS)) return keep("finished a short while ago");
  if (comesTo(placeOf(mine, now), ep, order)) return keep("they are watching the show again");
  if (manualShare) return keep("someone asked for it by hand");
  for (const rows of others) {
    const theirs = rows.find((r) => same(r, ep));
    if (theirs && !theirs.finished && watched(theirs) && now - (theirs.updatedAt || 0) < PARTWAY_MS) return keep("someone else is part-way through it");
    if (comesTo(placeOf(rows, now), ep, order)) return keep("someone else gets to it soon");
  }
  if (toFetch) return keep("a device is still to save it");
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

// The library's episodes that somebody comes to next: "Make room" does not offer them
// either (media/untouched.js). -> Set of library ids, worked out a little at a time (lib/slices.js)
const coming = function* (now = Date.now()) {
  require("./identity").ensureStamped();
  const out = require("./offlinewish").toFetch(COMING_MS); // (what a device has yet to save, too)
  for (const p of profiles.list()) {
    yield;
    const history = profiles.showHistories(p.id);
    let progress = null;
    for (const s of scanner.index.shows) {
      let rows = s.imdbId && history.get(s.imdbId);
      if (!s.imdbId) { // (nobody knows the show: its rows are under the files' ids)
        progress = progress || profiles.getProgressView(p.id);
        rows = s.seasons.flatMap((se) => se.episodes).filter((e) => progress[e.id]).map((e) => {
          const r = progress[e.id];
          return { season: Number(e.season), episode: Number(e.episode), position: r.position || 0, finished: !!r.finished, updatedAt: (r.marked && r.markedAt) || r.updatedAt || 0 };
        });
      }
      const at = rows && placeOf(rows, now);
      if (!at) continue;
      yield;
      const order = s.imdbId ? orderOf(s.imdbId) : null;
      for (const se of s.seasons) for (const e of se.episodes) {
        if (comesTo(at, { season: Number(e.season), episode: Number(e.episode) }, order)) out.add(e.id);
      }
    }
  }
  return out;
};

// "Always keep it" on the admin's page of the show (or of the episode).
const pinned = (abs) => {
  const untouched = require("./untouched");
  const id = scanner.idForPath(abs);
  const item = id && scanner.findById(id);
  return untouched.isPinned(id) || untouched.isPinned(item && item.showId);
};

const sweep = async ({ now = Date.now(), tight = isTight } = {}) => {
  const jobs = downloads.smartOnDisk().filter((j) => j.imdbId);
  if (!jobs.length) return { cleaned: [] };
  const people = profiles.list();
  const all = downloads.rawJobs();
  const roots = [...config.LIBRARIES.movies, ...config.LIBRARIES.shows];
  const shows = new Map(); // imdbId -> { order, rows: Map(profile id -> rows) }
  const history = new Map(people.map((p) => [p.id, profiles.showHistories(p.id)]));
  const showOf = (imdbId) => {
    if (!shows.has(imdbId)) {
      shows.set(imdbId, { order: orderOf(imdbId), rows: new Map(people.map((p) => [p.id, history.get(p.id).get(imdbId) || []])) });
    }
    return shows.get(imdbId);
  };
  const toFetch = require("./offlinewish").toFetch(COMING_MS);
  const cleaned = [];
  const gone = [];
  for (const job of jobs) {
    await spaceBack(); // (of the one before: this one is judged by the room there is)
    const requester = people.find((p) => job.profile === p.id || job.profile === p.name);
    if (!requester) continue;
    const show = showOf(job.imdbId);
    const verdict = decide({
      job,
      requester,
      mine: show.rows.get(requester.id) || [],
      others: [...show.rows].filter(([id, rows]) => id !== requester.id && rows.length).map(([, rows]) => rows),
      order: show.order,
      firstShare: all.some((j) => j !== job && j.destPath === job.destPath && j.imdbId === job.imdbId && isFirst(j, show.order)),
      manualShare: all.some((j) => j !== job && !j.smart && j.destPath === job.destPath),
      toFetch: toFetch.has(scanner.idForPath(job.destPath)),
      inUse: fileInUse(job.destPath),
      tight: tight(path.dirname(job.destPath)),
      now,
    });
    // (half-way to another drive it would come back there, or the move would fail)
    if (!verdict.clean || busyWhy(job.destPath) || pinned(job.destPath)) continue;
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
    await scanner.scanOf(gone);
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

module.exports = { sweep, start, coming, _internals: { decide, before, apart, KEEP_MS, KEEP_TIGHT_MS, COMING_MS, COMING_EPISODES, PARTWAY_MS } };
