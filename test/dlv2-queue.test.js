// Downloads v2, played out against a FAKE engine on a fake clock: stalled
// downloads stop holding a slot, a dead copy moves to the next-best one, a
// fake is caught, the disk filling up holds instead of failing, a quick next
// episode for someone watching pushes the others aside for a moment — and
// what survives a restart. (docs/downloads.md)
//
// Private server and fake download engine: test/support/home.js, fake-engine.js.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let root;
let downloads, D, config, settings, badreleases, monoDefault;
let engine;
let T = Date.now();
let load = { watching: 0, streams: 0 };
let sources = {};
let lookups = 0;
let probes = {};             // file path → what "ffprobe" says
const MIN = 60 * 1000;

const HASH = (c) => String(c).repeat(40).slice(0, 40);
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

// ---------- the private root ----------
before(() => {
  const H = home();
  root = H.root;
  const shows = H.shows;
  const { S } = H;
  config = S("config");
  downloads = S("media/downloads");
  settings = S("lib/settings");
  badreleases = S("media/badreleases");
  D = downloads._internals;
  monoDefault = D.seams.clock;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.clock = () => T;
  D.seams.wall = () => T;
  D.seams.load = () => load;
  D.seams.streaming = () => new Set();
  D.seams.probe = async (file) => probes[file] || null;
  D.seams.findSources = async (job) => { lookups++; const s = sources[job.imdbId]; if (!s) throw new Error("no such title"); return { imdbId: job.imdbId, streams: badreleases.apply(job.type === "show" ? `${job.imdbId}:${job.season}:${job.episode}` : job.imdbId, s) }; };
});

// ---------- helpers ----------
const reset = async () => {
  D.resetPreempt();
  for (const j of downloads.rawJobs()) downloads.remove(j.id);
  await flush();
  assert.equal(D.active.size, 0, "nothing is left running from the test before");
  engine.reset();
  D.line.total = 0; D.line.at = 0; D.line.peak = null;
  D.store.data.length = 0;
  load = { watching: 0, streams: 0 };
  sources = {};
  probes = {};
  lookups = 0;
  settings.data.maxActiveDownloads = 4;
  settings.data.aria2MaxDownload = "0";
  config.DOWNLOAD_RACE = false;           // the second-source race has its own tests (dlrace-queue)
  config.DOWNLOAD_MIN_FREE_PERCENT = 0;
  T += 24 * 3600e3;
};
const source = (hash, over = {}) => ({
  infoHash: hash, fileIdx: 0, quality: "1080p", sizeBytes: 100000, seeders: 50, provider: `prov-${hash.slice(0, 2)}`,
  release: `Release.${hash.slice(0, 4)}`, cam: false, dubbed: false, pack: false, ...over,
});
let titleN = 0;
const movie = (hash, over = {}) => {
  const n = ++titleN;
  return { infoHash: hash, fileIdx: 0, type: "movie", imdbId: `tt66${String(n).padStart(5, "0")}`, title: `V2 Film ${n}`, year: 2021, quality: "1080p", sizeBytes: 100000, seeders: 50, profile: "aaaaaaaaaaaa", ...over };
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
const run = async (seconds, step = 10, each = null) => {
  for (let s = 0; s < seconds; s += step) {
    T += step * 1000;
    if (each) each();
    await D.poll();
    await flush();
  }
};
const runUntil = async (fn, maxSeconds, step = 10, each = null) => {
  const t0 = T;
  for (let s = 0; s < maxSeconds && !fn(); s += step) {
    T += step * 1000;
    if (each) each();
    await D.poll();
    await flush();
  }
  return (T - t0) / 1000;
};
const healthy = (hash, file = 1) => engine.set(hash, file, null, { speed: 4e6, seeders: 10, connections: 12 });
const libraryFiles = (job) => {
  const dir = path.join(config.LIBRARIES.movies[0], `${job.title} (${job.year})`);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mkv|mp4)$/.test(f)) : [];
};

// ====================================================================

test("the stall clock is monotonic: a wall-clock jump does not age a download", () => {
  const before = monoDefault();
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 3600e3;
    assert.ok(monoDefault() - before < 5000, "the clock every stall rule runs on did not jump with the wall clock");
  } finally {
    Date.now = realNow;
  }
});

