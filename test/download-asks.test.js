// What becomes of a request: which title it is, whose folder it lands in, what an
// admin's yes and no do to it, and what comes into the library beside the film.
//
// Private server and fake download engine: test/support/home.js, fake-engine.js.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let S, H, downloads, D, config, scanner;
let engine;
let T = Date.now();
let sources = {};
const MIN = 60 * 1000;

const HASH = (c) => String(c).repeat(40).slice(0, 40);
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
};

before(() => {
  H = home();
  S = H.S;
  config = S("config");
  downloads = S("media/downloads");
  scanner = S("media/scanner");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3 });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null;
  D.seams.clock = () => T;
  D.seams.wall = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async (job) => ({ imdbId: job.imdbId, streams: sources[job.imdbId] || [] });
  config.DOWNLOAD_RACE = false;
});

const reset = async () => {
  for (const j of downloads.rawJobs()) downloads.remove(j.id);
  await flush();
  engine.reset();
  D.store.data.length = 0;
  sources = {};
  config.DOWNLOAD_MIN_FREE_PERCENT = 0;
  T += 24 * 3600e3;
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
let n = 0;
const film = (hash, over = {}) => ({ infoHash: hash, fileIdx: 0, type: "movie", imdbId: `tt77${String(++n).padStart(5, "0")}`, title: `Asked Film ${n}`, year: 2020, quality: "1080p", sizeBytes: 100000, seeders: 50, profile: "aaaaaaaaaaaa", ...over });
const episode = (hash, over = {}) => film(hash, { type: "show", imdbId: "tt7700999", title: "Asked Show", year: 2019, season: 1, episode: 2, ...over });
const ask = async (fields) => {
  const r = downloads.create(fields);
  assert.ok(r.job && !r.error && !r.alreadyAvailable, JSON.stringify(r).slice(0, 300));
  await flush();
  return r.job.id;
};
const land = async (hash, id) => {
  engine.finish(hash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(id).status), "the copy into the library");
  await flush();
  assert.equal(jobOf(id).status, "done", jobOf(id).error || "");
  return jobOf(id);
};
const run = async (seconds, step = 10) => {
  for (let s = 0; s < seconds; s += step) { T += step * 1000; await D.poll(); await flush(); }
};
const inLibrary = (...at) => path.join(config.LIBRARIES.movies[0], ...at);
const put = (file, text = "x") => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// ====================================================================

test("another film of the same name is no film that is here: the Dune of 1984 comes although 2021's is in the library", async () => {
  await reset();
  put(inLibrary("Dune (2021)", "Dune (2021).mkv"));
  scanner.scan();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const id = await ask(film(A, { title: "Dune", year: 1984, imdbId: "tt0087182" }));
  assert.equal(jobOf(id).status, "downloading");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 2021, imdbId: "tt1160419" })).alreadyAvailable, "the one that is here is not fetched again");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 2022, imdbId: "tt1160419" })).alreadyAvailable, "nor when two lists are a year apart about it");
  S("media/imdb").remember("Dune", "movie", 2021, "tt1160419");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 1999, imdbId: "tt1160419" })).alreadyAvailable, "the id says it is the same, whatever the year");
});

test("a name with a sign no folder can carry: what comes in is still known as that film, or that show", async () => {
  await reset();
  const identity = S("media/identity");
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const face = film(A, { title: "Face/Off", year: 1997, imdbId: "tt0119094" });
  const { destPath } = await land(A, await ask(face));
  assert.equal(path.basename(destPath), "FaceOff (1997).mkv");
  const here = identity.findLibraryFor({ imdbId: "tt0119094", type: "movie", title: "Face/Off", year: 1997 });
  assert.equal(here && here.id, scanner.idForPath(destPath), "its page offers to play it");
  assert.equal((downloads.create({ ...face, infoHash: B }).alreadyAvailable || {}).id, here.id, "and it is not fetched a second time");
  const nip = { title: "Nip/Tuck", imdbId: "tt0361217", year: 2003 };
  const ep = await land(C, await ask(episode(C, nip)));
  assert.equal((identity.findLibraryPlayable({ ...nip, type: "show", season: 1, episode: 2 }) || {}).id, scanner.idForPath(ep.destPath));
  // …a film that is on the disk without its id being known
  put(inLibrary("310 to Yuma (2007)", "310 to Yuma (2007).mkv"));
  scanner.scan();
  assert.ok(downloads.create(film(B, { title: "3:10 to Yuma", year: 2007 })).alreadyAvailable);
});

