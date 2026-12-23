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

const H = require("./support/home")({ libraries: { movies: [path.join(process.env.AURORA_HOME, "media", "movies"), nasMovies], shows: [] } });
const film = (dir, name) => {
  const f = path.join(dir, name, `${name}.mp4`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.alloc(30000, 1));
  fs.writeFileSync(f.replace(".mp4", ".English.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello\n");
  return f;
};
const local = film(H.movies, "Asleep (2001)");
fs.writeFileSync(film(nasMovies, "Twice (2003)").replace(".mp4", " 2160p.mp4"), Buffer.alloc(40000, 1));
const away = film(nasMovies, "Hanging (2002)");
const isFilm = (p) => typeof p === "string" && /(Asleep|Hanging|Twice) \(\d+\)( 2160p)?\.(mp4|English\.srt)$/.test(p);

let on = false;
let woken = false;
let held = [];
const names = ["existsSync", "statSync", "lstatSync", "openSync", "readFileSync", "realpathSync"];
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
  base = await H.listen("routes/api", "routes/stream", "routes/subtitles");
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

test("two versions of a film on a drive that hangs: listed as the last walk saw them, and neither is touched", () => {
  assert.equal(drives.isDown(away), true, "(it did not answer above)");
  H.S("lib/libroots")._reset();
  const copies = H.S("media/copies");
  const { libraries, exts } = { libraries: H.S("config").LIBRARIES, exts: H.S("config").VIDEO_EXTENSIONS };
  const [twice] = copies.view();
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
