// Smart downloads: while someone watches an episode, the next one is fetched for
// them, so it plays from disk the moment this one ends. Fired from the progress
// route:
//   - three minutes in, or a tenth of a short episode; a third of the way in
//     when it is the first thing this person watches of the show (most tries of
//     a pilot end there);
//   - when few people share the next episode (FEW), the one after it is queued
//     right behind it: slow copies need the head start.
// One attempt per (profile, episode) per six hours (one hour when nothing was
// found, five minutes when nobody answered). Per-profile switch:
// prefs.smartDownloads, on by default.
const scanner = require("./scanner");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
const lazy = require("../lib/lazy");
const torrentgateLib = lazy(require, "../lib/torrentgate");
const identity = require("./identity");
const discover = require("./discover");
const torrent = require("./torrent");
const downloads = require("./downloads");
const profiles = require("../profiles");
const { lastIn, nextIsOut } = require("./nextep");

const START_S = 180;
const START_SHARE = 0.1;
const TRIAL_SHARE = 0.33;
const FEW = 10; // sharers (the same line media/dlprio.js draws for a quick download)
const RETRY_MS = 6 * 3600 * 1000;
const RETRY_NONE_MS = 3600 * 1000;
const RETRY_AWAY_MS = 5 * 60 * 1000;
// "profile|imdbId|s|e" -> last attempt to fetch that one (ahead, below); with "after|" in
// front: to fetch what follows it (onProgress)
const tried = new (require("../lib/caches").BoundedMap)({ max: 5000, name: "smart downloads: tried" });

// What a file is called by its size: a wide picture has fewer lines than its name says
// (1920×800 is "1080p"). Under that nothing is said: the next one may be better.
const qualityOf = ({ width, height }) => {
  const lines = Math.max(height || 0, ((width || 0) * 9) / 16);
  return lines >= 2000 ? "2160p" : lines >= 1000 ? "1080p" : null;
};

// Which episode is being watched, and at what quality — from a torrent
// play-item or a library file. `last`: the last one of a file that holds two.
const episodeOf = (itemId, meta) => {
  if (String(itemId).startsWith("torrent|")) {
    if (!meta || !meta.imdbId || meta.season == null || meta.episode == null) return null;
    return { imdbId: meta.imdbId, season: Number(meta.season), episode: Number(meta.episode), quality: meta.quality || null };
  }
  const item = scanner.findById(itemId);
  if (!item || !item.showId || item.season == null || item.episode == null) return null;
  identity.ensureStamped();
  const show = scanner.findById(item.showId);
  if (!show || !show.imdbId) return null;
  return {
    imdbId: show.imdbId,
    season: Number(item.season),
    episode: Number(item.episode),
    last: lastIn(item),
    quality: qualityOf(item),
  };
};

// The next AIRED episode after (season, episode): the next number in the
// same season, else the first of the next season.
const nextEpisode = (meta, season, episode) => {
  const seasons = (meta.seasons || []).filter((s) => s.number > 0);
  const flat = seasons.flatMap((s) => s.episodes || []);
  const i = flat.findIndex((e) => Number(e.season) === season && Number(e.episode) === episode);
  return i >= 0 && flat[i + 1] && nextIsOut(flat, i, Date.now()) ? flat[i + 1] : null;
};

// The source to fetch: the quality that's playing when there is one, else the ranked
// list's order. Never a pre-release copy or a dub (releasekind.js pickable), never a
// release reported bad here; one with burned-in subtitles only when there is no
// clean copy at all, one nobody shares only when nobody shares any. Null when nothing may
// be picked: then nothing starts by itself.
const pickSource = (streams, quality) => {
  const ok = (streams || []).filter((s) => s && s.infoHash && !s.badHere && require("./releasekind").pickable(s));
  if (!ok.length) return null;
  const clean = ok.filter((s) => !s.hardsub);
  const fit = clean.length ? clean : ok;
  const shared = fit.filter((s) => s.seeders > 0);
  const pool = shared.length ? shared : fit;
  return (quality && pool.find((s) => s.quality === quality)) || pool.find((s) => s.recommended) || pool[0];
};

// While an episode plays, its next episode, if it is already in the download queue,
// goes first: "watching now" (media/dlprio.js) until a while after this episode
// would end. Every progress report renews it; the queue itself is asked, no
// catalogue lookup.
const URGENT_TAIL_MS = 20 * 60 * 1000;
const urgentUntil = (position, duration) => Date.now() + Math.max(0, duration - position) * 1000 + URGENT_TAIL_MS;

