// media/search.js: what the index is made of. No network, no disk: the engine reads the titles below.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/media/search");

const lib = (id, type, title, year, over = {}) => ({ id, type, title, year, cover: `/img/${id}`, rating: 7, genres: [], synopsis: "", ...over });
const cat = (type, title, year, imdbId, over = {}) => ({ type, title, year, imdbId, poster: `https://p/${imdbId}.jpg`, rating: 7, genres: [], ...over });
const house = (over = {}) => engine._internals._setSources({
  stamp: () => 1, libraryItems: () => [], imdbIdFor: (i) => i.imdbId || null, markLibrary: (list) => list,
  trending: () => null, knownTitles: () => [], knownStamp: () => "", learned: () => "", recTitles: () => [],
  facts: () => [], seenTitles: () => [], seenPeople: () => [], hebrewTitle: () => null,
  liveCached: () => null, live: async () => ({ movies: [], shows: [] }), remember: () => {},
  similarCached: () => null, collectionCached: () => null, canFetchSimilar: () => false, canFetchPeople: () => false, personCached: () => null,
  ...over,
});
const found = async (q) => (await engine.search(q, { localOnly: true, commit: true })).results;

test("a well-known title is found by what it is about, once any list says what that is", async () => {
  // (the list of the 5,000 best known has no synopses; the recommender's titles do, and come after it)
  house({
    knownTitles: () => [cat("movie", "March of the Penguins", 2005, "tt0428803", { k: 1 })],
    recTitles: () => [cat("movie", "March of the Penguins", 2005, "tt0428803", { votes: 900, synopsis: "Emperor penguins cross Antarctica to breed." }), cat("movie", "Encounters at the End", 2007, "tt1093824", { votes: 300, synopsis: "The people who live in Antarctica." })],
  });
  const r = await found("emperor antarctica");
  assert.deepEqual(r.map((x) => x.title), ["March of the Penguins"]);
  assert.equal(r[0].synopsis, "Emperor penguins cross Antarctica to breed.");
});

test("an episode that has no name yet is not found by the words that stand for one", async () => {
  const show = (id, title, names) => lib(id, "show", title, 2024, { seasons: [{ number: 1, episodes: names.map((t, i) => ({ id: `${id}e${i}`, season: 1, episode: i + 1, title: t })) }] });
  house({ libraryItems: () => [show("S1", "Harbour Lights", ["Episode #1.1", "Episode #1.2", "The Lantern"]), show("S2", "Quarry", ["Episode 1", "TBA", "TBD"])], trending: () => ({ movies: [], shows: [cat("show", "Episodes", 2011, "tt1582350")] }) });
  assert.deepEqual((await found("episode")).map((r) => r.title), ["Episodes"], "not every show with a nameless episode");
  assert.deepEqual((await found("episode 1")).filter((r) => r.match.kind === "episode"), []);
  assert.deepEqual(await found("tba"), []);
  assert.deepEqual((await found("the lantern")).map((r) => r.meta), ["S1 E3 · The Lantern"]);
});

test("a title that two lists call by two names is found by either", async () => {
  // (the list of the best known has the American name, the recommender's the one the rest of the world knows)
  house({
    knownTitles: () => [cat("movie", "Harry Potter and the Sorcerer's Stone", 2001, "tt0241527", { k: 1 })],
    recTitles: () => [cat("movie", "Harry Potter and the Philosopher's Stone", 2001, "tt0241527", { votes: 28000 })],
  });
  for (const q of ["harry potter and the philosophers stone", "philosophers stone", "harry potter and the sorcerers stone"])
    assert.deepEqual((await found(q)).map((r) => r.title), ["Harry Potter and the Sorcerer's Stone"], q);
  assert.equal(engine.suggest("harry potter and the ph")[0].imdbId, "tt0241527");
});

test("what a cast list says beside the character is no character", async () => {
  // (TMDB writes "Woody (voice)" for every animated film and "Self" for everybody in a documentary)
  const said = (imdbId, ...roles) => ({ imdbId, cast: roles.map(([name]) => name), roles: roles.map(([name, role]) => ({ name, role })) });
  house({
    trending: () => ({ movies: [cat("movie", "Toy Story", 1995, "tt0114709"), cat("movie", "Our Planet Now", 2020, "tt9900031")], shows: [cat("show", "The Voice", 2011, "tt1839337")] }),
    facts: () => [said("tt0114709", ["Tom Hanks", "Woody (voice)"], ["Tim Allen", "Buzz Lightyear (voice)"]), said("tt9900031", ["Jane Doe", "Self"], ["John Doe", "Self - Host"])],
  });
  assert.deepEqual((await found("voice")).map((r) => r.title), ["The Voice"]);
  assert.deepEqual(await found("self"), []);
  assert.deepEqual((await found("buzz lightyear")).map((r) => r.meta), ["Tim Allen as Buzz Lightyear (voice)"]);
});
