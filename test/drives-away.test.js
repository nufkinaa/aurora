// A drive that is not there for a while (unplugged, not mounted yet after a start, or
// Windows too busy to list its drives) while titles move between drives: src/lib/drives
// index.js and mover.js, with the real scanner and the real child process on temp folders.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-away-"));
const [A, B] = ["one", "two"].map((n) => path.join(base, n));
const config = require("../src/config");
const drives = require("../src/lib/drives");
const scanner = require("../src/media/scanner");
const { _internals: I } = drives;
const lib = (d, k) => path.join(d, "Aurora", k);
const CONFIG = path.join(base, "config.json");
const put = (dir, rel) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x".repeat(5000)); return f; };

let clock = Date.now();
let mounted = [];
let playing = [];
const sent = [];
Object.assign(drives.deps, {
  now: () => clock, windowsDisks: async () => "[]", readMountinfo: () => "", watchingNow: () => 1, playingNow: () => playing, downloadsTo: () => false,
  announce: (id, name, type, level, message) => sent.push(`${type}: ${message}`),
  configFile: () => CONFIG, statfsLocal: async () => ({ total: 1e12, free: 9e11, used: 1e11 }), extra: () => mounted.map((d) => ({ path: d })),
  rescan: async () => { scanner.scan(); return true; },
});
Object.assign(drives.limits.mover, { pauseRetryMs: 0, idleEveryMs: 0 });
const real = { ...drives.deps };
after(() => { drives.stop(); fs.rmSync(base, { recursive: true, force: true }); });

// both drives in use, a film on A
const start = async () => {
  Object.assign(drives.deps, real);
  I.reset();
  playing = [];
  for (const d of [A, B, `${A}-away`]) fs.rmSync(d, { recursive: true, force: true });
  for (const d of [A, B]) for (const k of ["Movies", "Shows"]) fs.mkdirSync(lib(d, k), { recursive: true });
  config.LIBRARIES.movies.splice(0, Infinity, lib(A, "Movies"), lib(B, "Movies"));
  config.LIBRARIES.shows.splice(0, Infinity, lib(A, "Shows"), lib(B, "Shows"));
  fs.writeFileSync(CONFIG, JSON.stringify({ libraries: config.LIBRARIES }));
  put(lib(A, "Movies"), "Film (2001)/Film.mkv");
  scanner.scan();
  mounted = [A, B];
  await I.round({ all: true });
};
const unmount = async () => { fs.renameSync(A, `${A}-away`); mounted = [B]; await I.round({ all: true }); };
const mount = async () => { fs.renameSync(`${A}-away`, A); mounted = [A, B]; await I.round({ all: true }); };
const emptying = () => { I.data().evacuate = { [A]: { since: clock, titles: 1, moved: 0, left: 1, why: null, noNewBefore: false } }; I.data().noNew[A] = true; };
const drain = async () => {
  for (const end = Date.now() + 90000; ;) {
    const r = await drives.mover().drain();
    if (r.at(-1) === "idle" || Date.now() > end) return r;
    await new Promise((res) => setTimeout(res, 200));
  }
};
const filmOn = (d) => fs.existsSync(path.join(lib(d, "Movies"), "Film (2001)", "Film.mkv"));

test("a drive that is being emptied and is not mounted for a while is still being emptied when it is back", { timeout: 120000 }, async () => {
  await start();
  emptying();
  await unmount();
  await drain();
  assert.ok(I.data().evacuate[A], "still being emptied");
  await mount();
  await drain();
  assert.deepEqual([filmOn(A), filmOn(B), I.data().evacuate[A]], [false, true, undefined]);
});

// a move of the film from A to B, at the moment the original is to be deleted
const landed = async () => {
  await start();
  emptying();
  const ask = drives.deps.ask;
  drives.deps.ask = async (op, ...rest) => { const r = await ask(op, ...rest); if (op === "land") playing = [{ id: scanner.index.movies[0].id, path: path.join(lib(A, "Movies"), "Film (2001)", "Film.mkv") }]; return r; };
  for (const end = Date.now() + 90000; (I.data().moves.current || {}).phase !== "removing" && Date.now() < end;) await drives.mover().drain();
  drives.deps.ask = ask;
  assert.deepEqual([I.data().moves.current.phase, filmOn(A), filmOn(B)], ["removing", true, true]);
};

