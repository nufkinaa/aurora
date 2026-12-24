// The healer's judgement calls: what counts as a stalled download, how log
// lines group into "what keeps failing", and how a round rolls up.
const test = require("node:test");
const assert = require("node:assert");
const { _internals: h } = require("../src/lib/healer");

const MIN = 60 * 1000;

test("a job with no torrent details after the window is stalled; a young one is not", () => {
  const now = Date.now();
  const job = { status: "downloading", phase: "finding", progress: 0 };
  assert.equal(h.stallReason(job, { startedAt: now - 3 * MIN }, now), null);
  assert.match(h.stallReason(job, { startedAt: now - h.FINDING_STALL_MS - MIN }, now), /torrent details/);
});

test("progress that stopped moving with zero speed is stalled; a moving one is not", () => {
  const now = Date.now();
  const rec = { startedAt: now - 60 * MIN, lastProgressAt: now - h.PROGRESS_STALL_MS - MIN };
  assert.match(h.stallReason({ status: "downloading", phase: "downloading", progress: 0.4, downloadSpeed: 0 }, rec, now), /stuck at 40%/);
  assert.equal(h.stallReason({ status: "downloading", phase: "downloading", progress: 0.4, downloadSpeed: 500000 }, rec, now), null);
  assert.equal(h.stallReason({ status: "downloading", phase: "downloading", progress: 0.4, downloadSpeed: 0 }, { ...rec, lastProgressAt: now - MIN }, now), null);
});

test("a job mid-race is not stalled; after the race gave up, the sentence says another source was tried", () => {
  const now = Date.now();
  const stuck = { status: "downloading", phase: "downloading", progress: 0.4, downloadSpeed: 0 };
  const rec = { startedAt: now - 60 * MIN, lastProgressAt: now - h.PROGRESS_STALL_MS - MIN };
  assert.match(h.stallReason(stuck, rec, now), /stuck at 40%/);
  // a second source is running beside it (or being looked up): hands off
  assert.equal(h.stallReason(stuck, { ...rec, ch: { state: "racing" } }, now), null);
  assert.equal(h.stallReason(stuck, { ...rec, raceBusy: true }, now), null);
  assert.equal(h.stallReason({ ...stuck, race: { state: "probing" } }, rec, now), null);
  const finding = { status: "downloading", phase: "finding", progress: 0 };
  assert.equal(h.stallReason(finding, { startedAt: now - h.FINDING_STALL_MS - MIN, ch: { state: "probing" } }, now), null);
  // the queue used up its other sources: the old rules apply, and it is said
  assert.match(h.stallReason({ ...stuck, raceCount: 1 }, rec, now), /stuck at 40% .*; another source was tried and did no better/);
  assert.match(h.stallReason({ ...finding, raceCount: 2 }, { startedAt: now - h.FINDING_STALL_MS - MIN }, now), /no torrent details .*; 2 other sources were tried/);
  assert.doesNotMatch(h.stallReason(stuck, rec, now), /source/);
});

test("a job copying into the library is never called stalled", () => {
  const now = Date.now();
  assert.equal(h.stallReason({ status: "downloading", phase: "copying", progress: 1, downloadSpeed: 0 }, { startedAt: now - 99 * MIN, lastProgressAt: now - 99 * MIN, copying: true }, now), null);
});

test("log lines group by shape: ids, numbers and quoted names collapse", () => {
  const rows = [
    { msg: '[download] a1b2c3 re-queued: "Silo S2E5" the download was removed' },
    { msg: '[download] 9f9f9f re-queued: "Reacher S3E1" the download was removed' },
    { msg: "[aria2] daemon exited (code 1)" },
  ];
  const top = h.topMessages(rows, 2);
  assert.equal(top[0].n, 2, "the two re-queues are one bucket");
  assert.match(top[0].key, /re-queued/);
  assert.equal(top[1].n, 1);
});

