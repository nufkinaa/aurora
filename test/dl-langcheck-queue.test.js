// The language check before a download lands (media/langcheck.js, Niso's
// report 2026-10-31), played out against the same FAKE engine and fake clock
// as test/dlv2-queue.test.js: a "Wrong language" replacement that arrives in
// the wrong language is not swapped in — it is filed in badreleases and the
// next copy is fetched; one that says nothing about its language is swapped in
// with a plain line for the person; any other download is checked against the
// person's audio language when its tracks say theirs. Nothing here touches the
// real server, its data/ or the network.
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
let personLang = {};         // profile id → prefs.audioLang
let originals = {};          // imdbId → original language
let R;                       // media/replace.js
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
  D.seams.personLang = (who) => personLang[who] || null;
  D.seams.originalLanguage = async (job) => originals[job.imdbId] || null;
  R = S("media/replace");
  R._internals.seams.inUse = () => false;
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
  personLang = {};
  originals = {};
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

const PERSON = "aaaaaaaaaaaa";
const keyOf = (req) => req.imdbId;
// The copy in the library that a "Wrong language" request replaces.
const oldCopy = (req) => {
  const dir = path.join(config.LIBRARIES.movies[0], `${req.title} (${req.year})`);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${req.title} (${req.year}).mkv`);
  fs.writeFileSync(p, Buffer.alloc(5000, 9));
  return p;
};
const languageReplace = (req, oldPath, lang) => ({
  ...req,
  label: `${req.title} — another version`,
  replaces: {
    id: `r${req.imdbId.slice(-5)}`, libraryId: `lib${req.imdbId.slice(-5)}`, path: oldPath, reason: "language", reasonLabel: "Wrong language",
    by: PERSON, byName: "Tester", oldRelease: "Old.Release.1080p", oldInfoHash: null, titleKey: req.imdbId, lang,
  },
});
const finish = async (hash, jobId, what) => {
  engine.set(hash, 1, "all", { speed: 1e6, seeders: 3, connections: 3 });
  await run(10);
  await until(what, `the download of ${hash.slice(0, 4)} to be judged`);
};
const audio = (...tags) => ({ video: true, duration: 7200, invalid: false, audio: tags.map((t) => (typeof t === "string" || t == null ? { language: t, title: null } : t)) });

test("a 'Wrong language' replacement that arrives in the wrong language is not swapped in: filed, and the copy that names the language is next", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const req = movie(A, { release: "Film.2021.1080p.WEB" });
  const oldPath = oldCopy(req);
  sources[req.imdbId] = [source(A, { release: "Film.2021.1080p.WEB" }), source(C, { release: "Film.2021.1080p.BluRay", seeders: 900 }), source(B, { release: "Film.2021.1080p.HEBREW.WEB-DL", seeders: 5 })];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("eng");
  probes[path.join(engine.stagingDir(B), "file1.mkv")] = audio("heb", "eng");
  const j = downloads.create(languageReplace(req, oldPath, { want: ["he"], wrong: ["en"] })).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).infoHash !== A);
  const job = jobOf(j.id);
  assert.equal(job.infoHash, B, "the copy that names Hebrew goes before the better-seeded one that names nothing");
  assert.equal(job.tried[0].kind, "language");
  assert.match(job.note, /^That copy was in English, not Hebrew — now trying another/);
  assert.ok(fs.existsSync(oldPath), "the old copy is untouched");
  const mark = badreleases.match(keyOf(req), { infoHash: A });
  assert.ok(mark && mark.why === "language" && mark.auto === true && !mark.exp, "the wrong copy is filed for good, as the server's own mark");
  await finish(B, j.id, () => jobOf(j.id).status === "done");
  assert.ok(!fs.existsSync(oldPath) || fs.statSync(oldPath).size !== 5000, "the right copy took the old one's place");
  const pj = downloads.publicJob(jobOf(j.id));
  assert.equal(pj.langLine, null, "nothing to warn about");
  assert.equal(pj.readyLine, `The new version of “${req.title}” is in — ready to watch`);
});

test("a 'Wrong language' replacement whose audio says nothing is swapped in, and the person is told plainly", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A);
  const oldPath = oldCopy(req);
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("und", null);
  const j = downloads.create(languageReplace(req, oldPath, { want: ["he"], wrong: ["en"] })).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).status === "done");
  assert.equal(jobOf(j.id).infoHash, A, "no other copy was fetched");
  assert.equal(downloads.publicJob(jobOf(j.id)).langLine, "This copy doesn't say its language — report it again if it's wrong.");
  assert.equal(badreleases.match(keyOf(req), { infoHash: A }), null, "nothing filed against it");
});

test("a 'Wrong language' replacement that never finds the language: every copy tried, then a plain failure — the old copy stays", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A);
  const oldPath = oldCopy(req);
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("eng");
  probes[path.join(engine.stagingDir(B), "file1.mkv")] = audio({ language: "eng", title: "English 5.1" });
  const j = downloads.create(languageReplace(req, oldPath, { want: ["he"], wrong: ["en"] })).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).infoHash === B);
  await finish(B, j.id, () => jobOf(j.id).status === "error");
  const job = jobOf(j.id);
  assert.equal(job.error, "No copy in Hebrew could be found — the 2 copies tried were in another language. Try again later.");
  assert.ok(fs.existsSync(oldPath) && fs.statSync(oldPath).size === 5000, "the old copy stays as it was");
  assert.equal(engine.log.added.filter((x) => x.startsWith(A)).length, 1, "the wrong copy is never fetched again");
});

test("any download: tracks that say another language than the person's and the title's → the next copy", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A);
  personLang[PERSON] = "he";
  originals[req.imdbId] = "en";
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio({ language: "eng", title: "Russian Dub" });
  probes[path.join(engine.stagingDir(B), "file1.mkv")] = audio("eng");
  const j = downloads.create(req).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).infoHash === B);
  assert.match(jobOf(j.id).note, /^That copy was in Russian, not Hebrew or English — now trying another/, "a track's title beats its tag");
  await finish(B, j.id, () => jobOf(j.id).status === "done");
  assert.equal(libraryFiles(jobOf(j.id)).length, 1);
  assert.equal(downloads.publicJob(jobOf(j.id)).langLine, null);
});

test("any download in the title's own language is right for a person who speaks another (no false 'wrong')", async () => {
  await reset();
  const [A] = ["a"].map(HASH);
  engine.define(A);
  const req = movie(A);
  personLang[PERSON] = "heb";
  originals[req.imdbId] = "en";
  sources[req.imdbId] = [source(A)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("eng");
  const j = downloads.create(req).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).status === "done");
  assert.equal(jobOf(j.id).langCheck.verdict, "right");
});

test("any download: wrong language with no other copy to try lands as it is, and says so", async () => {
  await reset();
  const [A] = ["a"].map(HASH);
  engine.define(A);
  const req = movie(A);
  personLang[PERSON] = "en";
  originals[req.imdbId] = "en";
  sources[req.imdbId] = [source(A)];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("rus", "ukr");
  const j = downloads.create(req).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).status === "done");
  assert.equal(libraryFiles(jobOf(j.id)).length, 1, "it is in the library");
  assert.equal(downloads.publicJob(jobOf(j.id)).langLine, "This copy is in Russian and Ukrainian — no copy in English was found.");
  assert.equal(badreleases.match(keyOf(req), { infoHash: A }), null, "nothing filed: it is the copy the person has");
});

test("any download: a copy the person picked from the list as a dub is kept, though they watch in another language", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A);
  personLang[PERSON] = "en"; // (a parent, who gets the children the film in Hebrew)
  originals[req.imdbId] = "en";
  sources[req.imdbId] = [source(B), source(A, { dubbed: true, release: "V2.Film.2021.Hebrew.Dubbed.1080p.WEB-DL" })];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("heb");
  const j = downloads.create({ ...req, release: "V2.Film.2021.Hebrew.Dubbed.1080p.WEB-DL" }).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).status === "done" || jobOf(j.id).infoHash !== A);
  assert.deepEqual([jobOf(j.id).status, jobOf(j.id).infoHash], ["done", A]);
  assert.equal(downloads.publicJob(jobOf(j.id)).langLine, null, "and nothing is said about it");
  assert.equal(badreleases.match(keyOf(req), { infoHash: A }), null);
});

test("any download: the second source wins the race in the wrong language → back to the first one, with what it had", async () => {
  await reset();
  config.DOWNLOAD_RACE = undefined;
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A);
  personLang[PERSON] = "en";
  originals[req.imdbId] = "en";
  sources[req.imdbId] = [source(A), source(B)];
  probes[path.join(engine.stagingDir(B), "file1.mkv")] = audio("rus");
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio("eng");
  const j = downloads.create(req).job;
  await flush();
  engine.set(A, 1, 45000, { speed: 1, seeders: 1, connections: 1 });
  await runUntil(() => jobOf(j.id).race, 900);
  await finish(B, j.id, () => jobOf(j.id).infoHash === A && !jobOf(j.id).race);
  assert.deepEqual([jobOf(j.id).status, jobOf(j.id).progress, engine.log.purged.includes(A)], ["downloading", 0.45, false]);
  await finish(A, j.id, () => jobOf(j.id).status === "done");
  assert.equal(downloads.publicJob(jobOf(j.id)).langLine, null);
});

test("any download: no check without tagged tracks, without the person's language, or without the title's", async () => {
  for (const [what, setup, facts] of [
    ["untagged", () => { personLang[PERSON] = "en"; }, audio(null, "und")],
    ["no person language", () => {}, audio("rus")],
    ["no original language", () => { personLang[PERSON] = "en"; }, audio("rus")],
    ["a film without words", () => { personLang[PERSON] = "he"; }, audio("eng")], // (TMDB's "xx": every copy was "wrong")
  ]) {
    await reset();
    const [A, B] = ["a", "b"].map(HASH);
    for (const h of [A, B]) engine.define(h);
    const req = movie(A);
    setup();
    if (what !== "no original language") originals[req.imdbId] = what === "a film without words" ? "xx" : "en";
    sources[req.imdbId] = [source(A), source(B)];
    probes[path.join(engine.stagingDir(A), "file1.mkv")] = facts;
    const j = downloads.create(req).job;
    await flush();
    await finish(A, j.id, () => jobOf(j.id).status === "done");
    assert.equal(jobOf(j.id).infoHash, A, `${what}: it lands`);
    assert.equal(lookups, 0, `${what}: no source lookup`);
    assert.equal(downloads.publicJob(jobOf(j.id)).langLine, null, `${what}: nothing to say`);
  }
});

test("tell me when it's ready: Web Push for the person who asked, not when they said no, never for a smart download nobody asked for", async () => {
  const push = require("../src/lib/push");
  const realSend = push.send;
  const sent = [];
  push.send = (who, msg) => { sent.push({ who, ...msg }); return Promise.resolve(); };
  const realReady = D.seams.readyNotice;
  const off = new Set();
  D.seams.readyNotice = (who) => !off.has(who);
  try {
    for (const [what, over] of [
      ["asked for", {}],
      ["said no", {}],
      ["smart", { smart: true, auto: "next" }],
    ]) {
      await reset();
      sent.length = 0;
      off.clear();
      if (what === "said no") off.add(PERSON);
      const A = HASH("a");
      engine.define(A);
      const req = movie(A, over);
      sources[req.imdbId] = [source(A)];
      const j = downloads.create(req).job;
      await flush();
      await finish(A, j.id, () => jobOf(j.id).status === "done");
      await flush();
      const mine = sent.filter((x) => x.who === PERSON);
      if (what === "asked for") {
        assert.equal(mine.length, 1, "one push");
        assert.equal(mine[0].body, "Downloaded and ready to watch.");
        assert.equal(downloads.publicJob(jobOf(j.id)).readyLine, `“${req.title}” is ready to watch`);
      } else assert.equal(mine.length, 0, `${what}: no push`);
    }
  } finally {
    push.send = realSend;
    D.seams.readyNotice = realReady;
  }
});

test("ready to watch: in Children mode the device in the child's hands hears only of what fits", async () => {
  const push = require("../src/lib/push");
  const realtime = require("../src/realtime");
  const real = { send: push.send, mayOf: realtime.mayOf };
  const sent = [];
  push.send = (who, msg) => { sent.push(msg.title); return 1; };
  try {
    for (const fits of [false, true]) {
      await reset();
      sent.length = 0;
      realtime.mayOf = (id) => (id === PERSON ? () => fits : null);
      const A = HASH("a");
      engine.define(A);
      const req = movie(A);
      sources[req.imdbId] = [source(A)];
      const j = downloads.create(req).job;
      await flush();
      await finish(A, j.id, () => jobOf(j.id).status === "done");
      await flush();
      assert.deepEqual(sent, fits ? [req.title] : [], fits ? "a title for the child" : "the parent's: not a word");
    }
  } finally {
    push.send = real.send;
    realtime.mayOf = real.mayOf;
  }
});

// Dor's report, Haven S3E7 (2026-11-20): the copy taken for "Wrong language"
// was a Russian TV channel's voice-over pack, its two tracks untagged (an
// AVI): it landed as "doesn't say its language", Russian first.
const HAVEN_RU = "Тайны Хейвена / Haven [S01-05] (2010-2014) WEB-DLRip | Sony Sci-Fi";
test("a 'Wrong language' replacement that arrives as a voice-over with untagged tracks is not swapped in: the next copy", async () => {
  await reset();
  const [A, B] = ["a", "b"].map(HASH);
  for (const h of [A, B]) engine.define(h);
  const req = movie(A, { release: HAVEN_RU });
  const oldPath = oldCopy(req);
  sources[req.imdbId] = [source(A, { release: HAVEN_RU }), source(B, { release: "Film.2021.1080p.BluRay" })];
  probes[path.join(engine.stagingDir(A), "file1.mkv")] = audio(null, null);
  probes[path.join(engine.stagingDir(B), "file1.mkv")] = audio("eng");
  const j = downloads.create(languageReplace(req, oldPath, { want: ["en"], wrong: [] })).job;
  await flush();
  await finish(A, j.id, () => jobOf(j.id).infoHash !== A);
  const job = jobOf(j.id);
  assert.equal(job.infoHash, B);
  assert.equal(job.tried[0].kind, "language");
  assert.match(job.note, /^That copy was in Russian, not English — now trying another/);
  assert.ok(fs.existsSync(oldPath) && fs.statSync(oldPath).size === 5000, "the old copy is untouched");
  await finish(B, j.id, () => jobOf(j.id).status === "done");
});

// …and a replacement for any other reason never moves on, by itself, to a
// voice-over the copy it replaces was not.
test("a 'Bad sound' replacement whose copy fails moves on to the next copy, never to a voice-over", async () => {
  await reset();
  const [A, B, C] = ["a", "b", "c"].map(HASH);
  for (const h of [A, B, C]) engine.define(h);
  const req = movie(A, { release: "Film.2021.1080p.WEB" });
  const oldPath = oldCopy(req);
  sources[req.imdbId] = [
    source(A, { release: "Film.2021.1080p.WEB" }),
    source(B, { release: HAVEN_RU, seeders: 900, languages: ["RU", "EN"] }),
    source(C, { release: "Film.2021.1080p.BluRay", seeders: 20 }),
  ];
  const j = downloads.create({ ...req, label: `${req.title} — another version`, replaces: {
    id: `r${req.imdbId.slice(-5)}`, libraryId: `lib${req.imdbId.slice(-5)}`, path: oldPath, reason: "sound", reasonLabel: "Bad sound",
    by: PERSON, byName: "Tester", oldRelease: "Old.Release.1080p", oldInfoHash: null, titleKey: req.imdbId,
  } }).job;
  await flush();
  engine.set(A, 1, null, { state: "error", error: "the torrent is broken", errorCode: 1 });
  await runUntil(() => jobOf(j.id).infoHash !== A, 120);
  assert.equal(jobOf(j.id).infoHash, C, "the English copy, not the better-seeded voice-over");
});
