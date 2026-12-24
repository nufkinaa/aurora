// What the home screen suggests to somebody the recommender knows nothing about
// (suggest.js), and the day's catalogue. The candidate pool rotates by the day,
// so the same handful of titles does not come back forever.
//
// It rotates on BREADTH, not depth. Paging deeper does not buy worse titles but
// OLDER ones: Cinemeta's popularity catalogue averages year 2019 on page 0 and 2009
// by page 2, at a flat rating. A steadily advancing offset ends up parked in the
// back catalogue. 19 movie genres + 22 series genres x 3 catalogues is 123 source
// combinations, nearly all of them a fresh page 0; the depth we do use is capped and
// wraps.
const discover = require("./discover");
const scanner = require("./scanner");
const availability = require("./availability");
const identity = require("./identity");
const { watchedIndex, makeIsSeen } = require("./watched");

const DAY_MS = 24 * 3600 * 1000;
const dayIndex = (now) => Math.floor(now / DAY_MS);

// ---------- the candidate pool ----------

// Never page deeper than this: page 2 already averages 2009.
const MAX_PAGE = 2;
const PER_TYPE_DRAWS = 4;
const CATALOG_IDS = ["trending", "recent", "new"]; // (not "top": the best of all time are old)
const DRAW_BATCH = 4;
const POOL_TTL = 6 * 3600 * 1000;
const POOL_AGAIN = 15 * 60 * 1000; // Cinemeta gave only a part: drawn again after this

// Always drawn, every day: the self-refreshing part of the pool. The `new`
// catalogue's page 0 changes as films come out, and popularity page 0 shifts week to
// week, so the rotation below only has to supply variety, not freshness.
const ANCHORS = [
  { type: "movie", category: "new", genre: null, page: 0 },
  { type: "series", category: "new", genre: null, page: 0 },
  { type: "movie", category: "trending", genre: null, page: 0 },
  { type: "series", category: "trending", genre: null, page: 0 },
];

// A contiguous window of the genre list, rotated by the day. Contiguous matters:
// `(day * n + i) % len` with a stride only reaches indices that share a factor with
// the length (4 draws a day never land on 11 of 22 genres), while adjacent windows
// tile the whole ring.
const genreWindow = (list, day, count) => {
  if (!list || !list.length) return [];
  const take = Math.min(count, list.length);
  return Array.from({ length: take }, (_, k) => list[(day * take + k) % list.length]);
};

const sourcePlan = (now, movieGenres, seriesGenres) => {
  const day = dayIndex(now);
  const draws = [...ANCHORS];
  const sides = [
    { type: "movie", genres: genreWindow(movieGenres, day, PER_TYPE_DRAWS) },
    { type: "series", genres: genreWindow(seriesGenres, day, PER_TYPE_DRAWS) },
  ];
  for (const side of sides) {
    side.genres.forEach((genre, i) => {
      draws.push({
        type: side.type,
        category: CATALOG_IDS[(day + i) % CATALOG_IDS.length],
        genre,
        // Wraps rather than advancing, so the offset cycles inside a bounded
        // window instead of marching into the tail forever.
        page: (day + i) % (MAX_PAGE + 1),
      });
    });
  }
  return draws;
};

let pool = { at: 0, day: -1, items: [] };
let warming = null;

// Whatever pool is already in memory: Home is a cache-only read path. An empty pool
// falls back to the trending cache for this one response.
const poolCached = () => pool.items;
// Moves when the pool is refilled (lib/answermemo.js keys on it).
const poolStamp = () => `${pool.day || 0}.${pool.at || 0}.${pool.items.length}`;

