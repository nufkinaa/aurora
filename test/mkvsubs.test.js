// The text tracks inside a Matroska film are taken out by the film's own index
// (media/mkvsubs.js) and not by reading the whole film: the same WebVTT to the last byte,
// ffmpeg never opens the film; and where the index is not to be trusted, half-way too, the
// film is read as before. Real ffmpeg; skipped without.
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { PassThrough } = require("stream");
const { execFileSync } = require("child_process");
const express = require("express");

const config = require("../src/config");
const mkvsubs = require("../src/media/mkvsubs");
const metadata = require("../src/media/metadata");
const subtitles = require("../src/media/subtitles");
const skip = !(config.FFMPEG && config.ffmpegAvailable) && "no ffmpeg";

let dir, film, server, base;
const real = { ...subtitles._deps };
const spawned = []; // the arguments of every run that answers a player

const time = (s) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace(".", ",");
// a line every 4 s for a minute and a half; every fifth has a second one at the same instant (not in Russian)
const LINES = 22;
const srt = (tag, from = 1) => {
  const out = [];
  for (let i = 0; i < LINES; i++) {
    out.push([from + i * 4, `${tag} ${i}`]);
    if (i % 5 === 0 && tag !== "Привет") out.push([from + i * 4, `${tag} ${i}, somebody else`]);
  }
  return out.map(([t, text], n) => `${n + 1}\n${time(t)} --> ${time(t + 1)}\n${text}\n`).join("\n");
};
// (a film weighs something between two lines, or reading all of it is the quicker way)
const make = (name, extra = [], { apart = 0, picture = ["-c:v", "mjpeg", "-q:v", "2"] } = {}) => {
  const files = ["Hello", "שלום", "Привет"].map((t, i) => { const f = path.join(dir, `${i}.srt`); fs.writeFileSync(f, srt(t, 1 + i * apart)); return f; });
  const out = path.join(dir, name);
  execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=480x270:r=10:d=92", ...files.flatMap((f) => ["-i", f]),
    "-map", "0:v", "-map", "1", "-map", "2", "-map", "3", ...picture, "-c:s:0", "srt", "-c:s:1", "ass", "-c:s:2", "srt", ...extra, out], { windowsHide: true });
  return out;
};
const get = (url) => new Promise((resolve, reject) => {
  http.get(base + url, (res) => {
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString("utf8") }));
  }).on("error", reject);
});
// the tracks as ffmpeg reads them out of the whole film
const whole = async (file) => {
  subtitles.clearCache();
  subtitles._deps.openLines = async () => null;
  const all = await subtitles.extractAll(file, [0, 1, 2]);
  subtitles._deps.openLines = real.openLines;
  subtitles.clearCache();
  return all;
};
const taken = (file, indices, opts) => { const out = [...mkvsubs._read(file, indices, opts)]; return out.length ? out[0].indices : null; };

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-mkvsubs-"));
  film = make("film.mkv");
  await metadata.probeAsync(film);
  subtitles._deps.spawn = (cmd, args, o) => { spawned.push(args); return real.spawn(cmd, args, o); };
  const app = express();
  app.get("/e/:t", (req, res) => subtitles.serveEmbedded(req.query.file || film, Number(req.params.t), res));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (skip) return;
  Object.assign(subtitles._deps, real);
  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("by the index: every track as the whole film gives it, two lines at one instant too, and ffmpeg never opens the film", { skip }, async () => {
  const want = await whole(film);
  assert.match(want[1], /שלום 0, somebody else/);
  assert.deepEqual(await subtitles.extractAll(film, [0, 1, 2]), want, "for the background");
  subtitles.clearCache();
  spawned.length = 0;
  const [b, a, c] = await Promise.all([get("/e/1"), get("/e/0"), get("/e/2")]);
  assert.deepEqual([a.text, b.text, c.text], [want[0], want[1], want[2]], "for a player");
  assert.equal(spawned.length, 1, "one run for the three");
  assert.ok(!spawned[0].includes(film), "the film is not read");
});

test("a film whose clock does not begin at 0: the lines stay where they are in the film", { skip }, async () => {
  const late = make("late.mkv", ["-output_ts_offset", "7.5"]);
  const meta = await metadata.probeAsync(late);
  assert.ok(meta.start > 5, `starts at ${meta.start}`);
  const want = await whole(late);
  assert.match(want[0], /^WEBVTT\n\n00:01\.\d+ --> /);
  let lines = null;
  subtitles._deps.openLines = async (...a) => (lines = await real.openLines(...a));
  assert.deepEqual(await subtitles.extractAll(late, [0, 1, 2]), want);
  assert.deepEqual(lines.indices, [0, 1, 2], "by the index");
  subtitles._deps.openLines = real.openLines;
});

test("a better copy took the film's place and nobody has looked at it yet: its lines at their own times", { skip }, async () => {
  const late = path.join(dir, "late.mkv"); // (the one before, known and all)
  fs.copyFileSync(film, late);
  fs.utimesSync(late, new Date(), new Date(Date.now() + 5000));
  assert.match((await subtitles.extractAll(late, [0]))[0], /^WEBVTT\n\n00:01\.000 --> /);
});