test("a round is as bad as its worst check", () => {
  assert.equal(h.worst(["ok", "info", "ok"]), "ok");
  assert.equal(h.worst(["ok", "warn", "info"]), "warn");
  assert.equal(h.worst(["warn", "fail", "ok"]), "fail");
});

test("disk forecast: silent without history or when not filling, a time when it is", () => {
  const H = 3600 * 1000;
  const now = 100 * H;
  assert.equal(h.fullIn([], 50, now), null);
  assert.equal(h.fullIn([{ at: now - H, free: 60 }, { at: now, free: 50 }], 50, now), null, "an hour is not a trend");
  assert.equal(h.fullIn([{ at: now - 5 * H, free: 40 }, { at: now, free: 50 }], 50, now), null, "space came back");
  // lost 10 units in 5 hours with 50 left → 25 hours to go
  assert.equal(h.fullIn([{ at: now - 5 * H, free: 60 }, { at: now, free: 50 }], 50, now), 25 * H);
});

test("disk forecast: a library copied in one go is not a disk that goes on filling", () => {
  const H = 3600 * 1000;
  const now = 100 * H;
  // 1,000 of 2,000 GB written in two hours; nothing since
  const copied = (quiet) => [2000, 1500, ...Array(quiet).fill(1000)].map((free, i, all) => ({ at: now - (all.length - 1 - i) * H, free }));
  assert.equal(h.fullIn(copied(4), 1000, now), null, "three hours later it is over");
  assert.equal(h.fullIn(copied(20), 1000, now), null);
  assert.equal(h.fullIn(copied(2), 1000, now), 3 * H, "it has only just stopped: nobody can tell yet");
  // 10 an hour ever since: at that rate, not at the one of the first two hours
  const slower = [2000, 1500, ...Array.from({ length: 11 }, (_, i) => 1000 - 10 * i)].map((free, i) => ({ at: now - (12 - i) * H, free }));
  assert.equal(h.fullIn(slower, 900, now), 90 * H);
});

test("disk forecast: downloads every evening fill a disk that is quiet all day", () => {
  const H = 3600 * 1000;
  const now = 1000 * H; // four in the afternoon
  // 72 samples, one an hour; `took(h)` GB went in the hour that ended h hours ago
  const days = (end, took) => { let free = end; const out = []; for (let h = 0; h < 72; h++) { out.unshift({ at: now - h * H, free }); free += took(h); } return out; };
  const evening = (h) => h % 24 >= 16 && h % 24 < 20;
  // 40 GB an evening, 60 left: tomorrow evening
  assert.equal(Math.round(h.fullIn(days(60, (x) => (evening(x) ? 10 : 0)), 60, now) / H), 36);
  // one evening only: over
  assert.equal(h.fullIn(days(60, (x) => (evening(x) && x < 24 ? 10 : 0)), 60, now), null);
  // one copy that went on around this time yesterday
  assert.equal(h.fullIn(days(60, (x) => (x >= 20 && x < 28 ? 10 : 0)), 60, now), null);
  // two evenings and a day without
  assert.equal(h.fullIn(days(60, (x) => (evening(x) && x < 48 ? 10 : 0)), 60, now), null);
  // as much was deleted in between
  assert.equal(h.fullIn(days(60, (x) => (evening(x) ? 10 : x % 24 === 2 ? -40 : 0)), 60, now), null);
});

// What the Disk check says of two library folders. `space` and `dev`: what the system answers for each.
const diskSays = async (t, folders, { at = Date.now() } = {}) => {
  const fs = require("fs");
  const config = require("../src/config");
  const disk = require("../src/lib/disk");
  const was = { libraries: config.LIBRARIES, space: disk.space, stat: fs.promises.stat, now: Date.now };
  config.LIBRARIES = { movies: [folders[0].dir], shows: folders.slice(1).map((f) => f.dir) };
  disk.space = async (dir) => { const f = folders.find((x) => x.dir === dir); return f && f.total ? { free: f.free, total: f.total, freePct: (f.free / f.total) * 100 } : null; };
  fs.promises.stat = async (p, ...rest) => { const f = folders.find((x) => x.dir === p); return f ? { dev: f.dev } : was.stat(p, ...rest); };
  Date.now = () => at;
  try { return await h.CHECKS.find((c) => c[0] === "disk")[3](); } finally { config.LIBRARIES = was.libraries; disk.space = was.space; fs.promises.stat = was.stat; Date.now = was.now; }
};