// Fill the pool for today. Fire-and-forget from the request path.
const warm = async (now = Date.now()) => {
  if (warming) return warming;
  const day = dayIndex(now);
  if (pool.items.length && pool.day === day && now - pool.at < POOL_TTL) return pool.items;

  warming = (async () => {
    try {
      const [movieGenres, seriesGenres] = await Promise.all([
        discover.genres("movie").catch(() => []),
        discover.genres("series").catch(() => []),
      ]);
      const plan = sourcePlan(now, movieGenres, seriesGenres);
      const items = [];
      const seen = new Set();
      let whole = movieGenres.length > 0 && seriesGenres.length > 0;
      for (let i = 0; i < plan.length; i += DRAW_BATCH) {
        const pages = await Promise.all(
          plan
            .slice(i, i + DRAW_BATCH)
            .map((draw) => discover.catalog(draw).catch(() => ({ items: [], failed: true }))),
        );
        for (const page of pages) {
          if (page.failed) whole = false;
          for (const m of page.items || []) {
            // `inLibrary` titles arrive through the library half already.
            if (!m.imdbId || !m.poster || m.inLibrary || seen.has(m.imdbId)) continue;
            seen.add(m.imdbId);
            items.push({ ...m, cover: m.poster, source: "stream" });
          }
        }
      }
      if (items.length) {
        await availability.warm(items, now).catch(() => {});
        const more = !whole && pool.items.length > items.length;
        pool = { at: whole ? now : now - POOL_TTL + POOL_AGAIN, day, items: more ? pool.items : items };
      }
    } catch {
      // Keep the previous pool; a failed warm must not empty the hero.
    } finally {
      warming = null;
    }
    return pool.items;
  })();
  return warming;
};

const titleKey = (item) => (item.title || "").trim().toLowerCase();

// ---------- taste ----------

// 3 stars is "it was fine", so it moves nothing. Below pushes a genre away.
const RATING_PIVOT = 3;
// Divides by count + this, so a genre resting on one rating is pulled toward
// neutral. Without it a single 5-star obscurity outranks a genre you have liked
// repeatedly.
const SHRINK = 1;
// Finishing something says less than deliberately rating it.
const IMPLICIT_WEIGHT = 0.35;
// Liked categories are a nudge, not a gate: about the size of one 4-star rating, so
// a profile that picked a single category does not get a hero made of nothing else.
const LIKED_PRIOR = 0.4;

// genre -> signed affinity: positive "more of this", negative "less".
//
// The mean, not the sum. Summing hands the whole hero to whichever genre is most
// common in the catalogue: Drama turns up in half of what anyone rates.
const affinityMap = ({ ratings = {}, likedGenres = [], catalogue, watchedGenres = [] }) => {
  const sum = new Map();
  const count = new Map();
  const add = (genres, weight) => {
    for (const g of genres || []) {
      sum.set(g, (sum.get(g) || 0) + weight);
      count.set(g, (count.get(g) || 0) + 1);
    }
  };

  for (const [key, stars] of Object.entries(ratings)) {
    const item = catalogue.get(key);
    if (item) add(item.genres, Number(stars) - RATING_PIVOT);
  }
  for (const genres of watchedGenres) add(genres, IMPLICIT_WEIGHT);

  const out = new Map();
  for (const [g, total] of sum) out.set(g, total / (count.get(g) + SHRINK));
  for (const g of likedGenres) out.set(g, (out.get(g) || 0) + LIKED_PRIOR);
  return out;
};

// ---------- scoring ----------

const W_TASTE = 3;
const W_RATING = 1;
const W_RECENCY = 1.5;
const W_STREAM = 0.3;
// Years at which the recency term has halved. Short enough that this year's
// titles clearly lead, long enough that a 2019 favourite is still in the running.
const RECENCY_HALF_LIFE = 4;
// Public ratings cluster in a narrow band, so centre them: 6.5 is the middle of
// what the catalogues actually return, and the /2 keeps this from swamping taste.
const RATING_PIVOT_PUBLIC = 6.5;

// Mean over the title's genres, so a title tagged with six genres is not
// automatically a better fit than one tagged with two.
const tasteTerm = (item, affinity) => {
  const genres = item.genres || [];
  if (!genres.length || !affinity.size) return 0;
  let total = 0;
  for (const g of genres) total += affinity.get(g) || 0;
  return total / genres.length;
};

