// Skip intro's background rounds (media/introdetect.js run): what is read and how often,
// and what a round of hours meets on the way: files replaced, answers that come late,
// episodes that land, drives that go. The sound is made-up fingerprints (a theme and an
// end theme in noise), read by a stand-in for the helper processes.
const test = require("node:test");
const assert = require("node:assert");

const config = require("../src/config");
const scanner = require("../src/media/scanner");
const metadata = require("../src/media/metadata");
const cpuwork = require("../src/media/cpuwork");
const printPool = require("../src/media/introprint-pool");
const creditscv = require("../src/media/creditscv");
const skipsegments = require("../src/media/skipsegments");
const libroots = require("../src/lib/libroots");
const identity = require("../src/media/identity");
const P = require("../src/media/introprint");
const introdetect = require("../src/media/introdetect");
const FFMPEG = config.FFMPEG; // (the real ones: the rounds have stand-ins)
const readSound = printPool.read;
const { rng } = require("./support/intro-synth");
const I = introdetect._internals;

I.store.save = () => {};
I.prints.save = () => {};

const DUR = 2700;
const noise = (seconds, seed) => {
  const r = rng(seed);
  const n = Math.floor(seconds * P.FPS);
  return { codes: Uint32Array.from({ length: n }, () => (r() * 4294967296) >>> 0), valid: new Uint8Array(n).fill(1), level: new Uint8Array(n).fill(90) };
};
const THEME = noise(60, 71);
const END_THEME = noise(60, 72);

// a library of one show; `files` by episode id: { path, mtime, n }
let files, reads, picture, asked;
const introAt = (n) => 20 + n * 7;
const library = (ids, show = {}) => {
  scanner.index.shows = [{ id: "show", title: "Show", ...show, seasons: [{ number: 1, episodes: ids.map((id) => ({ id, episode: Number(id.slice(1)), season: 1 })) }] }];
  for (const id of ids) if (!files.has(id)) files.set(id, { path: `/lib/${id}.mkv`, mtime: 5, n: Number(id.slice(1)) });
};
const read = async (file, start, length) => {
  const f = [...files.values()].find((x) => x.path === file);
  const stretch = `${file} ${start ? "tail" : length > 1000 ? "whole" : "head"}`;
  reads.push(stretch);
  await new Promise((r) => setTimeout(r, 2 + (reads.length % 3)));
  const fp = noise(length, f.n * 1000 + (start ? 1 : 2));
  const [part, at] = start ? [END_THEME, 150] : [THEME, introAt(f.n)];
  fp.codes.set(part.codes, Math.floor(at * P.FPS));
  return fp;
};
const real = {};
const stub = (o, name, fn) => { if (!real[name]) real[name] = [o, o[name]]; o[name] = fn; };
test.beforeEach(() => {
  files = new Map(); reads = []; picture = []; asked = [];
  for (const s of [I.store, I.prints]) for (const k of Object.keys(s.data)) delete s.data[k];
  stub(config, "FFMPEG", "aurora-test-no-ffmpeg");
  stub(config, "FFPROBE", "aurora-test-no-ffprobe");
  stub(config, "ffmpegAvailable", true);
  stub(config, "SKIP_DATABASES", false);
  stub(scanner, "resolve", (id) => files.get(id) || null);
  stub(scanner, "walkedStat", (p) => { const f = [...files.values()].find((x) => x.path === p); return f ? { size: 1, mtimeMs: f.mtime } : null; });
  stub(metadata, "getCached", (p) => ([...files.values()].some((f) => f.path === p) ? { duration: DUR } : null));
  stub(cpuwork.background, "introSlots", () => 4);
  stub(cpuwork.background, "gate", async () => ({ attach() {}, release() {} })); // (this machine's own number of cores aside)
  stub(identity, "ensureStamped", () => {}); // (the show's IMDb id is the test's)
  stub(printPool, "read", read);
  const look = async (file) => { picture.push(file); return null; };
  stub(creditscv, "detect", look);
  stub(creditscv, "detectApart", look);
  stub(skipsegments, "lookup", async (q) => { asked.push(q); return { intro: null, recap: null, credits: null, preview: null, source: null }; });
});
test.after(() => { for (const [name, [o, v]] of Object.entries(real)) o[name] = v; scanner.index.shows = []; });
const times = () => { const by = {}; for (const r of reads) by[r] = (by[r] || 0) + 1; return by; };
const seg = (start, end) => ({ start, end });
const answer = (o) => ({ at: 1, intro: null, recap: null, credits: null, preview: null, source: "skipdb", ...o });

