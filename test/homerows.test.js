// What Home shows (src/media/homerows.js): at most eight rows, in reading
// order, and a title appears once on the page.
const test = require("node:test");
const assert = require("node:assert/strict");
const { compose, placesFor, genreShelves, MAX_ROWS } = require("../src/media/homerows");

const film = (n, over = {}) => ({ id: null, imdbId: `tt${n}`, title: `Film ${n}`, type: "movie", ...over });
const row = (id, from, count, over = {}) => ({ id, title: id, items: Array.from({ length: count }, (_, i) => film(from + i)), ...over });
const ids = (rows) => rows.map((r) => r.id);
const titles = (r) => r.items.map((i) => i.imdbId);

test("eight rows, in the order they were offered, and the ninth is never even built", () => {
  let built = 0;
  const many = Array.from({ length: 12 }, (_, i) => () => { built++; return row(`r${i}`, i * 100, 6); });
  const out = compose(many);
  assert.deepEqual(ids(out), ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7"]);
  assert.equal(built, MAX_ROWS);
});

test("the first row that shows a title keeps it; a row left too thin goes", () => {
  const out = compose([row("a", 1, 6), row("b", 4, 8), row("c", 1, 9), null, row("d", 100, 3)]);
  assert.deepEqual(ids(out), ["a", "b"]);
  assert.deepEqual(titles(out[1]), ["tt7", "tt8", "tt9", "tt10", "tt11"]);
});

test("one title goes by several names: library id, IMDb id, or only its words", () => {
  const out = compose([
    { id: "a", title: "a", min: 1, items: [{ id: "lib1", imdbId: "tt1", title: "Heat", type: "movie" }] },
    { id: "b", title: "b", min: 1, items: [{ id: "lib1", title: "Heat" }, { imdbId: "tt1", title: "Heat (1995)" }, { id: "x", title: "HEAT", type: "movie" }, film(2)] },
  ]);
  assert.deepEqual(titles(out[1]), ["tt2"]);
  const fargo = compose([
    { id: "a", title: "a", min: 1, items: [{ imdbId: "tt3", title: "Fargo", type: "movie" }] },
    { id: "b", title: "b", min: 1, items: [{ imdbId: "tt4", title: "Fargo", type: "show" }] },
  ]);
  assert.equal(fargo.length, 2, "a film and a series of one name are two titles");
});

test("two films of one name, years apart, are two films", () => {
  const dune = (id, year) => ({ id, title: "Dune", type: "movie", year });
  const out = compose([
    { id: "a", title: "a", min: 1, items: [dune("lib1", 2021)] },
    { id: "b", title: "b", min: 1, items: [dune("lib2", 1984), { imdbId: "tt1", title: "Dune", type: "movie", year: 2020 }, { imdbId: "tt8", title: "Dune", type: "movie" }, film(2)] },
  ]);
  assert.deepEqual(out[1].items.map((i) => i.id || i.imdbId), ["lib2", "tt2"], "a year beside it, or none at all: the one already shown");
});

test("what you are watching is shown as it is, and its show is offered nowhere else", () => {
  const episode = (e) => ({ id: `ep${e}`, showId: "s1", showTitle: "Severance", title: "Severance", type: "show", episode: e });
  const out = compose([
    { id: "continue", title: "c", live: true, items: [episode(4), episode(5)] },
    { id: "popular", title: "p", min: 1, items: [{ imdbId: "tt9", title: "Severance", type: "show" }, film(3)] },
  ]);
  assert.equal(out[0].items.length, 2);
  assert.deepEqual(titles(out[1]), ["tt3"]);
});

test("films nobody can watch yet never lead the page", () => {
  assert.deepEqual(ids(compose([row("upcoming", 1, 5), row("a", 10, 5)])), ["a"]);
  assert.deepEqual(ids(compose([row("a", 10, 5), row("upcoming", 1, 5)])), ["a", "upcoming"]);
});

test("the reason rows take turns by day; what you just finished always has its place", () => {
  const rows = ["recommended", "because-tt1", "because-tt2", "theme-heist", "person-5", "stretch"].map((id) => row(id, 1, 5));
  const p = placesFor(rows, 0);
  assert.equal(p.picked.id, "recommended");
  assert.equal(p.why.id, "because-tt1");
  assert.deepEqual([0, 1, 2, 3].map((d) => placesFor(rows, d).other.id), ["because-tt2", "person-5", "stretch", "because-tt2"]);
  assert.deepEqual(ids(p.themes), ["theme-heist"]);
  assert.deepEqual(placesFor([], 3), { picked: null, why: null, other: null, themes: [] });
});

test("genre shelves: the picked ones first, then the biggest, best rated first", () => {
  const pool = [film(1, { genres: ["Crime"], rating: 7 }), film(2, { genres: ["Crime"], rating: 9 }), film(3, { genres: ["Crime", "Horror"], rating: 8 }), film(4, { genres: ["Comedy", "Horror"], rating: 5 })];
  const out = genreShelves(pool, ["Comedy", "Western"]).map((f) => f());
  assert.deepEqual(out.map((r) => r.title), ["Comedy", "Crime", "Horror"]);
  assert.deepEqual(titles(out[1]), ["tt2", "tt3", "tt1"]);
});

test("a small library (or a child's) still has a row; a full Home does not get it", () => {
  const all = (n) => (n < 3 ? { id: "all", title: "Movies and shows", min: 1, items: row("all", 300, 2).items } : null);
  assert.deepEqual(compose([row("a", 1, 2), all]).map((r) => r.id), ["all"]);
  assert.deepEqual(compose([row("a", 1, 6), row("b", 20, 6), row("c", 40, 6), all]).map((r) => r.id), ["a", "b", "c"]);
});
