// The library as it is met in houses: several disks with the same folders on them, a
// drive that fails while it is read, files that are still being copied, names nobody
// planned for.
"use strict";
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const H = require("./support/home")();
const scanner = H.S("media/scanner");
const metadata = H.S("media/metadata");
const idpins = H.S("media/idpins");

const { movies, shows } = H;
const put = (...p) => {
  const f = path.join(...p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, path.basename(f));
  return f;
};
const empty = (dir) => { for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true }); };
const film = (title) => scanner.index.movies.find((m) => m.title === title);
const show = (title) => scanner.index.shows.find((s) => s.title === title);
const numbers = (s) => s.seasons.flatMap((x) => x.episodes.map((e) => `${e.season}x${e.episode} ${e.title}`));
const second = path.join(H.root, "disk2", "movies");
const secondShows = path.join(H.root, "disk2", "shows");

beforeEach(() => {
  H.config.LIBRARIES.movies = [movies];
  H.config.LIBRARIES.shows = [shows];
  for (const d of [movies, shows, second, secondShows]) { fs.mkdirSync(d, { recursive: true }); empty(d); }
  scanner.scan();
});

// While fn runs, reading `dir` fails the way a drive does that stopped answering
const failing = async (dir, code, fn) => {
  const real = fs.readdirSync;
  fs.readdirSync = (d, ...a) => { if (String(d) === dir) throw Object.assign(new Error(code), { code }); return real(d, ...a); };
  try { return await fn(); } finally { fs.readdirSync = real; }
};

test("a drive that fails in the middle of the walk deletes nothing: the titles stay, their ids and lengths too", async () => {
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(movies, "Beta (2002)", "Beta (2002).mkv");
  put(shows, "Gamma", "Season 1", "Gamma S01E01.mkv");
  metadata._store.data[f] = { v: 6, mtime: 1, duration: 5400, subtitleStreams: [], audioStreams: [] };
  idpins.pin(f, "0123456789ab", path.join(movies, "Alpha (2001)", "old.mkv"), Date.now() - 2 * 3600e3); // a replaced copy keeps the title's id
  scanner.scan();
  assert.equal(film("Alpha").id, "0123456789ab");
  for (const [dir, code] of [[path.dirname(f), "EIO"], [movies, "ETIMEDOUT"], [path.join(shows, "Gamma", "Season 1"), "EIO"]]) {
    await failing(dir, code, () => { put(movies, `New ${code} (2003)`, "n.mkv"); scanner.scan(); });
    assert.deepEqual([film("Alpha")?.id, !!film("Beta"), show("Gamma")?.episodeCount], ["0123456789ab", true, 1], `${code} on ${dir}`);
    assert.equal(film("Alpha").duration, 5400);
  }
  scanner.scan();
  assert.ok(film("New EIO") && film("New ETIMEDOUT"), "readable again: read again");
  // a folder that is really gone is gone
  fs.rmSync(path.dirname(f), { recursive: true });
  scanner.scan();
  assert.equal(film("Alpha"), undefined);
});

test("the same folder on two disks is two copies, each with its own id; the first disk's keeps the title's", () => {
  const a = put(movies, "Dune (2021)", "Dune (2021).mkv");
  scanner.scan();
  const id = film("Dune").id;
  const b = put(second, "Dune (2021)", "Dune (2021).mkv");
  H.config.LIBRARIES.movies = [movies, second];
  scanner.scan();
  const both = scanner.index.movies.filter((m) => m.title === "Dune");
  assert.equal(new Set(both.map((m) => m.id)).size, 2);
  assert.deepEqual(both.map((m) => scanner.resolve(m.id).path).sort(), [a, b].sort());
  assert.equal(scanner.resolve(id).path, a);
  assert.equal(scanner.idForPath(b), both.find((m) => m.id !== id).id);
  // the first one deleted: the title goes on under its id with the other copy
  fs.rmSync(path.dirname(a), { recursive: true });
  scanner.scan();
  assert.equal(scanner.resolve(id).path, b);
  assert.equal(scanner.resolve(both.find((m) => m.id !== id).id).path, b, "somebody in the middle of it goes on");
});

test("a film and a show in folders of one name have each their own poster", () => {
  const a = put(movies, "Fargo", "cover.jpg");
  put(movies, "Fargo", "Fargo.mkv");
  const b = put(shows, "Fargo", "cover.jpg");
  put(shows, "Fargo", "Season 1", "Fargo S01E01.mkv");
  scanner.scan();
  const pictureOf = (item) => scanner.resolve(item.cover.split("/").pop()).path;
  assert.equal(pictureOf(film("Fargo")), a);
  assert.equal(pictureOf(show("Fargo")), b);
});