test("the index is believed only when it has every line", { skip }, async () => {
  assert.deepEqual(taken(film, [2, 0]), [2, 0], "ffmpeg's own files");
  assert.equal(taken(film, [0], { count: 2 }), null, "the probe saw other tracks");
  // (mkvmerge writes how many lines a track has)
  const short = make("counted.mkv", ["-metadata:s:s:2", `NUMBER_OF_FRAMES=${LINES + 1}`]);
  assert.equal(taken(short, [2, 0]), null, "fewer entries than lines");
  assert.deepEqual(taken(short, [0, 2]), [0], "another track of it");
  assert.deepEqual(taken(make("counted.mkv", ["-metadata:s:s:2", `NUMBER_OF_FRAMES=${LINES}`]), [2]), [2]);
  const broken = path.join(dir, "broken.mkv");
  const b = fs.readFileSync(film);
  b.fill(0, b.indexOf("Hello 12") - 40, b.indexOf("Hello 12") + 8);
  fs.writeFileSync(broken, b);
  assert.throws(() => taken(broken, [0]), /not the line/);
  await metadata.probeAsync(broken);
  const want = await whole(broken);
  assert.deepEqual(await subtitles.extractAll(broken, [0, 1, 2]), want, "a damaged film is read as before");
});

test("a second line at the same instant that the index leaves out is found behind the first", { skip }, async () => {
  const { walk, readUint, CUES } = mkvsubs._ebml;
  const b = fs.readFileSync(film);
  const at = b.lastIndexOf(Buffer.from("1c53bb6b", "hex"));
  let left = 0;
  walk(b, at, b.length, (id, d, n) => {
    if (id !== CUES) return false;
    let last = "";
    walk(b, d, d + n, (_, d1, n1) => {
      let time = 0;
      walk(b, d1, d1 + n1, (x, d2, n2) => {
        if (x === 0xb3) time = readUint(b, d2, n2);
        if (x !== 0xb7) return;
        let track = 0;
        walk(b, d2, d2 + n2, (y, d3, n3) => { if (y === 0xf7) track = readUint(b, d3, n3); });
        const same = `${time} ${track}`;
        if (same === last) { b[d2 - 2] === 0xb7 ? (b[d2 - 2] = 0xec) : assert.fail("a longer head"); left++; }
        last = same;
      });
    });
    return false;
  });
  const thin = path.join(dir, "thin.mkv");
  fs.writeFileSync(thin, b);
  await metadata.probeAsync(thin);
  assert.deepEqual(taken(thin, [0, 1, 2]), [0, 1, 2]);
  const got = await subtitles.extractAll(thin, [0, 1, 2]);
  assert.deepEqual(got, await whole(film), `${left} entries taken out`);
});

test("so many lines that reading the whole film is quicker: the track asked for alone, or none", { skip }, () => {
  assert.deepEqual(taken(film, [1, 0, 2]), [1, 0, 2]);
  assert.deepEqual(taken(make("apart.mkv", [], { apart: 1.3 }), [1, 0, 2]), [1]);
  assert.equal(taken(make("small.mkv", [], { picture: ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "35"] }), [1, 0, 2]), null);
});

test("the index fails half-way: the player gets the rest out of the film, nothing twice", { skip }, async () => {
  const want = await whole(film);
  const pieces = [...mkvsubs._read(film, [0, 1, 2])].slice(1);
  subtitles._deps.openLines = async () => {
    const mkv = new PassThrough();
    const all = Buffer.concat(pieces);
    mkv.write(all.subarray(0, Math.floor(all.length / 2)));
    setTimeout(() => mkv.destroy(new Error("not the line the index says")), 1500);
    return { indices: [0, 1, 2], mkv };
  };
  spawned.length = 0;
  const [a, b] = await Promise.all([get("/e/0"), get("/e/2")]);
  subtitles._deps.openLines = real.openLines;
  assert.equal(a.text, want[0]);
  assert.equal(b.text, want[2], "who waited for another track");
  assert.deepEqual(spawned.map((x) => x.includes(film)), [false, true]);
  subtitles.clearCache();
});

test("only the asked track comes by the index: who waits for the others gets them out of one read of the film", { skip }, async () => {
  const want = await whole(film);
  subtitles._deps.openLines = (file, indices, o) => real.openLines(file, indices.slice(0, 1), o);
  spawned.length = 0;
  const [a, b, c] = await Promise.all([get("/e/0"), get("/e/1"), get("/e/2")]);
  subtitles._deps.openLines = real.openLines;
  assert.deepEqual([a.text, b.text, c.text], [want[0], want[1], want[2]]);
  assert.deepEqual(spawned.map((x) => x.includes(film)), [false, true]);
  assert.deepEqual(spawned[1].filter((x) => /^0:s:/.test(x)), ["0:s:1", "0:s:2"]);
});
