// TMDB collections as franchises (src/media/franchises/tmdb.js), with TMDB
// made up: the collection's parts in release order with IMDb ids, films not
// out yet left out, "… Collection" off the name, the title → collection
// answer cached (an empty one too), an old answer kept when TMDB fails, and
// nothing asked at all without a key.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.TMDB_API_KEY = "made-up";
const calls = [];
let failing = false;
let dropped = null; // the TMDB id whose IMDb id does not come
const fakeSimilar = {
  tmdb: async (p) => {
    calls.push(p);
    if (failing) throw new Error("tmdb 503");
    if (p === "collection/10") {
      return { name: "Test Saga Collection", parts: [
        { id: 2, title: "Two", release_date: "2003-01-01", poster_path: "/2.jpg" },
        { id: 1, title: "One", release_date: "2001-01-01", poster_path: "/1.jpg" },
        { id: 3, title: "Three", release_date: "2999-01-01", poster_path: "/3.jpg" },
        { id: 4, title: "No date" },
      ] };
    }
    if (p === "movie/tt0000055") return { belongs_to_collection: { id: 10 } };
    if (p === "movie/tt0000056") throw new Error("tmdb 404");
    if (p === "movie/77") return { belongs_to_collection: null };
    throw Object.assign(new Error("not found"), { status: 404 });
  },
  addImdbIds: async (items) => items.filter((it) => it.tmdbId !== dropped).map((it) => ({ ...it, imdbId: `tt000000${it.tmdbId}` })),
  title: async (type, imdbId) => {
    if (failing) throw new Error("tmdb 503");
    if (imdbId !== "tt0000001" && imdbId !== "tt0000002") calls.push(`title/${imdbId}`);
    return { id: 77, belongs_to_collection: imdbId === "tt0000001" || imdbId === "tt0000002" ? { id: 10 } : null };
  },
  _internals: { tmdbIdFor: async (imdbId) => (imdbId === "tt0000077" ? 77 : null) },
};
const simPath = require.resolve("../src/media/similar");
require.cache[simPath] = { id: simPath, filename: simPath, loaded: true, exports: fakeSimilar };

const tmdb = require("../src/media/franchises/tmdb");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-fr-tmdb-"));
tmdb._internals.useFile(path.join(dir, "franchise-tmdb.json"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a film's TMDB collection is a franchise: released parts in release order, named without 'Collection'", async () => {
  const fr = await tmdb.forTitle("tt0000002");
  assert.equal(fr.id, "tmdb-10");
  assert.equal(fr.name, "Test Saga");
  assert.equal(fr.the, false);
  assert.equal(fr.source, "tmdb");
  assert.deepEqual(fr.orders.release.map((e) => e.imdbId), ["tt0000001", "tt0000002"], "the unreleased and the undated are left out");
  assert.equal(fr.orders.release[0].poster, "https://image.tmdb.org/t/p/w342/1.jpg");
  assert.equal(fr.orders.release[0].date, "2001-01-01");
});

test("cached: the next ask, and the sync read Home uses, cost no TMDB call", async () => {
  calls.length = 0;
  assert.equal((await tmdb.forTitle("tt0000001")).id, "tmdb-10");
  assert.equal(tmdb.cachedFor("tt0000002").id, "tmdb-10");
  assert.deepEqual(calls, []);
  assert.equal((await tmdb.collection(10)).name, "Test Saga");
});

test("the calendar's films: what is new or still to come in the collection of one they watched", async () => {
  assert.deepEqual(tmdb.latestOf("tt0000001").map((m) => [m.imdbId, m.after]), [["tt0000003", "One"]], "the old ones are not news");
  assert.equal(tmdb.latestOf("tt0000001", Date.parse("2003-06-01")).length, 2, "one that came out this year is");
  assert.deepEqual(tmdb.latestOf("tt0000099"), [], "nothing known: nothing said");
  calls.length = 0;
  assert.equal(await tmdb.learn(["tt0000001", "tt0000055", "tt0000056"]), 2);
  assert.deepEqual(calls.sort(), ["movie/tt0000055", "movie/tt0000056"], "one small question for each unknown film; the collection is fresh");
  assert.deepEqual(tmdb.latestOf("tt0000055").map((m) => m.imdbId), ["tt0000003"]);
  calls.length = 0;
  assert.equal(await tmdb.learn(["tt0000055", "tt0000056"]), 0, "a film TMDB does not know is not asked about again either");
  assert.deepEqual(calls, []);
});

test("a film that was still to come is part of it from its day on, before anybody asks TMDB again", async () => {
  const hit = tmdb._internals.db().data.colls[10];
  const was = hit.soon;
  try {
    hit.soon = was.map((m) => ({ ...m, date: new Date().toISOString().slice(0, 10) }));
    calls.length = 0;
    assert.deepEqual(tmdb.cachedFor("tt0000001").orders.release.map((e) => e.imdbId), ["tt0000001", "tt0000002", "tt0000003"]);
    assert.deepEqual((await tmdb.forTitle("tt0000001")).entries.map((e) => e.imdbId), ["tt0000001", "tt0000002", "tt0000003"]);
    assert.deepEqual(calls, []);
  } finally { hit.soon = was; }
});

test("a film in no collection is remembered as such; one TMDB cannot place is not", async () => {
  calls.length = 0;
  assert.equal(await tmdb.forTitle("tt0000077"), null);
  assert.deepEqual(calls, ["title/tt0000077"]);
  calls.length = 0;
  assert.equal(await tmdb.forTitle("tt0000077"), null);
  assert.deepEqual(calls, [], "the empty answer is kept a day");
  assert.equal(tmdb.cachedFor("tt0000077"), null);
});

test("a collection that came without one of its parts is asked for again the next day, a whole one after a week", async () => {
  const hit = tmdb._internals.db().data.colls;
  const parts = async () => (await tmdb.collection(10)).entries.map((e) => e.imdbId);
  hit[10].at = 0;
  dropped = 1;
  assert.equal(await tmdb.collection(10), null, "one part is no series");
  dropped = null;
  calls.length = 0;
  assert.equal(await tmdb.collection(10), null);
  assert.deepEqual(calls, [], "not at every look");
  hit[10].at -= 24 * 3600 * 1000;
  assert.deepEqual(await parts(), ["tt0000001", "tt0000002"]);
  hit[10].at -= 24 * 3600 * 1000;
  calls.length = 0;
  await parts();
  assert.deepEqual(calls, []);
});

test("TMDB failing: an old collection is still the answer", async () => {
  const hit = tmdb._internals.db().data.colls[10];
  hit.at = 0; // a month old
  failing = true;
  try {
    assert.equal((await tmdb.collection(10)).id, "tmdb-10");
  } finally {
    failing = false;
  }
  assert.equal(await tmdb.collection("nonsense"), null);
});

test("the names", () => {
  assert.equal(tmdb.cleanName("The Matrix Collection"), "The Matrix");
  assert.equal(tmdb.cleanName("Paddington Collection"), "Paddington");
  assert.equal(tmdb.cleanName("Toy Story"), "Toy Story");
});
