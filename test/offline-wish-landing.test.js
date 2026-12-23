// "Save it to this device too" end to end on the server, with REAL files:
// a wish made over HTTP (the profile routes) for a film and a whole season
// that are not in the library yet; the downloads land through the real
// downloads.js (the engine is an in-memory fake, the "torrent" files are
// short videos made by ffmpeg — the test/dl-landing.test.js rig); the wish
// turns ready, the device copy is prepared on the server with real ffmpeg (an
// MKV's Original is a repackaging), the profile's sockets are told and the
// ONE browser that asked gets its push — recorded, never sent. A cancelled
// download fails its wish. Nothing here touches the network.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");
const until = require("./support/until");

let S;
let downloads, D, config, wishes, offline, push, profiles;
let engine, base;
let T = Date.now();
const sent = []; // what the sockets were told
const pushes = []; // what web push would have carried

const HASH = (c) => String(c).repeat(40).slice(0, 40);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const FFMPEG = (() => {
  try {
    const r = spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf-8" });
    return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
  } catch { return null; }
})();
// A real, short video: H.264 + AC-3 in MKV (Original = a repackaging) or H.264 + AAC in MP4 (served as it is); "dub": Japanese, then English.
const makeVideo = (file, kind) => {
  const mkv = kind !== "mp4";
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...(kind === "dub" ? ["-map", "0:v", "-map", "1:a", "-map", "1:a", "-metadata:s:a:0", "language=jpn", "-metadata:s:a:1", "language=eng"] : []), ...(mkv ? ["-c:a", "ac3", "-b:a", "96k"] : ["-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart"]), "-shortest", file];
  const r = spawnSync(FFMPEG, args, { encoding: "utf-8", windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
};

before(async () => {
  const H = home();
  const shows = H.shows;
  S = H.S;
  config = S("config");
  downloads = S("media/downloads");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3, keepBytes: true });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null;
  D.seams.clock = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async () => { throw new Error("no second sources in this test"); };
  offline = S("media/offline");
  push = S("lib/push");
  push._internals.store.save = () => {};
  profiles = S("profiles");
  profiles._internals.store.data.profiles.push({ id: "p-wish", name: "Wisher", avatar: "🦊", color: "#fff" });
  wishes = S("media/offlinewish");
  // the real wiring, with the two ways out recorded instead of used
  const real = wishes._internals.realDeps();
  wishes._internals.setDeps({
    ...real,
    broadcast: (profileId, msg) => sent.push({ profileId, msg }),
    push: (profileId, key, msg) => { pushes.push({ profileId, key, msg }); return push.sendToKey(profileId, key, msg); },
  });
  // the routes, as the server mounts them
  base = await H.listen("routes/profiles", "routes/api");
});

const call = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const DEV = "web-wishlanding01";
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
const start = async (fields) => {
  const r = downloads.create(fields);
  assert.ok(r.job && !r.error && !r.alreadyAvailable, JSON.stringify(r));
  await flush();
  assert.ok(D.active.has(r.job.id), "the job is running");
  return r.job.id;
};
const land = async (hash, id) => {
  engine.finish(hash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(id).status), "the copy into the library");
  assert.equal(jobOf(id).status, "done", jobOf(id).error || "");
};
const mine = async () => (await call("GET", `/api/profiles/p-wish/offline-wishes?device=${DEV}`)).body.wishes;

test("the routes: add (checked), list per device, an unknown profile is refused, wish-options lays out the sizes before the file exists", { skip: !FFMPEG && "no ffmpeg" }, async () => {
  assert.equal((await call("POST", "/api/profiles/p-wish/offline-wishes", { deviceId: "bad", type: "movie", imdbId: "tt7700001", quality: "720" })).status, 400);
  assert.equal((await call("GET", "/api/profiles/nobody/offline-wishes")).status, 404);
  const opts = (await call("GET", "/api/offline/wish-options?type=movie&imdbId=tt7700001&duration=5400")).body;
  assert.deepEqual(opts.options.map((o) => o.quality), ["original", "1080", "720", "480"]);
  assert.ok(opts.options.every((o) => o.estimated));
  assert.ok(opts.options.find((o) => o.quality === "720").sizeBytes > 1e9, "a 90-minute film at 720p is over a gigabyte");
  const noDur = (await call("GET", "/api/offline/wish-options?type=movie&imdbId=tt7700001")).body;
  assert.match(noDur.options.find((o) => o.quality === "720").note, /GB an hour/);
});

