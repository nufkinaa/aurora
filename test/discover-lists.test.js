// The lists of the catalogue (media/discover.js): "Popular now" and the pages of Movies and
// Shows, when Cinemeta answers in full, in part, with nothing, or not at all.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const discover = require("../src/media/discover");
const { catalogCache, catalogStore, cacheKey, setFetchJson, trendingStore } = discover._internals;

// Cinemeta: fifty titles a step, the place in the list is the number (films tt1…, series tt2…).
const down = () => { throw new Error("ECONNREFUSED"); };
const cinemeta = (url) => {
  const type = /\/(movie|series)\//.exec(url)[1];
  const skip = Number((/skip=(\d+)/.exec(url) || [0, 0])[1]);
  return { metas: Array.from({ length: 50 }, (_, i) => ({ id: `tt${type === "movie" ? 1 : 2}${String(skip + i).padStart(6, "0")}`, name: `${type} ${skip + i}`, releaseInfo: "2024", released: "2024-05-01T00:00:00.000Z", poster: "https://images.metahub.space/p" })) };
};
let asked = [];
const answer = (fn) => { asked = []; setFetchJson(async (url) => { asked.push(url); return fn(url); }); };
const HOUR = 3600 * 1000;
const older = (ms) => { trendingStore.data.fetchedAt -= ms; };
test.beforeEach(() => {
  catalogCache.clear();
  for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  trendingStore.data = { fetchedAt: 0, movies: [], shows: [] };
});

test("Popular now holds the first two hundred of Cinemeta's list, none left out", async () => {
  answer(cinemeta);
  const { movies, shows } = await discover.trending();
  assert.deepEqual(movies.map((m) => m.title), Array.from({ length: 200 }, (_, i) => `movie ${i}`));
  assert.equal(shows.length, 200);
  assert.ok(![...movies, ...shows].some((m) => "released" in m), "the day of release stays with the pages it came with");
  assert.equal(asked.length, 8);
  // Movies opens with these very pages: not asked for a second time
  assert.equal((await discover.catalog({ type: "movie", page: 1 })).items[0].title, "movie 50");
  assert.equal(asked.length, 8);
});

test("many homes opened at once ask for the list once", async () => {
  answer(cinemeta);
  await Promise.all(Array.from({ length: 30 }, () => discover.trending()));
  assert.equal(asked.length, 8);
});

test("Cinemeta away when the day is over: yesterday's list stays, and is asked for again soon", async () => {
  config.TMDB_KEY = "";
  answer(cinemeta);
  await discover.trending();
  older(25 * HOUR);
  catalogCache.clear();
  for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  // the films do not come at all, of the series one page is missing; TVmaze has a series
  answer((url) => (url.includes("/movie/") || url.includes("skip=150") ? down() : url.includes("tvmaze") ? [{ show: { id: 1, name: "On today", image: { medium: "x" } } }] : cinemeta(url)));
  const got = await discover.trending();
  assert.equal(got.movies.length, 200, "the films of yesterday, not an empty row for a day");
  assert.equal(got.shows.length, 200);
  assert.ok(!asked.some((u) => u.includes("tvmaze")), "a stand-in is for when there is nothing");
  // a quarter of an hour later it is asked again, not a day later
  answer(cinemeta);
  await discover.trending();
  assert.equal(asked.length, 0);
  older(16 * 60 * 1000);
  await discover.trending();
  assert.ok(asked.length > 0);
  older(23 * HOUR);
  asked = [];
  await discover.trending();
  assert.equal(asked.length, 0, "whole again: good for the day");
});

test("an empty answer does not take the place of a page that has titles, in memory either", async () => {
  answer(cinemeta);
  await discover.catalog({ type: "movie" });
  const key = cacheKey("movie", "top", null, 0);
  catalogCache.get(key).at -= 7 * HOUR; // past its six hours
  answer(() => ({ metas: [] }));
  assert.equal((await discover.catalog({ type: "movie" })).items.length, 50, "the old page, the new one behind it");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked.length, 1);
  assert.equal((await discover.catalog({ type: "movie" })).items.length, 50, "still");
});

test("a page Cinemeta did not give is not the end of the list", async () => {
  answer(down);
  assert.deepEqual(await discover.catalog({ type: "movie", waiting: true }), { items: [], page: 0, hasMore: false, failed: true });
});

// "New": this year's titles and last year's, newest first (films a year: 480 and 660, as Cinemeta had them in 2026).
const years = (missing = () => false) => (url) => {
  const [, type, year] = /\/(movie|series)\/year\/genre=(\d+)/.exec(url);
  const skip = Number((/skip=(\d+)/.exec(url) || [0, 0])[1]);
  if (missing(Number(year), skip)) return down();
  const n = Number(year) === new Date().getFullYear() ? 480 : 660;
  return { metas: Array.from({ length: Math.max(0, Math.min(50, n - skip)) }, (_, i) => ({ id: `tt${type === "movie" ? 3 : 4}${year}${String(skip + i).padStart(4, "0")}`, name: `${year} ${skip + i}`, releaseInfo: year, poster: "https://images.metahub.space/p" })) };
};
const browse = async (opts) => {
  const seen = [];
  for (let page = 0; ; page++) {
    const r = await discover.catalog({ type: "movie", category: "new", page, ...opts });
    seen.push(...r.items.map((i) => i.title));
    if (!r.hasMore) return { seen, last: r };
  }
};

