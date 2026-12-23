// Discover: films and shows that AREN'T in the library yet: search, browsable
// catalogues, trending, and the metadata of one title. Cinemeta is the primary
// source; TVMaze (shows) and TMDB (with a key) or Wikipedia (films) stand in when it
// has nothing.
const path = require("path");
const config = require("../config");
const certification = require("./certification");
const { JsonStore } = require("../lib/jsonstore");
const { RowStore } = require("../lib/rowstore");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
const lazy = require("../lib/lazy");
const identityLib = lazy(require, "./identity");
const kidsLib = lazy(require, "../lib/kids");
const titleindex = lazy(require, "./recs/titleindex");
const { wordsOf: normalize } = require("../lib/util");

const cache = new JsonStore(path.join(config.CACHE_DIR, "discover.json"), {
  fetchedAt: 0,
  movies: [],
  shows: [],
});
const searchCache = new Map(); // q -> {at, result}
const TRENDING_TTL = 24 * 3600 * 1000;
const SEARCH_TTL = 3600 * 1000;
const SEARCH_CACHE_MAX = 300; // ~2 KB a query; typing one title is 5-10 of them

const UA = { "User-Agent": "Aurora/1.0 (personal media server)" };

// Every provider call goes through lib/upstream.js. When a ROUTE asks (`{ waiting:
// true }`: a person is looking at the screen) the wait is PAGE_WAIT_MS at most; a
// slower answer is still fetched and kept for the next ask (late fill). Background
// work passes nothing and waits for the provider's full answer.
const upstream = require("../lib/upstream");
const PAGE_WAIT_MS = 2500;
let fetchJsonImpl = null; // (tests stand in for the network here)
const fetchJson = (url, opts) => (fetchJsonImpl ? fetchJsonImpl(url, opts) : upstream.json(url, { headers: UA, timeoutMs: 12000, ...(opts || {}) }));
// A search is often slower than the page waits while the host is fine: past the
// deadline it is not a strike against the host (lib/upstream.js `strike`), or typing
// into a slow Cinemeta opens its breaker for everything.
const SEARCH_ASK = { deadlineMs: PAGE_WAIT_MS, ttlMs: 10 * 60 * 1000, strike: false };
const searchAsk = (waiting) => (waiting ? SEARCH_ASK : undefined);

// (the entities in TVMaze's HTML decoded too: see online.js)
const { stripHtml } = require("../lib/htmltext");

// Map every result onto one shape the frontend renders directly
const showItem = (s) => ({
  type: "show",
  title: s.name,
  year: s.premiered ? parseInt(s.premiered.slice(0, 4), 10) : null,
  poster: s.image?.medium || s.image?.original || null,
  synopsis: stripHtml(s.summary).slice(0, 400),
  rating: s.rating?.average || null,
  genres: s.genres || [],
});

const markLibrary = (items) => {
  // Lazily required: identity → imdb → THIS module; a top-level require during our own
  // load would hand imdb.js an empty partial export.
  return identityLib().markLibrary(items);
};

// ---------- trending ----------

const trendingShows = async () => {
  const today = new Date().toISOString().slice(0, 10);
  const [tv, web] = await Promise.all([
    fetchJson(`https://api.tvmaze.com/schedule?country=US&date=${today}`).catch(() => []),
    fetchJson(`https://api.tvmaze.com/schedule/web?date=${today}`).catch(() => []),
  ]);

  const seen = new Map();
  for (const ep of [...tv, ...web]) {
    const show = ep.show || ep._embedded?.show;
    if (!show || !show.image || seen.has(show.id)) continue;
    seen.set(show.id, show);
  }
  return [...seen.values()]
    .sort(
      (a, b) =>
        (b.weight || 0) - (a.weight || 0) ||
        (b.rating?.average || 0) - (a.rating?.average || 0)
    )
    .slice(0, 40)
    .map(showItem);
};

