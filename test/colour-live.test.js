// The colours of a film while people watch it (media/tonemap.js, asked by the quality ladder and
// jit): who counts as another viewer, what a filter chain that fails on a film leads to, what is
// kept of a film and what is not.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const config = require("../src/config");
const jit = require("../src/media/jit");
const ladder = require("../src/media/ladder");
const scanner = require("../src/media/scanner");
const tonemap = require("../src/media/tonemap");
const media = require("./support/media");

const J = jit._internals;
const { io, restart, CAL_SHORT, CAL_LONG, CAL_W, CAL_H } = tonemap._internals;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-colour-live-"));
const was = { io: { ...io }, FFMPEG: config.FFMPEG, FFPROBE: config.FFPROBE, CACHE_DIR: config.CACHE_DIR, idForPath: scanner.idForPath, vfFor: tonemap.vfFor };
config.CACHE_DIR = tmp;
J.setDeclinedFile(path.join(tmp, "declined.json"));
J.setOutsideEncodes(() => 0);
after(() => {
  for (const d of [...J.jobs.keys()]) J.dropJob(d);
  Object.assign(io, was.io);
  Object.assign(config, { FFMPEG: was.FFMPEG, FFPROBE: was.FFPROBE, CACHE_DIR: was.CACHE_DIR });
  scanner.idForPath = was.idForPath;
  tonemap.vfFor = was.vfFor;
  restart();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // (Windows: an encoder that was just stopped still holds its piece)
});

// a server that maps `mpps` megapixels a second (235: the i7-10700K the model was fitted on)
const machine = async (mpps) => {
  config.FFMPEG = was.FFMPEG || "ffmpeg";
  io.key = () => null;
  io.filters = async () => " T.. zscale V->V x\n .S. tonemap V->V x\n";
  io.runChain = async (kind) => (kind === "hlg" ? 100 : 100 + (((CAL_LONG - CAL_SHORT) * CAL_W * CAL_H) / 1e6 / mpps) * 1000);
  restart();
  await lines(() => tonemap.probeSupport());
};
const lines = async (fn) => {
  const log = console.log;
  const said = [];
  console.log = (...a) => said.push(a.join(" "));
  try { await fn(); } finally { console.log = log; }
  return said;
};
const HDR = { codec: "hevc", width: 3840, height: 2160, pixFmt: "yuv420p10le", transfer: "smpte2084", primaries: "bt2020", matrix: "bt2020nc", range: "tv", fps: 24, dv: null, start: 0 };
const vfOf = (input) => input.enc.videoArgs[input.enc.videoArgs.indexOf("-vf") + 1];
const TABLE = [{ start: 0, dur: 6 }, { start: 6, dur: 6 }];
const encoder = (name, title) => {
  const job = jit.jobFor(path.join(tmp, name), { key: title, table: TABLE }, { enc: true });
  job.producers.push({ fromSeg: 0, nextSeg: 0, proc: { kill() {} } });
  return job;
};

test("one person whose player goes to a lighter picture keeps the colours: the encoder they leave is not another viewer's", async () => {
  await machine(235);
  ladder._internals.seedFacts("film-1", { ...HDR });
  const ask = async () => {
    let input;
    await lines(async () => { input = await ladder.encInput({ url: "film.mkv", extra: [] }, { key: "film-1", name: "h264-720", fmt: null, audio: 0, jit, label: "film.mkv" }); });
    return vfOf(input);
  };
  assert.match(await ask(), /tonemap/, "alone");
  const own = encoder("film-1-h264", "film-1"); // the full picture they come from, still being made
  assert.match(await ask(), /tonemap/, "and when the line got slower");
  // somebody else in the same film, on that rendition: two encoders from now on
  own.waiting = 1;
  assert.doesNotMatch(await ask(), /tonemap/);
  own.producers.length = own.waiting = 0;
  // another film: likewise, unless its viewer has gone
  const other = encoder("film-2-h264", "film-2");
  assert.doesNotMatch(await ask(), /tonemap/);
  other.lastAccess = Date.now() - J.ABANDONED_MS - 1000;
  assert.match(await ask(), /tonemap/);
  other.producers.length = 0;
});

test("the server's log says once what became of a film's colours, not for every piece of it", async () => {
  await machine(235);
  const piece = (over = {}) => tonemap.vfFor({ ...HDR }, { scale: "scale=-2:720", outHeight: 720, label: "a film.mkv", ...over });
  const said = await lines(() => { for (let i = 0; i < 50; i++) piece(); });
  assert.equal(said.length, 1, said.slice(0, 3).join(" | "));
  // …another size, another answer: said
  assert.equal((await lines(() => { piece({ outHeight: 480 }); piece({ busy: true }); piece({ busy: true }); })).length, 2);
});