test("a stalled download stops holding a slot: the next one starts beside it, the stalled one keeps looking", async () => {
  await reset();
  settings.data.maxActiveDownloads = 2;
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const ja = downloads.create(movie(A)).job;
  const jb = downloads.create(movie(B)).job;
  const jc = downloads.create(movie(C)).job;
  await flush();
  assert.equal(D.active.size, 2, "two at once");
  assert.equal(jobOf(jc.id).status, "approved", "the third waits");
  healthy(B);
  engine.set(B, 1, 100, {});
  // A: details in, nobody to connect to
  const waited = await runUntil(() => jobOf(jc.id).status === "downloading", 600, 10, () => {
    const f = engine.selectedOf(B); if (f.length) engine.set(B, 1, Math.min(99000, (jobOf(jb.id).progress || 0) * 100000 + 500), {});
  });
  assert.ok(waited <= 200, `the third started ${waited}s in — the stalled one gave its slot up within ~3 minutes`);
  const a = jobOf(ja.id);
  assert.equal(a.status, "downloading", "the stalled one is still in the engine, looking");
  assert.equal(a.health.state, "stalled");
  assert.equal(a.health.countsAsRunning, false);
  assert.equal(a.note, "No one is sharing this copy right now — still looking");
  assert.equal(downloads.publicJob(a).note, a.note, "every client gets the sentence");
  assert.equal(downloads.slots().counted, 2, "two count as running: B and C");
  assert.equal(downloads.slots().notCounted, 1);
  // A comes back to life: it counts again (and nothing is stopped)
  engine.set(A, 1, 60000, { speed: 3e6, seeders: 4, connections: 6 });
  await run(20);
  assert.equal(jobOf(ja.id).health.state, "ok");
  assert.equal(D.active.size, 3, "nothing is ever stopped because the count went back up");
});

test("a dead copy: the next-best copy, in place — same job, same place; filed as dead for a few days; said in plain words", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  engine.define(A);
  engine.define(B);
  engine.define(C);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B, { quality: "720p", seeders: 900 }), source(C, { seeders: 30 })];
  const j = downloads.create(req).job;
  await flush();
  // A: details in, no one to connect to
  const t0 = T;
  const detect = await runUntil(() => jobOf(j.id).infoHash === C, 900);
  assert.equal(jobOf(j.id).infoHash, C, "the same resolution (1080p) before a better-seeded 720p");
  assert.ok(detect >= 8 * 60 && detect <= 8 * 60 + 20, `a copy nobody shares is given up on at 8 minutes (took ${detect}s)`);
  const job = jobOf(j.id);
  assert.equal(job.id, j.id, "the same job keeps its place");
  assert.equal(job.status, "downloading");
  assert.equal(job.tried.length, 1);
  assert.equal(job.tried[0].h, A.toLowerCase());
  assert.equal(job.tried[0].kind, "dead");
  assert.match(job.note, /^No one was sharing that copy — now trying another \(1080p/);
  assert.ok(engine.log.removed.includes(A), "the dead copy left the engine");
  assert.ok(engine.log.purged.includes(A), "…and its (empty) staging went");
  const mark = badreleases.forTitle(req.imdbId).find((e) => e.h === A.toLowerCase());
  assert.ok(mark && mark.why === "dead" && mark.auto && mark.exp > T, "filed as dead, by the server, for a few days");
  assert.equal(badreleases.reasonLabel("dead"), "No one was sharing it");
  assert.ok(!badreleases.REASONS.some((r) => r.id === "dead"), "never offered to a person as a reason");
  // C downloads and lands as the one file
  healthy(C);
  engine.set(C, 1, "all");
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the copy into the library");
  assert.equal(libraryFiles(job).length, 1);
  assert.equal(jobOf(j.id).note, null, "a finished download has nothing more to say");
  console.log(`[dlv2] dead copy detected ${detect}s after the start, the next copy running at once (${(T - t0) / 1000}s in all)`);
});

test("nobody shares one torrent, and another torrent of the very same release is alive: that one, not a lower resolution", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const release = "Film.2021.1080p.WEB-GROUP";
  const req = movie(A, { release });
  sources[req.imdbId] = [source(A, { release }), source(B, { release }), source(C, { quality: "720p" })];
  const j = downloads.create(req).job;
  await flush();
  await runUntil(() => jobOf(j.id).infoHash !== A, 900);
  assert.equal(jobOf(j.id).infoHash, B);
});