test("a season four at a time: every episode's two ends are decoded once, whoever else wants them", async () => {
  const ids = Array.from({ length: 14 }, (_, i) => `e${i + 1}`);
  library(ids);
  await introdetect.run();
  assert.deepEqual([...new Set(Object.values(times()))], [1], JSON.stringify(times()));
  assert.equal(reads.length, 28);
  for (const id of ids) {
    const { intro, credits } = introdetect.get(id);
    assert.ok(intro && Math.abs(intro.start - introAt(files.get(id).n)) < 0.5, `${id}: ${JSON.stringify(intro)}`);
    assert.ok(credits && Math.abs(credits.start - (DUR - 240 + 150)) < 0.5, `${id}: ${JSON.stringify(credits)}`);
  }
  // and a settled season is left alone
  reads = [];
  await introdetect.run();
  assert.deepEqual(reads, []);
});

test("the first episode of a season to arrive gets its intro and credits once others are there", async () => {
  library(["e1"]);
  await introdetect.run();
  assert.equal(introdetect.get("e1").intro, null, "nobody to be compared with");
  library(["e1", "e2"]);
  await introdetect.run();
  assert.ok(introdetect.get("e1").intro, "found now");
  assert.ok(introdetect.get("e1").credits, "and its credits");
  assert.ok(introdetect.get("e2").intro);
  library(["e1", "e2", "e3"]);
  await introdetect.run();
  reads = [];
  await introdetect.run();
  assert.deepEqual(reads, [], "and nothing is read again and again");
  // a show that has no intro is not read for ever either
  stub(printPool, "read", async (file, start, length) => { reads.push(file); return noise(length, files.get(/e\d+/.exec(file)[0]).n * 77 + start); });
  for (const k of Object.keys(I.store.data)) delete I.store.data[k];
  for (const k of Object.keys(I.prints.data)) delete I.prints.data[k];
  for (let i = 0; i < 4; i++) await introdetect.run();
  reads = [];
  await introdetect.run();
  assert.deepEqual(reads, []);
});

test("a new answer from the databases: an episode whose intro we measured is not read again, and each database is marked", async () => {
  library(["e1", "e2", "e3"], { imdbId: "tt7000001" });
  await introdetect.run();
  config.SKIP_DATABASES = true;
  reads = [];
  stub(skipsegments, "lookup", async (q) => answer({ intro: seg(introAt(q.episode), introAt(q.episode) + 60), each: { skipdb: { intro: seg(introAt(q.episode), introAt(q.episode) + 60) } } }));
  await introdetect.run();
  await introdetect.run();
  assert.deepEqual(reads, []);
  assert.deepEqual([I.trustOf("show")["skipdb:intro"].n, I.trustOf("show")["skipdb:intro"].ok], [3, 3]);
});

test("a new recap from the databases: heard in the episode before, and nothing else is read or measured again", async () => {
  library(["e1", "e2", "e3", "e4", "e5"], { imdbId: "tt7000001" });
  await introdetect.run();
  const before = I.store.data.e5;
  config.SKIP_DATABASES = true;
  // e5 opens with ten seconds out of e4
  const wholeOf4 = noise(DUR + 5, 9);
  stub(printPool, "read", async (file, start, length) => {
    const fp = await read(file, start, length);
    if (file.includes("e4") && length > 1000) return wholeOf4;
    if (file.includes("e5") && !start) fp.codes.set(wholeOf4.codes.subarray(5000, 5000 + 150), 16);
    return fp;
  });
  stub(skipsegments, "lookup", async (q) => (q.episode === 5 ? answer({ recap: seg(0, 15) }) : answer({ source: null })));
  await introdetect.run(); // (asked)
  reads = [];
  await introdetect.run(); // (checked)
  const now = I.store.data.e5;
  assert.equal(now.recapCheck && now.recapCheck.verdict, "heard", JSON.stringify(now));
  assert.equal(now.checkDue, undefined);
  assert.deepEqual([now.intro, now.credits], [before.intro, before.credits]);
  assert.ok(!reads.some((r) => /tail/.test(r)), reads.join(", "));
  assert.deepEqual(reads.filter((r) => /whole/.test(r)), ["/lib/e4.mkv whole"], "the two episodes before that are not read");
});

