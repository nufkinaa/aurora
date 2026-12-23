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
  assert.deepEqual(await found("one angry men"), [], "nor in the middle of a query");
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

test("the fifth, the tenth, the first: a title's V, X and I are found by the number", async () => {
  house({
    movies: [cat("movie", "Rocky V", 1990), cat("movie", "Rocky", 1976), cat("movie", "Saw X", 2023), cat("movie", "Star Trek V: The Final Frontier", 1989),
      cat("movie", "Star Wars: Episode V - The Empire Strikes Back", 1980), cat("movie", "Star Wars: Episode I - The Phantom Menace", 1999), cat("movie", "Batman v Superman: Dawn of Justice", 2016), cat("movie", "10 Things I Hate About You", 1999)],
    shows: [cat("show", "Star Wars: The Clone Wars", 2008), cat("show", "The X-Files", 1993), cat("show", "The 100", 2014)],
  });
  assert.deepEqual(await found("rocky 5"), ["Rocky V"]);
  assert.deepEqual(await found("saw 10"), ["Saw X"]);
  assert.deepEqual(await found("star trek 5"), ["Star Trek V: The Final Frontier"]);
  // (not a fifth episode of the first show that has Star Wars in its name)
  for (const [q, want] of [["star wars episode 5", "Star Wars: Episode V - The Empire Strikes Back"], ["star wars episode 1", "Star Wars: Episode I - The Phantom Menace"]]) {
    const r = await engine.search(q, { wait: true, commit: true });
    assert.equal(r.results[0].title, want);
    assert.equal(r.episode, undefined);
  }
  assert.equal((await found("rocky v"))[0], "Rocky V");
  assert.deepEqual(await found("batman 5 superman"), [], "a v between two names is no number");
  assert.deepEqual(engine.suggest("The X").map((s) => s.title), ["The X-Files"], "nor is a letter somebody has just typed");
});

test("initials are a word: et, ai, shield", async () => {
  house({ movies: [cat("movie", "E.T. the Extra-Terrestrial", 1982), cat("movie", "A.I. Artificial Intelligence", 2001), cat("movie", "P.S. I Love You", 2007), cat("movie", "Ettore", 1999)], shows: [cat("show", "Marvel's Agents of S.H.I.E.L.D.", 2013), cat("show", "The Shield", 2002)] });
  assert.equal((await found("et"))[0], "E.T. the Extra-Terrestrial");
  assert.equal((await found("e.t."))[0], "E.T. the Extra-Terrestrial");
  assert.equal((await found("e t"))[0], "E.T. the Extra-Terrestrial");
  assert.deepEqual(await found("ai"), ["A.I. Artificial Intelligence"]);
  for (const q of ["ps i love you", "p.s. i love you", "p s i love you", "p.s. i lo"]) assert.deepEqual(await found(q), ["P.S. I Love You"], q);
  assert.deepEqual(await found("agents of shield"), ["Marvel's Agents of S.H.I.E.L.D."]);
});

test("dr who, mister robot, romeo and juliet: a short form is the word it is short for", async () => {
  house({ library: [lib("L1", "show", "Doctor Who", 2005)], movies: [cat("movie", "Dr. Strangelove", 1964), cat("movie", "Dracula", 1992), cat("movie", "Romeo + Juliet", 1996), cat("movie", "Romeo and Juliet", 1968)], shows: [cat("show", "Mr. Robot", 2015)] });
  assert.deepEqual(await found("dr who"), ["Doctor Who"]);
  assert.deepEqual(await found("mister robot"), ["Mr. Robot"]);
  assert.deepEqual(await found("doctor strangelove"), ["Dr. Strangelove"]);
  assert.deepEqual(engine.suggest("doctor").map((s) => s.title), ["Doctor Who", "Dr. Strangelove"], "and is not the start of Dracula");
  assert.deepEqual((await found("romeo and juliet")).sort(), ["Romeo + Juliet", "Romeo and Juliet"]);
  assert.deepEqual((await found("romeo & juliet")).sort(), ["Romeo + Juliet", "Romeo and Juliet"]);
});