test("disk forecast: two disks of one model are two disks: the fuller one is not \"filling\"", async (t) => {
  h.state.diskTrend.clear();
  const TB = 1024 ** 4;
  const folders = [{ dir: "D:/Movies", dev: 1, total: 4 * TB, free: 2 * TB }, { dir: "E:/Shows", dev: 2, total: 4 * TB, free: 0.3 * TB }];
  const t0 = Date.now();
  for (let hour = 0; hour <= 5; hour++) {
    const r = await diskSays(t, folders, { at: t0 + hour * 3600 * 1000 });
    assert.deepEqual([r.status, r.detail], ["ok", null], `after ${hour} hours in which nothing was written to either`);
  }
  h.state.diskTrend.clear();
});

test("what the health alerts announce themselves is not paged from here as well: a full or unplugged library drive, one long pause", async (t) => {
  const GB = 1024 ** 3;
  const full = await diskSays(t, [{ dir: "D:/Movies", dev: 1, total: 4000 * GB, free: GB }]);
  assert.deepEqual([full.status, full.quiet], ["fail", true]);
  const gone = await diskSays(t, [{ dir: "D:/Movies", dev: 1, total: 4000 * GB, free: 900 * GB }, { dir: "E:/Shows" }]);
  assert.deepEqual([gone.status, gone.quiet], ["fail", true]);
  assert.match(gone.summary, /E:\/Shows is not reachable/);
  const watchdog = require("../src/lib/watchdog");
  const was = watchdog.status;
  watchdog.status = () => ({ now: { rss: 4e8, lagMs: 60000, ffmpeg: 0, uptimeSec: 600 }, thresholds: { restRss: 2e9, hardRss: 3e9, softLagMs: 1500, hardLagMs: 5000 } });
  t.after(() => { watchdog.status = was; });
  const stuck = await h.CHECKS.find((c) => c[0] === "process")[3]();
  assert.deepEqual([stuck.status, stuck.quiet], ["fail", true]);
});

test("the disk check: a network drive Aurora is tuning is not an unreachable one", async (t) => {
  const { live } = require("../src/lib/drives")._internals;
  const was = { drives: live.drives, mountsAt: live.mountsAt };
  const dir = require("path").resolve("/mnt/nas/films");
  Object.assign(live, { drives: [{ id: dir, mount: dir, source: "nas:/films", fstype: "nfs", network: true }], mountsAt: Date.now() });
  live.paused.set(dir, { release() {} });
  t.after(() => { Object.assign(live, was); live.paused.delete(dir); live.state.delete(dir); });
  const r = await diskSays(t, [{ dir }]);
  assert.equal(r.status, "ok");
  assert.match(r.summary, /is being tuned/);
});

test("\"Check\" pressed after putting something right looks again, at everything", async (t) => {
  const healer = require("../src/lib/healer");
  const run = healer.run;
  t.after(() => { healer.run = run; h.state.slow = {}; h.state.upstream = null; });
  let broken = true;
  const look = () => h.slowly("growth", async () => (broken ? "an old log of 300 MB" : "fine"), 30 * MIN);
  let seen;
  healer.run = async () => { seen = await look(); };
  const route = require("../src/routes/admin").stack.find((l) => l.route && l.route.path === "/api/admin/healer/run").route.stack[0].handle;
  await look();
  h.state.upstream = { status: "warn", summary: "artwork not answering" };
  h.state.upstreamAt = Date.now();
  broken = false; // (deleted, as the finding says to)
  await route({}, { json: () => {}, status: () => ({ json: (x) => assert.fail(x.error) }) });
  assert.equal(seen, "fine");
  assert.equal(h.state.upstream, null, "and the sites are asked again");
  broken = true;
  assert.equal(await look(), "fine", "a round of its own goes on remembering");
});

