// What a move does with the files themselves: src/lib/drives probe-child.js (the ops, as they
// run in the child), run.js (its answers) and mover.js (a whole move, on temp folders).
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-files-"));
const run = require("../src/lib/drives/run");
after(() => fs.rmSync(base, { recursive: true, force: true }));

test("a Hebrew file name that arrives from the child in two pieces is still that name", async (t) => {
  const was = run.deps.spawn;
  t.after(() => { run.deps.spawn = was; });
  const line = Buffer.from(JSON.stringify({ ok: true, result: { files: [{ rel: "פאודה.mkv", size: 1 }] } }) + "\n");
  const cut = line.indexOf(Buffer.from("ודה")) + 1; // (in the middle of a letter)
  const say = `const b = Buffer.from("${line.toString("base64")}", "base64"); process.stdout.write(b.subarray(0, ${cut})); setTimeout(() => process.stdout.write(b.subarray(${cut})), 200);`;
  run.deps.spawn = () => spawn(process.execPath, ["-e", say], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const r = await run.ask("tree", { dir: "x" });
  assert.equal(r.result.files[0].rel, "פאודה.mkv");
});

// ---- a whole move, with the real scanner and the real child ----
const [A, B] = ["one", "two"].map((n) => path.join(base, n));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: A }, { path: B }]);
const config = require("../src/config");
const drives = require("../src/lib/drives");
const metadata = require("../src/media/metadata");
const scanner = require("../src/media/scanner");
const { _internals: I } = drives;
const lib = (d, k) => path.join(d, "Aurora", k);
const put = (dir, rel, text = "x".repeat(5000)) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
Object.assign(drives.deps, {
  windowsDisks: async () => "[]", readMountinfo: () => "", announce: () => {}, watchingNow: () => 1, playingNow: () => [], downloadsTo: () => false,
  configFile: () => path.join(base, "config.json"), statfsLocal: async () => ({ total: 1e12, free: 9e11, used: 1e11 }), rescan: async () => { scanner.scan(); },
});
Object.assign(drives.limits.mover, { pauseRetryMs: 0, idleEveryMs: 0 });
after(() => drives.stop());
const realAsk = drives.deps.ask;
// both drives in use and empty; `fill` puts the titles there; then drive A is emptied
const start = async (fill) => {
  drives.deps.ask = realAsk;
  I.reset();
  for (const d of [A, B]) { fs.rmSync(d, { recursive: true, force: true }); for (const k of ["Movies", "Shows"]) fs.mkdirSync(lib(d, k), { recursive: true }); }
  config.LIBRARIES.movies.splice(0, Infinity, lib(A, "Movies"), lib(B, "Movies"));
  config.LIBRARIES.shows.splice(0, Infinity, lib(A, "Shows"), lib(B, "Shows"));
  fs.writeFileSync(path.join(base, "config.json"), JSON.stringify({ libraries: config.LIBRARIES }));
  fill();
  scanner.scan();
  await I.round({ all: true });
};
const empty = async () => {
  const r = await drives.stopUsing(path.resolve(A), "move");
  assert.equal(r.moving, true, JSON.stringify(r));
  return finish();
};
// (a loaded machine: a step past its deadline pauses the move, and it goes on)
const finish = async () => {
  for (const end = Date.now() + 90000; ;) {
    const r = await drives.mover().drain();
    if (r[r.length - 1] === "idle" || Date.now() > end) return r;
    await new Promise((res) => setTimeout(res, 200));
  }
};

test("a title moved to another drive is as old as it was, and is not probed again", { timeout: 120000 }, async () => {
  const day = new Date("2020-03-04T05:06:07.123Z");
  await start(() => {
    const f = put(lib(A, "Movies"), "Film (2001)/Film.mkv");
    fs.utimesSync(f, day, day);
    metadata._store.data[f] = { mtime: fs.statSync(f).mtimeMs, width: 1920, height: 1080, duration: 100, audioStreams: [], subtitleStreams: [] };
  });
  const before = scanner.index.movies[0].addedAt;
  await empty();
  const now = path.join(lib(B, "Movies"), "Film (2001)", "Film.mkv");
  assert.ok(fs.existsSync(now));
  assert.ok(Math.abs(scanner.index.movies[0].addedAt - before) < 1, `added ${new Date(scanner.index.movies[0].addedAt).toISOString()}`);
  assert.equal(metadata.getCached(now).mtime, fs.statSync(now).mtimeMs, "its probe counts for the file there");
});

