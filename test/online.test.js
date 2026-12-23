// The titles on disk get their words and posters from TVMaze, TMDB and Wikipedia
// (src/media/online.js): what happens when one of them is slow, down, or says nothing. The network is
// made up and the clock hurried.
"use strict";
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const hurry = require("./support/clock");
const home = require("./support/home");

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
let H, online, store, net, asked;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(8000, 7)]);
const picture = () => new Response(jpg, { status: 200, headers: { "content-type": "image/jpeg" } });
const offline = () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
const film = (title, year = 2010) => ({ type: "movie", title, year });
const show = (title) => ({ type: "show", title });
const tvmaze = (name) => json({ name, genres: ["Drama"], summary: `<p>${name} is a show.</p>`, status: "Ended", premiered: "2010-01-01", rating: { average: 8 } });
// so much time goes by (what is on file gets older, and nobody is refused any more)
const later = (ms) => {
  for (const e of Object.values(store.data)) e.fetchedAt -= ms;
  H.S("lib/upstream")._internals._reset();
};
const kept = (type, title) => store.data[`${type}|${title.toLowerCase()}`];

before(() => {
  H = home({ onlineMetadata: true });
  online = H.S("media/online");
  store = online._internals.store;
});
beforeEach(() => {
  for (const k of Object.keys(store.data)) delete store.data[k];
  H.S("lib/upstream")._internals._reset();
  H.config.TMDB_KEY = null;
  asked = [];
  net = offline;
  global.fetch = async (url) => { asked.push(new URL(String(url))); return net(new URL(String(url))); };
});
afterEach(() => { net = offline; });

test("films and shows are looked up side by side: a house's shows do not wait for its films", async (t) => {
  hurry(t);
  H.config.TMDB_KEY = "k";
  net = (u) => {
    if (u.host === "api.tvmaze.com") return tvmaze(u.searchParams.get("q"));
    if (/search\/movie/.test(u.pathname)) return json({ results: [{ id: 7, title: u.searchParams.get("query") }] });
    return json({ id: 7, title: "A film", overview: "A film.", genres: [], release_date: "2010-01-01" });
  };
  const films = Array.from({ length: 40 }, (_, i) => film(`Film ${i}`));
  const pass = online.enrich([...films, show("Lost"), show("Fargo")]);
  await new Promise((r) => setTimeout(r, 5000));
  const early = [kept("show", "Lost"), kept("show", "Fargo"), kept("movie", "Film 39")].map(Boolean);
  await pass;
  assert.deepEqual(early, [true, true, false], "within seconds, with most films still to come");
  assert.ok(kept("movie", "Film 39"));
  // no more than TVMaze allows: 20 questions in 10 seconds
  assert.equal(asked.filter((u) => u.host === "api.tvmaze.com").length, 2);
});

test("a poster that could not be fetched is tried again the next day, also when ten others are gone for good", async (t) => {
  hurry(t, 50);
  const now = Date.now();
  const entry = (n, failedAt) => { store.data[`movie|film ${n}`] = { matchedTitle: `Film ${n}`, genres: [], synopsis: "x", posterUrl: `https://upload.wikimedia.org/${n}.jpg`, poster: null, posterFailedAt: failedAt, fetchedAt: now - 3 * DAY }; };
  for (let n = 1; n <= 10; n++) entry(n, now - HOUR); // tried an hour ago
  entry(11, now - 2 * DAY);
  net = () => picture();
  await online.enrich(Array.from({ length: 11 }, (_, i) => film(`Film ${i + 1}`)));
  assert.deepEqual(asked.map((u) => u.pathname), ["/11.jpg"], "the one that is due, and only that one");
  assert.ok(kept("movie", "Film 11").poster);
});
