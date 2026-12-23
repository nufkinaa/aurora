// media/search.js and its neighbours: answers that were wrong, each as it happened. No network,
// no disk: the engine reads the titles below.
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/media/search");
const { _setSources } = engine._internals;

const lib = (id, type, title, year, imdbId, over = {}) => ({ id, type, title, year, imdbId, cover: `/img/${id}`, rating: 7, genres: [], synopsis: "", ...over });
const cat = (type, title, year, imdbId, over = {}) => ({ type, title, year, imdbId, poster: `https://p/${imdbId}.jpg`, rating: 7, genres: [], synopsis: "", ...over });
const house = ({ library = [], movies = [], shows = [], facts = [], ...over } = {}) => _setSources({
  stamp: () => 1,
  libraryItems: () => library,
  imdbIdFor: (i) => i.imdbId || null,
  markLibrary: (list) => { for (const m of list) m.inLibrary = (library.find((i) => i.imdbId && i.imdbId === m.imdbId) || { id: null }).id; return list; },
  trending: () => ({ movies, shows }),
  seenTitles: () => [], seenPeople: () => [], knownTitles: () => [], knownStamp: () => "", learned: () => "", recTitles: () => [],
  facts: () => facts,
  hebrewTitle: () => null,
  liveCached: () => null, live: async () => ({ movies: [], shows: [] }),
  similarCached: () => null, collectionCached: () => null, canFetchSimilar: () => false, canFetchPeople: () => false, personCached: () => null,
  remember: () => {},
  ...over,
});
const find = async (q, opts = {}) => (await engine.search(q, { commit: true, ...opts })).results;
const titles = (list) => list.map((x) => x.title);

test("a letter that is one sign of its own is found by the letters people type for it", async () => {
  house({
    library: [lib("L1", "movie", "Æon Flux", 2005, "tt0402022"), lib("L2", "movie", "Blindspotting", 2018, "tt7242142")],
    movies: [cat("movie", "Alien³", 1992, "tt0103644"), cat("movie", "8½", 1963, "tt0056801"), cat("movie", "Naked Gun 33⅓: The Final Insult", 1994, "tt0110622"), cat("movie", "9¾", 2016, "tt5606664"), cat("movie", "Alien", 1979, "tt0078748"), cat("movie", "Three Colors: Blue", 1993, "tt0108394")],
    facts: [{ imdbId: "tt0108394", cast: ["Juliette Binoche"], director: ["Krzysztof Kieślowski"] }],
  });
  const first = async (q) => { const [r] = await find(q); return r && `${r.title} ${r.match.tier}`; };
  assert.equal(await first("aeon flux"), "Æon Flux 1000");
  assert.equal(await first("Æon Flux"), "Æon Flux 1000");
  assert.equal(await first("alien 3"), "Alien³ 1000");
  assert.equal(await first("alien"), "Alien 1000", "and Alien is not Alien³");
  assert.equal(await first("8 1/2"), "8½ 1000");
  assert.equal(await first("naked gun 33 1/3"), "Naked Gun 33⅓: The Final Insult 900");
  assert.equal(await first("9 3/4"), "9¾ 1000");
  assert.equal(await first("krzysztof kieslowski"), "Three Colors: Blue 420");
  assert.deepEqual(engine.suggest("kieslowski").map((s) => s.name), ["Krzysztof Kieślowski"]);
});

test("a title written in Russian or Arabic letters is found by its name, and two of one year are two", async () => {
  house({
    library: [lib("L1", "movie", "Брат", 1997, null), lib("L2", "movie", "Вор", 1997, null), lib("L3", "movie", "كفرناحوم", 2018, null), lib("L4", "movie", "Brother", 1997, null)],
    movies: [cat("movie", "千と千尋の神隠し", 1997, "tt0245429")],
  });
  assert.deepEqual(titles(await find("брат")), ["Брат"]);
  assert.deepEqual(titles(await find("БРА")), ["Брат"]);
  assert.deepEqual(titles(await find("كفرناحوم")), ["كفرناحوم"]);
  assert.deepEqual(titles(await find("千と千尋")), ["千と千尋の神隠し"], "not folded into the Russian film of its year");
  assert.deepEqual(engine.suggest("бра").map((s) => s.title), ["Брат"]);
});

