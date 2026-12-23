// The titles on disk get their words and posters from TVMaze, TMDB and Wikipedia
// (src/media/online.js): what happens when one of them is slow, down, or says nothing. The network is
// made up and the clock hurried.
"use strict";
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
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

test("a film found through Wikipedia gets TMDB's rating once there is a TMDB key; another film of the name is not taken for it", async (t) => {
  hurry(t, 50);
  const now = Date.now();
  const wiki = (title, year) => ({ matchedTitle: `${title} (${year} film)`, genres: ["Drama"], synopsis: "From Wikipedia.", rating: null, year, poster: "a.jpg", fetchedAt: now - 40 * DAY });
  store.data["movie|dune"] = wiki("Dune", 2021);
  store.data["movie|solaris"] = wiki("Solaris", 1972);
  H.config.TMDB_KEY = "k";
  const tmdb = { Dune: { id: 438631, title: "Dune", overview: "Paul goes to Arrakis.", vote_average: 7.8, release_date: "2021-09-15", genres: [] }, Solaris: { id: 2103, title: "Solaris", overview: "Clooney.", vote_average: 6, release_date: "2002-11-27", genres: [] } };
  net = (u) => (/search\/movie/.test(u.pathname) ? json({ results: [tmdb[u.searchParams.get("query")]] }) : json(Object.values(tmdb).find((m) => u.pathname.endsWith(`/${m.id}`))));
  await online.refresh([film("Dune", 2021), film("Solaris", null)]);
  assert.equal(online.get("movie", "Dune").rating, 7.8);
  assert.equal(online.get("movie", "Dune").synopsis, "Paul goes to Arrakis.");
  assert.deepEqual([online.get("movie", "Solaris").rating, online.get("movie", "Solaris").synopsis], [null, "From Wikipedia."], "1972's stays 1972's");
});

test("the internet away while a new library is looked up: asked again within hours, not in a week", async (t) => {
  hurry(t, 50);
  const items = [...Array.from({ length: 12 }, (_, i) => film(`Film ${i}`)), show("Lost")];
  await online.enrich(items);
  assert.equal(online.get("show", "Lost"), null);
  const before = asked.length;
  assert.ok(before < 12, `a provider that does not answer is not asked about every title (${before})`);
  await online.enrich(items.slice(0, 5));
  assert.equal(asked.length, before, "nor at every scan");
  net = (u) => {
    if (u.host === "api.tvmaze.com") return tvmaze(u.searchParams.get("q"));
    if (/api\.php/.test(u.pathname)) return json({ query: { search: [{ title: u.searchParams.get("srsearch").replace(/ 2010 film$/, "") }] } });
    const title = decodeURIComponent(u.pathname.split("/").pop()).replace(/_/g, " ");
    return json({ title, extract: `${title} is a 2010 American drama film.` });
  };
  later(2 * HOUR);
  await online.enrich(items);
  for (const { type, title } of items) assert.ok(online.get(type, title), `${title} has its words`);
});

test("a title nobody knows is still left alone for a week", async (t) => {
  hurry(t, 50);
  net = (u) => (u.host === "api.tvmaze.com" ? json({}, 404) : json({ query: { search: [] } }));
  const items = [show("Grandma's birthday"), film("Summer in the garden", null)];
  await online.enrich(items);
  assert.equal(asked.length, 2);
  later(30 * HOUR);
  await online.enrich(items);
  assert.equal(asked.length, 2);
});

// TVMaze as it is: a name alone is answered with the newest show of it, a search with all of them.
const tvmazeOf = (shows) => (u) => {
  const of = shows.filter(([name]) => name === u.searchParams.get("q"))
    .map(([name, year]) => ({ name, genres: ["Comedy"], summary: `<p>${name} of ${year}.</p>`, status: "Ended", premiered: `${year}-09-16`, rating: { average: 8 }, image: { original: `https://static.tvmaze.com/${name}-${year}.jpg` } }));
  if (u.host === "static.tvmaze.com") return picture();
  if (/singlesearch/.test(u.pathname)) return of.length ? json(of[0]) : json({}, 404);
  return json(of.map((show) => ({ score: 1, show })));
};

