// Continue Watching rules (media/continuerow.js), elia 2026-11-11: only the
// latest episode of a series, and nothing the person has finished — over a
// fake library and history, no stores.
const test = require("node:test");
const assert = require("node:assert");

const cr = require("../src/media/continuerow");
const profiles = require("../src/profiles");

const ep = (show, season, episode, extra = {}) => ({
  id: `${show}-s${season}e${episode}`,
  type: "episode",
  showId: show,
  showTitle: show === "silo" ? "Silo" : "Ted",
  season,
  episode,
  title: `Episode ${episode}`,
  ...extra,
});
const SILO = {
  id: "silo",
  type: "show",
  title: "Silo",
  imdbId: "tt14688458",
  cover: "/c/silo.jpg",
  seasons: [
    { number: 1, episodes: [1, 2, 3, 4, 5, 6].map((n) => ep("silo", 1, n)) },
    { number: 2, episodes: [1, 2, 3].map((n) => ep("silo", 2, n)) },
  ],
};
const TED = {
  id: "ted",
  type: "show",
  title: "Ted",
  imdbId: null,
  cover: "/c/ted.jpg",
  seasons: [{ number: 1, episodes: [1, 2, 3].map((n) => ep("ted", 1, n)) }],
};
const FILM = { id: "arrival", type: "movie", title: "Arrival", imdbId: "tt2543164", duration: 6982 };
const LIB = new Map();
for (const s of [SILO, TED]) {
  LIB.set(s.id, s);
  for (const se of s.seasons) for (const e of se.episodes) LIB.set(e.id, e);
}
LIB.set(FILM.id, FILM);

// A row: position / duration in seconds, `at` the updatedAt stamp.
const row = (position, duration, at, finished = position / duration > 0.95) => ({ position, duration, finished, updatedAt: at });

const deps = (view, { streamItems = {}, credits = {}, streamCredits = {}, upNextDismissed = {}, hidden = {}, owned = () => null } = {}) => ({
  streamMeta: (id) => streamItems[id] || null,
  ownedPlayable: owned,
  libraryItem: (id) => LIB.get(id) || null,
  show: (id) => LIB.get(id) || null,
  showImdb: (show) => show.imdbId || null,
  libraryShowFor: ({ imdbId, title }) =>
    [SILO, TED].find((s) => (imdbId && s.imdbId === imdbId) || cr.norm(s.title) === cr.norm(title)) || null,
  progressOf: (id) => view[id] || null,
  creditsLibrary: (id) => (id in credits ? credits[id] : null),
  creditsStream: (meta) => streamCredits[`${meta.imdbId}:${meta.season}:${meta.episode}`] ?? null,
  upNextDismissed,
  hidden,
});
const run = (view, opts) => cr.pick(Object.entries(view), deps(view, opts));
const ids = (items) => items.map((i) => i.id);

const streamEp = (hash, season, episode, extra = {}) => ({
  id: `torrent|${hash}|0`,
  type: "movie",
  title: `Silo · S${season} E${episode}`,
  imdbId: "tt14688458",
  season,
  episode,
  ...extra,
});

test("(a) S1E4 half-watched from disk, then S2E2 streamed: one card, S2E2", () => {
  const s = streamEp("aa", 2, 2);
  const view = { "silo-s1e4": row(1200, 3000, 100), [s.id]: row(900, 3000, 200) };
  const items = run(view, { streamItems: { [s.id]: s } });
  assert.deepEqual(ids(items), [s.id]);
  assert.equal(items[0].season, 2);
  assert.equal(items[0].episode, 2);
});

test("a show streamed on Monday and played from disk on Tuesday is one card — the disk one, newest", () => {
  const s = streamEp("bb", 1, 2);
  const view = { [s.id]: row(900, 3000, 100), "silo-s1e3": row(600, 3000, 200) };
  assert.deepEqual(ids(run(view, { streamItems: { [s.id]: s } })), ["silo-s1e3"]);
});

test("a streamed show with no IMDb id is one card, not one per episode", () => {
  const a = { id: "torrent|c1|0", type: "movie", title: "Severance · S1 E2", season: 1, episode: 2 };
  const b = { id: "torrent|c2|0", type: "movie", title: "Severance · S1 E3", season: 1, episode: 3 };
  const view = { [a.id]: row(500, 3000, 100), [b.id]: row(700, 3000, 200) };
  assert.deepEqual(ids(run(view, { streamItems: { [a.id]: a, [b.id]: b } })), [b.id]);
});

