// The library ↔ stream identity matcher. STRICTNESS is the contract: a
// duplicate card beats a wrong merge, so every ambiguous case must refuse.
const test = require("node:test");
const assert = require("node:assert");

const identity = require("../src/media/identity");
const { titlesMatch } = identity._internals;

test("exact title, agreeing years, matches", () => {
  assert.ok(titlesMatch("Arrival", 2016, "Arrival", 2016));
  assert.ok(titlesMatch("Arrival", 2016, "arrival", 2017)); // ±1 tolerance
});

test("exact title with a missing year on either side still matches", () => {
  assert.ok(titlesMatch("Arrival", null, "Arrival", 2016));
  assert.ok(titlesMatch("Arrival", 2016, "Arrival", null));
});

test("same title, CONTRADICTING years, refuses — Dune 1984 is not Dune 2021", () => {
  assert.ok(!titlesMatch("Dune", 1984, "Dune", 2021));
});

test("punctuation and case are not load-bearing", () => {
  assert.ok(titlesMatch("Honey Don't!", 2025, "honey dont", 2025));
});

test("prefix match needs BOTH years, within one", () => {
  // folder junk words: "Avatar Movie" is Avatar when the year agrees
  assert.ok(titlesMatch("Avatar Movie", 2009, "Avatar", 2009));
  assert.ok(!titlesMatch("Avatar Movie", null, "Avatar", 2009)); // year missing → refuse
  assert.ok(!titlesMatch("Alien", 1979, "Alien Romulus", 2024)); // years disagree
});

test("prefix without year agreement never merges franchise siblings", () => {
  assert.ok(!titlesMatch("Alien", null, "Alien Resurrection", null));
});

test("empty titles never match anything", () => {
  assert.ok(!titlesMatch("", 2020, "Arrival", 2020));
  assert.ok(!titlesMatch("Arrival", 2020, "  !!  ", 2020));
});

// ---------- findLibraryFor over precomputed maps (the perf-fixed fast path
// must keep byte-identical MATCHING behavior to titlesMatch) ----------
const { libraryMaps } = identity._internals;
const FAKE_LIB = [
  { id: "m1", type: "movie", title: "Arrival", year: 2016 },
  { id: "m2", type: "movie", title: "Avatar Movie", year: 2009 },
  { id: "m3", type: "movie", title: "Dune", year: 1984 },
  { id: "s1", type: "show", title: "Arrival", year: 2016 },
];
const maps = libraryMaps(FAKE_LIB);
const find = (q) => identity.findLibraryFor(q, maps);

test("findLibraryFor: exact title, missing query year, right type", () => {
  assert.equal(find({ type: "movie", title: "arrival" })?.id, "m1");
  assert.equal(find({ type: "series", title: "Arrival" })?.id, "s1");
});

test("findLibraryFor: contradicting years refuse (Dune 1984 ≠ Dune 2021)", () => {
  assert.equal(find({ type: "movie", title: "Dune", year: 2021 }), null);
  assert.equal(find({ type: "movie", title: "Dune", year: 1985 })?.id, "m3");
});

test("findLibraryFor: prefix rule needs BOTH years within one", () => {
  assert.equal(find({ type: "movie", title: "Avatar", year: 2009 })?.id, "m2");
  assert.equal(find({ type: "movie", title: "Avatar" }), null); // no year → no prefix walk
  assert.equal(find({ type: "movie", title: "Avatar", year: 2022 }), null);
});

test("a Hebrew-titled library item never prefix-matches an English query", () => {
  // norm() here is ASCII-only, so a Hebrew title norms to "" — and an empty
  // string prefix-matches everything. The pool must exclude it.
  const heb = libraryMaps([{ id: "heb1", type: "movie", title: "מבצע סבתא", year: 2024 }]);
  assert.equal(identity.findLibraryFor({ type: "movie", title: "Wicked", year: 2024 }, heb), null);
});

test("findLibraryFor: imdbId hit is authoritative", () => {
  const withImdb = { ...maps, byImdb: new Map([["tt2543164", FAKE_LIB[0]]]) };
  assert.equal(
    identity.findLibraryFor({ imdbId: "tt2543164", type: "movie", title: "Wrong Title" }, withImdb)?.id,
    "m1",
  );
});

