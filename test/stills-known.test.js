// media/stills.js hasStill: "is this film's still made?" without making it
// (what the blur-up placeholders ask before they fetch /img/still/).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const config = require("../src/config");
const stills = require("../src/media/stills");
const metadata = require("../src/media/metadata");
const spawner = require("../src/lib/spawner");

// A film in a folder of its own, and an ffmpeg that writes what `cut` says.
const film = (t, cut) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-stills-"));
  const video = path.join(dir, "Film.mkv");
  fs.writeFileSync(video, "x");
  const had = config.ffmpegAvailable;
  const seen = new Set();
  config.ffmpegAvailable = true;
  metadata._store.data[video] = { duration: 6000 };
  t.mock.method(require("../src/media/tonemap"), "picture", async (_f, scale) => ({ vf: scale }));
  const run = t.mock.method(spawner, "run", async (_cmd, args) => { const f = args[args.length - 1]; seen.add(f); return cut(f, args) || { code: 0 }; });
  t.after(() => {
    config.ffmpegAvailable = had;
    delete metadata._store.data[video];
    for (const f of seen) for (const g of [f, f.replace(".tmp", "")]) fs.rmSync(g, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    stills._internals.made.clear();
    stills._internals.notYet.clear();
    stills._internals.failed.clear();
  });
  return { video, run };
};

test("half a picture, left by a full disk or an ffmpeg that was stopped, is never sent: it is cut again", async (t) => {
  let full = true;
  const { video } = film(t, (f) => { fs.writeFileSync(f, full ? "ha" : "a whole picture"); return { code: full ? 1 : 0, stderr: "No space left on device" }; });
  for (const get of [() => stills.getStill(video), () => stills.getFrame(video, 95)]) {
    full = true;
    assert.equal(await get(), null);
    assert.equal(await get(), null, "nor the next time");
    full = false;
    stills._internals.failed.clear(); // (a few minutes later)
    assert.equal(fs.readFileSync(await get(), "utf8"), "a whole picture");
  }
});

test("a film no picture comes out of is not read again at every look at it, and is after a while", async (t) => {
  let whole = false;
  const { video, run } = film(t, (f) => { if (whole) fs.writeFileSync(f, "x"); return { code: whole ? 0 : 1, stderr: "File ended prematurely" }; });
  for (const [i, get] of [() => stills.getStill(video), () => stills.getFrame(video, 4000)].entries()) {
    whole = false;
    for (let look = 0; look < 5; look++) assert.equal(await get(), null);
    assert.equal(run.mock.callCount(), 2 * i + 1);
    whole = true;
    for (const [f, at] of stills._internals.failed) stills._internals.failed.set(f, at - 6 * 60 * 1000);
    assert.ok(await get());
  }
});

test("a DVD's film is shown in its own shape, not in that of its pixels", { skip: !config.FFMPEG }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-stills-"));
  const video = path.join(dir, "Dvd.mkv");
  const { execFileSync, spawnSync } = require("child_process");
  execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=720x576:rate=5:duration=4", "-vf", "setsar=64/45", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", video], { windowsHide: true });
  const had = config.ffmpegAvailable;
  config.ffmpegAvailable = true;
  t.mock.method(require("../src/media/tonemap"), "picture", async (_f, scale) => ({ vf: scale }));
  const seen = [];
  t.after(() => {
    config.ffmpegAvailable = had;
    delete metadata._store.data[video];
    for (const f of seen) fs.rmSync(f, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    stills._internals.made.clear();
  });
  metadata._store.data[video] = { duration: 4 };
  const squeezed = await stills.getStill(video);
  metadata._store.data[video] = { duration: 4, video: { width: 720, height: 576 } };
  const sizes = [];
  for (const f of [await stills.getStill(video), await stills.getFrame(video, 1)]) {
    seen.push(f);
    sizes.push((/Video: [^\n]*?, (\d+x\d+)/.exec(spawnSync(config.FFMPEG, ["-hide_banner", "-i", f], { windowsHide: true, encoding: "utf8" }).stderr) || [])[1]);
  }
  seen.push(squeezed);
  assert.deepEqual(sizes, ["1280x720", "640x360"]);
  assert.notEqual(seen[0], squeezed, "the squeezed ones made before are not shown any more");
});

test("a frame somebody else asks for while it is being written is waited for", async (t) => {
  let half;
  const written = new Promise((r) => { half = r; });
  let go;
  const goOn = new Promise((r) => { go = r; });
  const { video } = film(t, async (f) => { fs.writeFileSync(f, "ha"); half(); await goOn; fs.writeFileSync(f, "a whole picture"); return { code: 0 }; });
  const one = stills.getFrame(video, 20);
  await written;
  const two = stills.getFrame(video, 20);
  go();
  assert.equal(await two, await one);
  assert.equal(fs.readFileSync(await two, "utf8"), "a whole picture");
});

test("a film nobody has read yet: what is cut ten seconds in is shown for now, not kept as its picture", async (t) => {
  const at = [];
  const { video } = film(t, (f, args) => { at.push(args[args.indexOf("-ss") + 1]); fs.writeFileSync(f, "x"); });
  delete metadata._store.data[video];
  assert.ok(stills.isSoon(await stills.getStill(video)));
  assert.equal(stills.hasStill(video), false);
  metadata._store.data[video] = { duration: 0, video: null, again: Date.now() + 3600e3 }; // (its disk was asleep: the reading was cut off)
  assert.ok(stills.isSoon(await stills.getStill(video)));
  metadata._store.data[video] = { duration: 6000 };
  stills._internals.notYet.clear();
  assert.ok(!stills.isSoon(await stills.getStill(video)));
  assert.deepEqual(at, ["10", "1320"]);
});