test("a library show with no IMDb id and a stream of it with one name: one card", () => {
  const s = { id: "torrent|t1|0", type: "movie", title: "Ted · S1 E3", season: 1, episode: 3 };
  const view = { "ted-s1e2": row(500, 1300, 100), [s.id]: row(300, 1300, 200) };
  assert.deepEqual(ids(run(view, { streamItems: { [s.id]: s } })), [s.id]);
});

test("two shows that share a name but have different IMDb ids stay two cards", () => {
  const a = { id: "torrent|o1|0", title: "The Office · S1 E1", imdbId: "tt0386676", season: 1, episode: 1 };
  const b = { id: "torrent|o2|0", title: "The Office · S1 E1", imdbId: "tt0290978", season: 1, episode: 1 };
  const view = { [a.id]: row(500, 1300, 100), [b.id]: row(300, 1300, 200) };
  assert.deepEqual(ids(run(view, { streamItems: { [a.id]: a, [b.id]: b } })), [b.id, a.id]);
});

test("(b) E5 finished, then E4 rewatched to the end: no up next for the finished E5 — E6 instead", () => {
  const view = { "silo-s1e5": row(3000, 3000, 100), "silo-s1e4": row(2990, 3000, 200) };
  const items = run(view);
  assert.deepEqual(ids(items), ["silo-s1e6"]);
  assert.equal(items[0].upNext, true);
  assert.equal(items[0].progress, null);
  assert.equal(items[0].showTitle, "Silo");
});

test("(b) …and when every later episode on disk is finished, the series leaves the row", () => {
  const view = {
    "silo-s1e5": row(3000, 3000, 100),
    "silo-s1e6": row(3000, 3000, 110),
    "silo-s2e1": row(3000, 3000, 120),
    "silo-s2e2": row(3000, 3000, 130),
    "silo-s2e3": row(3000, 3000, 140),
    "silo-s1e4": row(2990, 3000, 200),
    "silo-s1e2": row(1000, 3000, 50), // an older half-watched one does not come back
  };
  assert.deepEqual(ids(run(view)), []);
});

test("up next skips an episode marked watched (a mark is finished with an old stamp)", () => {
  const view = { "silo-s1e2": { ...row(3000, 3000, 0), marked: true }, "silo-s1e1": row(3000, 3000, 100) };
  assert.deepEqual(ids(run(view)), ["silo-s1e3"]);
});

test("up next skips an episode stopped in its credits", () => {
  const view = { "silo-s1e2": row(2850, 3000, 50), "silo-s1e1": row(3000, 3000, 100) };
  assert.deepEqual(ids(run(view, { credits: { "silo-s1e2": 2800 } })), ["silo-s1e3"]);
});

test("a finished streamed episode counts: up next is the next one on disk", () => {
  const s = streamEp("dd", 1, 5);
  const view = { [s.id]: row(3000, 3000, 200), "silo-s1e2": row(800, 3000, 100) };
  const items = run(view, { streamItems: { [s.id]: s } });
  assert.deepEqual(ids(items), ["silo-s1e6"]);
  assert.equal(items[0].upNext, true);
});

test("a finished last episode with nothing after it on disk: the series is gone, older episodes too", () => {
  const view = { "silo-s2e3": row(3000, 3000, 200), "silo-s1e2": row(800, 3000, 100) };
  assert.deepEqual(ids(run(view)), []);
});

test("a film stopped in the credits is gone; one stopped before them stays", () => {
  const arrival = row(6500, 6982, 100); // 93 %
  assert.deepEqual(ids(run({ arrival })), [], "93 % with no credits time known: in the credits");
  assert.deepEqual(ids(run({ arrival: row(6000, 6982, 100) })), ["arrival"], "86 %: still watching");
});

test("an episode in its credits (known credits start) is finished and moves to up next", () => {
  const view = { "silo-s1e2": row(2840, 3000, 100) };
  assert.deepEqual(ids(run(view)), ["silo-s1e2"], "no credits time: 94.7 % is not finished");
  const items = run(view, { credits: { "silo-s1e2": 2800 } });
  assert.deepEqual(ids(items), ["silo-s1e3"]);
  assert.equal(items[0].upNext, true);
});