test("two films of one name and one year are two cards", async () => {
  const mine = lib("L1", "movie", "Beast", 2022, "tt13223398");
  const other = cat("movie", "Beast", 2022, "tt15837338");
  house({ library: [mine], movies: [other] });
  assert.deepEqual((await find("beast")).map((x) => x.imdbId), ["tt13223398", "tt15837338"]);
  // the same when only the live catalogue knows the second one
  house({ library: [mine], liveCached: () => ({ movies: [{ ...other }], shows: [] }) });
  assert.deepEqual((await find("beast")).map((x) => x.imdbId), ["tt13223398", "tt15837338"]);
  // (one whose id nobody knows yet is still the library's film)
  house({ library: [{ ...mine, imdbId: null }], movies: [other] });
  assert.deepEqual((await find("beast")).map((x) => x.id), ["L1"]);
});

test("a show that has nothing of the words is not the one an episode was asked of", async () => {
  house({
    library: [lib("L1", "show", "Money Heist (Netflix)", 2017, "tt6468322", { seasons: [{ number: 1, episodes: [{ id: "e2", season: 1, episode: 2, title: "Do" }] }] })],
    liveCached: () => ({ movies: [], shows: [cat("show", "Money Heist", 2017, "tt6468322")] }), // (the catalogue answers loosely, and calls it otherwise)
  });
  assert.equal((await engine.search("walnut harbour s1e2", { commit: true })).episode, undefined);
  assert.equal((await engine.search("money heist s1e2", { commit: true })).episode.play.id, "e2");
});

test("a title that has nothing of the words is no result, though the catalogue answered with it", async () => {
  house({
    library: [lib("L1", "movie", "Avatar Movie", 2009, "tt0499549"), lib("L2", "movie", "Aliens of the Deep", 2005, "tt0417415")],
    liveCached: () => ({ movies: [cat("movie", "Avatar", 2009, "tt0499549"), cat("movie", "Aliens of the Deep", 2005, "tt0417415")], shows: [] }), // (both are James Cameron's)
  });
  assert.deepEqual(titles(await find("james cameron")), []);
  assert.deepEqual(titles(await find("avatar")), ["Avatar Movie"]);
});

test("a film asked for by its name in another language is there, not only the obscure ones called that", async () => {
  // (the catalogue's own answers, their first ones)
  const downfall = cat("movie", "Downfall", 2004, "tt0363163");
  const usher = cat("show", "The Fall of the House of Usher", 2023, "tt15567174");
  const heist = cat("show", "Money Heist", 2017, "tt6468322");
  const guide = cat("movie", "Scouts Guide to the Zombie Apocalypse", 2015, "tt1727776");
  const answers = {
    "der untergang": { movies: [downfall, cat("movie", "Der Untergang der Pamir", 2006, "tt0473716")], shows: [usher] },
    "la casa de papel": { movies: [cat("movie", "Money Heist: The Phenomenon", 2020, "tt12078990"), cat("movie", "La Casa de Papel: O Jogo", 2019, "tt26340796")], shows: [heist] },
    "boxing day": { movies: [cat("movie", "Boxing Day", 2021, "tt13659918")], shows: [usher] },
    "zombie apocalypse": { movies: [downfall, cat("movie", "Zombie Apocalypse", 2011, "tt1876547"), guide], shows: [] },
    "sad war film": { movies: [downfall], shows: [] },
    "wilma harbour": { movies: [downfall, cat("movie", "Wilma Harbour: A Life", 2011, "tt1876000")], shows: [] },
  };
  const asked = [];
  house({
    knownTitles: () => [downfall, usher, heist, guide].map((m, i) => ({ ...m, k: 9 - i })),
    liveCached: (q) => answers[q] || null,
    canFetchPeople: () => true, personFetch: async (name) => { asked.push(name); return null; },
  });
  assert.deepEqual(titles(await find("la casa de papel")), ["Money Heist", "La Casa de Papel: O Jogo"], "the first of the other kind");
  assert.deepEqual(titles(await find("boxing day")), ["Boxing Day"], "the catalogue means that one too");
  assert.deepEqual(titles(await find("der untergang")), ["Downfall", "Der Untergang der Pamir"]);
  assert.deepEqual(titles(await find("zombie apocalypse")), ["Zombie Apocalypse", "Scouts Guide to the Zombie Apocalypse"], "one that people know is called that: nothing is added");
  assert.deepEqual(titles(await find("sad war film")), [], "nothing is called that: a question, not a name");
  assert.deepEqual(titles(await find("der untergang", { allow: (x) => x.imdbId !== "tt0363163" })), ["Der Untergang der Pamir"], "a child's search stays a child's");
  asked.length = 0;
  await find("wilma harbour", { wait: true });
  assert.deepEqual(asked, ["wilma harbour"], "and somebody's name is still asked about");
});

