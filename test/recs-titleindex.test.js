// What the server knows about titles (src/media/recs/titleindex.js): what is asked again and
// what is not, what stays when the index is full, and when its readers have to work again.
// In memory: no disk, no network.
const test = require("node:test");
const assert = require("node:assert/strict");

const titleindex = require("../src/media/recs/titleindex");
const tmdb = require("../src/media/recs/tmdb");
const config = require("../src/config");
const { useMemory, fromTmdb } = titleindex._internals;

const idOf = (n) => `tt${String(n).padStart(7, "0")}`;
const film = (n, over = {}) => fromTmdb({ id: n, title: `Film ${n}`, genres: [{ id: 18, name: "Drama" }], external_ids: { imdb_id: idOf(n) }, vote_count: n, ...over }, "movie");

test("an id that is no film is asked about as a series, too: people rate both, and the stars do not say which it was", async () => {
  useMemory();
  const key = config.TMDB_KEY;
  const calls = [];
  tmdb.setFetch(async (url) => {
    const at = /\/3\/([^?]+)/.exec(url)[1];
    calls.push(at);
    if (at.startsWith("find/")) return { ok: true, status: 200, json: async () => ({ tv_results: at === "find/tt0903747" ? [{ id: 1396 }] : [] }) };
    if (at === "tv/1396") return { ok: true, status: 200, json: async () => ({ id: 1396, name: "A series", genres: [{ id: 18, name: "Drama" }], external_ids: { imdb_id: "tt0903747" } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  try {
    config.TMDB_KEY = "test-key";
    assert.equal((await titleindex.ensure([{ imdbId: "tt0903747", kind: "movie" }])).missed, 1);
    assert.equal((await titleindex.ensure([{ imdbId: "tt0903747", kind: "tv" }])).got, 1);
    assert.equal(titleindex.get("tt0903747").k, "tv");
    // what neither kind knows is remembered for both
    await titleindex.ensure([{ imdbId: "tt0000005", kind: "movie" }]);
    await titleindex.ensure([{ imdbId: "tt0000005", kind: "tv" }]);
    calls.length = 0;
    await titleindex.ensure([{ imdbId: "tt0000005", kind: "movie" }]);
    await titleindex.ensure([{ imdbId: "tt0000005", kind: "tv" }]);
    assert.deepEqual(calls, []);
  } finally {
    tmdb.setFetch(null);
    config.TMDB_KEY = key;
    useMemory();
  }
});

test("a full index: before it is known what the household has, nothing goes; when all of it is theirs, nobody is told of a change", () => {
  useMemory();
  for (let n = 1; n <= 6; n++) titleindex.put(film(n));
  assert.equal(titleindex.prune(undefined, 4), 0, "just started: the least known titles may be their own library");
  assert.equal(titleindex.size(), 6);
  titleindex.setKeep([1, 2, 3, 4, 5, 6].map(idOf));
  const before = titleindex.stamp();
  assert.equal(titleindex.prune(undefined, 4), 0);
  assert.equal(titleindex.stamp(), before, "everybody's rows and the search would be made again for nothing");
  titleindex.setKeep([1, 2].map(idOf));
  assert.equal(titleindex.prune(undefined, 4), 2);
  assert.deepEqual(titleindex.all().map((r) => r.id), [1, 2, 5, 6].map(idOf), "the least known of the others went");
  assert.notEqual(titleindex.stamp(), before);
  useMemory();
});

test("a house that fills the index by itself: what is found along people's taste has a fifth on top, and what had to go is not looked up again the next day", async () => {
  useMemory();
  const key = config.TMDB_KEY;
  const asked = [];
  tmdb.setFetch(async (url) => {
    const n = Number(/movie\/(?:tt)?(\d+)\?/.exec(url)[1]);
    asked.push(n);
    return { ok: true, status: 200, json: async () => ({ id: n, title: `Film ${n}`, genres: [], external_ids: { imdb_id: idOf(n) }, vote_count: n }) };
  });
  try {
    config.TMDB_KEY = "test-key";
    for (let n = 1; n <= 12; n++) titleindex.put(film(n));
    titleindex.setKeep(Array.from({ length: 12 }, (_, i) => idOf(i + 1)));
    const wants = [101, 102, 103].map((tmdbId) => ({ tmdbId, kind: "movie" }));
    await titleindex.ensure(wants);
    assert.equal(titleindex.prune(undefined, 10), 1);
    assert.equal(titleindex.get(idOf(101)), null, "the least known of the three");
    assert.ok(titleindex.get(idOf(102)) && titleindex.get(idOf(103)));
    asked.length = 0;
    await titleindex.ensure(wants);
    assert.deepEqual(asked, []);
    await titleindex.ensure([{ imdbId: idOf(101), kind: "movie" }]);
    assert.deepEqual(asked, [101], "somebody has watched it: that is another matter");
  } finally {
    tmdb.setFetch(null);
    config.TMDB_KEY = key;
    titleindex.setKeep([]);
    useMemory();
  }
});

test("genres learnt from a card reach whoever has read the record already", () => {
  useMemory();
  titleindex.put(film(1));
  const had = titleindex.get(idOf(1));
  assert.equal(titleindex.noteCards([{ imdbId: idOf(1), type: "movie", title: "Film 1", genres: ["Mystery"] }]), 1);
  const has = titleindex.get(idOf(1));
  assert.deepEqual(has.g, ["Mystery", "Drama"]);
  assert.notEqual(has, had, "vectors and themes are kept per record: a changed one is another one");
  assert.equal(titleindex.noteCards([{ imdbId: idOf(1), type: "movie", title: "Film 1", genres: ["Mystery"] }]), 0);
  assert.equal(titleindex.get(idOf(1)), has);
  // a card that says what was known makes nobody work again
  titleindex.put(film(2));
  const before = titleindex.stamp();
  titleindex.noteCards([{ imdbId: idOf(2), type: "movie", title: "Film 2", genres: ["Drama"] }]);
  assert.equal(titleindex.stamp(), before);
  useMemory();
});

test("a series' card says Fantasy: TMDB's 'Sci-Fi & Fantasy' does not make it Sci-Fi, whichever of the two comes first", () => {
  const id = idOf(7);
  const card = { imdbId: id, type: "show", title: "Dragons", genres: ["Drama", "Fantasy"] };
  const learnt = () => fromTmdb({ id: 7, name: "Dragons", genres: [{ id: 10765, name: "Sci-Fi & Fantasy" }, { id: 10759, name: "Action & Adventure" }], external_ids: { imdb_id: id } }, "tv");
  const want = ["Drama", "Fantasy", "Action", "Adventure"]; // (nothing speaks against either half of the other pair)
  useMemory();
  titleindex.noteCards([card]);
  titleindex.put(learnt()); // as its page and somebody's watching it do: without the card's words
  assert.deepEqual(titleindex.get(id).g, want);
  titleindex.put(learnt());
  assert.deepEqual(titleindex.get(id).g, want, "learnt again after six weeks");
  useMemory();
  titleindex.put(learnt());
  assert.ok(titleindex.get(id).g.includes("Sci-Fi"), "no card yet: it may be either");
  titleindex.noteCards([card]);
  assert.deepEqual(titleindex.get(id).g, want);
  // one that is on disk with both, from before
  useMemory({ v: 1, titles: { [id]: { ...learnt(), g: ["Drama", "Fantasy", "Sci-Fi", "Action", "Adventure"], cg: 1 } }, tm: {}, miss: {}, lists: {} });
  assert.equal(titleindex.noteCards([card]), 1);
  assert.deepEqual(titleindex.get(id).g, want);
  assert.equal(titleindex.noteCards([card]), 0);
  assert.equal(titleindex.noteCards([{ ...card, genres: ["Sci-Fi"] }]), 0, "a card that says otherwise does not take the last one away");
  assert.deepEqual(titleindex.get(id).g, want);
  useMemory();
});

test("how long a series' episodes are, when TMDB has no usual length for it", () => {
  const show = (over) => fromTmdb({ id: 9, name: "Show", external_ids: { imdb_id: idOf(9) }, ...over }, "tv").rt;
  assert.equal(show({ episode_run_time: [45], last_episode_to_air: { runtime: 70 } }), 45);
  assert.equal(show({ episode_run_time: [], last_episode_to_air: { runtime: 27 } }), 27);
  assert.equal(show({ episode_run_time: [], last_episode_to_air: null }), null);
});