test("a streamed episode in its credits (the skip databases' time) is finished", () => {
  const s = streamEp("ee", 2, 1);
  const view = { [s.id]: row(2700, 3000, 100) };
  assert.deepEqual(ids(run(view, { streamItems: { [s.id]: s } })), [s.id]);
  const items = run(view, { streamItems: { [s.id]: s }, streamCredits: { "tt14688458:2:1": 2650 } });
  assert.deepEqual(ids(items), ["silo-s2e2"]);
});

test("an implausible credits time (mid-programme) is not believed", () => {
  const view = { "silo-s1e2": row(1600, 3000, 100) };
  assert.deepEqual(ids(run(view, { credits: { "silo-s1e2": 1500 } })), ["silo-s1e2"]);
});

test("finished rules: thresholds", () => {
  const { isDone } = cr;
  assert.equal(isDone(row(2851, 3000, 0)), true, "a film at 95 %");
  assert.equal(isDone({ position: 6430, duration: 6982 }), true, "a film at 92.1 %");
  assert.equal(isDone({ position: 6400, duration: 6982 }), false, "a film at 91.7 %");
  assert.equal(isDone({ position: 1100, duration: 1200 }), true, "a short film with 100 s left");
  assert.equal(isDone({ position: 2700, duration: 3000 }, { episode: true }), false, "an episode at 90 %");
  assert.equal(isDone({ position: 1250, duration: 1300 }, { episode: true }), true, "an episode with 50 s left");
  assert.equal(isDone({ position: 1200, duration: 1300 }, { episode: true }), false, "an episode with 100 s left");
  assert.equal(isDone({ position: 2600, duration: 3000 }, { episode: true, creditsAt: 2590 }), true, "in the credits");
  assert.equal(isDone({ position: 30, duration: 60 }), false, "a one-minute clip half-watched (tail rules start at 80 %)");
  assert.equal(isDone({ position: 30, duration: 45 }, { episode: true }), false, "a 45-second episode at 30 s");
  assert.equal(isDone({ position: 0, duration: 0 }), false);
  assert.equal(isDone({ position: 10, duration: 3000, finished: true }), true, "marked watched");
});

test("finished movies and episodes never show; half-watched ones do, newest first", () => {
  const s = streamEp("ff", 1, 1);
  const view = {
    arrival: row(6982, 6982, 300),
    "ted-s1e1": row(600, 1300, 200),
    [s.id]: row(1200, 3000, 100),
  };
  assert.deepEqual(ids(run(view, { streamItems: { [s.id]: s } })), ["ted-s1e1", s.id]);
});

test("barely started (10 s or less) neither makes a card nor claims the series", () => {
  const view = { "silo-s1e3": row(5, 3000, 200), "silo-s1e2": row(800, 3000, 100) };
  assert.deepEqual(ids(run(view)), ["silo-s1e2"]);
});

test("a streamed episode whose title is now on disk gives way to the library row", () => {
  const s = streamEp("gg", 1, 2);
  const view = { [s.id]: row(800, 3000, 100), "silo-s1e2": row(800, 3000, 100) };
  const owned = (meta) => (meta.season === 1 && meta.episode === 2 ? LIB.get("silo-s1e2") : null);
  assert.deepEqual(ids(run(view, { streamItems: { [s.id]: s }, owned })), ["silo-s1e2"]);
});

test("the up-next ✕ still hides that one next episode, and the series with it", () => {
  const view = { "silo-s1e1": row(3000, 3000, 200), "silo-s2e1": row(500, 3000, 100) };
  assert.deepEqual(ids(run(view, { upNextDismissed: { silo: "silo-s1e2" } })), []);
  // watch further: the candidate changes and the card comes back
  view["silo-s1e2"] = row(3000, 3000, 300);
  assert.deepEqual(ids(run(view, { upNextDismissed: { silo: "silo-s1e2" } })), ["silo-s1e3"]);
});