test("the matched letters of a suggestion are marked in Hebrew and in a name typed on a Mac too", () => {
  house({ library: [lib("L1", "movie", "שלום לך", 1999, null), lib("L2", "movie", "Amélie".normalize("NFD"), 2001, null), lib("L3", "movie", "Fast & Furious", 2009, null)] });
  const hl = (q) => engine.suggest(q)[0].hl;
  assert.deepEqual(hl("שלום"), [[0, 4]]);
  assert.deepEqual(hl("ameli"), [[0, 6]], "(seven signs, the accent one of them)");
  assert.deepEqual(hl("fast & fur"), [[0, 4], [7, 10]]);
});

test("a title without a cover of its own is suggested with the poster found for it since", () => {
  const item = lib("L1", "movie", "Walnut Harbour", 2020, "tt0000001", { cover: null });
  house({ library: [item] });
  engine.stats(); // (the index is there before the poster is: identity.js ensureStamped, at the first Home)
  item.cover = "/img/backup/tt0000001";
  assert.equal(engine.suggest("walnut")[0].cover, "/img/backup/tt0000001");
});

test("a library read again while the index was on its way is built behind too, not by the next search", async () => {
  let stamp = 1;
  let reads = 0;
  const library = [lib("L1", "movie", "Blindspotting", 2018, null)];
  house({
    library, stamp: () => stamp,
    libraryItems: () => { reads++; return [...library]; },
    trending: () => {
      if (stamp === 1) { // (the building is past the library: now a scan ends)
        library.push(lib("NEW", "movie", "Walnut Harbour", 2020, null));
        stamp = 2;
        require("../src/media/scanner").events.emit("scanned", { changed: true });
      }
      return { movies: [], shows: [] };
    },
  });
  engine.warm();
  for (let i = 0; i < 60 && reads < 2; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(reads, 2, "read again although nobody has searched");
  assert.deepEqual((await find("walnut harbour")).map((x) => x.id), ["NEW"]);
  assert.equal(reads, 2, "and the search has nothing left to read");
});

test("a Hebrew name with its year: the catalogue is asked for the name as it is written", async () => {
  const asked = [];
  house({ live: async (q) => { asked.push(q); return { movies: [], shows: [] }; } });
  await engine.search("ספיידרמן 2002", { commit: true, wait: true, noHebrewFallback: true });
  assert.deepEqual(asked, ["ספיידרמן 2002", "ספיידרמן"]);
  asked.length = 0;
  await engine.search("her (2013)", { commit: true, wait: true });
  assert.deepEqual(asked, ["her 2013", "her"]);
});

test("a name with a dash is asked of the catalogue as one word too: as it is written, without its year", async () => {
  const asked = [];
  house({ live: async (q) => { asked.push(q); return { movies: q === "walle" ? [cat("movie", "WALL·E", 2008, "tt0910970")] : [], shows: [] }; } });
  const first = async (q) => { asked.length = 0; return titles(await find(q, { wait: true, noHebrewFallback: true })); };
  assert.deepEqual(await first("wall-e 2008"), ["WALL·E"]);
  assert.deepEqual(asked, ["wall e 2008", "wall e", "walle"]);
  await first("ספיידר-מן");
  assert.deepEqual(asked, ["ספיידר מן", "ספיידרמן"], "(its last letter as it stands at the end of a word)");
});

test("two Hebrew searches within the hour are two questions to the catalogue", async () => {
  const discover = require("../src/media/discover");
  const asked = [];
  discover._internals.setFetchJson(async (url) => {
    const q = decodeURIComponent((/search=(.+)\.json/.exec(url) || [])[1] || "");
    if (q && url.includes("/movie/")) asked.push(q);
    return q && url.includes("/movie/") ? { metas: [{ id: `tt${7000000 + q.length}`, name: q, releaseInfo: "2020", poster: "p" }] } : url.includes("tvmaze") ? [] : { metas: [] };
  });
  try {
    const one = async (q) => (await discover.search(q)).movies.map((m) => m.title);
    assert.deepEqual(await one("הסנדק"), ["הסנדק"]);
    assert.deepEqual(await one("גבעת חלפון"), ["גבעת חלפון"]);
    assert.deepEqual(await one("Дурак!"), ["Дурак!"]);
    assert.deepEqual(await one(" дурак"), ["Дурак!"], "(the same words: from memory)");
    assert.equal(asked.length, 3);
    assert.equal(discover.searchCached("מבצע סבתא"), null, "nobody asked for this one");
  } finally {
    discover._internals.setFetchJson(null);
  }
});
