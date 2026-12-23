// "More like this" on the detail page: ONE row for the website and the TV app
// (/api/discover/similar/:type/:id).
//
// The VIBE ranker (media/vibe.js) builds it, with a TMDB key. Without one, or when
// TMDB cannot be reached, the row comes from the recommender's title index
// (media/recs), and only if that knows nothing from genre overlap over the cached
// trending pool; both cost no network.
//
// The cached row is the same for everyone and keeps more items than it shows, as the
// route re-orders it per profile (recs.personaliseSimilar). Kept a week (a row costs up
// to 40 TMDB calls), keyed by algorithm version. After that week it is sent as it is and
// made again behind it: only the first person ever waits for a row.
const fs = require("fs");
const path = require("path");
const config = require("../config");
const discover = require("./discover");
const { JsonStore } = require("../lib/jsonstore");
const { RowStore } = require("../lib/rowstore");
const lazy = require("../lib/lazy");

// "movie|tt123" -> { items, source, at } and "coll|movie|tt123" -> the franchise and
// maker shelves: some 10 KB each, on disk as rows (lib/rowstore.js).
const OLD_FILE = path.join(config.CACHE_DIR, "similar.json"); // where an older version kept both
const rows = new RowStore("similar", { dir: config.CACHE_DIR, max: 5000, keepBytes: 3 * 1048576, legacy: { file: OLD_FILE, rows: (d) => d.rows } });
// imdbId -> TMDB id, and "movie:603" / "tv:603" -> IMDb id. For good: an id does not change.
const ids = new JsonStore(path.join(config.CACHE_DIR, "tmdb-ids.json"), {});
if (!Object.keys(ids.data).length) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(OLD_FILE, "utf8")).ids || {})) if (v && v.tmdbId) ids.data[k] = v.tmdbId;
    ids.save({ within: 60 * 1000 });
  } catch {}
}
const ROW_TTL = 7 * 24 * 3600 * 1000;
const MISS_TTL = 24 * 3600 * 1000; // an empty answer is retried the next day
// The vibe build FAILED and the genre fallback stood in: a stopgap, tried again soon.
const FAIL_TTL = 30 * 60 * 1000;

const TMDB = "https://api.themoviedb.org/3";
// lib/upstream.js: timeout, fair share, breaker. A person is waiting on this row:
// 2.5 s per call at most, a slower answer kept for the next ask.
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
// The title itself, with everything (tmdbtitle.js).
const title = async (type, imdbId, tmdbHint) => {
  const series = type === "series";
  const tmdbId = tmdbHint || (series ? await tmdbIdFor(imdbId, type) : null);
  if (series && !tmdbId) return null;
  try {
    return await require("./tmdbtitle").full(series ? "tv" : "movie", { imdbId, tmdbId }, { deadlineMs: 2500 });
  } catch (e) {
    if (e && e.status === 404) return null;
    tmdbFailures++;
    throw new Error(`tmdb ${(e && e.status) || (e && e.code) || "error"}`);
  }
};
// TMDB calls that failed (not "not found"): a row built while one did — an
// id lookup dropped, say — is kept FAIL_TTL only, so it is built again soon.
let tmdbFailures = 0;