const trendingMoviesWiki = async () => {
  // Last full month of page views
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");

  const data = await fetchJson(
    `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${y}/${m}/all-days`
  );
  const articles = (data.items?.[0]?.articles || [])
    .map((a) => a.article.replace(/_/g, " "))
    .filter(
      (t) =>
        /\((\d{4}\s+)?[A-Za-z ]*film\)$/.test(t) &&
        !/film series/i.test(t)
    )
    .slice(0, 28);

  const items = [];
  const batch = 4;
  for (let i = 0; i < articles.length; i += batch) {
    const chunk = await Promise.all(
      articles.slice(i, i + batch).map(async (title) => {
        try {
          const page = await fetchJson(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`
          );
          const extract = page.extract || "";
          if (!/film/i.test(extract.slice(0, 260))) return null;
          const yearMatch = extract.slice(0, 260).match(/\b(19|20)\d{2}\b/);
          return {
            type: "movie",
            title: page.title.replace(/\s*\([^)]*film\)$/i, ""),
            year: yearMatch ? parseInt(yearMatch[0], 10) : null,
            poster: page.thumbnail?.source || null,
            synopsis: extract.slice(0, 400),
            rating: null,
            genres: [],
          };
        } catch {
          return null;
        }
      })
    );
    items.push(...chunk.filter(Boolean));
  }
  return items;
};

const trendingMoviesTmdb = async () => {
  const data = await fetchJson(
    `https://api.themoviedb.org/3/trending/movie/week?api_key=${config.TMDB_KEY}`
  );
  return (data.results || []).slice(0, 30).map((r) => ({
    type: "movie",
    title: r.title,
    year: r.release_date ? parseInt(r.release_date.slice(0, 4), 10) : null,
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
    synopsis: (r.overview || "").slice(0, 400),
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
    genres: [],
  }));
};

// Cinemeta popular catalogs — carry IMDb ids + posters, consistent with
// search, so every trending card can open its detail page directly.
const trendingCinemeta = async (type) => {
  // Cinemeta pages ~50 metas per skip step. Pull several pages so Browse has
  // a deep catalog to scroll through, not just the first page of trending.
  const pages = await Promise.all(
    [0, 100, 200, 300].map((skip) =>
      fetchJson(`https://v3-cinemeta.strem.io/catalog/${type}/top/skip=${skip}.json`).catch(() => ({ metas: [] }))
    )
  );
  const seen = new Set();
  return pages
    .flatMap((d) => d.metas || [])
    .map((m) => {
      const imdbId = /^tt\d+/.test(m.id) ? m.id : null;
      return {
        type: type === "series" ? "show" : "movie",
        title: m.name,
        year: m.releaseInfo ? parseInt(String(m.releaseInfo).slice(0, 4), 10) : null,
        poster: m.poster || null,
        // Landscape art for the home hero (metahub serves one for virtually every IMDb id);
        // without it the hero falls back to a blurred portrait poster.
        backdrop: m.background || (imdbId ? `https://images.metahub.space/background/medium/${imdbId}/img` : null),
        synopsis: (m.description || "").slice(0, 400),
        rating: m.imdbRating ? parseFloat(m.imdbRating) : null,
        genres: m.genres || [],
        imdbId,
      };
    })
    .filter((m) => {
      if (!m.poster || !m.imdbId || seen.has(m.imdbId)) return false;
      seen.add(m.imdbId);
      return true;
    })
    .slice(0, 200);
};

const trending = async () => {
  // Reuse cache only if fresh AND in the current shape (multi-page catalog)
  if (
    Date.now() - cache.data.fetchedAt < TRENDING_TTL &&
    cache.data.shows.length &&
    cache.data.shows[0].imdbId &&
    cache.data.v === 3 // catalog version; older caches lack backdrops — refetch
  ) {
    return {
      movies: markLibrary(cache.data.movies),
      shows: markLibrary(cache.data.shows),
    };
  }
  // Cinemeta first (ids + consistency); fall back to the older sources
  let [shows, movies] = await Promise.all([
    trendingCinemeta("series").catch(() => []),
    trendingCinemeta("movie").catch(() => []),
  ]);
  if (shows.length === 0) shows = await trendingShows().catch(() => []);
  if (movies.length === 0) {
    movies = await (config.TMDB_KEY ? trendingMoviesTmdb() : trendingMoviesWiki()).catch(() => []);
  }
  if (shows.length || movies.length) {
    cache.data = { fetchedAt: Date.now(), movies, shows, v: 3 };
    cache.save();
  }
  return { movies: markLibrary(movies), shows: markLibrary(shows) };
};

// ---------- browsable catalogs (paged) ----------
//
// What Browse runs on: fetched per category AND per genre, a page at a time, so
// every genre has its own deep list.
//
// Cinemeta's three usable catalogs (from its manifest):
//   top         popular      genre + skip
//   imdbRating  this year's  genre + skip. Not in the order of the ratings, whatever its
//                            name says: the newest first, and at its head what is not out
//                            or what nobody has rated. "Top rated" is made from `top`:
//                            see ratedList() below.
//   year        newest       the "genre" extra IS the year here, so it cannot
//                            also filter by genre: see newPool() below.
// ("recent" is on no page: the hero draws from it, hero.js)
const CATALOGS = {
  trending: { id: "top" },
  recent: { id: "imdbRating" },
};
const PAGE_SIZE = 50;                       // what Cinemeta returns per skip step
const catalogCache = new Map();              // key -> { at, items, rawCount }: the pages somebody opened since the start
const CATALOG_TTL = 6 * 3600 * 1000;
// Every page is on disk too: after a restart, or past its six hours, whoever opens Movies gets the
// page as it was and the new one is fetched behind it.
const CATALOG_STALE_MAX = 14 * 24 * 3600 * 1000;
const catalogStore = new RowStore("catalogue", { dir: config.CACHE_DIR, max: 1000, keepBytes: 0 });
const catalogBusy = new Map(); // key -> Promise<entry>
// "New" means released this year or last.
const NEW_SPAN = 2;
// Hard stop on how deep to walk one year's catalog. A year runs ~4 pages, so 6 is
// headroom. The pages are cached and genre-independent.
const NEW_PAGES_PER_YEAR = 6;
const NEW_BATCH = 4;                        // source pages fetched concurrently
const GENRE_TTL = 24 * 3600 * 1000;
let genreCache = null; // { at, movie, series }
let genreBusy = null;

const cinemetaType = (type) => (type === "show" || type === "series" ? "series" : "movie");

// One Cinemeta meta -> the shape every Aurora card expects. Shared with the
// trending path so a card looks identical wherever it came from.
const fromMeta = (m, type) => {
  const imdbId = /^tt\d+/.test(m.id) ? m.id : null;
  return {
    type: type === "series" ? "show" : "movie",
    title: m.name,
    year: m.releaseInfo ? parseInt(String(m.releaseInfo).slice(0, 4), 10) : null,
    poster: m.poster || null,
    backdrop: m.background || (imdbId ? `https://images.metahub.space/background/medium/${imdbId}/img` : null),
    synopsis: (m.description || "").slice(0, 400),
    rating: m.imdbRating ? parseFloat(m.imdbRating) : null,
    genres: m.genres || [],
    imdbId,
    released: m.released ? String(m.released).slice(0, 10) : null, // (stays here: toCards)
  };
};
const toCards = (items) => markLibrary(items.map(({ released, ...card }) => card));

// The genres Cinemeta itself offers, read from its manifest so the UI can never
// show a genre that returns nothing.
const MANIFEST = "https://v3-cinemeta.strem.io/manifest.json";
const genres = async (type, { waiting = false } = {}) => {
  const ct = cinemetaType(type);
  if (!genreCache) genreCache = catalogStore.get("genres") || { at: 0, movie: [], series: [] };
  if (Date.now() - genreCache.at < GENRE_TTL && genreCache[ct].length) return genreCache[ct];
  const asked = genreBusy || (genreBusy = (async () => {
    const manifest = await fetchJson(MANIFEST);
    const of = (t) => {
      const cat = (manifest.catalogs || []).find((c) => c.type === t && c.id === "top");
      const extra = ((cat && cat.extra) || []).find((e) => e.name === "genre");
      return (extra && extra.options) || [];
    };
    genreCache = { at: Date.now(), movie: of("movie"), series: of("series") };
    catalogStore.set("genres", genreCache);
  })().catch(() => {}).finally(() => { genreBusy = null; }));
  if (!genreCache[ct].length) await (waiting ? upstream.within(MANIFEST, asked, PAGE_WAIT_MS).catch(() => {}) : asked);
  return genreCache[ct];
};

// One raw Cinemeta page, cached. `extra` is whatever goes in the single extra slot:
// a genre for top/imdbRating, a YEAR for the year catalog.
//
// The cache key is the REQUEST, never the category that asked for it: two categories
// that resolve to one catalogue would poison each other's page.
const cacheKey = (ct, catalogId, extra, skip) => `${ct}|${catalogId}|${extra || ""}|${skip}`;

// `keep: false`: read for a list that is made from it, not a page somebody opened, so it
// stays out of memory (and out of catalogCachedItems).
const sourcePage = async (ct, catalogId, extra, skip, waiting = false, fresh = false, keep = true) => {
  const key = cacheKey(ct, catalogId, extra, skip);
  let hit = catalogCache.get(key);
  if (!hit && (hit = catalogStore.get(key)) && keep) catalogCache.set(key, hit);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (age < CATALOG_TTL) return hit;

  const parts = [];
  if (extra) parts.push(`genre=${encodeURIComponent(extra)}`);
  if (skip) parts.push(`skip=${skip}`);
  const url = `https://v3-cinemeta.strem.io/catalog/${ct}/${catalogId}${parts.length ? `/${parts.join("&")}` : ""}.json`;
  let p = catalogBusy.get(key);
  if (!p) {
    p = fetchPage(url, key, ct, keep).finally(() => catalogBusy.delete(key));
    p.startedAt = Date.now();
    catalogBusy.set(key, p);
  }
  if (age < CATALOG_STALE_MAX && !fresh) return hit;
  // ("first": before what nobody waits for, but its caller has a clock of its own: ratedList)
  if (waiting === "first") { upstream.hurry(url); return p; }
  // (a page somebody waits for: past the deadline it goes on, and is there for the next ask)
  return waiting ? upstream.within(url, p, PAGE_WAIT_MS, p.startedAt).catch(() => FAILED_PAGE) : p;
};
const FAILED_PAGE = Object.freeze({ at: 0, items: [], rawCount: 0, failed: true });
const remember = (key, entry) => {
  catalogCache.set(key, entry);
  if (catalogCache.size > 400) catalogCache.delete(catalogCache.keys().next().value);
};
const fetchPage = async (url, key, ct, keep) => {
  let metas = [];
  try {
    metas = (await fetchJson(url)).metas || [];
  } catch {
    return FAILED_PAGE;
  }
  const entry = {
    at: Date.now(),
    items: metas.map((m) => fromMeta(m, ct)).filter((m) => m.poster && m.imdbId),
    rawCount: metas.length,
  };
  if (keep || catalogCache.has(key)) remember(key, entry);
  // (an empty answer does not take the place of a page that has titles)
  if (metas.length || !catalogStore.has(key)) catalogStore.set(key, entry);
  return entry;
};

// Every catalogue card currently held in memory (the pages people browsed in the
// last six hours), for the recommender's title index (media/recs): a title somebody
// scrolled past is a title worth knowing about.
const catalogCachedItems = () => {
  const out = [];
  for (const entry of catalogCache.values()) for (const item of entry.items || []) out.push(item);
  return out;
};

// Cinemeta signals the end of a catalog with a short page.
const isFullPage = (rawCount) => rawCount >= PAGE_SIZE * 0.6;

// Does this title belong under "New"? The year catalogs leak (2026's first page
// carries a 1998 title), so the release year on the meta is the thing to trust.
const isNewRelease = (m, floor, genre) =>
  !!m.year && m.year >= floor && (!genre || (m.genres || []).includes(genre));

// Genuinely-new titles, optionally within a genre. The year catalog is the only
// recency-ordered one, but its extra slot holds the year; every meta carries its own
// `genres`, so the genre is filtered here.
//
// The pool is read in one order, newest year first and then as the catalogue has it, so what
// stands before `want` is the same however far the reading went: a page is cut from it as
// soon as that much is there.
const newPool = async (ct, genre, waiting, fresh, want = Infinity) => {
  const thisYear = new Date().getFullYear();
  const floor = thisYear - (NEW_SPAN - 1);
  const seen = new Set();
  const pool = [];

  for (let i = 0; i < NEW_SPAN; i++) {
    const year = String(thisYear - i);
    for (let p = 0; p < NEW_PAGES_PER_YEAR; p += NEW_BATCH) {
      const skips = [];
      for (let k = p; k < Math.min(p + NEW_BATCH, NEW_PAGES_PER_YEAR); k++) skips.push(k * PAGE_SIZE);
      const pages = await Promise.all(skips.map((s) => sourcePage(ct, "year", year, s, waiting, fresh)));
      for (const entry of pages) {
        if (entry.failed) pool.failed = true;
        for (const m of entry.items) {
          if (!isNewRelease(m, floor, genre) || seen.has(m.imdbId)) continue;
          seen.add(m.imdbId);
          pool.push(m);
        }
      }
      if (pool.length > want) return pool;
      // A short page is Cinemeta saying that year is spent; asking for deeper
      // skips just buys empty replies.
      if (pages.some((e) => !isFullPage(e.rawCount))) break;
    }
  }
  return pool;
};

const newCatalog = async (ct, genre, page, waiting, fresh) => {
  const want = (page + 1) * PAGE_SIZE;
  const pool = await newPool(ct, genre, waiting, fresh, want);
  // (the rest of it behind this answer: the next page is asked for as soon as somebody scrolls)
  if (pool.length > want) newPool(ct, genre, false, fresh).catch(() => {});
  const items = pool.slice(page * PAGE_SIZE, want);
  return { items, page, hasMore: pool.length > want, ...(pool.failed && !items.length && { failed: true }) };
};

// Top rated: what many people know, the best of it first. Cinemeta does not say how many
// rated a title, but its popular list does roughly: the farther down, the fewer. So that
// list is read, what has no rating or is not out yet left out, and the rest put in the
// order of its ratings less up to one point for its place there. Without that, a podcast
// 30 people gave a 9.3 stands before Stranger Things. A title of this year counts half a
// point less: the first to rate a film are the ones who waited for it.
const RATED_PAGES = 20; // ~950 titles, 19 pages
const RATED_TTL = 3600 * 1000;
const RATED_WAIT_MS = 900;
const FIRST_YEAR = 0.5;
const ratedLists = new Map(); // type|genre -> { at, items, whole }
const isOut = (m, now) => {
  const at = Date.parse(m.released || "");
  return Number.isFinite(at) ? at <= now : !!m.year && m.year <= new Date(now).getFullYear();
};
const byRating = (popular, now = Date.now()) => {
  const year = new Date(now).getFullYear();
  return popular
    .map((m, place) => ({ m, s: m.rating - place / popular.length - (m.year >= year ? FIRST_YEAR : 0) }))
    .filter(({ m }) => m.rating > 0 && isOut(m, now))
    .sort((a, b) => b.s - a.s)
    .map(({ m }) => m);
};
const ratedList = async (ct, genre, page, waiting, fresh) => {
  const key = `${ct}|${genre || ""}`;
  const had = ratedLists.get(key);
  const age = had ? Date.now() - had.at : Infinity;
  // (who scrolls on goes on in the list they began: a source page that was read again since
  // would move titles, and one would come twice and another not at all)
  if (page && age < CATALOG_TTL && page * PAGE_SIZE < had.items.length) return had.items;
  if (page && had && had.filling) { // (further down than what has come: the rest is on its way)
    await soon(had.filling, PAGE_WAIT_MS);
    return (ratedLists.get(key) || had).items;
  }
  if (!fresh && age < RATED_TTL && (had.whole || had.filling)) return had.items;
  // (a genre of shows is 20 pages of half a megabyte: whoever waits gets the list of what has come after a
  // moment, the most popular first, and the rest joins it behind. No page has a deadline of its own, as
  // `waiting` would give it: so many late ones at once would count as Cinemeta being down. Four at a time,
  // of the six calls it may have at once: a title somebody opens meanwhile does not stand behind them.)
  const pages = Array(RATED_PAGES).fill(FAILED_PAGE);
  let next = 0;
  let end = RATED_PAGES;
  let done = false;
  const read = async () => {
    while (next < end) {
      const p = next++;
      pages[p] = await sourcePage(ct, "top", genre, p * PAGE_SIZE, waiting && p < 8 && "first", fresh, false).catch(() => FAILED_PAGE);
      if (!pages[p].failed && !pages[p].rawCount) end = Math.min(end, p); // (the genre has no more)
    }
  };
  const list = (filling) => {
    const popular = [...new Map(pages.flatMap((p) => p.items).map((m) => [m.imdbId, m])).values()];
    const whole = pages.slice(0, end).every((p) => !p.failed);
    // (a worse answer does not take the place of the list that is there)
    if (!whole && had && had.items.length > popular.length) return had.items;
    const items = byRating(popular);
    ratedLists.delete(key);
    ratedLists.set(key, { at: Date.now(), items, whole, filling });
    if (ratedLists.size > 12) ratedLists.delete(ratedLists.keys().next().value);
    return items;
  };
  const all = Promise.all([read(), read(), read(), read()]).then(() => { done = true; });
  if (!waiting) await all;
  else {
    await soon(all, RATED_WAIT_MS);
    if (!done && !pages.some((p) => p.items.length)) await soon(all, PAGE_WAIT_MS - RATED_WAIT_MS);
  }
  return done ? list(null) : list(all.then(() => { list(null); }));
};
const soon = (p, ms) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms); })]).finally(() => clearTimeout(t)); };
const ratedCatalog = async (ct, genre, page, waiting, fresh) => {
  const list = await ratedList(ct, genre, page, waiting, fresh);
  const from = page * PAGE_SIZE;
  const items = list.slice(from, from + PAGE_SIZE);
  if (items.length) remember(cacheKey(ct, "rated", genre, from), { at: Date.now(), items, rawCount: items.length }); // (opened: catalogCachedItems)
  const { filling, whole } = ratedLists.get(`${ct}|${genre || ""}`) || {};
  return { items, page, hasMore: list.length > from + PAGE_SIZE || !!filling, ...(!items.length && !whole && { failed: true }) };
};

