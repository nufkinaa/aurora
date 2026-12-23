// What can go wrong around a running download, played out against a fake engine on a
// fake clock: the disk fills up, the server or the engine goes down at the wrong moment,
// somebody takes it back while its file is looked at, a second copy is a fake.
//
// Private server and fake download engine: test/support/home.js, fake-engine.js.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { Writable } = require("stream");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

const MIN = 60 * 1000;
let S, downloads, D, config, settings, badreleases;
let engine;
let T = Date.now();
let load = { watching: 0, streams: 0 };
let sources = {};
let probe = async () => null;

const HASH = (c) => String(c).repeat(40).slice(0, 40);
// (setImmediate only: some tests put the timers on a clock of their own)
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await flush(4);
  }
};

before(() => {
  const H = home();
  S = H.S;
  config = S("config");
  downloads = S("media/downloads");
  settings = S("lib/settings");
  badreleases = S("media/badreleases");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.clock = () => T;
  D.seams.wall = () => T;
  D.seams.load = () => load;
  D.seams.streaming = () => new Set();
  D.seams.probe = (file) => probe(file);
  D.seams.findSources = async (job) => {
    if (!sources[job.imdbId]) throw new Error("no such title");
    return { streams: badreleases.apply(job.imdbId, sources[job.imdbId]) };
  };
});

const reset = async () => {
  D.resetPreempt();
  for (const j of downloads.rawJobs()) downloads.remove(j.id);
  await flush();
  engine.reset();
  D.line.total = 0; D.line.at = 0; D.line.peak = null;
  D.store.data.length = 0;
  load = { watching: 0, streams: 0 };
  sources = {};
  probe = async () => null;
  settings.data.maxActiveDownloads = 4;
  config.DOWNLOAD_RACE = false;
  config.DOWNLOAD_MIN_FREE_PERCENT = 0;
  T += 24 * 3600e3;
};
const source = (hash, over = {}) => ({
  infoHash: hash, fileIdx: 0, quality: "1080p", sizeBytes: 100000, seeders: 50, provider: `prov-${hash.slice(0, 2)}`,
  release: `Release.${hash.slice(0, 4)}`, cam: false, dubbed: false, pack: false, ...over,
});
let n = 0;
const film = (hash, over = {}) => ({ infoHash: hash, fileIdx: 0, type: "movie", imdbId: `tt55${String(++n).padStart(5, "0")}`, title: `Mishap ${n}`, year: 2021, quality: "1080p", sizeBytes: 100000, seeders: 50, profile: "aaaaaaaaaaaa", ...over });
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
const start = async (req) => {
  const r = downloads.create(req);
  assert.ok(r.job && !r.error, JSON.stringify(r));
  await flush();
  return r.job.id;
};
const run = async (seconds, step = 10) => { for (let s = 0; s < seconds; s += step) { T += step * 1000; await D.poll(); await flush(); } };
const inLibrary = (req) => {
  const dir = path.join(config.LIBRARIES.movies[0], `${req.title} (${req.year})`);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mkv|part)$/.test(f)) : [];
};
// The server stops here and another one starts on what is written down.
const restart = () => {
  const saved = JSON.parse(JSON.stringify(downloads.rawJobs()));
  D.active.clear();
  D.store.data.length = 0;
  D.store.data.push(...saved);
  D.resume();
};

test("the only download, held because the disk is full, goes on by itself when there is room: also after a restart", async (t) => {
  await reset();
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  D.seams.auto = true;
  t.after(() => { D.seams.auto = false; });
  const A = HASH("a");
  engine.define(A);
  const id = await start(film(A));
  const full = async () => {
    t.mock.timers.tick(1000);
    await flush();
    engine.set(A, 1, null, { state: "error", error: "Not enough disk space", errorCode: 9 });
    t.mock.timers.tick(1000);
    await flush();
    assert.deepEqual([jobOf(id).status, jobOf(id).diskHold, D.active.size], ["pending", true, 0]);
  };
  const aMinuteOn = async () => { T += 61e3; t.mock.timers.tick(61e3); await flush(); };
  await full();
  await aMinuteOn();
  assert.equal(jobOf(id).status, "downloading", "nothing else has to run for it to be looked at again");
  await full();
  restart();
  await aMinuteOn();
  assert.equal(jobOf(id).status, "downloading", "after a restart too");
  downloads.remove(id);
  await flush();
});

