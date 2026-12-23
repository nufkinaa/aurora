// Where a finished download lands — with real files in a temp library:
// never over another file (two downloads of one title used to write the same
// name, the second truncating the first even while it was being played), and
// never half a file under a library name (the bytes go to a hidden temp file
// first, and only a complete one is put in place).
//
// Private server and fake download engine: test/support/home.js, fake-engine.js.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let root;
let S, downloads, D, config, scanner, inuse;
let engine;
let T = Date.now();

const HASH = (c) => String(c).repeat(40).slice(0, 40);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
};
const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");

before(() => {
  const H = home();
  root = H.root;
  const shows = H.shows;
  S = H.S;
  config = S("config");
  downloads = S("media/downloads");
  scanner = S("media/scanner");
  inuse = S("lib/inuse");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3, length: 200000, keepBytes: true });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null; // (the fake files are not films: ffprobe would call them fakes — test/dlv2-queue.test.js covers that)
  D.seams.clock = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async () => { throw new Error("no second sources in this test"); };
});

const reset = async () => {
  for (const j of downloads.rawJobs()) downloads.remove(j.id);
  await flush();
  engine.reset();
  D.store.data.length = 0;
  T += 3600e3;
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
let n = 0;
const film = (hash, over = {}) => ({ infoHash: hash, fileIdx: 0, type: "movie", imdbId: `tt66${String(++n).padStart(5, "0")}`, title: `Landing Film ${n}`, year: 2020, quality: "1080p", sizeBytes: 200000, ...over });
const episode = (hash, over = {}) => ({ infoHash: hash, fileIdx: 0, type: "show", imdbId: "tt6600999", title: "Landing Show", year: 2019, season: 1, episode: 2, quality: "1080p", sizeBytes: 200000, ...over });
const start = async (fields) => {
  const r = downloads.create(fields);
  assert.ok(r.job && !r.error && !r.alreadyAvailable, JSON.stringify(r));
  await flush();
  assert.ok(D.active.has(r.job.id), "the job is running");
  return r.job.id;
};
// The engine says the file is complete; the queue copies it in.
const land = async (hash, id) => {
  engine.finish(hash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(id).status), "the copy into the library");
  await flush();
  const job = jobOf(id);
  assert.equal(job.status, "done", job.error || "");
  return job;
};
const videosIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mkv|mp4)$/.test(f)).sort() : []);
const everything = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

// ---------- the rules, on their own ----------

test("landingName: the usual name when free; '(2)', '(3)' when a video of that name exists in any container", () => {
  const dir = fs.mkdtempSync(path.join(root, "names-"));
  const { landingName } = D;
  assert.deepEqual(landingName(dir, "Show S01E02", ".mkv"), { path: path.join(dir, "Show S01E02.mkv"), copyOf: null });
  fs.writeFileSync(path.join(dir, "Show S01E02.mp4"), "x");
  assert.equal(path.basename(landingName(dir, "Show S01E02", ".mkv").path), "Show S01E02 (2).mkv", "an .mp4 of the same name is the same episode");
  fs.writeFileSync(path.join(dir, "Show S01E02 (2).mkv"), "x");
  const third = landingName(dir, "Show S01E02", ".mkv");
  assert.equal(path.basename(third.path), "Show S01E02 (3).mkv");
  assert.equal(third.copyOf, "Show S01E02");
  // a subtitle or a temp file of that name is not a video
  fs.writeFileSync(path.join(dir, "Other S01E01.en.srt"), "x");
  fs.writeFileSync(path.join(dir, D.tempNameFor("abcdefabcdef")), "x");
  assert.equal(path.basename(landingName(dir, "Other S01E01", ".mkv").path), "Other S01E01.mkv");
  // a film's folder holds one film: any video already there makes this a copy
  const filmDir = fs.mkdtempSync(path.join(root, "film-"));
  fs.writeFileSync(path.join(filmDir, "Some.Film.2019.1080p.BluRay.mkv"), "x");
  assert.equal(path.basename(landingName(filmDir, "Some Film (2019)", ".mkv", { movie: true }).path), "Some Film (2019) (2).mkv");
});

