// What a person keeps, when the library or somebody's name moves under it: the names, the
// watched marks, My List and the stars, on the server's own modules (test/support/home.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");

const H = require("./support/home")();
const profiles = H.S("profiles");
const scanner = H.S("media/scanner");
const imdb = H.S("media/imdb");
const { store, foldTitles } = profiles._internals;
for (const id of ["ann", "bob"]) store.data.profiles.push({ id, name: id === "ann" ? "Ann" : "Bob", color: "#888888", avatar: "🐼" });

// a scan's new listing
const film = (id, title, year, more = {}) => ({ id, type: "movie", title, year, cover: null, genres: ["Drama"], videoUrl: "x", ...more });
const show = (id, title, episodes) => ({ id, type: "show", title, year: null, cover: null, genres: [], seasons: [{ number: 1, episodes: episodes.map(([eid, n]) => ({ id: eid, season: 1, episode: n, title: `Episode ${n}`, videoUrl: "x" })) }] });
const listing = (movies, shows = []) => {
  Object.assign(scanner.index, { movies, shows });
  scanner.index.version++;
  scanner.events.emit("scanned", { changed: true });
};

test("an id learned later: the rows of that title alone move, for everybody, as a whole fold would", () => {
  listing([film("m1", "Heat", 1995), film("m2", "Ronin", 1998)], [show("s1", "Silo", [["e1", 1], ["e2", 2]])]);
  imdb.remember("Heat", "movie", 1995, "tt0113277");
  profiles.setProgress("ann", "m1", 600, 6000);
  profiles.setProgress("ann", "m2", 700, 6000);
  profiles.setProgress("bob", "e2", 800, 3000);
  profiles.getProgressView("ann");
  assert.deepEqual(Object.keys(profiles.stateOf("ann").titles), ["tt0113277"]);
  imdb.remember("Ronin", "movie", 1998, "tt0122690");
  imdb.remember("Silo", "show", null, "tt14688458");
  assert.equal(profiles.getTitleRow("ann", "tt0122690").position, 700);
  assert.equal(profiles.getTitleRow("bob", "tt14688458:1:2").position, 800);
  // the same folder under another id: the row is there under it too
  listing([film("m1", "Heat", 1995), film("m2b", "Ronin", 1998)], [show("s1", "Silo", [["e1", 1], ["e2", 2]])]);
  assert.equal(profiles.getProgressView("ann").m2b.position, 700);
  for (const id of ["ann", "bob"]) assert.equal(foldTitles(profiles.stateOf(id), H.S("media/identity").titleKeyFor), false, "a whole fold finds nothing more to do");
});

test("a film whose file goes stays on My List, and keeps its stars", () => {
  imdb.remember("Dune", "movie", 2021, "tt1160419");
  const two = film("d1", "Dune", 2021, { copies: ["d2"] });
  listing([two, film("m1", "Heat", 1995), film("x1", "Home video", 2020)]);
  for (const id of ["d1", "m1", "x1"]) profiles.toggleWatchlist("ann", id, true);
  profiles.setRating("ann", "d1", 5);
  // the admin deletes the first of its two files: the other one is the film now
  listing([film("d2", "Dune", 2021), film("m1", "Heat", 1995), film("x1", "Home video", 2020)]);
  assert.deepEqual(profiles.watchlistItems("ann").map((c) => c.id), ["x1", "m1", "d2"], "red before: Dune was off the list");
  // and then that one too
  listing([film("m1", "Heat", 1995)]);
  const left = profiles.watchlistItems("ann");
  assert.deepEqual(left.map((c) => c.title), ["Heat", "Dune"], "(a film nobody knows the id of has nothing to stay as)");
  assert.deepEqual([left[1].source, left[1].imdbId, left[1].type, left[1].year], ["stream", "tt1160419", "movie", 2021]);
  assert.deepEqual(profiles.getRatings("ann"), { tt1160419: 5 });
  // it is downloaded again: one card, the library's
  listing([film("m1", "Heat", 1995), film("d9", "Dune", 2021)]);
  assert.deepEqual(profiles.watchlistItems("ann").map((c) => c.id), ["m1", "d9"]);
});

test("a film in two folders comes off My List from either of its cards", () => {
  listing([film("h1", "Heat", 1995), film("h2", "Heat", 1995), film("d9", "Dune", 2021)]);
  profiles.stateOf("bob").watchlist = ["h1", "d9"];
  profiles.toggleWatchlist("bob", "h2", false);
  assert.deepEqual(profiles.getWatchlist("bob"), ["d9"], "red before: \"off My List\", and there it still was");
  profiles.stateOf("bob").watchlist = ["h1", "d9"];
  profiles.toggleWatchlist("bob", { stream: true, imdbId: "tt0113277", type: "movie", title: "Heat" }, false);
  assert.deepEqual(profiles.getWatchlist("bob"), ["d9"], "red before: the same, from Search");
});

test("the next episode is another episode, not the same one's other file", () => {
  listing([], [show("s2", "The Bear", [["b1", 1], ["b1x", 1], ["b2", 2], ["b2x", 2]])]);
  assert.equal(profiles.nextEpisode("s2", "b1").id, "b2", "red before: b1x");
  assert.equal(profiles.nextEpisode("s2", "b2"), null, "red before: a finished show had one more to go");
});