test("New: the films of the first months of the year are there too, before last year's", async () => {
  const year = new Date().getFullYear();
  answer(years());
  const { seen } = await browse();
  assert.equal(seen.length, 480 + 660);
  assert.deepEqual([seen[479], seen[480]], [`${year} 479`, `${year - 1} 0`]);
  assert.equal(new Set(seen).size, seen.length);
});

test("New: a page of the year that did not come is not the end of the list", async () => {
  const year = new Date().getFullYear();
  answer(years((y, skip) => y === year - 1 || skip >= 50)); // (only the first page came)
  const { seen, last } = await browse({ waiting: true });
  assert.equal(seen.length, 50);
  assert.equal(last.failed, true, "'The rest couldn't be loaded', with Try again");
  answer(years());
  assert.equal((await browse()).seen.length, 480 + 660);
});

test("a first start in a bad minute: what Home draws its new films from is whole again a quarter of an hour later", async () => {
  config.TMDB_KEY = "";
  const hero = require("../src/media/hero");
  const genres = { catalogs: ["movie", "series"].map((type) => ({ type, id: "top", extra: [{ name: "genre", options: ["Drama"] }] })) };
  const world = (url) => (url.includes("manifest") ? genres : url.includes("/year/") ? years()(url) : cinemeta(url));
  answer((url) => (url.endsWith("/movie/top.json") ? cinemeta(url) : down()));
  const now = Math.floor(Date.now() / 86400000) * 86400000; // (one day's draw: the hours below must not reach the next)
  await hero.warm(now);
  assert.equal(hero.poolCached().length, 50);
  answer(world);
  await hero.warm(now + 5 * 60 * 1000);
  assert.equal(asked.length, 0, "not at every Home");
  await hero.warm(now + 16 * 60 * 1000);
  assert.ok(hero.poolCached().length >= 200, `${hero.poolCached().length} titles`);
  asked = [];
  await hero.warm(now + 5 * 3600 * 1000);
  assert.equal(asked.length, 0, "whole: good for six hours");
  // and a bad minute later on does not take it away
  const { length } = hero.poolCached();
  catalogCache.clear();
  for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  answer((url) => (url.endsWith("/movie/top.json") ? cinemeta(url) : down()));
  await hero.warm(now + 7 * 3600 * 1000);
  assert.equal(hero.poolCached().length, length);
});

test("a first start while Cinemeta is away, without a TMDB key: only cards that can be opened", async () => {
  config.TMDB_KEY = "";
  const show = (id, name, imdb) => ({ show: { id, name, image: { medium: "x" }, externals: { imdb } } });
  answer((url) => {
    if (url.includes("/pageviews/")) return { items: [{ articles: [{ article: "Dune_(2021_film)" }] }] };
    if (url.includes("/page/summary/")) return { title: "Dune (2021 film)", extract: "Dune is a 2021 film." };
    return url.includes("tvmaze") ? [show(1, "Severance", "tt11280740"), show(2, "The Late News", null)] : down();
  });
  const { movies, shows } = await discover.trending();
  assert.deepEqual([...movies, ...shows].map((m) => [m.title, m.imdbId]), [["Severance", "tt11280740"]]);
});

test("a first start while Cinemeta is away: the films TMDB names instead can be opened", async (t) => {
  config.TMDB_KEY = "k";
  t.after(() => { config.TMDB_KEY = ""; });
  const { fetch } = global;
  global.fetch = async (url) => new Response(JSON.stringify(String(url).includes("/movie/31/external_ids") ? { imdb_id: "tt0109830" } : {}));
  t.after(() => { global.fetch = fetch; });
  answer((url) => (url.includes("/trending/movie/") ? { results: [{ id: 31, title: "Forrest Gump", release_date: "1994-07-06", poster_path: "/g.jpg" }] } : down()));
  assert.deepEqual((await discover.trending()).movies.map((m) => [m.title, m.imdbId]), [["Forrest Gump", "tt0109830"]]);
});

test("a search whose words come twice, or in brackets, is answered", async (t) => {
  answer(() => ({ metas: [] }));
  const server = require("express")().use(require("../src/routes/discover")).listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise((r) => server.once("listening", r));
  for (const q of ["q=dune&q=part", "q[]=dune", "q[a]=dune"]) {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/discover/search?${q}`, { signal: AbortSignal.timeout(3000) });
    assert.equal(r.status, 200, q);
  }
});
