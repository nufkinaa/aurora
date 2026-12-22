// "More like this": per-title similar/recommended rows for the detail page —
// ONE row for the website and the TV app (both call
// /api/discover/similar/:type/:id; the TV used to build its own from the
// genre catalogue).
// Primary source: the VIBE ranker (media/vibe.js) — TMDB recommendations,
// /similar and a keyword-discover pool, re-ranked on shared keywords, themes,
// makers, genre, era and quality. Needs a TMDB key; without one — or when
// TMDB cannot be reached — the row comes from the recommender's own title
// index (media/recs: item-to-item similarity over everything the server has
// learned), and only if that knows nothing either from genre overlap over the
// cached Discover trending pool. Both fallbacks cost no network.
// The cached row is the same for everyone; the route re-orders it per profile
// (recs.personaliseSimilar), which is why a row keeps more items than it shows. Rows cache for a week (a row costs ~30
// TMDB calls to build), keyed by algorithm version so a better ranker
// replaces old rows as they're next viewed.
const fs = require("fs");
const path = require("path");
const config = require("../config");
const discover = require("./discover");
const { JsonStore } = require("../lib/jsonstore");
const { RowStore } = require("../lib/rowstore");

// "movie|tt123" -> { items, source, at } and "coll|movie|tt123" -> the
// franchise and maker shelves: some 10 KB each, on disk as rows
// (lib/rowstore.js), the last used in memory.
const OLD_FILE = path.join(config.CACHE_DIR, "similar.json"); // both, before 2026-12-22
const rows = new RowStore("similar", { dir: config.CACHE_DIR, max: 5000, keepBytes: 3 * 1048576, legacy: { file: OLD_FILE, rows: (d) => d.rows } });
// imdbId -> TMDB id. For good: an id does not change.
const ids = new JsonStore(path.join(config.CACHE_DIR, "tmdb-ids.json"), {});
if (!Object.keys(ids.data).length) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(OLD_FILE, "utf8")).ids || {})) if (v && v.tmdbId) ids.data[k] = v.tmdbId;
    ids.save({ within: 60 * 1000 });
  } catch {}
}
const ROW_TTL = 7 * 24 * 3600 * 1000;
const MISS_TTL = 24 * 3600 * 1000; // an empty answer is retried the next day
// The vibe build FAILED (TMDB timed out, say) and the genre fallback stood
// in: that is a stopgap, not an answer — try again soon, not next week.
const FAIL_TTL = 30 * 60 * 1000;

const TMDB = "https://api.themoviedb.org/3";
// (lib/upstream.js: timeout, fair share, breaker; a person is waiting on the
// "More like this" row — 2.5 s per call at most, a slower answer kept for
// the next ask; a build that failed is kept FAIL_TTL only, below)
const tmdb = async (pathname, params = "") => {
  try {
    return await require("../lib/upstream").json(`${TMDB}/${pathname}?api_key=${config.TMDB_KEY}${params}`, {
      timeoutMs: 8000, deadlineMs: 2500, ttlMs: 10 * 60 * 1000,
    });
  } catch (e) {
    if (!(e && e.status === 404)) tmdbFailures++;
    throw new Error(`tmdb ${(e && e.status) || (e && e.code) || "error"}`);
  }
};
// TMDB calls that failed (not "not found"): a row built while one did — an
// id lookup dropped, say — is kept FAIL_TTL only, so it is built again soon.
let tmdbFailures = 0;

// imdbId -> TMDB id via /find, movie AND tv aware (availability.js's own
// resolver is movie-only). Cached forever.
const tmdbIdFor = async (imdbId, type) => {
  if (ids.data[imdbId]) return ids.data[imdbId];
  const data = await tmdb(`find/${imdbId}`, "&external_source=imdb_id");
  const found =
    type === "series"
      ? (data.tv_results || [])[0]
      : (data.movie_results || [])[0];
  const tmdbId = found ? found.id : null;
  if (tmdbId) {
    ids.data[imdbId] = tmdbId;
    ids.save({ within: 60 * 1000 });
  }
  return tmdbId;
};

// TMDB result -> the discover-item shape every catalog response uses
// (poster/imdbId filtering happens after external_ids are attached).
const mapItems = (results, type) =>
  (results || [])
    .filter((m) => m.poster_path)
    .slice(0, 18)
    .map((m) => ({
      type: type === "series" ? "show" : "movie",
      title: m.title || m.name || "",
      year:
        parseInt((m.release_date || m.first_air_date || "").slice(0, 4), 10) ||
        null,
      poster: `https://image.tmdb.org/t/p/w342${m.poster_path}`,
      backdrop: m.backdrop_path
        ? `https://image.tmdb.org/t/p/w780${m.backdrop_path}`
        : null,
      synopsis: m.overview || "",
      rating: m.vote_average ? Math.round(m.vote_average * 10) / 10 : null,
      genres: [],
      tmdbId: m.id,
    }));