test("a file that is still being copied is dated again at the next walk, though its folder has not changed", async () => {
  const f = put(movies, "Copied (2010)", "Copied (2010).mp4");
  await scanner.scanAsync({ full: true });
  assert.equal(film("Copied").sizeBytes, fs.statSync(f).size);
  fs.appendFileSync(f, "the rest of it");
  await scanner.scanAsync();
  assert.equal(film("Copied").sizeBytes, fs.statSync(f).size);
});

test("a title that lands while the folders are walked does not cost the walk what else it found", async () => {
  put(shows, "Gamma", "Season 1", "Gamma S01E01.mkv");
  await scanner.scanAsync();
  const byHand = put(shows, "Gamma", "Season 1", "Gamma S01E02.mkv");
  const walk = scanner.scanAsync();
  const landed = put(movies, "Landed (2012)", "Landed (2012).mkv");
  scanner.scan(landed);
  await walk;
  assert.ok(scanner.idForPath(landed));
  assert.ok(scanner.idForPath(byHand), "the walk is made once more");
});

test("numbers in file names: long ones whole, a picture's size is none", () => {
  put(shows, "One Piece", "One Piece S21E1071 Luffy.mkv");
  put(shows, "One Piece", "One Piece S21E1072.mkv");
  put(shows, "Anime", "Anime - 01 (1920x1080).mkv");
  put(shows, "Anime", "Anime - 02 (1920x1080).mkv");
  put(shows, "Yearly", "Season 2019", "Yearly S2019E01.mkv");
  put(shows, "Yearly", "Season 2020", "Yearly S2020E01.mkv");
  put(shows, "Yearly", "Season 2020", "Part two.mkv");
  scanner.scan();
  assert.deepEqual(numbers(show("One Piece")), ["21x1071 Luffy", "21x1072 Episode 1072"]);
  assert.deepEqual(numbers(show("Anime")).map((x) => x.split(" ")[0]), ["1x1", "1x2"]);
  assert.deepEqual(show("Yearly").seasons.map((s) => [s.number, s.episodes.length]), [[2019, 1], [2020, 2]]);
});

test("a special without a number in its name stays in Season 0", () => {
  for (const [name, folder] of [["Gamma", "Season 0"], ["Delta", "Specials"]]) {
    put(shows, name, folder, "The Making Of.mkv");
    put(shows, name, "Season 1", `${name} S01E01.mkv`);
    scanner.scan();
    assert.deepEqual(show(name).seasons.map((s) => [s.number, s.episodes[0].fileName]), [[0, "The Making Of.mkv"], [1, `${name} S01E01.mkv`]]);
  }
});

test("what a Mac leaves beside every file on a shared disk (._Name) is no video, and no picture", () => {
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(movies, "Alpha (2001)", "._Alpha (2001).mkv");
  put(movies, "Alpha (2001)", "._cover.jpg");
  put(shows, "Gamma", "Season 1", "Gamma S01E01.mkv");
  put(shows, "Gamma", "Season 1", "._Gamma S01E01.mkv");
  scanner.scan();
  assert.equal(scanner.resolve(film("Alpha").id).path, f);
  assert.equal(film("Alpha").copies, undefined);
  assert.equal(film("Alpha").cover, null);
  assert.equal(show("Gamma").episodeCount, 1);
});

test("a folder's icon does not hide its poster", () => {
  put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(movies, "Alpha (2001)", "folder.ico");
  const poster = put(movies, "Alpha (2001)", "poster.jpg");
  scanner.scan();
  assert.equal(scanner.resolve((film("Alpha").cover || "").split("/").pop())?.path, poster);
});

test("the health check does not call the recycle bin a film nobody picked up", async () => {
  const old = new Date(Date.now() - 3 * 24 * 3600e3);
  put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  scanner.scan();
  for (const f of [put(movies, "$RECYCLE.BIN", "$RABC123.mkv"), put(movies, "Gone (2003)", "._Gone (2003).mkv"), put(movies, "Beta (2002)", "Beta (2002).mkv")]) fs.utimesSync(f, old, old);
  const st = { data: { roots: {}, facts: {} }, save() {}, saveNow() {} };
  const r = await H.S("lib/healer-checks/system").checkLibrary({ store: st, roots: [{ kind: "movies", dir: movies }], scanner, config: H.config, files: [] });
  const said = r.findings.find((f) => f.title === "New folders the library has not picked up");
  assert.ok(said.text.includes("Beta (2002)"), said.text);
  assert.ok(!/RECYCLE|Gone/.test(said.text), said.text);
});