test("no copy left: it waits and tries again (15, 30, 60, 120, 240 min), then says plainly no one is sharing it — never a loop", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const req = movie(A);
  sources[req.imdbId] = [source(A)];
  const j = downloads.create(req).job;
  await flush();
  await runUntil(() => jobOf(j.id).status === "approved", 900);
  let job = jobOf(j.id);
  assert.equal(job.status, "approved", "out of the engine, waiting");
  assert.equal(D.active.size, 0, "it holds nothing while it waits");
  assert.match(job.note, /^No one is sharing any copy of this right now \(1 copy tried\) — trying again in about 15 min$/);
  assert.equal(downloads.publicJob(job).retryAt, job.retryAt);
  const waits = [];
  let last = T;
  for (let round = 0; round < 25 && jobOf(j.id).status !== "error"; round++) {
    job = jobOf(j.id);
    if (job.status === "approved" && job.retryAt) {
      waits.push(Math.round((Date.parse(job.retryAt) - T) / MIN));
      T = Date.parse(job.retryAt) + 1000;
      downloads.pumpNow();
      await flush();
    }
    await runUntil(() => jobOf(j.id).status !== "downloading", 900);
    last = T;
  }
  job = jobOf(j.id);
  assert.deepEqual(waits, [15, 30, 60, 120, 240, ...Array(14).fill(1440)], "then once a day for two weeks");
  assert.equal(job.status, "error");
  assert.match(job.error, /^No one is sharing this right now — tried 1 copy over 14 days/);
  assert.ok(lookups <= 21, `the source list was asked ${lookups} times, not in a loop`);
  assert.equal(engine.log.added.filter((x) => x.startsWith(A)).length, 20, "the copy was tried once a round, no more");
  void last;
});

test("what nobody shared today and turns up on a later day is found and taken", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { meta: false });
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A)];
  const j = downloads.create(req).job;
  await flush();
  for (let round = 0; round < 9 && jobOf(j.id).infoHash !== B; round++) {
    const job = jobOf(j.id);
    if (job.status === "approved" && job.retryAt) {
      if (Date.parse(job.retryAt) - T > 12 * 60 * MIN) {
        assert.match(job.note, /trying again tomorrow$/);
        sources[req.imdbId] = [source(A), source(B)];
      }
      T = Date.parse(job.retryAt) + 1000;
      downloads.pumpNow();
      await flush();
    }
    await runUntil(() => jobOf(j.id).status !== "downloading" || jobOf(j.id).infoHash === B, 900);
  }
  assert.equal(jobOf(j.id).infoHash, B);
  assert.equal(jobOf(j.id).status, "downloading");
});

test("an automatic download gives up sooner (3 rounds) than a person's", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const req = movie(A, { smart: true });
  sources[req.imdbId] = [source(A)];
  const j = downloads.create(req).job;
  await flush();
  for (let round = 0; round < 8 && jobOf(j.id).status !== "error"; round++) {
    const job = jobOf(j.id);
    if (job.status === "approved" && job.retryAt) { T = Date.parse(job.retryAt) + 1000; downloads.pumpNow(); await flush(); }
    await runUntil(() => jobOf(j.id).status !== "downloading", 900);
  }
  assert.equal(jobOf(j.id).status, "error");
  assert.equal(jobOf(j.id).retries, 4, "three waits, then the end");
});

test("bytes worth resuming are kept when a copy dies, and it is the one tried again when nothing else is left", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { length: 1000000 });
  engine.define(B, { meta: false });
  const req = movie(A, { sizeBytes: 1000000 });
  sources[req.imdbId] = [source(A, { sizeBytes: 1000000 }), source(B, { sizeBytes: 1000000 })];
  const j = downloads.create(req).job;
  await flush();
  // A gets 30% and then nothing, with nobody holding the whole file
  engine.set(A, 1, 300000, { speed: 0, seeders: 0, connections: 2 });
  await runUntil(() => jobOf(j.id).infoHash === B, 1200);
  let job = jobOf(j.id);
  assert.equal(job.infoHash, B);
  assert.equal(job.shelved.length, 1, "A's 30% is set aside");
  assert.ok(!engine.log.purged.includes(A), "and its bytes stay on disk");
  assert.ok(downloads.liveInfoHashes().has(A.toLowerCase()), "the staging sweep leaves them alone");
  // B never gets its details either → nothing left → wait
  await runUntil(() => jobOf(j.id).status === "approved", 1200);
  job = jobOf(j.id);
  assert.equal(job.infoHash, A, "the copy with the most bytes is the one to try again");
  // A comes back
  T = Date.parse(job.retryAt) + 1000;
  downloads.pumpNow();
  await flush();
  engine.set(A, 1, "all", { speed: 2e6, seeders: 3, connections: 3 });
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the resumed copy to land");
  assert.ok(engine.log.purged.includes(A), "once it is in the library, the staging goes");
  assert.equal(jobOf(j.id).shelved, undefined);
});

