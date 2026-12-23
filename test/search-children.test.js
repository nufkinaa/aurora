// media/search.js for a profile in Children mode: what it may not see is not named either, and
// does not stand in the way of what it may. No network, no disk.
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/media/search");

const row = (title, year, n, over = {}) => ({ type: "movie", title, year, imdbId: `tt100000${n}`, poster: `https://p/${n}.jpg`, rating: 7, genres: [], synopsis: "", ...over });
const movies = [
  row("Joker", 2019, 1, { genres: ["Crime"] }),
  row("The Conjuring", 2013, 2, { genres: ["Horror"] }),
  row("The Lego Batman Movie", 2017, 3, { genres: ["Animation"], synopsis: "Batman has to save Gotham from the Joker." }),
  row("Coco", 2017, 4, { genres: ["Animation"] }),
];
engine._internals._setSources({
  stamp: () => 1, libraryItems: () => [], imdbIdFor: () => null, markLibrary: (l) => l, trending: () => ({ movies, shows: [] }),
  seenTitles: () => [], seenPeople: () => [], knownTitles: () => [], knownStamp: () => "", learned: () => "", recTitles: () => [], facts: () => [], hebrewTitle: () => null,
  liveCached: () => null, live: async () => ({ movies: [], shows: [] }), similarCached: () => null, collectionCached: () => null,
  canFetchSimilar: () => false, canFetchPeople: () => false, personCached: () => null, remember: () => {},
});
const allow = (item) => !["Joker", "The Conjuring"].includes(item.title); // (lib/kids.js req.kidsAllows)

test("a genre with nothing a child may see is not suggested to it", () => {
  const genres = (q, opts) => engine.suggest(q, opts).filter((s) => s.kind === "genre").map((s) => s.name);
  assert.deepEqual(genres("horr"), ["Horror"]);
  assert.deepEqual(genres("horr", { allow }), []);
  assert.deepEqual(genres("anim", { allow }), ["Animation"]);
});

test("a hidden film of exactly this name does not empty the page of what the words do find", async () => {
  const titles = async (opts) => (await engine.search("joker", { commit: true, ...opts })).results.map((x) => x.title);
  assert.deepEqual(await titles({}), ["Joker"]);
  assert.deepEqual(await titles({ allow }), ["The Lego Batman Movie"]);
});