test("volume 1, pt 2, versus, saint: the other short forms too, once a word follows them", async () => {
  house({
    library: [lib("L1", "movie", "Kill Bill: Vol. 1", 2003), lib("L2", "movie", "Dune: Part Two", 2024)],
    movies: [cat("movie", "Kramer vs. Kramer", 1979), cat("movie", "Ford v Ferrari", 2019), cat("movie", "St. Elmo's Fire", 1985), cat("movie", "Saint Maud", 2019), cat("movie", "Star Trek V: The Final Frontier", 1989), cat("movie", "V for Vendetta", 2005)],
    shows: [cat("show", "Stranger Things", 2016), cat("show", "V", 2009)],
  });
  for (const [q, want] of [
    ["kill bill volume 1", "Kill Bill: Vol. 1"], ["dune pt 2", "Dune: Part Two"], ["kramer versus kramer", "Kramer vs. Kramer"], ["ford versus ferrari", "Ford v Ferrari"], ["ford vs ferrari", "Ford v Ferrari"],
    ["saint elmos fire", "St. Elmo's Fire"], ["st maud", "Saint Maud"], ["star trek v the final frontier", "Star Trek V: The Final Frontier"],
  ]) assert.deepEqual(await found(q), [want], q);
  assert.equal(engine.suggest("st").some((s) => s.title === "Saint Maud"), false, "st alone is the start of Stranger Things");
  assert.deepEqual((await found("v", { commit: false })).sort(), ["V", "V for Vendetta"]);
});

test("a name with another year: that name first, not what only begins with it", async () => {
  // (Part Two is the household's own: it was taken for the name with one letter wrong, and lifted)
  house({ library: [lib("L1", "movie", "Dune: Part Two", 2024)], movies: [cat("movie", "Dune", 2021), cat("movie", "Dune", 1984), cat("movie", "Dune Drifter", 2010)] });
  const named = async (q, commit) => (await engine.search(q, { wait: true, commit })).results.map((r) => `${r.title} ${r.year}`);
  for (const commit of [true, false]) {
    assert.deepEqual((await named("dune 2019", commit)).slice(0, 2), ["Dune 2021", "Dune 1984"]);
    assert.deepEqual(await named("dune 1984", commit), ["Dune 1984", "Dune 2021"], "the one film was named: nothing near it");
  }
  assert.equal((await named("dnue 2024", true))[0], "Dune: Part Two 2024");
});

test("\"constructor\" is a word like any other", async () => {
  // (the tables of number words were plain objects, and every object has a constructor: "search failed")
  house({ library: [lib("L1", "movie", "The Constructor", 2023)], movies: [cat("movie", "Constructors at Work", 2020)] });
  assert.deepEqual(await found("constructor"), ["The Constructor", "Constructors at Work"]);
  assert.deepEqual(engine.suggest("constructor").map((s) => s.title), ["The Constructor", "Constructors at Work"]);
  assert.equal(require("../src/media/spoken").normalize("play the constructor").q, "the constructor");
});

test("a number of several words is one number: 28 days later, 100 years of solitude, 101 dalmatians", async () => {
  house({
    library: [lib("L1", "show", "One Hundred Years of Solitude", 2024)],
    movies: [cat("movie", "28 Days Later", 2002), cat("movie", "The 39 Steps", 1935), cat("movie", "One Hundred and One Dalmatians", 1961), cat("movie", "101 Dalmatians", 1996), cat("movie", "Nineteen Eighty-Four", 1984), cat("movie", "The Hundred-Foot Journey", 2014)],
    shows: [cat("show", "Twenty Five Twenty One", 2022), cat("show", "20 Minutes", 2013), cat("show", "9-1-1", 2018)],
  });
  for (const [q, want] of [
    ["100 years of solitude", "One Hundred Years of Solitude"], ["a hundred years of solitude", "One Hundred Years of Solitude"],
    ["twenty eight days later", "28 Days Later"], ["the thirty-nine steps", "The 39 Steps"], ["1984", "Nineteen Eighty-Four"],
    ["the 100 foot journey", "The Hundred-Foot Journey"], ["25 21", "Twenty Five Twenty One"], ["twenty minutes", "20 Minutes"], ["nine one one", "9-1-1"],
  ]) assert.deepEqual(await found(q), [want], q);
  for (const q of ["101 dalmatians", "one hundred and one dalmatians"]) assert.deepEqual((await found(q)).sort(), ["101 Dalmatians", "One Hundred and One Dalmatians"], q);
});