test("the disk fills up mid-download: the job waits for room (never failed, never another copy), then carries on", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  engine.set(A, 1, 20000, { speed: 1e6, seeders: 3, connections: 3 });
  await run(20);
  engine.set(A, 1, null, { state: "error", error: "Not enough disk space", errorCode: 9 });
  await run(10);
  const job = jobOf(j.id);
  assert.equal(job.status, "pending");
  assert.equal(job.diskHold, true);
  assert.equal(downloads.list().find((x) => x.id === j.id).diskFull, true, "the pages say what it waits for");
  assert.match(job.holdReason, /disk is full/);
  assert.equal(job.infoHash, A, "the same copy: another one would not fit either");
  assert.equal(lookups, 0);
  assert.ok(!engine.log.purged.includes(A), "what it had is kept");
  // room again (the gate is off in this test, so the next look finds room)
  D.diskRecheck();
  await flush();
  assert.equal(jobOf(j.id).status, "downloading", "it carried on by itself");
  assert.equal(jobOf(j.id).diskHold, undefined);
});

test("a fake: a program where the film should be is filed as fake (for good) and the next copy taken at once", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { names: ["Film.2021.1080p.exe", "readme.txt"], lengths: [100000, 100] });
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  await run(10);
  const job = jobOf(j.id);
  assert.equal(job.infoHash, B, "the next copy, within seconds");
  assert.equal(job.tried[0].kind, "fake");
  assert.match(job.note, /^That copy was fake or broken — now trying another/);
  const mark = badreleases.forTitle(req.imdbId).find((e) => e.h === A.toLowerCase());
  assert.equal(mark.why, "fake");
  assert.equal(mark.exp, undefined, "a fake does not get better");
});

test("a film that comes as a kind of file the library does not list (.m2ts) is not fetched: the next copy", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { ext: ".m2ts" });
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  await run(10);
  assert.equal(jobOf(j.id).infoHash, B);
  engine.set(B, 1, "all");
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the copy that can be shown");
  assert.equal(libraryFiles(jobOf(j.id)).length, 1);
});

test("a fake is fetched once: when no copy is left, the one that failed is tried again, and with nothing but fakes only the list is", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const damaged = { invalid: true, video: false, duration: 0 };
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = damaged;
  probes[path.join(engine.stagingDir(C), "file1.mkv")] = damaged;
  const nextRound = async (id) => { T = Date.parse(jobOf(id).retryAt) + 1000; downloads.pumpNow(); await flush(); };
  // A is a fake with every byte of it here, B has nobody
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const { id } = downloads.create(req).job;
  await flush();
  engine.set(A, 1, "all");
  await run(10);
  await until(() => jobOf(id).infoHash === B, "the next copy");
  await runUntil(() => jobOf(id).status === "approved", 900);
  for (let round = 0; round < 7; round++) {
    assert.equal(jobOf(id).infoHash, B, `round ${round + 1}: the copy that may come back`);
    await nextRound(id);
    await runUntil(() => jobOf(id).status !== "downloading", 900);
  }
  assert.equal(engine.log.added.filter((x) => x.startsWith(A)).length, 1);
  downloads.remove(id);
  await flush();
  // a film with nothing but a fake on its list yet
  const only = movie(C);
  sources[only.imdbId] = [source(C)];
  const two = downloads.create(only).job.id;
  await flush();
  engine.set(C, 1, "all");
  await run(10);
  await until(() => jobOf(two).status === "approved", "the first wait");
  assert.ok(engine.log.purged.includes(C), "what cannot be used does not lie on the disk for two weeks");
  for (let round = 0; round < 7; round++) {
    const asked = lookups;
    await nextRound(two);
    await until(() => jobOf(two).status === "approved" && Date.parse(jobOf(two).retryAt) > T, "the next wait");
    assert.equal(lookups, asked + 1, "the list was looked at");
  }
  assert.equal(engine.log.added.filter((x) => x.startsWith(C)).length, 1, "the fake was not fetched again");
  // …and the day a real one is on the list it comes
  engine.define(B);
  sources[only.imdbId] = [source(C), source(B)];
  await nextRound(two);
  await until(() => jobOf(two).infoHash === B, "the real one");
  engine.set(B, 1, "all");
  await run(10);
  await until(() => jobOf(two).status === "done", "the real one landing");
});

test("the listed file is a sample: the feature is fetched instead, from the same copy", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A, { names: ["Sample/film-sample.mkv", "Film.2021.1080p.mkv"], lengths: [20000, 100000] });
  const req = movie(A, { fileIdx: 0 });
  const j = downloads.create(req).job;
  await flush();
  await run(10);
  assert.equal(jobOf(j.id).fileIdx, 1, "file #2 (fileIdx 1) is the film");
  assert.ok(engine.log.selected.includes(`${A}#2`));
  assert.ok(engine.log.deselected.includes(`${A}#1`));
  engine.set(A, 2, "all", { speed: 1e6, seeders: 3, connections: 3 });
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the film to land");
  const files = libraryFiles(jobOf(j.id));
  assert.equal(files.length, 1);
  assert.equal(fs.statSync(path.join(config.LIBRARIES.movies[0], `${req.title} (${req.year})`, files[0])).size, 100000, "the feature, not the sample");
});

