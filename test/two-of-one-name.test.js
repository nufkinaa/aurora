// Two films of one name in one library ("Dune", 1984 and 2021): each has its folder, its own words
// and its own id, and the check that looks for the right film comes to rest.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

const FILMS = {
  tt1160419: { id: 1, title: "Dune", release_date: "2021-09-15", vote_count: 12000, runtime: 155, imdb_id: "tt1160419", overview: "The new one.", genres: [] },
  tt0087182: { id: 2, title: "Dune", release_date: "1984-12-14", vote_count: 3000, runtime: 137, imdb_id: "tt0087182", overview: "The old one.", genres: [] },
};
let H, scanner, online, imdb, warm, downloads, asked = 0, updated = 0;
const film = (name) => { const dir = path.join(H.movies, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${name}.mkv`), "x"); };
const dunes = () => scanner.allItems().filter((i) => i.title === "Dune");

before(() => {
  H = home();
  scanner = H.S("media/scanner"); online = H.S("media/online"); imdb = H.S("media/imdb"); downloads = H.S("media/downloads");
  const discover = H.S("media/discover"), which = H.S("media/whichfilm");
  discover.meta = async (type, id) => ({ title: "Dune", year: Number(FILMS[id].release_date.slice(0, 4)), runtime: `${FILMS[id].runtime} min` });
  which.byImdb = async (id) => { asked++; return FILMS[id]; };
  which.find = async () => null;
  online.events.on("updated", () => updated++);
  warm = H.S("media/librarywarm")._internals;
});

test("a film goes to a folder of its own, also beside one whose folder does not say its year", () => {
  film("Dune (2021)");
  film("Halloween");
  online._internals.store.data["movie|halloween"] = { year: 2018, fetchedAt: Date.now() };
  scanner.scan();
  imdb.remember("Halloween", "movie", null, "tt1502407");
  const at = (job) => path.basename(downloads._internals.destinationFor({ type: "movie", ...job }).dir);
  assert.equal(at({ title: "Dune", year: 1984, imdbId: "tt0087182" }), "Dune (1984)");
  assert.equal(at({ title: "Halloween", year: 1978, imdbId: "tt0077651" }), "Halloween (1978)");
  assert.equal(at({ title: "Halloween", year: 2018, imdbId: "tt1502407" }), "Halloween");
});

test("each has its own words, and the check rests after it", async () => {
  film("Dune (1984)");
  online._internals.store.data["movie|dune"] = { year: 2021, matchedTitle: "Dune", synopsis: "The new one.", genres: [], fetchedAt: Date.now() };
  const pass = async () => {
    scanner.scan();
    for (const d of dunes()) await warm.settle(Object.assign(d, { duration: 60 * (d.year === 1984 ? 136 : 155) }), d.year === 1984 ? "tt0087182" : "tt1160419");
  };
  for (let i = 0; i < 4; i++) await pass();
  assert.deepEqual([asked, updated], [1, 1], "asked once and told once, not on every pass");
  scanner.scan();
  assert.deepEqual(dunes().map((d) => [d.year, d.synopsis]).sort(), [[1984, "The old one."], [2021, "The new one."]]);
});

test("a film taken for another one while TMDB does not answer: asked again with the next scan", async () => {
  const which = H.S("media/whichfilm");
  film("Avatar Movie (2009)");
  scanner.scan();
  const item = Object.assign(scanner.allItems().find((i) => /^Avatar/.test(i.title)), { duration: 99 * 60 });
  FILMS.tt0499549 = { title: "Avatar", release_date: "2009-12-18", runtime: 162, imdb_id: "tt0499549" };
  let up = false;
  which.find = async () => { if (!up) throw new Error("tmdb: 503"); return { ...FILMS.tt0499549, id: 3, title: "Avatar Aang", imdb_id: "tt9900001", runtime: 99, overview: "", genres: [] }; };
  await assert.rejects(warm.settle(item, "tt0499549"));
  up = true;
  assert.equal(await warm.settle(item, "tt0499549"), "tt9900001");
});
