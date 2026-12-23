// Matching a library title to an IMDb id. Getting this wrong is quietly
// expensive: a false match pulls the wrong show's episode list and the wrong
// subtitles onto a page, and a missed match silently costs a title its sources.
const { test } = require("node:test");
const assert = require("node:assert");

const imdb = require("../src/media/imdb");
const { norm, keyFor } = imdb._internals;

test("titles normalise past punctuation and spacing", () => {
  assert.equal(norm("Avatar: The Last Airbender"), norm("Avatar The Last Airbender"));
  assert.equal(norm("  How  I  Met   Your Mother "), "how i met your mother");
  assert.equal(norm("Marvel's Daredevil"), "marvel s daredevil");
  assert.equal(norm(null), "");
});

// The ranking rules, as applied by resolve() — pinned here as pure logic so the
// behaviour is checked without hitting the network.
const pick = (pool, title, year) => {
  const want = norm(title);
  const exact = pool.filter((m) => norm(m.title) === want);
  const loose = pool.filter(
    (m) => norm(m.title).startsWith(want) ||
      (year && m.year && Math.abs(m.year - year) <= 1 && want.startsWith(norm(m.title)))
  );
  const ranked = (exact.length ? exact : loose).sort((a, b) => {
    if (!year) return 0;
    return Math.abs((a.year || 0) - year) - Math.abs((b.year || 0) - year);
  });
  const best = ranked[0];
  if (best && (!year || !best.year || Math.abs(best.year - year) <= 1)) return best.imdbId;
  return null;
};

test("an exact title wins", () => {
  const pool = [
    { title: "Avatar", year: 2009, imdbId: "tt0499549" },
    { title: "Avatar: The Last Airbender", year: 2024, imdbId: "tt9018736" },
  ];
  assert.equal(pick(pool, "Avatar", 2009), "tt0499549");
  assert.equal(pick(pool, "Avatar: The Last Airbender", 2024), "tt9018736");
});

test("the year separates remakes with the same title", () => {
  const pool = [
    { title: "The Office", year: 2005, imdbId: "tt0386676" },
    { title: "The Office", year: 2001, imdbId: "tt0290978" },
  ];
  assert.equal(pick(pool, "The Office", 2005), "tt0386676");
  assert.equal(pick(pool, "The Office", 2001), "tt0290978");
});

test("a folder name with extra words still matches, when the year agrees", () => {
  // "Avatar Movie (2009)" is a real folder name in a hand-built library.
  const pool = [{ title: "Avatar", year: 2009, imdbId: "tt0499549" }];
  assert.equal(pick(pool, "Avatar Movie", 2009), "tt0499549");
});

test("extra words do NOT match when the year disagrees", () => {
  const pool = [{ title: "Alien", year: 1979, imdbId: "tt0078748" }];
  assert.equal(pick(pool, "Alien Romulus", 2024), null, "a different film entirely");
});

test("a candidate whose year is far off is refused", () => {
  const pool = [{ title: "Dune", year: 1984, imdbId: "tt0087182" }];
  assert.equal(pick(pool, "Dune", 2021), null);
});

test("a year within one is accepted (release-date drift)", () => {
  const pool = [{ title: "Some Film", year: 2019, imdbId: "tt1" }];
  assert.equal(pick(pool, "Some Film", 2020), "tt1");
});

test("no match returns null rather than a guess", () => {
  const pool = [{ title: "Something Else", year: 2000, imdbId: "tt9" }];
  assert.equal(pick(pool, "Disclosure Day", 2021), null);
});

test("a folder typed without the accents gets the id of its title, not that of another one of the name", async (t) => {
  const discover = require("../src/media/discover");
  const real = discover.search;
  t.after(() => { discover.search = real; });
  const m = (title, year, imdbId) => ({ title, year, imdbId });
  // (as Cinemeta writes them)
  const known = {
    Shogun: { movies: [], shows: [m("Shōgun", 2024, "tt2788316"), m("Shogun", 1980, "tt0080274"), m("Shogunned", 2025, "tt39294234")] },
    "Les Miserables": { shows: [], movies: [m("Les Misérables", 2012, "tt1707386"), m("Les Misérables", 1998, "tt0119683")] },
    "Cafe Society": { shows: [], movies: [m("Café Society", 2016, "tt4513674"), m("Cafe Society", 1995, "tt0112611"), m("Cafe Society", 2016, "tt4871152")] },
    "Aeon Flux": { shows: [], movies: [m("Æon Flux", 2005, "tt0402022")] },
  };
  discover.search = async (q) => known[q];
  assert.equal(await imdb.resolve("Shogun", "show", 2024), "tt2788316");
  assert.equal(await imdb.resolve("Shogun", "show", 1980), "tt0080274");
  assert.equal(await imdb.resolve("Les Miserables", "movie", 2012), "tt1707386");
  assert.equal(await imdb.resolve("Les Miserables", "movie", 1998), "tt0119683");
  assert.equal(await imdb.resolve("Cafe Society", "movie", 2016), "tt4513674", "the one the catalogue puts first");
  assert.equal(await imdb.resolve("Aeon Flux", "movie", 2005), "tt0402022");
  // (kept under the folder's own spelling, as before)
  assert.equal(keyFor("show", "Shōgun", 2024), "show|sh gun|2024");
});

test("resolve rejects an empty title without calling anything", async () => {
  assert.equal(await imdb.resolve("", "movie", 2000), null);
  assert.equal(await imdb.resolve(null, "show", null), null);
});

test("keyFor is the one spelling of a cache key, with and without a year", () => {
  assert.equal(keyFor("show", "Farming Life in Another World", 2023), "show|farming life in another world|2023");
  assert.equal(keyFor("series-ish", "Dune", null), "movie|dune|");
  assert.equal(keyFor("movie", "Don't Look Up!", 2021), keyFor("movie", "dont look up", 2021).replace("dont", "don t"));
});

test("titles in other alphabets are filed under their own names", () => {
  assert.notEqual(keyFor("show", "פאודה", null), keyFor("show", "שטיסל", null));
  assert.notEqual(keyFor("movie", "אבא 2", 2020), keyFor("movie", "אמא 2", 2020));
  assert.notEqual(keyFor("movie", "कल", 2020), keyFor("movie", "काल", 2020)); // (one vowel sign apart)
  // (names with Latin letters keep the keys that are on disk)
  assert.equal(keyFor("movie", "Amélie", 2001), "movie|am lie|2001");
  assert.equal(keyFor("movie", "1917", 2019), "movie|1917|2019");
  // somebody's own video says nothing about the other titles
  imdb.markCustom("החתונה שלנו", "movie", null);
  imdb.remember("ואלס עם באשיר", "movie", null, "tt1185616");
  assert.equal(imdb.cachedIdFor("ואלס עם באשיר", "movie", null), "tt1185616");
  assert.equal(imdb.cachedIdFor("החתונה שלנו", "movie", null), null);
});

test("an own video with a Hebrew name, added before those names had keys of their own, is still never looked up", async (t) => {
  let asked = 0;
  t.mock.method(require("../src/media/discover"), "search", async () => { asked++; return { movies: [{ title: "Some Film", imdbId: "tt0000001" }], shows: [] }; });
  require("../src/media/online").markCustom("movie", "יום הולדת 2");
  assert.equal(await imdb.resolve("יום הולדת 2", "movie", null), null);
  assert.equal(asked, 0);
});