test("Try again does not say the year: the film still gets its own folder, not that of the other film of its name", async () => {
  await reset();
  put(inLibrary("Heat (1995)", "Heat (1995).mkv"));
  scanner.scan();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A, { title: "Heat", year: 1986, imdbId: "tt0093164" });
  const first = await ask(req);
  downloads.cancel(first, "admin");
  const { year, ...again } = req; // (what the website and the apps send)
  const id = await ask({ ...again, infoHash: B });
  assert.equal(jobOf(id).year, year);
  downloads.remove(first);
  const job = await land(B, id);
  assert.equal(path.relative(inLibrary(), job.destPath), path.join("Heat (1986)", "Heat (1986).mkv"));
  assert.deepEqual(fs.readdirSync(inLibrary("Heat (1995)")).filter((f) => /\.mkv$/.test(f)), ["Heat (1995).mkv"]);
});

test("Try again on a further version of a film that is here: that version, not 'it is here already'", async () => {
  await reset();
  put(inLibrary("Twice (2015)", "Twice (2015).mkv"));
  scanner.scan();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const { another, year, ...again } = film(A, { title: "Twice", year: 2015, another: true }); // (again: what the website and the apps send)
  const first = await ask({ ...again, year, another });
  downloads.cancel(first, "admin");
  await flush();
  engine.define(A);
  assert.ok(downloads.create({ ...again, infoHash: B }).alreadyAvailable, "another copy, not asked for as a further one");
  const id = await ask(again);
  downloads.remove(first);
  assert.equal(path.basename((await land(A, id)).destPath), "Twice (2015) (2).mkv");
});

test("the admin's Try again starts now, and from the first copy again: not tomorrow, nor after one more look", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const nobody = () => engine.set(A, 1, null, { speed: 0, seeders: 0, connections: 0 });
  nobody();
  const req = film(A);
  const id = await ask(req);
  await run(20 * MIN / 1000);
  assert.ok(jobOf(id).retryAt, "nobody shares it: it waits for its next look");
  downloads.cancel(id, "admin");
  downloads.approve(id);
  await flush();
  assert.equal(jobOf(id).status, "downloading", "asked for again, it does not wait for that look");
  // …and one that had used up every look and every copy
  Object.assign(jobOf(id), { retries: 19, tried: ["c", "d", "e"].map((h) => ({ h: HASH(h), kind: "dead" })) });
  nobody();
  await run(12 * MIN / 1000);
  assert.match(jobOf(id).error || jobOf(id).status, /^No one is sharing this right now/);
  sources[req.imdbId] = [{ infoHash: B, fileIdx: 0, quality: "1080p", sizeBytes: 100000, seeders: 50, provider: "p", release: "Release.B" }];
  engine.define(A);
  nobody();
  downloads.approve(id);
  await flush();
  await run(12 * MIN / 1000);
  assert.deepEqual([jobOf(id).status, jobOf(id).infoHash, jobOf(id).error], ["downloading", B, null], "the copy that is there now is found");
});

test("the admin's Try again on something that came from another copy meanwhile: it is not fetched a second time", async () => {
  await reset();
  for (const [make, more, hashes] of [[film, { title: "Second Try" }, "abc"], [episode, { title: "Second Show", imdbId: "tt7700601" }, "def"]]) {
    const [A, B, C] = [...hashes].map(HASH);
    for (const h of [A, B, C]) engine.define(h);
    const req = make(A, more);
    const id = await ask(req);
    downloads.cancel(id, "admin");
    const other = await ask({ ...req, infoHash: B });
    assert.deepEqual(downloads.approve(id), { error: "It is on its way already." });
    const { destPath } = await land(B, other);
    assert.deepEqual(downloads.approve(id), { error: "It is here already." });
    assert.equal(jobOf(id).status, "canceled");
    assert.deepEqual(fs.readdirSync(path.dirname(destPath)).filter((f) => /\.mkv$/.test(f)), [path.basename(destPath)]);
    // …the next episode is another thing, and so is a further version somebody wants
    const more2 = await ask(make(C, { ...more, imdbId: req.imdbId, ...(req.episode ? { episode: 3 } : { another: true }) }));
    downloads.cancel(more2, "admin");
    downloads.approve(more2);
    await flush();
    assert.equal(jobOf(more2).status, "downloading");
    downloads.cancel(more2, "admin");
  }
});

test("the film was in before the admin's Stop was pressed: it stays a finished download", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const id = await ask(film(A));
  const { destPath } = await land(A, id);
  assert.deepEqual(downloads.cancel(id, "admin"), { error: "already finished" });
  assert.equal(jobOf(id).status, "done");
  assert.ok(fs.existsSync(destPath));
});

