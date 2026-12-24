// Embedded text tracks are extracted in ONE read of the file: the first
// request for any of them fills the cache for all of the file's text tracks,
// and requests for the others while that read runs wait on it instead of
// starting a read of their own (media/subtitles.js extractEmbedded). It used
// to be one whole-file ffmpeg per track — 43 at once for a series episode
// whose player fetched every track at its start. Real ffmpeg; skipped without.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const { execFileSync } = require("child_process");
const express = require("express");

const config = require("../src/config");
const HAVE_FFMPEG = !!config.FFMPEG && config.ffmpegAvailable;
const realCache = config.CACHE_DIR;
let tmp, film, server, base, subtitles, spawned;
const pids = [];
const lowered = [];

const srt = (tag) => {
  let out = "";
  for (let i = 0, n = 1; i < 18; i += 3, n++) out += `${n}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i + 2).padStart(2, "0")},000\n${tag} line ${n}\n\n`;
  return out;
};

before(async () => {
  if (!HAVE_FFMPEG) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-subs1-"));
  config.CACHE_DIR = path.join(tmp, "cache");
  fs.mkdirSync(config.CACHE_DIR, { recursive: true });
  const subs = ["alpha", "bravo", "charlie"].map((t) => { const f = path.join(tmp, `${t}.srt`); fs.writeFileSync(f, srt(t)); return f; });
  film = path.join(tmp, "film.mkv");
  execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=160x120:r=10", ...subs.flatMap((s) => ["-i", s]), "-t", "20",
    "-map", "0:v", "-map", "1", "-map", "2", "-map", "3", "-c:v", "libx264", "-preset", "ultrafast", "-c:s", "srt", film], { windowsHide: true });
  subtitles = require("../src/media/subtitles");
  subtitles._deps.textTracks = () => [0, 1, 2];
  const realSpawn = subtitles._deps.spawn;
  spawned = [];
  subtitles._deps.spawn = (cmd, args, o) => { spawned.push(args.filter((a) => /^0:s:\d+$/.test(a))); const c = realSpawn(cmd, args, o); pids.push(c.pid); return c; };
  const realLower = subtitles._deps.lower;
  subtitles._deps.lower = (pid) => { lowered.push(pid); return realLower(pid); };
  const app = express();
  app.use(require("compression")({ threshold: 0, filter: require("../src/lib/compressible").filter }));
  app.get("/e/:t", (req, res) => subtitles.serveEmbedded(film, parseInt(req.params.t, 10), res));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (!HAVE_FFMPEG) return;
  await new Promise((r) => server.close(r));
  config.CACHE_DIR = realCache;
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const get = (p) => new Promise((resolve, reject) => {
  http.get(base + p, (res) => {
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString("utf8") }));
  }).on("error", reject);
});

test("three tracks asked for at once: one read of the file, each answered with its own cues", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  spawned.length = 0;
  const [a, b, c] = await Promise.all([get("/e/0"), get("/e/1"), get("/e/2")]);
  assert.equal(spawned.length, 1, `ffmpeg runs: ${JSON.stringify(spawned)}`);
  assert.deepEqual(spawned[0], ["0:s:0", "0:s:1", "0:s:2"]);
  assert.deepEqual(lowered, pids, "the read runs at the lowest priority");
  for (const [r, tag] of [[a, "alpha"], [b, "bravo"], [c, "charlie"]]) {
    assert.equal(r.status, 200);
    assert.match(r.text, /^WEBVTT/);
    assert.match(r.text, new RegExp(`${tag} line 1`));
    assert.doesNotMatch(r.text, /alpha|bravo|charlie/.test(tag) ? new RegExp(["alpha", "bravo", "charlie"].filter((t) => t !== tag).join("|")) : /x^/);
  }
});

test("a track of a file already read is served from the cache: no ffmpeg", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  spawned.length = 0;
  const r = await get("/e/2");
  assert.equal(r.status, 200);
  assert.match(r.text, /charlie line 3/);
  assert.equal(spawned.length, 0);
});

test("the folder of tracks taken out of films keeps to its number: the oldest go", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  const dir = path.join(config.CACHE_DIR, "vtt");
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  for (let i = 0; i < 40; i++) {
    const f = path.join(dir, `old${i}.vtt`);
    fs.writeFileSync(f, "WEBVTT");
    fs.utimesSync(f, 1e9 + i, 1e9 + i);
  }
  Object.assign(subtitles._deps.keep || {}, { max: 30, down: 20 });
  assert.equal((await get("/e/0")).status, 200);
  const left = () => fs.readdirSync(dir).filter((f) => f.startsWith("old"));
  for (const end = Date.now() + 5000; left().length > 20 && Date.now() < end;) await new Promise((r) => setTimeout(r, 20));
  assert.ok(left().length <= 20, `${left().length} old ones are still there`);
  assert.ok(left().includes("old39.vtt") && !left().includes("old0.vtt"));
});