test("held for a full disk, it does not start over while the disk is still too full for it", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const id = await start(film(A));
  jobOf(id).sizeBytes = 900e12; // (more than any disk here; the free-space rule is off)
  engine.set(A, 1, null, { state: "error", error: "Not enough disk space", errorCode: 9 });
  await run(10);
  assert.equal(jobOf(id).status, "pending");
  D.diskRecheck();
  assert.equal(jobOf(id).status, "pending");
  jobOf(id).sizeBytes = 100000;
  D.diskRecheck();
  await flush();
  assert.equal(jobOf(id).status, "downloading");
});

test("the library drive fills up while a finished film is copied in: it waits with its bytes, and lands when there is room", async (t) => {
  await reset();
  const [linkWas, realCWS] = [D.seams.link, fs.createWriteStream];
  t.after(() => { D.seams.link = linkWas; fs.createWriteStream = realCWS; });
  D.seams.link = false;
  let full = true;
  fs.createWriteStream = (p, ...rest) => (full && /\.aurora-dl-/.test(String(p))
    ? new Writable({ write: (c, e, cb) => cb(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })) })
    : realCWS(p, ...rest));
  const A = HASH("a");
  engine.define(A);
  const req = film(A);
  const id = await start(req);
  engine.set(A, 1, "all");
  await run(10);
  await until(() => jobOf(id).status !== "downloading", "the copy to stop");
  assert.deepEqual([jobOf(id).status, jobOf(id).diskHold], ["pending", true], jobOf(id).error || "");
  assert.ok(!engine.log.purged.includes(A), "every byte of it is still there");
  assert.deepEqual(inLibrary(req), [], "half a file is not left in the full library");
  full = false;
  D.diskRecheck();
  await flush();
  await run(10);
  await until(() => jobOf(id).status === "done", "the landing");
  assert.deepEqual(inLibrary(req), [`${req.title} (${req.year}).mkv`]);
});

test("taken back while its file is looked at, and that finds a fake: it stays taken back, it has not failed", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  let answer;
  probe = () => new Promise((r) => { answer = () => r({ invalid: true, video: false, duration: 0 }); });
  const id = await start(film(A));
  engine.set(A, 1, "all");
  await run(10);
  await until(() => answer, "the look at the file");
  downloads.cancel(id, "self");
  answer();
  await flush(20);
  assert.deepEqual([jobOf(id).status, jobOf(id).error], ["canceled", null]);
  // …and asked for again meanwhile: the new start is not stopped by the old look
  answer = null;
  engine.define(A);
  downloads.approve(id);
  await flush();
  engine.set(A, 1, "all");
  await run(10);
  await until(() => answer, "the second look");
  const old = answer;
  downloads.cancel(id, "self");
  engine.define(A);
  downloads.approve(id);
  await flush();
  const rec = D.active.get(id);
  old();
  await flush(20);
  assert.deepEqual([jobOf(id).status, D.active.get(id) === rec], ["downloading", true]);
});