// TMDB recommendations carry no IMDb id, and the client card navigates by
// IMDb id — one batched external_ids pass attaches them (concurrency 6,
// misses dropped). Paid once per title per week thanks to the row cache.
const addImdbIds = async (items, type) => {
  const kind = type === "series" ? "tv" : "movie";
  const out = [];
  const queue = [...items];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const it = queue.shift();
        try {
          const ext = await tmdb(`${kind}/${it.tmdbId}/external_ids`);
          if (ext.imdb_id) out.push({ ...it, imdbId: ext.imdb_id });
        } catch {}
      }
    }),
  );
  const order = new Map(items.map((it, i) => [it.tmdbId, i]));
  return out.sort((a, b) => order.get(a.tmdbId) - order.get(b.tmdbId));
};

// Keyless fallback: shared genres over the cached trending pool, best-rated
// first. Zero network beyond the meta the detail page fetched anyway.
const genreFallback = async (type, imdbId) => {
  let genres = [];
  try {
    const meta = await discover.meta(
      type === "series" ? "series" : "movie",
      imdbId,
    );
    genres = (meta && meta.genres) || [];
  } catch {}
  const wanted = type === "series" ? "show" : "movie";
  // trendingCached returns {movies, shows} (or null before first warm)
  const trending = discover.trendingCached();
  const pool = trending
    ? [...(trending.movies || []), ...(trending.shows || [])]
    : [];
  const items = pool
    .filter(
      (m) => m.type === wanted && m.imdbId && m.imdbId !== imdbId && m.poster,
    )
    .map((m) => ({
      m,
      shared: (m.genres || []).filter((g) => genres.includes(g)).length,
    }))
    .filter((x) => genres.length === 0 || x.shared > 0)
    .sort(
      (a, b) => b.shared - a.shared || (b.m.rating || 0) - (a.m.rating || 0),
    )
    .slice(0, 16)
    .map((x) => x.m);
  return { items, source: "genre" };
};

// Sync, cache-only read for the recommender: the taste model must NEVER
// block /api/home on network, so it consumes only rows that already exist.
// `type` is "movie" | "series" (the same key similar() writes).
const similarCached = (type, imdbId) => {
  const hit = rows.get(`${type}|${imdbId}`);
  return hit && Array.isArray(hit.items) ? hit.items : null;
};

// Fire-and-forget population for the recommender's anchors: fills the cache
// in the background so the NEXT home render has rows to read. Silent on
// failure — a missing row just means no "because you loved" candidates yet.
// The row algorithm's version. A TMDB row built by an older algorithm is
// stale regardless of age — it gets rebuilt the next time anyone asks.
// v2 = the vibe ranker (media/vibe.js); every row carries the version,
// genre fallbacks included (an old fallback used to outlive the upgrade).
// v5 (2026-10-10): themes + makers in the vibe ranker, 24 items kept for the
// per-profile re-order, the title-index fallback.
const ALGO = 5;
const ROW_KEEP = 24; // stored per row; a response shows the best SHOW_MAX
const SHOW_MAX = 14;
const fresh = (hit) =>
  !!hit &&
  hit.algo === ALGO &&
  Date.now() - hit.at < (hit.failed ? FAIL_TTL : (hit.items || []).length ? ROW_TTL : MISS_TTL);

const warmSimilar = (type, imdbId, tmdbHint) => {
  // an EMPTY cached row (a failed fetch's miss entry) is truthy — length is
  // the real question, or the 24h retry inside similar() is unreachable. A
  // row from an older algorithm counts as missing too.
  const hit = rows.get(`${type}|${imdbId}`);
  if (hit && (hit.items || []).length && fresh(hit)) return;
  similar(type, imdbId, tmdbHint).catch(() => {});
};

const similar = async (type, imdbId, tmdbHint) => {
  const key = `${type}|${imdbId}`;
  const hit = rows.get(key);
  if (fresh(hit)) {
    return { items: hit.items, source: hit.source };
  }

  let result = { items: [], source: "tmdb" };
  const f0 = tmdbFailures;
  let failed = false;
  if (config.TMDB_KEY) {
    try {
      const tmdbId = tmdbHint || (await tmdbIdFor(imdbId, type));
      if (tmdbId) {
        result.items = (await require("./vibe").vibeRow(type, tmdbId, imdbId, { limit: ROW_KEEP })).slice(0, ROW_KEEP);
      }
    } catch (err) {
      console.warn(`[similar] vibe row failed for ${key}: ${err.message}`);
      failed = true;
    }
  }
  // No vibe row (no key, TMDB down, or it knows nothing): what the server's
  // own title index says is alike — keywords, themes, makers, genre — which
  // beats a genre match over this week's trending by a distance.
  if (!result.items.length) {
    try {
      const items = require("./recs").localSimilar(imdbId, { limit: ROW_KEEP });
      if (items.length >= 4) result = { items, source: "index" };
    } catch {}
  }
  // Belt: a fallback failure must degrade to an empty row, never 500 the
  // detail page it decorates.
  if (!result.items.length) {
    try {
      result = await genreFallback(type, imdbId);
    } catch {}
  }

  rows.set(key, {
    items: result.items,
    source: result.source,
    at: Date.now(),
    algo: ALGO,
    ...(failed || tmdbFailures !== f0 ? { failed: true } : {}),
  });
  return result;
};

