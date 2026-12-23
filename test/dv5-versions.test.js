// The curves of a Dolby Vision profile 5 file, kept between two evenings: the library's
// round (media/dv5.js) makes what is missing and throws away what belongs to nothing,
// and a film's second version is a file of the library too.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

test("a Dolby Vision version beside another one keeps its curves", async () => {
  const { S, movies, config } = H;
  config.FFMPEG = config.FFMPEG || "ffmpeg"; // (nothing is started: the curves are there)
  const dv5 = S("media/dv5");
  const { keyOf, DIR, sweep } = dv5._internals;
  S("media/tonemap").probeDv5 = async () => ({ ok: true });
  const dir = path.join(movies, "Two Versions (2024)");
  fs.mkdirSync(dir, { recursive: true });
  const files = ["Two Versions (2024) 1080p.mkv", "Two Versions (2024) 2160p.mkv"].map((n, i) => {
    const file = path.join(dir, n);
    fs.writeFileSync(file, Buffer.alloc(1000 + i, 1));
    return file;
  });
  S("media/metadata")._store.data[files[1]] = { video: { codec: "hevc", hdr: "dolby-vision", dvProfile: 5 }, duration: 6000, audioStreams: [], subtitleStreams: [] };
  S("media/scanner").scan();
  assert.equal(S("media/scanner").index.movies.length, 1, "one film, two versions");

  // read some evenings ago; and what is left of a film that is gone
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  const kept = (name) => {
    const d = path.join(DIR(), name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "index.json"), JSON.stringify({ v: 1, dir: d, cuts: 0, why: "no RPU" }));
    fs.utimesSync(d, old, old);
    return d;
  };
  const [its, gone] = [kept(keyOf(files[1], fs.statSync(files[1]))), kept("gone")];
  await sweep();
  assert.equal(fs.existsSync(gone), false, "the curves of a film that is gone go");
  assert.equal(fs.existsSync(its), true, "those of the second version stay: without them the next evening starts by reading the whole file again");
});
