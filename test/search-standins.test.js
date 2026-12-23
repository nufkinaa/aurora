// A search Cinemeta has nothing for, or does not answer: TVmaze (series) and TMDB (films) stand in
// (media/discover.js), and what they find has to come to the screen: a card without an IMDb number
// cannot be opened, and media/search.js leaves it out.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const upstream = require("../src/lib/upstream");
const discover = require("../src/media/discover");
const imdb = require("../src/media/imdb");
const engine = require("../src/media/search");

const real = { fetch: global.fetch, key: config.TMDB_KEY };
let keep;
test.beforeEach(() => { config.TMDB_KEY = "k"; keep = setInterval(() => {}, 1000); });
test.afterEach(() => { global.fetch = real.fetch; config.TMDB_KEY = real.key; upstream._internals._reset(); clearInterval(keep); });
const none = () => [];
engine._internals._setSources({
  stamp: () => 1, libraryItems: none, imdbIdFor: () => null, markLibrary: (l) => l, trending: () => null, seenTitles: none, seenPeople: none,
  knownTitles: none, knownStamp: () => "", recTitles: none, facts: none, similarCached: () => null, collectionCached: () => null,
  canFetchSimilar: () => false, canFetchPeople: () => false, remember: () => {},
  liveCached: (q) => discover.searchCached(q), live: (q) => discover.search(q, { waiting: true }),
});
const json = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const world = (cinemeta) => {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes("cinemeta")) return cinemeta();
    if (u.includes("tvmaze")) return json([{ show: { id: 7, name: "Shtisel", premiered: "2013-06-29", image: { medium: "https://static.tvmaze.com/s.jpg" }, externals: { imdb: "tt3069894" } } }]);
    if (u.includes("/search/movie")) return json({ results: [{ id: 902, title: "Shtisel: The Film", release_date: "2024-01-01", poster_path: "/f.jpg" }] });
    if (u.includes("/movie/902/external_ids")) return json({ imdb_id: "tt9020001" });
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  };
};

test("what the stand-ins find is in the answer, when Cinemeta has nothing and when it is away", async () => {
  for (const [q, cinemeta] of [["shtisel", () => json({ metas: [] })], ["shtise", () => { throw new TypeError("fetch failed"); }]]) {
    world(cinemeta);
    const r = await engine.search(q, { wait: true, commit: true });
    assert.deepEqual(r.results.map((x) => x.imdbId).sort(), ["tt3069894", "tt9020001"], q);
  }
});

test("without a TMDB key nobody waits for a source whose films cannot be shown", async () => {
  config.TMDB_KEY = "";
  const asked = [];
  global.fetch = async (url) => {
    const u = String(url);
    asked.push(new URL(u).host);
    if (u.includes("cinemeta")) return json({ metas: [] });
    if (u.includes("tvmaze")) return json([]);
    return new Promise(() => {}); // (Wikipedia, on a slow day)
  };
  assert.deepEqual(await discover.search("zz no such film", { waiting: true }), { movies: [], shows: [] });
  assert.deepEqual([...new Set(asked)], ["v3-cinemeta.strem.io", "api.tvmaze.com"]);
});

test("a film only TMDB knows, on a day TMDB is away: its number is asked for again, not given up for a week", async () => {
  world(() => json({ metas: [] }));
  const up = global.fetch;
  global.fetch = async (url) => { if (String(url).includes("themoviedb")) throw new TypeError("fetch failed"); return up(url); };
  assert.equal(await imdb.resolve("Shtisel: The Film", "movie", 2024), null);
  upstream._internals._reset();
  world(() => json({ metas: [] }));
  assert.equal(await imdb.resolve("Shtisel: The Film", "movie", 2024), "tt9020001");
  // (TVmaze, which has the series, has no say in it)
  let asked = 0;
  global.fetch = async (url) => { asked++; if (String(url).includes("tvmaze")) throw new TypeError("fetch failed"); return json({ metas: [], results: [] }); };
  assert.equal(await imdb.resolve("Our wedding", "movie", null), null);
  const once = asked;
  assert.equal(await imdb.resolve("Our wedding", "movie", null), null);
  assert.equal(asked, once, "a film nobody knows is not asked for after every scan");
});

test("a folder named in Hebrew does not become the first series that came back", async () => {
  world(() => json({ metas: [] }));
  assert.equal(await imdb.resolve("הבורר", "show", null), null);
});