// One page of one category. `page` is 0-based.
// `fresh`: not a page older than its six hours (media/artahead.js, twice an hour).
// `failed` in the answer: Cinemeta did not give the page, so this is not the end of the list (the apps ask again).
const catalog = async ({ type, category = "trending", genre = null, page = 0, waiting = false, fresh = false }) => {
  const ct = cinemetaType(type);
  page = Math.max(0, page);

  if (category === "new" || category === "top") {
    const out = await (category === "new" ? newCatalog : ratedCatalog)(ct, genre, page, waiting, fresh);
    return { ...out, items: toCards(out.items) };
  }

  const spec = CATALOGS[category] || CATALOGS.trending;
  const entry = await sourcePage(ct, spec.id, genre, page * PAGE_SIZE, waiting, fresh);
  return {
    items: toCards(entry.items),
    page,
    hasMore: isFullPage(entry.rawCount),
    ...(entry.failed && { failed: true }),
  };
};

// ---------- search ----------

const searchShows = async (q, waiting = false) => {
  const results = await fetchJson(
    `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`, searchAsk(waiting)
  );
  const seen = new Set();
  return results
    .slice(0, 12)
    .map((r) => showItem(r.show))
    .filter((s) => {
      if (!s.poster) return false;
      const k = normalize(s.title);
      if (seen.has(k)) return false; // TVMaze lists US/UK versions separately
      seen.add(k);
      return true;
    })
    .slice(0, 10);
};

