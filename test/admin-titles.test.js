// "Is it safe to delete?" in the admin: who watched a title, and who is in the middle of
// it, whichever of its files they played and whatever that file was called then.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

const ADMIN = "private-test-admin";
let H, base, scanner, imdb, profiles, inuse;
const people = {};
const write = (dir, name, bytes = 40000) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes, 1)); return path.join(dir, name); };
const admin = async (url) => (await fetch(base + url, { headers: { "X-Admin-Password": ADMIN } })).json();
// (what is 0 or false goes unsaid)
const line = async (id) => ({ watched: 0, midway: 0, playing: false, ...(await admin("/api/admin/titles")).titles.find((t) => t.id === id) });
const page = (id) => admin(`/api/admin/titles/${id}`);
const said = ({ watched, midway, playing }) => ({ watched, midway, playing });

before(async () => {
  H = home({ adminPassword: ADMIN });
  scanner = H.S("media/scanner"); imdb = H.S("media/imdb"); profiles = H.S("profiles"); inuse = H.S("lib/inuse");
  for (const name of ["Dana", "Avi"]) people[name] = profiles._internals.store.data.profiles[profiles._internals.store.data.profiles.push({ id: `p-${name}`, name, color: "#112233", avatar: "x" }) - 1].id;
  base = await H.listen("routes/admin", "routes/admin-overview");
});

const twoVersions = (title, year, imdbId) => {
  const dir = path.join(H.movies, `${title} (${year})`);
  write(dir, `${title} (${year}) 1080p.mkv`, 60000);
  write(dir, `${title} (${year}) 720p.mkv`);
  if (imdbId) imdb.remember(title, "movie", year, imdbId);
  scanner.scan();
  const film = scanner.index.movies.find((m) => m.title === title);
  assert.equal(film.copies.length, 1, "two versions of one film");
  return { film, other: film.copies[0] };
};

for (const [title, imdbId] of [["Known Film", "tt7000001"], ["Unknown Film", null]]) {
  test(`a film's other version counts as the film (${imdbId ? "its IMDb id is known" : "nobody knows its IMDb id"})`, async () => {
    const { film, other } = twoVersions(title, 2019, imdbId);
    assert.deepEqual(said(await line(film.id)), { watched: 0, midway: 0, playing: false });
    profiles.setProgress(people.Dana, other, 2400, 6000);
    assert.deepEqual(said(await line(film.id)), { watched: 0, midway: 1, playing: false }, "Dana is in the middle of it");
    assert.deepEqual(said(await page(film.id)), { watched: 0, midway: 1, playing: false }, "the question before Delete says so too");
    profiles.setProgress(people.Avi, other, 5990, 6000);
    assert.deepEqual(said(await line(film.id)), { watched: 1, midway: 1, playing: false });
    const now = await page(film.id);
    assert.deepEqual(now.watchers.map((w) => [w.name, w.last.finished]).sort(), [["Avi", true], ["Dana", false]]);
    // Dana goes on in the first file: still one person
    profiles.setProgress(people.Dana, film.id, 3000, 6000);
    assert.equal((await line(film.id)).midway, 1);
    assert.equal((await page(film.id)).watchers.length, 2);
    // both of them saw it to the end, each in another file: two people
    profiles.setProgress(people.Dana, film.id, 5995, 6000);
    assert.deepEqual(said(await line(film.id)), { watched: 2, midway: 0, playing: false });
    assert.deepEqual(said(await page(film.id)), { watched: 2, midway: 0, playing: false });
    inuse.touch(other);
    assert.equal((await line(film.id)).playing, true, "somebody is playing the other version now");
    assert.equal((await page(film.id)).playing, true);
  });
}

test("a film watched as a stream, before it was downloaded, is a film somebody watched", async () => {
  profiles.setProgress(people.Dana, "stream|tt7000002", 5990, 6000, { imdbId: "tt7000002", type: "movie", title: "Streamed First" });
  write(path.join(H.movies, "Streamed First (2018)"), "Streamed First (2018).mkv");
  imdb.remember("Streamed First", "movie", 2018, "tt7000002");
  scanner.scan();
  const film = scanner.index.movies.find((m) => m.title === "Streamed First");
  assert.equal((await line(film.id)).watched, 1);
  assert.deepEqual((await page(film.id)).watchers.map((w) => w.name), ["Dana"]);
});

test("an episode whose file got another name since keeps who watched it", async () => {
  const season = path.join(H.shows, "Renamed Show", "Season 01");
  const old = write(season, "Renamed Show S01E01 720p.mkv");
  write(season, "Renamed Show S01E02.mkv");
  imdb.remember("Renamed Show", "show", null, "tt7000003");
  scanner.scan();
  profiles.setProgress(people.Avi, scanner.idForPath(old), 1190, 1200);
  fs.renameSync(old, path.join(season, "Renamed Show S01E01 1080p.mkv"));
  scanner.scan();
  const show = scanner.index.shows.find((s) => s.title === "Renamed Show");
  assert.equal((await line(show.id)).watched, 1);
  const p = await page(show.id);
  assert.deepEqual(p.list[0].episodes.map((e) => e.watched), [1, 0]);
  assert.deepEqual(p.watchers.map((w) => [w.name, w.finished, w.last.episode]), [["Avi", 1, "S1 E1"]]);
});
