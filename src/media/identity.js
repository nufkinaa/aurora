// THE library ↔ stream identity matcher. A title can exist twice: as a library item
// (id, local cover) and as a discover/stream entry (imdbId, hotlinked poster). This
// is the single source of truth; never write another matcher.
//
// The rules are deliberately STRICT, as a duplicate card beats a wrong merge ("Dune"
// 1984 onto "Dune" 2021):
//   1. A cached IMDb resolution for a library title is authoritative: it says yes, and to
//      a title of the same name with another id it says no ("The Killer" of 2023 is not
//      the one of 2024).
//   2. Exact normalized-title match, as long as years don't CONTRADICT
//      (a missing year on either side is fine).
//   3. One title begins with the whole of the other (folder names carry junk words:
//      "Avatar Movie") ONLY when both years are present and within one, and never where
//      both IMDb ids are known and differ ("Up" and "Up in the Air", both of 2009).
const scanner = require("./scanner");
const imdb = require("./imdb");
const scores = require("./scores");
const titleindex = require("../lib/lazy")(require, "./recs/titleindex");
const { titleKey: norm } = require("../lib/util");

// The cached IMDb id for a library item (sync, no network), or null.
//
// The cache is keyed by (type, title, year), the year READ OFF THE FOLDER; a folder
// with no year is filed under the year-less key. The scanner may later fill such an
// item's `year` from the by-name metadata match, a key nobody wrote: with
// `yearGuessed`, the year-less key is the folder's real one. Without this the copy
// loses its id, and with it its age rating.
const cachedIdOf = (item, type = item && item.type) => {
  if (!item) return null;
  return (
    imdb.cachedIdFor(item.title, type, item.year) ||
    (item.yearGuessed ? imdb.cachedIdFor(item.title, type, null) : null)
  );
};

// The words of one, then more words: "her" begins "her smell", not "hercules".
const begins = (a, b) => a.startsWith(`${b} `) || b.startsWith(`${a} `);

const titlesMatch = (aTitle, aYear, bTitle, bYear) => {
  const a = norm(aTitle);
  const b = norm(bTitle);
  if (!a || !b) return false;
  if (a === b) {
    if (aYear && bYear && Math.abs(aYear - bYear) > 1) return false;
    return true;
  }
  if (!aYear || !bYear || Math.abs(aYear - bYear) > 1) return false;
  return begins(a, b);
};

// Fast lookup maps over the library, its titles normalized ONCE; findLibraryFor then
// only norms the query.
//
// The maps of the WHOLE library (no list given) are kept until the library or the
// IMDb-id cache changes: building them takes 25 ms for 1,260 titles, and Home alone
// asks four or five times. Read-only by contract, like the index itself; a caller
// that hands in its own list gets fresh maps.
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
  const folders = new Map(); // IMDb id -> every item of that id (one show may lie in two folders)
  const byTitle = new Map();
  const pools = { movie: new Map(), show: new Map() }; // first letter -> [{ item, nt, id }] (a prefix begins with it too)
  for (const item of allItems) {
    const id = cachedIdOf(item);
    if (id) {
      byImdb.set(id, item);
      folders.set(id, [...(folders.get(id) || []), item]);
    }
    const nt = norm(item.title);
    if (!byTitle.has(nt)) byTitle.set(nt, []);
    byTitle.get(nt).push(item);
    // An empty normalized title (Hebrew/CJK/punctuation-only names: this norm is
    // ASCII-only by design) must NEVER enter the prefix pool: startsWith("") is true, so
    // it would match EVERY same-year query. titlesMatch refuses empties too.
    if (!nt) continue;
    const pool = pools[item.type === "show" ? "show" : "movie"];
    const same = pool.get(nt[0]);
    if (same) same.push({ item, nt, id });
    else pool.set(nt[0], [{ item, nt, id }]);
  }
  return { byImdb, folders, byTitle, pools };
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
  const another = (item) => /^tt\d/.test(imdbId || "") && (cachedIdOf(item) || imdbId) !== imdbId;
  // exact normalized title first (with year non-contradiction) …
  for (const item of m.byTitle.get(nq) || []) {
    if (
      item.type === wantType &&
      !(item.year && year && Math.abs(item.year - year) > 1) &&
      !another(item)
    )
      return item;
  }
  // … then the strict prefix rule — which REQUIRES both years present and
  // within one, so a query with no year can skip the pool walk entirely.
  if (!year) return null;
  for (const { item, nt, id } of m.pools[wantType].get(nq[0]) || []) {
    if (!item.year || Math.abs(item.year - year) > 1) continue;
    if (id && imdbId && id !== imdbId) continue;
    if (begins(nt, nq)) return item;
  }
  return null;
};