// imdbId -> TMDB id via /find, movie AND tv aware (availability.js's own
// resolver is movie-only). Cached forever.
const titleindex = lazy(require, "./recs/titleindex");
const tmdbIdFor = async (imdbId, type) => {
  if (ids.data[imdbId]) return ids.data[imdbId];
  const known = titleindex().get(imdbId);
  if (known && known.tm && (known.k === "tv") === (type === "series")) return known.tm;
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

// TMDB recommendations carry no IMDb id, and the client card navigates by it: one
// external_ids pass attaches them (concurrency 8, misses dropped), once per title.
const addImdbIds = async (items, type) => {
  const kind = type === "series" ? "tv" : "movie";
  const out = [];
  const queue = [...items];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const it = queue.shift();
        const key = `${kind}:${it.tmdbId}`;
        const known = ids.data[key] || (titleindex().byTmdb(kind, it.tmdbId) || {}).id;
        if (known) { out.push({ ...it, imdbId: known }); continue; }
        try {
          const ext = await tmdb(`${kind}/${it.tmdbId}/external_ids`);
          if (!ext.imdb_id) continue;
          out.push({ ...it, imdbId: ext.imdb_id });
          ids.data[key] = ext.imdb_id;
          ids.save({ within: 60 * 1000 });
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

// Sync, cache-only read for the recommender: the taste model must NEVER block
// /api/home on network. `type` is "movie" | "series" (the key similar() writes).
const similarCached = (type, imdbId) => {
  const hit = rows.get(`${type}|${imdbId}`);
  return hit && Array.isArray(hit.items) ? hit.items : null;
};

// The row algorithm's version: bump it when the ranker changes, and rows built by an
// older one are rebuilt the next time anyone asks. Every row carries it, genre
// fallbacks included, or an old fallback outlives the upgrade.
const ALGO = 5;
const ROW_KEEP = 24; // stored per row; a response shows the best SHOW_MAX
const SHOW_MAX = 14;
// (a row TMDB had no part in — made before there was a key, say — is asked for again the
// next day, like an empty one)
const fresh = (hit) =>
  !!hit &&
  hit.algo === ALGO &&
  Date.now() - hit.at < (hit.failed ? FAIL_TTL : (hit.items || []).length && (hit.source === "tmdb" || !config.TMDB_KEY) ? ROW_TTL : MISS_TTL);

// One making of a row at a time, whoever asked.
const making = new Map(); // key -> Promise
const once = (key, make) => {
  if (!making.has(key)) making.set(key, make().finally(() => making.delete(key)));
  return making.get(key);
};

const similar = async (type, imdbId, tmdbHint) => {
  const key = `${type}|${imdbId}`;
  const hit = rows.get(key);
  // (one that TMDB answered in part is a row too: it is shown while the whole one is made)
  const sound = !!hit && hit.algo === ALGO && (!hit.failed || hit.source === "tmdb") && hit.items.length > 0;
  const now = fresh(hit) ? null : once(key, () => makeRow(type, imdbId, tmdbHint));
  if (now && !sound) return now;
  if (now) now.catch(() => {});
  return { items: hit.items, source: hit.source };
};
// Shelves that were made go on disk. Where a call to TMDB failed on the way (`before`: their
// number at the start), the ones that were there are worth more, and it is tried again
// after FAIL_TTL.
const keepShelves = (key, out, before) => {
  const failed = tmdbFailures !== before;
  const old = failed && rows.get(key);
  const some = (r) => !!r && !!(r.collection || r.director || r.creator || r.network);
  const row = some(old) ? old : out;
  rows.set(key, { ...row, at: Date.now() - (failed ? (some(row) ? ROW_TTL : MISS_TTL) - FAIL_TTL : 0) });
  return row;
};
const makeRow = async (type, imdbId, tmdbHint) => {
  const key = `${type}|${imdbId}`;
  let result = { items: [], source: "tmdb" };
  const f0 = tmdbFailures;
  let failed = false;
  if (config.TMDB_KEY) {
    const vibe = require("./vibe");
    const v0 = vibe.failures();
    try {
      const tmdbId = tmdbHint || (type === "series" ? await tmdbIdFor(imdbId, type) : null);
      if (tmdbId || type !== "series") {
        result.items = (await vibe.vibeRow(type, tmdbId, imdbId, { limit: ROW_KEEP })).slice(0, ROW_KEEP);
      }
    } catch (err) {
      console.warn(`[similar] vibe row failed for ${key}: ${err.message}`);
      failed = true;
    }
    if (vibe.failures() !== v0) failed = true;
  }
  const old = rows.get(key);
  if (failed && old && old.algo === ALGO && !old.failed && old.items.length) {
    rows.set(key, { ...old, at: Date.now() - ROW_TTL + FAIL_TTL });
    return { items: old.items, source: old.source };
  }
  // No vibe row: what the server's own title index says is alike (keywords, themes,
  // makers, genre) beats a genre match over this week's trending by a distance.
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
// TMDB-only (Cinemeta has neither); without a key both rows are empty. Cached a week
// under "coll|movie|tt…".
const collection = async (type, imdbId, tmdbHint) => {
  if (type === "series") return seriesShelves(imdbId, tmdbHint);
  if (!config.TMDB_KEY) return { collection: null, director: null };
  const key = `coll|movie|${imdbId}`;
  const hit = rows.get(key);
  const some = !!hit && !!(hit.collection || hit.director);
  const now = hit && Date.now() - hit.at < (some ? ROW_TTL : MISS_TTL) ? null : once(key, () => filmShelves(key, imdbId, tmdbHint));
  if (now && !some) return now;
  if (now) now.catch(() => {});
  return { collection: hit.collection || null, director: hit.director || null };
};
const filmShelves = async (key, imdbId, tmdbHint) => {
  const out = { collection: null, director: null };
  const f0 = tmdbFailures;
  try {
    const movie = await title("movie", imdbId, tmdbHint);
    if (movie) {
      const tmdbId = movie.id;
      const coll = movie.belongs_to_collection;
      const franchise = async () => {
        if (!coll || !coll.id) return;
        const parts = (await tmdb(`collection/${coll.id}`)).parts || [];
        const ordered = parts
          .filter((m) => m.release_date) // unreleased entries have no poster worth showing
          .sort((a, b) => a.release_date.localeCompare(b.release_date));
        const items = await addImdbIds(mapItems(ordered, "movie"), "movie");
        if (items.length > 1) out.collection = { id: coll.id, name: coll.name, items }; // (id: media/franchises/tmdb.js)
      };
      const director = ((movie.credits && movie.credits.crew) || []).find((c) => c.job === "Director");
      const theirs = async () => {
        if (!director || !director.id) return;
        const credits = (await tmdb(`person/${director.id}/movie_credits`)).crew || [];
        const seen = new Set();
        const directed = credits
          .filter((m) => m.job === "Director" && m.id !== tmdbId && m.poster_path)
          .filter((m) => (seen.has(m.id) ? false : seen.add(m.id)))
          .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
          .slice(0, 14);
        const items = await addImdbIds(mapItems(directed, "movie"), "movie");
        if (items.length) out.director = { name: director.name, items };
      };
      await Promise.allSettled([franchise(), theirs()]);
    }
  } catch {}
  return keepShelves(key, out, f0);
};

// ---------- series: the creator's other shows, and the network's ----------
// TMDB-only and cached a week, like the film shelves. "Creator" is TMDB's created_by
// (the showrunner credit), whose other series come from their tv credits; the
// network is the first one listed.
const seriesShelves = async (imdbId, tmdbHint) => {
  const empty = { collection: null, director: null, creator: null, network: null };
  if (!config.TMDB_KEY) return empty;
  const key = `coll|series|${imdbId}`;
  const hit = rows.get(key);
  const some = !!hit && !!(hit.creator || hit.network);
  const now = hit && Date.now() - hit.at < (some ? ROW_TTL : MISS_TTL) ? null : once(key, () => makeSeriesShelves(key, imdbId, tmdbHint));
  if (now && !some) return now;
  if (now) now.catch(() => {});
  return { ...empty, creator: hit.creator || null, network: hit.network || null };
};
const makeSeriesShelves = async (key, imdbId, tmdbHint) => {
  const out = { collection: null, director: null, creator: null, network: null };
  const f0 = tmdbFailures;
  try {
    const show = await title("series", imdbId, tmdbHint);
    if (show) {
      const tmdbId = show.id;
      const creator = (show.created_by || [])[0];
      const theirs = async () => {
        if (!creator || !creator.id) return;
        const credits = (await tmdb(`person/${creator.id}/tv_credits`)).crew || [];
        const seen = new Set([tmdbId]);
        const made = credits
          .filter((s) => /creator|executive producer|writer|showrunner/i.test(s.job || "") && s.poster_path)
          .filter((s) => (seen.has(s.id) ? false : seen.add(s.id)))
          .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
          .slice(0, 14);
        const items = await addImdbIds(mapItems(made, "series"), "series");
        if (items.length) out.creator = { name: creator.name, items };
      };
      const network = (show.networks || [])[0];
      const channel = async () => {
        if (!network || !network.id) return;
        const disc = (await tmdb(`discover/tv`, `&with_networks=${network.id}&sort_by=popularity.desc`)).results || [];
        const others = disc.filter((s) => s.id !== tmdbId).slice(0, 16);
        const items = await addImdbIds(mapItems(others, "series"), "series");
        if (items.length) out.network = { name: network.name, items };
      };
      await Promise.allSettled([theirs(), channel()]);
    }
  } catch {}
  const row = keepShelves(key, { creator: out.creator, network: out.network }, f0);
  return { ...out, creator: row.creator || null, network: row.network || null };
};

// The franchise / director shelves already built for a film, or null — sync,
// cache only (search's related tail must not wait on TMDB for these).
const collectionCached = (imdbId) => {
  const hit = rows.get(`coll|movie|${imdbId}`);
  return hit ? { collection: hit.collection || null, director: hit.director || null } : null;
};

// Has this title a row on file (however old)?
const known = (type, imdbId) => rows.has(`${type}|${imdbId}`);

module.exports = { similar, similarCached, collection, title, known, SHOW_MAX, collectionCached, tmdb, addImdbIds, mapItems, _internals: { rows, making, mapItems, genreFallback, tmdbIdFor, fresh, ALGO, FAIL_TTL, ROW_TTL, ROW_KEEP, SHOW_MAX } };
