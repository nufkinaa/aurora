// The clock of an iPhone's copy from the middle of a film (media/streamprobe.js fmp4ClockBase):
// which second of the film its first picture is. The player reads the playlist again every few
// seconds, and the film is not looked into again for that.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../src/config");
const streamprobe = require("../src/media/streamprobe");
const media = require("./support/media");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-fmp4-clock-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("real ffmpeg: read once per job; an answer that was not there yet is asked for again", { skip: media.skip }, async () => {
  const film = path.join(tmp, "film.mkv");
  fs.copyFileSync(media.steady(), film);
  const dir = path.join(tmp, "job");
  fs.mkdirSync(dir);
  assert.equal(await streamprobe.fmp4ClockBase(film, dir, 20), null, "nothing made yet");
  execFileSync(config.FFMPEG, ["-v", "error", "-noaccurate_seek", "-ss", "20", "-i", film, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-c:a", "aac",
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "event", "-hls_segment_type", "fmp4", "-hls_segment_filename", "seg%05d.m4s", "index.m3u8"], { cwd: dir, windowsHide: true });
  const base = await streamprobe.fmp4ClockBase(film, dir, 20);
  assert.ok(base > 17 && base <= 18.01, `a keyframe every 3 s: ${base}`);
  fs.rmSync(film); // (whoever looks into it now finds nothing)
  assert.equal(await streamprobe.fmp4ClockBase(film, dir, 20), base);
  // …as long as the film's own clock begins where it did
  assert.equal(await streamprobe.fmp4ClockBase(film, dir, 20, 1.5), null);
});