test("a film's trailer or sample beside it is not the film", () => {
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(movies, "Alpha (2001)", "Alpha (2001)-trailer.mkv");
  put(movies, "Alpha (2001)", "Alpha (2001) sample.mkv");
  scanner.scan();
  assert.equal(scanner.resolve(film("Alpha").id).path, f);
});

test("a year that has not come yet is part of the title", () => {
  const years = { "Alpha (2001)": 2001, "Blade Runner 2049": null, "Blade Runner 2049 (2017)": 2017, "Blade Runner 2049 2017": 2017, "Tomorrow (2049)": 2049 };
  for (const name of Object.keys(years)) put(movies, name, `${name}.mkv`);
  scanner.scan();
  for (const m of scanner.index.movies) assert.equal(m.year, years[path.basename(scanner.resolve(m.id).path, ".mkv")], m.title);
  assert.equal(scanner.index.movies.length, 5);
});

test("the recycle bin of a drive whose root is the library folder is no show", () => {
  put(shows, "$RECYCLE.BIN", "S-1-5-21", "$R1ABCDE.mkv");
  put(shows, "System Volume Information", "x.mkv");
  put(shows, "Gamma", "Season 1", "Gamma S01E01.mkv");
  scanner.scan();
  assert.deepEqual(scanner.index.shows.map((s) => s.title), ["Gamma"]);
});

test("the only episode in a season's folder does not take the subtitles of the others", () => {
  put(shows, "Gamma", "Season 1", "Gamma S01E05.mkv");
  put(shows, "Gamma", "Season 1", "Gamma S01E04 - Name.English.srt");
  put(shows, "Delta", "Season 1", "Delta S01E05.mkv");
  put(shows, "Delta", "Season 1", "2_English.srt");
  scanner.scan();
  const subs = (s) => s.seasons[0].episodes[0].subtitles.map((t) => t.label);
  assert.deepEqual(subs(show("Gamma")), []);
  assert.deepEqual(subs(show("Delta")), ["English"]);
});

test("a second copy's subtitles are its own: the film beside it does not show them", () => {
  const f = put(movies, "Dune (2021)", "Dune (2021).mkv");
  put(movies, "Dune (2021)", "Dune (2021).English.srt");
  const two = put(movies, "Dune (2021)", "Dune (2021) (2).mkv");
  put(movies, "Dune (2021)", "Dune (2021) (2).Hebrew.srt");
  scanner.scan();
  const labels = (id) => scanner.findById(id).subtitles.map((t) => t.label);
  assert.deepEqual(labels(scanner.idForPath(f)), ["English"]);
  assert.deepEqual(labels(scanner.idForPath(two)), ["Hebrew"]);
});

test("a video without a number beside numbered episodes comes after them, not as another episode 1", () => {
  for (const f of ["Gamma S01E01.mkv", "Gamma S01E02.mkv", "Behind the scenes.mkv"]) put(shows, "Gamma", "Season 1", f);
  for (const f of ["a.mkv", "b.mkv"]) put(shows, "Delta", "Season 1", f);
  for (const f of ["Pilot.mkv", "Zeta S01E02.mkv", "Zeta S01E03.mkv"]) put(shows, "Zeta", "Season 1", f);
  scanner.scan();
  assert.deepEqual(numbers(show("Gamma")), ["1x1 Episode 1", "1x2 Episode 2", "1x3 Behind the scenes"]);
  assert.deepEqual(numbers(show("Delta")), ["1x1 a", "1x2 b"]);
  assert.deepEqual(numbers(show("Zeta")), ["1x1 Pilot", "1x2 Episode 2", "1x3 Episode 3"]);
});

test("a season and an episode said in words, in English and in Hebrew", () => {
  for (const f of ["Words Season 1 Episode 1.mkv", "Words Season 2 Episode 1 - The Name.mkv", "Words Season 2 Episode 12.mkv"]) put(shows, "Words", f);
  for (const f of ["Episode 05.mkv", "Ep. 6 - Six.mkv", "E07.mkv"]) put(shows, "Late", "Season 3", f);
  put(shows, "שטיסל", "עונה 2", "פרק 4.mkv");
  put(shows, "Short", "S02", "Part one.mkv");
  put(shows, "Free", "Season 1", "Free 1x05 Episode 7.mkv");
  scanner.scan();
  assert.deepEqual(numbers(show("Words")), ["1x1 Episode 1", "2x1 The Name", "2x12 Episode 12"]);
  assert.deepEqual(numbers(show("Late")), ["3x5 Episode 5", "3x6 Six", "3x7 Episode 7"]);
  assert.deepEqual(numbers(show("שטיסל")), ["2x4 Episode 4"]);
  assert.deepEqual(numbers(show("Short")), ["2x1 Part one"]);
  assert.deepEqual(numbers(show("Free")), ["1x5 Episode 7"]);
});

