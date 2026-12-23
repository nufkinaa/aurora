// What the short answers of src/routes/api.js say to one person: the titles under an empty search
// box, whose file a catalogue title is, a title's own page.
"use strict";
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DAY = 24 * 3600 * 1000;
const H = require("./support/home")();
const { S } = H;
let base, scanner, profiles, imdb;
const film = (name, ...files) => {
  const dir = path.join(H.movies, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files.length ? files : [name]) fs.writeFileSync(path.join(dir, `${f}.mp4`), "x");
};
const episodes = (dir, ...files) => {
  fs.mkdirSync(path.join(H.shows, dir), { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(H.shows, dir, f), "x");
};
const get = async (url) => (await fetch(base + url)).json();
const titled = (title) => scanner.index.movies.find((m) => m.title === title);
// (straight into the history: a finish of long ago cannot be saved over the API)
const watched = (who, id, { finished = true, days = 0 } = {}) => {
  const duration = 6000;
  profiles.getProgress(who)[id] = { position: finished ? duration : 1200, duration, finished, updatedAt: Date.now() - days * DAY };
  profiles.markProgress(who, []); // (as every save does: what is kept of this person is asked for anew)
};

before(async () => {
  film("Harbour Lights (2020)");
  film("Two Files (2021)", "Two Files (2021)", "Two Files (2021) (2)");
  film("Up (2009)");
  film("Her (2013)");
  for (let i = 1; i <= 14; i++) film(`Loud Film ${i} (2015)`);
  film("Quiet Cartoon (2016)");
  film("Long Road (2018)");
  film("Long Road Extended (2018)");
  episodes("Harbour Town (2019)", "Harbour Town S01E01.mkv", "Harbour Town S01E02.mkv");
  episodes("Harbour Town UK (2019)", "Harbour Town S01E03.mkv");
  scanner = S("media/scanner");
  scanner.scan();
  profiles = S("profiles");
  imdb = S("media/imdb");
  const { store } = profiles._internals;
  for (const id of ["ann", "bob", "cat"]) store.data.profiles.push({ id, name: id, color: "#888", avatar: "x" });
  store.data.profiles.push({ id: "kid", name: "kid", color: "#888", avatar: "x", kids: { maxAge: 7 } });
  base = await H.listen("routes/api");
});
beforeEach(() => { for (const id of ["ann", "bob", "cat", "kid"]) delete profiles._internals.store.data.state[id]; });

const popular = async (who) => (await get(`/api/popular?profile=${who}`)).items.map((i) => i.title);

const rate = (title, year, imdbId, c, a) => {
  imdb.remember(title, "movie", year, imdbId);
  S("media/discover")._internals.certStore.data[imdbId] = { c, a, v: 2, t: "movie", n: title, y: year, at: Date.now() };
};
const rateAll = () => {
  for (let i = 1; i <= 14; i++) rate(`Loud Film ${i}`, 2015, `tt92000${10 + i}`, "R", 17);
  rate("Quiet Cartoon", 2016, "tt9200099", "G", 0);
};

test("popular: a film I finished two months ago is not offered to me because somebody else watches it now", async () => {
  const id = titled("Harbour Lights").id;
  watched("ann", id, { days: 60 });
  watched("bob", id, { finished: false });
  assert.deepEqual(await popular("ann"), []);
  assert.deepEqual(await popular("cat"), ["Harbour Lights"], "for somebody who has not seen it, it is");
});

test("popular: a film whose second file was played counts, and counts as seen", async () => {
  const [other] = scanner.filmCopiesOf(titled("Two Files").id);
  watched("bob", other.id);
  assert.deepEqual(await popular("cat"), ["Two Files"]);
  assert.deepEqual(await popular("bob"), []);
});

test("popular: a child gets the household's titles for its age, not what is left of the grown-ups' first twelve", async () => {
  rateAll();
  for (const who of ["ann", "bob"]) for (let i = 1; i <= 14; i++) watched(who, titled(`Loud Film ${i}`).id);
  watched("cat", titled("Quiet Cartoon").id);
  assert.deepEqual(await popular("kid"), ["Quiet Cartoon"]);
});

test("Children mode on a parent's account: the child's half-watched film is there, however much the parent watched since", async () => {
  rateAll();
  for (let i = 1; i <= 14; i++) watched("kid", titled(`Loud Film ${i}`).id, { finished: false, days: 1 });
  watched("kid", titled("Quiet Cartoon").id, { finished: false, days: 5 });
  const row = (await get("/api/home?profile=kid")).rows.find((r) => r.id === "continue");
  assert.deepEqual(row && row.items.map((i) => i.title), ["Quiet Cartoon"]);
});

test("opening a film's page changes nobody's Home: the same bytes, so a device that has them downloads nothing", async () => {
  const before = JSON.stringify(await get("/api/home"));
  assert.match(before, /Harbour Lights/);
  assert.equal((await get(`/api/item/${titled("Harbour Lights").id}`)).age, null, "the page says its age rating (unknown here)");
  S("lib/answermemo").clear();
  assert.equal(JSON.stringify(await get("/api/home")), before);
});

test("kept Homes are looked at every three seconds: what is trending is compared with the library until it is there, not each time", (t) => {
  const { homeStamp } = S("routes/api")._internals;
  let there = null;
  const asked = t.mock.method(S("media/discover"), "trendingCached", () => there).mock;
  const before = homeStamp("ann");
  assert.equal(homeStamp("ann"), before);
  there = { movies: [], shows: [] };
  const after = homeStamp("ann");
  assert.notEqual(after, before, "a Home made without it is made again");
  const n = asked.callCount();
  for (let i = 0; i < 120; i++) assert.equal(homeStamp("ann"), after);
  assert.equal(asked.callCount(), n);
});

test("library/for: another title that only begins with the same letters is not the one we have", async () => {
  imdb.remember("Up", "movie", 2009, "tt1049413");
  const ask = async (imdbId, title, year) => (await get(`/api/library/for?type=movie&imdbId=${imdbId}&title=${encodeURIComponent(title)}&year=${year}`)).item;
  assert.equal((await ask("tt1049413", "Up", 2009)).title, "Up");
  assert.equal(await ask("tt1193138", "Up in the Air", 2009), null, "both IMDb numbers are known, and they differ");
  assert.equal(await ask("tt1267297", "Hercules", 2014), null, "Her is no word of Hercules");
});

test("popular: one film in two folders is one card, and everybody who watched either counts for it", async () => {
  for (const name of ["Long Road", "Long Road Extended"]) imdb.remember(name, "movie", 2018, "tt9300001");
  watched("ann", titled("Long Road").id, { finished: false, days: 3 });
  watched("bob", titled("Long Road Extended").id, { finished: false, days: 3 });
  watched("bob", titled("Harbour Lights").id, { finished: false });
  assert.deepEqual(await popular("cat"), ["Long Road", "Harbour Lights"]);
});

test("popular: a series everybody watches as it comes counts, though the files they saw were tidied away", async () => {
  const show = scanner.index.shows.find((x) => x.title === "Harbour Town");
  imdb.remember("Harbour Town", "show", 2019, "tt9300002");
  watched("cat", titled("Harbour Lights").id, { finished: false });
  for (const who of ["ann", "bob"]) {
    watched(who, "goneepisode0", { days: 2 });
    profiles.stateOf(who).titles["tt9300002:1:0"] = { ...profiles.getProgress(who).goneepisode0, itemId: "goneepisode0" };
  }
  assert.ok(show, "the next one waits in the library");
  assert.deepEqual(await popular("cat"), ["Harbour Town", "Harbour Lights"]);
});

test("library/for: a show that lies in two folders: the episode of either is ours", async () => {
  for (const name of ["Harbour Town", "Harbour Town UK"]) imdb.remember(name, "show", 2019, "tt9300002");
  const ask = async (episode) => ((await get(`/api/library/for?type=series&imdbId=tt9300002&title=Harbour%20Town&year=2019&season=1&episode=${episode}`)).item || {}).episode;
  assert.deepEqual([await ask(1), await ask(2), await ask(3), await ask(4)], [1, 2, 3, undefined]);
});

test("the file I chose of a film's two stays the one I chose when the server learns, or corrects, which film it is", async () => {
  const film = titled("Two Files");
  const [second] = scanner.filmCopiesOf(film.id);
  const opens = async () => (await get(`/api/item/${film.id}?profile=ann`)).id;
  assert.equal(await opens(), film.id);
  S("media/versions").choose("ann", second.id);
  assert.equal(await opens(), second.id);
  imdb.remember("Two Files", "movie", 2021, "tt9300003");
  assert.equal(await opens(), second.id, "its IMDb number learnt");
  imdb.remember("Two Files", "movie", 2021, "tt9300004");
  assert.equal(await opens(), second.id, "another film after all (media/librarywarm.js)");
  S("media/versions").choose("ann", film.id);
  assert.equal(await opens(), film.id, "a new choice is the one that counts");
});

test("a film on two drives plays from the one that answers", async (t) => {
  const film = titled("Two Files");
  const [second] = scanner.filmCopiesOf(film.id);
  const pathOf = (id) => scanner.resolve(id).path;
  const away = new Set();
  const drives = S("lib/drives");
  t.mock.method(drives, "onPath", () => ({ network: true }));
  t.mock.method(drives, "unavailableFor", (abs) => (away.has(abs) ? { code: "drive-down", message: "The drive is not answering." } : null));
  const ask = async (more = "") => { const it = await get(`/api/item/${film.id}?profile=ann${more}`); return [it.id, !!it.unavailable]; };
  assert.deepEqual(await ask(), [film.id, false]);
  away.add(pathOf(film.id));
  assert.deepEqual(await ask(), [second.id, false]);
  assert.deepEqual(await ask("&exact=1"), [film.id, true], "a watch party plays what the host plays");
  away.add(pathOf(second.id));
  assert.deepEqual(await ask(), [film.id, true], "neither answers: it is said, as before");
  away.delete(pathOf(film.id));
  S("media/versions").choose("ann", second.id);
  assert.deepEqual(await ask(), [film.id, false], "the chosen one is away: the other plays meanwhile");
  away.clear();
  assert.deepEqual(await ask(), [second.id, false]);
});

// ("Next for you": shows of My List with an episode of these days; the catalogue is filled by hand)
const follow = (who, n, { id, title, c, a }) => {
  const discover = S("media/discover");
  const imdbId = `tt94${id}${String(n).padStart(3, "0")}`;
  const day = (back) => new Date(Date.now() - back * DAY).toISOString();
  discover._internals.metaCache.set(`series|${imdbId}`, { at: Date.now(), data: { imdbId, type: "show", title: `${title} ${n}`, year: 2024, poster: "p.jpg", seasons: [{ number: 1, episodes: [{ season: 1, episode: 1, released: day(n) }] }] } });
  discover._internals.certStore.data[imdbId] = { c, a, v: 2, t: "series", n: `${title} ${n}`, y: 2024, at: Date.now() };
  profiles.stateOf(who).watchlist.push({ imdbId, type: "show", title: `${title} ${n}`, year: 2024 });
  return imdbId;
};
const nextForYou = async (who) => ((await get(`/api/home?profile=${who}`)).rows.find((r) => r.id === "new-episodes") || { items: [] }).items.map((i) => i.title);

test("Next for you: an episode seen from the library does not come back as new when its file is tidied away", async () => {
  const imdbId = follow("ann", 1, { id: 1, title: "Weekly", c: "TV-14", a: 14 });
  assert.deepEqual(await nextForYou("ann"), ["Weekly 1"]);
  // (what the history holds of it: the library's id of then, and the title)
  const row = { position: 2400, duration: 2400, finished: true, updatedAt: Date.now() - 3 * DAY };
  profiles.getProgress("ann")["goneepisode1"] = row;
  profiles.stateOf("ann").titles[`${imdbId}:1:1`] = { ...row, itemId: "goneepisode1" };
  S("lib/answermemo").clear();
  assert.deepEqual(await nextForYou("ann"), []);
});

test("Next for you in Children mode: the child's show is there behind more of the parent's than the row holds", async () => {
  for (let n = 1; n <= 24; n++) follow("kid", n, { id: 2, title: "Grown", c: "TV-MA", a: 17 });
  follow("kid", 30, { id: 3, title: "Cartoon", c: "TV-Y", a: 0 });
  assert.deepEqual(await nextForYou("kid"), ["Cartoon 30"]);
});