test("a film whose title has a word for extras in it is the film", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { names: ["The.Bonus.2021.1080p.mkv"] });
  engine.define(B);
  const req = movie(A, { title: "The Bonus" });
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  await run(10);
  assert.equal(jobOf(j.id).infoHash, A);
  assert.deepEqual(badreleases.forTitle(req.imdbId), []);
});

test("a short film lands: the catalogue knows it is seven minutes long", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = { invalid: false, video: true, duration: 7 * 60 };
  const known = D.seams.minutes;
  D.seams.minutes = () => 7;
  try {
    const j = downloads.create(req).job;
    await flush();
    engine.set(A, 1, "all", { speed: 1e6, seeders: 3, connections: 3 });
    await run(10);
    await until(() => jobOf(j.id).status === "done" || jobOf(j.id).infoHash !== A, "the short film");
    assert.equal(jobOf(j.id).infoHash, A);
    assert.equal(libraryFiles(jobOf(j.id)).length, 1);
  } finally { D.seams.minutes = known; }
});

test("big pieces from slow people: bytes that arrive count before the first whole piece is in", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  let arrived = 0;
  await run(15 * 60, 10, () => engine.set(A, 1, null, { speed: 20000, connections: 2, arrived: (arrived += 200000) }));
  assert.equal(jobOf(j.id).infoHash, A, "not given up on");
  assert.equal(D.active.get(j.id).main.hs.state, "slow");
  await run(5 * 60, 10, () => engine.set(A, 1, null, { speed: 0, connections: 2 }));
  assert.equal(D.active.get(j.id).main.hs.state, "stalled", "nothing more comes");
});

test("a big film on disk already (the server was started again as it was finished): the minutes its check takes are not held against it", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  engine.set(A, 1, null, { checking: true });
  await run(10 * 60);
  assert.equal(jobOf(j.id).infoHash, A);
  engine.set(A, 1, "all", { speed: 1, seeders: 1 });
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the film");
});

test("two episodes of one pack: what the one gets does not make the other look alive", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A, { files: 2 });
  const ep = (n) => downloads.create({ infoHash: A, fileIdx: n - 1, type: "show", imdbId: "tt6600950", title: "Pack Show", season: 1, episode: n, quality: "1080p", sizeBytes: 100000, seeders: 5, profile: "aaaaaaaaaaaa" }).job;
  const [one, two] = [ep(1), ep(2)];
  await flush();
  let got = 0;
  await run(6 * 60, 10, () => engine.set(A, 1, (got += 1000), { speed: 1e6, connections: 2 }));
  assert.equal(D.active.get(one.id).main.hs.state, "ok");
  assert.equal(D.active.get(two.id).main.hs.state, "stalled");
});

test("a season pack that nobody shares is not the first choice for the next episode because it is 'already downloading'", async () => {
  await reset();
  const [A, B, P] = ["a", "b", "d"].map(HASH);
  engine.define(A);
  engine.define(B);
  engine.define(P, { files: 2 });
  const show = { type: "show", imdbId: "tt6600951", title: "Quiet Pack", season: 1, quality: "1080p", sizeBytes: 100000, seeders: 5, profile: "aaaaaaaaaaaa" };
  const pack = downloads.create({ ...show, infoHash: P, fileIdx: 1, episode: 2 }).job;
  await flush();
  // (details in, nobody to connect to; then somebody for a moment, so that it is not given up on yet)
  await run(5 * 60);
  engine.set(P, 2, 1000, { connections: 1 });
  await run(4 * 60);
  const one = downloads.create({ ...show, infoHash: A, fileIdx: 0, episode: 1 }).job;
  sources[show.imdbId] = [source(A), source(B, { seeders: 500 }), source(P, { fileIdx: 0, seeders: 20, pack: true })];
  await flush();
  await run(10);
  engine.fail(A, "unknown error");
  assert.equal(jobOf(pack.id).health.state, "stalled");
  await run(10);
  assert.equal(jobOf(pack.id).infoHash, P);
  assert.equal(jobOf(one.id).infoHash, B, "the one five hundred people share");
});

test("a copy that only did not work this time is tried again another week, unlike a fake", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  const j = downloads.create(req).job;
  await flush();
  engine.fail(A, "unknown error");
  await run(10);
  assert.equal(jobOf(j.id).infoHash, B);
  assert.ok(badreleases.match(req.imdbId, { infoHash: A }), "not now");
  assert.deepEqual(badreleases.forTitle(req.imdbId, T + 7 * 86400e3), []);
});