test("a library folder inside another one is no title of the outer one", () => {
  const inner = path.join(movies, "Series");
  H.config.LIBRARIES.shows = [inner];
  put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(inner, "a loose clip.mkv");
  put(inner, "Gamma", "Season 1", "Gamma S01E01.mkv");
  const kids = path.join(inner, "Kids");
  H.config.LIBRARIES.shows.push(kids);
  const delta = put(kids, "Delta", "Season 1", "Delta S01E01.mkv");
  const words = put(kids, "Delta", "Delta S01E01.en.srt");
  scanner.scan();
  assert.deepEqual(scanner.index.movies.map((m) => m.title), ["Alpha"], "(deleting it would have deleted every show)");
  assert.deepEqual(scanner.index.shows.map((s) => s.title), ["Delta", "Gamma"]);
  // and what is asked by a file's path is asked of the inner one ("Always keep it" follows its show by this)
  assert.equal(scanner.showIdAt(delta), scanner.index.shows[0].id);
  assert.equal(scanner.ownIdOf(delta), scanner.idForPath(delta));
  assert.deepEqual(scanner.subtitleFilesOf(delta).map((s) => s.path), [words]);
});

test("a film called by a year is not of that year", () => {
  const years = { "1917": null, "2012 2009": 2009, "1917 (2019)": 2019, "Death Race 1975": 1975, "Death Race 2000 1975": 1975, "2001 A Space Odyssey 1968": 1968, "1999 - The Matrix": 1999, "Planet 2005-2012": 2005 };
  for (const name of Object.keys(years)) put(movies, name, `${name}.mkv`);
  scanner.scan();
  for (const m of scanner.index.movies) assert.equal(m.year, years[path.basename(scanner.resolve(m.id).path, ".mkv")], m.title);
});

test("a poster named after the film is the poster, not the wide picture or the logo beside it", () => {
  for (const f of ["Alpha (2001).mkv", "Alpha (2001)-fanart.jpg", "Alpha (2001)-poster.jpg"]) put(movies, "Alpha (2001)", f);
  for (const f of ["Beta.mkv", "backdrop.jpg", "logo.png"]) put(movies, "Beta (2002)", f);
  for (const f of ["Gamma.mkv", "a picture of ours.jpg"]) put(movies, "Gamma (2003)", f);
  scanner.scan();
  const cover = (t) => { const c = film(t).cover; return c && path.basename(scanner.resolve(c.split("/").pop()).path); };
  assert.equal(cover("Alpha"), "Alpha (2001)-poster.jpg");
  assert.equal(cover("Beta"), null, "its real poster is looked up");
  assert.equal(cover("Gamma"), "a picture of ours.jpg");
});

test("a sample or a trailer is no version of the film, and does not cost it its subtitles; a release's Sample folder is no episode", () => {
  for (const f of ["Alpha (2001).mkv", "Alpha (2001)-trailer.mkv", "sample.mkv", "2_English.srt"]) put(movies, "Alpha (2001)", f);
  put(movies, "The Trailer (2010)", "The Trailer.mkv");
  put(shows, "Gamma", "Gamma.S01E01.1080p", "Gamma.S01E01.1080p.mkv");
  put(shows, "Gamma", "Gamma.S01E01.1080p", "Sample", "gamma.s01e01.sample.mkv");
  scanner.scan();
  assert.equal(film("Alpha").copies, undefined);
  assert.deepEqual(film("Alpha").subtitles.map((t) => t.label), ["English"]);
  assert.ok(film("The Trailer"));
  assert.equal(show("Gamma").episodeCount, 1);
});

test("a title copied from a Mac is called what the same title is called everywhere else", () => {
  put(movies, "Ame\u0301lie (2001)", "Ame\u0301lie (2001).mkv");
  put(shows, "Pokemo\u0301n", "Pokemo\u0301n - Name (1x01).mkv");
  scanner.scan();
  assert.ok(film("Am\u00e9lie"));
  assert.deepEqual(numbers(show("Pokem\u00f3n")), ["1x1 Name"]);
});

