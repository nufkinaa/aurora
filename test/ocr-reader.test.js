// The reader of picture subtitles (tools/bitmap-subs-to-srt.py) on a Blu-ray's track made here:
// real ffmpeg, only the reading of letters is left out.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./support/home")();

const ready = H.config.ffmpegAvailable && H.config.PYTHON;
const skip = ready ? false : "ffmpeg or Python is not installed";
const SCRIPT = path.join(__dirname, "..", "tools", "bitmap-subs-to-srt.py");

// One segment of a Blu-ray subtitle file: its time in s, kind and bytes.
const segment = (at, kind, body) => {
  const head = Buffer.alloc(13);
  head.write("PG", 0, "latin1");
  head.writeUInt32BE(Math.round(at * 90000), 2);
  head[10] = kind;
  head.writeUInt16BE(body.length, 11);
  return Buffer.concat([head, Buffer.from(body)]);
};
const u16 = (n) => [n >> 8, n & 255];
let count = 0;
const screen = (at, objects) => segment(at, 0x16, [...u16(1920), ...u16(1080), 0x10, ...u16(count++), 0x80, 0, 0, objects.length, ...objects.flat()]);
// a white bar at the place of a line of text, from one time to another
const line = (from, to, { w = 400, h = 40, x = 760, y = 940 } = {}) => {
  const place = [0, ...u16(x), ...u16(y), ...u16(w), ...u16(h)];
  const row = [0, 0xc0 | (w >> 8), w & 255, 1, 0, 0];
  const picture = Array.from({ length: h }, () => row).flat();
  const n = picture.length + 4;
  return Buffer.concat([
    screen(from, [[...u16(0), 0, 0, ...u16(x), ...u16(y)]]),
    segment(from, 0x17, [1, ...place]),
    segment(from, 0x14, [0, 0, 1, 235, 128, 128, 255]),
    segment(from, 0x15, [...u16(0), 0, 0xc0, 0, ...u16(n), ...u16(w), ...u16(h), ...picture]),
    segment(from, 0x80, []),
    screen(to, []), segment(to, 0x17, [1, ...place]), segment(to, 0x80, []),
  ]);
};

const film = (name, lines) => {
  const sup = path.join(H.movies, "track.sup");
  const file = path.join(H.movies, name);
  fs.writeFileSync(sup, Buffer.concat(lines));
  const r = spawnSync(H.config.FFMPEG, ["-v", "error", "-y", "-copyts", "-i", sup, "-f", "lavfi", "-i", "color=s=1920x800:r=2:d=75", "-map", "1:v", "-map", "0:s", "-c:v", "mpeg4", "-c:s", "copy", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return file;
};

// The whole script, with `letters` in the place of Tesseract.
const run = (file, letters = "Hello.", env = {}) => {
  const driver = [
    "import importlib.util, sys",
    "spec = importlib.util.spec_from_file_location('reader', sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    `m.find_tesseract = lambda: ''; m.ocr_image = lambda *a: ${JSON.stringify(letters)}`,
    "sys.argv = sys.argv[1:]; m.main()",
  ].join("\n");
  const r = spawnSync(H.config.PYTHON, ["-B", "-c", driver, SCRIPT, file, "0"], { encoding: "utf8", env: { ...process.env, PATH: path.dirname(H.config.FFMPEG) + path.delimiter + process.env.PATH, ...env } });
  const srt = file.replace(/\.\w+$/, ".srt");
  return { ...r, srt: fs.existsSync(srt) ? fs.readFileSync(srt, "utf8") : null };
};
const times = (srt) => [...(srt || "").matchAll(/^(\S+) --> /gm)].map((m) => m[1]);

test("each line is found once and at its own time", { skip }, () => {
  const r = run(film("Disc.mkv", [line(1.1, 3), line(3.6, 5.2), line(5.45, 7), line(8.05, 9.9)]));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(times(r.srt), ["00:00:01,100", "00:00:03,600", "00:00:05,450", "00:00:08,050"]);
});

// (ffprobe looks half a minute into a film, and then does not know the size of the track's pictures)
test("a film whose first words come after a minute: its lines stand low on a large picture", { skip }, () => {
  const r = run(film("Quiet.mkv", [line(61.1, 63), line(63.6, 65.2)]));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(times(r.srt), ["00:01:01,100", "00:01:03,600"]);
});

test("pictures nothing can be read off leave no empty subtitle beside the film", { skip }, () => {
  const file = film("Unreadable.mkv", [line(1, 3), line(4, 6)]);
  const r = run(file, "");
  assert.notEqual(r.status, 0);
  assert.equal(r.srt, null);
});

test("a film whose name the console cannot print is no failure", { skip }, () => {
  const file = film("Am\u00e9lie.mkv", [line(1, 3), line(4, 6)]);
  const r = run(file, "Bonjour.", { PYTHONIOENCODING: "cp1255", PYTHONUTF8: "0" }); // (a Hebrew Windows)
  assert.equal(r.status, 0, r.stderr);
  assert.equal(times(r.srt).length, 2);
});