test("the bytes are all there and ffprobe says it is not a film: nothing lands, the next copy", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const req = movie(A);
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = { invalid: true, video: false, duration: 0 };
  const j = downloads.create(req).job;
  await flush();
  engine.set(A, 1, "all", { speed: 1e6, seeders: 3, connections: 3 });
  await run(10);
  await until(() => jobOf(j.id).infoHash === B, "the next copy");
  assert.equal(libraryFiles(jobOf(j.id)).length, 0, "nothing landed");
  assert.equal(jobOf(j.id).tried[0].kind, "fake");
  engine.set(B, 1, "all", { speed: 1e6, seeders: 3, connections: 3 });
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the good copy");
  assert.equal(libraryFiles(jobOf(j.id)).length, 1);
});

test("watching now: the next episode jumps the queue past the cap and the hold, and a quick one holds the others back until it is in", async () => {
  await reset();
  settings.data.maxActiveDownloads = 2;
  load = { watching: 1, streams: 0 };       // somebody is watching: the hold is 2
  const [X, Y, Z, E] = ["1", "2", "3", "e"].map(HASH);
  for (const h of [X, Y, Z]) engine.define(h, { length: 50e6 / 100 });
  engine.define(E);
  const jx = downloads.create(movie(X)).job;
  const jy = downloads.create(movie(Y)).job;
  const jz = downloads.create(movie(Z)).job;
  await flush();
  engine.set(X, 1, 100, { speed: 5e6, seeders: 20, connections: 30 });
  engine.set(Y, 1, 100, { speed: 5e6, seeders: 20, connections: 30 });
  await run(60);                                     // the line's speed is measured
  assert.equal(jobOf(jz.id).status, "approved");
  // the next episode of the show on screen, queued by smart downloads
  const ep = downloads.create({ infoHash: E, fileIdx: 0, type: "show", imdbId: "tt6600999", title: "V2 Show", season: 1, episode: 3, quality: "1080p", sizeBytes: 100000, seeders: 120, smart: true, auto: "next", profile: "bbbbbbbbbbbb" }).job;
  await flush();
  assert.equal(jobOf(ep.id).status, "approved", "an automatic download waits like any other…");
  assert.equal(downloads.publicJob(jobOf(ep.id)).priority.cls, 2);
  const marked = downloads.urgentAfter({ imdbId: "tt6600999", season: 1, episode: 2 }, T + 60 * MIN);
  assert.deepEqual(marked, [ep.id], "…until the episode before it plays");
  await flush();
  const t0 = T;
  assert.equal(jobOf(ep.id).status, "downloading", "it starts at once, past the hold of 2");
  assert.equal(downloads.publicJob(jobOf(ep.id)).priority.label, "Watching now");
  assert.equal(jobOf(jz.id).status, "approved", "the person's third film still waits its turn");
  engine.set(E, 1, 1000, { speed: 1e6, seeders: 40, connections: 40 });
  await run(10);
  const limits = engine.log.limits.slice();
  assert.ok(limits.includes(`${engine.gidOf(X)}:24576`) && limits.includes(`${engine.gidOf(Y)}:24576`), `the others are held to a trickle (${limits})`);
  assert.equal(jobOf(jx.id).note, "Paused for a moment — an episode someone is watching goes first");
  assert.ok(jobOf(jx.id).heldBack);
  assert.equal(jobOf(ep.id).note, "Going first — someone is watching the episode before it");
  assert.equal(jobOf(jx.id).health.state, "ok", "a held-back download is not judged slow for it");
  engine.set(E, 1, "all", { speed: 20e6, seeders: 40, connections: 40 });
  await run(10);
  await until(() => jobOf(ep.id).status === "done", "the next episode to land");
  const arrival = (T - t0) / 1000;
  await run(10);
  assert.ok(engine.log.limits.includes(`${engine.gidOf(X)}:0`) && engine.log.limits.includes(`${engine.gidOf(Y)}:0`), "…and let go once it is in");
  assert.equal(jobOf(jx.id).heldBack, undefined);
  assert.equal(jobOf(jx.id).note, null);
  assert.equal(D.preempt(), null);
  console.log(`[dlv2] next episode in ${arrival}s (fake clock) while two films ran`);
});