const ratingTerm = (item) =>
  item.rating ? (item.rating - RATING_PIVOT_PUBLIC) / 2 : 0;

// (The year of `now` is worked out once per `now`, not per title: this runs
// for every title of the catalogue and the library on every Home request.)
let yearMemo = { now: NaN, year: 0 };
const yearAt = (now) => {
  if (yearMemo.now !== now) yearMemo = { now, year: new Date(now).getFullYear() };
  return yearMemo.year;
};
const recencyTerm = (item, now) => {
  if (!item.year) return 0;
  const age = Math.max(0, yearAt(now) - item.year);
  return 1 / (1 + age / RECENCY_HALF_LIFE);
};

// Everything except taste: the ranking for a profile with no signal yet AND the pool
// the affinity-blind slots are drawn from. Recency lives here because without it an
// all-time classic outranks anything from this year on every path.
const blindScore = (item, now) =>
  ratingTerm(item) * W_RATING +
  recencyTerm(item, now) * W_RECENCY +
  (item.source === "stream" ? W_STREAM : 0);

const tasteScore = (item, affinity, now) =>
  tasteTerm(item, affinity) * W_TASTE + blindScore(item, now);

// Best score first, each title scored ONCE. The same order as sorting with
// `scoreOf(b) - scoreOf(a)` (the sort is stable), without scoring both sides of
// every comparison: 1,600 titles are about 17,000 comparisons.
const byScoreDesc = (items, scoreOf) =>
  items
    .map((item) => ({ item, s: scoreOf(item) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.item);

// ---------- sampling ----------

const POOL_CAP = 60;
// Slots drawn with taste ignored entirely, so the billboard always carries
// something that was not chosen to agree with you.
const BLIND_SLOTS = 2;
// Caps how many picks may share a primary genre. Two lets a genuine preference
// show without the whole billboard becoming one shelf.
const MAX_PER_GENRE = 2;
// Sampling curve: ~1 is uniform, 2 a hard front bias that brings the same titles
// back every time. This keeps a slight lean toward the better fits.
const FRONT_BIAS = 1.15;

// Draw `n` items across two rankings, honouring the genre cap.
const sample = (tasteRanked, blindRanked, n, random) => {
  const tastePool = [...tasteRanked];
  const blindPool = [...blindRanked];
  const out = [];
  const used = new Set();
  const perGenre = new Map();
  const overflow = [];
  const dominant = (item) => (item.genres || [])[0] || null;

  const draw = (candidates) => {
    while (candidates.length) {
      const idx = Math.min(
        candidates.length - 1,
        Math.floor(random() ** FRONT_BIAS * candidates.length),
      );
      const [item] = candidates.splice(idx, 1);
      const key = titleKey(item);
      if (!key || used.has(key)) continue;
      const genre = dominant(item);
      if (genre && (perGenre.get(genre) || 0) >= MAX_PER_GENRE) {
        overflow.push(item);
        continue;
      }
      used.add(key);
      if (genre) perGenre.set(genre, (perGenre.get(genre) || 0) + 1);
      return item;
    }
    return null;
  };

  const tasteSlots = Math.max(0, n - BLIND_SLOTS);
  for (let i = 0; i < tasteSlots; i++) {
    const item = draw(tastePool);
    if (!item) break;
    out.push(item);
  }
  while (out.length < n) {
    const item = draw(blindPool) || draw(tastePool);
    if (!item) break;
    out.push(item);
  }
  // Short because the genre cap bit harder than the pool could absorb: a thin library
  // with everything tagged Drama. Better a repeated genre than three slots.
  for (const item of overflow) {
    if (out.length >= n) break;
    const key = titleKey(item);
    if (used.has(key)) continue;
    used.add(key);
    out.push(item);
  }
  return out;
};

// ---------- selection ----------

// (the pool is drawn for six hours: a film of it may have been downloaded since)
const isHere = (imdbId) => identity._internals.libraryMaps().byImdb.has(imdbId);

// Everything the billboard could show, from all three sources, deduped by title.
const candidates = ({ local = [], streamAll = [], allow = null, pool: drawn = poolCached() }) => {
  const out = [];
  const seen = new Set();
  for (const item of [...drawn, ...streamAll, ...local]) {
    const key = titleKey(item);
    if (!key || seen.has(key) || !item.cover || (allow && !allow(item))) continue;
    if (item.source === "stream" && isHere(item.imdbId)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};

// Rating keys are library ids for local titles and IMDb ids for streamed ones,
// so anything resolving a profile key has to look up either.
const catalogueOf = (items) => {
  const map = new Map();
  for (const item of items) {
    if (item.id) map.set(item.id, item);
    if (item.imdbId) map.set(item.imdbId, item);
  }
  return map;
};

// Genres of everything the profile has finished, as an implicit taste signal.
const watchedGenresFrom = (watched, catalogue) => {
  const out = [];
  for (const key of [...watched.movies, ...watched.episodes.keys()]) {
    const item = catalogue.get(key) || scanner.findById(key);
    if (item && (item.genres || []).length) out.push(item.genres);
  }
  return out;
};

// Everything shared by the billboard and the Recommended row: who you are, and
// what is worth offering you.
const taste = ({ local, streamAll, ratings, likedGenres, progress, streamItems, watched = watchedIndex({ progress, streamItems }), allow, pool: drawn }) => {
  const all = candidates({ local, streamAll, allow, pool: drawn });
  const catalogue = catalogueOf(all);
  return {
    all,
    catalogue,
    isSeen: makeIsSeen(watched),
    affinity: affinityMap({
      ratings,
      likedGenres,
      catalogue,
      watchedGenres: watchedGenresFrom(watched, catalogue),
    }),
  };
};

// Having rated something means having seen it.
//
// This catches what the watch history cannot: makeIsSeen fails open when it does not
// know how many episodes a show has, so a series finished before its meta was ever
// cached reads as unwatched.
const ratedBy = (ratings) => (item) => !!(ratings[item.id] || ratings[item.imdbId]);

// A film still only in cinemas is a poster you cannot act on.
const playable = (item, now) =>
  item.type === "show" ||
  item.inLibrary ||
  item.source !== "stream" ||
  availability.isReleased(item, now);

// Pick the hero titles. Synchronous and cache-only: nothing here fetches.
const select = ({
  local = [],
  streamAll = [],
  ratings = {},
  likedGenres = [],
  progress = {},
  streamItems = {},
  watched, // (watchedIndex of the two, when the caller has it already)
  allow = null, // (a child: only what it may see is drawn from)
  pool: drawn, // (instead of the day's own)
  count = 8,
  now = Date.now(),
  random = Math.random,
} = {}) => {
  const { all, isSeen, affinity } = taste({
    local,
    streamAll,
    ratings,
    likedGenres,
    progress,
    streamItems,
    watched,
    allow,
    pool: drawn,
  });

  // A film still only in cinemas has no business being the thing the home screen
  // leads with, and neither has one you have already sat through and rated.
  const rated = ratedBy(ratings);
  const eligible = all.filter((item) => !isSeen(item) && !rated(item) && playable(item, now));

  const tasteRanked = byScoreDesc(eligible, (i) => tasteScore(i, affinity, now)).slice(0, POOL_CAP);
  const blindRanked = byScoreDesc(eligible, (i) => blindScore(i, now)).slice(0, POOL_CAP);

  return sample(tasteRanked, blindRanked, count, random);
};

module.exports = {
  poolStamp,
  select,
  warm,
  poolCached,
  _internals: {
    sourcePlan,
    genreWindow,
    affinityMap,
    tasteScore,
    blindScore,
    byScoreDesc,
    sample,
    dayIndex,
    POOL_CAP,
    MAX_PAGE,
    BLIND_SLOTS,
    MAX_PER_GENRE,
  },
};
