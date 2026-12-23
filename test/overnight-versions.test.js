// The night prepares what tomorrow needs (src/media/overnight.js). Of a film with several
// files that is the one a person chose to play: their apps open no other.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

test("the version a person chose is made ready, not the other one", async () => {
  const { S, movies } = H;
  const profiles = S("profiles"), scanner = S("media/scanner"), avcaps = S("media/avcaps"), overnight = S("media/overnight");
  const dir = path.join(movies, "Two Versions (2024)");
  fs.mkdirSync(dir, { recursive: true });
  const put = (n, codec, height) => {
    const file = path.join(dir, `Two Versions (2024) ${n}.mkv`);
    fs.writeFileSync(file, Buffer.alloc(1000, 1));
    S("media/metadata")._store.data[file] = { duration: 6000, width: height * 16 / 9, height, video: { codec, profile: codec === "hevc" ? "Main 10" : "High", bitDepth: codec === "hevc" ? 10 : 8 }, audioStreams: [{ index: 0, codec: "ac3", channels: 6 }], subtitleStreams: [] };
  };
  put("1080p", "h264", 1080);
  put("2160p", "hevc", 2160);
  S("media/imdb").remember("Two Versions", "movie", 2024, "tt7000001");
  scanner.scan();
  const [film] = scanner.index.movies;
  const files = [film.id, ...film.copies];
  assert.equal(files.length, 2);

  const chrome = avcaps.normalize({ client: "web", model: "Chrome", video: { h264: { profiles: ["main", "high"] } }, audio: { decode: ["aac", "opus"] }, containers: { mp4: ["h264"] } });
  avcaps.lookup = () => chrome;
  const now = Date.now();
  overnight._internals.setState({ data: { devices: { "p-dana": { [avcaps.idOf(chrome)]: now } }, ahead: [], runs: [] }, save() {} });
  profiles._internals.store.data.profiles.push({ id: "p-dana", name: "Dana", color: "#112233", avatar: "x" });
  profiles.setProgress("p-dana", files[0], 1500, 6000);
  for (const id of files) {
    S("media/versions").choose("p-dana", id);
    assert.deepEqual((await overnight.gatherWants(now)).wants.map((w) => w.id), [id], `chosen: ${scanner.findById(id).height}p`);
  }
});
