// A title has one score, wherever it is shown: the one on its page (media/scores.js). Through the
// real routes, on a private server; the world outside is the table `pages` below.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

const TEEN_WOLF = "tt1567432";
const FIGHT_CLUB = "tt0137523";
const OWNED = "tt2194499"; // About Time, a file of the library
const film = (n, more = {}) => ({ type: "movie", title: `Film ${n}`, year: 2010 + n, poster: `https://images.example/${n}.jpg`, synopsis: "s", rating: 7, genres: ["Drama"], imdbId: `tt910000${n}`, ...more });

const pages = {}; // "series/tt…" -> what Cinemeta's page says; one that is not here does not answer yet
const waiting = {}; // the same -> those who asked meanwhile
const asked = [];
const say = (at, meta) => { pages[at] = { meta: { name: "x", ...meta } }; for (const go of waiting[at] || []) go(pages[at]); };

let H, S, base, discover, profiles, memo;
const get = async (url) => { const r = await fetch(base + url); return { tag: r.headers.get("etag"), body: await r.json() }; };
const find = (o, id) => {
  if (!o || typeof o !== "object") return null;
  if (o.imdbId === id && "title" in o) return o;
  for (const k in o) { const hit = find(o[k], id); if (hit) return hit; }
  return null;
};
const until = async (what) => { for (let i = 0; i < 400; i++) { const x = await what(); if (x) return x; await new Promise((r) => setTimeout(r, 25)); } return assert.fail(`never: ${what}`); };

before(async () => {
  H = home();
  S = H.S;
  const show = { ...film(0), type: "show", title: "Teen Wolf", year: 2011, rating: 8.4, imdbId: TEEN_WOLF };
  fs.writeFileSync(path.join(H.root, "data", "cache", "discover.json"), JSON.stringify({ fetchedAt: Date.now(), v: 4, movies: [1, 2, 3, 4].map((n) => film(n)), shows: [show] }));
  const dir = path.join(H.movies, "About Time (2013)");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "About Time (2013).mkv"), "x");
  S("media/imdb").remember("About Time", "movie", 2013, OWNED);
  S("media/scanner").scan();
  discover = S("media/discover");
  discover._internals.setFetchJson((url) => {
    const at = (/meta\/((?:movie|series)\/tt\d+)\.json/.exec(url) || [])[1];
    if (!at) return Promise.resolve({ metas: [] });
    asked.push(at);
    return pages[at] ? Promise.resolve(pages[at]) : new Promise((go) => (waiting[at] = waiting[at] || []).push(go));
  });
  profiles = S("profiles");
  for (const id of ["ann", "bob"]) profiles._internals.store.data.profiles.push({ id, name: id, color: "#888", avatar: "x" });
  profiles.toggleWatchlist("ann", { stream: true, imdbId: TEEN_WOLF, type: "show", title: "Teen Wolf", rating: 8.4 }, true);
  S("media/similar")._internals.rows.set("movie|tt9100001", { items: [show, film(2)], source: "tmdb", at: Date.now(), algo: S("media/similar")._internals.ALGO });
  memo = S("lib/answermemo");
  base = await H.listen("routes/api", "routes/profiles", "routes/discover");
});

test("what somebody's opened page says of a title, Home and every list say from then on", async () => {
  await get("/api/home?profile=bob");
  await new Promise((r) => setTimeout(r, 300)); // (the first Home of a server sets its pool filling)
  memo.clear();
  const first = await get("/api/home?profile=bob");
  assert.equal(find(first.body, TEEN_WOLF).rating, 8.4, "all that is known until then");
  assert.equal((await get("/api/home?profile=bob")).tag, first.tag);

  say(`series/${TEEN_WOLF}`, { name: "Teen Wolf", releaseInfo: "2011", imdbRating: "7.7" });
  assert.equal((await get(`/api/discover/meta/series/${TEEN_WOLF}`)).body.rating, 7.7);

  const after = await get("/api/home?profile=bob");
  assert.notEqual(after.tag, first.tag, "the Home that was kept is out of date");
  assert.equal(find(after.body, TEEN_WOLF).rating, 7.7);
  for (const url of ["/api/home?slim=1&profile=ann", "/api/discover", "/api/profiles/ann/watchlist", "/api/profiles/ann/watchlist?slim=1", "/api/search?v=2&q=teen%20wolf", "/api/search?q=teen%20wolf", "/api/discover/similar/movie/tt9100001"]) {
    assert.equal((find((await get(url)).body, TEEN_WOLF) || {}).rating, 7.7, url);
  }
  const { personCredit } = S("routes/api")._internals;
  assert.equal(personCredit({ imdbId: TEEN_WOLF, type: "show", title: "Teen Wolf", rating: 8.4 }, { findLibrary: () => null }).rating, 7.7);
});