test("pre-empting is fair: a 'quick' one that is not quick lets go after 90 s and does not try again; a big one never holds anyone", async () => {
  await reset();
  const [X, E, G] = ["1", "e", "g"].map(HASH);
  engine.define(X);
  engine.define(E, { length: 1e6 });
  engine.define(G, { reported: 8e9 });
  const jx = downloads.create(movie(X)).job;
  await flush();
  engine.set(X, 1, 100, { speed: 5e6, seeders: 20, connections: 30 });
  await run(60);
  const ep = downloads.create({ infoHash: E, fileIdx: 0, type: "show", imdbId: "tt6600998", title: "V2 Show 2", season: 2, episode: 1, quality: "1080p", sizeBytes: 1e6, seeders: 100, smart: true, auto: "next" }).job;
  downloads.markUrgent({ imdbId: "tt6600998", season: 2, episode: 1 }, T + 60 * MIN);
  await flush();
  engine.set(E, 1, 100, { speed: 300, seeders: 2, connections: 2 });  // a crawl
  await run(10);
  assert.ok(D.preempt(), "held the others back on the estimate…");
  await run(100);
  assert.equal(D.preempt(), null, "…and let go once its real speed showed it is not quick");
  assert.equal(jobOf(ep.id).preemptTried, true);
  await run(300);
  assert.equal(D.preempt(), null, "it does not try again");
  assert.equal(jobOf(jx.id).heldBack, undefined);
  // a big next episode starts first but holds nobody back
  const big = downloads.create({ infoHash: G, fileIdx: 0, type: "show", imdbId: "tt6600997", title: "V2 Show 3", season: 1, episode: 2, quality: "2160p", sizeBytes: 8e9, seeders: 300, smart: true, auto: "next" }).job;
  downloads.markUrgent({ imdbId: "tt6600997", season: 1, episode: 2 }, T + 60 * MIN);
  await flush();
  engine.set(G, 1, 100, { speed: 5e6, seeders: 30, connections: 30 });
  await run(30);
  assert.equal(jobOf(big.id).status, "downloading");
  assert.equal(D.preempt(), null, "8 GB is not quick: nobody is held back for it");
});

// A download that found nobody and waits for tomorrow's look.
const asleepUntilTomorrow = async (hash, over = {}) => {
  engine.define(hash, { meta: false });
  const req = movie(hash, over);
  sources[req.imdbId] = [source(hash)];
  const { id } = downloads.create(req).job;
  await flush();
  for (let round = 0; round < 9; round++) {
    await runUntil(() => jobOf(id).status !== "downloading", 900);
    if (Date.parse(jobOf(id).retryAt) - T > 12 * 60 * MIN) return { id, req };
    T = Date.parse(jobOf(id).retryAt) + 1000;
    downloads.pumpNow();
    await flush();
  }
  throw new Error("it never came to a daily look");
};

test("a download that waits for tomorrow holds no room on the disk, and takes the live copy somebody picks", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  const { id, req } = await asleepUntilTomorrow(A, { sizeBytes: 400e12 }); // (far more than any disk here)
  config.DOWNLOAD_MIN_FREE_PERCENT = 1;
  assert.equal(D.diskGate("movie", 1000).ok, true, "a small download still fits");
  config.DOWNLOAD_MIN_FREE_PERCENT = 0;

  engine.define(B);
  const again = downloads.create({ ...req, infoHash: B, seeders: 80, profile: "cccccccccccc" });
  assert.deepEqual([again.duplicate, again.job.id], [true, id]);
  await flush();
  assert.deepEqual([jobOf(id).infoHash, jobOf(id).status, jobOf(id).retryAt], [B, "downloading", undefined]);
});

test("what waits for tomorrow starts at once when somebody is about to watch it", async () => {
  await reset();
  const { id, req } = await asleepUntilTomorrow(HASH("a"));
  engine.define(HASH("a"));
  downloads.markUrgent({ imdbId: req.imdbId }, T + 3600e3);
  await flush();
  assert.equal(jobOf(id).status, "downloading");
});

test("the same episode asked for twice (another copy, same quality) is one download; the second person hears too", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const base = { fileIdx: 0, type: "show", imdbId: "tt6600900", title: "Twice Show", season: 1, episode: 1, quality: "1080p", sizeBytes: 100000 };
  const one = downloads.create({ ...base, infoHash: A, profile: "aaaaaaaaaaaa", smart: true, auto: "next" });
  const two = downloads.create({ ...base, infoHash: B, profile: "cccccccccccc" });
  assert.equal(two.duplicate, true);
  assert.equal(two.job.id, one.job.id);
  const job = jobOf(one.job.id);
  assert.deepEqual(job.also, ["cccccccccccc"]);
  assert.equal(job.smart, false, "a person asked for it: it is theirs to keep, no tidy-up");
  // …and the very same copy (the first in everybody's list) is no different
  await reset();
  engine.define(A);
  const s = downloads.create({ ...base, infoHash: A, profile: "aaaaaaaaaaaa", smart: true, auto: "next" });
  const h = downloads.create({ ...base, infoHash: A, profile: "cccccccccccc" });
  assert.equal(h.duplicate, true);
  assert.equal(jobOf(s.job.id).smart, false, "asked for by hand: no tidy-up");
  assert.deepEqual(jobOf(s.job.id).also, ["cccccccccccc"], "they hear when it is there");
  downloads.create({ ...base, infoHash: A, profile: "dddddddddddd", smart: true, auto: "next" });
  assert.equal(jobOf(s.job.id).smart, false, "a later smart request does not take it back");
  assert.deepEqual(jobOf(s.job.id).also, ["cccccccccccc"], "nobody hears of what they did not ask for");
  // a different quality is a different copy, on purpose
  const four = downloads.create({ ...base, infoHash: HASH("c"), quality: "2160p", profile: "cccccccccccc" });
  assert.ok(!four.duplicate);
});

