// lib/health.js: the hysteresis / dedup rule (step) and each check's decision
// function, all with injected inputs — no disk is filled and nobody is paged.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const health = require("../src/lib/health");
const { step, freshState, thresholds, diskLevel, decideDisk, decideTools, decideDownloader, decideBackup, decideRestarts, decideProcess, applyResults, validPingUrl, DEFAULTS } = health._internals;

const GB = 1024 ** 3;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T = thresholds({});
const sp = (freeGb, totalGb) => ({ free: freeGb * GB, total: totalGb * GB, freePct: (freeGb / totalGb) * 100 });

// Feed a sequence of levels, one a minute, and collect what was said.
const play = (levels, opts = {}, start = 1e12) => {
  let state;
  const said = [];
  levels.forEach((level, i) => {
    const now = start + i * (opts.everyMs || MIN);
    const r = step(state, { level, message: `it is ${level}` }, now, opts);
    state = r.state;
    if (r.action) said.push(`${i}:${r.action.type}:${r.action.level}`);
  });
  return { said, state };
};

test("step: a problem must be seen twice before it is announced; one bad reading says nothing", () => {
  assert.deepEqual(play(["ok", "warn", "ok", "warn", "ok", "ok"]).said, []);
  assert.deepEqual(play(["ok", "warn", "warn", "warn", "warn"]).said, ["2:alert:warn"]);
  assert.deepEqual(play(["warn", "warn"]).said, ["1:alert:warn"]); // from a cold start too
  assert.deepEqual(play(["critical"], { confirm: 1 }).said, ["0:alert:critical"]);
  assert.deepEqual(play(["warn", "warn", "warn"], { confirm: 3 }).said, ["2:alert:warn"]);
});

test("step: it is said once, not every round — and again only after the repeat window", () => {
  const day = Array(60 * 13).fill("warn"); // 13 hours of minutes
  const { said } = play(day, { repeatMs: 12 * HOUR });
  assert.deepEqual(said, ["1:alert:warn", `${1 + 12 * 60}:reminder:warn`]);
  assert.equal(play(Array(600).fill("critical"), { repeatMs: 12 * HOUR }).said.length, 1);
});

test("step: recovery needs two clear rounds, is said once, and only if the problem was announced", () => {
  assert.deepEqual(play(["warn", "warn", "ok", "warn", "ok", "ok", "ok"]).said, ["1:alert:warn", "5:recovered:ok"]);
  // never announced (one bad reading) -> no "recovered" either
  assert.deepEqual(play(["warn", "ok", "ok", "ok"]).said, []);
  const { state } = play(["warn", "warn", "ok", "ok"]);
  assert.equal(state.level, "ok");
  assert.equal(state.alerted, false);
  assert.ok(state.lastRecoveredAt > 0);
});

test("step: a warning that turns critical is announced at once (after confirming); easing back to warn is not news", () => {
  assert.deepEqual(play(["warn", "warn", "critical", "critical", "critical"]).said, ["1:alert:warn", "3:alert:critical"]);
  assert.deepEqual(play(["critical", "critical", "warn", "warn", "critical", "critical"]).said, ["1:alert:critical"]);
  const { said, state } = play(["critical", "critical", "warn", "warn", "ok", "ok"]);
  assert.deepEqual(said, ["1:alert:critical", "5:recovered:ok"]);
  assert.equal(state.level, "ok");
});

test("step: a problem that flaps is announced once per window, however often it comes and goes", () => {
  const flap = [];
  for (let i = 0; i < 40; i++) flap.push("warn", "warn", "warn", "ok", "ok", "ok");
  const { said } = play(flap, { repeatMs: 12 * HOUR });
  assert.deepEqual(said, ["1:alert:warn", "4:recovered:ok"]); // the later rounds of the same flap stay quiet both ways
  // …but if it comes back WORSE inside the window, that is said
  const worse = play(["warn", "warn", "ok", "ok", "critical", "critical"], { repeatMs: 12 * HOUR });
  assert.deepEqual(worse.said, ["1:alert:warn", "3:recovered:ok", "5:alert:critical"]);
  // …and once the window has passed, a returning problem is announced afresh
  const later = play(["warn", "warn", "ok", "ok", "warn", "warn"], { repeatMs: 3 * MIN });
  assert.deepEqual(later.said, ["1:alert:warn", "3:recovered:ok", "5:alert:warn"]);
});

test("step: a problem that came back too soon to announce is still said if it outlasts the window", () => {
  const seq = ["warn", "warn", "ok", "ok", ...Array(20).fill("warn")];
  const { said } = play(seq, { repeatMs: 10 * MIN });
  assert.deepEqual(said, ["1:alert:warn", "3:recovered:ok", "11:alert:warn", "21:reminder:warn"]);
});