test("the ✕ on an episode card hides its series until something of it is watched again", () => {
  // the newest (S1E4) was cleared; S1E2 is older than the ✕
  const view = { "silo-s1e2": row(800, 3000, 100) };
  assert.deepEqual(ids(run(view, { hidden: { tt14688458: 150 } })), []);
  view["silo-s1e5"] = row(400, 3000, 200);
  assert.deepEqual(ids(run(view, { hidden: { tt14688458: 150 } })), ["silo-s1e5"]);
  // a show with no IMDb id is hidden by its name
  const t = { "ted-s1e1": row(800, 1300, 100) };
  assert.deepEqual(ids(run(t, { hidden: { "t:ted": 150 } })), []);
});

test("no more than 12 cards", () => {
  const view = {};
  for (let i = 0; i < 20; i++) {
    const id = `film${i}`;
    LIB.set(id, { id, type: "movie", title: `Film ${i}`, imdbId: `tt10000${i}` });
    view[id] = row(600, 6000, Date.now() - i * 1000);
  }
  assert.equal(run(view).length, 12);
});

test("series names from stream titles", () => {
  assert.equal(cr.seriesTitleOf({ title: "Silo · S2 E3" }), "Silo");
  assert.equal(cr.seriesTitleOf({ title: "Mr. Robot S01E02" }), "Mr. Robot");
  assert.equal(cr.seriesTitleOf({ title: "x", showTitle: "Ted" }), "Ted");
});

test("profiles: the ✕ stamps the series of a streamed episode (before its play-item is cleared)", () => {
  const { hideSeries } = profiles._internals;
  const state = { progress: {}, streamItems: { "torrent|h|0": streamEp("h", 1, 2) }, titles: {} };
  hideSeries(state, "torrent|h|0", 5000);
  assert.deepEqual(state.cwHidden, { tt14688458: 5000 });
  const noId = { progress: {}, streamItems: { "torrent|n|0": { title: "Severance · S1 E1", season: 1, episode: 1 } }, titles: {} };
  hideSeries(noId, "torrent|n|0", 6000);
  assert.deepEqual(noId.cwHidden, { "t:severance": 6000 });
  const film = { progress: {}, streamItems: { "torrent|f|0": { title: "Arrival", imdbId: "tt2543164" } }, titles: {} };
  hideSeries(film, "torrent|f|0", 7000);
  assert.equal(film.cwHidden, undefined, "a film needs no stamp: its whole history goes");
});

// ---------- cw-fix, 2026-11-19: elia "continue watching is full of bugs" ----------

test("cw-fix: every card names its series (an episode) or its title (a film) — what Home's merge keys it by", () => {
  const s = streamEp("k1", 2, 2);
  const view = { arrival: row(600, 6982, 300), "silo-s1e3": row(3000, 3000, 200), "ted-s1e1": row(400, 1300, 100), [s.id]: row(500, 3000, 50) };
  const items = run(view, { streamItems: { [s.id]: s } });
  assert.deepEqual(items.map((i) => [i.id, i.seriesKey]), [
    ["arrival", "f:tt2543164"],
    ["silo-s1e4", "s:tt14688458"], // up next carries the series too
    ["ted-s1e1", "s:t:ted"],
  ]);
});

test("cw-fix: finished episodes whose files left the disk keep the series' up next (smart cleanup, a tidy-up)", () => {
  // S1E1 and S1E2 finished, then deleted: no library item, only their history
  const gone = { "old-e1": { imdbId: "tt14688458", season: 1, episode: 1 }, "old-e2": { imdbId: "tt14688458", season: 1, episode: 2 } };
  const view = { "old-e1": row(3000, 3000, 100), "old-e2": row(3000, 3000, 200) };
  const d = deps(view);
  d.goneEpisode = (id) => gone[id] || null;
  const items = cr.pick(Object.entries(view), d);
  assert.deepEqual(ids(items), ["silo-s1e3"], "red before: the series dropped out of the row");
  assert.equal(items[0].upNext, true);
  assert.equal(items[0].seriesKey, "s:tt14688458");
});