// ---------- collections: the franchise, and the director's other films ----------
// TMDB-only (Cinemeta has neither); without a key both rows are empty and
// the page shows nothing for them. Cached a week under "coll|movie|tt…".
const collection = async (type, imdbId, tmdbHint) => {
  if (type === "series") return seriesShelves(imdbId, tmdbHint);
  if (!config.TMDB_KEY) return { collection: null, director: null };
  const key = `coll|movie|${imdbId}`;
  const hit = rows.get(key);
  if (hit && Date.now() - hit.at < (hit.collection || hit.director ? ROW_TTL : MISS_TTL)) {
    return { collection: hit.collection || null, director: hit.director || null };
  }
  const out = { collection: null, director: null };
  try {
    const tmdbId = tmdbHint || (await tmdbIdFor(imdbId, "movie"));
    if (tmdbId) {
      const movie = await tmdb(`movie/${tmdbId}`, "&append_to_response=credits");
      const coll = movie.belongs_to_collection;
      if (coll && coll.id) {
        const parts = (await tmdb(`collection/${coll.id}`)).parts || [];
        const ordered = parts
          .filter((m) => m.release_date) // unreleased entries have no poster worth showing
          .sort((a, b) => a.release_date.localeCompare(b.release_date));
        const items = await addImdbIds(mapItems(ordered, "movie"), "movie");
        if (items.length > 1) out.collection = { id: coll.id, name: coll.name, items }; // (id: media/franchises/tmdb.js)
      }
      const director = ((movie.credits && movie.credits.crew) || []).find((c) => c.job === "Director");
      if (director && director.id) {
        const credits = (await tmdb(`person/${director.id}/movie_credits`)).crew || [];
        const seen = new Set();
        const directed = credits
          .filter((m) => m.job === "Director" && m.id !== tmdbId && m.poster_path)
          .filter((m) => (seen.has(m.id) ? false : seen.add(m.id)))
          .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
          .slice(0, 14);
        const items = await addImdbIds(mapItems(directed, "movie"), "movie");
        if (items.length) out.director = { name: director.name, items };
      }
    }
  } catch {}
  rows.set(key, { ...out, at: Date.now() });
  return out;
};

// ---------- series: the creator's other shows, and the network's ----------
// Same TMDB-only, cached-a-week deal as the film shelves. "Creator" is
// TMDB's created_by (the showrunner credit), whose other series come from
// their tv credits; the network is the first one listed, and its shelf is a
// popularity-sorted discover query.
const seriesShelves = async (imdbId, tmdbHint) => {
  const empty = { collection: null, director: null, creator: null, network: null };
  if (!config.TMDB_KEY) return empty;
  const key = `coll|series|${imdbId}`;
  const hit = rows.get(key);
  if (hit && Date.now() - hit.at < (hit.creator || hit.network ? ROW_TTL : MISS_TTL)) {
    return { ...empty, creator: hit.creator || null, network: hit.network || null };
  }
  const out = { ...empty };
  try {
    const tmdbId = tmdbHint || (await tmdbIdFor(imdbId, "series"));
    if (tmdbId) {
      const show = await tmdb(`tv/${tmdbId}`);
      const creator = (show.created_by || [])[0];
      if (creator && creator.id) {
        const credits = (await tmdb(`person/${creator.id}/tv_credits`)).crew || [];
        const seen = new Set([tmdbId]);
        const made = credits
          .filter((s) => /creator|executive producer|writer|showrunner/i.test(s.job || "") && s.poster_path)
          .filter((s) => (seen.has(s.id) ? false : seen.add(s.id)))
          .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
          .slice(0, 14);
        const items = await addImdbIds(mapItems(made, "series"), "series");
        if (items.length) out.creator = { name: creator.name, items };
      }
      const network = (show.networks || [])[0];
      if (network && network.id) {
        const disc = (await tmdb(`discover/tv`, `&with_networks=${network.id}&sort_by=popularity.desc`)).results || [];
        const others = disc.filter((s) => s.id !== tmdbId).slice(0, 16);
        const items = await addImdbIds(mapItems(others, "series"), "series");
        if (items.length) out.network = { name: network.name, items };
      }
    }
  } catch {}
  rows.set(key, { creator: out.creator, network: out.network, at: Date.now() });
  return out;
};

// The franchise / director shelves already built for a film, or null — sync,
// cache only (search's related tail must not wait on TMDB for these).
const collectionCached = (imdbId) => {
  const hit = rows.get(`coll|movie|${imdbId}`);
  return hit ? { collection: hit.collection || null, director: hit.director || null } : null;
};

module.exports = { similar, similarCached, warmSimilar, collection, SHOW_MAX, collectionCached, tmdb, addImdbIds, mapItems, _internals: { mapItems, genreFallback, tmdbIdFor, fresh, ALGO, FAIL_TTL, ROW_TTL, ROW_KEEP, SHOW_MAX } };
