// "Get another version" of a title that is being moved to another drive (src/lib/drives/mover.js,
// src/media/replace.js): one copy is left, the new one. The real scanner, child and swap, on temp
// folders.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-replace-"));
const [A, B] = ["one", "two"].map((n) => path.join(base, n));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: A }, { path: B }]);
const config = require("../src/config");
const drives = require("../src/lib/drives");
const downloads = require("../src/media/downloads");
const replace = require("../src/media/replace");
const scanner = require("../src/media/scanner");
const { _internals: I } = drives;
const lib = (d, k) => path.join(d, "Aurora", k);
let playing = [];
let jobs = [];
const rows = downloads.rawJobs;
const ask = drives.deps.ask;
Object.assign(drives.deps, {
  windowsDisks: async () => "[]", readMountinfo: () => "", announce: () => {}, watchingNow: () => 1, playingNow: () => playing, downloadsTo: () => false,
  configFile: () => path.join(base, "config.json"), rescan: async () => { scanner.scan(); }, statfsLocal: async () => ({ total: 1e12, free: 9e11, used: 1e11 }),
});
Object.assign(drives.limits.mover, { pauseRetryMs: 0, idleEveryMs: 0 });
after(() => { downloads.rawJobs = rows; drives.stop(); fs.rmSync(base, { recursive: true, force: true }); });

// (a loaded machine: a step past its deadline pauses the move, and it goes on)
const settle = async () => {
  for (const end = Date.now() + 100000; ;) {
    const seen = await drives.mover().drain();
    if (seen.at(-1) === "idle" || Date.now() > end) return;
    await new Promise((r) => setTimeout(r, 250));
  }
};
const copies = (kind) => [A, B].flatMap((d) => (fs.existsSync(lib(d, kind)) ? fs.readdirSync(lib(d, kind), { recursive: true }).filter((f) => f.endsWith(".mkv")).map((f) => `${path.basename(d)}: ${path.basename(f)} ${fs.readFileSync(path.join(lib(d, kind), f), "utf8").slice(0, 3)}`) : []));

test("another version asked for while its show is being moved takes the place of the bad copy: the move lets go and comes back for the new one", { timeout: 150000 }, async () => {
  for (const d of [A, B]) for (const k of ["Movies", "Shows"]) fs.mkdirSync(lib(d, k), { recursive: true });
  config.LIBRARIES.movies.splice(0, Infinity, lib(A, "Movies"), lib(B, "Movies"));
  config.LIBRARIES.shows.splice(0, Infinity, lib(A, "Shows"), lib(B, "Shows"));
  fs.writeFileSync(path.join(base, "config.json"), JSON.stringify({ libraries: config.LIBRARIES }));
  const season = path.join(lib(A, "Shows"), "Long Show", "Season 01");
  const bad = path.join(season, "Long Show S01E02.mkv");
  fs.mkdirSync(season, { recursive: true });
  fs.writeFileSync(path.join(season, "Long Show S01E01.mkv"), "one".repeat(3000));
  fs.writeFileSync(bad, "bad".repeat(3000));
  scanner.scan();
  await I.round({ all: true });
  const episode = scanner.index.shows[0].seasons[0].episodes.find((e) => e.episode === 2);
  downloads.rawJobs = () => jobs;

  // the admin empties drive one; somebody begins an episode of the show under way: the move waits
  drives.deps.ask = (op, ...a) => { if (op === "tree") playing = [{ id: episode.id, path: bad }]; return ask(op, ...a); };
  const r = await drives.stopUsing(path.resolve(A), "move");
  assert.equal(r.moving, true, JSON.stringify(r));
  await drives.mover().drain();
  drives.deps.ask = ask;
  assert.equal((drives.moverView().current || {}).paused, "it is being played");

  // it is a bad copy: another version is asked for, and it downloads while the drives work on
  const job = { id: "j1", type: "show", title: "Long Show", season: 1, episode: 2, status: "downloading", replaces: { id: "r1", libraryId: episode.id, path: bad, reason: "language", by: "p1" } };
  jobs = [job];
  playing = [];
  await settle();
  // it is here (downloads.js completeJob: hidden beside the copy it replaces, then the swap)
  fs.mkdirSync(season, { recursive: true });
  const tmp = path.join(season, ".aurora-j1.part");
  fs.writeFileSync(tmp, "new".repeat(4000));
  const dest = await replace.land(job, { tmp, ext: ".mkv", dir: season, base: "Long Show S01E02", stillWanted: () => true, waiting: () => {}, releaseSlot: () => {} });
  assert.ok(dest);
  assert.deepEqual(copies("Shows"), ["one: Long Show S01E01.mkv one", "one: Long Show S01E02.mkv new"], "the bad copy is gone");

  // and the show moves on with its new copy
  job.status = "done";
  scanner.scan();
  await settle();
  assert.deepEqual(copies("Shows"), ["two: Long Show S01E01.mkv one", "two: Long Show S01E02.mkv new"]);
});