const searchMoviesWiki = async (q) => {
  const search = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=10` +
      `&srsearch=${encodeURIComponent(q + " film")}`
  );
  const hits = (search.query?.search || []).slice(0, 8);
  const out = [];
  const batch = 4;
  for (let i = 0; i < hits.length; i += batch) {
    const chunk = await Promise.all(
      hits.slice(i, i + batch).map(async (h) => {
        try {
          const page = await fetchJson(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(h.title.replace(/ /g, "_"))}`
          );
          const lead = (page.extract || "").slice(0, 260);
          if (!/\bfilm\b|\bmovie\b/i.test(lead)) return null;
          const yearMatch = lead.match(/\b(19|20)\d{2}\b/);
          return {
            type: "movie",
            title: page.title.replace(/\s*\([^)]*film\)$/i, ""),
            year: yearMatch ? parseInt(yearMatch[0], 10) : null,
            poster: page.thumbnail?.source || null,
            synopsis: (page.extract || "").slice(0, 400),
            rating: null,
            genres: [],
          };
        } catch {
          return null;
        }
      })
    );
    out.push(...chunk.filter(Boolean));
  }
  // dedupe by title
  const seen = new Set();
  return out.filter((m) => {
    const k = normalize(m.title);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// Cinemeta (keyless, what Stremio uses) - far better title matching than
// Wikipedia, with posters and IMDb ids baked in.
const searchCinemeta = async (q, type, waiting = false) => {
  const data = await fetchJson(
    `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(q)}.json`, searchAsk(waiting)
  );
  return (data.metas || []).slice(0, 14).map((m) => ({
    type: type === "series" ? "show" : "movie",
    title: m.name,
    year: m.releaseInfo ? parseInt(String(m.releaseInfo).slice(0, 4), 10) : null,
    poster: m.poster || null,
    synopsis: (m.description || "").slice(0, 400),
    rating: m.imdbRating ? parseFloat(m.imdbRating) : null,
    genres: m.genres || [],
    imdbId: /^tt\d+/.test(m.id) ? m.id : null,
  })).filter((m) => m.poster);
};

const searchMoviesTmdb = async (q, waiting = false) => {
  const data = await fetchJson(
    `https://api.themoviedb.org/3/search/movie?api_key=${config.TMDB_KEY}&query=${encodeURIComponent(q)}`, searchAsk(waiting)
  );
  return (data.results || []).slice(0, 12).map((r) => ({
    type: "movie",
    title: r.title,
    year: r.release_date ? parseInt(r.release_date.slice(0, 4), 10) : null,
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
    synopsis: (r.overview || "").slice(0, 400),
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
    genres: [],
  }));
};

// What the live lookup already answered for this query, or null — sync, no
// network. /api/search merges it into its first answer when it is there.
const searchCached = (q) => {
  const hit = searchCache.get(normalize(String(q || "")));
  if (!hit || Date.now() - hit.at >= SEARCH_TTL) return null;
  return { movies: markLibrary(hit.result.movies), shows: markLibrary(hit.result.shows) };
};

// One lookup per query at a time: the search screen's two phases, two
// devices typing the same thing and a retry all share the one request.
const searchInFlight = new Map();
const search = (q, { waiting = false } = {}) => {
  const key = normalize(q);
  const cached = searchCached(q);
  if (cached) return Promise.resolve(cached);
  if (searchInFlight.has(key)) return searchInFlight.get(key);
  const p = searchLive(q, waiting).finally(() => searchInFlight.delete(key));
  searchInFlight.set(key, p);
  return p;
};

const searchLive = async (q, waiting = false) => {
  const key = normalize(q);
  const t0 = Date.now();

  // Cinemeta is the primary source for both (accurate + posters + IMDb ids); fall back
  // to TVMaze / TMDB / Wikipedia only if it returns nothing. An answer made while
  // Cinemeta failed or was slow is not kept for the hour: the next ask tries again,
  // and finds the late answer kept.
  let degraded = false;
  const soft = () => { degraded = true; return []; };
  let [shows, movies] = await Promise.all([
    searchCinemeta(q, "series", waiting).catch(soft),
    searchCinemeta(q, "movie", waiting).catch(soft),
  ]);
  // The fallbacks side by side, and on a budget: the person is looking at "Searching…"
  // the whole time. One that hasn't answered in 4 s answers nothing; when Cinemeta
  // itself failed or was slow, they get what is left of a ~3 s page budget.
  // A fallback that failed or ran out of time is not the same as "there is nothing":
  // that answer is not kept for the hour either (`partial`).
  let partial = false;
  const missed = () => { partial = true; return []; };
  const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(missed()), ms))]);
  const fallbackMs = degraded && waiting ? Math.max(500, 3000 - (Date.now() - t0)) : 4000;
  [shows, movies] = await Promise.all([
    shows.length === 0 ? within(searchShows(q, waiting).catch(missed), fallbackMs) : shows,
    movies.length === 0
      ? within((config.TMDB_KEY ? searchMoviesTmdb(q, waiting) : searchMoviesWiki(q)).catch(missed), fallbackMs)
      : movies,
  ]);

  const result = { movies, shows };
  if (!degraded && !partial) searchCache.set(key, { at: Date.now(), result });
  // (said to callers that keep what they conclude — IMDb id matching must
  // not file "no match" for an answer made while Cinemeta was failing)
  if (degraded) {
    const out = { movies: markLibrary(movies), shows: markLibrary(shows) };
    Object.defineProperty(out, "degraded", { value: true, enumerable: false });
    return out;
  }
  if (searchCache.size > SEARCH_CACHE_MAX) {
    searchCache.delete(searchCache.keys().next().value);
  }
  return { movies: markLibrary(movies), shows: markLibrary(shows) };
};

