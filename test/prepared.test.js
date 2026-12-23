// Prepared files (src/media/prepared.js) with the REAL ffmpeg on small
// self-made files: the copy (picture copied, sound AAC) and the 1080p H.264
// come out as MP4s that play directly where the source would not, the
// device's read gets them, a replaced source never plays the old copy, a
// pause holds the conversion and a stop leaves nothing behind.
// Nothing of the server's data is touched: the prepared folder and its index
// are a temp folder here; the library is two files the test makes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const config = require("../src/config");
const scanner = require("../src/media/scanner");
const prepared = require("../src/media/prepared");
const plan = require("../src/media/overnightplan");
const playpath = require("../src/media/playpath");
const avcaps = require("../src/media/avcaps");
const media = require("./support/media");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-prepared-"));
const lib = path.join(tmp, "lib");
fs.mkdirSync(lib, { recursive: true });
const files = {};
const probe = (file) => JSON.parse(execFileSync(config.FFPROBE, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,height,pix_fmt,channels:format=format_name,duration", "-of", "json", file], { encoding: "utf-8" }));

const CHROME = avcaps.normalize({
  client: "web", model: "Chrome",
  video: { h264: { profiles: ["baseline", "main", "high"] } },
  audio: { decode: ["aac", "mp3", "opus"] },
  containers: { mp4: ["h264"], webm: [] },
});
const TV = avcaps.normalize({
  client: "tv", model: "TV",
  video: { h264: { profiles: ["high"] }, hevc: { profiles: ["main", "main10"] } },
  audio: { decode: ["aac", "ac3", "eac3"], passthrough: ["ac3"] },
  containers: { mp4: true, mkv: true },
});

let saved;
test.before(() => {
  if (media.skip) return;
  // H.264 + AC-3 in MKV: Chrome needs the sound fixed (the copy)
  files.ac3 = path.join(lib, "ac3 film.mkv");
  fs.copyFileSync(media.film("ac3.mkv", ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=4", "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "25", "-c:a", "ac3", "-b:a", "128k", "-shortest"]), files.ac3);
  // MPEG-2 in MKV: nothing copies its picture (the h264 one) — a 12 s one, long enough to pause
  files.mpeg2 = path.join(lib, "mpeg2 film.mkv");
  fs.copyFileSync(media.film("mpeg2.mkv", ["-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=12", "-f", "lavfi", "-i", "sine=frequency=330:duration=12",
    "-c:v", "mpeg2video", "-q:v", "4", "-c:a", "ac3", "-shortest"]), files.mpeg2);
  saved = { resolve: scanner.resolve, walkedStat: scanner.walkedStat };
  const ids = { ac3film0001: files.ac3, mpeg2film001: files.mpeg2 };
  scanner.resolve = (id) => (ids[id] ? { kind: "video", path: ids[id] } : null);
  scanner.walkedStat = () => null;
  prepared._internals.setDir(path.join(tmp, "prepared"));
});
test.after(() => {
  if (saved) Object.assign(scanner, saved);
  try { prepared._internals.theStore().flush(); } catch {}
  for (let i = 0; i < 20; i++) { try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); } }
});

const factsOf = (codec, over = {}) => ({
  container: "mkv", width: over.width || 640, height: over.height || 360,
  video: { codec, bitDepth: 8, hdr: null, fps: 25, profile: codec === "h264" ? "High" : "Main" },
  audio: [{ index: 0, codec: "ac3", channels: 1 }],
});

