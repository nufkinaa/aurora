// The age ratings Children mode goes by (media/discover.js certStore): what must not change them,
// and when one that could not be asked for is asked for again.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const upstream = require("../src/lib/upstream");
const discover = require("../src/media/discover");
const newEpisodes = require("../src/media/newEpisodes");
const titleindex = require("../src/media/recs/titleindex");
const { certStore, noteCertificate, metaFails, setFetchJson } = discover._internals;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const real = { fetch: global.fetch, key: config.TMDB_KEY };
test.beforeEach(() => { config.TMDB_KEY = "k"; upstream._internals._reset(); });
test.afterEach(() => { global.fetch = real.fetch; config.TMDB_KEY = real.key; });
const until = async (what) => { for (let i = 0; i < 200 && !what(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(what()); };

test("a film with five stars keeps its age rating when Home asks whether it is a series", async () => {
  const film = "tt0111161";
  noteCertificate({ imdbId: film, type: "movie", title: "The Shawshank Redemption", year: 1994, certificate: "12+", kidsAge: 17 });
  titleindex.put({ id: film, k: "movie", tm: 278, title: "The Shawshank Redemption", poster: "p" });
  // the TV show that happens to have the film's number at TMDB is for the smallest
  const asked = [];
  global.fetch = async (url) => { asked.push(String(url)); return json({ id: 278, original_language: "en", content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-Y" }] } }); };
  setFetchJson(async () => ({})); // (what Cinemeta says of a film asked for as a series)
  await newEpisodes.warm({ ratings: { [film]: 5 }, catalogue: new Map() });
  assert.equal(discover.certificateAge(film), 17, "a child of seven must not get it");
  assert.equal(discover.certificateByTitle("movie", "The Shawshank Redemption", 1994), 17, "and it is still found by its name");
  assert.ok(!asked.some((u) => u.includes("/tv/278")));
});

test("a rating that could not be asked for while Cinemeta was away is asked for an hour later, not a week later", async () => {
  const film = "tt7200001";
  metaFails.clear();
  global.fetch = async () => json({ original_language: "en", release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: "G" }] }] } });
  setFetchJson(async () => { throw new Error("ECONNREFUSED"); });
  assert.equal(discover.warmCertificate("movie", film), true, "a child's Home hides it, and asks");
  await until(() => certStore.data[film]);
  await until(() => !discover.warmCertificate("movie", film));
  certStore.data[film].at -= 61 * 60 * 1000;
  setFetchJson(async () => ({ meta: { name: "For everyone", releaseInfo: "2024" } }));
  assert.equal(discover.warmCertificate("movie", film), true, "asked again");
  await until(() => discover.certificateAge(film) === 0);
});