// Full metadata for a title (backdrop, cast, runtime, a series' episodes) from
// Cinemeta, cached per id in memory and on disk (rows, lib/rowstore.js: the whole of
// it is tens of MB).
// STALE WHILE REVALIDATE: after META_TTL an entry is still the answer, at once,
// while ONE refresh runs in the background, until META_STALE_MAX. One request in
// flight per title (metaInflight); a failed one is remembered (metaFails): 15
// minutes, doubling up to a day.
// What only asks IF a title is known, or how old the answer is, uses metaAge and reads nothing.
const META_TTL = 12 * 3600 * 1000;
const META_STALE_MAX = 60 * 24 * 3600 * 1000;
const META_FAIL_MS = 15 * 60 * 1000;
const META_FAIL_MAX_MS = 24 * 3600 * 1000;
const META_V = 4; // bump when the shape of `data` changes, so stale entries refetch (3: originalLanguage, 4: kidsAge)
const metaInflight = new Map(); // key -> Promise<data>
const metaFails = new Map(); // key -> { at, n, error }
const metaStats = { fresh: 0, stale: 0, fetched: 0, joined: 0, failed: 0, refused: 0 };
let metaRev = 0; // moves whenever what is known about a title changed (stamp())
// Bounded: past META_STALE_MAX an entry goes; beyond META_MAX titles the oldest go.
const META_MAX = 6000;
const META_KEEP = 10 * 1048576; // JSON bytes in memory: a few hundred series, or thousands of films
const metaCache = new RowStore("title-metadata", {
  dir: config.CACHE_DIR,
  version: META_V,
  max: META_MAX,
  keepBytes: META_KEEP,
  note: (e) => ({ at: e.at }),
  legacy: { file: path.join(config.CACHE_DIR, "meta.json"), rows: (all) => Object.fromEntries(Object.entries(all).filter(([, e]) => e && e.data && e.v === META_V)) },
});
const pruneMeta = (now = Date.now()) => {
  let n = 0;
  for (const key of [...metaCache.keys()]) {
    const { at = 0 } = metaCache.note(key) || {};
    if (now - at >= META_STALE_MAX) { metaCache.delete(key); n++; }
  }
  return n;
};
try {
  require("../lib/caches").register("title metadata: failures remembered", () => ({ entries: metaFails.size, max: 5000 }));
} catch {}
const failWait = (f) => Math.min(META_FAIL_MAX_MS, META_FAIL_MS * 2 ** Math.max(0, f.n - 1));
const recentlyFailed = (key, now = Date.now()) => {
  const f = metaFails.get(key);
  return !!f && now - f.at < failWait(f);
};