test("the original on a drive that is not mounted waits until it is back, and goes then", { timeout: 120000 }, async () => {
  await landed();
  await unmount();
  playing = [];
  await drives.mover().drain();
  assert.ok(I.data().moves.current, "not said to be moved while the original is still there");
  await mount();
  await drain();
  assert.deepEqual([filmOn(A), filmOn(B), I.data().moves.current], [false, true, null]);
});

test("a drive mounted after the server read its library is not empty: its titles move before it goes", { timeout: 120000 }, async () => {
  await start();
  emptying();
  await unmount();
  scanner.scan(); // (the server started without it, or read the library meanwhile)
  assert.equal(scanner.index.movies.length, 0);
  await mount();
  await drain();
  assert.deepEqual([filmOn(A), filmOn(B)], [false, true]);
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")).libraries.movies, [lib(B, "Movies")]);
});

test("a drive being emptied stays when the library could not be read again", { timeout: 120000 }, async () => {
  await start();
  emptying();
  await unmount();
  scanner.scan();
  drives.deps.rescan = async () => false; // (the walk did not come to its end)
  await mount();
  await drain();
  assert.equal(JSON.parse(fs.readFileSync(CONFIG, "utf8")).libraries.movies.length, 2);
  assert.ok(I.data().evacuate[A]);
  assert.equal(filmOn(A), true);
});

test("a drive let go of as it is, when only the original was left to delete there, does not hold up later moves", { timeout: 120000 }, async () => {
  await landed();
  playing = [];
  const ask = drives.deps.ask;
  drives.deps.ask = async (op, args, o) => (String(args.dir || args.path || "").startsWith(A) ? { ok: false, timeout: true } : ask(op, args, o)); // (hung for good)
  I.finishRemove(A, { forced: true });
  const r = await drives.mover().drain();
  assert.deepEqual([I.data().moves.current, r.at(-1)], [null, "idle"]);
  assert.equal(filmOn(B), true);
});

test("a copy given up while its drive did not answer is deleted when the drive answers again", { timeout: 120000 }, async () => {
  await start();
  emptying();
  const ask = drives.deps.ask;
  let hung = false;
  drives.deps.ask = async (op, args, o) => {
    if (hung) return { ok: false, timeout: true };
    const r = await ask(op, args, o);
    if (op === "copy") hung = true; // (B hangs once the film's copy lies there)
    return r;
  };
  await drives.mover().drain();
  I.data().evacuate = {}; // "Stop moving": the copy is given up
  await drives.mover().drain();
  assert.equal(I.data().moves.current, null);
  const temp = () => fs.readdirSync(lib(B, "Movies")).filter((n) => n.startsWith(".aurora-moving-"));
  assert.equal(temp().length, 1);
  hung = false;
  await drives.mover().drain();
  assert.deepEqual(temp(), []);
  assert.equal(filmOn(A), true);
});

test("Windows too busy to say which drives there are: a drive in use is not taken for one that is gone", async () => {
  await start();
  Object.assign(drives.deps, { platform: () => "win32", windowsDisks: async () => null, extra: () => [] });
  I.reset();
  I.data().added = { [A]: { at: 1, movies: lib(A, "Movies"), shows: lib(A, "Shows") } };
  let asked = 0;
  drives.deps.windowsDisks = async () => { asked++; return null; };
  await I.round();
  assert.equal(drives.isDown(path.join(lib(A, "Movies"), "Film (2001)", "Film.mkv")), false, "its films play");
  // asked again in half a minute, and then every five
  clock += 31e3;
  drives.deps.windowsDisks = async () => { asked++; return JSON.stringify([{ DeviceID: "C:", DriveType: 3, Size: 1e12, FreeSpace: 5e11 }]); };
  await I.round();
  assert.equal(asked, 2);
  assert.deepEqual(I.live.drives.map((d) => [d.id, !!d.gone]), [["C:", false], [A, true]], "now Windows says it is not there");
  clock += 31e3;
  await I.round();
  assert.equal(asked, 2);
});

test("a drive that is mounted after the server started: its titles are in the library at once", async () => {
  await start();
  await unmount();
  scanner.scan();
  let walks = 0;
  drives.deps.rescan = async () => { walks++; scanner.scan(); };
  await mount();
  assert.deepEqual([walks, scanner.index.movies.length], [1, 1]);
  await I.round({ all: true });
  assert.equal(walks, 1, "once");
});