test("a film: wish while it downloads → it lands → ready, the copy repackaged on the server, the socket told, ONE push", { skip: !FFMPEG && "no ffmpeg" }, async () => {
  const H = HASH("f");
  const size = fs.statSync(engine.define(H, { ext: ".mkv", make: (p) => makeVideo(p, "mkv") })).size;
  const id = await start({ infoHash: H, fileIdx: 0, type: "movie", imdbId: "tt7700002", title: "Wish Film", year: 2020, quality: "1080p", sizeBytes: size, profile: "p-wish" });
  // the browser has push on: its subscription, and its key in the wish
  const EP = "https://fcm.googleapis.com/fcm/send/wish-landing-browser";
  push.subscribe("p-wish", EP, "ua");
  const key = push._internals.keyOf(EP);
  const opts = (await call("GET", "/api/offline/wish-options?type=movie&imdbId=tt7700002&duration=3")).body;
  assert.equal(opts.download.id, id, "the sheet knows the download");
  assert.equal(opts.options[0].sizeBytes, size, "Original is the download's size");
  const made = await call("POST", "/api/profiles/p-wish/offline-wishes", { deviceId: DEV, deviceName: "Test phone", type: "movie", imdbId: "tt7700002", jobId: id, title: "Wish Film", quality: "original", pushKey: key });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.wish.state, "waiting");
  assert.equal((await mine()).length, 1);
  assert.equal((await call("GET", "/api/profiles/p-wish/offline-wishes?device=web-someotherdevice")).body.wishes.length, 0);

  await land(H, id);
  // indexed, then probed: the wish turns ready by itself
  await until(async () => (await mine())[0].state === "ready", "the wish to be ready");
  const w = (await mine())[0];
  assert.ok(w.libraryId);
  assert.equal(w.readyQuality, "original");
  // the copy: an MKV with AC-3 — Original is a repackaging, made with real ffmpeg
  await until(() => offline.status(w.libraryId, "original").state === "ready", "the repackaged copy", 120000);
  const st = offline.status(w.libraryId, "original");
  assert.match(st.url, /^\/offline\/file\//);
  await until(async () => (await mine())[0].copy.state === "ready", "the wish to say its copy is ready");
  assert.ok(sent.some((s) => s.profileId === "p-wish" && s.msg.type === "offline_wish" && s.msg.wish.state === "ready"), "the profile's sockets were told");
  await until(() => pushes.length === 1, "the push");
  assert.equal(pushes[0].key, key);
  // (the download's own "ready to watch" is there too — same tag: on the phone the one replaces the other)
  const pend = push.takePending(key);
  const mineMsg = pend.find((m) => /Ready to save on this device/.test(m.body));
  assert.ok(mineMsg, JSON.stringify(pend));
  assert.equal(mineMsg.tag, `dl-${id}`);
  assert.equal(mineMsg.url, "/#/saved");
  const dl = pend.find((m) => /Downloaded and ready/.test(m.body));
  if (dl) assert.equal(dl.tag, mineMsg.tag);
  // the device saved it: the wish ends
  assert.equal((await call("POST", `/api/profiles/p-wish/offline-wishes/${w.id}/saved`)).status, 200);
  assert.equal((await mine()).length, 0);
  assert.ok(sent.some((s) => s.msg.type === "offline_wish_removed" && s.msg.id === w.id));
  // the old routes answer as they always did (the phone app 1.1.2)
  const old = (await call("GET", `/api/offline/status/${w.libraryId}?q=original`)).body;
  assert.equal(old.state, "ready");
  assert.ok(old.url && old.sizeBytes > 0);
});