test("a show whose folder says its year gets the words of that year's show, not of its remake", async (t) => {
  hurry(t, 50);
  const scanner = H.S("media/scanner");
  for (const name of ["Frasier (1993)", "Ghosts", "The Office", "The Office (2001)", "Fargo (2017)"]) {
    const dir = path.join(H.shows, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "S01E01.mkv"), "x");
  }
  net = tvmazeOf([["Frasier", 2023], ["Frasier", 1993], ["Ghosts", 2021], ["Ghosts", 2019], ["The Office", 2005], ["The Office", 2001], ["Fargo", 2014]]);
  // (every scan is followed by a look at what it found, and what came in by a scan)
  for (let i = 0; i < 3; i++) { scanner.scan(); await online.enrich(scanner.allItems()); }
  scanner.scan();
  const shows = scanner.allItems().filter((s) => s.type === "show");
  assert.deepEqual(shows.map((s) => [s.title, s.year, s.synopsis]).sort(), [
    ["Fargo", 2017, "Fargo of 2014."], // (the year of its third season: there is one Fargo)
    ["Frasier", 1993, "Frasier of 1993."],
    ["Ghosts", 2021, "Ghosts of 2021."],
    ["The Office", 2001, "The Office of 2001."],
    ["The Office", 2005, "The Office of 2005."],
  ]);
  assert.equal(new Set(shows.map((s) => s.cover)).size, 5, "a poster each");
  const before = asked.length;
  await online.enrich(scanner.allItems());
  assert.equal(asked.length, before, "and that is that");
});

test("the posters are back the day after the cache was left behind (a new machine) or emptied", async (t) => {
  hurry(t, 50);
  net = tvmazeOf([["Lost", 2004]]);
  await online.enrich([show("Lost")]);
  const file = () => online.posterFile(online.get("show", "Lost").poster);
  assert.ok(file());
  fs.unlinkSync(file());
  await online.refresh([show("Lost")]);
  assert.ok(file(), "the picture of the card is there again");
  const before = asked.length;
  await online.refresh([show("Lost")]);
  assert.equal(asked.length, before, "nothing to do the day after");
});

test("the daily round after a remake came out: the show and the film on the disk stay what they are, and are still kept up", async (t) => {
  hurry(t, 50);
  H.config.TMDB_KEY = "k";
  const old = Date.now() - 40 * DAY;
  store.data["show|matlock"] = { matchedTitle: "Matlock", genres: ["Crime"], synopsis: "Andy Griffith.", rating: 7, status: "Ended", year: 1986, poster: "a.jpg", fetchedAt: old };
  store.data["movie|how to train your dragon"] = { matchedTitle: "How to Train Your Dragon", genres: ["Animation"], synopsis: "Drawn.", rating: 7.8, year: 2010, poster: "b.jpg", fetchedAt: old };
  const shows = tvmazeOf([["Matlock", 2024], ["Matlock", 1986]]);
  net = (u) => {
    if (/tvmaze/.test(u.host)) return shows(u);
    const film = { id: 1087192, title: "How to Train Your Dragon", overview: "With actors.", vote_average: 8, release_date: "2025-06-06", genres: [] };
    return json(/search\/movie/.test(u.pathname) ? { results: [film] } : film);
  };
  const items = [show("Matlock"), film("How to Train Your Dragon", null)];
  await online.refresh(items);
  assert.equal(online.get("movie", items[1].title).synopsis, "Drawn.");
  const { year, synopsis, rating } = online.get("show", "Matlock");
  assert.deepEqual([year, synopsis, rating], [1986, "Matlock of 1986.", 8], "the show of that year, looked at again");
});

test("two films of one name without a TMDB key: each its own words", async (t) => {
  hurry(t, 50);
  net = (u) => {
    if (/api\.php/.test(u.pathname)) return json({ query: { search: [{ title: `Dune (${/\d{4}/.exec(u.searchParams.get("srsearch"))[0]} film)` }] } });
    const year = /\d{4}/.exec(u.pathname)[0];
    return json({ title: `Dune (${year} film)`, extract: `Dune is a ${year} American epic film.` });
  };
  const dunes = [film("Dune", 1984), film("Dune", 2021)];
  for (let i = 0; i < 2; i++) await online.enrich(dunes);
  assert.deepEqual(dunes.map((d) => online.get("movie", "Dune", d.year).synopsis), ["Dune is a 1984 American epic film.", "Dune is a 2021 American epic film."]);
});