test("the name with a number nothing has: the films of that name, not \"No results\"", async () => {
  // (a first film has no number, and most people do not know that the third one is called "Prisoner of Azkaban")
  const potter = [cat("movie", "Harry Potter and the Sorcerer's Stone", 2001), cat("movie", "Harry Potter and the Chamber of Secrets", 2002), cat("movie", "Harry Potter and the Prisoner of Azkaban", 2004)];
  house({ library: [lib("L1", "movie", "Shrek", 2001)], movies: [cat("movie", "Shrek 2", 2004), cat("movie", "Toy Story", 1995), cat("movie", "Toy Story 3", 2010), cat("movie", "Dune", 2021), ...potter] });
  assert.deepEqual(await found("shrek 1"), ["Shrek", "Shrek 2"]);
  assert.deepEqual(engine.suggest("shrek 1").map((s) => s.title), ["Shrek", "Shrek 2"]);
  assert.deepEqual((await found("harry potter 3")).sort(), potter.map((m) => m.title).sort());
  // the one with the number is there: it alone, as ever
  assert.deepEqual(await found("toy story 3"), ["Toy Story 3"]);
  assert.deepEqual(engine.suggest("toy story 3").map((s) => s.title), ["Toy Story 3"]);
  assert.deepEqual(await found("dune 19", { commit: false }), [], "a year half typed is no such number");
});

test("the name and its number: that one before the first film, whatever year they are from", async () => {
  // (a lone 1 or 2 is also how a year begins: "john wick 2" listed John Wick, 2014, before Chapter 2)
  house({ movies: [
    cat("movie", "John Wick", 2014), cat("movie", "John Wick: Chapter 2", 2017), cat("movie", "The Hangover", 2009), cat("movie", "The Hangover Part II", 2011), cat("movie", "Sonic the Hedgehog", 2020), cat("movie", "Sonic the Hedgehog 3", 2024), cat("movie", "Sonic the Hedgehog 2", 2022),
    cat("movie", "Star Wars: Episode IV - A New Hope", 1977), cat("movie", "Star Wars: Episode I - The Phantom Menace", 1999), cat("movie", "The Hunger Games: Mockingjay - Part 1", 2014),
  ], shows: [cat("show", "The 100", 2014)] });
  for (const [q, want] of [["john wick 2", "John Wick: Chapter 2"], ["hangover 2", "The Hangover Part II"], ["sonic 2", "Sonic the Hedgehog 2"], ["star wars 1", "Star Wars: Episode I - The Phantom Menace"]]) {
    assert.equal((await found(q))[0], want, q);
    assert.equal(engine.suggest(q)[0].title, want, q);
  }
  assert.equal(engine.suggest("the 1")[0].title, "The 100", "an article is no name");
  assert.equal((await found("the 3")).includes("The Hangover"), false);
  house({ movies: [cat("movie", "Apollo 13", 1995)], shows: [cat("show", "Episodes", 2011)], seenTitles: () => [cat("movie", "Apollo 1: The Fire", 2017)] });
  assert.deepEqual(await found("episode 10"), [], "nor is what is counted");
  assert.deepEqual(engine.suggest("apollo 1").map((s) => s.title), ["Apollo 13", "Apollo 1: The Fire"], "nor, while it is typed, a title nobody knows");
});

test("an episode asked for by a loosely typed name: the show is there, not \"No results\"", async () => {
  house({ movies: [cat("movie", "Dune", 2021), cat("movie", "The Second Season", 2010)], shows: [cat("show", "House of the Dragon", 2022), cat("show", "Game of Thrones", 2011)] });
  const r = await engine.search("house of dragon s2e1", { wait: true, commit: true });
  assert.equal(r.results[0].title, "House of the Dragon");
  assert.deepEqual([r.episode.season, r.episode.episode], [2, 1]);
  assert.deepEqual(await found("game of throne season 2"), ["Game of Thrones"]);
  assert.deepEqual(await found("dune season 1"), ["Dune"]);
  assert.equal((await engine.search("game of throne season 2", { wait: true, commit: true })).q, "game of throne season 2");
  assert.deepEqual(await found("second season"), ["The Second Season"]);
});