test("the server restarts after a film is in place and before its subtitles are: it is done, not fetched and filed a second time", async (t) => {
  await reset();
  const torrent = S("media/torrent");
  const real = torrent.getSubtitleSources;
  t.after(() => { torrent.getSubtitleSources = real; });
  torrent.getSubtitleSources = () => new Promise(() => {}); // (a provider that takes its time)
  const A = HASH("a");
  engine.define(A);
  const req = film(A);
  const id = await start(req);
  engine.set(A, 1, "all");
  await run(10);
  await until(() => inLibrary(req).some((f) => f.endsWith(").mkv")), "the film in place");
  await flush(20);
  assert.equal(jobOf(id).status, "downloading", "its subtitles are still coming");
  engine.reset();
  engine.define(A);
  torrent.getSubtitleSources = async () => [];
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  D.seams.auto = true;
  restart();
  t.mock.timers.tick(5000);
  D.seams.auto = false;
  t.mock.timers.reset();
  await flush();
  if (D.active.size) { engine.set(A, 1, "all"); await run(10); }
  await until(() => jobOf(id).status === "done", "it to be done");
  await flush(20);
  assert.deepEqual(inLibrary(req), [`${req.title} (${req.year}).mkv`]);
  assert.equal(engine.log.added.length, 0, "nothing was fetched again");
  assert.ok(downloads.publicJob(jobOf(id)).libraryId, "it can be played from the list");
  // (in the seconds before that goes on it cannot be taken back either: it is there)
  D.store.data.push({ ...req, id: "inplace", status: "downloading", landed: path.join(config.LIBRARIES.movies[0], inLibrary(req)[0]) });
  assert.deepEqual([downloads.cancel("inplace", "self").error, downloads.decline("inplace").error], ["already finished", "already finished"]);
});

test("a download that was held back for an episode somebody watches is not given up on for the quiet that made", async () => {
  await reset();
  const [X, E] = ["1", "e"].map(HASH);
  engine.define(X, { reported: 9e9 });
  engine.define(E, { reported: 1.4e9 });
  const req = film(X, { sizeBytes: 9e9 });
  sources[req.imdbId] = [source(X, { sizeBytes: 9e9 }), source(HASH("2"), { sizeBytes: 9e9 })];
  engine.define(HASH("2"), { reported: 9e9 });
  const id = await start(req);
  engine.set(X, 1, 3e9, { speed: 9e6, connections: 30 }); // (many people, none with the whole file)
  await run(60);
  const ep = downloads.create({ infoHash: E, fileIdx: 0, type: "show", imdbId: "tt5500999", title: "Mishap Show", season: 1, episode: 3, quality: "1080p", sizeBytes: 1.4e9, seeders: 120, smart: true, auto: "next" }).job.id;
  downloads.markUrgent({ imdbId: "tt5500999", season: 1, episode: 3 }, T + 60 * MIN);
  await flush();
  engine.set(E, 1, 1e6, { speed: 1.9e6, seeders: 40, connections: 40 }); // (held for all of the 12 minutes a hold may last)
  engine.set(X, 1, null, { speed: 24000 }); // (a trickle: no piece of 16 MB is whole for many minutes)
  await run(10);
  assert.ok(jobOf(id).heldBack, "held back");
  for (let got = 1e6; jobOf(id).heldBack; got += 19e6) { engine.set(E, 1, got); await run(10); }
  engine.set(X, 1, null, { speed: 9e6 });
  await run(20);
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).health.state, jobOf(id).tried], [X, "ok", undefined]);
  downloads.remove(ep);
});

test("a second source that is a fake is dropped the moment its files are known: the slow original keeps what it has", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B, { names: ["Film.2021.1080p.exe"] });
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  engine.set(A, 1, 500, { speed: 2, seeders: 1, connections: 1 });
  while (!jobOf(id).race) { await run(10); assert.ok(engine.log.added.length < 3); }
  engine.set(B, 1, "all", { speed: 5e6, seeders: 90, connections: 90 }); // (a small program is there in no time)
  await run(20);
  await flush(20);
  assert.ok(!engine.log.removed.includes(A) && !engine.log.purged.includes(A), "the original is not thrown away for it");
  assert.deepEqual([jobOf(id).status, jobOf(id).infoHash, jobOf(id).race], ["downloading", A, null]);
  assert.ok(engine.log.removed.includes(B));
});

test("a second source listed with its sample's number is raced with the film in it", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B, { names: ["Sample/film-sample.mkv", "Film.2021.1080p.mkv"], lengths: [2000, 100000] });
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  engine.set(A, 1, 500, { speed: 2, seeders: 1, connections: 1 });
  while (!jobOf(id).race) { await run(10); assert.ok(engine.log.added.length < 3); }
  engine.set(B, 1, "all", { speed: 5e6, seeders: 90, connections: 90 });
  await run(20);
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).fileIdx], [A, 0], "a finished sample wins nothing");
  engine.set(B, 2, "all");
  await run(10);
  await until(() => jobOf(id).status === "done", "the landing");
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).fileIdx], [B, 1]);
  assert.equal(fs.statSync(jobOf(id).destPath).size, 100000);
});