test("the film is in the library and only its poster is still coming: 'Stop' and 'No' come too late, and nobody is told it is not coming", async (t) => {
  await reset();
  const [upstream, realtime] = [S("lib/upstream"), S("realtime")];
  const real = [upstream.fetch, realtime.broadcastEach];
  t.after(() => { [upstream.fetch, realtime.broadcastEach] = real; });
  let poster;
  upstream.fetch = () => new Promise((r) => { poster = r; });
  const told = [];
  realtime.broadcastEach = (fn) => told.push(fn({ profileId: "aaaaaaaaaaaa" }).job.status);
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const id = await ask(film(A, { title: "Nearly There", poster: "https://image.tmdb.org/t/p/w500/x.jpg" }));
  engine.finish(A);
  T += 1000;
  await D.poll();
  await until(() => poster, "the poster is asked for");
  assert.ok(fs.existsSync(inLibrary("Nearly There (2020)", "Nearly There (2020).mkv")));
  for (const no of [downloads.cancelOwn(id, { id: "aaaaaaaaaaaa" }), downloads.cancel(id, "admin"), downloads.decline(id)]) assert.deepEqual(no, { error: "already finished" });
  poster(new Response(Buffer.from("a poster")));
  await until(() => jobOf(id).status === "done", "the end of it");
  assert.deepEqual([...new Set(told)], ["downloading", "done"]);
  assert.deepEqual(downloads.decline(id), { error: "already finished" });
  // …and a No that does stop one lets the next in line begin
  const settings = S("lib/settings").data;
  const { maxActiveDownloads } = settings;
  t.after(() => { settings.maxActiveDownloads = maxActiveDownloads; });
  settings.maxActiveDownloads = 1;
  const [one, two] = [await ask(film(B)), await ask(film(C))];
  assert.deepEqual([jobOf(one).status, jobOf(two).status], ["downloading", "approved"]);
  downloads.decline(one);
  await flush();
  assert.equal(jobOf(two).status, "downloading");
});

test("an episode out of a season pack brings its own subtitles, not the neighbour's that came with a shared piece", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  const at = (...p) => path.join("Asked.Show.S01.1080p", ...p);
  const names = [
    at("Asked.Show.S01E01.1080p.mkv"), at("Asked.Show.S01E01.1080p.srt"),
    at("Asked.Show.S01E02.1080p.mkv"), at("Asked.Show.S01E02.1080p.srt"), at("Asked.Show.S01E02.1080p.Hebrew.SRT"),
    at("Subs", "Asked.Show.S01E01.1080p", "2_English.srt"), at("Subs", "Asked.Show.S01E02.1080p", "3_French.srt"),
  ];
  const whole = (hash, ...files) => { for (const i of files) engine.set(hash, i, "all"); };
  engine.define(A, { names });
  const id = await ask(episode(A, { fileIdx: 2 }));
  whole(A, 2, 3, 4, 5, 6, 7);
  T += 1000;
  await D.poll();
  await until(() => jobOf(id).status !== "downloading", "the episode");
  const beside = (file) => fs.readdirSync(path.dirname(file)).filter((f) => /\.srt$/i.test(f)).sort();
  assert.deepEqual(beside(jobOf(id).destPath), [
    "Asked Show S01E02.3_French.srt", "Asked Show S01E02.Asked.Show.S01E02.1080p.Hebrew.srt", "Asked Show S01E02.Asked.Show.S01E02.1080p.srt",
  ]);

  // two films in one torrent, and one film whose subtitles say nothing of it
  engine.define(B, { names: ["Pair/Film.One.2001.mkv", "Pair/Film.One.2001.srt", "Pair/Film.One.Two.2004.mkv", "Pair/Film.One.Two.2004.en.srt"].map(path.normalize) });
  const two = await ask(film(B, { title: "Film One Two", year: 2004, fileIdx: 2 }));
  whole(B, 2, 3, 4);
  engine.define(C, { names: ["Alone/alone.mkv", "Alone/Subs/2_English.srt"].map(path.normalize) });
  const alone = await ask(film(C, { title: "Alone", year: 2005 }));
  whole(C, 1, 2);
  T += 1000;
  await D.poll();
  await until(() => [two, alone].every((x) => jobOf(x).status !== "downloading"), "both films");
  assert.deepEqual(beside(jobOf(two).destPath), ["Film One Two (2004).Film.One.Two.2004.en.srt"]);
  assert.deepEqual(beside(jobOf(alone).destPath), ["Alone (2005).2_English.srt"]);
});

