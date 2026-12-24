// The ladder's one ffprobe per source (media/ladder.js probe) is kept on disk
// too: after a restart the master playlist does not wait on it again.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const config = require("../src/config");

const realCache = config.CACHE_DIR;
let tmp;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ladderfacts-"));
  config.CACHE_DIR = tmp;
});
after(() => { config.CACHE_DIR = realCache; fs.rmSync(tmp, { recursive: true, force: true }); });

test("the sound tracks' bit rates: a probe that failed (a drive still waking up) is asked again, not kept as nothing for good", async () => {
  const ladder = require("../src/media/ladder");
  const cp = require("child_process");
  const real = cp.execFile;
  const realProbe = config.FFPROBE;
  config.FFPROBE = config.FFPROBE || "ffprobe";
  let asked = 0;
  let awake = false;
  cp.execFile = (cmd, args, opts, cb) => { asked++; setImmediate(() => (awake ? cb(null, "768000\n640000\n", "") : cb(Object.assign(new Error("timed out"), { killed: true }), "", ""))); };
  const key = "remux|1";
  // (the picture's facts are known already: an AirPlay or the title page asked for them)
  ladder._internals.seedFacts(key, { codec: "h264", width: 1920, height: 1080, fps: 24 });
  const copy = async () => {
    const m = await ladder.master({ rate: { avg: 9_000_000, peak: 14_000_000 } }, { key, input: "x.mkv", jit: { encodeDeclined: () => null, encodeRoom: () => true } });
    return m.rungs[0].average;
  };
  try {
    const first = await copy(); // the drive did not answer within the time limit
    awake = true;
    const second = await copy();
    assert.equal(asked, 2);
    assert.equal(first - second, Math.ceil(1_408_000 * ladder._internals.MUX_OVERHEAD), "the copy is stated without the tracks it does not send");
    await copy();
    ladder._internals.forgetMemory();
    assert.equal(ladder._internals.factsOnDisk()[key].f.otherBps, 1408000);
    assert.equal(asked, 2, "asked once more, then kept");
  } finally {
    cp.execFile = real;
    config.FFPROBE = realProbe;
  }
});

test("the sound tracks' bit rates: a probe that could not even be started (no memory for a process) costs that playlist nothing, and the next one asks", async () => {
  const ladder = require("../src/media/ladder");
  const cp = require("child_process");
  const real = cp.execFile;
  const realProbe = config.FFPROBE;
  config.FFPROBE = config.FFPROBE || "ffprobe";
  const key = "nomemory|1";
  ladder._internals.seedFacts(key, { codec: "h264", width: 1920, height: 1080, fps: 24 });
  const jit = { encodeDeclined: () => null, encodeRoom: () => true };
  const play = () => ladder.master({ rate: { avg: 9_000_000, peak: 14_000_000 } }, { key, input: "x.mkv", jit });
  try {
    cp.execFile = () => { throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" }); }; // (as Node does)
    assert.ok((await play()).text);
    cp.execFile = (cmd, args, opts, cb) => { setImmediate(() => cb(null, "640000\n", "")); };
    assert.ok((await play()).text);
    ladder._internals.forgetMemory();
    assert.equal(ladder._internals.factsOnDisk()[key].f.otherBps, 640000);
  } finally {
    cp.execFile = real;
    config.FFPROBE = realProbe;
  }
});

test("a device that cannot play the film's picture does not wait for the sound tracks' bit rates: only the copy is stated with them", async () => {
  const ladder = require("../src/media/ladder");
  const cp = require("child_process");
  const real = cp.execFile;
  const realProbe = config.FFPROBE;
  const realEncoder = config.FFMPEG;
  config.FFPROBE = config.FFPROBE || "ffprobe";
  config.FFMPEG = config.FFMPEG || "ffmpeg";
  let asked = 0;
  cp.execFile = (cmd, args, opts, cb) => { asked++; setImmediate(() => cb(null, "640000\n", "")); };
  const key = "encoded|1";
  ladder._internals.seedFacts(key, { codec: "hevc", width: 1920, height: 1080, fps: 24 });
  const play = (top) => ladder.master({ rate: { avg: 9_000_000, peak: 14_000_000 } }, { key, input: "x.mkv", query: { top }, jit: { encodeDeclined: () => null, encodeRoom: () => true } });
  try {
    const m = await play("h264");
    assert.equal(m.rungs[0].name, "h264");
    assert.equal(asked, 0);
    await play("copy");
    assert.equal(asked, 1);
    assert.deepEqual((await play("h264")).text, m.text, "and it would have changed nothing");
  } finally {
    cp.execFile = real;
    config.FFPROBE = realProbe;
    config.FFMPEG = realEncoder;
  }
});

test("a probe is asked once; after a restart it is read back, not asked again", async () => {
  const tonemap = require("../src/media/tonemap");
  const ladder = require("../src/media/ladder");
  const real = tonemap.probeJson;
  // (no ffprobe on a CI runner: probe() asks nothing without one — this test
  // stubs the asking itself)
  const realProbe = config.FFPROBE;
  config.FFPROBE = config.FFPROBE || "ffprobe";
  let asked = 0;
  tonemap.probeJson = async () => {
    asked++;
    return { streams: [{ codec_type: "video", codec_name: "hevc", width: 1920, height: 800, pix_fmt: "yuv420p10le", r_frame_rate: "24000/1001", avg_frame_rate: "24000/1001", profile: "Main 10", level: 120 }] };
  };
  try {
    const a = await ladder.probe("film|123", "x.mkv");
    assert.ok(a && a.width === 1920, JSON.stringify(a));
    assert.equal(asked, 1);
    assert.equal(await ladder.probe("film|123", "x.mkv"), a, "kept in memory");
    assert.equal(asked, 1);
    ladder._internals.forgetMemory(); // a restart
    const b = await ladder.probe("film|123", "x.mkv");
    assert.equal(asked, 1, "not asked again after the restart");
    assert.deepEqual(b, a);
    assert.ok(ladder._internals.factsOnDisk()["film|123"]);
  } finally {
    tonemap.probeJson = real;
    config.FFPROBE = realProbe;
  }
});