test("the torrent finishes before the engine was told which file it is: the right one is asked for, not waited for", async (t) => {
  await reset();
  const A = HASH("a");
  engine.define(A, { names: ["Sample/film-sample.mkv", "Film.2021.1080p.mkv"], lengths: [20000, 100000] });
  const realSelect = engine.select;
  t.after(() => { engine.select = realSelect; });
  engine.select = async () => { throw new Error("aria2.changeOption: Cannot change option for GID#1"); }; // (what a finished one says)
  const id = await start(film(A));
  engine.set(A, 1, "all", { state: "complete" });
  await run(10);
  downloads.pumpNow();
  await flush();
  assert.ok(engine.log.added.includes(`${A}#2`), `asked for: ${engine.log.added}`);
  engine.set(A, 2, "all");
  await run(10);
  await until(() => jobOf(id).status === "done", "the film to land");
  assert.equal(fs.statSync(jobOf(id).destPath).size, 100000);
  assert.equal(jobOf(id).tried, undefined, "and the copy is not held to be a bad one");
});

test("the engine does not answer for a moment: its downloads stay in it", async (t) => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const id = await start(film(A));
  engine.set(A, 1, 30000, { speed: 1e6, seeders: 3, connections: 3 });
  await run(10);
  const real = engine.status;
  t.after(() => { engine.status = real; });
  engine.status = async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
  const gid = engine.gidOf(A);
  await run(20);
  engine.status = real;
  await run(10);
  assert.deepEqual([jobOf(id).status, engine.gidOf(A), engine.log.removed.length], ["downloading", gid, 0]);
});

test("the engine goes down while a copy's details are looked for: the copy is not called a fake for it", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A, { meta: false });
  engine.define(HASH("b"));
  const req = film(A);
  sources[req.imdbId] = [source(A), source(HASH("b"))];
  const id = await start(req);
  const add = engine.add;
  // (what aria2.js says of a fetch nobody answers, and of a new engine that does not know the old one's download)
  for (const e of [Object.assign(new TypeError("fetch failed")), new Error("aria2.tellStatus: GID 2089b05ecca3d829 is not found")]) {
    let fell = null;
    engine.add = () => new Promise((_, no) => { fell = no; });
    D.active.clear();
    jobOf(id).status = "approved";
    downloads.pumpNow();
    await flush();
    fell(e);
    await flush();
    engine.add = add;
    assert.deepEqual([jobOf(id).status, jobOf(id).infoHash, jobOf(id).tried], ["approved", A, undefined], e.message);
  }
  assert.deepEqual(badreleases.forTitle(req.imdbId), []);
});

test("the computer slept: what was running goes on, no copy is given up on for the hours nobody was there", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  engine.set(A, 1, 30000, { speed: 1e6, seeders: 0, connections: 3 });
  await run(30);
  T += 8 * 3600e3;
  await run(10);
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).health.state, jobOf(id).tried], [A, "ok", undefined]);
});

test("the admin said yes to a download on a full disk: its next copy needs no second yes", async () => {
  await reset();
  config.DOWNLOAD_MIN_FREE_PERCENT = 100;
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  assert.equal(jobOf(id).status, "pending");
  downloads.approve(id);
  await flush();
  await run(9 * 60);
  assert.deepEqual([jobOf(id).status, jobOf(id).infoHash], ["downloading", B]);
});

test("a next copy the disk has no room for is the one that starts when the admin says yes", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  config.DOWNLOAD_MIN_FREE_PERCENT = 100;
  await run(9 * 60);
  assert.equal(jobOf(id).status, "pending");
  downloads.approve(id);
  await flush();
  assert.deepEqual([jobOf(id).status, jobOf(id).infoHash], ["downloading", B]);
  assert.ok(engine.log.purged.includes(A), "the dead one's bytes are gone");
});