test("placeNoClobber puts a file in place only where nothing is, and never touches what is there", () => {
  const dir = fs.mkdtempSync(path.join(root, "place-"));
  const tmp = path.join(dir, D.tempNameFor("aaaaaaaaaaaa"));
  const dest = path.join(dir, "Film.mkv");
  fs.writeFileSync(dest, "the original");
  fs.writeFileSync(tmp, "the newcomer");
  assert.equal(D.placeNoClobber(tmp, dest), false, "the name is taken");
  assert.equal(fs.readFileSync(dest, "utf8"), "the original", "…and the file there is untouched");
  assert.equal(fs.existsSync(tmp), true, "the newcomer is still in its temp file, for the next name");
  const free = path.join(dir, "Film (2).mkv");
  assert.equal(D.placeNoClobber(tmp, free), true);
  assert.equal(fs.readFileSync(free, "utf8"), "the newcomer");
  assert.equal(fs.existsSync(tmp), false, "the temp name is gone once the file is in place");
});

test("the scanner keeps the original as the film, and lists the original episode first", () => {
  const { isCopyName, copyLastCompare } = scanner._internals;
  assert.equal(isCopyName("Film (2020) (2).mkv"), true);
  assert.equal(isCopyName("Show S01E02 (13).mp4"), true);
  assert.equal(isCopyName("Film (2020).mkv"), false, "a year is not a copy mark");
  assert.equal(isCopyName("Part (1).mkv"), false, "(1) is not a copy");
  // plain natural order would put "Film (2020) (2).mkv" FIRST (a space sorts before a dot)
  assert.deepEqual(["Film (2020) (2).mkv", "Film (2020).mkv"].sort(copyLastCompare), ["Film (2020).mkv", "Film (2020) (2).mkv"]);
  assert.deepEqual(["B.mkv", "A (2).mkv", "A.mkv", "A (3).mkv"].sort(copyLastCompare), ["A.mkv", "B.mkv", "A (2).mkv", "A (3).mkv"]);
});

// ---------- the queue, end to end, with real files ----------

test("two downloads of one film: the first lands under the usual name, the second beside it as '(2)'; the film stays the first", async () => {
  await reset();
  const A = HASH("a"), B = HASH("b");
  engine.define(A, { fill: 0xa1 });
  engine.define(B, { fill: 0xb2, length: 210000 });
  const req = film(A);
  const idA = await start(req);
  const idB = await start({ ...req, infoHash: B, quality: "720p" }); // the same title from another source, before the first landed
  const jobA = await land(A, idA);
  const dir = path.dirname(jobA.destPath);
  assert.equal(path.basename(jobA.destPath), `${req.title} (${req.year}).mkv`);
  const firstHash = sha(jobA.destPath);
  const filmId = scanner.idForPath(jobA.destPath);
  assert.ok(filmId, "indexed");
  inuse.touch(filmId); // …and somebody is playing it while the second one lands

  const jobB = await land(B, idB);
  assert.equal(path.basename(jobB.destPath), `${req.title} (${req.year}) (2).mkv`, "the second never takes the first one's name");
  assert.equal(jobB.copyOf, `${req.title} (${req.year})`);
  assert.deepEqual(videosIn(dir), [`${req.title} (${req.year}) (2).mkv`, `${req.title} (${req.year}).mkv`]);
  assert.equal(sha(jobA.destPath), firstHash, "the file being played was not touched");
  assert.equal(fs.statSync(jobA.destPath).size, 200000);
  assert.equal(fs.statSync(jobB.destPath).size, 210000, "and the second is whole, with its own bytes");
  assert.equal(fs.readFileSync(jobB.destPath)[0], 0xb2);
  assert.deepEqual(everything(dir).filter((f) => f.endsWith(".part")), [], "no temp file is left");
  scanner.scan();
  const m = scanner.index.movies.find((x) => x.title === req.title);
  assert.equal(m.id, filmId, "the film's library id (everyone's progress) is still the original file's");
  // the admin's "More than one copy" (media/copies.js, fix-web-batch) lists the
  // " (2)" as a real second copy, with the download that wrote it on its row
  const copies = require("../src/media/copies");
  const { files, jobs } = copies.collect();
  const grp = copies.group(files, jobs).find((x) => x.title === req.title);
  assert.ok(grp, "the film is listed as having more than one copy");
  assert.deepEqual(grp.copies.map((c) => c.fileName).sort(), [`${req.title} (${req.year}) (2).mkv`, `${req.title} (${req.year}).mkv`]);
  assert.equal(grp.copies[0].fileName, `${req.title} (${req.year}).mkv`, "the indexed original first");
  assert.ok(grp.copies[0].streaming, "the original is the one being played");
  const second = grp.copies.find((c) => c.fileName.endsWith(" (2).mkv"));
  assert.equal(second.indexed, false);
  assert.deepEqual(second.jobs.map((j) => j.id), [idB]);
  assert.deepEqual(copies.deletable(grp, second), { ok: true });
});

