// "New Episodes": shows you follow that have just put out something you haven't watched.
//
// FOLLOWING is strict: My List, or rated 4/5 stars. Anything looser (whatever you
// once pressed play on) fills the row with shows you bounced off and makes it a
// second Continue Watching.
//
// NEW is the episode's AIR DATE, not when it was downloaded: a season that landed on
// disk last night is not nine new episodes.
const config = require("../config");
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
// show: discover.kindOf knows most of them. Without a TMDB key asking Cinemeta settles the
// rest: a film has no episodes there. Remembered here, or Home would spend a request per film.
const notSeries = new Map();
const NOT_SERIES_TTL = 24 * 3600 * 1000;
const MAX_WARM = 12;

const isFollowedRating = (stars) => Number(stars) >= 4;

// Every id this profile has told us it cares about, from either signal, with what My List
// says it is: [id, "movie" | "show" | null].
const followKeys = ({ watchlist = [], ratings = {} }) => {
  const keys = new Map();
  for (const entry of watchlist) {
    if (typeof entry === "string") keys.set(entry, null);
    else if (entry) keys.set(entry.imdbId, entry.type ? (entry.type === "movie" ? "movie" : "show") : null);
  }
  for (const [key, stars] of Object.entries(ratings)) {
    if (isFollowedRating(stars) && !keys.has(key)) keys.set(key, null);
  }
  return [...keys].filter(([key]) => key);
};

// The downloaded copy of a show, if there is one, matched by normalised title:
// library items carry no IMDb id.
//
// An episode watched from disk is recorded against the LIBRARY id; without this the
// row would keep advertising the episode you watched last night. The card also opens
// the local copy.
const libraryShow = (title) => {
  if (!title) return null;
  const want = discover.normalize(title);
  return (
    scanner
      .allItems()
      .find((i) => i.type === "show" && discover.normalize(i.title || "") === want) || null
  );
};

// A renderable card for a followed show, preferring the local copy.
const cardFor = (meta) => {
  const local = libraryShow(meta.title);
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
const resolveShow = (key, said, catalogue) => {
  const known = catalogue && catalogue.get(key);
  if (known && known.type !== "show") return null;
  if (known && known.imdbId) return cardFor(known);
  if (!IMDB_ID.test(key) || (said || discover.kindOf(key)) === "movie") return null;
  const meta = discover.metaCached("series", key);
  if (!meta || !meta.seasons) return null;
  return cardFor(meta);
};

// The shows this profile follows, as card-shaped items.
const followedShows = ({ watchlist = [], ratings = {}, catalogue }) => {
  const shows = [];
  const seen = new Set();
  for (const [key, said] of followKeys({ watchlist, ratings })) {
    const item = resolveShow(key, said, catalogue);
    if (!item || !item.imdbId || seen.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    shows.push(item);
  }
  return shows;
};

// Episodes of one show that aired recently and have not been watched. Reads the
// cached Cinemeta meta only, which keeps Home off the network: a show whose meta
// isn't warm yet contributes nothing this time.
const freshEpisodes = (show, watched, now) => {
  const meta = discover.metaCached("series", show.imdbId);
  if (!meta || !meta.seasons) return [];
  const local = libraryShow(show.title);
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
  for (const [key, said] of followKeys({ watchlist, ratings })) {
    if (spent >= MAX_WARM) break;
    if (!IMDB_ID.test(key)) continue;
    if (discover.metaAge("series", key) != null || discover.metaRecentlyFailed("series", key)) continue;
    const known = catalogue && catalogue.get(key);
    if (known && known.type !== "show") continue;
    // (with a TMDB key the recommender learns within minutes what it is. Not asked for as a series
    // until then: Cinemeta answers some films' numbers with a series that is something else)
    const kind = known ? "show" : said || discover.kindOf(key);
    if (kind === "movie" || (!kind && config.TMDB_KEY)) continue;
    const marked = notSeries.get(key);
    if (marked && now - marked < NOT_SERIES_TTL) continue;
    spent += 1;
    const meta = await discover.meta("series", key).catch(() => null);
    if (meta && !(meta.seasons || []).length) notSeries.set(key, now); // (no answer says nothing)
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
  for (const show of followedShows({ watchlist, ratings, catalogue })) {
    const fresh = freshEpisodes(show, watched, now);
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