// Far enough in to fetch what comes next? `trial`: nothing else of this show watched yet.
const farEnough = (position, duration, trial) => position >= (trial ? duration * TRIAL_SHARE : Math.min(START_S, duration * START_SHARE));
const isTrial = (profileId, ep) =>
  !profiles.showHistory(profileId, ep.imdbId).some((r) => !(r.season === ep.season && r.episode === ep.episode) && (r.finished || r.position >= 60));
const few = (n) => (Number(n) || 0) < FEW;

const onProgress = async (profileId, itemId, position, duration, meta) => {
  if (!torrentgateLib().enabled()) return; // "torrents": false
  if (!(duration > 0)) return;
  // (an episode, being watched: the next one in the queue goes first)
  const playing = position > 0 && position / duration < 0.98 ? episodeOf(itemId, meta) : null;
  if (playing) {
    try { downloads.urgentAfter({ ...playing, episode: playing.last || playing.episode }, urgentUntil(position, duration)); } catch (e) { console.warn("[smart] could not mark the next episode:", e && e.message); }
  }
  if (!farEnough(position, duration, false)) return;
  const profile = profiles.list().find((p) => p.id === profileId);
  if (!profile || (profile.prefs && profile.prefs.smartDownloads === false)) return;
  const ep = playing || episodeOf(itemId, meta);
  if (!ep) return;
  const key = `after|${profileId}|${ep.imdbId}|${ep.season}|${ep.episode}`;
  const again = (ms) => { tried.set(key, Date.now() - RETRY_MS + ms); };
  if (Date.now() - (tried.get(key) || 0) < RETRY_MS) return;
  if (!farEnough(position, duration, isTrial(profileId, ep))) return;
  tried.set(key, Date.now());

  const m = await discover.meta("series", ep.imdbId).catch(() => null);
  if (!m) return again(RETRY_AWAY_MS);
  const next = nextEpisode(m, ep.season, ep.last || ep.episode);
  if (!next) return;
  const said = (r, e, why = "") => { if (r.state === "queued") console.log(`[smart] queued ${m.title} S${e.season}E${e.episode} for ${profileId} (${r.pick.quality}, ${r.pick.seeders} seeders${why})`); };
  const r = await queueEpisode({ profile, imdbId: ep.imdbId, meta: m, season: next.season, episode: next.episode, quality: ep.quality, auto: "next" });
  if (r.state === "no-source" || r.state === "error") return again(r.away ? RETRY_AWAY_MS : RETRY_NONE_MS);
  // …and it is wanted NOW. One already in the queue has the urgency from the top of
  // this function; a create that joined another copy is marked here.
  if (r.job && (r.state === "queued" || r.viaCreate) && position / duration < 0.98) {
    try { downloads.markUrgent({ imdbId: ep.imdbId, season: next.season, episode: next.episode }, urgentUntil(position, duration), "the episode before it is playing"); } catch {}
  }
  said(r, next);
  // The one after it: right behind when this one is hard to get, or when it is itself.
  const after = nextEpisode(m, Number(next.season), Number(next.episode));
  if (!after) return;
  const slow = r.state !== "on-disk" && few(r.pick ? r.pick.seeders : r.job && r.job.seeders);
  said(await queueEpisode({ profile, imdbId: ep.imdbId, meta: m, season: after.season, episode: after.episode, quality: ep.quality, auto: "ahead", onlyIfFew: !slow }), after, ", the one after next: few people share it");
};

// On disk, by itself or as the second one of a file that holds two.
const onDisk = (want) => {
  if (identity.findLibraryPlayable(want)) return true;
  const show = identity.findLibraryFor(want);
  return ((show && show.seasons) || []).some((s) => Number(s.number) === Number(want.season) && s.episodes.some((e) => Number(e.episode) < Number(want.episode) && lastIn(e) >= Number(want.episode)));
};