test("a recap the databases time for another cut is listened for where this file has it", async () => {
  library(["e1", "e2", "e3", "e4", "e5"], { imdbId: "tt7000001" });
  // half a minute of somebody's logo, then ten seconds out of e4 (theirs has no logo)
  const wholeOf4 = noise(DUR + 5, 9);
  stub(printPool, "read", async (file, start, length) => {
    const fp = await read(file, start, length);
    if (file.includes("e4") && length > 1000) return wholeOf4;
    if (file.includes("e5") && !start) fp.codes.set(wholeOf4.codes.subarray(5000, 5000 + 150), Math.floor(32 * P.FPS));
    return fp;
  });
  const at = introAt(5);
  const theirs = answer({ recap: seg(0, 14), intro: seg(at - 30, at + 30) });
  I.store.data.e5 = { mtime: 5, at: 1, intro: null, credits: null, source: null, db: theirs };
  await introdetect.run();
  const recap = () => introdetect.get("e5").recap;
  assert.ok(recap() && Math.abs(recap().start - 30) < 0.5 && Math.abs(recap().end - 44) < 0.5, JSON.stringify(I.store.data.e5));
  // one that was listened for at the databases' own time is listened for again, once
  I.store.data.e5 = { ...I.store.data.e5, recapCheck: { recap: seg(0, 14), verdict: "not heard", covered: 0 } };
  await introdetect.run();
  assert.ok(recap(), JSON.stringify(I.store.data.e5));
  reads = [];
  await introdetect.run();
  assert.deepEqual(reads, []);
});

test("an episode there in two versions: a recap is looked for in the episodes before, not in the other version", async () => {
  library(["e2", "e3", "e4", "c4", "e5"], { imdbId: "tt7000001" }); // (two files of episode 4)
  await introdetect.run();
  // the databases call the scene it opens with a recap
  for (const id of ["e4", "c4"]) I.store.data[id] = { ...I.store.data[id], checkDue: true, db: answer({ recap: seg(0, 15) }) };
  await introdetect.run();
  assert.deepEqual(["e4", "c4"].map((id) => (I.store.data[id].recapCheck || {}).verdict), ["not heard", "not heard"]);
  assert.equal(introdetect.get("c4").recap, null);
});

test("an answer from the databases that comes while the episode is being read is held against its sound all the same", async () => {
  library(["e1", "e2", "e3"], { imdbId: "tt7000001" });
  await introdetect.run();
  delete I.store.data.e2;
  // (a download: its sound and the databases' answer are asked for at the same moment)
  stub(printPool, "read", async (file, start, length) => {
    if (!I.store.data.e2) I.store.data.e2 = { mtime: 5, at: 1, intro: null, credits: null, source: null, db: answer({ recap: seg(0, 15) }) };
    return read(file, start, length);
  });
  // (on Play: the credits, the longer read, come second)
  await I.runEpisode(await I.contextOf("e2"), new Map(), { urgent: true, mode: "intro" });
  await I.runEpisode(await I.contextOf("e2"), new Map(), { mode: "credits" });
  assert.equal(I.store.data.e2.recapCheck && I.store.data.e2.recapCheck.verdict, "not heard", JSON.stringify(I.store.data.e2));
  // and one that comes when everything but the writing is done
  const { runEpisode, contextOf } = I;
  delete I.store.data.e2;
  stub(printPool, "read", async (file, start, length) => {
    const fp = await read(file, start, length);
    if (file.includes("e1") && start) I.store.data.e2 = { mtime: 5, at: 1, intro: null, credits: null, source: null, db: answer({ recap: seg(0, 15) }) };
    return fp;
  });
  await runEpisode(await contextOf("e2"), new Map());
  assert.ok(I.store.data.e2.intro, "measured");
  stub(printPool, "read", read);
  await introdetect.run();
  assert.equal(I.store.data.e2.recapCheck && I.store.data.e2.recapCheck.verdict, "not heard", JSON.stringify(I.store.data.e2));
});