test("the owner's own picture of a show stays its picture when an episode comes in", async (t) => {
  await reset();
  const upstream = S("lib/upstream");
  const real = upstream.fetch;
  t.after(() => { upstream.fetch = real; });
  upstream.fetch = async () => new Response(Buffer.from("a poster from the internet"));
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const root = config.LIBRARIES.shows[0];
  put(path.join(root, "Own Picture (2019)", "Poster.png"), "the owner's");
  scanner.scan();
  const poster = "https://image.tmdb.org/t/p/w500/x.jpg";
  await land(A, await ask(episode(A, { title: "Own Picture", imdbId: "tt7700501", poster })));
  assert.equal(fs.existsSync(path.join(root, "Own Picture (2019)", "cover.jpg")), false);
  await land(B, await ask(episode(B, { title: "No Picture", imdbId: "tt7700502", poster })));
  assert.equal(fs.readFileSync(path.join(root, "No Picture (2019)", "cover.jpg"), "utf8"), "a poster from the internet", "one that has none still gets it");
});

test("two hundred later downloads do not make the tidy-up forget the episodes smart downloads brought", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const first = await ask(episode(A, { title: "Long Kept", imdbId: "tt7700901", smart: true, auto: "next" }));
  const { destPath } = await land(A, first);
  for (let i = 0; i < 210; i++) D.store.data.unshift({ id: `later${i}`, type: "movie", status: "canceled", title: `Later ${i}`, infoHash: HASH("f"), fileIdx: 0 });
  engine.define(HASH("b"));
  const now = await ask(film(HASH("b")));
  assert.deepEqual(downloads.smartOnDisk().map((j) => j.destPath), [destPath]);
  const left = downloads.rawJobs().map((j) => j.id);
  assert.equal(left.length, 202);
  assert.deepEqual([left[0], left[1], left[200], left[201]], [now, "later209", "later10", first], "the oldest of the others went");
});

test("the disk gate counts what is on its way to the same drive, and nothing of another drive", async (t) => {
  await reset();
  const [disk, drives] = [S("lib/disk"), S("lib/drives")];
  const real = [disk.spaceSync, drives.onPath, drives.pickRoot];
  const films = config.LIBRARIES.movies;
  t.after(() => { [disk.spaceSync, drives.onPath, drives.pickRoot] = real; films.length = 1; D.store.data.length = 0; });
  const GB = 1e9;
  disk.spaceSync = () => ({ free: 200 * GB, total: 1000 * GB, freePct: 20 });
  config.DOWNLOAD_MIN_FREE_PERCENT = 5;
  let showsOn = "E:";
  drives.onPath = (p) => ({ drive: { id: p.startsWith(config.LIBRARIES.shows[0]) ? showsOn : p.startsWith(films[0]) ? "D:" : "F:" }, network: false, answering: true });
  D.store.data.push({ id: "s1", type: "show", status: "approved", sizeBytes: 300 * GB });
  assert.equal(D.diskGate("movie", 10 * GB).ok, true, "a season on its way to E: takes nothing from D:");
  assert.equal(D.diskGate("show", 10 * GB).ok, false, "on E: it does");
  showsOn = "D:";
  assert.equal(D.diskGate("movie", 10 * GB).ok, false, "both folders on one drive");
  // films in two folders, and the shows on the drive of the first
  films.push(path.join(H.root, "media", "more films"));
  const counted = {};
  drives.pickRoot = (kind, asked, { committedOn }) => { for (const r of films) counted[r] = committedOn(r); return { root: films[0], full: false }; };
  assert.equal(D.diskGate("movie", 10 * GB).ok, false, "the season counts on the drive it goes to");
  assert.deepEqual(films.map((r) => counted[r]), [300 * GB, 0]);
});