test("a restart after a switch: the copies tried, the bytes set aside and the wait all survive; nothing runs twice", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A, { length: 1000000 });
  engine.define(B, { meta: false });
  const req = movie(A, { sizeBytes: 1000000 });
  sources[req.imdbId] = [source(A, { sizeBytes: 1000000 }), source(B, { sizeBytes: 1000000 })];
  const j = downloads.create(req).job;
  await flush();
  engine.set(A, 1, 300000, { speed: 0, seeders: 0, connections: 1 });
  await runUntil(() => jobOf(j.id).infoHash === B, 1200);
  // the server stops (the engine with it) and comes back
  const saved = JSON.parse(JSON.stringify(downloads.rawJobs()));
  D.active.clear();
  engine.reset();
  engine.define(A, { length: 1000000 });
  engine.define(B);
  D.store.data.length = 0;
  D.store.data.push(...saved);
  D.resume();
  downloads.pumpNow();
  await flush();
  const job = jobOf(j.id);
  assert.equal(job.status, "downloading");
  assert.equal(job.infoHash, B, "it carries on with the copy it had moved to");
  assert.equal(job.tried.length, 1, "the dead copy is still known as tried");
  assert.equal(job.shelved.length, 1, "and its bytes are still set aside");
  assert.equal(job.health.state, "starting", "a fresh grace after a restart");
  assert.equal(D.active.size, 1);
  assert.equal(engine.log.added.length, 1, "one download in the engine, not two");
});

test("aria2 reports a finished download as COMPLETE with 0 bytes per file (seed-time 0): it still lands", async () => {
  await reset();
  const A = HASH("a");
  engine.define(A);
  const j = downloads.create(movie(A)).job;
  await flush();
  engine.set(A, 1, 40000, { speed: 2e6, seeders: 3, connections: 3 });
  await run(10);
  assert.ok(jobOf(j.id).progress > 0.3);
  // between two polls it finished — and the engine now says 0 of the file
  engine.set(A, 1, 0, { state: "complete", speed: 0 });
  await run(10);
  await until(() => jobOf(j.id).status === "done", "the finished download to land");
  assert.equal(libraryFiles(jobOf(j.id)).length, 1);
});

test("the healer: a fourth download of one person waits for her own three, with a slot free — that queue is not stuck", async () => {
  await reset();
  const mine = ["a", "b", "c", "d"].map((c) => { engine.define(HASH(c)); return downloads.create(movie(HASH(c))).job; });
  await flush();
  assert.equal(D.active.size, 3, "three for one person, of four slots");
  const waits = jobOf(mine[3].id);
  waits.approvedAt = new Date(Date.now() - 60 * MIN).toISOString();
  assert.equal(downloads.queueHealth().approvedWaiting, 1);
  assert.equal(downloads.queueHealth().oldestApprovedAgeMs, 0, "waiting for her others, not for a slot");
  const other = downloads.create(movie(HASH("e"), { profile: "bbbbbbbbbbbb" })).job;
  assert.equal(jobOf(other.id).status, "downloading", "somebody else gets the fourth");
});

test("the healer: \"3 downloads failed in the last hour (last: …)\" quotes the last to fail, not the last to be asked for", async () => {
  await reset();
  const failedAgo = (min, error) => ({ id: `f${min}`, status: "error", error, title: "A film", at: new Date(Date.now() - 20 * 24 * 60 * MIN).toISOString(), resolvedAt: new Date(Date.now() - min * MIN).toISOString() });
  D.store.data.push(failedAgo(10 * 24 * 60, "no such title"), failedAgo(30, "no peers"), failedAgo(5, "the drive is full"), failedAgo(50, "no peers")); // newest request first
  const q = downloads.queueHealth();
  assert.deepEqual([q.errorsLastHour, q.lastError], [3, "the drive is full"]);
  D.store.data.length = 0;
  assert.equal(downloads.queueHealth().lastError, null);
});