test("learning a show's intro does not forget which database was right in that show", async () => {
  library(["e1", "e2", "e3"]);
  I.prints.data.show = { prints: [], dbTrust: { "skipdb:intro": { n: 9, ok: 9, eps: [] } } };
  await introdetect.run();
  assert.ok(I.prints.data.show.prints.length, "an intro was learned");
  assert.equal(I.trustOf("show")["skipdb:intro"].n, 9);
});

test("a file replaced while a round is at it: what was read of the old one is not written over the new one's", async () => {
  library(["e1", "e2", "e3"], { imdbId: "tt7000001" });
  const measured = { mtime: 6, at: 9, v: I.ANALYSIS_V, intro: seg(33, 93), credits: { start: 2600 }, source: "audio", introSource: "audio", creditsSource: "audio", support: 2, company: 2 };
  const replace = () => { files.get("e3").mtime = 6; I.store.data.e3 = { ...measured }; };
  // ... by the picture's round
  const look = async (file) => { if (file.includes("e1")) replace(); return null; };
  stub(creditscv, "detect", look);
  stub(creditscv, "detectApart", look);
  await introdetect.run();
  assert.deepEqual([I.store.data.e3.mtime, I.store.data.e3.intro], [6, measured.intro]);
  // ... by the databases' round
  files.get("e3").mtime = 5;
  I.store.data.e3 = { ...measured, mtime: 5 };
  config.SKIP_DATABASES = true;
  stub(skipsegments, "lookup", async (q) => { if (q.episode === 1) replace(); return answer({ credits: seg(2610, null) }); });
  stub(skipsegments, "refreshRecent", async () => null);
  await introdetect.refreshFromDatabases();
  assert.deepEqual([I.store.data.e3.mtime, I.store.data.e3.intro], [6, measured.intro]);
  assert.equal(I.store.data.e3.db.credits.start, 2610, "the answer is by episode, not by file: it is kept");
  // ... by the sound's
  files.get("e3").mtime = 5;
  delete I.store.data.e3;
  stub(printPool, "read", async (file, start, length) => { const fp = await read(file, start, length); if (file.includes("e3") && start) replace(); return fp; });
  await I.runEpisode(await I.contextOf("e3"), new Map());
  assert.deepEqual([I.store.data.e3.mtime, I.store.data.e3.intro], [6, measured.intro]);
});

test("the internet goes in the middle of the daily round: it stops, and the next one goes on from there", async () => {
  library(Array.from({ length: 40 }, (_, i) => `e${i + 1}`), { imdbId: "tt7000001" });
  config.SKIP_DATABASES = true;
  stub(skipsegments, "refreshRecent", async () => null);
  let up = 15;
  asked = [];
  stub(skipsegments, "lookup", async (q) => {
    asked.push(q.episode);
    return asked.length > up || q.episode === 3 ? { ...answer({ source: null }), failed: true } : answer({ credits: seg(2600, null) });
  });
  await assert.rejects(introdetect.refreshFromDatabases(), /unreachable/);
  assert.equal(asked.length, 25, "ten in a row (one alone is nothing)");
  up = Infinity;
  asked = [];
  await introdetect.refreshFromDatabases();
  assert.deepEqual([asked.length, asked.includes(3), asked.includes(1)], [26, true, false]);
});