// ---------- age ratings, kept past the meta cache ----------
// The kids gate (lib/kids.js) hides every title whose rating it doesn't know and may
// only read caches; the meta cache drops old entries, so the facts it needs are kept
// here for good:
//   imdbId -> { c, a, v, t, n, y, at }
//   c  the age label the badge shows ("12+", one country's) or null
//   a  the STRICTEST age across the countries we trust: what the kids gate
//      reads; `c` is only its fallback
//   v  CERT_V: an entry without it is asked about again in the background
//   t  "movie"/"show", n the normalized title, y the year
// An entry with no strict age is asked again after a week.
const certStore = new JsonStore(path.join(config.CACHE_DIR, "certificates.json"), {});
const CERT_RETRY = 7 * 24 * 3600 * 1000;
const CERT_V = 2; // 2: `a`, the strictest age
let certRev = 0; // moves when a rating is learnt or changes (stamp())
const isAge = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const noteCertificate = (data, { save = true } = {}) => {
  if (!data || !/^tt\d{4,12}$/.test(String(data.imdbId || ""))) return;
  const prev = certStore.data[data.imdbId];
  // a failed re-ask never erases a known rating — neither the label nor the age
  const c = data.certificate || (prev && prev.c) || null;
  const a = isAge(data.kidsAge) ? data.kidsAge : prev && isAge(prev.a) ? prev.a : null;
  const entry = {
    c, t: data.type === "show" ? "show" : "movie", n: normalize(String(data.title || "")), y: data.year || null, at: Date.now(), v: CERT_V,
  };
  if (a != null) entry.a = a;
  if (!prev || ["c", "a", "t", "n", "y"].some((f) => (prev[f] ?? null) !== (entry[f] ?? null))) certRev++;
  certStore.data[data.imdbId] = entry;
  if (save) certStore.save();
};
// The age label we hold for this id ("12+", "ALL", "PG"), or null.
const certificateCached = (imdbId) => {
  const hit = certStore.data[imdbId];
  return (hit && hit.c) || null;
};
// The strictest age we hold for this id (a number), or null when it has not
// been worked out yet — the caller then falls back to certificateCached.
const certificateAge = (imdbId) => {
  const hit = certStore.data[imdbId];
  return hit && isAge(hit.a) ? hit.a : null;
};
// What the kids gate should judge an entry by: the strict age when we have
// it, else whatever the label reads as; Infinity when neither says anything.
const entryAge = (hit) => {
  if (hit && isAge(hit.a)) return hit.a;
  const a = hit && hit.c ? kidsLib().ageOf(hit.c) : null;
  return a == null ? Infinity : a;
};
// The same, asked by title: stream sources are looked up by title and year, never by
// id. Type must match; the year too when both sides have one (a year apart is
// tolerated: release dates differ by country). Two titles that tie answer with the
// OLDER rating, so a clash can only hide, never reveal. Answers the strict age (a
// number) when it is known, else the label.
const certificateByTitle = (type, title, year) => {
  const t = type === "series" || type === "show" ? "show" : "movie";
  const n = normalize(String(title || ""));
  if (!n) return null;
  let best = null;
  for (const hit of Object.values(certStore.data)) {
    if (!hit || hit.t !== t || hit.n !== n) continue;
    if (year && hit.y && Math.abs(hit.y - year) > 1) continue;
    if (!hit.c && !isAge(hit.a)) return null;
    if (!best || entryAge(hit) > entryAge(best)) best = hit;
  }
  return best ? (isAge(best.a) ? best.a : best.c) : null;
};
// Is there nothing left to learn about this id for now? An entry of today's
// shape that either has its strict age or was asked about within the week.
const certFresh = (hit) =>
  !!hit && hit.v === CERT_V && (isAge(hit.a) || Date.now() - (hit.at || 0) < CERT_RETRY);