test("cw-fix: a half-watched episode whose file is gone: its copy on disk resumes, else the next one is up next", () => {
  const gone = { "old-e3": { imdbId: "tt14688458", season: 1, episode: 3 } };
  // re-downloaded under a new id that carries the same history (the title row)
  let view = { "old-e3": row(1200, 3000, 200), "silo-s1e3": row(1200, 3000, 200), "silo-s1e1": row(3000, 3000, 100) };
  let d = deps(view);
  d.goneEpisode = (id) => gone[id] || null;
  let items = cr.pick(Object.entries(view), d);
  assert.deepEqual(ids(items), ["silo-s1e3"]);
  assert.equal(items[0].progress.position, 1200);
  assert.ok(!items[0].upNext);
  // the ghost alone (the new copy has no row of its own yet): that episode, from the top
  view = { "old-e3": row(1200, 3000, 200) };
  d = deps(view);
  d.goneEpisode = (id) => gone[id] || null;
  items = cr.pick(Object.entries(view), d);
  assert.deepEqual(ids(items), ["silo-s1e3"]);
  assert.equal(items[0].upNext, true);
});

test("cw-fix: two copies of one episode — finishing one never offers the other as up next", () => {
  const twin = { ...ep("silo", 1, 2), id: "silo-s1e2-4k" };
  const show = { ...SILO, seasons: [{ number: 1, episodes: [ep("silo", 1, 1), ep("silo", 1, 2), twin, ep("silo", 1, 3)] }] };
  const view = { "silo-s1e2": row(3000, 3000, 100) };
  const d = deps(view);
  d.show = (id) => (id === "silo" ? show : LIB.get(id) || null);
  d.libraryItem = (id) => (id === twin.id ? twin : LIB.get(id) || null);
  assert.deepEqual(ids(cr.pick(Object.entries(view), d)), ["silo-s1e3"], "red before: up next was the 4K copy of E2");
  // the other copy finished: up next skips its episode too
  const view2 = { "silo-s1e2-4k": row(3000, 3000, 50), "silo-s1e1": row(3000, 3000, 100) };
  const d2 = deps(view2);
  d2.show = d.show;
  d2.libraryItem = d.libraryItem;
  assert.deepEqual(ids(cr.pick(Object.entries(view2), d2)), ["silo-s1e3"]);
});

test("cw-fix: a stream titled with its year, or with no IMDb id, is the library's series — one card", () => {
  const a = { id: "torrent|y1|0", type: "movie", title: "Silo (2023) · S2 E3", season: 2, episode: 3 };
  const view = { "silo-s1e4": row(1200, 3000, 100), [a.id]: row(500, 3000, 200) };
  assert.deepEqual(ids(run(view, { streamItems: { [a.id]: a } })), [a.id]);
  assert.equal(cr.seriesTitleOf({ title: "Silo (2023) · S2 E3" }), "Silo");
  // the library show named differently from the stream, matched by the library's own lookup
  const b = { id: "torrent|y2|0", type: "movie", title: "SILO: S2 E1", season: 2, episode: 1 };
  const v2 = { "silo-s1e4": row(1200, 3000, 100), [b.id]: row(500, 3000, 200) };
  assert.deepEqual(ids(run(v2, { streamItems: { [b.id]: b } })), [b.id]);
});

test("cw-fix: a stream whose IMDb id disagrees with the library show of that name stays its own series", () => {
  const a = { id: "torrent|o9|0", type: "movie", title: "Silo · S1 E1", imdbId: "tt0000001", season: 1, episode: 1 };
  const view = { "silo-s1e4": row(1200, 3000, 100), [a.id]: row(500, 3000, 200) };
  const d = deps(view, { streamItems: { [a.id]: a } });
  d.libraryShowFor = ({ imdbId, title }) => (cr.norm(title) === "silo" ? SILO : null);
  assert.deepEqual(ids(cr.pick(Object.entries(view), d)), [a.id, "silo-s1e4"]);
});

test("cw-fix: a row only marked watched (stamp 0) neither shows nor claims a series, with or without a ✕ on record", () => {
  const view = { "silo-s1e2": { ...row(3000, 3000, 0), marked: true } };
  assert.deepEqual(ids(run(view)), []);
  assert.deepEqual(ids(run({ ...view, "silo-s1e1": row(3000, 3000, 100) })), ["silo-s1e3"]);
});

