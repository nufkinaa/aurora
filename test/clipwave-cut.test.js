// A cut for Clipwave out of an HEVC film: the picture is copied, and Apple's players only
// open HEVC in an MP4 under the name "hvc1" (ffmpeg writes "hev1" when it is not told).
// (The rest of the Clipwave API: test/server-routes.test.js.)
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();
const { skip, film, picture, tone, x264 } = require("./support/media");

test("a cut of an HEVC film is called hvc1, one of an H.264 film avc1", { skip }, async () => {
  const { S, movies, config } = H;
  const made = {
    hvc1: film("hevc.mkv", [...picture(4), ...tone(4), "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:keyint=24", "-pix_fmt", "yuv420p", "-c:a", "aac"]),
    avc1: film("h264.mkv", [...picture(4), ...tone(4), ...x264(24), "-c:a", "aac"]),
  };
  const scanner = S("media/scanner");
  const files = {};
  for (const [tag, from] of Object.entries(made)) {
    const dir = path.join(movies, `Film ${tag} (2020)`);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(from, (files[tag] = path.join(dir, `Film ${tag} (2020).mkv`)));
    await S("media/metadata").probeAsync(files[tag]);
  }
  scanner.scan();
  const base = await H.listen("routes/clipwave");
  const headers = { Authorization: `Bearer ${S("lib/clipwavetokens").create("test").token}` };
  for (const [tag, file] of Object.entries(files)) {
    const r = await fetch(`${base}/clipwave/v1/items/${scanner.idForPath(file)}/clip?start=0&end=3`, { headers });
    assert.equal(r.status, 200);
    const cut = path.join(H.root, `${tag}.mp4`);
    fs.writeFileSync(cut, Buffer.from(await r.arrayBuffer()));
    const says = execFileSync(config.FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_tag_string", "-of", "csv=p=0", cut], { encoding: "utf8" }).trim();
    assert.equal(says, tag);
  }
});
