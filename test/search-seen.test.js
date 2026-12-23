// media/search.js, the titles met in earlier searches (cache/search-seen.json): there are at most
// 3,000, and the ones nobody has met for the longest go.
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