test("the ffmpeg arguments: the copy copies the picture (hvc1 for HEVC), the h264 one encodes with the scale/tone map", () => {
  const c = prepared._internals.argsFor({ src: "in.mkv", tmp: "out.part", kind: "copy", codec: "hevc", audioIndex: 1, threads: 4 });
  assert.ok(c.includes("copy") && c.includes("hvc1"));
  assert.ok(c.includes("0:a:1?"), "the person's track is the one mapped");
  assert.ok(c.includes("+faststart"));
  assert.equal(c[c.indexOf("-c:a:0") + 1], "aac");
  assert.ok(!c.includes("-c:a:1"), "a stereo film: one track");
  const s = prepared._internals.argsFor({ src: "in.mkv", tmp: "out.part", kind: "copy", codec: "hevc", audioIndex: 1, surround: true });
  assert.equal(s.filter((x) => x === "0:a:1?").length, 2, "the same track twice: stereo, and Dolby Digital 5.1");
  assert.deepEqual([s[s.indexOf("-c:a:1") + 1], s[s.indexOf("-b:a:1") + 1], s[s.indexOf("-ac:a:1") + 1]], ["ac3", "640k", "6"]);
  const h = prepared._internals.argsFor({ src: "in.mkv", tmp: "out.part", kind: "h264", vf: "scale=-2:720", threads: 4 });
  assert.equal(h[h.indexOf("-c:v") + 1], "libx264");
  assert.equal(h[h.indexOf("-vf") + 1], "scale=-2:720");
  assert.ok(h.includes("yuv420p"));
  assert.ok(h.includes("-threads"));
});

test("a copy: H.264 + AC-3 MKV → an MP4 with the picture as it was and AAC sound; Chrome gets it, the TV does not need it", { skip: media.skip }, async () => {
  const facts = factsOf("h264");
  const ctl = await prepared.start({ id: "ac3film0001", kind: "copy", label: "AC3 Film", reason: "landed", persons: ["p1"], facts, audioIndex: 0, duration: 4 });
  assert.ok(!ctl.error, ctl.error);
  const r = await ctl.done;
  assert.equal(r.ok, true, JSON.stringify(r));
  const file = prepared.fileFor("ac3film0001", "copy");
  assert.ok(file && fs.existsSync(file));
  const p = probe(file);
  assert.match(p.format.format_name, /mp4/);
  assert.equal(p.streams.find((s) => s.codec_type === "video").codec_name, "h264");
  assert.equal(p.streams.find((s) => s.codec_type === "audio").codec_name, "aac");
  // faststart: the index before the media (a browser shows a frame at once)
  const head = fs.readFileSync(file).subarray(0, 4096).toString("latin1");
  assert.ok(head.indexOf("moov") > 0 && (head.indexOf("mdat") < 0 || head.indexOf("moov") < head.indexOf("mdat")), "moov first");
  // the title read: Chrome would repackage live → it gets the copy
  const original = playpath.decide(facts, CHROME);
  assert.equal(original.mode, "remux");
  const got = prepared.forItem("ac3film0001", CHROME, original);
  assert.equal(got.kind, "copy");
  assert.equal(got.url, "/stream/prepared/ac3film0001?k=copy");
  assert.equal(got.play.mode, "direct");
  // the TV plays the MKV as it is: nothing is swapped
  assert.equal(prepared.forItem("ac3film0001", TV, playpath.decide(facts, TV)), null);
  assert.equal(prepared.list().length, 1);
  assert.ok(prepared.usedBytes() > 0);
});

test("a replaced source never plays the old copy, and the clean-up rule says so", { skip: media.skip }, async () => {
  const before = prepared.sourceOf("ac3film0001");
  const future = new Date(Date.now() + 60 * 1000);
  fs.utimesSync(files.ac3, future, future);
  assert.equal(prepared.fileFor("ac3film0001", "copy"), null);
  assert.deepEqual(prepared.ready("ac3film0001"), []);
  const items = prepared.list();
  const out = plan.cleanup(items, { mtimeOf: (id) => (prepared.sourceOf(id) || {}).mtime ?? null, finished: () => false, partWay: () => false, playing: () => false, wanted: new Set() });
  assert.deepEqual(out.map((x) => x.key), ["ac3film0001|copy"]);
  const freed = prepared.remove("ac3film0001|copy", out[0].why);
  assert.ok(freed > 0);
  assert.equal(prepared.list().length, 0);
  fs.utimesSync(files.ac3, new Date(before.mtime), new Date(before.mtime));
});