test("a film whose filters failed is plain until the next start, not for ever", async () => {
  await machine(235);
  const probeJson = tonemap.probeJson;
  config.FFPROBE = was.FFPROBE || "ffprobe";
  tonemap.probeJson = async () => ({ streams: [{ codec_type: "video", codec_name: "hevc", width: 3840, height: 2160, color_transfer: "smpte2084", avg_frame_rate: "24/1" }] });
  try {
    const f = await ladder.probe("film-3", "x.mkv");
    await lines(() => assert.equal(tonemap.veto(f, "[Parsed_zscale_1] code 3074: no path between colorspaces"), true));
    await ladder._internals.withOthers("film-3", "no such file.mkv", f); // (it is written again)
    assert.equal(tonemap.vfFor(await ladder.probe("film-3", "x.mkv"), { scale: "null" }), null, "plain for as long as the server runs");
    assert.equal(JSON.parse(JSON.stringify(ladder._internals.factsOnDisk()["film-3"])).f.veto, undefined);
    // one that an older server wrote down
    ladder._internals.factsOnDisk()["film-3"].f.veto = true;
    ladder._internals.forgetMemory(); // a restart
    const again = await ladder.probe("film-3", "x.mkv");
    assert.equal(again.veto, undefined);
    let vf;
    await lines(() => { vf = tonemap.vfFor(again, { scale: "null", label: "film 3" }); });
    assert.match(vf, /tonemap/);
  } finally {
    tonemap.probeJson = probeJson;
  }
});

test("two pictures of one film whose filters fail: each of them is encoded another way from then on, not only the first to fail", async () => {
  await machine(235);
  ladder._internals.seedFacts("film-8", { ...HDR });
  const input = async (name) => (await ladder.encInput({ url: "film.mkv", extra: [] }, { key: "film-8", name, fmt: null, audio: 0, jit })).enc;
  await lines(async () => {
    const both = [await input("h264"), await input("h264-720")]; // (two people in it, both encoders running)
    // (true: jit lets go of the arguments that job was started with)
    assert.deepEqual(both.map((enc) => enc.onExit(1, "[Parsed_zscale_1] code 3074: no path between colorspaces")), [true, true]);
    assert.equal((await input("h264-720")).onExit, null);
  });
});

test("a library film's colours come from what is kept of it: no probe, and none that can run out of time", async () => {
  await machine(235);
  const file = path.join(tmp, "not there to be probed.mkv");
  scanner.idForPath = (p) => (p === file ? "film4" : null);
  ladder._internals.seedFacts("film4-1700000000123", { ...HDR, profile: "Main 10", level: 153 });
  const f = await tonemap.sourceFacts(`${file}:1700000000123.4567`, file);
  assert.equal(f && f.transfer, "smpte2084");
  assert.notEqual(f, await ladder.probe("film4-1700000000123", file), "a record of its own");
  // the file was replaced: what is kept is the old one's
  assert.equal(await tonemap.sourceFacts(`${file}:1800000000000`, file), null);
  // kept by a version that did not look where the film's clock begins: looked at again
  ladder._internals.seedFacts("film4-1700000009999", { ...HDR, start: undefined });
  assert.equal(await tonemap.sourceFacts(`${file}:1700000009999`, file), null);
  scanner.idForPath = was.idForPath;
});

test("a Dolby Vision 5 film whose curves cannot be read just now has colours that are near, not green and purple until it is asked again", async () => {
  await machine(235);
  const dv5 = require("../src/media/dv5");
  const { EventEmitter } = require("events");
  io.filters = async () => ["zscale", "tonemap", ...dv5.FILTERS].map((n) => ` T.. ${n} V->V x\n`).join("");
  const { spawn } = dv5._internals.io;
  let reads = 0;
  dv5._internals.io.spawn = () => {
    reads++;
    const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
    setImmediate(() => c.emit("close", 1)); // (its drive went away)
    return c;
  };
  const warn = console.warn;
  console.warn = () => {};
  const file = path.join(tmp, "five.mkv");
  fs.writeFileSync(file, "a film");
  const facts = { ...HDR, dv: { profile: 5, compat: 0 } };
  try {
    await lines(async () => {
      for (let i = 0; i < 2; i++) { // (two pieces of it)
        const got = await tonemap.dv5Ready(facts, file);
        assert.ok(got, "colours");
        const enc = await ladder.encFor({ name: "h264-720", w: 1280, h: 720 }, facts, { dv5: got });
        assert.match(enc.videoArgs.join(" "), /lut3d=/);
        assert.equal(enc.early, true, "in a folder of their own: what comes after it is made with the curves");
      }
    });
    assert.equal(reads, 1, "the film is not read again for every piece");
    // what is made ahead of time and kept is not made in colours that are only near
    scanner.idForPath = (p) => (p === file ? "film7" : null);
    ladder._internals.seedFacts(`film7-${Math.floor(fs.statSync(file).mtimeMs)}`, facts);
    assert.equal(await tonemap.mapped(file, "scale=-2:720", { whole: true }), null);
  } finally {
    scanner.idForPath = was.idForPath;
    console.warn = warn;
    dv5._internals.io.spawn = spawn;
  }
});