// Look a rating up in the background (a kids list just hid this title for having
// none, or judged it by an entry that predates the strict age). Never awaited by a
// route: a short queue, two at a time, each id at most once a week. Without a TMDB
// key there is nothing to learn.
const certQueue = [];
const certQueued = new Set();
let certRunning = 0;
const pumpCertificates = () => {
  while (certRunning < 2 && certQueue.length) {
    const { type, imdbId } = certQueue.shift();
    certRunning++;
    // (a FRESH meta-cache hit never passes through the fetch path, hence the
    // note here; a stale one is asked again — it is a rating we are after)
    ((metaAge(type, imdbId) ?? Infinity) < META_TTL ? meta(type, imdbId) : fetchMetaOnce(type, imdbId))
      // (a meta-cache hit never passes through the fetch path, hence the note here)
      .then((data) => noteCertificate(data))
      .catch(() => {
        // remembered as "asked", so a dead id isn't retried on every home load
        // — keeping whatever was known about it before
        const prev = certStore.data[imdbId] || {};
        certStore.data[imdbId] = {
          c: prev.c || null, t: prev.t || (type === "series" ? "show" : "movie"), n: prev.n || "", y: prev.y || null,
          at: Date.now(), v: CERT_V, ...(isAge(prev.a) ? { a: prev.a } : {}),
        };
        certStore.save();
      })
      .finally(() => {
        certRunning--;
        certQueued.delete(imdbId);
        pumpCertificates();
      });
  }
};
// `type` may be left out for an id we already hold an entry for.
// `bulk`: the boot-time sweep, which may queue the whole store.
const warmCertificate = (type, imdbId, { bulk = false } = {}) => {
  if (!config.TMDB_KEY || !/^tt\d{4,12}$/.test(String(imdbId || ""))) return false;
  const hit = certStore.data[imdbId];
  if (certFresh(hit)) return false;
  if (!type && !(hit && hit.t)) return false;
  if (certQueued.has(imdbId) || (!bulk && certQueue.length >= 400)) return false;
  certQueued.add(imdbId);
  const kind = type || hit.t;
  certQueue.push({ type: kind === "series" || kind === "show" ? "series" : "movie", imdbId });
  pumpCertificates();
  return true;
};
// Every entry that predates the strict age (or never got one) is asked about again,
// in the background: when a kids profile exists at boot and when one is switched on,
// so the lenient fallback lasts minutes. Returns how many were queued.
const refreshCertificates = () => {
  let n = 0;
  for (const [imdbId, hit] of Object.entries(certStore.data)) {
    if (hit && hit.t && warmCertificate(hit.t, imdbId, { bulk: true })) n++;
  }
  if (n) console.log(`[kids] asking again for the strictest rating of ${n} title(s)`);
  return n;
};

pruneMeta(); // (what is older than any answer: gone at the start)

const metaKey = (type, id) => `${type === "series" || type === "show" ? "series" : "movie"}|${id}`;
const metaUrl = (type, id) => `https://v3-cinemeta.strem.io/meta/${type === "series" || type === "show" ? "series" : "movie"}/${id}.json`;
// The answer for a title: fresh from memory; stale from memory (and one refresh
// started); or the one request in flight for it.
//
// THE ONE CACHE LAYER for title metadata: lib/upstream.js is only its transport
// (timeout, fair share, breaker, retry), called with no cache of its own. A route
// that a person is waiting on passes { waiting: true }: it waits PAGE_WAIT_MS at
// most, and the request goes on and lands HERE for the next ask.
const meta = async (type, id, { waiting = false, now = Date.now() } = {}) => {
  const key = metaKey(type, id);
  const hit = metaCache.get(key);
  if (hit && now - hit.at < META_TTL) { metaStats.fresh++; return hit.data; }
  if (hit && now - hit.at < META_STALE_MAX) {
    metaStats.stale++;
    refreshMeta(type, id);
    return hit.data;
  }
  if (recentlyFailed(key, now)) {
    metaStats.refused++;
    const f = metaFails.get(key);
    throw new Error(`not available (asked ${Math.round((now - f.at) / 1000)} s ago: ${f.error})`);
  }
  const p = fetchMetaOnce(type, id);
  return waiting ? upstream.within(metaUrl(type, id), p, PAGE_WAIT_MS, p.startedAt) : p;
};
// Start (or join) the request for a title. -> Promise<data>
const fetchMetaOnce = (type, id) => {
  const key = metaKey(type, id);
  const running = metaInflight.get(key);
  if (running) { metaStats.joined++; return running; }
  const p = fetchMeta(type, id).then(
    (data) => { metaFails.delete(key); metaStats.fetched++; return data; },
    (e) => {
      // (a breaker that is open, a host whose queue is full: the HOST said nothing about
      // this title, so it is not remembered against it)
      if (e && (e.code === "open" || e.code === "busy")) { metaStats.failed++; throw e; }
      const f = metaFails.get(key);
      metaFails.set(key, { at: Date.now(), n: f ? f.n + 1 : 1, error: String((e && e.message) || e).slice(0, 120) });
      if (metaFails.size > 5000) metaFails.delete(metaFails.keys().next().value);
      metaStats.failed++;
      throw e;
    },
  );
  p.startedAt = Date.now();
  metaInflight.set(key, p);
  const done = () => { if (metaInflight.get(key) === p) metaInflight.delete(key); };
  p.then(done, done);
  return p;
};
// A stale entry's background refresh: one per title, none while a failure is remembered.
const refreshMeta = (type, id) => {
  const key = metaKey(type, id);
  if (metaInflight.has(key) || recentlyFailed(key)) return;
  fetchMetaOnce(type, id).catch(() => {});
};