test("taken back while it is copied into the library: the copying stops there and then", async (t) => {
  await reset();
  const [linkWas, realCWS] = [D.seams.link, fs.createWriteStream];
  t.after(() => { D.seams.link = linkWas; fs.createWriteStream = realCWS; });
  D.seams.link = false;
  let wrote = 0;
  let more = null;
  fs.createWriteStream = (p, ...rest) => {
    if (!/\.aurora-dl-/.test(String(p))) return realCWS(p, ...rest);
    fs.writeFileSync(p, "");
    return new Writable({ highWaterMark: 1, write: (c, e, cb) => { wrote += c.length; fs.appendFileSync(p, c); more = cb; } });
  };
  const A = HASH("a");
  engine.define(A, { length: 64 * 1024 * 1024 });
  const req = film(A, { sizeBytes: 64 * 1024 * 1024 });
  const id = await start(req);
  engine.set(A, 1, "all");
  await run(10);
  await until(() => more, "the first piece");
  downloads.cancel(id, "self");
  const at = wrote;
  await until(() => { const cb = more; more = null; if (cb) cb(); return !inLibrary(req).length; }, "the half copy to go");
  assert.ok(wrote - at <= 8 * 1024 * 1024, `${Math.round((wrote - at) / 1048576)} MB more were copied for nobody`);
  assert.equal(jobOf(id).status, "canceled");
});

test("the season goes on with an episode that is already here: the next season's first is not what somebody waits for", async (t) => {
  await reset();
  const identity = S("media/identity");
  const real = identity.findLibraryPlayable;
  t.after(() => { identity.findLibraryPlayable = real; });
  const here = new Set(["1:4"]);
  identity.findLibraryPlayable = (w) => (here.has(`${w.season}:${w.episode}`) ? { id: "x" } : null);
  const E = HASH("e");
  engine.define(E);
  const id = await start({ infoHash: E, fileIdx: 0, type: "show", imdbId: "tt5500998", title: "Mishap Show 2", season: 2, episode: 1, quality: "1080p", sizeBytes: 100000, seeders: 60 });
  assert.deepEqual(downloads.urgentAfter({ imdbId: "tt5500998", season: 1, episode: 3 }, T + 60 * MIN), []);
  assert.deepEqual(downloads.urgentAfter({ imdbId: "tt5500998", season: 1, episode: 4 }, T + 60 * MIN), [id], "after the last one here it is");
});

test("held because its drive is full: it goes on at once on another drive that has room, a replacement waits for its own", async (t) => {
  await reset();
  const [first, statfs] = [config.LIBRARIES.movies[0], fs.statfsSync];
  const second = path.join(first, "..", "Movies two");
  fs.mkdirSync(second, { recursive: true });
  config.LIBRARIES.movies = [first, second];
  t.after(() => { config.LIBRARIES.movies = [first]; fs.statfsSync = statfs; });
  const full = new Set();
  fs.statfsSync = (dir) => ({ bsize: 4096, blocks: 1e9, bavail: [...full].some((d) => String(dir).startsWith(d)) ? 10 : 5e8 });
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const id = await start(film(A));
  const was = jobOf(id).destRoot;
  assert.ok([first, second].includes(was));
  const old = path.join(was, "Old", "Old.mkv");
  const other = await start({ ...film(B), replaces: { id: "r1", libraryId: "old1", path: old, reason: "quality" } });
  full.add(was);
  for (const h of [A, B]) engine.set(h, 1, null, { state: "error", error: "Not enough disk space", errorCode: 9 });
  await run(10);
  assert.deepEqual([jobOf(id).diskHold, jobOf(other).diskHold], [true, true]);
  D.diskRecheck();
  await flush();
  assert.equal(jobOf(id).status, "downloading", "the other drive has room for it");
  assert.notEqual(jobOf(id).destRoot, was);
  assert.equal(jobOf(other).status, "pending", "it can only go where the copy it replaces is");
  full.clear();
  D.diskRecheck();
  await flush();
  assert.equal(jobOf(other).status, "downloading");
});

