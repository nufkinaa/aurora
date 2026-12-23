// lib/awake.js through the real routes and the background queues: the first look at a film
// is never one that holds the server. Two libraries: a local disk that is asleep (a look made
// off the event loop takes 200 ms, then the disk is awake), and a network drive that hangs
// (no look at it ever ends). A blocking look at a film before that is what this test counts:
// on the real thing the whole server stands for as long as it takes.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const nas = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-nas-"));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: nas, network: true }]);
process.env.AURORA_DRIVES_FAKE_HANG = nas; // (the checks of lib/drives hear nothing from it either)
const nasMovies = path.join(nas, "Movies");
fs.mkdirSync(nasMovies);
after(() => fs.rmSync(nas, { recursive: true, force: true }));

const H = require("./support/home")({ adminPassword: "test-admin", libraries: { movies: [path.join(process.env.AURORA_HOME, "media", "movies"), nasMovies], shows: [] } });
const film = (dir, name) => {
  const f = path.join(dir, name, `${name}.mp4`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.alloc(30000, 1));
  fs.writeFileSync(f.replace(".mp4", ".English.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello\n");
  fs.writeFileSync(path.join(path.dirname(f), "cover.jpg"), Buffer.alloc(2000, 2));
  return f;
};
const local = film(H.movies, "Asleep (2001)");
fs.writeFileSync(film(H.movies, "Once (2005)").replace(".mp4", " 2160p.mp4"), Buffer.alloc(50000, 1));
const old = film(H.movies, "Old (2004)");
fs.writeFileSync(old.replace(".mp4", " 2160p.mp4"), Buffer.alloc(40000, 1));
fs.writeFileSync(film(nasMovies, "Twice (2003)").replace(".mp4", " 2160p.mp4"), Buffer.alloc(40000, 1));
const away = film(nasMovies, "Hanging (2002)");
const isFilm = (p) => typeof p === "string" && /((Asleep|Hanging|Twice|Old|Once) \(\d+\)( 2160p)?\.(mp4|English\.srt)|cover\.jpg)$/.test(p);

let on = false;
let woken = false;
let held = [];
const names = ["existsSync", "statSync", "lstatSync", "openSync", "readFileSync", "realpathSync", "unlinkSync"];
const real = Object.fromEntries(names.map((n) => [n, fs[n]]));
const realStat = fs.promises.stat;
for (const n of names) {
  fs[n] = (p, ...rest) => {
    if (on && isFilm(p) && (p.startsWith(nas) || !woken)) held.push(`${n} ${path.basename(p)}`);
    return real[n](p, ...rest);
  };
}
fs.promises.stat = async (p, ...rest) => {
  if (on && isFilm(p)) {
    if (p.startsWith(nas)) return new Promise(() => {});
    if (!woken) await new Promise((r) => setTimeout(r, 200));
    woken = true;
  }
  return realStat(p, ...rest);
};
after(() => Object.assign(fs, real));

let base, scanner, drives, awakeLib;
before(async () => {
  scanner = H.S("media/scanner");
  drives = H.S("lib/drives");
  drives.limits.guardTimeoutMs = 250;
  drives.limits.checkTimeoutMs = 500;
  drives.deps.announce = () => {};
  scanner.scan();
  base = await H.listen("routes/api", "routes/stream", "routes/subtitles", "routes/clipwave", "routes/admin");
  try { awakeLib = H.S("lib/awake"); } catch {}
});
after(() => { drives.stop(); });
beforeEach(() => {
  on = true;
  woken = false;
  held = [];
  if (awakeLib) awakeLib._internals.looked.clear();
});
const get = (url, o) => fetch(base + url, { signal: AbortSignal.timeout(8000), ...o });
const post = (url, body = {}) => get(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const asks = {
  "the film": (id) => get(`/stream/video/${id}`, { headers: { Range: "bytes=0-9" } }),
  "the film as a file": (id) => get(`/stream/download/${id}`),
  "its stream": (id) => get(`/stream/transcode/${id}/jit/index.m3u8`),
  "what a phone can keep of it": (id) => get(`/api/offline/options/${id}`),
  "a copy for a phone": (id) => post(`/api/offline/prepare/${id}?q=original`),
  "how that copy is getting on": (id) => get(`/api/offline/status/${id}?q=original`),
  "a cover": (id) => get(`${scanner.findById(id).cover}?w=256`),
  "a subtitle looked for": (id) => post("/api/subtitles/fetch", { id, lang: "en" }),
  "a subtitle lined up": (id) => post("/api/subtitles/resync/status", { id, track: scanner.findById(id).subtitles[0].url }),
};

for (const [what, ask] of Object.entries(asks)) {
  test(`${what}, on a disk that is asleep: only who asked waits`, async () => {
    const r = await ask(scanner.idForPath(local));
    await r.body.cancel();
    assert.equal(woken, true, "(it was looked at)");
    assert.deepEqual(held, []);
  });
  test(`${what}, on a network drive that hangs: refused, and nobody waits`, async () => {
    const r = await ask(scanner.idForPath(away));
    assert.deepEqual(held, []);
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /not answering|isn't answering|drive/i);
  });
}

test("a cover whose size is known waits for no disk", async () => {
  const { cover } = scanner.findById(scanner.idForPath(local));
  const src = scanner.resolve(cover.split("/").pop()).path;
  const sized = path.join(H.root, "sized.webp");
  fs.writeFileSync(sized, Buffer.alloc(600, 3));
  H.S("lib/imgvariant")._internals.fast.set(`${src}|256|0|`, { out: sized, at: Date.now() });
  const r = await get(`${cover}?w=256`);
  assert.equal((await r.arrayBuffer()).byteLength, 600);
  assert.equal(woken, false);
});

test("the Clipwave app's poster: a disk that is asleep holds nobody, a drive that hangs is let be", async () => {
  const { token } = H.S("lib/clipwavetokens").create("test");
  const ask = (file) => get(`/clipwave/v1/items/${scanner.idForPath(file)}/poster`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await ask(local)).status, 200);
  assert.equal((await ask(away)).status, 404);
  assert.deepEqual(held, []);
});

test("a film on a drive that hangs is not waited for by those that are probed after it", async (t) => {
  const metadata = H.S("media/metadata");
  const config = H.S("config");
  const had = config.ffmpegAvailable;
  config.ffmpegAvailable = true;
  t.after(() => { config.ffmpegAvailable = had; });
  t.mock.method(H.S("lib/spawner"), "run", async () => ({ code: 0, stdout: Buffer.from("{}") }));
  scanner.enrich();
  for (let i = 0; i < 300 && scanner.isEnriching(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(scanner.isEnriching(), false);
  assert.ok(metadata.getCached(local));
  assert.equal(metadata.getCached(away), null);
});

test("a version and a film are deleted: a disk that is asleep holds nobody, a drive that hangs is let be", async () => {
  const admin = { "X-Admin-Password": H.config.ADMIN_PASSWORD };
  const second = (title) => H.S("media/copies").view().find((g) => g.title === title).copies.find((c) => /2160p/.test(c.fileName)).ref;
  const send = (method, url, body) => get(url, { method, headers: { ...admin, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const refs = [second("Old"), second("Twice")];
  const [copy, nasCopy] = await Promise.all(refs.map((ref) => send("POST", "/api/admin/library/copies/delete", { ref })));
  assert.deepEqual((await copy.json()).deleted, ["Old (2004) 2160p.mp4"]);
  woken = false;
  awakeLib._internals.looked.clear();
  const film = await send("DELETE", `/api/admin/library/file/${scanner.idForPath(old)}`);
  assert.deepEqual((await film.json()).deleted, ["Old (2004).mp4", "Old (2004).English.srt"]);
  const nasFilm = await send("DELETE", `/api/admin/library/file/${scanner.idForPath(away)}`);
  assert.deepEqual(held, []);
  for (const r of [nasCopy, nasFilm]) {
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /isn't answering right now/);
  }
});

const idleSoon = async (q) => { for (let i = 0; i < 400 && !q.idle(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(q.idle()); };
test("subtitles worked on in the background: a disk that is asleep holds nobody, a drive that hangs is let be", async () => {
  const sublang = H.S("media/sublang");
  const subaudio = H.S("media/subaudio");
  const listened = [];
  subaudio._internals.deps.speech = () => ({ timeline: async (f) => { listened.push(f); throw new Error("no sound here"); } });
  assert.equal(drives.isDown(away), true, "(it did not answer above)");
  // (as the scanner hands them in: the dates are those of its walk)
  const walked = (fn) => H.S("lib/statsnap").within(() => ({ size: 1, mtimeMs: 1 }), fn);
  for (const file of [local, away]) {
    const srt = file.replace(".mp4", ".English.srt");
    woken = false;
    if (awakeLib) awakeLib._internals.looked.clear();
    walked(() => sublang.enqueue({ kind: "sync", path: file, ref: 0, subs: [srt] }));
    await idleSoon(sublang);
    assert.equal(!!sublang._internals.store.data[`sync:${srt}`], file === local);
    woken = false;
    if (awakeLib) awakeLib._internals.looked.clear();
    walked(() => subaudio.enqueue({ video: file, subs: [{ kind: "file", path: srt }] }));
    await idleSoon(subaudio);
  }
  assert.deepEqual(listened, [local]);
  assert.deepEqual(held, []);
});

test("subtitles worked on in the background: the disk went to sleep again while they waited for their turn", async (t) => {
  const sublang = H.S("media/sublang");
  const speech = H.S("media/speech");
  t.mock.method(H.S("media/cpuwork").background, "gate", async () => {
    woken = false;
    awakeLib._internals.looked.clear();
    return { attach() {}, release() {} };
  });
  H.S("lib/statsnap").within(() => ({ size: 1, mtimeMs: 2 }), () => sublang.enqueue({ kind: "video", path: local, indices: [0] }));
  await idleSoon(sublang);
  const srt = local.replace(".mp4", ".English.srt");
  H.S("lib/statsnap").within(() => ({ size: 1, mtimeMs: 2 }), () => sublang.enqueue({ kind: "sync", path: local, ref: 0, subs: [srt] }));
  await idleSoon(sublang);
  t.mock.method(speech._internals.deps, "probe", async () => ({ audioStreams: [{}], duration: 60 }));
  await assert.rejects(speech.timeline(local));
  assert.deepEqual(held, []);
});

test("picture subtitles: the disk went to sleep while the film waited for its turn, and its drive went away while it was read", async (t) => {
  const { EventEmitter } = require("node:events");
  let reader = null;
  t.mock.method(require("node:child_process"), "spawn", () => (reader = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {}, pid: 0 })));
  t.mock.method(H.S("media/cpuwork").background, "gate", async () => {
    woken = false;
    awakeLib._internals.looked.clear();
    return { attach() {}, release() {} };
  });
  Object.defineProperty(H.S("config"), "ocrAvailable", { value: true, configurable: true });
  H.S("config").AUTO_OCR = true;
  const file = require.resolve("../src/media/ocr");
  delete require.cache[file];
  const ocr = require(file);
  const said = [];
  ocr.events.on("job", (j) => said.push(j.status));
  woken = true;
  ocr.enqueue(local, "Asleep");
  for (let i = 0; i < 100 && !reader; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([said, held], [["started"], []]);
  t.mock.method(H.S("lib/libroots"), "under", () => true);
  woken = false;
  reader.emit("close", 1);
  assert.deepEqual([said, held], [["started", "failed"], []]);
});

test("the date of a film on a drive that hangs is the last walk's", () => {
  assert.equal(drives.isDown(away), true, "(it did not answer above)");
  H.S("lib/libroots")._reset();
  assert.equal(H.S("lib/statsnap").mtimeMs(away), scanner.walkedStat(away).mtimeMs);
  assert.deepEqual(held, []);
});

test("two versions of a film on a disk that is asleep: listed as the last walk saw them", () => {
  const twice = H.S("media/copies").view().find((g) => g.title === "Once");
  assert.deepEqual(twice.copies.map((c) => c.sizeBytes).sort(), [30000, 50000]);
  assert.deepEqual(held, []);
});

test("two versions of a film on a drive that hangs: listed as the last walk saw them, and neither is touched", () => {
  assert.equal(drives.isDown(away), true, "(it did not answer above)");
  H.S("lib/libroots")._reset();
  const copies = H.S("media/copies");
  const { libraries, exts } = { libraries: H.S("config").LIBRARIES, exts: H.S("config").VIDEO_EXTENSIONS };
  const twice = copies.view().find((g) => g.title === "Twice");
  assert.deepEqual(twice.copies.map((c) => c.sizeBytes).sort(), [30000, 40000]);
  for (const c of twice.copies) {
    const r = copies.resolveRef(c.ref, libraries, exts);
    assert.match(r.error || "", /isn't answering right now/);
    assert.ok(!r.notFound, "(not one that is gone)");
  }
  assert.deepEqual(held, []);
});

test("the hourly tidy-up and the reading of picture subtitles leave a film on a drive that hangs alone", () => {
  assert.equal(drives.isDown(away), true, "(it did not answer above)");
  H.S("lib/libroots")._reset();
  const downloads = H.S("media/downloads");
  const job = (id, destPath) => ({ id, type: "movie", title: id, smart: true, status: "done", destPath });
  downloads._internals.store.data.push(job("a1", away), job("b2", local));
  woken = true;
  assert.deepEqual(downloads.smartOnDisk().map((j) => j.id), ["b2"]);
  const config = H.S("config");
  Object.defineProperty(config, "ocrAvailable", { get: () => true });
  config.AUTO_OCR = true;
  H.S("media/ocr").enqueue(away, "Hanging (2002).mp4");
  assert.deepEqual(held, []);
});