test("an episode already on disk — by hand, in another container, being played — gets a copy beside it, never over it", async () => {
  await reset();
  const showDir = path.join(config.LIBRARIES.shows[0], "Landing Show (2019)", "Season 01");
  fs.mkdirSync(showDir, { recursive: true });
  const original = path.join(showDir, "Landing Show S01E02.mp4");
  fs.writeFileSync(original, Buffer.alloc(150000, 0x0e));
  fs.writeFileSync(path.join(showDir, "Landing Show S01E02.en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nhi\n");
  const before = { hash: sha(original), mtime: fs.statSync(original).mtimeMs };
  scanner.scan();
  const epId = scanner.idForPath(original);
  assert.ok(epId);
  inuse.touch(epId);

  const H = HASH("c");
  engine.define(H, { fill: 0xc3 });
  const id = await start(episode(H));
  const job = await land(H, id);
  assert.equal(job.destPath, path.join(showDir, "Landing Show S01E02 (2).mkv"));
  assert.equal(sha(original), before.hash, "the episode being played is byte for byte what it was");
  assert.equal(fs.statSync(original).mtimeMs, before.mtime);
  assert.equal(fs.readFileSync(path.join(showDir, "Landing Show S01E02.en.srt"), "utf8").includes("hi"), true, "its subtitles too");
  scanner.scan();
  const show = scanner.index.shows.find((s) => /Landing Show/.test(s.title));
  const eps = show.seasons[0].episodes.filter((e) => e.episode === 2);
  assert.equal(eps.length, 2, "both copies are in the library");
  assert.equal(eps[0].id, epId, "the original is listed first");
  {
    const copies = require("../src/media/copies");
    const { files, jobs } = copies.collect();
    const grp = copies.group(files, jobs).find((x) => x.kind === "episode" && x.season === 1 && x.episode === 2);
    assert.ok(grp, "the episode twice is listed");
    assert.deepEqual(grp.copies.map((c) => c.fileName).sort(), ["Landing Show S01E02 (2).mkv", "Landing Show S01E02.mp4"]);
    assert.deepEqual(grp.copies.find((c) => c.fileName.endsWith("(2).mkv")).jobs.map((j) => j.id), [id]);
  }

  // and a third download of it: "(3)"
  const H2 = HASH("d");
  engine.define(H2, { fill: 0xd4 });
  const id2 = await start(episode(H2));
  assert.equal(path.basename((await land(H2, id2)).destPath), "Landing Show S01E02 (3).mkv");
  assert.equal(sha(original), before.hash);
});

// "Stop using this drive" (lib/drives) while a download is on its way there: a new drive that has no
// titles yet is let go of at once, and one that does not answer whatever is on it.
test("the drive a download was going to is let go of meanwhile: it lands on one that is in use, not where nobody looks", async (t) => {
  await reset();
  const kept = config.LIBRARIES.movies.slice();
  const other = path.join(root, "second-drive", "Movies");
  fs.mkdirSync(other, { recursive: true });
  config.LIBRARIES.movies.push(other);
  t.after(() => config.LIBRARIES.movies.splice(0, Infinity, ...kept));
  const H = HASH("5");
  engine.define(H, { fill: 0x55 });
  const req = film(H);
  const id = await start(req);
  const gone = jobOf(id).destRoot;
  assert.ok(config.LIBRARIES.movies.includes(gone));
  config.LIBRARIES.movies.splice(config.LIBRARIES.movies.indexOf(gone), 1);
  const [left] = config.LIBRARIES.movies;
  const job = await land(H, id);
  assert.equal(path.dirname(path.dirname(job.destPath)), left);
  assert.ok(scanner.idForPath(job.destPath), "it is in the library");
  assert.deepEqual(videosIn(path.join(gone, `${req.title} (${req.year})`)), []);
});

test("a reader never sees half a file: the bytes go to a hidden temp file, the library name appears only when it is whole", async (t) => {
  // the copy path (Windows, or another volume): on Linux the same volume is a hard link and never copies
  const linkWas = D.seams.link;
  D.seams.link = false;
  t.after(() => { D.seams.link = linkWas; });
  await reset();
  const H = HASH("e");
  const staged = engine.define(H, { fill: 0xe5, length: 300000 });
  const req = film(H);
  const id = await start(req);

  // Hold the copy half-way: the staging file is read in two parts, the
  // second only when the test says so.
  const realCRS = fs.createReadStream;
  let release;
  const gate = new Promise((r) => { release = r; });
  fs.createReadStream = (p, ...rest) => {
    if (path.resolve(String(p)) !== path.resolve(staged)) return realCRS(p, ...rest);
    const data = fs.readFileSync(p);
    let sent = false;
    return new Readable({
      read() {
        if (sent) return;
        sent = true;
        this.push(data.subarray(0, 100000));
        gate.then(() => { this.push(data.subarray(100000)); this.push(null); });
      },
    });
  };
  try {
    engine.finish(H);
    T += 1000;
    await D.poll();
    const dir = path.join(config.LIBRARIES.movies[0], `${req.title} (${req.year})`);
    const tmp = path.join(dir, D.tempNameFor(id));
    await until(() => fs.existsSync(tmp) && fs.statSync(tmp).size >= 100000, "the first half in the temp file");
    assert.equal(jobOf(id).phase, "copying");
    assert.deepEqual(videosIn(dir), [], "half-way: no video under any library name");
    scanner.scan();
    assert.equal(scanner.index.movies.some((m) => m.title === req.title), false, "…so the scanner indexes nothing");
    release();
    await until(() => jobOf(id).status === "done", "the copy to finish");
    await flush();
  } finally {
    fs.createReadStream = realCRS;
    release();
  }
  const job = jobOf(id);
  const dir = path.dirname(job.destPath);
  assert.deepEqual(everything(dir).filter((f) => /\.(mkv|part)$/.test(f)), [`${req.title} (${req.year}).mkv`], "whole, under its name, and the temp file is gone");
  assert.equal(fs.statSync(job.destPath).size, 300000);
});

test("canceled while copying: nothing lands, the temp file goes; a temp left by a crash is swept on the next landing", async (t) => {
  // the copy path (Windows, or another volume): on Linux the same volume is a hard link and never copies
  const linkWas = D.seams.link;
  D.seams.link = false;
  t.after(() => { D.seams.link = linkWas; });
  await reset();
  const H = HASH("f");
  const staged = engine.define(H, { fill: 0xf6, length: 300000 });
  const req = film(H);
  const id = await start(req);
  const realCRS = fs.createReadStream;
  let release;
  const gate = new Promise((r) => { release = r; });
  fs.createReadStream = (p, ...rest) => {
    if (path.resolve(String(p)) !== path.resolve(staged)) return realCRS(p, ...rest);
    const data = fs.readFileSync(p);
    let sent = false;
    return new Readable({ read() { if (sent) return; sent = true; this.push(data.subarray(0, 1000)); gate.then(() => { this.push(data.subarray(1000)); this.push(null); }); } });
  };
  const dir = path.join(config.LIBRARIES.movies[0], `${req.title} (${req.year})`);
  try {
    engine.finish(H);
    T += 1000;
    await D.poll();
    await until(() => fs.existsSync(path.join(dir, D.tempNameFor(id))), "the copy to start");
    downloads.cancel(id);
    release();
    await until(() => !fs.existsSync(path.join(dir, D.tempNameFor(id))), "the temp file to go");
    await flush();
  } finally {
    fs.createReadStream = realCRS;
    release();
  }
  assert.equal(jobOf(id).status, "canceled", "it stays canceled — the late copy did not mark it done");
  assert.deepEqual(videosIn(dir), [], "and nothing was put in the library");

  // a crash's leftover in the folder of the next download
  const H2 = HASH("9");
  engine.define(H2);
  const id2 = await start({ ...req, infoHash: H2 });
  const stale = path.join(dir, D.tempNameFor("0123456789ab"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stale, Buffer.alloc(5000, 1));
  await land(H2, id2);
  assert.equal(fs.existsSync(stale), false, "the leftover partial copy was removed");
  assert.deepEqual(videosIn(dir), [`${req.title} (${req.year}).mkv`]);
});

// 2026-10-28: an episode asked for as type "series" (the word the sources API
// and the website's episode flow use) was stored as a MOVIE — create() took
// anything but "show" for a film — and 15 episodes were filed in the Movies
// folder. Every word for a show is a show now; an unknown one is refused.
test("typeOf: every word for a show is a show, for a film a movie; no type is a movie unless an episode is named; anything else is unknown", () => {
  for (const t of ["show", "series", "Series", "episode", "tv", " SHOW "]) assert.equal(D.typeOf(t), "show", t);
  for (const t of ["movie", "film", "Movie"]) assert.equal(D.typeOf(t), "movie", t);
  assert.equal(D.typeOf(undefined), "movie");
  assert.equal(D.typeOf(""), "movie");
  assert.equal(D.typeOf(null, { season: 1, episode: 2 }), "show");
  for (const t of ["anime", "music", "1", "movies?"]) assert.equal(D.typeOf(t), null, t);
});

test("an episode asked for as type \"series\" (or \"episode\", \"tv\") lands in the shows library as an episode; an unknown type is refused", async () => {
  await reset();
  const showDir = path.join(config.LIBRARIES.shows[0], "Landing Show (2019)", "Season 01");
  for (const [i, word] of ["series", "episode", "tv"].entries()) {
    const H = HASH(["e", "f", "a"][i]);
    engine.define(H, { fill: 0x30 + i });
    const id = await start(episode(H, { type: word, episode: 10 + i }));
    assert.equal(jobOf(id).type, "show", `"${word}" is stored as a show`);
    const job = await land(H, id);
    assert.equal(path.dirname(job.destPath), showDir, `"${word}": filed with the show, not in Movies`);
    assert.equal(path.basename(job.destPath), `Landing Show S01E${10 + i}.mkv`);
  }
  assert.deepEqual(videosIn(config.LIBRARIES.movies[0]), [], "nothing in the Movies folder");
  const bad = downloads.create(episode(HASH("b"), { type: "anime" }));
  assert.match(bad.error || "", /Unknown download type "anime"/);
  assert.equal(downloads.rawJobs().length, 3, "no job for the unknown type");
});

test("the apps hear of a film once; when its subtitles come after it, once more, and a player that is open already gets them", async (t) => {
  await reset();
  const told = [];
  t.mock.method(S("realtime"), "libraryUpdated", () => told.push(`film of ${scanner.index.movies.find((m) => m.title === `Landing Film ${n}`).duration} s`));
  const metadata = S("media/metadata");
  const probe = metadata.probeAsync;
  t.mock.method(metadata, "probeAsync", async (f) => Object.assign(await probe(f), { duration: 5400 }));
  t.mock.method(S("realtime"), "broadcastAll", (m) => { if (m.type === "subtitle_sync") told.push(`subtitles: ${scanner.findById(m.id).subtitles.map((s) => s.lang)}`); });
  let come;
  const subs = new Promise((r) => { come = r; });
  let none = true;
  t.mock.method(S("media/torrent"), "getSubtitleSources", async (...a) => { assert.equal(a[4].patient, true, "nobody waits for these"); if (none) return []; await subs; return [{ lang: "he" }]; });
  t.mock.method(S("media/websubs"), "writeSidecars", async (tracks, dest, opts) => {
    assert.equal(opts.patient, true);
    for (const s of tracks) fs.writeFileSync(dest.replace(/\.mkv$/, `.${s.lang}.srt`), "1\n00:00:01,000 --> 00:00:02,000\nhi\n");
    return { written: tracks, duplicates: 0 };
  });

  const A = HASH("a");
  engine.define(A, { fill: 0x51 });
  await land(A, await start(film(A)));
  assert.deepEqual(told.splice(0), ["film of 5400 s"]);

  none = false;
  const B = HASH("b");
  engine.define(B, { fill: 0x52 });
  const id = await start(film(B));
  engine.finish(B);
  T += 1000;
  await D.poll();
  await until(() => told.length, "the film to be told of");
  assert.deepEqual(told, ["film of 5400 s"], "it can be played, its subtitles still on their way");
  come();
  await until(() => jobOf(id).status === "done", "the landing");
  await flush();
  assert.deepEqual(told, ["film of 5400 s", "film of 5400 s", "subtitles: he"]);
});

test("a virus scanner still reads the new file, on a drive without hard links: it lands when the scanner is done", async (t) => {
  await reset();
  const H = HASH("f");
  engine.define(H, { fill: 0xf6, length: 200000 });
  const real = { link: fs.linkSync, rename: fs.renameSync };
  t.after(() => { fs.linkSync = real.link; fs.renameSync = real.rename; });
  fs.linkSync = () => { throw Object.assign(new Error("EPERM: operation not permitted, link"), { code: "EPERM" }); };
  let held = 3;
  fs.renameSync = (from, to) => {
    if (/\.mkv$/.test(to) && held-- > 0) throw Object.assign(new Error("EBUSY: resource busy or locked, rename"), { code: "EBUSY" });
    return real.rename(from, to);
  };
  const job = await land(H, await start(film(H)));
  assert.ok(held < 0, "it was refused a few times");
  assert.equal(fs.statSync(job.destPath).size, 200000);
  assert.deepEqual(everything(path.dirname(job.destPath)).filter((f) => /\.(mkv|part)$/.test(f)), [path.basename(job.destPath)]);
});

test("on the same volume (not Windows) a finished file is a hard link into the library, not a second copy", async (t) => {
  const linkWas = D.seams.link;
  D.seams.link = true;
  t.after(() => { D.seams.link = linkWas; });
  await reset();
  const H = HASH("a");
  const staged = engine.define(H, { fill: 0xa1, length: 200000 });
  const req = film(H);
  const id = await start(req);
  engine.finish(H);
  T += 1000;
  await D.poll();
  await until(() => jobOf(id).status === "done", "the landing");
  await flush();
  const job = jobOf(id);
  assert.equal(fs.statSync(job.destPath).size, 200000);
  assert.deepEqual(fs.readFileSync(job.destPath), fs.readFileSync(staged), "the same bytes");
  if (process.platform !== "win32") assert.ok(fs.statSync(job.destPath).nlink >= 2 || !fs.existsSync(staged), "a link, not a copy");
});