test("the computer slept in the middle of a race, and with stalled downloads: neither is judged by those hours", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B)];
  const id = await start(req);
  engine.set(A, 1, 500, { speed: 3, seeders: 1, connections: 1 });
  for (let i = 0; i < 90 && !jobOf(id).race; i++) await run(10);
  engine.set(B, 1, 100, { speed: 5, seeders: 9, connections: 9 });
  await run(30);
  assert.equal(jobOf(id).race.state, "racing");
  T += 8 * 3600e3;
  for (const h of [A, B]) engine.set(h, 1, null, { speed: 0 }); // (nobody is connected yet)
  await run(10);
  assert.ok(jobOf(id).race, "the second source is not dropped for having brought nothing all night");
  downloads.remove(id);
  await flush();
  // one more than the engine carries stalled: the one that goes out is one stalled for minutes, not hours
  config.DOWNLOAD_RACE = false;
  settings.data.maxActiveDownloads = 6;
  const ids = [];
  for (const c of ["1", "2", "3", "4", "5"]) {
    engine.define(HASH(c), { meta: false });
    if (c === "5") { await run(3 * 60 + 10); T += 8 * 3600e3; await run(10); }
    ids.push(await start(film(HASH(c), { profile: null })));
  }
  await run(3 * 60);
  assert.deepEqual(ids.map((x) => jobOf(x).tried), ids.map(() => undefined));
  assert.equal(ids.filter((x) => jobOf(x).retryAt).length, 1, "the fifth is one too many, for ten minutes");
});

test("the first copy turns out a fake when the second is well on its way: the second carries on with what it has", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  engine.define(A, { meta: false, names: ["Film.2021.1080p.exe"] });
  engine.define(B);
  engine.define(C);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B), source(C)];
  const id = await start(req);
  for (let i = 0; i < 60 && !jobOf(id).race; i++) await run(10);
  engine.set(B, 1, 60000, { speed: 100, seeders: 9, connections: 9 });
  await run(20);
  engine.meta(A); // (somebody sends the first one's details after all)
  await run(20);
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).race, jobOf(id).progress], [B, null, 0.6]);
  assert.ok(!engine.log.removed.includes(B) && !engine.log.purged.includes(B), "nothing of it is thrown away");
  assert.deepEqual(engine.log.added, [`${A}#1`, `${B}#1`], "and nothing is fetched anew");
  engine.set(B, 1, "all");
  await run(10);
  await until(() => jobOf(id).status === "done", "the landing");
});

test("going back to a copy set aside: the job carries that copy's name and share again, not the one's it tried in between", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = film(A, { release: "Mishap.2021.1080p.BluRay-FIRST" });
  sources[req.imdbId] = [source(A, { release: "Mishap.2021.1080p.BluRay-FIRST" }), source(B, { release: "Mishap.2021.1080p.WEB-SECOND" })];
  const id = await start(req);
  engine.set(A, 1, 60000, { speed: 0, seeders: 0, connections: 0 });
  for (let i = 0; i < 90 && jobOf(id).infoHash === A; i++) await run(10);
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).release], [B, "Mishap.2021.1080p.WEB-SECOND"]);
  for (let i = 0; i < 90 && !jobOf(id).retryAt; i++) await run(10);
  T = Date.parse(jobOf(id).retryAt) + 1000;
  downloads.pumpNow();
  await flush();
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).release], [A, "Mishap.2021.1080p.BluRay-FIRST"], "its subtitles are looked for by this name");
  assert.equal(jobOf(id).progress, 0.6, "its bytes are still here");
});