test("an episode that lands in a show while it is being moved is not deleted with the original: it moves too", { timeout: 120000 }, async () => {
  const eps = (n) => `A Show/Season 01/A Show S01E0${n}.mkv`;
  await start(() => { put(lib(A, "Shows"), eps(1), "one"); put(lib(A, "Shows"), "A Show/Season 01/A Show S01E01.en.srt", "a"); put(lib(B, "Shows"), "A Show/Season 01/A Show S01E01.en.srt", "another"); });
  let came = false;
  drives.deps.ask = async (op, ...rest) => {
    const r = await realAsk(op, ...rest);
    if (op === "copy" && !came) { came = true; put(lib(A, "Shows"), eps(2), "the second"); put(lib(A, "Shows"), "A Show/Season 01/A Show S01E02.he.srt", "ab"); }
    return r;
  };
  await empty();
  assert.equal(fs.readFileSync(path.join(lib(B, "Shows"), eps(2)), "utf8"), "the second");
  assert.deepEqual(fs.readdirSync(path.join(lib(B, "Shows"), "A Show/Season 01")).sort(), ["A Show S01E01.en (moved).srt", "A Show S01E01.en.srt", "A Show S01E01.mkv", "A Show S01E02.he.srt", "A Show S01E02.mkv"]);
  assert.deepEqual(fs.readdirSync(lib(A, "Shows")), [], "nothing is left on the old drive");
});

test("a show whose episodes are links to files elsewhere plays on after it moved", { timeout: 120000, skip: process.platform === "win32" }, async () => {
  const ep = (n) => `A Show/Season 01/A Show S01E0${n}.mkv`;
  const real = put(path.join(base, "seeding"), "a.show.s01e01.mkv", "the real one");
  await start(() => {
    put(lib(A, "Shows"), ep(2), "two");
    fs.symlinkSync(real, path.join(lib(A, "Shows"), ep(1)));
    fs.symlinkSync(path.join(base, "nowhere"), path.join(lib(A, "Shows"), "A Show/old.nfo"));
  });
  await empty();
  assert.equal(fs.readFileSync(path.join(lib(B, "Shows"), ep(1)), "utf8"), "the real one");
  assert.equal(scanner.index.shows[0].seasons[0].episodes.length, 2);
  assert.deepEqual([fs.existsSync(path.join(lib(A, "Shows"), "A Show")), fs.existsSync(real)], [false, true]);
});

test("a show of hundreds of files moves: its copy is checked a few files at a time", { timeout: 120000 }, async () => {
  const name = "A Show With A Very Long Name That Goes On For A Good While So That Its Paths Are Long (1989)";
  await start(() => { for (let i = 1; i <= 260; i++) put(lib(A, "Shows"), `${name}/Season 01/${name} S01E${i} 1080p WEB-DL Some Group.mkv`, `episode ${i}`); });
  const asked = [];
  drives.deps.ask = async (op, args, ...rest) => { // (the copy itself is not what is tested here: 260 children)
    if (op === "copy") { fs.mkdirSync(path.dirname(args.dst), { recursive: true }); fs.copyFileSync(args.src, args.dst); return { ok: true, result: { done: true, copied: fs.statSync(args.src).size } }; }
    if (op === "ends") asked.push(JSON.stringify(args).length);
    return realAsk(op, args, ...rest);
  };
  await empty();
  assert.equal(fs.readdirSync(path.join(lib(B, "Shows"), name, "Season 01")).length, 260);
  assert.ok(Math.max(...asked) < 25000, `${Math.max(...asked)} letters on one command line`);
});

test("one title that cannot be read does not keep the others on a drive that is being emptied", { timeout: 120000 }, async (t) => {
  await start(() => { put(lib(A, "Movies"), "Bad (2001)/Bad.mkv"); put(lib(A, "Movies"), "Good (2002)/Good.mkv"); });
  let tries = 0;
  drives.deps.ask = async (op, args, ...rest) => {
    if (op === "copy" && /Bad\.mkv$/.test(args.src)) { tries++; return { ok: false, error: "EIO i/o error" }; } // (a disk with a bad spot)
    return realAsk(op, args, ...rest);
  };
  const now = drives.deps.now;
  t.after(() => { drives.deps.now = now; });
  await empty();
  assert.ok(fs.existsSync(path.join(lib(B, "Movies"), "Good (2002)", "Good.mkv")));
  assert.equal(tries, 1);
  const card = async () => (await drives.list()).find((d) => d.id === path.resolve(A));
  assert.deepEqual([(await card()).evacuating.left, (await card()).evacuating.why], [1, "1 title could not be copied, tried again in a day"]);
  // a day later it is tried again (and the disk reads it this time)
  drives.deps.ask = realAsk;
  drives.deps.now = () => now() + 25 * 3600e3;
  await finish();
  assert.ok(fs.existsSync(path.join(lib(B, "Movies"), "Bad (2001)", "Bad.mkv")));
  assert.equal((await card()).inUse, false);
});
