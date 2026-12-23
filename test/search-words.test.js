// media/search.js: how the words of a title are read. Each test is something people type and what
// it gave. No network, no disk: the engine reads the titles below.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/media/search");

const lib = (id, type, title, year, over = {}) => ({ id, type, title, year, cover: `/img/${id}`, rating: 7, genres: [], synopsis: "", ...over });
let next = 0;
const cat = (type, title, year, over = {}) => ({ type, title, year, imdbId: `tt77${String(++next).padStart(5, "0")}`, poster: "https://p/x.jpg", rating: 7, genres: [], synopsis: "", ...over });
const house = ({ library = [], movies = [], shows = [], live = null, ...over } = {}) => engine._internals._setSources({
  stamp: () => 1, libraryItems: () => library, imdbIdFor: (i) => i.imdbId || null,
  markLibrary: (list) => { for (const m of list) m.inLibrary = (library.find((i) => i.imdbId && i.imdbId === m.imdbId) || { id: null }).id; return list; },
  trending: () => ({ movies, shows }), knownTitles: () => [], knownStamp: () => "", learned: () => "", recTitles: () => [],
  facts: () => [], seenTitles: () => [], seenPeople: () => [], hebrewTitle: () => null,
  liveCached: () => null, live: async () => live || { movies: [], shows: [] }, remember: () => {},
  similarCached: () => null, collectionCached: () => null, canFetchSimilar: () => false, canFetchPeople: () => false, personCached: () => null,
  ...over,
});
const found = async (q, opts = {}) => (await engine.search(q, { wait: true, commit: true, ...opts })).results.map((r) => r.title);

test("a number word is that number, not the start of a longer one", async () => {
  house({ movies: ["1917", "12 Angry Men", "100 Days of Solitude", "One Battle After Another", "1 Mile to You", "2012", "24 Hour Party People", "Two Days, One Night"].map((t, i) => cat("movie", t, 2000 + i)), shows: [cat("show", "One Piece", 1999), cat("show", "24", 2001)] });
  assert.deepEqual((await found("one", { commit: false })).sort(), ["1 Mile to You", "One Battle After Another", "One Piece", "Two Days, One Night"]);
  assert.deepEqual(engine.suggest("two").map((s) => s.title), ["Two Days, One Night"]);
  assert.equal((await found("1 piece"))[0], "One Piece");
  house({ movies: [cat("movie", "6 Underground", 2019)], shows: [cat("show", "Vikings", 2013)] });
  assert.deepEqual(engine.suggest("vi").map((s) => s.title), ["Vikings"], "vi is somebody typing Vikings, not a six");
});

test("a number is found as digits and as a word, past ten as well", async () => {
  // (Ocean's Eleven is only in the live catalogue's answer: what does not match the words is not shown)
  house({ movies: [cat("movie", "Fifty Shades of Grey", 2015), cat("movie", "12 Monkeys", 1995), cat("movie", "50 First Dates", 2004)], live: { movies: [cat("movie", "Ocean's Eleven", 2001)], shows: [] } });
  assert.deepEqual(await found("oceans 11"), ["Ocean's Eleven"]);
  assert.deepEqual(await found("50 shades of grey"), ["Fifty Shades of Grey"]);
  assert.deepEqual(await found("twelve monkeys"), ["12 Monkeys"]);
  assert.deepEqual(await found("fifty first dates"), ["50 First Dates"]);
  assert.deepEqual(engine.suggest("oceans 1"), [], "(the catalogue has not been asked)");
  house({ library: [lib("L1", "movie", "Ocean's Twelve", 2004)] });
  assert.deepEqual(engine.suggest("oceans 1").map((s) => s.title), ["Ocean's Twelve"], "while the number is typed");
});