test("the queue is called stuck when a slot has stood empty for minutes, not the moment one comes free", async (t) => {
  const downloads = require("../src/media/downloads");
  const was = { queueHealth: downloads.queueHealth, pumpNow: downloads.pumpNow, now: Date.now };
  let at = was.now();
  let pumped = 0;
  const q = { active: [], activeCount: 2, maxActive: 2, holding: true, approvedWaiting: 5, oldestApprovedAgeMs: 180 * MIN, pending: 0, doneLastDay: 0, errorsLastHour: 0, healthManaged: true };
  Object.assign(downloads, { queueHealth: () => q, pumpNow: () => { pumped++; } });
  Date.now = () => at;
  t.after(() => { Date.now = was.now; Object.assign(downloads, { queueHealth: was.queueHealth, pumpNow: was.pumpNow }); });
  assert.equal((await h.checkDownloads()).status, "ok", "two at once while somebody watches");
  Object.assign(q, { maxActive: 4, holding: false }); // the film is over: the queue looks again within 20 s
  assert.equal((await h.checkDownloads()).status, "ok");
  at += 4 * MIN;
  assert.equal((await h.checkDownloads()).status, "ok");
  at += MIN;
  assert.match((await h.checkDownloads()).healed, /pumped a queue with 5 waiting and a free slot/);
  assert.equal(pumped, 1);
});

test("the line gone for a moment is not an outage; a real one is noticed to be over in the next round", async (t) => {
  const real = global.fetch;
  let line = "down";
  let asked = 0;
  global.fetch = async () => { asked++; if (line === "down") throw new TypeError("fetch failed"); return { ok: true, status: 200, headers: new Headers() }; };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => { global.fetch = real; h.state.upstream = null; });
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  h.state.upstream = null;
  let round = h.checkUpstream();
  await settle();
  line = "up";
  t.mock.timers.tick(4000);
  assert.equal((await round).status, "ok", "asked once more before anybody is told the internet is out");
  assert.equal((await h.checkUpstream()).status, "ok");
  assert.equal(asked, 6, "all well: remembered for five minutes");
  h.state.upstream = null;
  line = "down";
  round = h.checkUpstream();
  await settle();
  t.mock.timers.tick(4000);
  assert.equal((await round).status, "fail");
  line = "up";
  assert.equal((await h.checkUpstream()).status, "ok");
});

test("a clock that was two hours ahead is put right: that is seen in the next round, not two hours later", async (t) => {
  const was = { now: Date.now, fetch: global.fetch };
  let ahead = 120 * MIN;
  Date.now = () => was.now() + ahead;
  global.fetch = async () => ({ ok: true, status: 200, headers: new Headers({ date: new Date(was.now()).toUTCString() }) });
  t.after(() => { Date.now = was.now; global.fetch = was.fetch; h.state.upstream = h.state.clock = null; h.state.upstreamAt = 0; delete h.state.slow.once; });
  h.state.upstream = null;
  const clock = async () => { await h.checkUpstream(); return (await h.CHECKS.find((c) => c[0] === "clock")[3](h.context())).status; };
  let measured = 0;
  const slow = () => h.slowly("once", async () => ++measured);
  assert.equal(await clock(), "fail");
  assert.equal(await slow(), 1);
  assert.equal(await slow(), 1);
  ahead = 0;
  assert.equal(await clock(), "ok");
  assert.equal(await slow(), 2);
});