test("a season pack goes quiet for a few minutes: all of its episodes wait it out, it is one download", async () => {
  await reset();
  const P = HASH("p");
  engine.define(P, { names: Array.from({ length: 8 }, (_, i) => `Mishap.Show.S01E0${i + 1}.mkv`), reported: 1e9 });
  const ids = [];
  for (let e = 1; e <= 8; e++) ids.push(await start({ infoHash: P, fileIdx: e - 1, type: "show", imdbId: "tt5500997", title: "Mishap Show 3", season: 1, episode: e, quality: "1080p", sizeBytes: 1e9, seeders: 30 }));
  const states = () => ids.map((id) => jobOf(id).status);
  for (let e = 1; e <= 8; e++) engine.set(P, e, 1e8, { speed: 8e6, seeders: 9, connections: 9 });
  await run(20);
  assert.deepEqual(states(), ids.map(() => "downloading"));
  engine.set(P, 1, null, { speed: 0, seeders: 0, connections: 2 });
  await run(6 * 60);
  assert.equal(jobOf(ids[0]).health.state, "stalled");
  assert.deepEqual(states(), ids.map(() => "downloading"), "none of them is put out of the engine for ten minutes");
  assert.deepEqual(engine.log.deselected, []);
});

test("an episode of a held-back season pack comes in: the pack stays held back for the episode somebody waits for", async () => {
  await reset();
  const [P, E] = ["p", "e"].map(HASH);
  engine.define(P, { files: 3, reported: 2e9 });
  engine.define(E, { reported: 1.4e9 });
  const pack = [];
  for (const e of [1, 2, 3]) pack.push(await start({ infoHash: P, fileIdx: e - 1, type: "show", imdbId: "tt5500996", title: "Mishap Show 4", season: 1, episode: e, quality: "1080p", sizeBytes: 2e9, seeders: 40 }));
  for (const f of [1, 2, 3]) engine.set(P, f, 1e9, { speed: 9e6, seeders: 30, connections: 30 });
  await run(60);
  const ep = downloads.create({ infoHash: E, fileIdx: 0, type: "show", imdbId: "tt5500995", title: "Mishap Show 5", season: 1, episode: 3, quality: "1080p", sizeBytes: 1.4e9, seeders: 120, smart: true, auto: "next" }).job.id;
  downloads.markUrgent({ imdbId: "tt5500995", season: 1, episode: 3 }, T + 60 * MIN);
  await flush();
  engine.set(E, 1, 1e6, { speed: 9e6, seeders: 40, connections: 40 });
  await run(10);
  assert.deepEqual(pack.map((id) => !!jobOf(id).heldBack), [true, true, true]);
  engine.log.limits.length = 0;
  downloads.cancel(pack[0], "self"); // (or it is all in)
  await run(10);
  assert.deepEqual(pack.slice(1).map((id) => !!jobOf(id).heldBack), [true, true]);
  assert.deepEqual(engine.log.limits, [], "the pack does not go off at full speed again");
  downloads.remove(ep);
  await flush();
  assert.deepEqual([...new Set(engine.log.limits)], [`${engine.gidOf(P)}:0`], "it does when the episode is in");
});

test("the second source wins the race and is no film: back to the slow first one, with what it had", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  engine.define(A);
  engine.define(B);
  engine.define(C);
  probe = async (file) => (file.includes(B) ? { invalid: true, video: false, duration: 0 } : null);
  const req = film(A);
  sources[req.imdbId] = [source(A), source(B), source(C)];
  const id = await start(req);
  engine.set(A, 1, 45000, { speed: 1, seeders: 1, connections: 1 });
  for (let i = 0; i < 90 && !jobOf(id).race; i++) await run(10);
  assert.equal(jobOf(id).attempts[1].infoHash, B);
  engine.set(B, 1, "all", { speed: 5e6, seeders: 90, connections: 90 });
  await run(10);
  await until(() => jobOf(id).infoHash !== B, "the fake to be found out");
  await flush(20);
  assert.deepEqual([jobOf(id).status, jobOf(id).infoHash, jobOf(id).progress], ["downloading", A, 0.45]);
  assert.ok(!engine.log.purged.includes(A), "nothing of it is thrown away");
  assert.ok(engine.log.purged.includes(B), "the fake is");
  engine.set(A, 1, "all");
  await run(10);
  await until(() => jobOf(id).status === "done", "the landing");
  assert.equal(engine.log.added.includes(`${C}#1`), false);
});
