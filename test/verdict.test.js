// The question at the end of a film or a season ("Loved it / It was good /
// Not for me"): asked once per title on any screen, kept as stars, heard by
// the recommender at once. The real route handlers on a stubbed store.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const profiles = require("../src/profiles");
const person = require("../src/media/recs/person");
const scanner = require("../src/media/scanner");
const imdb = require("../src/media/imdb");

const FILM = "tt0111161";
const SHOW = "tt0903747";
const film = { id: "lib-film", type: "movie", title: "A Film", year: 1994 };
const show = { id: "lib-show", type: "show", title: "A Show", year: 2008, seasons: [{ season: 1, episodes: [{ id: "ep-7", season: 1, episode: 7, title: "Seven" }] }] };
const keep = { movies: scanner.index.movies, shows: scanner.index.shows, cached: imdb.cachedIdFor, version: imdb.version };
test.before(() => {
  profiles._internals.store.save = () => {};
  scanner.index.movies = [film];
  scanner.index.shows = [show];
  imdb.cachedIdFor = (title) => ({ "A Film": FILM, "A Show": SHOW })[title] || null;
  imdb.version = () => "verdict-test";
});
test.after(() => {
  scanner.index.movies = keep.movies;
  scanner.index.shows = keep.shows;
  imdb.cachedIdFor = keep.cached;
  imdb.version = keep.version;
});

const router = require("../src/routes/profiles");
const post = (body, id = "p1") => {
  const st = router.stack.find((l) => l.route && l.route.path === "/api/profiles/:id/verdict").route.stack;
  const r = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  st[st.length - 1].handle({ params: { id }, body }, r);
  return r;
};
const household = (list, fn) => {
  const { store } = profiles._internals;
  const was = store.data;
  store.data = { profiles: list, state: {}, pending: [], access: {} };
  try { return fn(); } finally { store.data = was; }
};
const ask = (itemId, id) => post({ itemId, ask: true }, id).body.ask;

test("a title is asked about once, whichever id the screen knows it by", () => {
  household([{ id: "p1", name: "A" }, { id: "p2", name: "B" }], () => {
    assert.equal(ask("lib-film"), true);
    assert.equal(ask("lib-film"), false);
    assert.equal(ask(FILM), false, "the same film by its IMDb id (another screen)");
    assert.equal(ask(`stream|${FILM}`), false);
    assert.equal(ask("lib-film", "p2"), true, "each person is asked for themselves");
    // a show: the last episode stands for the show
    assert.equal(ask("ep-7"), true);
    assert.equal(ask(`${SHOW}:2:10`), false);
    assert.equal(ask("lib-show"), false);
    assert.equal(ask("no-such-thing"), false, "nothing to keep an answer under");
  });
});

test("a title that has stars is not asked about, and nobody is in children mode", () => {
  household([{ id: "p1", name: "A" }, { id: "kid", name: "K", childMode: { maxAge: 7 } }], () => {
    profiles.setRating("p1", FILM, 3);
    assert.equal(ask("lib-film"), false);
    assert.equal(ask("lib-film", "kid"), false);
  });
});

test("the answer is stars under the id the title's page reads; null takes it back", () => {
  household([{ id: "p1", name: "A" }], () => {
    for (const [verdict, stars] of [["loved", 5], ["good", 4], ["notforme", 1]]) {
      assert.deepEqual(post({ itemId: "lib-film", verdict }).body, { itemId: "lib-film", stars, ratings: { "lib-film": stars } });
    }
    assert.deepEqual(post({ itemId: FILM, verdict: null }).body.ratings, {});
    // an older rating under the other id is replaced, not doubled
    profiles.setRating("p1", SHOW, 2);
    assert.deepEqual(post({ itemId: "ep-7", verdict: "loved" }).body.ratings, { "lib-show": 5 });
    // a title we do not own: its IMDb id
    assert.deepEqual(post({ itemId: "stream|tt0000042", verdict: "good" }).body, { itemId: "tt0000042", stars: 4, ratings: { "lib-show": 5, tt0000042: 4 } });
    for (const body of [{ itemId: "lib-film" }, { itemId: "lib-film", verdict: "meh" }, { itemId: "lib-film", verdict: "constructor" }, { itemId: "nothing", verdict: "good" }, { verdict: "good" }]) {
      assert.equal(post(body).code, 400, JSON.stringify(body));
    }
  });
});

test("a title has one rating: its page changes and takes back what was said at the end of the film", () => {
  household([{ id: "p1", name: "A" }], () => {
    const rate = (itemId, stars) => {
      const st = router.stack.find((l) => l.route && l.route.path === "/api/profiles/:id/rating").route.stack;
      const r = { json(b) { this.body = b; } };
      st[st.length - 1].handle({ params: { id: "p1" }, body: { itemId, stars } }, r);
      return r.body.ratings;
    };
    post({ itemId: "lib-film", verdict: "loved" }); // kept under the library's id
    assert.deepEqual(rate(FILM, 1), { [FILM]: 1 }, "the page rates by the IMDb id: not loved and disliked at once");
    post({ itemId: "lib-film", verdict: "loved" });
    assert.deepEqual(rate(FILM, 0), {}, "pressed again on the page: taken back");
    // another title's rating stays, and an id nobody knows is kept as it comes
    rate(SHOW, 4);
    assert.deepEqual(rate("some-file", 3), { [SHOW]: 4, "some-file": 3 });
    assert.deepEqual(rate("some-file", 0), { [SHOW]: 4 });
  });
});

test("the recommender hears it at once: a new model, with the answer over what watching alone said", () => {
  household([{ id: "p1", name: "A" }], () => {
    const state = profiles.stateOf("p1");
    state.titles = { [FILM]: { position: 6000, duration: 6000, finished: true, updatedAt: Date.now() } };
    const weigh = () => person.collectEvents(state, { imdbOf: (k) => (k === "lib-film" ? FILM : null) }).titles.get(FILM).w;
    const [before, stamp] = [weigh(), profiles.signalsStamp("p1")];
    post({ itemId: "lib-film", verdict: "notforme" });
    assert.notEqual(profiles.signalsStamp("p1"), stamp);
    assert.ok(before > 0 && weigh() < 0, "finished, and not for them");
    post({ itemId: "lib-film", verdict: "loved" });
    assert.ok(weigh() > before);
  });
});

test("what the page You counts as loved: said of a title or picked from the list, once each, the newest first", () => {
  household([{ id: "p1", name: "A" }], () => {
    const mine = () => {
      const st = router.stack.find((l) => l.route && l.route.path === "/api/profiles/:id/watch-history" && l.route.methods.get).route.stack;
      let body = null;
      st[st.length - 1].handle({ params: { id: "p1" }, query: { n: "15" } }, { json: (b) => { body = b; } });
      return body;
    };
    assert.deepEqual([mine().loved, mine().loves], [0, []]);
    profiles.setLikedTitles("p1", [{ id: "lib-film", imdbId: FILM, title: "A Film" }, { imdbId: "tt9999999", title: "Nobody here knows it" }]);
    post({ itemId: "lib-film", verdict: "loved" }); // (the same film again, under its other id)
    post({ itemId: "ep-7", verdict: "loved" });
    assert.equal(mine().loved, 3);
    assert.deepEqual(mine().loves.map((t) => [t.title, t.libraryId, t.imdbId, t.type]), [["A Show", "lib-show", SHOW, "show"], ["A Film", "lib-film", FILM, "movie"]]);
    post({ itemId: "lib-film", verdict: "good" });
    profiles.setLikedTitles("p1", []);
    assert.equal(mine().loved, 1, "good is not loved");
  });
});