test("cw-fix: a server that plays no streams shows no stream card — an episode's series keeps its next one on disk", () => {
  const s = streamEp("so", 1, 3);
  const f = { id: "torrent|sf|0", type: "movie", title: "Dune", imdbId: "tt1160419" };
  const view = { [s.id]: row(900, 3000, 200), [f.id]: row(900, 6000, 150), "silo-s1e2": row(3000, 3000, 100) };
  const d = deps(view, { streamItems: { [s.id]: s, [f.id]: f } });
  assert.deepEqual(ids(cr.pick(Object.entries(view), d)), [s.id, f.id], "streams on: as they are");
  d.streamsOff = () => true;
  const items = cr.pick(Object.entries(view), d);
  assert.deepEqual(ids(items), ["silo-s1e3"], "no card that could not be played: E3 from the disk instead, the film gone");
  assert.equal(items[0].upNext, true);
});

// ---------- elia, 2026-12-22: "the latest episode of a show you watched and
// not the newest episode you watched some time ago" ----------
const DAY = 86400e3;
const NOW = Date.parse("2026-12-22T20:00:00Z");
const ago = (days) => NOW - days * DAY;
const at = (view, extra = {}) => cr.pick(Object.entries(view), { ...deps(view), ...extra }, { now: NOW });

test("watching a show again: the next one is the next one, not the one after a year-old end", () => {
  const view = Object.fromEntries(["silo-s1e1", "silo-s1e2", "silo-s1e3", "silo-s1e4", "silo-s1e5"].map((id, i) => [id, row(3000, 3000, ago(400 - i))]));
  view["silo-s1e1"] = row(2990, 3000, ago(0.1));
  assert.deepEqual(ids(at(view)), ["silo-s1e2"]);
  view["silo-s1e2"] = row(2990, 3000, ago(0.05));
  assert.deepEqual(ids(at(view)), ["silo-s1e3"], "and so on, episode by episode");
  // …and one ticked by hand is still "seen elsewhere"
  view["silo-s1e3"] = { ...row(3000, 3000, ago(400)), marked: true };
  assert.deepEqual(ids(at(view)), ["silo-s1e4"]);
});

test("a special after the seasons: what was seen long ago is not next, only what was never seen", () => {
  const eps = (season, list) => ({ number: season, episodes: list.map((n) => ep("luther", season, n)) });
  const show = { id: "luther", type: "show", title: "Luther", imdbId: "tt1474684", seasons: [eps(0, [1]), eps(1, [1, 2]), eps(2, [1, 2])] };
  const all = [show, ...show.seasons.flatMap((s) => s.episodes)];
  for (const x of all) LIB.set(x.id, x);
  const view = Object.fromEntries(["s1e1", "s1e2", "s2e1", "s2e2"].map((e, i) => [`luther-${e}`, row(3000, 3000, ago(200 - i))]));
  view["luther-s0e1"] = row(3000, 3000, ago(0.1));
  assert.deepEqual(ids(at(view)), [], "all of it seen: not S1 E1 again");
  delete view["luther-s2e2"];
  assert.deepEqual(ids(at(view)), ["luther-s2e2"], "the one they had not come to");
  for (const x of all) LIB.delete(x.id);
});

test("two months untouched: it leaves the row, but the newest four stay", () => {
  const now = Date.UTC(2026, 11, 22);
  const day = 86400e3;
  const streams = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`torrent|${i}`, { id: `torrent|${i}`, type: "movie", title: `Film ${i}`, imdbId: `tt900000${i}` }]));
  const pick = (ages) => {
    const view = Object.fromEntries(ages.map((d, i) => [`torrent|${i}`, row(1000, 6000, now - d * day)]));
    return cr.pick(Object.entries(view), deps(view, { streamItems: streams }), { now }).map((x) => x.title);
  };
  assert.deepEqual(pick([1, 5, 20, 50, 59, 61, 90]), ["Film 0", "Film 1", "Film 2", "Film 3", "Film 4"]);
  assert.deepEqual(pick([70, 80, 90, 100, 110, 300]), ["Film 0", "Film 1", "Film 2", "Film 3"], "away for a long time: still there");
});

test("a peek does not take the card from the episode being watched", () => {
  const view = { "silo-s1e4": row(1500, 3000, ago(2)), "silo-s1e1": row(45, 3000, ago(1)) };
  assert.deepEqual(ids(at(view)), ["silo-s1e4"], "E1 opened for 45 s: E4 stays");
  view["silo-s1e1"] = row(130, 3000, ago(1));
  assert.deepEqual(ids(at(view)), ["silo-s1e1"], "two minutes in: that is what they are watching");
  const next = { "silo-s1e4": row(3000, 3000, ago(2)), "silo-s1e5": row(40, 3000, ago(1.9)) };
  assert.deepEqual(at(next).map((c) => [c.id, !!c.upNext]), [["silo-s1e5", true]], "the one that started by itself: up next, from its beginning");
  assert.deepEqual(ids(at({ "silo-s1e1": row(45, 3000, ago(1)) })), ["silo-s1e1"], "nothing else watched: it is the card");
});