// The FILE the player would open for a stream identity, or null: the film itself,
// or, given season+episode, that one episode of the library show, shaped like
// scanner.findById's episode. Never a bare show, which is not something the player
// can open. Season 0 (specials) is a real season, so the checks are against null,
// not 0.
const findLibraryPlayable = (identity = {}, maps = null) => {
  const m = maps || libraryMaps();
  const lib = findLibraryFor(identity, m);
  if (!lib) return null;
  const { season, episode } = identity;
  const hasEpisode = season != null && episode != null;
  if (lib.type !== "show") return hasEpisode ? null : lib;
  if (!hasEpisode) return null;
  for (const show of [lib, ...(m.folders.get(cachedIdOf(lib)) || [])]) {
    for (const s of show.seasons || []) {
      if (Number(s.number) !== Number(season)) continue;
      for (const ep of s.episodes || []) {
        if (Number(ep.episode) === Number(episode))
          return { ...ep, showId: show.id, showTitle: show.title, cover: show.cover };
      }
    }
  }
  return null;
};

// ---------- one identity for everything a person watched ----------
//
// Watch history is keyed by whatever was PLAYED: a library id, a torrent file
// (`torrent|hash|idx`), or a hand-ticked `stream|imdbId[|s|e]`. The TITLE behind all
// three is the IMDb id (plus season+episode for one episode), the key profiles.js
// files the shared history under.

// Stamp every library movie and show with the IMDb id we already know for it
// (cached; never a network call), and with its score, and build the library-id → title-key
// map. Memoized over (scan stamp, imdb-cache version, the title index read or not yet), so
// callers just call it.
let stampKey = null;
let titleKeys = new Map();
// Its score is the one it has everywhere (scores.js), not the one its files were given by their name.
const ownScores = new WeakMap(); // item -> that one
const giveScore = (item) => {
  if (!ownScores.has(item)) ownScores.set(item, item.rating);
  item.rating = scores.scoreOf({ type: item.type, imdbId: item.imdbId, rating: ownScores.get(item) });
};
// It is learnt later too (a page somebody opened). -> is that title here?
const noteScore = (type, imdbId) => {
  const here = (libraryMaps().folders.get(imdbId) || []).filter((item) => item.type === type && item.imdbId === imdbId);
  here.forEach(giveScore);
  return here.length > 0;
};
const ensureStamped = () => {
  const key = `${scanner.index.version}|${imdb.version()}|${titleindex().isOpen()}`;
  if (key === stampKey) return titleKeys;
  const next = new Map();
  // A title with no cover of its own borrows the backup poster by its IMDb id,
  // resolved the first time a screen asks for the picture.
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
    giveScore(m);
  }
  for (const show of scanner.index.shows) {
    const id = cachedIdOf(show, "show");
    if (id) show.imdbId = id;
    else delete show.imdbId;
    giveScore(show);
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

// The title key for a progress row: "tt123" for a film, "tt123:1:4" for one episode,
// or null when the identity is unknown.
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

// Mark catalog items with the library id they correspond to, and with their score (scores.js).
const markLibrary = (items) => {
  const maps = libraryMaps();
  for (const item of items) {
    const lib = findLibraryFor(item, maps);
    item.inLibrary = lib ? lib.id : null;
    item.rating = scores.scoreOf(item);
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
  noteScore,
  titlesMatch,
  _internals: { norm, titlesMatch, libraryMaps, cachedIdOf },
};