test("a sibling that cannot be written (no such stream): the asked track alone, still served", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  // a fresh cache: nothing of this file read yet
  for (const f of fs.readdirSync(path.join(config.CACHE_DIR, "vtt"))) fs.rmSync(path.join(config.CACHE_DIR, "vtt", f));
  subtitles._deps.textTracks = () => [0, 1, 7];
  spawned.length = 0;
  const r = await get("/e/1");
  assert.equal(r.status, 200);
  assert.match(r.text, /bravo line 2/);
  assert.equal(spawned.length, 2, "the combined read, then the asked track alone");
  assert.deepEqual(spawned[1], ["0:s:1"]);
  subtitles._deps.textTracks = () => [0, 1, 2];
});

test("a track as TEXT (AirPlay, Resync): had too when one of the others cannot be written and it is read alone", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  subtitles.clearCache();
  subtitles._deps.textTracks = () => [0, 1, 2, 9];
  try {
    assert.match(String(await subtitles.vttText({ videoPath: film, trackIndex: 1 })), /bravo line 6/);
  } finally {
    subtitles._deps.textTracks = () => [0, 1, 2];
  }
});

test("the cache folder's drive is full: the viewer has the whole track, and no half of it is kept for the next one", { skip: !HAVE_FFMPEG && "no ffmpeg", timeout: 30000 }, async () => {
  subtitles.clearCache();
  const real = fs.createWriteStream;
  fs.createWriteStream = (file) => {
    const out = real(file);
    out._write = (chunk, _, done) => done(Object.assign(new Error("no space left on device"), { code: "ENOSPC" }));
    out._writev = null;
    return out;
  };
  try {
    assert.match((await get("/e/0")).text, /alpha line 6/);
  } finally {
    fs.createWriteStream = real;
  }
  assert.match((await get("/e/0")).text, /alpha line 6/, "asked again");
});

// (more than the pipes between ffmpeg and here hold)
test("the drive is full and the track is a long one: it goes on to the last line", { skip: !HAVE_FFMPEG && "no ffmpeg", timeout: 30000 }, async () => {
  const text = path.join(tmp, "long.srt");
  const at = (n) => new Date(n * 1000).toISOString().slice(11, 19) + ",000";
  fs.writeFileSync(text, Array.from({ length: 4000 }, (_, i) => `${i + 1}\n${at(i)} --> ${at(i + 1)}\nline ${i} ${"of a long story ".repeat(10)}\n`).join("\n"));
  const long = path.join(tmp, "long.mkv");
  execFileSync(config.FFMPEG, ["-v", "error", "-i", text, "-c:s", "srt", long], { windowsHide: true });
  const real = fs.createWriteStream;
  fs.createWriteStream = (file) => {
    const out = real(file);
    out._write = (chunk, _, done) => done(Object.assign(new Error("no space left on device"), { code: "ENOSPC" }));
    out._writev = null;
    return out;
  };
  try {
    const text = await new Promise((done) => {
      const res = Object.assign(new PassThrough(), { setHeader() {} });
      let all = "";
      res.on("data", (d) => { all += d; }).on("end", () => done(all));
      subtitles.serveEmbedded(long, 0, res);
    });
    assert.match(text, /line 3999 /);
  } finally {
    fs.createWriteStream = real;
  }
});

test("the drive is full half-way and ffmpeg ends over the other tracks: the asked one is read on alone, nothing twice", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  const copy = path.join(tmp, "copy.mkv");
  fs.copyFileSync(film, copy);
  const { spawn, lower } = subtitles._deps;
  const runs = [];
  subtitles._deps.lower = () => {};
  subtitles._deps.spawn = (_, args) => {
    runs.push(args.filter((a) => /^0:s:\d+$/.test(a)));
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    const first = runs.length === 1;
    setImmediate(() => {
      p.stdout.end(first ? "WEBVTT\n\n00:01.000 --> 00:02.000\none\n" : "WEBVTT\n\n00:01.000 --> 00:02.000\none\n\n00:03.000 --> 00:04.000\ntwo\n");
      p.stdout.on("end", () => setImmediate(() => p.emit("close", first ? 1 : 0)));
    });
    return p;
  };
  try {
    const text = await new Promise((done) => {
      const res = Object.assign(new PassThrough(), { setHeader() {}, headersSent: true });
      let all = "";
      res.on("data", (d) => { all += d; }).on("end", () => done(all));
      subtitles.serveEmbedded(copy, 1, res);
    });
    assert.equal(text, "WEBVTT\n\n00:01.000 --> 00:02.000\none\n\n00:03.000 --> 00:04.000\ntwo\n");
    assert.deepEqual(runs, [["0:s:1", "0:s:0", "0:s:2"], ["0:s:1"]]);
  } finally {
    Object.assign(subtitles._deps, { spawn, lower });
  }
});