// ---------- a library folder whose drive is away (lib/libroots.js) ----------
test("the empty mount point of a drive that is not mounted is no emptied library", async () => {
  const libroots = H.S("lib/libroots");
  const missing = () => { libroots._reset(); return libroots.missing().map((r) => r.dir); };
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  await scanner.scanAsync();
  assert.deepEqual(missing(), [], "a folder never used is only empty");
  // the owner deletes the last film
  empty(movies);
  await scanner.scanAsync();
  assert.deepEqual(missing(), []);
  assert.equal(libroots.under(f), false);
  // the film back, the server stopped, and started without the drive
  put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  await scanner.scanAsync();
  const file = path.join(H.config.CACHE_DIR, "library-walk.json");
  let saved = null;
  for (const end = Date.now() + 15000; Date.now() < end;) {
    try { saved = JSON.parse(fs.readFileSync(file, "utf8")); if (saved.hash === scanner.scanStats().last.hash) break; } catch {}
    await new Promise((r) => setTimeout(r, 20));
  }
  fs.writeFileSync(file, JSON.stringify({ ...saved, devs: { [movies]: 1 + fs.statSync(movies).dev } })); // (as if it had been another device)
  empty(movies);
  assert.equal(scanner.boot(), true);
  await scanner.scanAsync();
  assert.deepEqual(missing(), [movies]);
  assert.equal(libroots.under(f), true, "what is known about its films is kept");
  await scanner.scanAsync();
  assert.deepEqual(missing(), [movies], "however long it takes");
  put(movies, "Beta (2002)", "Beta (2002).mkv");
  await scanner.scanAsync();
  assert.deepEqual(missing(), []);
});

test("nothing asks a drive that does not answer whether a file is there", async (t) => {
  const drives = H.S("lib/drives");
  const a = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  const b = put(second, "Beta (2002)", "Beta (2002).mkv");
  H.config.LIBRARIES.movies = [movies, second];
  scanner.scan();
  t.mock.method(drives, "isDown", (p) => String(p).startsWith(second));
  const asked = [];
  for (const name of ["existsSync", "readdirSync", "statSync"]) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => { if (String(p).startsWith(second)) asked.push(`${name} ${p}`); return real(p, ...rest); });
  }
  await scanner.scanOf([a, b]);
  await scanner.scanOf(b);
  assert.deepEqual(asked, []);
  assert.ok(film("Alpha") && film("Beta"), "its titles stay listed");
});

test("a look at the new files that found none of them there is no news for anybody", async (t) => {
  const had = H.config.ffmpegAvailable;
  H.config.ffmpegAvailable = true;
  t.after(() => { H.config.ffmpegAvailable = had; });
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  scanner.scan();
  fs.rmSync(path.dirname(f), { recursive: true });
  const said = new Promise((r) => scanner.events.once("enriched", r));
  scanner.enrich();
  assert.equal((await said).probed, 0);
});

test("a drive pulled out a moment after it was looked at: its files are away, not deleted", () => {
  const libroots = H.S("lib/libroots");
  const f = put(second, "Beta (2002)", "Beta (2002).mkv");
  H.config.LIBRARIES.movies = [movies, second];
  libroots._reset();
  assert.equal(libroots.under(f), false);
  const disk = path.dirname(second);
  fs.renameSync(disk, `${disk}-pulled`);
  const clock = Date.now;
  Date.now = () => clock() + 3000;
  try {
    assert.equal(libroots.under(f), true, "(downloads.pruneGone would have forgotten who asked for it)");
  } finally { Date.now = clock; fs.renameSync(`${disk}-pulled`, disk); libroots._reset(); }
});

test("a file changed in place is not news to everybody at every look until the next whole walk", async (t) => {
  const had = H.config.ffmpegAvailable;
  H.config.ffmpegAvailable = true;
  t.after(() => { H.config.ffmpegAvailable = had; });
  const day = new Date(Date.now() - 24 * 3600e3);
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  fs.utimesSync(f, day, day);
  scanner.scan();
  // its tags were edited and it was probed since: the walk still has the date from before
  const now = new Date();
  fs.utimesSync(f, now, now);
  metadata._store.data[f] = { v: 6, mtime: fs.statSync(f).mtimeMs, duration: 60, subtitleStreams: [], audioStreams: [] };
  const said = new Promise((r) => scanner.events.once("enriched", r));
  scanner.enrich();
  assert.equal((await said).probed, 0);
});