// ---------- findLibraryPlayable: the FILE a stream identity plays as ----------
// (libraryMaps is already pulled from identity._internals above)
const LIB = [
  { id: "mv1", type: "movie", title: "Arrival", year: 2016 },
  {
    id: "sh1",
    type: "show",
    title: "Farming Life in Another World",
    year: 2023,
    cover: "/img/sh1",
    seasons: [
      { number: 1, episodes: [{ id: "ep101", episode: 1, title: "Pilot" }, { id: "ep102", episode: 2, title: "Two" }] },
    ],
  },
];

test("playable: a movie identity resolves to the movie itself", () => {
  const hit = identity.findLibraryPlayable({ type: "movie", title: "Arrival", year: 2016 }, libraryMaps(LIB));
  assert.equal(hit && hit.id, "mv1");
});

test("playable: season+episode drills down to that episode, shaped like findById's", () => {
  const hit = identity.findLibraryPlayable(
    { type: "series", title: "Farming Life in Another World", year: 2023, season: 1, episode: 2 },
    libraryMaps(LIB),
  );
  assert.equal(hit && hit.id, "ep102");
  assert.equal(hit.showId, "sh1");
  assert.equal(hit.showTitle, "Farming Life in Another World");
  assert.equal(hit.cover, "/img/sh1");
});

test("playable: the player's stream label ('Title · S1 E1') still finds the file", () => {
  // playStream titles a stream item with the episode suffix; the strict
  // prefix rule (years agree) is what resolves that back to the show.
  const hit = identity.findLibraryPlayable(
    { type: "series", title: "Farming Life in Another World · S1 E1", year: 2023, season: 1, episode: 1 },
    libraryMaps(LIB),
  );
  assert.equal(hit && hit.id, "ep101");
});

test("playable: an owned show WITHOUT that episode is not owned — the player wants a file", () => {
  const hit = identity.findLibraryPlayable(
    { type: "series", title: "Farming Life in Another World", year: 2023, season: 1, episode: 9 },
    libraryMaps(LIB),
  );
  assert.equal(hit, null);
});

test("playable: a show identity with no episode named is not a file — null", () => {
  const hit = identity.findLibraryPlayable({ type: "series", title: "Farming Life in Another World", year: 2023 }, libraryMaps(LIB));
  assert.equal(hit, null);
});

test("playable: season 0 (specials) is a real season, not 'no season'", () => {
  const lib = [{ ...LIB[1], seasons: [...LIB[1].seasons, { number: 0, episodes: [{ id: "sp2", episode: 2, title: "OVA" }] }] }];
  const hit = identity.findLibraryPlayable(
    { type: "series", title: "Farming Life in Another World", year: 2023, season: 0, episode: 2 },
    libraryMaps(lib),
  );
  assert.equal(hit && hit.id, "sp2");
});

test("two titles whose IMDb ids are known and differ are never one, whatever their names", () => {
  const imdb = require("../src/media/imdb");
  imdb.remember("The Killer", "movie", 2023, "tt1136617");
  imdb.remember("Up", "movie", 2009, "tt1049413");
  imdb.remember("You", "show", 2018, "tt7335184");
  const lib = libraryMaps([
    { id: "k", type: "movie", title: "The Killer", year: 2023 },
    { id: "u", type: "movie", title: "Up", year: 2009 },
    { id: "y", type: "show", title: "You", year: 2018, seasons: [{ number: 1, episodes: [{ id: "y11", season: 1, episode: 1 }] }] },
    { id: "n", type: "movie", title: "Arrival", year: 2016 }, // (nobody has looked its id up yet)
  ]);
  const at = (q) => (identity.findLibraryFor(q, lib) || { id: null }).id;
  assert.equal(at({ imdbId: "tt3896738", type: "movie", title: "The Killer", year: 2024 }), null, "John Woo's, a year later");
  assert.equal(at({ imdbId: "tt1193138", type: "movie", title: "Up in the Air", year: 2009 }), null);
  assert.equal(identity.findLibraryPlayable({ imdbId: "tt6226232", type: "series", title: "Young Sheldon", year: 2017, season: 1, episode: 1 }, lib), null, "its first episode is not You's");
  assert.equal(at({ imdbId: "tt1136617", type: "movie", title: "The Killer", year: 2023 }), "k");
  assert.equal(at({ type: "movie", title: "The Killer", year: 2023 }), "k", "asked by name alone, as before");
  assert.equal(at({ imdbId: "tmdb:800158", type: "movie", title: "The Killer", year: 2023 }), "k", "another kind of id says nothing");
  assert.equal(at({ imdbId: "tt2543164", type: "movie", title: "Arrival", year: 2016 }), "n");
});