const REAL = [1, 2].map((number) => ({
  number,
  episodes: Array.from({ length: 8 }, (_, i) => ({ season: number, episode: i + 1, title: `Name ${number}.${i + 1}`, released: number === 2 && i > 3 ? "2027-03-01" : "2024-01-01" })),
}));
const real = { seasonsOf: (id) => (id === "tt14688458" ? REAL : null) };

test("the next episode is not here: it is offered, nothing is jumped over", () => {
  // on disk: S1 E1–E6, S2 E1–E3. After S1 E6 comes E7, not S2 E1.
  const [card] = at({ "silo-s1e6": row(3000, 3000, ago(1)) }, real);
  assert.deepEqual([card.id, card.source, card.season, card.episode, card.upNext, card.showId], ["stream|tt14688458|1|7", "stream", 1, 7, true, "silo"]);
  assert.equal(card.seriesKey, "s:tt14688458", "the same card for every screen");
  assert.deepEqual(ids(at({ "silo-s1e6": row(3000, 3000, ago(1)) })), ["silo-s2e1"], "no answer from the catalogue: the next file, as before");
  assert.deepEqual(ids(at({ "silo-s1e6": row(3000, 3000, ago(45)) }, real)), ["silo-s2e1"], "a month later nothing is fetched for a show left alone");
});

test("not out yet: the show leaves the row, and an episode seen as a stream is stepped over", () => {
  assert.deepEqual(ids(at({ "silo-s2e3": row(3000, 3000, ago(1)) }, { ...real, progressOfTitle: (i, s, e) => (s === 2 && e === 4 ? row(3000, 3000, ago(0.5)) : null) })), []);
  assert.deepEqual(ids(at({ "silo-s2e3": row(3000, 3000, ago(1)) }, real)), ["stream|tt14688458|2|4"]);
});

test("taking such a card off holds until the next one", () => {
  const view = { "silo-s1e6": row(3000, 3000, ago(1)) };
  assert.deepEqual(ids(at(view, { ...real, upNextDismissed: { silo: "stream|tt14688458|1|7" } })), []);
});

test("…also when that episode is downloaded meanwhile, or its file is replaced", () => {
  const view = { "silo-s1e2": row(3000, 3000, ago(1)) };
  assert.deepEqual(ids(at(view, { ...real, upNextDismissed: { silo: "stream|tt14688458|1|3" } })), [], "it was not here when it was taken off");
  assert.deepEqual(ids(at(view, { ...real, upNextDismissed: { silo: "stream|tt14688458|1|13" } })), ["silo-s1e3"], "(another episode)");
});

test("profiles: the ✕ on an up-next card files the episode, not the file it had that day", () => {
  const scanner = require("../src/media/scanner");
  const { store } = profiles._internals;
  store.data.profiles.push({ id: "p-x", name: "x", color: "#888", avatar: "x" });
  const { index } = scanner;
  const shows = index.shows;
  index.shows = [SILO];
  index.version++;
  profiles.dismissUpNext("p-x", "silo", "silo-s1e3");
  const { upNextDismissed } = profiles.stateOf("p-x");
  const later = { "silo-s1e2": row(3000, 3000, ago(1)) };
  const replaced = { ...SILO, seasons: [{ number: 1, episodes: [1, 2, 3, 4].map((n) => (n === 3 ? { ...ep("silo", 1, 3), id: "silo-other-file" } : ep("silo", 1, n))) }] };
  assert.deepEqual(ids(at(later, { upNextDismissed })), []);
  assert.deepEqual(ids(at(later, { upNextDismissed, show: () => replaced })), [], "a better file of it");
  profiles.dismissUpNext("p-x", "silo", "silo-s1e3", false);
  assert.deepEqual(profiles.stateOf("p-x").upNextDismissed, {}, "and Undo");
  index.shows = shows;
  index.version++;
  store.data.profiles.pop();
});