test("episodes copied in by hand: the databases are asked once the files' lengths are known, not before", async () => {
  library(["e1", "e2"], { imdbId: "tt7000001" });
  config.SKIP_DATABASES = true;
  stub(skipsegments, "refreshRecent", async () => null);
  const probed = metadata.getCached;
  stub(metadata, "getCached", (p) => (p.includes("e2") ? null : probed(p)));
  await introdetect.run();
  await introdetect.refreshFromDatabases();
  assert.deepEqual(asked.map((q) => [q.episode, q.duration]), [[1, DUR]]);
  stub(metadata, "getCached", probed);
  await introdetect.run();
  assert.deepEqual(asked.map((q) => [q.episode, q.duration]), [[1, DUR], [2, DUR]]);
  // a file that cannot be probed is asked about all the same
  library(["e1", "e2", "e3"], { imdbId: "tt7000001" });
  stub(metadata, "getCached", (p) => (p.includes("e3") ? { duration: 0 } : probed(p)));
  await introdetect.run();
  assert.equal(asked.length, 3);
});

test("a start that could not be read is not 'no intro' for good, though the end was read", async () => {
  library(["e1", "e2", "e3"]);
  let slow = true;
  stub(printPool, "read", async (file, start, length) => (slow && file.includes("e2") && !start ? null : read(file, start, length)));
  await introdetect.run();
  assert.equal(introdetect.get("e2").intro, null);
  assert.ok(introdetect.get("e2").credits, "its credits are there meanwhile");
  slow = false;
  const have = I.store.data.e2;
  assert.equal(I.analysisDue(have, 5, have.at + 3600e3), false, "not after every scan");
  assert.equal(I.analysisDue(have, 5, have.at + I.NONE_RETRY_MS + 1), true, "tried again in a week");
});

test("nothing is noted of an episode that failed while its drive was away, or a viewer's encoder had the machine", async () => {
  library(["e1"]);
  stub(printPool, "read", async () => null);
  stub(libroots, "under", () => true);
  await introdetect.run();
  assert.equal(I.store.data.e1 && I.store.data.e1.none, undefined);
  stub(libroots, "under", () => false);
  await introdetect.run();
  assert.equal(I.store.data.e1.none, true, "there and unreadable: noted, tried again in a week");
});

test("an unplugged drive leaves an empty folder behind: what was measured of its episodes is kept", async () => {
  const shows = config.LIBRARIES.shows;
  config.LIBRARIES.shows = ["/lib"];
  try {
    library(["e1", "e2", "e3"]);
    stub(libroots, "missing", () => []); // (the folder it was mounted on can be read)
    await introdetect.run();
    scanner.index.shows = [];
    const were = files;
    files = new Map();
    stub(scanner, "rootFolders", () => []);
    await introdetect.run();
    assert.deepEqual(Object.keys(I.store.data).sort(), [...were.keys()]);
    // a show that was deleted takes its times along, as ever
    stub(scanner, "rootFolders", () => ["Another show"]);
    await introdetect.run();
    assert.deepEqual(Object.keys(I.store.data), []);
  } finally {
    config.LIBRARIES.shows = shows;
  }
});

test("the first episode, there in three versions, is compared again when others come; so is one whose second read failed once", async () => {
  library(["e1", "c1", "d1"]); // (three files of episode 1)
  await introdetect.run();
  assert.equal(introdetect.get("e1").intro, null, "its own copies say nothing");
  library(["e1", "c1", "d1", "e2", "e3"]);
  await introdetect.run();
  assert.ok(introdetect.get("e1").intro && introdetect.get("e1").credits, JSON.stringify(I.store.data.e1));
  // an intro, no credits, and a read that failed eight days ago
  const { intro } = I.store.data.e1;
  I.store.data.e1 = { mtime: 5, at: 1, v: I.ANALYSIS_V, intro, credits: null, source: "audio", introSource: "audio", company: 2, tried: Date.now() - 24 * 3600e3 };
  await introdetect.run();
  assert.equal(introdetect.get("e1").credits, null, "not every day");
  I.store.data.e1.tried -= 7 * 24 * 3600e3;
  await introdetect.run();
  assert.ok(introdetect.get("e1").credits, JSON.stringify(I.store.data.e1));
});

