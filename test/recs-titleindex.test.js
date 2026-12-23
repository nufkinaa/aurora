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
