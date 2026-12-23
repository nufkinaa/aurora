// "What you've watched" (Settings, Watching): one line per film or show, and a removed line
// takes every stored row of that title with it, and nothing of another one.
const test = require("node:test");
const assert = require("node:assert/strict");
const history = require("../src/media/watchhistory");
const identity = require("../src/media/identity");

const LIB = {
  ep101: { id: "ep101", showId: "sh1", type: "episode" },
  sh1: { id: "sh1", type: "show", title: "Silo", year: 2023, cover: "/img/sh1", imdbId: "tt1" },
  home1: { id: "home1", type: "movie", title: "Our holiday" },
};
const KEYS = { ep101: "tt1:1:1" };
const deps = {
  titleKey: (id, meta) => (/^(torrent|stream)\|/.test(id) ? identity.titleKeyFor(id, meta) : KEYS[id] || null),
  libraryItem: (id) => LIB[id] || null,
  byImdb: (id) => Object.values(LIB).find((x) => x.imdbId === id) || null,
  catalogue: () => null,
};
const row = (at, finished = true, position = 100) => ({ position, duration: 200, finished, updatedAt: at });
const state = () => ({
  progress: { ep101: row(10), "torrent|a|1": row(30, false), "torrent|b|0": row(20), home1: row(5), "torrent|c|0": { position: 0, duration: 0, finished: false, updatedAt: 99 } },
  streamItems: {
    "torrent|a|1": { imdbId: "tt1", season: 1, episode: 2, title: "Silo · S1 E2" },
    "torrent|b|0": { imdbId: "tt2", title: "Arrival", year: 2016, poster: "p.jpg" },
    "torrent|c|0": { imdbId: "tt3", title: "Never started" },
  },
  titles: { "tt1:1:1": row(10), "tt1:1:2": row(30, false), tt2: row(20) },
  dismissed: { tt1: 1 }, cwHidden: {}, upNextDismissed: { sh1: "ep103", sh2: "ep900" },
});

test("one line per title, newest first, with what a person knows it by", () => {
  const list = history.list(state(), deps);
  assert.deepEqual(list.map((l) => [l.title, l.type, l.episodes, l.finished]), [["Silo", "show", 2, false], ["Arrival", "movie", 0, true], ["Our holiday", "movie", 0, true]]);
  assert.equal(list[0].libraryId, "sh1");
  assert.equal(list[1].cover, "p.jpg");
});

// Dune, begun on one copy and seen to the end from another: the first copy's row stays at its
// twenty minutes for good, and the line said "Not finished" for good. And a film stopped in its
// end credits had left Continue Watching, but the line still called it "Not finished".
test("a film is finished when the last copy played of it is, or when only its credits were left", () => {
  const s = {
    progress: { "torrent|d|0": { position: 1200, duration: 9300, finished: false, updatedAt: 10 }, "torrent|e|0": { position: 9250, duration: 9300, finished: true, updatedAt: 90 }, home1: { position: 5600, duration: 6000, finished: false, updatedAt: 40 } },
    streamItems: { "torrent|d|0": { imdbId: "tt7", title: "Dune" }, "torrent|e|0": { imdbId: "tt7", title: "Dune" } },
    titles: { tt7: { position: 9250, duration: 9300, finished: true, updatedAt: 90, itemId: "torrent|e|0" } },
  };
  const said = () => history.list(s, deps).map((l) => [l.title, l.finished]);
  assert.deepEqual(said(), [["Dune", true], ["Our holiday", true]]);
  // begun again from the first copy: it is not finished now
  s.progress["torrent|d|0"] = { position: 600, duration: 9300, finished: false, updatedAt: 99 };
  s.titles.tt7 = { ...s.progress["torrent|d|0"], itemId: "torrent|d|0" };
  s.progress.home1.position = 3000;
  assert.deepEqual(said(), [["Dune", false], ["Our holiday", false]]);
});

test("removing a show takes all its episodes, wherever they were played from, and only them", () => {
  const s = state();
  history.forget(s, "tt1", deps);
  assert.deepEqual(history.list(s, deps).map((l) => l.title), ["Arrival", "Our holiday"]);
  assert.deepEqual(Object.keys(s.titles), ["tt2"]);
  assert.deepEqual(s.dismissed, {});
  // its episode 3 was taken off Home once: begun again, the show offers it after episode 2
  assert.deepEqual(s.upNextDismissed, { sh2: "ep900" });
});

test("an episode whose file was tidied away stays with its show, and goes with it; what nothing can name is left out", () => {
  const s = {
    progress: { old1: row(40), old2: row(41), ghost: row(50) },
    streamItems: {},
    titles: { "tt1:1:3": { ...row(40), itemId: "old1" }, "tt1:1:4": { ...row(41), itemId: "old2" } },
  };
  assert.deepEqual(history.list(s, deps).map((l) => [l.title, l.episodes]), [["Silo", 2]]);
  history.forget(s, "tt1", deps);
  assert.deepEqual([Object.keys(s.progress), Object.keys(s.titles)], [["ghost"], []]);
});

test("clear everything leaves nothing, and nothing else", () => {
  const s = { ...state(), watchlist: ["x"], ratings: { tt2: 5 } };
  history.forgetAll(s);
  assert.deepEqual(history.list(s, deps), []);
  assert.deepEqual(s.watchlist, ["x"]);
  assert.deepEqual(s.ratings, { tt2: 5 });
});
