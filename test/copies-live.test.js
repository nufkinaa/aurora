// The list of double copies on a real folder, read by the real scanner (media/copies.js collect).
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-copies-live-"));
const config = require("../src/config");
config.LIBRARIES.movies.splice(0, Infinity, path.join(base, "Movies"));
config.LIBRARIES.shows.splice(0, Infinity, path.join(base, "Shows"));
const scanner = require("../src/media/scanner");
const metadata = require("../src/media/metadata");
const copies = require("../src/media/copies");
after(() => fs.rmSync(base, { recursive: true, force: true }));

const put = (rel, bytes = 10) => {
  const abs = path.join(base, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.alloc(bytes));
  return abs;
};

test("two different films in Hebrew of one year are no copies of each other; two files of one are", () => {
  put("Movies/הבורר (2019)/הבורר.mkv", 40);
  put("Movies/פאודה (2019)/פאודה.mkv", 30);
  put("Movies/זיכרון/a.mkv");
  put("Movies/שקט/b.mkv");
  scanner.scan();
  assert.deepEqual(copies.view().map((g) => g.copies.map((c) => c.display)), []);
  put("Movies/הבורר (2019)/הבורר 720p.mkv", 20);
  scanner.scan();
  assert.deepEqual(copies.view().map((g) => [g.title, g.files]), [["הבורר", 2]]);
});

test("a film in wide format is named by its width: 1920x800 is 1080p, beside a 1280x720 copy", () => {
  assert.equal(copies.qualityOf(800, "x", null, 1920), "1080p");
  assert.equal(copies.qualityOf(1600, "x", null, 3840), "2160p");
  assert.equal(copies.qualityOf(1536, "x", null, 3840), "2160p");
  assert.equal(copies.qualityOf(536, "x", null, 1280), "720p");
  assert.equal(copies.qualityOf(1080, "x", null, 1440), "1080p");
  assert.equal(copies.qualityOf(480, "x", null, 854), "480p");
  const wide = put("Movies/Wide (2001)/Wide a.mkv", 90);
  const small = put("Movies/Wide (2001)/Wide b.mkv", 50);
  const probe = (width, height) => ({ width, height, duration: 100, audioStreams: [], subtitleStreams: [] });
  Object.assign(metadata._store.data, { [wide]: probe(1920, 800), [small]: probe(1280, 720) });
  scanner.scan();
  const g = copies.view().find((x) => x.title === "Wide");
  assert.deepEqual(g.copies.map((c) => c.quality), ["1080p", "720p"]);
});