test("the disk gate: what downloads to another drive has all of its file still to land; what goes on after a restart only the rest", async (t) => {
  await reset();
  const [disk, drives] = [S("lib/disk"), S("lib/drives")];
  const real = [disk.spaceSync, drives.onPath, engine.STAGING_ROOT];
  t.after(() => { [disk.spaceSync, drives.onPath, engine.STAGING_ROOT] = real; D.store.data.length = 0; config.DOWNLOAD_MIN_FREE_PERCENT = 0; });
  const GB = 1e9;
  disk.spaceSync = () => ({ free: 150 * GB, total: 1000 * GB, freePct: 15 });
  config.DOWNLOAD_MIN_FREE_PERCENT = 5;
  engine.STAGING_ROOT = H.staging;
  let tempOn = "C:";
  drives.onPath = (p) => ({ drive: { id: p.startsWith(H.staging) ? tempOn : "D:" }, network: false, answering: true });
  const on = (over) => { D.store.data.length = 0; D.store.data.push({ id: "m1", type: "movie", status: "downloading", sizeBytes: 60 * GB, progress: 0.9, ...over }); return D.diskGate("movie", 50 * GB).ok; };
  assert.equal(on({}), false, "60 GB are still to come to D:, although 54 of them are on C:");
  assert.equal(on({ phase: "copying", progress: 1, copyProgress: 0.9 }), true, "being copied: the rest of it");
  assert.equal(on({ progress: 0, sizeBytes: 45 * GB, attempts: [{ sizeBytes: 45 * GB, progress: 0 }, { sizeBytes: 40 * GB, progress: 0 }] }), true, "a race: one of the two comes over");
  tempOn = "D:";
  assert.equal(on({}), true, "on the same drive they are there");
  assert.equal(on({ attempts: [{ sizeBytes: 60 * GB, progress: 0.5 }, { sizeBytes: 60 * GB, progress: 0 }] }), false, "a race: both arrive there");
  // after a restart: 180 GB of which 170 are there
  const A = HASH("a");
  const goesOn = async (over) => {
    engine.define(A);
    D.store.data.length = 0;
    D.store.data.push({ ...film(A), id: "m2", at: new Date(T).toISOString(), status: "approved", autoApproved: true, sizeBytes: 180 * GB, progress: 0.95, ...over });
    downloads.pumpNow();
    await flush();
    return jobOf("m2").status;
  };
  assert.equal(await goesOn({}), "downloading");
  downloads.cancel("m2", "admin");
  await flush();
  assert.equal(await goesOn({ retryAt: new Date(T - 1000).toISOString() }), "pending", "but not what another copy had brought");
  // held because the disk was full: what it has counts there too
  await goesOn({ status: "pending", diskHold: true });
  D.diskRecheck();
  await flush();
  assert.equal(jobOf("m2").status, "downloading", "it goes on when the rest of it fits");
  downloads.cancel("m2", "admin");
  await flush();
  tempOn = "C:";
  assert.equal(await goesOn({}), "pending", "nor what is on another drive");
});

test("asked for while the queue is full: the person's other devices hear of it at once, not when it starts", async (t) => {
  await reset();
  const [settings, realtime] = [S("lib/settings").data, S("realtime")];
  const real = [settings.maxActiveDownloads, realtime.broadcastEach];
  t.after(() => { [settings.maxActiveDownloads, realtime.broadcastEach] = real; config.DOWNLOAD_MIN_FREE_PERCENT = 0; });
  settings.maxActiveDownloads = 1;
  const heard = [];
  realtime.broadcastEach = (fn) => { const { job } = fn({ profileId: "aaaaaaaaaaaa" }); heard.push([job.id, job.status, job.mine]); };
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const one = await ask(film(A));
  const two = await ask(film(B));
  assert.deepEqual(heard.filter(([id]) => id === two), [[two, "approved", true]]);
  config.DOWNLOAD_MIN_FREE_PERCENT = 100;
  const three = await ask(film(C));
  assert.deepEqual(heard.filter(([id]) => id === three), [[three, "pending", true]], "and of one the admin is asked about");
  assert.equal(heard.filter(([id, status]) => id === one && status !== "downloading").length, 0);
});

test("a season of a new show asked for at once stays together: not one episode here, the next on the other drive", async (t) => {
  await reset();
  const drives = S("lib/drives");
  const { pickRoot, onPath } = drives;
  const shows = config.LIBRARIES.shows;
  const two = path.join(H.root, "media", "more shows");
  shows.push(two);
  t.after(() => { Object.assign(drives, { pickRoot, onPath }); shows.length = 1; });
  drives.onPath = (p) => ({ drive: { id: p.startsWith(two) ? "E:" : "D:" }, network: false, answering: true });
  // (as lib/drives/rules.js pick: where the show is, else the drive with the most room)
  drives.pickRoot = (kind, asked, { hasShowAt, committedOn }) => {
    const root = shows.find(hasShowAt) || [...shows].sort((a, b) => committedOn(a) - committedOn(b))[0];
    return { root, why: "test", full: false };
  };
  const A = HASH("a");
  engine.define(A, { files: 4 });
  const season = [1, 2, 3].map((e) => downloads.create(episode(A, { fileIdx: e - 1, episode: e, title: "Together", imdbId: "tt7700701" })).job.id);
  const other = downloads.create(episode(A, { fileIdx: 3, title: "Another", imdbId: "tt7700702" })).job.id;
  await flush();
  assert.deepEqual(season.map((id) => jobOf(id).destRoot), [shows[0], shows[0], shows[0]]);
  assert.equal(jobOf(other).destRoot, two, "another show goes where there is room");
});