// ONE EPISODE, queued for a person when it is neither on disk nor on its way: the
// one path smart downloads and the downloads ahead (below) both take. Never past
// what pickSource allows. `auto`: the queue's class, "next" (Next episode) or
// "ahead" (Background: the episode after next). `onlyIfFew`: queued only when few
// people share its best copy.
// → { state: "on-disk" | "in-queue" | "queued" | "no-source" | "plenty" | "error",
// job?, pick?, error?, away? (nobody answered) }
const queueEpisode = async ({ profile, imdbId, meta: m, season, episode, quality = null, auto = "next", onlyIfFew = false }) => {
  const want = { imdbId, type: "show", title: m.title, year: m.year, season, episode };
  if (onDisk(want)) return { state: "on-disk" };
  const queued = downloads.list().find(
    (j) =>
      j.imdbId === imdbId &&
      Number(j.season) === Number(season) &&
      Number(j.episode) === Number(episode) &&
      !["error", "declined", "canceled"].includes(j.status),
  );
  if (queued) return { state: "in-queue", job: queued };
  const { streams, away = false } = await torrent.getSources("series", imdbId, m.year, season, episode).catch(() => ({ streams: [], away: true }));
  const pick = pickSource(streams, quality);
  if (!pick) return { state: "no-source", away };
  if (onlyIfFew && !few(pick.seeders)) return { state: "plenty", pick };
  const r = downloads.create({
    infoHash: pick.infoHash,
    fileIdx: pick.fileIdx || 0,
    type: "show",
    imdbId,
    title: m.title,
    label: `${m.title} · S${season} E${episode}`,
    year: m.year,
    poster: m.poster,
    quality: pick.quality,
    sizeBytes: pick.sizeBytes,
    season,
    episode,
    provider: pick.provider,
    seeders: pick.seeders,
    profile: profile.id,
    profileName: profile.name,
    smart: true,
    auto,
  });
  if (r && r.error) {
    console.warn(`[smart] could not queue ${m.title} S${season}E${episode}: ${r.error}`);
    return { state: "error", error: r.error };
  }
  if (r && r.alreadyAvailable) return { state: "on-disk" };
  return { state: r && r.duplicate ? "in-queue" : "queued", job: r && r.job, pick, viaCreate: true };
};

// DOWNLOADS AHEAD (media/overnight.js): for a person in the middle of a show, the
// episodes they play next are made sure of: the anchor itself first when they have
// not finished it, then what follows, `depth` of them (overnightplan.js upcoming).
// The first is the "Next episode" class, the one after it "Background" (`kind`:
// another, for all of them). The same
// switch, the same one try per six hours and the same rules for the copy as smart
// downloads; no per-person cap.
// → { title, episodes: [{ season, episode, nth, state }] } | { skipped: why }
const ahead = async (profile, { imdbId, anchor, depth = 2, kind = null, now = Date.now() } = {}) => {
  if (!torrentgateLib().enabled()) return { skipped: "torrents are off" };
  if (!profile) return { skipped: "no such person" };
  if (profile.prefs && profile.prefs.smartDownloads === false) return { skipped: "smart downloads are off for this person" };
  if (!(depth > 0)) return { skipped: "nothing ahead" };
  const m = await discover.meta("series", imdbId).catch(() => null);
  if (!m) return { skipped: "the catalogue did not answer" };
  const out = [];
  for (const e of require("./overnightplan").upcoming(m.seasons, anchor, depth, now)) {
    const key = `${profile.id}|${imdbId}|${e.season}|${e.episode}`;
    const want = { imdbId, type: "show", title: m.title, year: m.year, season: e.season, episode: e.episode };
    if (onDisk(want)) { out.push({ ...e, state: "on-disk" }); continue; }
    if (now - (tried.get(key) || 0) < RETRY_MS) { out.push({ ...e, state: "tried-lately" }); continue; }
    const r = await queueEpisode({ profile, imdbId, meta: m, season: e.season, episode: e.episode, quality: anchor && anchor.quality, auto: kind || (e.nth === 0 ? "next" : "ahead") });
    if (r.state !== "on-disk" && r.state !== "in-queue" && !r.away) tried.set(key, now);
    if (r.state === "queued") console.log(`[ahead] queued ${m.title} S${e.season}E${e.episode} for ${profile.name || profile.id} (${kind ? "a new one" : e.nth === 0 ? "next episode" : "the one after"}; ${r.pick.quality}, ${r.pick.seeders} seeders)`);
    out.push({ ...e, state: r.state, jobId: r.job ? r.job.id : null, ...(r.error ? { error: r.error } : {}) });
  }
  return { title: m.title, episodes: out };
};

module.exports = { onProgress, episodeOf, ahead, _internals: { nextEpisode, pickSource, episodeOf, farEnough, tried, START_S, TRIAL_SHARE, FEW } };
