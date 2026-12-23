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