test("step: state survives a restart — an announced problem is not announced again on boot", () => {
  const first = play(["critical", "critical"]);
  const saved = JSON.parse(JSON.stringify(first.state)); // what data/health.json holds
  const r = step(saved, { level: "critical", message: "still" }, 1e12 + 30 * MIN, {});
  assert.equal(r.action, null);
  const r2 = step(JSON.parse(JSON.stringify(r.state)), { level: "critical", message: "still" }, 1e12 + 13 * HOUR, {});
  assert.equal(r2.action.type, "reminder");
  assert.deepEqual(step(undefined, { level: "ok" }, 1, {}).state.level, "ok");
  assert.equal(step(undefined, { level: "nonsense" }, 1, {}).state.level, "ok");
  assert.equal(freshState().level, "ok");
});

test("applyResults: each check keeps its own state; the recovered sentence comes from the check", () => {
  const states = {};
  const sent = [];
  const send = (r, a) => sent.push(`${r.id}:${a.type}:${a.message}`);
  const round = (now, a, b) => applyResults([
    { id: "a", name: "A", level: a, message: `a ${a}`, recovered: "a is fine again" },
    { id: "b", name: "B", level: b, message: `b ${b}`, confirm: 1, clearAfter: 1 },
  ], now, { states, repeatMs: 12 * HOUR, send });
  round(1e12, "warn", "critical");
  round(1e12 + MIN, "warn", "critical");
  round(1e12 + 2 * MIN, "ok", "ok");
  round(1e12 + 3 * MIN, "ok", "ok");
  assert.deepEqual(sent, ["b:alert:b critical", "a:alert:a warn", "b:recovered:B is fine again.", "a:recovered:a is fine again"]);
  assert.deepEqual(Object.keys(states).sort(), ["a", "b"]);
});

test("thresholds: config overrides the defaults; nonsense is ignored", () => {
  assert.deepEqual(thresholds(undefined), DEFAULTS);
  assert.deepEqual(thresholds(false), DEFAULTS);
  const t = thresholds({ diskWarnPercent: 15, diskWarnGb: "50", diskCriticalGb: -1, backupMaxAgeHours: "soon", unknown: 3, repeatHours: 0 });
  assert.equal(t.diskWarnPercent, 15);
  assert.equal(t.diskWarnGb, 50);
  assert.equal(t.diskCriticalGb, DEFAULTS.diskCriticalGb);
  assert.equal(t.backupMaxAgeHours, DEFAULTS.backupMaxAgeHours);
  assert.equal(t.repeatHours, 0);
  assert.equal("unknown" in t, false);
});

test("disk: warn under 10% or 20 GB, critical under 5% or 5 GB, unreachable is critical", () => {
  assert.equal(diskLevel(sp(500, 1000), T), "ok");
  assert.equal(diskLevel(sp(99, 1000), T), "warn"); // 9.9%, plenty of GB
  assert.equal(diskLevel(sp(19, 100), T), "warn"); // 19%, but under 20 GB
  assert.equal(diskLevel(sp(21, 100), T), "ok");
  assert.equal(diskLevel(sp(49, 1000), T), "critical"); // 4.9%
  assert.equal(diskLevel(sp(4.9, 50), T), "critical"); // 9.8% but under 5 GB
  assert.equal(diskLevel(sp(6, 50), T), "warn");
  assert.equal(diskLevel(null, T), "critical");
  assert.equal(diskLevel({ free: 300 * GB, total: 0, freePct: null }, T), "ok"); // no percentage known: GB alone decides
  const loose = thresholds({ diskWarnPercent: 0, diskWarnGb: 0, diskCriticalPercent: 0, diskCriticalGb: 0 });
  assert.equal(diskLevel(sp(0.1, 1000), loose), "ok"); // switched off by config
});

test("disk: a drive hovering at the line does not flip — leaving a level takes 10% more room", () => {
  assert.equal(diskLevel(sp(101, 1000), T, "ok"), "ok");
  assert.equal(diskLevel(sp(101, 1000), T, "warn"), "warn"); // 10.1%: not yet out
  assert.equal(diskLevel(sp(111, 1000), T, "warn"), "ok"); // 11.1%: out
  assert.equal(diskLevel(sp(51, 1000), T, "critical"), "critical"); // 5.1%: not yet out of critical
  assert.equal(diskLevel(sp(56, 1000), T, "critical"), "warn");
  // fed through step(): a week of wobbling around 10% is one message
  let state;
  let level = "ok";
  const said = [];
  for (let i = 0; i < 2000; i++) {
    // two low readings, then it wobbles either side of 10% for a day and more
    level = diskLevel(sp(i < 2 || i % 2 ? 99.5 : 100.5, 1000), T, state ? state.level : "ok");
    const r = step(state, { level, message: "m" }, 1e12 + i * MIN, { repeatMs: 1e15 });
    state = r.state;
    if (r.action) said.push(r.action.type);
  }
  assert.deepEqual(said, ["alert"]);
  assert.equal(state.level, "warn");
});

