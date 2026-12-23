// "Ready to watch" on Home (src/media/readyrow.js) once somebody has been at the title, and what
// an id of the library was after its file went (src/media/gonetitles.js), where a title has
// several files or very many episodes.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

let H, base, downloads, scanner, profiles;
const ann = { id: "aaaaaaaaaaaa", name: "Ann", createdAt: Date.now(), prefs: {} };
const HOUR = 3600e3;
const write = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(4096, 7)); return file; };
const film = (name, year, imdbId, ...qualities) => {
  const files = qualities.map((q) => write(path.join(H.movies, `${name} (${year})`, `${name} (${year}) ${q}.mkv`)));
  H.S("media/imdb").remember(name, "movie", year, imdbId);
  scanner.scan();
  return files;
};
let n = 0;
const landed = (destPath, hours, over) => {
  const at = new Date(Date.now() - hours * HOUR).toISOString();
  downloads._internals.store.data.push({ id: `job${++n}`, infoHash: String(n).padStart(40, "a"), fileIdx: 0, type: "movie", status: "done", progress: 1, profile: ann.id, at, doneAt: at, destPath, ...over });
};
const ask = async (url) => { const r = await fetch(base + url); return { status: r.status, body: await r.json() }; };
const row = async (id, title) => ((await ask(`/api/home?profile=${ann.id}`)).body.rows.find((r) => r.id === id) || { items: [] }).items.filter((i) => i.title === title || i.showTitle === title);

before(async () => {
  H = home();
  downloads = H.S("media/downloads"); scanner = H.S("media/scanner"); profiles = H.S("profiles");
  profiles._internals.store.data.profiles.push(ann);
  base = await H.listen("routes/api", "routes/downloads");
});

test("a film stopped in its end credits is watched: it does not come back as ready to watch", async () => {
  const [file] = film("Quiet Harbour", 2021, "tt7300001", "1080p");
  landed(file, 24, { imdbId: "tt7300001", title: "Quiet Harbour" });
  const id = scanner.idForPath(file);
  profiles.setProgress(ann.id, id, 30, 6000); // (opened for a moment)
  profiles.setProgress(ann.id, id, 5600, 6000);
  assert.equal((await row("continue", "Quiet Harbour")).length, 0);
  assert.equal((await row("ready", "Quiet Harbour")).length, 0);
});

test("a film asked for once more in a better quality is one card, the file that came last", async () => {
  const [hd, uhd] = film("Slow Boat", 2020, "tt7300002", "1080p", "2160p");
  landed(hd, 48, { imdbId: "tt7300002", title: "Slow Boat" });
  landed(uhd, 1, { imdbId: "tt7300002", title: "Slow Boat" });
  profiles.setRating(ann.id, "x", 1);
  assert.deepEqual((await row("ready", "Slow Boat")).map((i) => i.id), [scanner.idForPath(uhd)]);
});

test("a show whose next episode was taken off Continue Watching does not go to Ready to watch instead", async () => {
  const files = [1, 2, 3].map((e) => write(path.join(H.shows, "Night Ferry", "Season 1", `Night.Ferry.S01E0${e}.1080p.mkv`)));
  H.S("media/imdb").remember("Night Ferry", "show", null, "tt7300003");
  scanner.scan();
  files.forEach((f, i) => landed(f, 24, { type: "show", imdbId: "tt7300003", title: "Night Ferry", season: 1, episode: i + 1 }));
  profiles.setProgress(ann.id, scanner.idForPath(files[0]), 1795, 1800);
  const [next] = await row("continue", "Night Ferry");
  assert.equal(next.upNext, true);
  profiles.dismissUpNext(ann.id, next.showId, next.id);
  assert.equal((await row("continue", "Night Ferry")).length, 0);
  assert.equal((await row("ready", "Night Ferry")).length, 0, "she just said: not now");
  // ...an episode that came after that is news
  const fourth = write(path.join(H.shows, "Night Ferry", "Season 1", "Night.Ferry.S01E04.1080p.mkv"));
  scanner.scan();
  landed(fourth, -0.001, { type: "show", imdbId: "tt7300003", title: "Night Ferry", season: 1, episode: 4 });
  profiles.setRating(ann.id, "x", 2);
  assert.equal((await row("ready", "Night Ferry")).length, 1);
  // ...and Undo puts the card back where it was
  profiles.dismissUpNext(ann.id, next.showId, next.id, false);
  assert.equal((await row("continue", "Night Ferry")).length, 1);
  assert.equal((await row("ready", "Night Ferry")).length, 0);
});

test("the version somebody chose is deleted by hand: the film plays from its other file", async () => {
  film("Two Files", 2019, "tt7300004", "1080p", "720p");
  const it = scanner.index.movies.find((m) => m.title === "Two Files");
  const [second] = it.copies;
  H.S("media/versions").choose(ann.id, second);
  assert.equal((await ask(`/api/item/${it.id}?profile=${ann.id}`)).body.id, second);
  fs.unlinkSync(scanner.resolve(second).path);
  const now = await ask(`/api/item/${it.id}?profile=${ann.id}`);
  assert.equal(now.status, 200);
  assert.equal(now.body.id, it.id);
  // ...and the address of the file that went leads to the film
  scanner.scan();
  assert.equal(scanner.findById(second), null);
  const old = await ask(`/api/item/${second}?profile=${ann.id}`);
  assert.equal(old.status, 404);
  assert.equal(old.body.now, it.id);
});

test("the first of two files is deleted by hand: Play is told where the film is now", async () => {
  film("First Goes", 2018, "tt7300005", "1080p", "720p");
  const it = scanner.index.movies.find((m) => m.title === "First Goes");
  const [second] = it.copies;
  fs.unlinkSync(scanner.resolve(it.id).path);
  const r = await ask(`/api/item/${it.id}?profile=${ann.id}`);
  assert.equal(r.status, 404);
  assert.equal(r.body.now, second);
});

test("a show of 420 episodes goes: its own page still says which show it was, and so does a film's of last week", async () => {
  const [file] = film("Left Before", 2017, "tt7300006", "1080p");
  const was = scanner.idForPath(file);
  for (let e = 1; e <= 420; e++) write(path.join(H.shows, "Endless", "Season 1", `Endless S01E${String(e).padStart(3, "0")}.mkv`));
  H.S("media/imdb").remember("Endless", "show", null, "tt7300007");
  scanner.scan();
  const show = scanner.index.shows.find((s) => s.title === "Endless").id;
  fs.rmSync(path.dirname(file), { recursive: true });
  scanner.scan();
  fs.rmSync(path.join(H.shows, "Endless"), { recursive: true });
  scanner.scan();
  assert.equal((await ask(`/api/item/${show}`)).body.was?.title, "Endless");
  assert.equal((await ask(`/api/item/${was}`)).body.was?.title, "Left Before");
});
