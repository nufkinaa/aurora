// What the drives feature knows of the library (src/lib/drives deps: titlesUnder, libraryTitles),
// from the real scanner over real folders on two made-up drives, and what it does with it.
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-titles-"));
const [A, B] = ["one", "two"].map((n) => path.join(base, n));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: A }, { path: B }]);
const config = require("../src/config");
const drives = require("../src/lib/drives");
const scanner = require("../src/media/scanner");
const downloads = require("../src/media/downloads");
const { _internals: I } = drives;
const lib = (d, k) => path.join(d, "Aurora", k);
const CONFIG = path.join(base, "config.json");
beforeEach(() => {
  config.LIBRARIES.movies.splice(0, Infinity, lib(A, "Movies"), lib(B, "Movies"));
  config.LIBRARIES.shows.splice(0, Infinity, lib(A, "Shows"), lib(B, "Shows"));
  fs.writeFileSync(CONFIG, JSON.stringify({ libraries: config.LIBRARIES }));
});
Object.assign(drives.deps, { windowsDisks: async () => "[]", readMountinfo: () => "", announce: () => {}, watchingNow: () => 1, rescan: async () => {}, configFile: () => CONFIG, statfsLocal: async () => ({ total: 1e12, free: 9e11, used: 1e11 }) });
after(() => { drives.stop(); fs.rmSync(base, { recursive: true, force: true }); });

const put = (...rel) => { const f = path.join(...rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); return f; };
const rows = downloads.rawJobs;
after(() => { downloads.rawJobs = rows; });

test("before the library was read, a drive is not \"empty\": it is not taken out of use", async () => {
  await I.round({ all: true });
  const r = await drives.stopUsing(path.resolve(B), "remove");
  assert.ok(r.error, JSON.stringify(r));
  I.data().evacuate = { [path.resolve(B)]: { since: 1, moved: 0, left: 3, noNewBefore: false } }; // (a server that restarted while B's titles were moving away)
  assert.equal(drives.mover().planNext(), null);
  assert.ok(I.data().evacuate[path.resolve(B)], "still being emptied");
  assert.equal(config.LIBRARIES.movies.length, 2);
  I.data().evacuate = {};
});

test("a show with only its later season on a drive counts there: the drive is not empty", async () => {
  put(lib(A, "Shows"), "Long Show", "Season 01", "Long Show S01E01.mkv");
  put(lib(B, "Shows"), "Long Show", "Season 02", "Long Show S02E01.mkv");
  put(lib(A, "Movies"), "Film (2001)", "Film.mkv");
  fs.mkdirSync(lib(B, "Movies"), { recursive: true });
  scanner.scan();
  assert.equal(scanner.index.shows.length, 1);
  await I.round({ all: true });
  assert.equal(drives.deps.titlesUnder([lib(A, "Movies"), lib(A, "Shows")]), 2);
  assert.equal(drives.deps.titlesUnder([lib(B, "Movies"), lib(B, "Shows")]), 1);
  const r = await drives.stopUsing(path.resolve(B), "remove");
  assert.equal(r.needsMove, true, JSON.stringify(r));
  assert.equal(r.titles, 1);
});