test("a film on a drive that does not answer takes nobody's place", async (t) => {
  const { video, run } = film(t, (f) => fs.writeFileSync(f, "x"));
  const down = t.mock.method(require("../src/lib/drives"), "isDown", () => true);
  assert.equal(await stills.getStill(video), null);
  assert.equal(await stills.getFrame(video, 50), null);
  assert.equal(run.mock.callCount(), 0);
  down.mock.mockImplementation(() => false);
  assert.ok(await stills.getStill(video));
});

test("hasStill: false until the still file exists, then true (and remembered)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-stills-"));
  try {
    const video = path.join(dir, "Film.mkv");
    fs.writeFileSync(video, "x");
    const mtime = Math.floor(fs.statSync(video).mtimeMs);
    const name = crypto.createHash("md5").update(`${video}|${mtime}`).digest("hex") + ".jpg";
    const stillDir = path.join(config.CACHE_DIR, "stills");
    const file = path.join(stillDir, name);
    const t0 = 1e12;
    assert.equal(stills.hasStill(video, t0), false);
    fs.mkdirSync(stillDir, { recursive: true });
    fs.writeFileSync(file, "jpeg");
    try {
      // "not yet" is remembered for a minute…
      assert.equal(stills.hasStill(video, t0 + 1000), false);
      // …then asked again
      assert.equal(stills.hasStill(video, t0 + 61 * 1000), true);
      fs.rmSync(file);
      assert.equal(stills.hasStill(video, t0 + 62 * 1000), true, "made is remembered while the video is unchanged");
    } finally {
      fs.rmSync(file, { force: true });
    }
    assert.equal(stills.hasStill(path.join(dir, "missing.mkv")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    stills._internals.made.clear();
    stills._internals.notYet.clear();
  }
});

test("a picture made before its film's colours are read is shown, not kept; the right one takes its place", async () => {
  const tonemap = require("../src/media/tonemap");
  const saved = { picture: tonemap.picture, run: spawner.run, ffmpeg: config.ffmpegAvailable };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-stills-"));
  const video = path.join(dir, "Five.mkv");
  fs.writeFileSync(video, "x");
  metadata._store.data[video] = { duration: 600 };
  let early = true;
  let runs = 0;
  const seen = new Set();
  config.ffmpegAvailable = true;
  tonemap.picture = async (_f, scale) => ({ vf: scale, early });
  spawner.run = async (_cmd, args) => { runs++; fs.writeFileSync(args[args.length - 1], "jpeg"); return { code: 0 }; };
  try {
    const first = await stills.getStill(video);
    seen.add(first);
    assert.ok(stills.isSoon(first));
    assert.equal(stills.hasStill(video), false, "no placeholder is made of it");
    assert.equal(await stills.getStill(video), first);
    assert.equal(runs, 1, "not again for a while");
    early = false;
    stills._internals.notYet.clear();
    const right = await stills.getStill(video);
    seen.add(right);
    assert.ok(!stills.isSoon(right));
    assert.equal(stills.hasStill(video), true);
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(!fs.existsSync(first));
  } finally {
    Object.assign(tonemap, { picture: saved.picture });
    spawner.run = saved.run;
    delete metadata._store.data[video];
    config.ffmpegAvailable = saved.ffmpeg;
    for (const f of seen) fs.rmSync(f, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    stills._internals.made.clear();
    stills._internals.notYet.clear();
  }
});

test("the folder of frames keeps to its number: the oldest nobody looks at go, and those made ahead stop before it is full", async (t) => {
  const { cap, made } = stills._internals;
  const was = { ...cap };
  const had = config.ffmpegAvailable;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-stills-"));
  const video = path.join(dir, "Long.mkv");
  fs.writeFileSync(video, "x");
  const folder = path.join(config.CACHE_DIR, "stills");
  const mine = [];
  config.ffmpegAvailable = true;
  t.mock.method(require("../src/media/tonemap"), "picture", async (_f, scale) => ({ vf: scale }));
  t.mock.method(spawner, "run", async (_cmd, args) => { const f = args[args.length - 1]; fs.writeFileSync(f, "jpeg"); const at = new Date(Date.now() - 3600e3 + 1000 * mine.length); fs.utimesSync(f, at, at); mine.push(f.replace(".tmp", "")); return { code: 0 }; });
  try {
    const there = fs.existsSync(folder) ? fs.readdirSync(folder).length : 0;
    Object.assign(cap, { max: there + 12, down: there + 8, ahead: there + 5, every: 1 });
    assert.equal(await stills.room(), 5);
    const first = await stills.getFrame(video, 0);
    for (let i = 1; i < 40; i++) {
      await stills.getFrame(video, i * 10);
      assert.equal(await stills.getFrame(video, 0), first);
      await new Promise((r) => setTimeout(r, 5));
    }
    for (let i = 0; i < 100 && fs.readdirSync(folder).length > cap.max; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(fs.readdirSync(folder).length <= cap.max);
    assert.equal(mine.filter((f) => f === first).length, 1, "the one that is looked at stayed");
    assert.ok((await stills.room()) <= 0);
  } finally {
    Object.assign(cap, was);
    config.ffmpegAvailable = had;
    for (const f of mine) fs.rmSync(f, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    made.clear();
  }
});
