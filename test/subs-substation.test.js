// A SubStation track inside a film (anime has them) as a player gets it: the words, and nothing of
// what only a SubStation player knows how to draw. Real ffmpeg; skipped without.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();
const skip = !H.config.ffmpegAvailable && "no ffmpeg";

const at = (s) => `0:00:${String(s).padStart(2, "0")}.00`;
const EVENTS = [
  "{\\an8}Hello\\N\\Nthere",
  "{\\pos(10,10)\\p1}m 0 0 l 1280 0 1280 720 0 720{\\p0}",
  "שלום\\hלכם {who says it?}",
  "m, as in \"m 0 0\"",
  "{\\pos(0,0)\\p1}m -5.5 0 b 10 0 10 20 0 20 c{\\p0}",
  "{\\i1}The end{\\i0}",
];
const WANT = [
  "WEBVTT",
  "00:00.000 --> 00:02.000\nHello\nthere",
  "00:02.000 --> 00:04.000\nשלום לכם ",
  "00:03.000 --> 00:05.000\nm, as in \"m 0 0\"",
  "00:05.000 --> 00:07.000\n<i>The end</i>",
].join("\n\n") + "\n";

let film, base, subtitles;
before(async () => {
  if (skip) return;
  const ass = path.join(H.movies, "track.ass");
  film = path.join(H.movies, "Anime.mkv");
  fs.writeFileSync(ass, `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${EVENTS.map((text, i) => `Dialogue: 0,${at(i)},${at(i + 2)},Default,,0,0,0,,${text}`).join("\n")}\n`);
  const r = spawnSync(H.config.FFMPEG, ["-v", "error", "-y", "-i", ass, "-c:s", "copy", film], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  await H.S("media/metadata").probeAsync(film);
  subtitles = H.S("media/subtitles");
  const app = require("express").Router();
  app.get("/sub", (req, res) => subtitles.serveEmbedded(film, 0, res));
  base = await H.listen(app);
});

test("while it is read, out of the cache, for AirPlay and for the background: the same words", { skip }, async () => {
  const get = async () => (await fetch(`${base}/sub`)).text();
  const [first, waited] = await Promise.all([get(), get()]);
  assert.equal(first, WANT, "as it is read");
  assert.equal(waited, WANT, "who waited for that");
  assert.equal(await get(), WANT, "out of the cache");
  assert.equal(await subtitles.vttText({ videoPath: film, trackIndex: 0 }), WANT, "AirPlay");
  assert.deepEqual(await subtitles.extractAll(film, [0]), { 0: WANT }, "the background");
});