test("a Dolby Vision 5 film asked for as a copy (another dub, or a repair) is encoded: copied, it plays green and purple", async () => {
  const remux = require("../src/media/remux");
  const metadata = require("../src/media/metadata");
  const saved = { resolve: scanner.resolve, ensure: remux.ensure, getCached: metadata.getCached, probeAsync: metadata.probeAsync, ffmpegAvailable: config.ffmpegAvailable };
  const file = path.join(tmp, "asked for as a copy.mkv");
  fs.writeFileSync(file, "a film");
  const dir = path.join(tmp, "its stream");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "index.m3u8"), "#EXTM3U\n#EXTINF:6,\nseg00000.ts\n");
  let video;
  let found; // what the first look at the film says of it
  const made = [];
  scanner.resolve = () => ({ kind: "video", path: file });
  metadata.getCached = () => ({ video });
  metadata.probeAsync = async () => { video = found; };
  remux.ensure = async (_p, _id, o) => { made.push(o.vcodec); return dir; };
  config.ffmpegAvailable = true;
  const app = require("express")();
  app.use(require("../src/routes/stream"));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const ask = async (v, of, before = of) => {
    [video, found] = [before, of];
    const text = await (await fetch(`http://127.0.0.1:${server.address().port}/stream/transcode/five/0/index.m3u8?v=${v}&a=1`)).text();
    return [made.pop(), /seg00000\.ts\?v=([^&\n]*)/.exec(text)[1]];
  };
  try {
    assert.deepEqual(await ask("copy", { hdr: "dolby-vision", dvProfile: 5, dvCompat: 0 }), ["h264", "h264"]);
    assert.deepEqual(await ask("h264-720", { hdr: "dolby-vision", dvProfile: 5, dvCompat: 0 }), ["h264-720", "h264-720"]);
    // one that has just come, and nobody has looked at yet: from its first list on
    assert.deepEqual(await ask("copy", { hdr: "dolby-vision", dvProfile: 5, dvCompat: 0 }, null), ["h264", "h264"]);
    // one with an HDR10 layer under it, and one that cannot be looked at: the copy, as ever
    assert.deepEqual(await ask("copy", { hdr: "dolby-vision", dvProfile: 8, dvCompat: 1 }), ["copy", "copy"]);
    assert.deepEqual(await ask("copy", undefined), ["copy", "copy"]);
  } finally {
    await new Promise((r) => server.close(r));
    scanner.resolve = saved.resolve;
    remux.ensure = saved.ensure;
    metadata.getCached = saved.getCached;
    metadata.probeAsync = saved.probeAsync;
    config.ffmpegAvailable = saved.ffmpegAvailable;
  }
});

