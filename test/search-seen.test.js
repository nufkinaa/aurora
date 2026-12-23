// media/search.js on its real stores: the titles met in earlier searches (cache/search-seen.json; there
// are at most 3,000, and the ones nobody has met for the longest go), and an id learnt after the scan.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const DAY = 24 * 3600 * 1000;
const kept = path.join(H.config.CACHE_DIR, "search-seen.json");
const titles = {};
for (let i = 0; i < 3000; i++) {
  const imdbId = `tt88${String(i).padStart(5, "0")}`;
  titles[imdbId] = { imdbId, type: "movie", title: `Filler ${i}`, year: 2000, poster: "https://p/x.jpg", rating: 6, genres: [], synopsis: "", r: 0, at: Date.now() - (100 + i / 100) * DAY };
}
titles.tt0111161 = { imdbId: "tt0111161", type: "movie", title: "Walnut Harbour", year: 1994, poster: "https://p/old.jpg", rating: 7, genres: [], synopsis: "", r: 0, at: Date.now() - 200 * DAY };
fs.mkdirSync(path.dirname(kept), { recursive: true });
fs.writeFileSync(kept, JSON.stringify({ v: 1, titles, people: {} }));

const search = H.S("media/search");
const discover = H.S("media/discover");

test("a title somebody searches for again stays, whenever it was met first", async (t) => {
  const met = (over = {}) => ({ type: "movie", poster: "https://p/new.jpg", rating: 9, genres: [], synopsis: "", ...over });
  t.mock.method(discover, "search", async () => ({ movies: [met({ imdbId: "tt0099999", title: "Walnut", year: 2025 }), met({ imdbId: "tt0111161", title: "Walnut Harbour", year: 1994 })], shows: [] }));
  await search.search("walnut harbour", { wait: true, commit: true });
  search._internals._reset(); // (the next index)
  const card = (await search.search("walnut harbour", { localOnly: true, commit: true })).results[0];
  assert.ok(card, "it was the oldest of 3,001, and the search that had just found it threw it out");
  assert.equal(card.poster, "https://p/new.jpg", "and it is known as it is today");
  assert.equal((await search.search("filler 2999", { localOnly: true, commit: true })).results.some((r) => r.title === "Filler 2999"), false, "one nobody has met for 130 days went");
});

test("a film whose IMDb id is learnt after the scan is found by all its names from then on", async (t) => {
  const scanner = H.S("media/scanner");
  H.S("media/hetitles")._internals.useMemory({ v: 1, titles: { tt0555555: { he: "נמל האגוזים", at: Date.now() } }, miss: {} });
  scanner.index.movies = [{ id: "L1", type: "movie", title: "Walnut Haven", year: 2020, cover: "/img/L1", genres: [] }];
  scanner.index.version++;
  const found = async () => (await search.search("נמל האגוזים", { localOnly: true, commit: true, noHebrewFallback: true })).results.map((r) => r.title);
  assert.deepEqual(await found(), [], "(nobody knows yet which film it is)");
  H.S("media/imdb").remember("Walnut Haven", "movie", 2020, "tt0555555"); // (librarywarm.js, some seconds after the scan)
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 61 * 1000);
  for (let i = 0; i < 50 && !(await found()).length; i++) await new Promise((r) => setTimeout(r, 20)); // (made in the background)
  assert.deepEqual(await found(), ["Walnut Haven"], "a minute later, though nothing else has changed");
});