test("a film of 60 GB on a USB drive is half an hour's reading: not stopped after ten minutes, and still not left for ever", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async (t) => {
  const big = path.join(tmp, "big.mp4");
  fs.writeFileSync(big, "x");
  const { spawn, lower } = subtitles._deps;
  const stat = fs.statSync;
  let stopped = 0;
  subtitles._deps.lower = () => {};
  subtitles._deps.spawn = () => Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() { stopped++; } });
  fs.statSync = (p, o) => (p === big ? Object.assign(stat(p, o), { size: 60e9 }) : stat(p, o));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    subtitles.serveEmbedded(big, 0, Object.assign(new PassThrough(), { setHeader() {} }));
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(40 * 60 * 1000);
    assert.equal(stopped, 0);
    t.mock.timers.tick(20 * 60 * 1000);
    assert.equal(stopped, 1);
  } finally {
    fs.statSync = stat;
    Object.assign(subtitles._deps, { spawn, lower });
  }
});

test("the film's drive drops out half way: ffmpeg calls it a success, but half the subtitles are not kept as all of them", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  const vtt = path.join(config.CACHE_DIR, "vtt");
  fs.mkdirSync(vtt, { recursive: true });
  for (const f of fs.readdirSync(vtt)) fs.rmSync(path.join(vtt, f));
  const spawn = subtitles._deps.spawn;
  // (ffmpeg 6, word for word, on a file that could be read to its middle)
  subtitles._deps.spawn = (cmd, args) => {
    const { PassThrough } = require("stream");
    const child = Object.assign(new (require("events"))(), { pid: process.pid, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    for (const f of args.filter((a) => /\.part$/.test(a))) fs.writeFileSync(f, "WEBVTT\n\n00:00.000 --> 00:02.000\nhalf line 1\n\n");
    child.stdout.write("WEBVTT\n\n00:00.000 --> 00:02.000\nalpha line 1\n\n");
    child.stderr.write("Error demuxing input file 0: Input/output error\nfilm.mkv: Input/output error\n");
    setTimeout(() => child.emit("close", 0), 50);
    return child;
  };
  try { assert.match((await get("/e/0")).text, /alpha line 1/); } finally { subtitles._deps.spawn = spawn; }
  // (the answer is out a moment before the last half file is thrown away)
  for (let i = 0; i < 40 && fs.readdirSync(vtt).length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fs.readdirSync(vtt), []);
  // the drive is back
  assert.match((await get("/e/0")).text, /alpha line 6/);
  assert.match((await get("/e/2")).text, /charlie line 6/);
});

// The apps put up what has come so far: a film of 8 GB on a slow disk takes a minute to read.
test("a line goes out when it is found, not at the end of the read", { skip: !HAVE_FFMPEG && "no ffmpeg" }, async () => {
  for (const f of fs.readdirSync(path.join(config.CACHE_DIR, "vtt"))) fs.rmSync(path.join(config.CACHE_DIR, "vtt", f));
  // (a disk that needs four seconds for this film)
  const spawn = subtitles._deps.spawn;
  subtitles._deps.spawn = (cmd, args, o) => spawn(cmd, [...args.slice(0, args.indexOf("-i")), "-readrate", "5", ...args.slice(args.indexOf("-i"))], o);
  try {
    const t0 = Date.now();
    const at = await new Promise((resolve, reject) => {
      const seen = {};
      http.get(`${base}/e/0`, { headers: { "Accept-Encoding": "gzip" } }, (res) => {
        assert.equal(res.headers["content-encoding"], undefined);
        let text = "";
        res.on("data", (d) => { text += d; for (const n of [1, 6]) if (!seen[n] && text.includes(`alpha line ${n}`)) seen[n] = Date.now() - t0; });
        res.on("end", () => resolve({ ...seen, end: Date.now() - t0 }));
      }).on("error", reject);
    });
    assert.ok(at[1] < at.end - 1500, `first line, sixth, end: ${JSON.stringify(at)}`);
  } finally {
    subtitles._deps.spawn = spawn;
  }
});