test("an episode that lands is read before the rest of the long show the round is in", async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `e${i + 1}`);
  library(ids);
  cpuwork.background.introSlots = () => 1;
  const order = [];
  stub(printPool, "read", async (file, start, length) => {
    if (start) order.push(/e\d+/.exec(file)[0]);
    if (order.length === 1 && !files.has("e13")) { library([...ids, "e13"]); introdetect.landed("e13"); }
    return read(file, start, length);
  });
  await introdetect.run();
  // (tails are read in the order of analysis, three neighbours with each)
  assert.ok(order.includes("e13") && order.indexOf("e13") < order.indexOf("e8"), order.join(" "));
});

test("the credits' picture: looked at when the chapters name the intro alone, not when they name the credits", async () => {
  library(["e1", "e2"]);
  const base = { mtime: 5, at: 1, v: I.ANALYSIS_V, intro: seg(30, 90), credits: { start: 2600 }, company: 2 };
  I.store.data.e1 = { ...base, source: "chapters", introSource: "chapters", creditsSource: "audio" };
  I.store.data.e2 = { ...base, source: "audio", introSource: "audio", creditsSource: "chapters" };
  await introdetect.run();
  assert.deepEqual(picture, ["/lib/e1.mkv"]);
});

test("a file's date is the last walk's, also in a run that began before it was replaced", () => {
  library(["e1"]);
  const walked = scanner.walkedStat;
  I.mtimeMemoFor(() => {
    scanner.walkedStat = () => null; // (just landed: no walk has seen it)
    const there = I.mtimeOf(__filename);
    assert.ok(there > 0);
    scanner.walkedStat = () => ({ size: 1, mtimeMs: 77 }); // (replaced, and walked)
    assert.equal(I.mtimeOf(__filename), 77);
  });
  scanner.walkedStat = walked;
});

test("a new season's first episode, with a new opening, gets its intro when the second one is there", async () => {
  const NEW = noise(60, 73);
  library(["e1", "e2", "e3", "e4"]);
  await introdetect.run();
  const season2 = (ids) => {
    for (const id of ids) files.set(id, { path: `/lib/${id}.mkv`, mtime: 5, n: Number(id.slice(1)) });
    scanner.index.shows[0].seasons[1] = { number: 2, episodes: ids.map((id, i) => ({ id, episode: i + 1, season: 2 })) };
  };
  stub(printPool, "read", async (file, start, length) => {
    const { n } = [...files.values()].find((x) => x.path === file);
    const fp = noise(length, n * 1000 + (start ? 1 : 2));
    if (!start) fp.codes.set((n > 20 ? NEW : THEME).codes, Math.floor((20 + (n % 20) * 7) * P.FPS));
    return fp;
  });
  season2(["e21"]);
  await introdetect.run();
  assert.equal(introdetect.get("e21").intro, null, "last season's opening is not in it");
  season2(["e21", "e22"]);
  await introdetect.run();
  assert.ok(introdetect.get("e21").intro && introdetect.get("e22").intro, JSON.stringify([I.store.data.e21, I.store.data.e22]));
});

test("an urgent read that runs out of time leaves the episode to the background's, which has more", async () => {
  library(["e1", "e2", "e3"]);
  await introdetect.run();
  delete I.store.data.e2;
  stub(printPool, "read", async (file, start, length, { urgent } = {}) => (urgent ? null : read(file, start, length)));
  assert.equal(introdetect.request("e2"), true);
  await new Promise((r) => setTimeout(r, 30));
  while (introdetect.busy()) await new Promise((r) => setTimeout(r, 5));
  assert.equal(I.store.data.e2, undefined);
  await introdetect.run();
  assert.ok(introdetect.get("e2").intro);
});