test("how long every encoder has been busy is told in minutes, not in rounds (a low-power server's are three minutes apart)", async (t) => {
  const remux = require("../src/media/remux");
  const config = require("../src/config");
  const was = { encodeLoad: remux.encodeLoad, ffmpeg: config.ffmpegAvailable, now: Date.now };
  let at = was.now();
  remux.encodeLoad = () => ({ active: 1, max: 1 });
  Object.defineProperty(config, "ffmpegAvailable", { value: true, configurable: true, writable: true });
  Date.now = () => at;
  t.after(() => { Date.now = was.now; remux.encodeLoad = was.encodeLoad; config.ffmpegAvailable = was.ffmpeg; });
  const encoding = h.CHECKS.find((c) => c[0] === "encoding")[3];
  let r;
  for (let round = 0; round <= 4; round++) { r = await encoding(); at += 3 * MIN; }
  assert.equal(r.status, "warn");
  assert.match(r.detail, /busy for 12 minutes/);
});

test("unfinished downloads: what is still being written belongs to somebody (another Aurora on this computer), what is not is cleared", async (t) => {
  const fs = require("fs");
  const path = require("path");
  const aria2 = require("../src/media/aria2");
  const was = { available: aria2.available, purge: aria2.purge };
  const purged = [];
  Object.assign(aria2, { available: () => true, purge: async (name) => { purged.push(name); } });
  const ids = ["a".repeat(40), "b".repeat(40)];
  t.after(() => { Object.assign(aria2, was); for (const id of ids) fs.rmSync(path.join(aria2.STAGING_ROOT, id), { recursive: true, force: true }); }); // (never the folder itself: a real server's lies there too)
  const old = new Date(Date.now() - 3 * 60 * MIN);
  const staged = (name, fileAt) => {
    const dir = path.join(aria2.STAGING_ROOT, name, "A Film (2020)");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "a.mkv"), "x");
    fs.utimesSync(path.join(dir, "a.mkv"), fileAt, fileAt);
    for (const d of [dir, path.dirname(dir)]) fs.utimesSync(d, old, old);
  };
  staged(ids[0], new Date());
  staged(ids[1], old);
  await h.CHECKS.find((c) => c[0] === "staging")[3]();
  assert.deepEqual(purged, [ids[1]]);
});

test("the app checks read the version out of an APK, never the whole file for its checksum: that stops everybody's film for a moment", async (t) => {
  const apkinfo = require("../src/lib/apkinfo");
  const was = apkinfo.read;
  const asked = [];
  apkinfo.read = (file, { hash = true } = {}) => { asked.push([require("path").basename(file), hash]); return { versionName: "1.0.0", versionCode: 1, sizeBytes: 1 }; };
  t.after(() => { apkinfo.read = was; });
  for (const id of ["tvapp", "phoneapp"]) h.context().forget(id);
  for (const id of ["tvapp", "phoneapp"]) await h.CHECKS.find((c) => c[0] === id)[3]();
  assert.deepEqual(asked, [["aurora-tv.apk", false], ["aurora-phone.apk", false]]);
});

test("a slow measurement that outlives its round is waited for, not begun again beside itself", async () => {
  let begun = 0;
  let finish;
  const walk = () => { begun++; return new Promise((r) => { finish = r; }); };
  const rounds = [h.slowly("test-slow", walk), h.slowly("test-slow", walk), h.slowly("test-slow", walk)];
  await new Promise((r) => setImmediate(r));
  assert.equal(begun, 1, "a cold disk read by three rounds at once is slower for all of them");
  finish("done");
  assert.deepEqual(await Promise.all(rounds), ["done", "done", "done"]);
  assert.equal(await h.slowly("test-slow", walk), "done");
  await assert.rejects(h.slowly("test-throws", async () => { throw new Error("no"); }), /no/);
  assert.equal(await h.slowly("test-throws", async () => "again"), "again", "one that failed is tried again");
});