const hdrFilm = () => media.film("colour-live-hdr.mkv", ["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=14", "-f", "lavfi", "-i", "sine=frequency=440:duration=14",
  "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "24", "-color_primaries", "bt2020", "-color_trc", "smpte2084", "-colorspace", "bt2020nc", "-c:a", "aac", "-shortest"]);

test("real ffprobe: the filters failed on a film: its stream, its pictures and its copies all hear of it", { skip: media.skip }, async () => {
  await machine(235);
  const file = path.join(tmp, "watched.mkv");
  fs.copyFileSync(hdrFilm(), file);
  fs.utimesSync(file, 1700000000, 1700000000.4567); // (a disk's own clock is finer than a millisecond)
  const { mtimeMs } = fs.statSync(file);
  await tonemap.sourceFacts(`${file}:${mtimeMs}`, file); // it was watched on the TV
  assert.match(await tonemap.mapped(file, "scale=-2:90"), /tonemap/); // …and is now copied to a phone
  await lines(() => assert.equal(tonemap.vetoFile(file, "[Parsed_zscale_1] code 3074: no path between colorspaces"), true, "the copy is made again, without them"));
  assert.equal(await tonemap.mapped(file, "scale=-2:90"), null);
  assert.equal((await tonemap.sourceFacts(`${file}:${mtimeMs}`, file)).veto, true);
  // a second copy (another size, for somebody else) that was being made with them when the first one failed
  let again;
  assert.deepEqual(await lines(() => { again = tonemap.vetoFile(file, "[Parsed_zscale_1] code 3074"); }), [], "said once");
  assert.equal(again, true, "it is made again as well");
});

test("real ffprobe: a picture of an HDR film cut in a minute when this ffmpeg did not answer is not the one that is kept", { skip: media.skip }, async () => {
  await machine(235);
  const metadata = require("../src/media/metadata");
  const getCached = metadata.getCached;
  const file = path.join(tmp, "cut in a busy minute.mkv");
  fs.copyFileSync(hdrFilm(), file);
  metadata.getCached = () => ({ video: { hdr: "hdr10" } });
  const cut = async () => { let p; await lines(async () => { p = await tonemap.picture(file, "scale=640:-2", 5); }); return p; };
  try {
    io.runChain = async () => null; // (the machine has no time for it)
    restart();
    assert.deepEqual(await cut(), { vf: null, early: true });
    // …an ffmpeg that has no such filters never will: its pictures are as good as they get
    io.filters = async () => " .S. scale V->V x\n";
    restart();
    assert.deepEqual(await cut(), { vf: null, early: false });
    await machine(235);
    const right = await cut();
    assert.match(right.vf, /tonemap/);
    assert.equal(right.early, false);
    // Dolby Vision 5, whose own chain is asked for by itself
    const five = path.join(tmp, "five in a busy minute.mkv");
    fs.copyFileSync(file, five);
    scanner.idForPath = (p) => (p === five ? "five" : null);
    ladder._internals.seedFacts(`five-${Math.floor(fs.statSync(five).mtimeMs)}`, { ...HDR, dv: { profile: 5, compat: 0 } });
    metadata.getCached = () => ({ video: { hdr: "dolby-vision", dvProfile: 5 } });
    io.filters = async () => null; // (it did not say what it has)
    let p;
    await lines(async () => { p = await tonemap.picture(five, "scale=640:-2", 5); });
    assert.deepEqual(p, { vf: null, early: true });
  } finally {
    metadata.getCached = getCached;
    scanner.idForPath = was.idForPath;
  }
});

test("real ffmpeg: a film converted for the TV: what a title page is warming up is not another viewer", { skip: media.skip, timeout: 60000 }, async () => {
  await machine(235);
  const remux = require("../src/media/remux");
  const busy = [];
  tonemap.vfFor = (f, o) => { busy.push(o.busy); return null; };
  const film = path.join(tmp, "converted.mkv");
  fs.copyFileSync(hdrFilm(), film);
  const warming = encoder("film-6-h264-720", "film-6");
  warming.producers[0].warm = 2;
  const dirs = [];
  const start = (ss) => lines(async () => { dirs.push(await remux.ensure(film, "converted", { vcodec: "h264", ss })); });
  try {
    await start(2);
    warming.producers[0].warm = null; // somebody came for it
    await start(4);
    assert.deepEqual(busy, [false, true]);
  } finally {
    tonemap.vfFor = was.vfFor;
    warming.producers.length = 0;
    for (const d of dirs) { const p = (remux._internals.jobs.get(d) || {}).proc; if (p) { require("../src/lib/children").killNow(p); await new Promise((r) => (p.exitCode != null ? r() : p.once("close", r))); } }
  }
});

test("real ffmpeg: a film whose filters fail plays on, plain, at the player's next try", { skip: media.skip, timeout: 120000 }, async () => {
  const file = hdrFilm();
  const fh = await fs.promises.open(file, "r");
  try {
    const { size } = await fh.stat();
    const entry = await jit.tableFor("film-5", async (at, len) => { const b = Buffer.alloc(len); await fh.read(b, 0, len, at); return b; }, size);
    assert.ok(entry && entry.table.length > 1);
    const facts = { ...HDR, width: 320, height: 180 };
    ladder._internals.seedFacts("film-5", facts);
    tonemap.vfFor = (f) => (f.veto ? null : "zscale=t=linear:npl=nonsense");
    const dir = path.join(tmp, "film-5-h264");
    const piece = async () => {
      const input = await ladder.encInput({ url: file, extra: [] }, { key: "film-5", name: "h264", fmt: null, audio: 0, jit });
      return jit.ensureSegment(dir, jit.jobFor(dir, entry, { enc: true }), input, 0);
    };
    const error = console.error;
    console.error = () => {};
    let got;
    try { await lines(async () => { got = [await piece(), await piece()]; }); } finally { console.error = error; }
    assert.equal(facts.veto, true);
    assert.equal(got[0], null, "the first try fails with the filters");
    assert.ok(got[1] && fs.statSync(got[1]).size > 0, "the next one is encoded without them");
  } finally {
    tonemap.vfFor = was.vfFor;
    J.dropJob(path.join(tmp, "film-5-h264"));
    await fh.close();
  }
});