const fetchMeta = async (type, id) => {
  const cinemetaType = type === "series" || type === "show" ? "series" : "movie";
  const key = `${cinemetaType}|${id}`;

  // (the full answer, never a page deadline: a waiting page races this in
  // meta(); no upstream cache — metaCache is the one)
  // (its rating and language beside its words: a film's by its IMDb id, a series' when its TMDB id is known)
  const kind = cinemetaType === "series" ? "show" : "movie";
  if (kind === "show") await titleindex().openSoon();
  const early = kind === "movie" ? (/^tt\d+$/.test(id) ? id : null) : (titleindex().get(id) || {}).tm;
  const beside = early ? certification.titleFacts(kind, early) : null;
  const raw = await fetchJson(metaUrl(type, id), { negativeMs: 0 });
  const m = raw.meta || {};

  let seasons = null;
  if (cinemetaType === "series") {
    const bySeason = {};
    for (const v of m.videos || []) {
      if (!v.season || v.season < 1) continue; // skip specials (season 0)
      (bySeason[v.season] = bySeason[v.season] || []).push({
        season: v.season,
        episode: v.episode || v.number,
        title: v.name || `Episode ${v.episode}`,
        overview: v.overview || "",
        thumbnail: v.thumbnail || null,
        released: v.released || v.firstAired || null,
      });
    }
    seasons = Object.keys(bySeason)
      .map(Number)
      .sort((a, b) => a - b)
      .map((n) => ({
        number: n,
        episodes: bySeason[n].sort((a, b) => (a.episode || 0) - (b.episode || 0)),
      }));
  }

  const facts = (await beside) || (await certification.titleFacts(kind, m.moviedb_id)) || certification.NOTHING;
  const data = {
    id,
    type: cinemetaType === "series" ? "show" : "movie",
    imdbId: id,
    title: m.name || "",
    year: m.releaseInfo ? parseInt(String(m.releaseInfo).slice(0, 4), 10) : null,
    poster: m.poster || null,
    backdrop: m.background || null,
    logo: m.logo || null,
    synopsis: m.description || "",
    genres: m.genres || [],
    rating: m.imdbRating ? parseFloat(m.imdbRating) : null,
    runtime: m.runtime || null,
    cast: (m.cast || []).slice(0, 6),
    director: Array.isArray(m.director) ? m.director.slice(0, 2).join(", ") : m.director || null,
    seasons,
    episodeCount: seasons ? seasons.reduce((n, s) => n + s.episodes.length, 0) : null,
    // Cinemeta hands back the TMDB id — expose it so per-title features
    // (similar titles) skip their own /find lookup.
    tmdbId: m.moviedb_id || null,
    // YouTube ids, trailers first — the detail page's "Trailer" button.
    trailers: [
      ...new Set(
        [
          ...(m.trailers || []).filter((t) => !t.type || /trailer/i.test(t.type)).map((t) => t.source),
          ...(m.trailerStreams || []).map((t) => t.ytId),
          ...(m.trailers || []).map((t) => t.source),
        ].filter((id) => typeof id === "string" && /^[\w-]{6,20}$/.test(id)),
      ),
    ].slice(0, 3),
    // Cinemeta has neither of these, but it does hand back the TMDB id, so they cost one
    // request (null without a TMDB key): the badge (one country's label); the strictest age
    // across the countries certification.js trusts, the kids gate's number; the language the
    // title was made in, in which the players start a multi-dub file.
    certificate: facts.certificate,
    kidsAge: facts.kidsAge,
    originalLanguage: facts.originalLanguage,
  };

  const had = metaCache.get(key, { keep: false });
  // (a refresh that brought nothing new does not make every answer built
  // from the cache be worked out again)
  if (!had || JSON.stringify(had.data) !== JSON.stringify(data)) metaRev++;
  metaCache.set(key, { at: Date.now(), v: META_V, data });
  noteCertificate(data); // the kids gate's long-lived copy of the rating
  return data;
};

// Whatever meta() already has for this id, or null. Home needs episode counts to
// answer "has this profile finished the show?" without a single blocking fetch, so
// it treats a miss as "don't know", which leaves the title in. A stale entry is
// answered too, and its refresh started in the background.
const metaCached = (type, id, now = Date.now()) => {
  const key = metaKey(type, id);
  const hit = metaCache.get(key);
  if (!hit) return null;
  const age = now - hit.at;
  if (age >= META_STALE_MAX) return null;
  if (age >= META_TTL) refreshMeta(type, id);
  return hit.data;
};
// How old the cached answer for a title is (ms), or null when there is none
// (the library warmer: a title on disk is asked again once a week).
const metaAge = (type, id, now = Date.now()) => {
  const about = metaCache.note(metaKey(type, id));
  return about ? now - about.at : null;
};
const metaRecentlyFailed = (type, id) => recentlyFailed(metaKey(type, id));

// Every title whose metadata is on file, for the search index: [{ key, id, at }].
// No read — metaOnFile(key) reads one, without keeping it in memory.
const metaIndex = () => { const out = []; for (const key of metaCache.keys()) out.push({ key, id: key.slice(key.indexOf("|") + 1), at: (metaCache.note(key) || {}).at || 0 }); return out; };
const metaOnFile = (key) => { const e = metaCache.get(key, { keep: false }); return (e && e.data) || null; };

// Synchronous access to whatever trending data is already cached (in memory or on
// disk), so Home can blend in streamable titles with zero network wait. Null if
// nothing is cached yet.
const trendingCached = () => {
  const movies = cache.data.movies || [];
  const shows = cache.data.shows || [];
  if (!movies.length && !shows.length) return null;
  return { movies: markLibrary([...movies]), shows: markLibrary([...shows]) };
};

// Moves whenever the catalogue cache, the title details or the age ratings
// are written — for whoever keeps something built from them (lib/answermemo.js).
const stamp = () => `${cache.rev}.${metaRev}.${certRev}`;

module.exports = {
  stamp,
  trending, trendingCached, search, meta, metaCached, metaAge, metaRecentlyFailed, catalog, catalogCachedItems, genres, normalize,
  certificateCached, certificateAge, certificateByTitle, warmCertificate, refreshCertificates, noteCertificate,
  searchCached, metaIndex, metaOnFile,
  _internals: { showItem, catalogCache, catalogStore, ratedLists, byRating, metaCache, metaInflight, metaFails, metaStats, fetchMetaOnce, META_TTL, META_STALE_MAX, META_FAIL_MS, setFetchJson: (fn) => { fetchJsonImpl = fn; }, cacheKey, isNewRelease, isFullPage, PAGE_SIZE, NEW_SPAN, certStore, noteCertificate, certFresh, CERT_V },
};
