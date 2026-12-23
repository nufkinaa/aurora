// "New Episodes": shows you follow that have just put out something you haven't watched.
//
// FOLLOWING is strict: My List, or rated 4/5 stars. Anything looser (whatever you
// once pressed play on) fills the row with shows you bounced off and makes it a
// second Continue Watching.
//
// NEW is the episode's AIR DATE, not when it was downloaded: a season that landed on
// disk last night is not nine new episodes.
const discover = require("./discover");
const scanner = require("./scanner");
const { watchedIndex, watchedEpisodesFor } = require("./watched");

// How long ago an episode can have aired and still be "new": it survives a fortnight
// away from the house, and the row stays about what is airing now.
const RECENT_DAYS = 45;
const DAY_MS = 24 * 3600 * 1000;
const CAP = 20;

const IMDB_ID = /^tt\d+$/;
// A rating is stored as id -> stars with no type, so a 5-star film looks like a
// show. Asking Cinemeta settles it, but for a film the answer is a failed request:
// remembered here, or every Home load spends one per rated film.
const notSeries = new Map();
const NOT_SERIES_TTL = 24 * 3600 * 1000;
const MAX_WARM = 12;

const isFollowedRating = (stars) => Number(stars) >= 4;

// Every id this profile has told us it cares about, from either signal.
const followKeys = ({ watchlist = [], ratings = {} }) => {
  const keys = new Set();
  for (const entry of watchlist) {
    keys.add(typeof entry === "string" ? entry : entry && entry.imdbId);
  }
  for (const [key, stars] of Object.entries(ratings)) {
    if (isFollowedRating(stars)) keys.add(key);
  }
  return [...keys].filter(Boolean);
};

// The downloaded copy of a show, if there is one, matched by normalised title:
// library items carry no IMDb id.
//
// An episode watched from disk is recorded against the LIBRARY id; without this the
// row would keep advertising the episode you watched last night. The card also opens
// the local copy.
const libraryShow = (title, library = libraryShows()) => (title ? library.get(discover.normalize(title)) || null : null);
// (normalised title -> show: made once for a row, which asks twice about every show in it)
const libraryShows = () => {
  const library = new Map();
  for (const i of scanner.allItems()) {
    const key = i.type === "show" ? discover.normalize(i.title || "") : null;
    if (key != null && !library.has(key)) library.set(key, i);
  }
  return library;
};

// A renderable card for a followed show, preferring the local copy.
const cardFor = (meta, library) => {
  const local = libraryShow(meta.title, library);
  // The IMDb id rides along on the library card: the scanner cannot know it, but
  // this row does, and the episode lookup needs it.
  return local
    ? { ...local, imdbId: meta.imdbId }
    : { ...meta, cover: meta.poster || null, source: "stream" };
};

// One follow key -> a show card, or null if it is not a show we can resolve.
//
// The catalogue only holds what Home has loaded, and downloaded shows are filtered
// OUT of the streamable lists: falling back to the cached series meta is what makes
// the row work for them.
const resolveShow = (key, catalogue, library) => {
  const known = catalogue && catalogue.get(key);
  if (known && known.type !== "show") return null;
  if (known && known.imdbId) return cardFor(known, library);
  if (!IMDB_ID.test(key)) return null;
  const meta = discover.metaCached("series", key);
  if (!meta || !meta.seasons) return null;
  return cardFor(meta, library);
};

// The shows this profile follows, as card-shaped items.
const followedShows = ({ watchlist = [], ratings = {}, catalogue, library = libraryShows() }) => {
  const shows = [];
  const seen = new Set();
  for (const key of followKeys({ watchlist, ratings })) {
    const item = resolveShow(key, catalogue, library);
    if (!item || !item.imdbId || seen.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    shows.push(item);
  }
  return shows;
};

// Episodes of one show that aired recently and have not been watched. Reads the
// cached Cinemeta meta only, which keeps Home off the network: a show whose meta
// isn't warm yet contributes nothing this time.
const freshEpisodes = (show, watched, now, library) => {
  const meta = discover.metaCached("series", show.imdbId);
  if (!meta || !meta.seasons) return [];
  const local = libraryShow(show.title, library);
  const seenKeys = new Set([
    ...watchedEpisodesFor(watched, show),
    ...(local ? watchedEpisodesFor(watched, { id: local.id }) : []),
  ]);
  const floor = now - RECENT_DAYS * DAY_MS;
  const out = [];
  for (const season of meta.seasons) {
    for (const ep of season.episodes || []) {
      const at = Date.parse(ep.released);
      // Unaired episodes belong to the detail page, not to a row that promises
      // something to watch tonight.
      if (!Number.isFinite(at) || at > now || at < floor) continue;
      if (seenKeys.has(`${season.number}:${ep.episode}`)) continue;
      out.push({ season: season.number, episode: ep.episode, at });
    }
  }
  return out;
};

// Warm the metas the row depends on. Background only — a handful of ids, and
// meta() caches for 12 hours, so this is nearly always a no-op.
const warm = async ({ watchlist, ratings, catalogue, now = Date.now() } = {}) => {
  let spent = 0;
  for (const key of followKeys({ watchlist, ratings })) {
    if (spent >= MAX_WARM) break;
    if (!IMDB_ID.test(key)) continue;
    if (discover.metaAge("series", key) != null) continue;
    const known = catalogue && catalogue.get(key);
    if (known && known.type !== "show") continue;
    const marked = notSeries.get(key);
    if (marked && now - marked < NOT_SERIES_TTL) continue;
    spent += 1;
    const meta = await discover.meta("series", key).catch(() => null);
    if (!meta || !meta.seasons) notSeries.set(key, now);
  }
};

// The row, newest episode first. Synchronous and cache-only.
const select = ({
  watchlist = [],
  ratings = {},
  progress = {},
  streamItems = {},
  watched = watchedIndex({ progress, streamItems }),
  catalogue,
  now = Date.now(),
  cap = CAP,
} = {}) => {
  const rows = [];
  const library = libraryShows();
  for (const show of followedShows({ watchlist, ratings, catalogue, library })) {
    const fresh = freshEpisodes(show, watched, now, library);
    if (!fresh.length) continue;
    const latest = fresh.reduce((a, b) => (b.at > a.at ? b : a));
    rows.push({ show, latest, count: fresh.length });
  }
  rows.sort((a, b) => b.latest.at - a.latest.at);
  return rows.slice(0, cap).map(({ show, latest, count }) => ({
    ...show,
    // What the card can say beyond the poster: which episode is waiting, and how
    // many there are if you have fallen behind.
    newEpisode: { season: latest.season, episode: latest.episode, released: latest.at },
    newEpisodeCount: count,
  }));
};

module.exports = {
  select,
  warm,
  followedShows,
  _internals: { freshEpisodes, libraryShow, notSeries, RECENT_DAYS },
};