test("an h264 one, paused and resumed: MPEG-2 → a 720p H.264 + AAC MP4 Chrome starts directly; a stopped one leaves no file behind", { skip: media.skip }, async () => {
  const pf = playpath.factsOfItem({ container: "mkv", width: 1280, height: 720, video: { codec: "mpeg2video", bitDepth: 8 }, audio: { codec: "ac3", channels: 1 } });
  assert.equal(playpath.decide(pf, CHROME).mode, "transcode");
  const start = () => prepared.start({ id: "mpeg2film001", kind: "h264", label: "MPEG-2 Film", reason: "next", persons: ["p1"], facts: pf, audioIndex: 0, duration: 12, episode: true }, { threads: 1 }); // (one thread: time to pause it)
  const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); } };
  const ctl = await start();
  assert.ok(!ctl.error, ctl.error);
  await until(() => ctl.progress() > 0);
  assert.equal(await ctl.pause(), true, "the process could be paused");
  const at = ctl.progress();
  await new Promise((r) => setTimeout(r, 600)); // (ffmpeg says how far it is twice a second)
  assert.equal(ctl.progress(), at, "nothing moves while paused");
  assert.equal(ctl.paused(), true);
  await ctl.resume();
  const r = await ctl.done;
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = probe(prepared.fileFor("mpeg2film001", "h264"));
  const v = p.streams.find((s) => s.codec_type === "video");
  assert.equal(v.codec_name, "h264");
  assert.equal(v.height, 720, "never upscaled");
  assert.equal(v.pix_fmt, "yuv420p");
  assert.equal(p.streams.find((s) => s.codec_type === "audio").codec_name, "aac");
  const got = prepared.forItem("mpeg2film001", CHROME, playpath.decide(pf, CHROME));
  assert.equal(got.kind, "h264");
  assert.equal(got.height, 720);
  // …and a stop: nothing is kept, not even the .part
  prepared.remove("mpeg2film001|h264");
  const ctl2 = await start();
  await until(() => ctl2.progress() > 0);
  ctl2.stop("someone started watching");
  const r2 = await ctl2.done;
  assert.equal(r2.ok, false);
  assert.equal(r2.stopped, "someone started watching");
  assert.equal(prepared.fileFor("mpeg2film001", "h264"), null);
  assert.deepEqual(fs.readdirSync(prepared.DIR).filter((n) => n.endsWith(".mp4") || n.endsWith(".part")), []);
});

test("a copy that is stuck is a fault, not a wish to stop: it is not tried again at once — and the last step may take its time", { skip: media.skip }, async () => {
  const seams = prepared._internals.seams;
  const was = { ...seams };
  const MIN = 60e3;
  assert.equal(prepared.stallAfter(0.4), 10 * MIN);
  assert.ok(prepared.stallAfter(0.99) >= 60 * MIN, "40 GB are written once more at the end, without a word");
  const looks = [];
  const setI = global.setInterval;
  global.setInterval = (fn, ms, ...a) => { if (ms === 30 * 1000) { looks.push(fn); return { unref() {} }; } return setI(fn, ms, ...a); };
  let now = Date.now(), out, killed = 0;
  seams.now = () => now;
  seams.spawn = () => {
    const child = new (require("events"))();
    out = child.stdout = new (require("events"))();
    child.pid = 0;
    child.kill = () => { killed++; setImmediate(() => child.emit("close", null)); return true; };
    return child;
  };
  try {
    const ctl = await prepared.start({ id: "ac3film0001", kind: "copy", facts: factsOf("h264"), duration: 100 });
    out.emit("data", "out_time_us=99500000\n");
    const pass = (ms) => { for (let i = 0; i < ms; i += MIN / 2) { now += MIN / 2; looks[0](); } }; // (looked at every 30 s)
    pass(20 * MIN);
    assert.equal(killed, 0, "at its last step");
    out.emit("data", "out_time_us=40000000\n");
    now += 7 * 60 * MIN; looks[0]();
    assert.equal(killed, 0, "the computer slept seven hours, and ffmpeg with it");
    pass(9 * MIN);
    assert.equal(killed, 0);
    pass(2 * MIN);
    const r = await ctl.done;
    assert.equal(killed, 1);
    assert.equal(r.ok, false);
    assert.equal(r.stopped, undefined);
    assert.match(r.error, /no progress/);
  } finally { Object.assign(seams, was); global.setInterval = setI; }
});

