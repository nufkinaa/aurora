// THE library ↔ stream identity matcher. A title can exist twice — as a
// library item (id, local cover) and as a discover/stream entry (imdbId,
// hotlinked poster) — and before this module there were three separate
// title-matching implementations (server /api/imdb-for, the web client's
// findInLibrary, the TV's port) plus two title-ONLY dedupes that merged
// "Dune" 1984 onto "Dune" 2021. This is the single source of truth; new
// callers use this, never a fourth matcher.
//
// The rules are deliberately STRICT — a duplicate card beats a wrong merge:
//   1. A cached IMDb resolution for a library title is authoritative.
//   2. Exact normalized-title match, as long as years don't CONTRADICT
//      (a missing year on either side is fine).
//   3. Prefix match either way (folder names carry junk words: "Avatar
//      Movie") ONLY when both years are present and within one.
const scanner = require("./scanner");
const imdb = require("./imdb");

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/['’]/g, "") // don't -> dont, not "don t"
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// The cached IMDb id for a library item (sync, no network), or null.
//
// The cache is keyed by (type, title, year) — the year READ OFF THE FOLDER.
// A folder with no year in its name is filed under the year-less key (that is
// where downloads' remember() and the first warm pass put it). But the scanner
// later fills such an item's `year` from the by-name metadata match, and the
// lookup then asked for a key nobody ever wrote: "Disclosure Day" (a year-less
// folder, matched by name to a 2020 documentary) lost its id, so its library
// copy had no rating and was hidden from a kids profile while its catalogue
// card — which carries the id — showed (found 2026-10-08). When the year is
// only a guess (`yearGuessed`), the year-less key is the folder's real one.
const cachedIdOf = (item, type = item && item.type) => {
  if (!item) return null;
  return (
    imdb.cachedIdFor(item.title, type, item.year) ||
    (item.yearGuessed ? imdb.cachedIdFor(item.title, type, null) : null)
  );
};

const titlesMatch = (aTitle, aYear, bTitle, bYear) => {
  const a = norm(aTitle);
  const b = norm(bTitle);
  if (!a || !b) return false;
  if (a === b) {
    if (aYear && bYear && Math.abs(aYear - bYear) > 1) return false;
    return true;
  }
  if (!aYear || !bYear || Math.abs(aYear - bYear) > 1) return false;
  return a.startsWith(b) || b.startsWith(a);
};

// Fast lookup maps over the whole library — rebuilt per batch call. Library
// titles are normalized ONCE here; findLibraryFor then only norms the query.
// (Before this, markLibrary re-normed every catalog×library pair — measured
// at 26ms per /api/home request on the household library.)
//
// The maps of the WHOLE library (no list given) are kept until the library or
// the IMDb-id cache changes: building them normalises every title and looks
// every id up, and callers ask several times per request — Home four or five
// times, and findLibraryFor() with no maps of its own (a My List membership
// check, the player asking "do we own this?") once per CALL. Measured on a
// 1,260-title library: 25 ms of a Home request. Read-only by contract, like
// the index itself; a caller that hands in its own list gets fresh maps.
let wholeLibrary = null; // { movies, shows, nMovies, nShows, imdbV, maps }
const libraryMaps = (allItems) => {
  if (allItems !== undefined) return buildMaps(allItems);
  const { movies, shows } = scanner.index;
  const imdbV = imdb.version();
  const w = wholeLibrary;
  if (w && w.movies === movies && w.shows === shows && w.nMovies === movies.length && w.nShows === shows.length && w.imdbV === imdbV) return w.maps;
  const maps = buildMaps(scanner.allItems());
  wholeLibrary = { movies, shows, nMovies: movies.length, nShows: shows.length, imdbV, maps };
  return maps;
};
const buildMaps = (allItems) => {
  const byImdb = new Map();
  const byTitle = new Map();
  const pools = { movie: [], show: [] };
  for (const item of allItems) {
    const id = cachedIdOf(item);
    if (id) byImdb.set(id, item);
    const nt = norm(item.title);
    if (!byTitle.has(nt)) byTitle.set(nt, []);
    byTitle.get(nt).push(item);
    // An empty normalized title (Hebrew/CJK/punctuation-only names — this
    // norm is ASCII-only by design) must NEVER enter the prefix pool:
    // "".startsWith / startsWith("") are both true, so an empty nt would
    // match EVERY same-year query. titlesMatch refuses empties; so do we.
    if (nt) pools[item.type === "show" ? "show" : "movie"].push({ item, nt });
  }
  return { byImdb, byTitle, pools };
};

// The library item a stream identity ({imdbId, type, title, year}) refers
// to, or null. `maps` lets batch callers reuse one set of maps.
const findLibraryFor = ({ imdbId, type, title, year } = {}, maps = null) => {
  const wantType = type === "series" || type === "show" ? "show" : "movie";
  const m = maps || libraryMaps();
  if (imdbId && m.byImdb.has(imdbId)) return m.byImdb.get(imdbId);
  if (!title) return null;
  const nq = norm(title);
  if (!nq) return null;
  // exact normalized title first (with year non-contradiction) …
  for (const item of m.byTitle.get(nq) || []) {
    if (
      item.type === wantType &&
      !(item.year && year && Math.abs(item.year - year) > 1)
    )
      return item;
  }
  // … then the strict prefix rule — which REQUIRES both years present and
  // within one, so a query with no year can skip the pool walk entirely.
  if (!year) return null;
  for (const { item, nt } of m.pools[wantType]) {
    if (!item.year || Math.abs(item.year - year) > 1) continue;
    if (nt !== nq && (nt.startsWith(nq) || nq.startsWith(nt))) return item;
  }
  return null;
};

// The FILE the player would open for a stream identity, or null: the movie
// itself, or — given season+episode — that one episode of the library show,
// shaped like scanner.findById's episode (showId/showTitle/cover attached).
// Never a bare show: a show we own without that episode, or a show identity
// with no episode named, is not something the player can open. Season 0
// (specials) is a real season here, so the checks are against null, not 0.
const findLibraryPlayable = (identity = {}, maps = null) => {
  const lib = findLibraryFor(identity, maps);
  if (!lib) return null;
  const { season, episode } = identity;
  const hasEpisode = season != null && episode != null;
  if (lib.type !== "show") return hasEpisode ? null : lib;
  if (!hasEpisode) return null;
  for (const s of lib.seasons || []) {
    if (Number(s.number) !== Number(season)) continue;
    for (const ep of s.episodes || []) {
      if (Number(ep.episode) === Number(episode))
        return { ...ep, showId: lib.id, showTitle: lib.title, cover: lib.cover };
    }
  }
  return null;
};

// ---------- one identity for everything a person watched ----------
//
// Watch history is keyed by whatever was PLAYED: a library id, a torrent file
// (`torrent|hash|idx`), or a hand-ticked `stream|imdbId[|s|e]`. The TITLE
// behind all three is the IMDb id (plus season+episode for one episode), and
// that is the key profiles.js files the shared history under. Library ids
// resolve through the stamp below; stream keys carry their id themselves.

// Stamp every library movie and show with the IMDb id we already know for it
// (cached; never a network call), and build the library-id → title-key map.
// Memoized over (scan stamp, imdb-cache version): the answer only moves when
// one of those does. Idempotent and cheap, so callers just call it.
let stampKey = null;
let titleKeys = new Map();
const ensureStamped = () => {
  const key = `${scanner.index.version}|${imdb.version()}`;
  if (key === stampKey) return titleKeys;
  const next = new Map();
  // A title with no cover of its own (no cover file in its folder, and the
  // by-name metadata match found no image) borrows the backup poster by its
  // IMDb id — resolved lazily, the first time a screen asks for the picture.
  const backupCover = (item, id, type) => {
    if (item.cover || !id) return;
    item.cover = require("./posterfallback").urlFor({ imdbId: id, type, title: item.title, year: item.year });
    item.coverIsBackup = true;
  };
  for (const m of scanner.index.movies) {
    const id = cachedIdOf(m, "movie");
    if (id) {
      m.imdbId = id;
      next.set(m.id, id);
      for (const copy of m.copies || []) next.set(copy, id); // (its other versions: one history)
      backupCover(m, id, "movie");
    } else delete m.imdbId;
  }
  for (const show of scanner.index.shows) {
    const id = cachedIdOf(show, "show");
    if (id) show.imdbId = id;
    else delete show.imdbId;
    if (!id) continue;
    backupCover(show, id, "show");
    for (const season of show.seasons || []) {
      for (const ep of season.episodes || []) {
        if (ep.season != null && ep.episode != null)
          next.set(ep.id, `${id}:${Number(ep.season)}:${Number(ep.episode)}`);
      }
    }
  }
  stampKey = key;
  titleKeys = next;
  return titleKeys;
};

// The title key for a progress row: "tt123" for a film, "tt123:1:4" for one
// episode, or null when the identity is unknown (a library title the IMDb
// cache has never resolved, a torrent whose meta carries no id).
const titleKeyFor = (itemId, meta = null) => {
  const id = String(itemId || "");
  if (id.startsWith("torrent|")) {
    if (!meta || !meta.imdbId) return null;
    return meta.season != null && meta.episode != null && meta.season !== ""
      ? `${meta.imdbId}:${Number(meta.season)}:${Number(meta.episode)}`
      : meta.imdbId;
  }
  if (id.startsWith("stream|")) {
    const [, imdbId, season, episode] = id.split("|");
    if (!imdbId) return null;
    return season && episode ? `${imdbId}:${Number(season)}:${Number(episode)}` : imdbId;
  }
  return ensureStamped().get(id) || null;
};

// The cached IMDb id for a library item (sync, no network), or null.
const imdbIdFor = (item) => cachedIdOf(item);

// Mark catalog items with the library id they correspond to. Replaces the
// old title-only map in discover.js (which had no year and no imdbId path).
const markLibrary = (items) => {
  const maps = libraryMaps();
  for (const item of items) {
    const lib = findLibraryFor(item, maps);
    item.inLibrary = lib ? lib.id : null;
  }
  return items;
};

module.exports = {
  findLibraryFor,
  findLibraryPlayable,
  ensureStamped,
  titleKeyFor,
  imdbIdFor,
  markLibrary,
  titlesMatch,
  _internals: { norm, titlesMatch, libraryMaps, cachedIdOf },
};