test("disk: the sentence names the drive's job, the numbers and what will happen", () => {
  const vols = [
    { id: "disk:E:\\Movies", roles: ["media"], dir: "E:\\Movies", space: sp(12, 400) },
    { id: "disk:C:\\aurora\\data", roles: ["data", "backups"], dir: "C:\\aurora\\data", space: sp(15, 1000) },
    { id: "disk:F:\\Shows", roles: ["media"], dir: "F:\\Shows", space: null },
    { id: "disk:G:\\ok", roles: ["media"], dir: "G:\\ok", space: sp(700, 1000) },
  ];
  const [media, data, gone, fine] = decideDisk(vols, T, {});
  assert.equal(media.level, "critical");
  assert.equal(media.message, "The media drive has 3% free (12 GB). Downloads will start failing.");
  assert.equal(data.level, "warn");
  assert.match(data.message, /^The drive holding Aurora's own data and the backups has 1\.5% free \(15 GB\)\. Free some space/);
  // a drive without the media library on it is judged in gigabytes only: 9% of a big system disk is not a problem
  assert.equal(decideDisk([{ id: "c", roles: ["data", "backups"], dir: "C:\\d", space: sp(90, 1000) }], T, {})[0].level, "ok");
  assert.equal(decideDisk([{ id: "c", roles: ["data", "media"], dir: "C:\\d", space: sp(90, 1000) }], T, {})[0].level, "warn");
  assert.equal(decideDisk([{ id: "c", roles: ["data"], dir: "C:\\d", space: sp(4, 1000) }], T, {})[0].level, "critical");
  assert.equal(diskLevel(sp(90, 1000), T, "ok", { byPercent: false }), "ok");
  assert.equal(gone.level, "critical");
  assert.match(gone.message, /cannot be reached \(F:\\Shows\)/);
  assert.match(gone.recovered, /reachable again/);
  assert.equal(fine.level, "ok");
  assert.match(media.recovered, /has room again/);
  assert.deepEqual([media.id, data.id], ["disk:E:\\Movies", "disk:C:\\aurora\\data"]); // stable ids
  // the level it was at is honoured per volume
  assert.equal(decideDisk([{ id: "x", roles: ["media"], dir: "/d", space: sp(105, 1000) }], T, { x: "warn" })[0].level, "warn");
  assert.equal(decideDisk([{ id: "x", roles: ["media"], dir: "/d", space: sp(105, 1000) }], T, {})[0].level, "ok");
  assert.match(decideDisk([{ id: "x", roles: ["backups"], dir: "/b", space: sp(1, 1000) }], T, {})[0].message, /Backups will start failing/);
});

test("tools: missing is a warning, installed-but-broken is critical", () => {
  assert.equal(decideTools({ ffmpegPath: "/usr/bin/ffmpeg", ffprobePath: "/usr/bin/ffprobe", ffmpegRuns: true, ffprobeRuns: true }).level, "ok");
  assert.equal(decideTools({ ffmpegPath: "/usr/bin/ffmpeg", ffprobePath: "/usr/bin/ffprobe", ffmpegRuns: null, ffprobeRuns: null }).level, "ok"); // not tried yet
  const none = decideTools({ ffmpegPath: null, ffprobePath: null });
  assert.equal(none.level, "warn");
  assert.match(none.message, /^ffmpeg and ffprobe are not installed/);
  const one = decideTools({ ffmpegPath: "/x/ffmpeg", ffprobePath: null, ffmpegRuns: true });
  assert.match(one.message, /^ffprobe is not installed/);
  const broken = decideTools({ ffmpegPath: "/x/ffmpeg", ffprobePath: "/x/ffprobe", ffmpegRuns: false, ffprobeRuns: true });
  assert.equal(broken.level, "critical");
  assert.match(broken.message, /^ffmpeg is installed but will not start/);
  assert.equal(broken.id, "tools");
});

test("downloader: only a problem when downloads are actually waiting", () => {
  assert.equal(decideDownloader({ available: true, running: false, waiting: 0 }).level, "ok"); // idle engine is normal
  assert.equal(decideDownloader({ available: false, running: false, waiting: 0 }).level, "ok");
  assert.equal(decideDownloader({ available: true, running: true, answering: true, waiting: 2 }).level, "ok");
  const notInstalled = decideDownloader({ available: false, running: false, waiting: 1 });
  assert.equal(notInstalled.level, "warn");
  assert.match(notInstalled.message, /^1 download is waiting, but the download engine \(aria2\) is not installed/);
  const dead = decideDownloader({ available: true, running: false, waiting: 3 });
  assert.equal(dead.level, "critical");
  assert.match(dead.message, /has stopped and 3 downloads are waiting/);
  const deaf = decideDownloader({ available: true, running: true, answering: false, waiting: 1 });
  assert.equal(deaf.level, "critical");
  assert.match(deaf.message, /not responding/);
  assert.equal(decideDownloader({ available: true, running: true, answering: null, waiting: 1 }).level, "ok"); // not asked
});

test("backup freshness: 48 hours is the line; a new install gets 48 hours of grace; off is off", () => {
  const now = 1e12;
  const ok = decideBackup({ enabled: true, newestAt: now - 20 * HOUR, firstSeenAt: now - 900 * HOUR }, now, T);
  assert.equal(ok.level, "ok");
  assert.equal(decideBackup({ enabled: true, newestAt: now - 47 * HOUR }, now, T).level, "ok");
  const stale = decideBackup({ enabled: true, newestAt: now - 50 * HOUR, lastError: "ENOSPC" }, now, T);
  assert.equal(stale.level, "warn");
  assert.match(stale.message, /no working backup for 50 hours .*The last attempt said: ENOSPC\./);
  const dead = decideBackup({ enabled: true, newestAt: now - 8 * 24 * HOUR }, now, T);
  assert.equal(dead.level, "critical");
  assert.match(dead.message, /8 days old/);
  assert.equal(decideBackup({ enabled: true, newestAt: null, firstSeenAt: now - 2 * HOUR }, now, T).level, "ok"); // first one pending
  assert.equal(decideBackup({ enabled: true, newestAt: null }, now, T).level, "ok"); // no firstSeen yet: grace
  const never = decideBackup({ enabled: true, newestAt: null, firstSeenAt: now - 60 * HOUR }, now, T);
  assert.equal(never.level, "critical");
  assert.match(never.message, /no working backup at all/);
  assert.equal(decideBackup({ enabled: false, newestAt: null, firstSeenAt: 1 }, now, T).level, "ok");
  assert.equal(decideBackup({ enabled: true, newestAt: now - 30 * HOUR }, now, thresholds({ backupMaxAgeHours: 24 })).level, "warn");
});

test("after a weekend off or asleep the old backup is no alarm: the day's is made first — and is one if it is not", async (t) => {
  const config = require("../src/config");
  const backup = require("../src/lib/backup");
  const live = health._internals.live;
  const was = { store: live.store, latest: new Map(live.latest), lastRunAt: live.lastRunAt, backAt: live.backAt, backup: live.backup, on: config.BACKUPS };
  let now = 1.8e12;
  let newest = now - 60 * HOUR;
  t.mock.method(Date, "now", () => now);
  t.mock.method(backup, "newestVerifiedAt", async () => newest);
  t.after(() => {
    Object.assign(live, { store: was.store, lastRunAt: was.lastRunAt, backAt: was.backAt, backup: was.backup });
    live.latest.clear();
    for (const [k, v] of was.latest) live.latest.set(k, v);
    config.BACKUPS = was.on;
  });
  config.BACKUPS = true;
  Object.assign(live, { lastRunAt: 0, backAt: 0, backup: { at: 0, newestAt: null } });
  live.store = { data: { firstSeenAt: 1, boots: [], checks: {}, events: [] }, save() {}, flush() {} };
  const said = () => live.store.data.events.filter((e) => e.id === "backup-stale").map((e) => e.type);
  const minutes = async (n) => { for (let i = 0; i < n; i++) { now += MIN; await health.run(); } };
  await minutes(8); // switched on
  assert.deepEqual(said(), []);
  newest = now;
  await minutes(12); // the daily round made one
  assert.equal(live.store.data.checks["backup-stale"].level, "ok");
  now += 60 * HOUR; // it slept
  await minutes(80);
  assert.deepEqual(said(), []);
  await minutes(20); // …and still there is none
  assert.deepEqual(said(), ["alert"]);
  // one that failed is said at once
  assert.equal(decideBackup({ enabled: true, newestAt: now - 60 * HOUR, backAt: now - MIN, lastError: "ENOSPC" }, now, T).level, "warn");
});

test("restarts: three boots in ten minutes is a crash loop; older boots do not count", () => {
  const now = 1e12;
  assert.equal(decideRestarts({ boots: [now], crashes: 0 }, now, T).level, "ok");
  assert.equal(decideRestarts({ boots: [now - 9 * MIN, now], crashes: 0 }, now, T).level, "ok");
  const loop = decideRestarts({ boots: [now - 9 * MIN, now - 4 * MIN, now], crashes: 0 }, now, T);
  assert.equal(loop.level, "critical");
  assert.match(loop.message, /^Aurora has started 3 times in the last 10 minutes/);
  assert.equal(decideRestarts({ boots: [now - 3 * HOUR, now - 2 * HOUR, now - 11 * MIN, now], crashes: 0 }, now, T).level, "ok");
  assert.equal(decideRestarts({ boots: [now - 9 * MIN, now - 4 * MIN, now], crashes: 0 }, now + 7 * MIN, T).level, "ok"); // it stayed up: clears
  assert.equal(decideRestarts({ boots: [now + HOUR, now + 2 * HOUR, now + 3 * HOUR], crashes: 0 }, now, T).level, "ok"); // clock went back
  assert.equal(decideRestarts({ boots: undefined, crashes: 4 }, now, T).level, "ok");
  const errs = decideRestarts({ boots: [now - HOUR], crashes: 5 }, now, T);
  assert.equal(errs.level, "warn");
  assert.match(errs.message, /5 unexpected errors in the last 15 minutes/);
  assert.equal(decideRestarts({ boots: [now - MIN, now], crashes: 0 }, now, thresholds({ bootLoopCount: 2 })).level, "critical");
});

test("process: reads the watchdog's numbers and events, measures nothing", () => {
  const now = 1e12;
  const th = { softRss: 1000 * 1048576, hardRss: 1300 * 1048576, softLagMs: 1500, hardLagMs: 6000 };
  const w = (rssMb, lagMs, events = []) => ({ now: { rss: rssMb * 1048576, lagMs }, thresholds: th, events });
  assert.equal(decideProcess(w(200, 3), now).level, "ok");
  assert.equal(decideProcess(w(1100, 2000), now).level, "ok"); // soft: the watchdog's own business
  assert.equal(decideProcess(w(1400, 3), now).level, "warn");
  assert.equal(decideProcess(w(200, 7000), now).level, "warn");
  const loop = decideProcess(w(200, 3, [{ at: now - 5 * MIN, kind: "restart loop suspected" }]), now);
  assert.equal(loop.level, "critical");
  const noPm2 = decideProcess(w(200, 3, [{ at: now - 5 * MIN, kind: "hard heal skipped" }]), now);
  assert.equal(noPm2.level, "critical");
  assert.match(noPm2.message, /nothing supervises it/);
  assert.equal(decideProcess(w(200, 3, [{ at: now - 45 * MIN, kind: "restart loop suspected" }]), now).level, "ok"); // old news
  assert.equal(decideProcess(w(200, 3, [{ at: now - MIN, kind: "soft heal" }]), now).level, "ok");
  assert.equal(decideProcess(null, now).level, "ok");
});

test("raise / clear (how backup.js reports a failed snapshot): said once, cleared once, no nagging", () => {
  const live = health._internals.live;
  const sent = [];
  live.deliver = (check, action) => sent.push(`${check.id}:${action.type}:${action.level}`);
  const before = JSON.stringify(live.mem);
  try {
    assert.equal(live.started, false); // nothing here ever starts the real thing
    health.clear("t-backup", "fine"); // clearing what was never raised says nothing
    health.raise("t-backup", "critical", "The backup could not be made.", "Backups");
    health.raise("t-backup", "critical", "The backup could not be made."); // the hourly retry failing again
    health.raise("t-backup", "critical", "The backup could not be made.");
    health.clear("t-backup", "Backups are working again.");
    health.clear("t-backup", "Backups are working again.");
    assert.deepEqual(sent, ["t-backup:alert:critical", "t-backup:recovered:ok"]);
    const st = health.status();
    const row = st.checks.find((c) => c.id === "t-backup");
    assert.equal(row.level, "ok");
    assert.equal(row.name, "Backups");
    assert.ok(row.lastAlertAt && row.lastRecoveredAt);
    assert.equal(st.events[0].type, "recovered"); // newest first
    assert.equal(st.delivery.webPush, false);
    assert.equal(typeof st.delivery.warning === "string" || st.delivery.warning === null, true);
    assert.equal(st.delivery.channels.length === 0, st.delivery.warning !== null); // no channel -> says so
    assert.equal(st.healthz, "/healthz");
  } finally {
    live.deliver = null;
    Object.assign(live.mem, JSON.parse(before));
    live.latest.delete("t-backup");
  }
});

test("/healthz answers ok, uptime, version and how the event loop is doing — and nothing else", () => {
  let body = null;
  const headers = {};
  health.healthz({}, { setHeader: (k, v) => { headers[k] = v; }, json: (b) => { body = b; } });
  assert.deepEqual(Object.keys(body).sort(), ["loop", "ok", "uptime", "version"]);
  assert.equal(body.ok, true);
  assert.equal(Number.isInteger(body.uptime), true);
  assert.equal(body.version, require("../package.json").version);
  // what the keeper judges a hang by: milliseconds, no names, no paths
  assert.deepEqual(Object.keys(body.loop).sort(), ["maxMs", "meanMs", "p99Ms", "windowMs"]);
  for (const v of Object.values(body.loop)) assert.equal(typeof v, "number");
  assert.equal(headers["Cache-Control"], "no-store");
});

test("/healthz while the server is stopping: 503 { stopping }, which the keeper does not count as a hang", () => {
  const shutdown = require("../src/lib/shutdown");
  shutdown._internals.state.stopping = true;
  try {
    let body = null;
    let code = 200;
    const res = { setHeader() {}, status(c) { code = c; return res; }, json(b) { body = b; } };
    health.healthz({}, res);
    assert.equal(code, 503);
    assert.equal(body.stopping, true);
    assert.equal(require("../src/lib/keeper").probeVerdict({ status: code, body }).ok, true);
  } finally {
    shutdown._internals._reset();
  }
});

test("looplag: a blocked loop shows up in the window, and the window rolls", async () => {
  const lag = require("../src/lib/looplag");
  lag.start();
  try {
    await new Promise((r) => setTimeout(r, 60));
    const t0 = Date.now();
    while (Date.now() - t0 < 250) {} // block the loop for a quarter second
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(lag.read().maxMs >= 150, `saw the block (${lag.read().maxMs} ms)`);
    lag._roll();
    assert.ok(lag.read().maxMs >= 150, "the finished window keeps it");
    await new Promise((r) => setTimeout(r, 60));
    lag._roll();
    assert.ok(lag.read().maxMs < 150, "and the next window forgets it");
  } finally {
    lag.stop();
  }
});

test("looplag: a loop held again and again, free for a moment in between, is not a quiet one", async () => {
  const lag = require("../src/lib/looplag");
  const hold = () => { const t0 = Date.now(); while (Date.now() - t0 < 400) {} };
  const turn = () => new Promise((r) => setImmediate(r));
  lag.start();
  try {
    await new Promise((r) => setTimeout(r, 60));
    lag._roll();
    for (let i = 0; i < 4; i++) {
      hold();
      await turn();
      // (its only samples are its stalls: the shortest is not the machine's clock)
      assert.ok(lag.read().maxMs >= 250, `held ${i + 1} times, reads ${lag.read().maxMs} ms`);
      if (i) lag._roll(); // …and with one turn in a whole window there is no sample at all
    }
    assert.ok(lag.read().maxMs >= 250, "the finished window keeps it");
  } finally {
    lag.stop();
  }
});

test("the ping URL must be http(s); requiring the module starts no timers", () => {
  assert.equal(validPingUrl("https://hc-ping.com/abc"), true);
  assert.equal(validPingUrl("http://10.0.0.5:8000/ping/abc"), true);
  for (const bad of ["", "hc-ping.com/abc", "file:///etc/passwd", "javascript:alert(1)", null]) assert.equal(validPingUrl(bad), false, String(bad));
  const live = health._internals.live;
  assert.equal(live.timer, null);
  assert.equal(live.pingTimer, null);
  assert.equal(live.store, null); // data/health.json is only opened by start()
});

// ---------- a round against stand-ins for the machine ----------
// A round of health.run() with `over` laid over the config, network drives as `drives` says ({ id: { answering, space } })
// and the backups as `backups` says; what is stored and what was said stay in `w`.
const round = async (w, { over = {}, drives = {}, backups = {} } = {}) => {
  const config = require("../src/config");
  const D = require("../src/lib/drives");
  const B = require("../src/lib/backup");
  const live = health._internals.live;
  w.store = w.store || { data: { firstSeenAt: 1, boots: [], checks: {}, events: [] }, save() {}, flush() {} };
  w.said = w.said || [];
  const was = { config: {}, D: { ...D }, B: { ...B }, live: { ...live }, latest: new Map(live.latest) };
  for (const k of Object.keys(over)) { was.config[k] = config[k]; config[k] = over[k]; }
  const on = (p) => { const id = Object.keys(drives).find((d) => p === d || p.startsWith(d + path.sep)); return id ? { id, ...drives[id] } : null; };
  D.onPath = (p) => { const d = on(p); return d ? { drive: { id: d.id }, network: true, answering: d.answering !== false, state: {} } : null; };
  D.spaceOf = (p) => { const d = on(p); return d ? (d.answering === false ? null : d.space || sp(500, 1000)) : undefined; };
  Object.assign(B, backups);
  live.store = w.store;
  live.deliver = (c, a) => w.said.push(`${c.id} ${a.type} ${a.level}`);
  live.backup = w.backup || { at: 0, newestAt: null };
  try {
    await health.run();
  } finally {
    w.backup = live.backup;
    Object.assign(config, was.config);
    Object.assign(D, was.D);
    Object.assign(B, was.B);
    Object.assign(live, { store: was.live.store, deliver: was.live.deliver, backup: was.live.backup, lastRunAt: was.live.lastRunAt });
    live.latest.clear();
    for (const [k, v] of was.latest) live.latest.set(k, v);
  }
};
const NAS = path.resolve("/mnt/nas");

test("a round never holds the event loop with a question to a network place, nor for the backup folder", async () => {
  const asked = [];
  const real = { existsSync: fs.existsSync, statSync: fs.statSync };
  for (const k of Object.keys(real)) fs[k] = (p, ...a) => { asked.push(String(p)); return real[k](p, ...a); };
  try {
    const over = { BACKUPS: true, BACKUP_DIR: path.join(NAS, "aurora", "backups"), BACKUP_MIRROR_DIR: path.join(NAS, "second") };
    await round({}, { over, drives: { [NAS]: {} }, backups: { newestVerifiedAt: async () => Date.now() } });
    await round({}, { over, backups: { newestVerifiedAt: async () => Date.now(), locations: () => ({ offDisk: true }) } }); // (not known to be one)
  } finally { Object.assign(fs, real); }
  assert.deepEqual(asked.filter((p) => p.startsWith(NAS)), []);
});

test("a backup folder that is away for a while (the NAS restarts) is not an empty one", async () => {
  for (const drives of [{ [NAS]: { answering: false } }, {}]) { // known to be a network drive, or just gone (unplugged, a \\\\nas\\share)
    const w = {};
    const over = { BACKUPS: true, BACKUP_DIR: path.join(NAS, "aurora"), BACKUP_MIRROR_DIR: null };
    const D = require("../src/lib/disk");
    const space = D.space;
    try {
      await round(w, { over, drives: { [NAS]: {} }, backups: { newestVerifiedAt: async () => Date.now() - 5 * HOUR } });
      D.space = async (dir) => (dir.startsWith(NAS) || NAS.startsWith(dir) ? null : space(dir)); // (nor what is above it)
      for (let i = 0; i < 3; i++) {
        w.backup.at -= 6 * MIN; // (looked at every five minutes)
        await round(w, { over, drives, backups: { newestVerifiedAt: async () => null } });
      }
      w.backup = null; // …nor when the server starts again before the NAS does (a power cut)
      for (let i = 0; i < 3; i++) await round(w, { over, drives, backups: { newestVerifiedAt: async () => null } });
    } finally { D.space = space; }
    assert.equal(w.store.data.checks["backup-stale"].level, "ok", w.store.data.checks["backup-stale"].message);
    assert.deepEqual(w.said.filter((x) => x.startsWith("backup-stale")), []);
  }
});

test("a full network drive that goes away and comes back is not told a second time", async () => {
  const w = {};
  const over = { BACKUPS: false, LIBRARIES: { movies: [path.join(NAS, "Movies")], shows: [] } };
  const low = { drives: { [NAS]: { space: sp(30, 1000) } }, over };
  const disk = () => w.said.filter((x) => x.startsWith(`disk:${NAS}`));
  await round(w, low);
  await round(w, low);
  assert.equal(disk().length, 1, "said once");
  for (let i = 0; i < 2; i++) await round(w, { over, drives: { [NAS]: { answering: false } } });
  for (let i = 0; i < 3; i++) await round(w, low);
  assert.equal(disk().length, 1, "still as full as it was: nothing new to say");
  // …and one taken out of config.json is forgotten
  await round(w, { over: { ...over, LIBRARIES: { movies: [], shows: [] } } });
  assert.deepEqual(Object.keys(w.store.data.checks).filter((id) => id.startsWith(`disk:${NAS}`)), []);
});

test("one drive that is unplugged is told once, whatever is on it, and so is its return", async () => {
  const usb = path.resolve(process.platform === "win32" ? "Q:\\" : "/mnt/usb"); // (neither exists here)
  const [movies, shows] = [path.join(usb, "Movies"), path.join(usb, "Series")];
  const D = require("../src/lib/disk");
  const space = D.space;
  let there = true;
  D.space = async (dir) => (dir.startsWith(usb) ? (there ? sp(105, 1000) : null) : usb.startsWith(dir) ? null : space(dir));
  const w = {};
  const said = [];
  const go = async (n) => {
    for (let i = 0; i < n; i++) await round(w, { over: { BACKUPS: false, LIBRARIES: { movies: [movies], shows: [shows] } } });
    said.push(...w.store.data.events.splice(0).filter((e) => /disk:/.test(e.id) && e.id.includes(usb)).map((e) => `${e.type}: ${e.message}`));
  };
  try {
    await go(2);
    there = false;
    await go(3);
    there = true;
    await go(3);
  } finally { D.space = space; }
  assert.deepEqual(said, [
    `alert: The media drive cannot be reached (${movies}, ${shows}) — it may be unplugged, asleep or offline. Nothing on it can be played until it is back.`,
    `recovered: The media drive (${movies}, ${shows}) is reachable again.`,
  ]);
});

test("a check that never answers (a mount that hangs) is left behind; the others go on being asked", { timeout: 30000 }, async () => {
  const live = health._internals.live;
  const patience = live.patienceMs;
  live.patienceMs = 200;
  const w = {};
  let asked = 0;
  let answer;
  const backups = { newestVerifiedAt: () => { asked++; return new Promise((r) => { answer = r; }); } };
  const media = path.resolve("/no/such/folder");
  const over = { BACKUPS: true, LIBRARIES: { movies: [media], shows: [] } };
  try {
    const three = (async () => { for (let i = 0; i < 3; i++) await round(w, { over, backups }); return "came back"; })();
    let t;
    assert.equal(await Promise.race([three, new Promise((r) => { t = setTimeout(() => r("still waiting"), 15000); })]), "came back");
    clearTimeout(t);
    assert.ok(w.said.includes(`disk:${media} alert critical`), "the drive that is gone is told");
    assert.equal(asked, 1, "no second question behind the first");
    answer(Date.now());
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(live.out.size, 0, "answered late: asked again from now on");
  } finally {
    live.patienceMs = patience;
    live.running = false;
  }
});

test("three restarts somebody asked for are no crash loop; three crashes are", async () => {
  const shutdown = require("../src/lib/shutdown");
  const { EXIT } = require("../src/lib/supervisor");
  const live = health._internals.live;
  const was = { store: live.store, deliver: live.deliver, latest: new Map(live.latest) };
  const said = [];
  live.deliver = (c, a) => said.push(`${c.id} ${a.type}`);
  // the server starts, and ends: { reason, code } of a clean stop, or a crash (nothing runs)
  const life = async (end) => {
    shutdown._internals._reset();
    live.store = null;
    await new Promise((r) => setTimeout(r, 5)); // (two starts are never in the same millisecond)
    health.start();
    health.stop();
    if (end) for (const h of shutdown._internals.state.hooks) await h.fn(end);
    live.store.flush();
  };
  try {
    await life({ reason: "restart from the admin page", code: EXIT.RESTART });
    await life({ reason: "the keeper asked (asked to restart (keeper.js --restart))", code: 0 });
    await life({ reason: "restart from the admin page", code: EXIT.RESTART });
    assert.equal(live.store.data.boots.length, 3, "every start is still written down");
    await life(null); // this one was asked for; the next ones were not
    assert.deepEqual(said, []);
    await life(null);
    await life(null);
    assert.deepEqual(said, ["restarts alert"]);
  } finally {
    shutdown._internals._reset();
    live.store = was.store;
    live.deliver = was.deliver;
    live.latest.clear();
    for (const [k, v] of was.latest) live.latest.set(k, v);
  }
});

test("a trouble with backups that config.json no longer asks for is over", async () => {
  const ids = ["backup-mirror", "backup-failed", "backup-drill"];
  const backups = { newestVerifiedAt: async () => Date.now() };
  const left = async (over) => {
    const w = { store: { data: { firstSeenAt: 1, boots: [], events: [], checks: Object.fromEntries(ids.map((id) => [id, { ...freshState(), level: "critical", alerted: true, alertedLevel: "critical", message: "x" }])) }, save() {}, flush() {} } };
    await round(w, { over, backups });
    return ids.filter((id) => w.store.data.checks[id]);
  };
  assert.deepEqual(await left({ BACKUPS: true, BACKUP_MIRROR_DIR: path.join(os.tmpdir(), "second") }), ids, "asked for: they stay until a backup says otherwise");
  assert.deepEqual(await left({ BACKUPS: true, BACKUP_MIRROR_DIR: null }), ["backup-failed", "backup-drill"]);
  assert.deepEqual(await left({ BACKUPS: false, BACKUP_MIRROR_DIR: null }), []);
});

test("\"health\": false: nothing is sent to a phone, and nothing from before stays on the admin page", () => {
  const config = require("../src/config");
  const notify = require("../src/lib/notify");
  const live = health._internals.live;
  const was = { HEALTH: config.HEALTH, send: notify.send, live: { ...live }, latest: new Map(live.latest), warn: console.error };
  const sent = [];
  notify.send = (title) => sent.push(title);
  console.error = () => {};
  live.deliver = null;
  live.started = true;
  live.latest.clear();
  live.store = { data: { firstSeenAt: 1, boots: [], events: [], checks: { "disk:/mnt/old": { ...freshState(), level: "critical", message: "x" } } }, save() {}, flush() {} };
  try {
    config.HEALTH = false;
    health.raise("backup-failed", "critical", "The backup failed.");
    assert.deepEqual(sent, []);
    assert.deepEqual(health.status().checks.map((c) => c.id), ["backup-failed"], "the admin still sees what went wrong since the start");
    config.HEALTH = {};
    health.raise("backup-drill", "critical", "A test restore failed.");
    assert.deepEqual(sent, ["Aurora: URGENT"]);
    assert.deepEqual(health.status().checks.map((c) => c.id).sort(), ["backup-drill", "backup-failed", "disk:/mnt/old"]);
  } finally {
    config.HEALTH = was.HEALTH;
    notify.send = was.send;
    console.error = was.warn;
    Object.assign(live, was.live);
    live.latest.clear();
    for (const [k, v] of was.latest) live.latest.set(k, v);
  }
});

// ---------- a round that changes nothing writes nothing ----------
test("run(): health.json is saved when a round changed what is stored, and only then", async () => {
  const live = health._internals.live;
  const before = { store: live.store, deliver: live.deliver, latest: new Map(live.latest), lastRunAt: live.lastRunAt };
  let saves = 0;
  live.store = { data: { firstSeenAt: 1, boots: [], checks: {}, events: [] }, save() { saves++; }, flush() { saves++; } };
  live.deliver = () => {}; // nobody is messaged from a test
  try {
    // every round: a save if and only if the stored record moved
    // (the first rounds settle what this machine's disks and tools look like)
    let settled = 0;
    for (let i = 0; i < 8; i++) {
      const was = JSON.stringify(live.store.data);
      saves = 0;
      await health.run();
      const changed = JSON.stringify(live.store.data) !== was;
      assert.equal(saves > 0, changed, `round ${i + 1}: ${changed ? "changed, so saved" : "unchanged, so not saved"}`);
      if (!changed) settled++;
    }
    assert.ok(settled >= 2, "a machine in a steady state has rounds that change nothing");
    // …and a round that does change something is still saved: a check that was
    // "critical" on file and is fine now starts counting its way back to ok
    for (const id of Object.keys(live.store.data.checks)) {
      if (live.store.data.checks[id].level === "ok") { live.store.data.checks[id] = { ...live.store.data.checks[id], level: "critical", since: 1, message: "made up", alerted: true, alertedLevel: "critical" }; break; }
    }
    saves = 0;
    const was = JSON.stringify(live.store.data);
    await health.run();
    assert.notEqual(JSON.stringify(live.store.data), was);
    assert.ok(saves > 0, "the change reached the disk");
  } finally {
    live.store = before.store;
    live.deliver = before.deliver;
    live.latest.clear();
    for (const [k, v] of before.latest) live.latest.set(k, v);
    live.lastRunAt = before.lastRunAt;
  }
});