test("pressing Play: the next person's intro does not wait for the episodes the one before needs read for a recap", async (t) => {
  library(["e1", "e2", "e3", "e4", "e5"], { imdbId: "tt7000001" });
  await introdetect.run();
  const until = async (is, what) => { for (let i = 0; !is(); i++) { assert.ok(i < 400, what); await new Promise((r) => setTimeout(r, 5)); } };
  for (const id of ["e4", "e5"]) delete I.store.data[id];
  I.store.data.e4 = { mtime: 5, at: 1, intro: null, credits: null, source: null, db: answer({ recap: seg(0, 15) }) };
  // (at the lowest priority, beside a viewer's encoder: it moves when that one is done)
  let encoder;
  const done = new Promise((r) => { encoder = r; });
  t.after(() => encoder());
  stub(printPool, "read", async (file, start, length) => { if (length > 1000) await done; return read(file, start, length); });
  assert.equal(introdetect.request("e4"), true);
  assert.equal(introdetect.request("e5"), true);
  await until(() => introdetect.get("e5").intro, "the intro of the second");
  assert.ok(introdetect.get("e4").intro && introdetect.get("e4").credits);
  // and the recap is looked at all the same, the player still asking
  assert.equal(introdetect.request("e4"), true, "not all answers are there");
  encoder();
  await until(() => I.store.data.e4.recapCheck, "the recap's check");
  await until(() => !introdetect.busy(), "the end of the round");
  assert.equal(I.store.data.e4.checkDue, undefined);
  assert.equal(introdetect.request("e4"), false);
});

test("a helper process that is let go after its idle minute gets no more work, and the next one is as good", async (t) => {
  const { lanes, broken } = printPool._internals;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await readSound(__filename, 0, 60), null); // (no ffmpeg here: nothing is read)
  assert.equal(lanes.background.helpers.length, 1);
  t.mock.timers.tick(60 * 1000); // (let go now, gone in a moment)
  assert.equal(await readSound(__filename, 0, 60), null);
  assert.equal(broken(), false, "every later read would be on the server's own thread");
  t.mock.timers.tick(60 * 1000);
});

test("a helper process that ends while it is idle takes no other one off the list when its minute is up", async (t) => {
  const { lanes: { background } } = printPool._internals;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await readSound(__filename, 0, 60);
  const { child } = background.helpers[0];
  child.ref();
  child.kill("SIGKILL"); // (out of memory, say)
  await require("node:events").once(child, "exit");
  t.mock.timers.tick(30 * 1000);
  await readSound(__filename, 0, 60);
  assert.equal(background.helpers.length, 1);
  t.mock.timers.tick(30 * 1000);
  assert.equal(background.helpers.length, 1, "the second one's minute is not up: it would live on, known to nobody");
  t.mock.timers.tick(60 * 1000);
});

test("sound that begins four seconds after the picture is where the player has it, not four seconds early", { skip: !FFMPEG }, async (t) => {
  const fs = require("node:fs"), path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "aurora-late-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "late.mkv");
  require("node:child_process").execFileSync(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=s=64x36:r=10:d=30", "-itsoffset", "4", "-f", "lavfi", "-i", "sine=f=440:r=8000:d=20", "-map", "0:v", "-map", "1:a", "-c:v", "mpeg4", "-c:a", "ac3", "-ar", "48000", file]);
  const { decode } = require("../src/media/introprint-child");
  const at = (await decode(FFMPEG, file, 0, 20, 20000)).findIndex((x) => Math.abs(x) > 500) / 8000;
  assert.ok(Math.abs(at - 4) < 0.1, `${at}`);
});

test("a decode whose time runs out is no answer, not the part it had read", { skip: !FFMPEG }, async (t) => {
  // a drive that stops half way: a WAV file from a server that says no more after ten
  // seconds of sound
  const SR = 8000;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + SR * 2 * 60, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(SR, 24); head.writeUInt32LE(SR * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(SR * 2 * 60, 40);
  const sound = Buffer.alloc(SR * 2 * 60);
  for (let i = 0; i < sound.length; i += 2) sound.writeInt16LE((i * 7919) % 20000 - 10000, i);
  let whole = false;
  const server = require("http").createServer((q, r) => {
    r.setHeader("content-length", head.length + sound.length);
    r.write(head);
    if (whole) r.end(sound); else r.write(sound.subarray(0, SR * 2 * 10));
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { decode } = require("../src/media/introprint-child");
  const url = `http://127.0.0.1:${server.address().port}/x.wav`;
  assert.equal(await decode(FFMPEG, url, 0, 60, 1500), null);
  whole = true;
  assert.equal((await decode(FFMPEG, url, 0, 60, 20000)).length, SR * 60);
});