test("a big one keeps room for its index in front and is written once; should the index not fit, it is no copy, and the next try writes it twice", { skip: media.skip }, async () => {
  const seams = prepared._internals.seams;
  const was = { ...seams };
  const { statSync } = fs;
  const { EventEmitter } = require("events");
  const asked = [];
  let said = "";
  fs.statSync = (p, ...a) => { const st = statSync(p, ...a); if (p === files.ac3) st.size = 20 * 1024 ** 3; return st; };
  seams.spawn = (cmd, args) => {
    asked.push(args);
    const child = Object.assign(new EventEmitter(), { pid: 0, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    setImmediate(() => { fs.writeFileSync(args.at(-1), "x"); child.stderr.emit("data", said); child.emit("close", 0); });
    return child;
  };
  const make = async () => (await prepared.start({ id: "ac3film0001", kind: "copy", facts: factsOf("h264"), duration: 7200 })).done;
  try {
    said = "[mp4 @ 0x4] reserved_moov_size is too small, needed 62385 additional\nError writing trailer: Invalid argument\n";
    assert.equal((await make()).ok, false);
    assert.equal(prepared.list().length, 0);
    said = "";
    assert.equal((await make()).ok, true);
    const [first, second] = asked;
    assert.ok(Number(first[first.indexOf("-moov_size") + 1]) > 14e6 && !first.includes("+faststart"));
    assert.ok(second.includes("+faststart") && !second.includes("-moov_size"));
    prepared.remove("ac3film0001|copy");
  } finally { Object.assign(seams, was); fs.statSync = statSync; }
});

test("half a film is not kept: a drive that drops out while it is read ends ffmpeg as if all were well", { skip: media.skip }, async () => {
  const seams = prepared._internals.seams;
  const was = { ...seams };
  const { EventEmitter } = require("events");
  let said = "";
  seams.spawn = (cmd, args) => {
    const child = Object.assign(new EventEmitter(), { pid: 0, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    setImmediate(() => { fs.writeFileSync(args.at(-1), "half"); child.stderr.emit("data", said); child.emit("close", 0); });
    return child;
  };
  const make = async (words) => { said = words; return (await prepared.start({ id: "ac3film0001", kind: "copy", facts: factsOf("h264"), duration: 100 })).done; };
  try {
    // (the words of ffmpeg 6, 7 and 4, the first as it said them on a disk made to fail)
    for (const words of ["[matroska,webm @ 0x15a1ab00] Read error\nError demuxing input file 0: Input/output error\n/m/a.mkv: Input/output error\n", "[in#0/matroska,webm @ 0x5] Error during demuxing: Stale file handle\n", "/m/a.mkv: Input/output error\n"]) {
      const r = await make(words);
      assert.equal(r.ok, false, words);
      assert.match(r.error, /could not be read to its end/);
    }
    assert.equal(prepared.list().length, 0);
    assert.deepEqual(fs.readdirSync(prepared.DIR).filter((n) => /mp4|part$/.test(n)), []);
    // a film whose own file is damaged or ends too early: its copy is what there is of it
    assert.equal((await make("[matroska,webm @ 0x40] File ended prematurely\nError during demuxing: Invalid data found when processing input\n")).ok, true);
    prepared.remove("ac3film0001|copy");
  } finally { Object.assign(seams, was); }
});

test("a title gone from the library cannot be made; a stray file in the folder is tidied", { skip: media.skip }, async () => {
  const r = await prepared.start({ id: "nosuchtitle1", kind: "copy", facts: factsOf("h264") });
  assert.match(r.error, /no longer in the library/);
  fs.writeFileSync(path.join(prepared.DIR, "stray-1-copy.mp4.part"), "x");
  fs.writeFileSync(path.join(prepared.DIR, "unknown-1-h264.mp4"), "x");
  const t = prepared.reconcile();
  assert.equal(t.removed, 2);
});

test("Windows holds the finished file for a moment (a virus scanner reads it): it is kept, not hours of work thrown away", { skip: media.skip }, async () => {
  const { seams } = prepared._internals;
  const was = { spawn: seams.spawn, rename: fs.renameSync, resolve: scanner.resolve };
  const src = path.join(tmp, "held.mkv");
  fs.writeFileSync(src, "x");
  scanner.resolve = (id) => (id === "held0000001" ? { kind: "video", path: src } : was.resolve(id));
  prepared._internals.setDir(path.join(tmp, "prepared"));
  seams.spawn = (cmd, args) => {
    const child = new (require("events").EventEmitter)();
    child.kill = () => {};
    fs.writeFileSync(args[args.length - 1], "the whole film");
    setImmediate(() => child.emit("close", 0));
    return child;
  };
  let refused = 0;
  fs.renameSync = (from, to) => {
    if (String(from).endsWith("-copy.mp4.part") && refused < 2) { refused++; throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }); }
    return was.rename(from, to);
  };
  try {
    const ctl = await prepared.start({ id: "held0000001", kind: "copy", label: "Held", persons: [], facts: factsOf("h264"), duration: 60 });
    const r = await ctl.done;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(refused, 2);
    assert.equal(fs.readFileSync(prepared.fileFor("held0000001", "copy"), "utf8"), "the whole film");
  } finally {
    seams.spawn = was.spawn; fs.renameSync = was.rename; scanner.resolve = was.resolve;
    prepared.remove(prepared.keyOf("held0000001", "copy"));
  }
});

test("an HDR10 source: the h264 one is tone mapped to SDR (bt709), never a grey 10-bit fold", { skip: media.skip }, async () => {
  const hdr = media.film("hdr.mkv", ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=1", "-f", "lavfi", "-i", "sine=frequency=500:duration=1",
    "-vf", "format=yuv420p10le", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
    "-color_primaries", "bt2020", "-color_trc", "smpte2084", "-colorspace", "bt2020nc", "-c:a", "ac3", "-shortest"]);
  const prevResolve = scanner.resolve;
  scanner.resolve = (id) => (id === "hdrfilm00001" ? { kind: "video", path: hdr } : prevResolve(id));
  try {
    const pf = playpath.factsOfItem({ container: "mkv", width: 640, height: 360, video: { codec: "hevc", bitDepth: 10, hdr: "hdr10", profile: "Main 10" }, audio: { codec: "ac3", channels: 1 } });
    // (the lowest priority there is: on a machine other work keeps busy this
    // waits for idle cores — kept tiny so the test does not wait long)
    const ctl = await prepared.start({ id: "hdrfilm00001", kind: "h264", label: "HDR Film", persons: ["p1"], facts: pf, duration: 1 });
    if (ctl.error && /tone map/.test(ctl.error)) return; // (an ffmpeg without zscale: refused, as it should be)
    assert.ok(!ctl.error, ctl.error);
    const r = await ctl.done;
    assert.equal(r.ok, true, JSON.stringify(r));
    const out = prepared.fileFor("hdrfilm00001", "h264");
    const j = JSON.parse(execFileSync(config.FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,color_transfer,color_primaries", "-of", "json", out], { encoding: "utf-8" })).streams[0];
    assert.equal(j.codec_name, "h264");
    assert.equal(j.pix_fmt, "yuv420p");
    assert.notEqual(j.color_transfer, "smpte2084", "no PQ tag left on an 8-bit picture");
  } finally {
    scanner.resolve = prevResolve;
  }
});