test("taken off \"until you watch it again\": watched again, the next episode is offered again", () => {
  const { store } = profiles._internals;
  const { index } = require("../src/media/scanner");
  store.data.profiles.push({ id: "p-y", name: "y", color: "#888", avatar: "x" });
  const { shows } = index;
  index.shows = [SILO];
  index.version++;
  try {
    for (const [seen, next, how] of [["silo-s1e2", "silo-s1e3", {}], ["silo-s1e6", "stream|tt14688458|1|7", real]]) {
      profiles.dismissUpNext("p-y", "silo", next);
      const { upNextDismissed } = profiles.stateOf("p-y");
      const watched = (when) => ids(at({ [seen]: row(3000, 3000, when) }, { ...how, upNextDismissed }));
      assert.deepEqual(watched(ago(1)), [], next);
      assert.deepEqual(watched(Date.now() + 60e3), [next], `${seen} once more, after that`);
    }
  } finally { index.shows = shows; index.version++; store.data.profiles.pop(); }
});

test("a show numbered in a way of its own (S1 E1090): the next file, not season 2 of the catalogue", () => {
  const show = { id: "piece", type: "show", title: "One Piece", imdbId: "tt14688458", seasons: [{ number: 1, episodes: [1090, 1091].map((n) => ep("piece", 1, n)) }] };
  const all = [show, ...show.seasons[0].episodes];
  for (const x of all) LIB.set(x.id, x);
  assert.deepEqual(ids(at({ "piece-s1e1090": row(1400, 1400, ago(1)) }, real)), ["piece-s1e1091"]);
  assert.deepEqual(ids(at({ "piece-s1e1091": row(1400, 1400, ago(1)) }, real)), [], "and after the last one nothing");
  for (const x of all) LIB.delete(x.id);
});

test("an old show the catalogue has no dates of: the next episode is offered; one only announced is not", () => {
  const dated = (days) => ({ seasonsOf: () => [{ number: 1, episodes: days.map((released, i) => ({ season: 1, episode: i + 1, title: `Name ${i + 1}`, released })) }] });
  const view = { "silo-s1e6": row(3000, 3000, ago(1)) };
  const old = "2004-01-01";
  assert.deepEqual(ids(at(view, dated([null, null, null, null, null, null, null, null]))), ["stream|tt14688458|1|7"], "none has a date");
  assert.deepEqual(ids(at(view, dated([old, old, old, old, old, old, null, old]))), ["stream|tt14688458|1|7"], "a later one is out");
  assert.deepEqual(ids(at(view, dated([old, old, old, old, old, old, null]))), [], "only announced");
});

test("a file that holds two episodes: the third comes next, not its own second half", () => {
  const two = { ...ep("duo", 1, 1), fileName: "Duo.S01E01-E02.1080p.mkv", duration: 5400 };
  const show = { id: "duo", type: "show", title: "Duo", imdbId: "tt14688458", seasons: [{ number: 1, episodes: [two, ep("duo", 1, 3)] }] };
  const all = [show, ...show.seasons[0].episodes];
  for (const x of all) LIB.set(x.id, x);
  assert.deepEqual(ids(at({ [two.id]: row(5400, 5400, ago(1)) }, real)), ["duo-s1e3"]);
  assert.deepEqual(ids(at({ [two.id]: row(5400, 5400, ago(45)) }, real)), ["duo-s1e3"]);
  assert.deepEqual(ids(at({ [two.id]: row(2700, 2700, ago(1)) }, real)), ["stream|tt14688458|1|2"], "E1 alone was seen, as a stream, before this file came");
  for (const x of all) LIB.delete(x.id);
});

test("half a film seen as a stream, and its file is here but nobody knows its IMDb number yet: the card stays", () => {
  const s = { id: "torrent|ar|0", type: "movie", title: "Arrival", year: 2016, imdbId: "tt2543164" };
  const view = { [s.id]: row(800, 6982, 300) };
  const how = { streamItems: { [s.id]: s }, owned: () => LIB.get("arrival") };
  assert.deepEqual(ids(run(view, how)), [s.id], "the library copy has no history: the stream goes on");
  view.arrival = row(800, 6982, 300);
  assert.deepEqual(ids(run(view, how)), ["arrival"], "its history found: the file");
});