test("a page that says nothing new of what stands there leaves a kept Home alone", async () => {
  const first = await get("/api/home?profile=bob");
  const stamp = S("routes/api")._internals.homeStamp("bob");
  say("movie/tt9199999", { name: "Elsewhere", imdbRating: "5.5" });
  await get("/api/discover/meta/movie/tt9199999");
  assert.equal(S("routes/api")._internals.homeStamp("bob"), stamp);
  assert.equal((await get("/api/home?profile=bob")).tag, first.tag);
});

test("a title of the library has it too, not the number its file was given by its name", async () => {
  const mine = async () => (await get("/api/library")).body.movies.find((m) => m.imdbId === OWNED);
  assert.equal((await mine()).rating, null);
  say(`movie/${OWNED}`, { name: "About Time", releaseInfo: "2013", imdbRating: "7.8" });
  await get(`/api/discover/meta/movie/${OWNED}`);
  assert.equal((await mine()).rating, 7.8, "and the kept answer is out of date");
  const { id } = await mine();
  assert.equal((await get(`/api/item/${id}`)).body.rating, 7.8);
  // (the next scan lists it anew)
  fs.writeFileSync(path.join(H.movies, "About Time (2013)", "About Time (2013).en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nx\n");
  S("media/scanner").scan();
  assert.equal((await mine()).rating, 7.8);
});

test("a film and a series with the same number at the source: each its own", async () => {
  say(`movie/${FIGHT_CLUB}`, { name: "Fight Club", imdbRating: "8.8" });
  say(`series/${FIGHT_CLUB}`, { name: "Looney Tunes Classics", imdbRating: "6.1", videos: [] });
  await discover.meta("movie", FIGHT_CLUB);
  await discover.meta("series", FIGHT_CLUB);
  const { scoreOf } = S("media/scores");
  assert.equal(scoreOf({ type: "movie", imdbId: FIGHT_CLUB, rating: 8.4 }), 8.8);
  assert.equal(scoreOf({ type: "show", imdbId: FIGHT_CLUB }), 6.1);
});

test("what stands on Home and has no score yet is asked about behind it, once; then it has it", async () => {
  for (const n of [1, 2, 3, 4]) say(`movie/tt910000${n}`, { name: `Film ${n}`, imdbRating: `6.${n}` });
  await until(async () => { const { body } = await get("/api/home?profile=bob"); return [1, 2, 3, 4].every((n) => (find(body, `tt910000${n}`) || {}).rating === 6 + n / 10); });
  await get("/api/home?profile=bob");
  await new Promise((r) => setTimeout(r, 700));
  for (const n of [1, 2, 3, 4]) assert.equal(asked.filter((a) => a === `movie/tt910000${n}`).length, 1);
});

test("a page without a score shows the one the lists have", async () => {
  say("movie/tt9100007", { name: "Film 7", releaseInfo: "2026" });
  S("media/recs/titleindex").put({ id: "tt9100007", k: "movie", tm: 7, title: "Film 7", g: [], va: 7.503, vc: 3000 });
  assert.equal((await get("/api/discover/meta/movie/tt9100007")).body.rating, 7.5);
});

test("Top rated: in the order of the numbers on the cards", async () => {
  const { catalogStore, catalogCache, ratedLists, cacheKey } = discover._internals;
  for (const kept of [catalogCache, ratedLists]) kept.clear();
  const a = film(5, { rating: 9, released: "2015-01-01" });
  const b = film(6, { rating: 8, released: "2015-01-01" });
  catalogStore.set(cacheKey("movie", "top", null, 0), { at: Date.now(), items: [a, b], rawCount: 2 });
  say("movie/tt9100005", { name: "Film 5", imdbRating: "6" });
  await discover.meta("movie", "tt9100005");
  const { items } = (await get("/api/catalog?type=movie&category=top&page=0")).body;
  assert.deepEqual(items.map((i) => [i.imdbId, i.rating]), [["tt9100006", 8], ["tt9100005", 6]]);
});

test("a page's word stands over a list's, a new list's over an old one's, and nonsense is no score", () => {
  const { note, known } = S("media/scores");
  const id = "tt9200001";
  for (const bad of [null, "", "N/A", 0, -1, 11, NaN]) note("movie", id, bad);
  note("movie", "9200001", 7);
  note("episode", id, 7);
  assert.equal(known("movie", id), null);
  note("movie", id, "6.4");
  note("movie", id, 6.5);
  assert.equal(known("movie", id), 6.5);
  note("series", id, 3);
  note("movie", id, 6.1, { page: true });
  note("movie", id, 6.6);
  assert.equal(known("movie", id), 6.1);
  note("movie", id, 6.2, { page: true });
  assert.equal(known("movie", id), 6.2);
  assert.equal(known("show", id), 3);
});

test("the title index has it as well, however often TMDB is asked again: what is suggested goes by the number that is shown", () => {
  const index = S("media/recs/titleindex");
  const { qualityOf } = S("media/recs/features");
  const { note } = S("media/scores");
  const rec = (va) => ({ id: "tt9200002", k: "movie", tm: 22, title: "Loved by few", g: [], va, vc: 5000 });
  index.put(rec(8.1));
  const before = qualityOf(index.get("tt9200002"));
  note("movie", "tt9200002", 6.3);
  assert.equal(index.get("tt9200002").va, 6.3);
  assert.ok(qualityOf(index.get("tt9200002")) < before);
  index.put(rec(8.2));
  assert.equal(index.get("tt9200002").va, 6.3);
  note("series", "tt9200002", 9.9);
  assert.equal(index.get("tt9200002").va, 6.3, "a series of that number is another title");
});

test("where only TMDB's number is known the library and Home show that one, and follow it when it changes", async () => {
  const index = S("media/recs/titleindex");
  const id = "tt9200003";
  const dir = path.join(H.movies, "Rare One (2014)");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Rare One (2014).mkv"), "x");
  S("media/imdb").remember("Rare One", "movie", 2014, id);
  S("media/scanner").scan();
  const mine = async () => (await get("/api/library")).body.movies.find((m) => m.imdbId === id).rating;
  assert.equal(await mine(), null);
  const put = (va, vc = 5000) => index.put({ id, k: "movie", tm: 23, title: "Rare One", g: [], va, vc });
  S("media/scores").onHome("bob", [{ type: "movie", imdbId: id }]);
  const stamp = S("routes/api")._internals.homeStamp;
  const first = stamp("bob");
  put(7.36);
  assert.equal(await mine(), 7.4);
  assert.notEqual(stamp("bob"), first);
  put(7.8);
  assert.equal(await mine(), 7.8);
  const last = stamp("bob");
  put(7.8);
  assert.equal(stamp("bob"), last, "the same again is no news");
});

test("a server that never kept them: once, from the pages and lists it has on file", async () => {
  const scores = S("media/scores");
  const { catalogStore, metaCache } = discover._internals;
  catalogStore.set("movie|top||50", { at: 1, items: [film(8, { rating: 7.1, imdbId: "tt9300001" }), film(9, { rating: 7.2, imdbId: "tt9300002" })], rawCount: 2 });
  metaCache.set("movie|tt9300002", { at: Date.now(), v: 4, data: { id: "tt9300002", imdbId: "tt9300002", type: "movie", title: "Film 9", rating: 7.4 } });
  await scores.seed();
  assert.deepEqual(["tt9300001", "tt9300002"].map((id) => scores.known("movie", id)), [7.1, 7.4]);
  catalogStore.set("movie|top||50", { at: 2, items: [film(8, { rating: 1, imdbId: "tt9300003" })], rawCount: 1 });
  await scores.seed();
  assert.equal(scores.known("movie", "tt9300003"), null, "not at every start");
});