test("a folder typed without the accents gets its words: Shogun is Shōgun, Amelie is Amélie", async (t) => {
  hurry(t, 50);
  H.config.TMDB_KEY = "k";
  const films = { Amelie: { id: 194, title: "Amélie", overview: "In Paris.", genres: [], release_date: "2001-04-25" }, "Aeon Flux": { id: 8202, title: "Æon Flux", overview: "In Bregna.", genres: [], release_date: "2005-11-30" } };
  net = (u) => {
    if (u.host === "api.tvmaze.com") return tvmaze("Shōgun");
    if (/search\/movie/.test(u.pathname)) return json({ results: [films[u.searchParams.get("query")]] });
    if (/themoviedb/.test(u.host)) return json(Object.values(films).find((f) => u.pathname.endsWith(`/${f.id}`)));
    return json({ query: { search: [] } });
  };
  await online.enrich([show("Shogun"), film("Amelie", 2001), film("Aeon Flux", 2005)]);
  assert.equal(online.get("show", "Shogun")?.synopsis, "Shōgun is a show.");
  assert.equal(online.get("movie", "Amelie")?.synopsis, "In Paris.");
  assert.equal(online.get("movie", "Aeon Flux")?.synopsis, "In Bregna.");
});

test("Wikipedia too busy to search: not 'no such film', and the film is asked for again within hours", async (t) => {
  hurry(t, 50);
  let busy = true;
  net = (u) => {
    if (/api\.php/.test(u.pathname)) return json(busy ? { error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy. Please try again later." } } : { query: { search: [{ title: "Footnote (film)" }] } });
    return json({ title: "Footnote (film)", extract: "Footnote is a 2011 Israeli drama film." });
  };
  await online.enrich([film("Footnote", 2011)]);
  busy = false;
  later(2 * HOUR);
  await online.enrich([film("Footnote", 2011)]);
  assert.equal(online.get("movie", "Footnote")?.year, 2011);
});

test("TMDB away and Wikipedia without the film: that is not 'no such film'", async (t) => {
  hurry(t, 50);
  H.config.TMDB_KEY = "k";
  let up = false;
  net = (u) => {
    if (!/themoviedb/.test(u.host)) return json({ query: { search: [] } });
    if (!up) return json({}, 503);
    return /search\/movie/.test(u.pathname) ? json({ results: [{ id: 9, title: "Footnote" }] }) : json({ id: 9, title: "Footnote", overview: "A father and a son.", genres: [], release_date: "2011-06-02" });
  };
  await online.enrich([film("Footnote", 2011)]);
  assert.equal(online.get("movie", "Footnote"), null);
  up = true;
  later(2 * HOUR);
  await online.enrich([film("Footnote", 2011)]);
  assert.equal(online.get("movie", "Footnote").synopsis, "A father and a son.");
});

test("the daily round while the internet is away: nothing counts as looked at, and it is made again in an hour", async (t) => {
  hurry(t, 50);
  const old = Date.now() - 40 * DAY;
  const names = Array.from({ length: 30 }, (_, i) => `Show ${i}`);
  for (const n of names) store.data[`show|${n.toLowerCase()}`] = { matchedTitle: n, genres: ["Drama"], synopsis: "x", rating: 7, status: "Ended", year: 2010, poster: "a.jpg", fetchedAt: old };
  await assert.rejects(online.refresh(names.map(show)), /do not answer/); // (lib/daily.js asks again an hour after an error)
  assert.ok(asked.length <= 5, `${asked.length} asked`);
  await assert.rejects(online.refresh([show("Show 0")]), /do not answer/, "a house with one show too");
  assert.equal(names.filter((n) => kept("show", n).checkedAt).length, 0);
  later(HOUR);
  net = tvmazeOf(names.map((n) => [n, 2010]));
  assert.deepEqual(await online.refresh(names.map(show)), { asked: 30, changed: 30 });
  assert.equal(online.get("show", "Show 7").rating, 8);
});
