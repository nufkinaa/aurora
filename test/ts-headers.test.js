// H.264 copied into MPEG-TS, both paths, a real ffmpeg: every piece says how its picture
// is decoded, also in a film with open groups, where only the first keyframe is an IDR
// picture. Such a film resumed on a copy showed nothing: the website gave up after three
// seconds and had it converted, a TV had the sound alone. Skipped without ffmpeg (CI).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const express = require("express");

const config = require("../src/config");
const scanner = require("../src/media/scanner");
const skip = !(config.FFMPEG && config.ffmpegAvailable) && "no ffmpeg";
let tmp, server, base;
const FILMS = ["open.mkv", "open.mp4"];

before(async () => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-tsheaders-"));
  config.CACHE_DIR = path.join(tmp, "cache");
  fs.mkdirSync(config.CACHE_DIR, { recursive: true });
  for (const name of FILMS) {
    execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=24", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-t", "30",
      "-c:v", "libx264", "-preset", "fast", "-bf", "2", "-x264-params", "open-gop=1:keyint=48:min-keyint=48:scenecut=0", "-c:a", "aac", path.join(tmp, name)], { windowsHide: true });
    await require("../src/media/metadata").probeAsync(path.join(tmp, name));
  }
  scanner.resolve = (id) => (FILMS.includes(id) ? { kind: "video", path: path.join(tmp, id) } : null);
  const app = express();
  app.use(require("../src/routes/stream"));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (skip) return;
  const jit = require("../src/media/jit");
  for (const d of [...jit._internals.jobs.keys()]) jit._internals.dropJob(d);
  await new Promise((r) => server.close(r));
});

const get = async (p) => { const r = await fetch(base + p); assert.equal(r.status, 200, p); return Buffer.from(await r.arrayBuffer()); };
const names = (playlist) => playlist.toString().split("\n").filter((l) => /^seg\d{5}\.ts/.test(l));
const said = (ts, what) => {
  const kinds = [];
  for (let i = 0; i < ts.length - 4 && kinds.length < 12; i++) if (ts[i] === 0 && ts[i + 1] === 0 && ts[i + 2] === 1 && ts[i + 3] < 0xbc) kinds.push(ts[i + 3] & 31);
  const slice = kinds.findIndex((k) => k === 1 || k === 5);
  assert.ok(slice > 0, what);
  for (const k of [7, 8]) assert.ok(kinds.slice(0, slice).includes(k), `${what}: ${kinds.join(" ")}`);
};

test("the whole-film playlist: resumed in the middle, then a skip back", { skip }, async () => {
  for (const id of FILMS) {
    const segs = names(await get(`/stream/transcode/${id}/jit/index.m3u8`));
    assert.ok(segs.length >= 4, id);
    for (const k of [2, 3, 1]) said(await get(`/stream/transcode/${id}/jit/${segs[k]}`), `${id} piece ${k}`);
  }
});

test("the copy from a place on (TV, phone, a converted sound)", { skip }, async () => {
  const remux = require("../src/media/remux");
  for (const id of FILMS) {
    const dir = await remux.ensure(path.join(tmp, id), id, { vcodec: "copy", ss: 9, seek: true });
    const list = path.join(dir, "index.m3u8");
    for (let i = 0; i < 100 && !/ENDLIST/.test(fs.readFileSync(list, "utf8")); i++) await new Promise((r) => setTimeout(r, 100));
    const segs = names(fs.readFileSync(list));
    assert.ok(segs.length >= 3, id);
    segs.forEach((s, k) => said(fs.readFileSync(path.join(dir, s)), `${id} piece ${k}`));
  }
});