test("temporary files: what the jit cache, the phone copies and the films made ready overnight may take anyway is no reason to warn", async (t) => {
  const fs = require("fs");
  const path = require("path");
  const config = require("../src/config");
  const GB = 1024 ** 3;
  const cache = fs.mkdtempSync(path.join(require("os").tmpdir(), "aurora-temp-"));
  const was = { dir: config.CACHE_DIR, jit: config.JIT_CACHE_GB };
  t.after(() => { config.CACHE_DIR = was.dir; config.JIT_CACHE_GB = was.jit; delete h.state.slow.temp; fs.rmSync(cache, { recursive: true, force: true }); });
  config.CACHE_DIR = cache;
  let size = {};
  for (const name of ["jit", "offline", "posters", "prepared"]) fs.mkdirSync(path.join(cache, name));
  t.mock.method(require("../src/lib/foldersize"), "sizes", async (dirs) => dirs.map((d) => (size[path.basename(d)] || 0) * GB));
  t.mock.method(require("../src/lib/disk"), "space", async () => ({ free: 2000 * GB, total: 4000 * GB, freePct: 50 }));
  const says = async (now) => { size = now; delete h.state.slow.temp; const r = await h.CHECKS.find((c) => c[0] === "temp")[3](); return [r.status, r.summary.split(" of ")[0]]; };
  assert.deepEqual(await says({ jit: 19, offline: 7, posters: 1 }), ["ok", "27.0 GB"], "both within their own limits (20 and 8 GB)");
  assert.deepEqual(await says({ jit: 45, posters: 1 }), ["warn", "46.0 GB"], "far beyond its own");
  assert.deepEqual(await says({ posters: 21 }), ["warn", "21.0 GB"]);
  config.JIT_CACHE_GB = 100;
  assert.deepEqual(await says({ jit: 90, posters: 1 }), ["ok", "91.0 GB"], "the owner gave it that much");
  config.JIT_CACHE_GB = was.jit;
  // films made ready overnight: a tenth of the free space, as it is set (2,000 GB free, so up to 200)
  assert.deepEqual(await says({ prepared: 150, posters: 1 }), ["ok", "151 GB"], "what it is allowed");
  assert.deepEqual(await says({ prepared: 260, posters: 1 }), ["warn", "261 GB"], "far beyond it");
  config.JIT_CACHE_GB = 100;
  require("../src/lib/disk").space.mock.mockImplementation(async () => ({ free: 30 * GB, total: 4000 * GB, freePct: 1 }));
  assert.equal((await says({ jit: 90, posters: 1 }))[0], "warn", "more than what is left on the disk");
});

test("temporary files: every folder's size and their sum, bounded, and the server's own thread asks for no file", async (t) => {
  const fs = require("fs");
  const path = require("path");
  const config = require("../src/config");
  const cache = fs.mkdtempSync(path.join(require("os").tmpdir(), "aurora-temp-"));
  const real = config.CACHE_DIR;
  const { stat } = fs.promises;
  t.after(() => { config.CACHE_DIR = real; fs.promises.stat = stat; delete h.state.slow.temp; fs.rmSync(cache, { recursive: true, force: true }); });
  config.CACHE_DIR = cache;
  for (const [f, kb] of [["posters/a.jpg", 30], ["posters/sub/b.jpg", 20], ["blur/c", 10], ["vtt/d", 5], ["not-in-a-folder.json", 900]]) {
    fs.mkdirSync(path.join(cache, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(cache, f), Buffer.alloc(kb * 1024));
  }
  const asked = [];
  fs.promises.stat = (p, ...a) => { if (String(p).startsWith(cache)) asked.push(p); return stat(p, ...a); };
  const [, , , check] = h.CHECKS.find((c) => c[0] === "temp");
  const r = await check();
  assert.equal(r.status, "ok");
  assert.equal(r.summary, "65.0 KB of temporary files (posters 50.0 KB, blur 10.0 KB, vtt 5.0 KB)");
  assert.deepEqual(asked, []);
  // the drive does not answer: said, and nothing made up
  delete h.state.slow.temp;
  t.mock.method(require("../src/lib/foldersize"), "sizes", async (dirs, o) => { assert.equal(o.limit, 40000); return null; });
  const none = await check();
  assert.equal(none.status, "warn");
  assert.match(none.summary, /does not answer/);
});
