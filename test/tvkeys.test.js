// The keyframes of a library file, for the TV (src/lib/tvkeys.js, GET
// /api/tv/keyframes/:id): real files made by ffmpeg, keyframes every 2 s.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../src/config");
const tvkeys = require("../src/lib/tvkeys");

const make = (dir, name) => {
  const out = path.join(dir, name);
  execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24:duration=9",
    "-c:v", "libx264", "-preset", "ultrafast", "-g", "48", "-keyint_min", "48", "-sc_threshold", "0", "-pix_fmt", "yuv420p", out]);
  return out;
};

test("the keyframe times of an MKV and an MP4, from their own index", { skip: !config.FFMPEG && "ffmpeg not found" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-tvkeys-"));
  try {
    for (const name of ["k.mkv", "k.mp4"]) {
      const f = make(dir, name);
      const keys = await tvkeys.keyframesOf(f);
      assert.ok(Array.isArray(keys), `${name}: a list`);
      assert.deepEqual(keys.map((k) => Math.round(k)), [0, 2, 4, 6, 8], `${name}: every 2 s`);
      for (let i = 1; i < keys.length; i++) assert.ok(keys[i] > keys[i - 1], "ascending");
      assert.equal(await tvkeys.keyframesOf(f), keys, `${name}: read once, then kept`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an item: a library video by id; anything else answers no list", { skip: !config.FFMPEG && "ffmpeg not found" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-tvkeys-"));
  try {
    const f = make(dir, "i.mkv");
    const lib = { a1: { kind: "video", path: f }, s1: { kind: "subtitle", path: f } };
    const resolve = (id) => lib[id] || null;
    const a = await tvkeys.forItem("a1", resolve);
    assert.equal(a.v, 1);
    assert.equal(a.keys.length, 5);
    assert.deepEqual(await tvkeys.forItem("s1", resolve), { v: 1, keys: null }, "not a video");
    assert.deepEqual(await tvkeys.forItem("nope", resolve), { v: 1, keys: null }, "no such item");
    assert.deepEqual(await tvkeys.forItem("torrent|abc|0", resolve), { v: 1, keys: null }, "a stream has no file here");
    const junk = path.join(dir, "junk.mkv");
    fs.writeFileSync(junk, Buffer.alloc(4096, 7));
    assert.equal(await tvkeys.keyframesOf(junk), null, "a file the readers do not take");
    assert.equal(await tvkeys.keyframesOf(path.join(dir, "gone.mkv")), null, "a file that is not there");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- the bytes a start reads (GET /api/tv/start/:id) ----------
const { readsAt } = tvkeys._internals;

test("a start: the head, the index and where the pictures around a second are, as the file is served", { skip: !config.FFMPEG && "ffmpeg not found" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-tvkeys-"));
  try {
    const mkv = make(dir, "s.mkv");
    const mp4 = make(dir, "s.mp4");
    const resolve = (id) => ({ kind: "video", path: id === "a" ? mkv : mp4 });
    const a = (await tvkeys.forStart("a", 5, resolve)).reads;
    const disk = fs.readFileSync(mkv);
    const CLUSTER = "1f43b675";
    assert.equal(a.size, disk.length);
    assert.equal(disk.subarray(a.head, a.head + 4).toString("hex"), CLUSTER, "the head ends where the film begins");
    assert.equal(disk.subarray(a.index[0], a.index[0] + 4).toString("hex"), "1c53bb6b", "the index");
    assert.equal(a.index[1], disk.length, "all of it (ffmpeg writes it last)");
    assert.deepEqual(a.near.map(([t]) => Math.round(t)), [0, 2, 4, 6, 8]);
    for (const [, at] of a.near) assert.equal(disk.subarray(at, at + 4).toString("hex"), CLUSTER);
    assert.ok(a.rate > 1000);

    // an MP4 with its index at the end goes out with it in front (media/faststart.js)
    const b = (await tvkeys.forStart("b", 5, resolve)).reads;
    const plan = await require("../src/media/faststart").planForAsync(mp4, fs.statSync(mp4));
    assert.ok(plan, "ffmpeg wrote the index last");
    const old = fs.readFileSync(mp4);
    const served = Buffer.concat([old.subarray(0, plan.head), plan.moov, old.subarray(plan.head, plan.moovAt), old.subarray(plan.moovAt + plan.moov.length)]);
    assert.equal(b.size, served.length);
    assert.equal(b.index, null, "part of the head");
    assert.ok(served.subarray(0, b.head).includes("moov"));
    const { parseMp4Index } = require("../src/media/mp4index");
    const index = await parseMp4Index(async (at, len) => served.subarray(at, at + len), served.length);
    assert.equal(b.head, index.cues[0].offset);
    for (const [t, at] of b.near) {
      const cue = index.cues.find((c) => Math.abs(c.t - t) < 0.002);
      assert.ok(cue && at <= cue.offset, "no later than the picture (its sound lies a little before it)");
    }

    const none = { v: 1, reads: null };
    assert.deepEqual(await tvkeys.forStart("torrent|abc|0", 0, resolve), none);
    assert.deepEqual(await tvkeys.forStart("x", 0, () => null), none);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only the pictures around the second that was asked about, and the rate there", () => {
  const keys = Array.from({ length: 200 }, (_, i) => i * 5);
  const offs = keys.map((t) => 1000 + (t < 500 ? t * 1e6 : 5e8 + (t - 500) * 4e6)); // heavier in its second half
  const x = { size: 5e9, mp4: false, keys, offs, index: [4.9e9, 4.9e9 + 5000] };
  const early = readsAt(x, 102);
  assert.deepEqual(early.near.map(([t]) => t), [85, 90, 95, 100, 105, 110]);
  assert.equal(early.rate, 1e6);
  assert.equal(readsAt(x, 702).rate, 4e6);
  assert.deepEqual([readsAt(x, 0).near[0], readsAt(x, 0).head], [[0, 1000], 1000]);
  assert.equal(readsAt(x, 1e9).near.length, 0, "past the end");
  assert.equal(readsAt({ ...x, index: [200, 900] }, 0).index, null, "an index in front is part of the head");
  const mp4 = readsAt({ ...x, mp4: true }, 102);
  assert.equal(early.near[3][1] - mp4.near[3][1], 1e6, "a second earlier: the sound of that picture");
});

test("a read ahead of a start is not somebody watching", async () => {
  const express = require("express");
  const inuse = require("../src/lib/inuse");
  const app = express();
  app.use(require("../src/routes/stream"));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const at = `http://127.0.0.1:${srv.address().port}/stream/video/tvkeys-none`;
    await fetch(`${at}?warm=1`);
    assert.equal(inuse.streamingNow("tvkeys-none"), false);
    await fetch(at);
    assert.equal(inuse.streamingNow("tvkeys-none"), true);
  } finally {
    srv.close();
  }
});
