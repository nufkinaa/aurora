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
const { certStore, noteCertificate, metaCache, metaFails, setFetchJson } = discover._internals;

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

// What Cinemeta really says when it is asked for the series Fight Club (seen on 23 December 2026).
const FIGHT_CLUB = "tt0137523";
const bugsBunny = () => ({ meta: { id: FIGHT_CLUB, type: "series", name: "Looney Tunes Classics", releaseInfo: "1998", moviedb_id: 344331, videos: [{ season: 1, episode: 1, released: new Date().toISOString() }] } });
const world = (film) => {
  global.fetch = async (url) => json(String(url).includes("/tv/344331") ? { id: 344331, content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-Y" }] } }
    : { id: 550, release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: "R" }] }] } });
  const asked = [];
  setFetchJson(async (url) => { asked.push(url); return url.includes("/series/") ? bugsBunny() : { meta: { name: "Fight Club", releaseInfo: "1999", moviedb_id: 550 } }; });
  metaFails.clear();
  metaCache.delete(`series|${film}`);
  metaCache.delete(`movie|${film}`);
  delete certStore.data[film];
  titleindex._internals.useMemory();
  return asked;
};

test("a loved film under whose number Cinemeta has a cartoon too: not asked for as a series, not followed, its age stays", async () => {
  const asked = world(FIGHT_CLUB);
  await discover.meta("movie", FIGHT_CLUB); // (somebody opened its page, and gave it five stars there)
  const follow = { ratings: { [FIGHT_CLUB]: 5 }, catalogue: new Map() };
  await newEpisodes.warm(follow);
  assert.equal(discover.certificateAge(FIGHT_CLUB), 17, "not the cartoon's");
  assert.deepEqual(asked.filter((u) => u.includes("/series/")), []);
  // (its page opened as a series by an old link, or by what an older version left on disk)
  await discover.meta("series", FIGHT_CLUB);
  assert.equal(discover.certificateAge(FIGHT_CLUB), 17);
  assert.equal(discover.certificateByTitle("movie", "Fight Club", 1999), 17);
  assert.deepEqual(newEpisodes.select(follow), [], "no cartoon under Next for you");
});

test("a loved title nobody has looked up yet is left to the recommender; My List says itself what it is", async () => {
  const asked = world(FIGHT_CLUB);
  await newEpisodes.warm({ ratings: { [FIGHT_CLUB]: 5 }, watchlist: [{ stream: true, imdbId: "tt7200011", type: "movie" }], catalogue: new Map() });
  assert.deepEqual(asked, []);
  assert.equal(discover.certificateAge(FIGHT_CLUB), null);
  await newEpisodes.warm({ watchlist: [{ stream: true, imdbId: "tt7200012", type: "show" }], catalogue: new Map() });
  assert.equal(asked.length, 1);
});

test("a film that was taken for a series: its rating can still be learnt, and a wrong one kept from then is put right", async () => {
  world(FIGHT_CLUB);
  // nothing known, and Cinemeta has no such series: that is no answer about the film
  setFetchJson(async (url) => (url.includes("/series/") ? {} : { meta: { name: "Fight Club", releaseInfo: "1999" } }));
  await discover.meta("series", FIGHT_CLUB);
  assert.equal(discover.warmCertificate("movie", FIGHT_CLUB), true, "a child's Home asks for the film, today");
  await until(() => discover.certificateAge(FIGHT_CLUB) === 17);
  // what an older version wrote down: the cartoon's age, or no name at all
  for (const wrong of [{ c: "ALL", a: 0, t: "show", n: "looney tunes classics", y: 1998 }, { c: null, a: 0, t: "show", n: "", y: null }]) {
    metaCache.delete(`movie|${FIGHT_CLUB}`);
    certStore.data[FIGHT_CLUB] = { ...wrong, at: Date.now(), v: discover._internals.CERT_V };
    titleindex.put({ id: FIGHT_CLUB, k: "movie", tm: 550, title: "Fight Club", poster: "p" });
    assert.equal(discover.refreshCertificates() > 0, true);
    assert.equal(discover.certificateAge(FIGHT_CLUB), null, "hidden until it is known");
    await until(() => discover.certificateAge(FIGHT_CLUB) === 17);
  }
});

test("a film Cinemeta does not know has the age TMDB gives it, and keeps it when the ratings are gone over", async () => {
  world(FIGHT_CLUB);
  setFetchJson(async () => ({ meta: { id: FIGHT_CLUB, type: "movie", behaviorHints: {} } }));
  assert.equal(discover.warmCertificate("movie", FIGHT_CLUB), true);
  await until(() => discover.certificateAge(FIGHT_CLUB) === 17);
  discover.refreshCertificates();
  assert.equal(discover.certificateAge(FIGHT_CLUB), 17);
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