test("a film with two sounds, for somebody who hears the dub: that copy is made, the one the device asks for, and no other", { skip: !FFMPEG && "no ffmpeg" }, async () => {
  const me = profiles.list().find((p) => p.id === "p-wish");
  me.prefs = { ...(me.prefs || {}), audioLang: "eng" };
  const H = HASH("d");
  const size = fs.statSync(engine.define(H, { ext: ".mkv", make: (p) => makeVideo(p, "dub") })).size;
  const id = await start({ infoHash: H, fileIdx: 0, type: "movie", imdbId: "tt7700009", title: "Dubbed Film", year: 2020, quality: "1080p", sizeBytes: size, profile: "p-wish" });
  await call("POST", "/api/profiles/p-wish/offline-wishes", { deviceId: DEV, type: "movie", imdbId: "tt7700009", jobId: id, title: "Dubbed Film", quality: "original" });
  await land(H, id);
  await until(async () => (await mine())[0].state === "ready", "the wish to be ready");
  const w = (await mine())[0];
  assert.equal(w.readyQuality, "original");
  await until(async () => (await mine())[0].copy.state === "ready", "its copy", 120000);
  assert.equal(offline.status(w.libraryId, "original~a1").state, "ready", "English, as the site and the phone ask for it");
  assert.equal(offline.status(w.libraryId, "original").state, "idle", "nothing is made with the Japanese one");
  assert.equal((await call("POST", `/api/profiles/p-wish/offline-wishes/${w.id}/saved`)).status, 200);
  delete me.prefs.audioLang;
});

test("a whole season: each episode that lands is its own ready wish; a cancelled download of a single-episode wish fails it with a sentence", { skip: !FFMPEG && "no ffmpeg" }, async () => {
  const season = (await call("POST", "/api/profiles/p-wish/offline-wishes", { deviceId: DEV, scope: "season", type: "show", imdbId: "tt7700003", season: 1, showTitle: "Wish Show", quality: "480" })).body.wish;
  assert.equal(season.state, "waiting");
  const H1 = HASH("1");
  const s1 = fs.statSync(engine.define(H1, { ext: ".mp4", make: (p) => makeVideo(p, "mp4") })).size;
  const id1 = await start({ infoHash: H1, fileIdx: 0, type: "show", imdbId: "tt7700003", title: "Wish Show", season: 1, episode: 1, quality: "720p", sizeBytes: s1, profile: "p-wish" });
  await land(H1, id1);
  await until(async () => (await mine()).some((w) => w.parentId === season.id && w.state === "ready"), "episode 1's wish");
  const e1 = (await mine()).find((w) => w.parentId === season.id);
  assert.equal(e1.episode, 1);
  assert.equal(e1.quality, "480");
  assert.equal((await mine()).find((w) => w.id === season.id).state, "waiting", "the season wish keeps waiting");

  // an episode wished for on its own, whose download is cancelled
  const H2 = HASH("2");
  const s2 = fs.statSync(engine.define(H2, { ext: ".mp4", make: (p) => makeVideo(p, "mp4") })).size;
  const id2 = await start({ infoHash: H2, fileIdx: 0, type: "show", imdbId: "tt7700004", title: "Other Show", season: 2, episode: 3, quality: "720p", sizeBytes: s2, profile: "p-wish" });
  const one = (await call("POST", "/api/profiles/p-wish/offline-wishes", { deviceId: DEV, type: "show", imdbId: "tt7700004", season: 2, episode: 3, quality: "720" })).body.wish;
  downloads.cancel(id2, "self");
  await flush();
  const failed = (await mine()).find((w) => w.id === one.id);
  assert.equal(failed.state, "failed");
  assert.match(failed.error, /cancelled — there is nothing to save/);
  // Dismiss
  assert.equal((await call("DELETE", `/api/profiles/p-wish/offline-wishes/${one.id}`)).status, 200);
  // Cancel the season wish: it and its unsaved episode go
  assert.equal((await call("DELETE", `/api/profiles/p-wish/offline-wishes/${season.id}`)).status, 200);
  assert.equal((await mine()).length, 0);
  // the store is on disk, in the instance's data folder
  await until(() => fs.existsSync(path.join(config.DATA_DIR, "offline-wishes.json")), "kept in data/offline-wishes.json");
});

test("lib/push sendToKey queues for that one browser of the profile and no other", { skip: !FFMPEG && "no ffmpeg" }, async () => {
  const A = "https://fcm.googleapis.com/fcm/send/wish-a";
  const B = "https://fcm.googleapis.com/fcm/send/wish-b";
  push.subscribe("p-wish", A, "ua");
  push.subscribe("p-wish", B, "ua");
  const ka = push._internals.keyOf(A);
  const kb = push._internals.keyOf(B);
  assert.equal(push.sendToKey("p-wish", ka, { title: "t", body: "only A" }), 1);
  assert.equal(push.sendToKey("p-other", kb, { title: "t", body: "not B's profile" }), 0);
  assert.deepEqual(push.takePending(ka).map((m) => m.body), ["only A"]);
  assert.deepEqual(push.takePending(kb), []);
});
