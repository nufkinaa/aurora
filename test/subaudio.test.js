// The subtitle Resync button and the background sync against the FILM'S
// AUDIO (media/subaudio.js) — through the REAL routes (/api/subtitles/resync,
// …/status, …/undo, /stream/subtitle/:id) in a private copy of the server
// with real files in a temp library (the trick of test/delete-inuse.test.js).
//
// The speech timeline is made here instead of by ffmpeg + the detector
// (media/speech.js is tested on its own, test/speech.test.js): "people talk"
// exactly where the RIGHT subtitle has its lines. The alignment itself is the
// real one (media/audiosync.js), run in-process.
//
// Pinned:
//   * Resync answers at once (202), reports progress, and ends with the
//     server's words; the corrected cues are served at the same address, for
//     every device, with X-Aurora-Subtitle-Repair — the file on disk never
//     changes;
//   * a subtitle that matches nothing is refused and left exactly as it was;
//   * undo gives the file's own timing back, for everyone;
//   * the background lines every sidecar up (applied only when confident),
//     and the library marks ONE ★ per language;
//   * once the audio has the last word, the older correction against the
//     video's own text track is not applied on top.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const REPO = path.join(__dirname, "..");
let root, server, base;
let S, scanner, subaudio, audiosync, subsync;
const realFetch = global.fetch;

const call = async (method, url, body) => {
  const r = await realFetch(base + url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text, headers: r.headers };
};

// a believable dialogue track, seeded: lines of 1-4 s, gaps of 0.3-5 s
const dialogue = (n, seed) => {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out = [];
  let t = 8;
  for (let i = 0; i < n; i++) {
    const len = 1 + rnd() * 3;
    out.push({ start: Math.round(t * 1000) / 1000, end: Math.round((t + len) * 1000) / 1000, text: `line ${i}` });
    t += len + 0.3 + rnd() * 4.7;
  }
  return out;
};
const TRUTH = dialogue(260, 7);
const DUR = Math.ceil(TRUTH[TRUTH.length - 1].end + 30);
const shifted = (cues, d, k = 1) => cues.map((c) => ({ ...c, start: Math.round((c.start * k + d) * 1000) / 1000, end: Math.round((c.end * k + d) * 1000) / 1000 }));
const srtOf = (cues) => require(path.join(REPO, "src/media/subsync")).toSrt(cues);

// the film's speech: talk where the right lines are (a little noise around)
const speechOf = (cues) => {
  let x = 3;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const sp = new Uint8Array(DUR * 100);
  for (let i = 0; i < sp.length; i++) sp[i] = 20 + Math.floor(rnd() * 40);
  for (const c of cues) for (let i = Math.round(c.start * 100); i < Math.round(c.end * 100); i++) sp[i] = 200 + Math.floor(rnd() * 55);
  return sp;
};

let film, dir, files, showsRoot;
const speechCalls = [];

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-subaudio-"));
  fs.cpSync(path.join(REPO, "src"), path.join(root, "src"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "package.json"), path.join(root, "package.json"));
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"), "junction");
  const movies = path.join(root, "media", "movies");
  showsRoot = path.join(root, "media", "shows");
  fs.mkdirSync(showsRoot, { recursive: true });
  fs.mkdirSync(path.join(root, "data", "cache"), { recursive: true });
  fs.writeFileSync(path.join(root, "config.json"), JSON.stringify({
    port: 0, libraries: { movies: [movies], shows: [showsRoot] }, onlineMetadata: false, prewarmStreams: false,
    autoOcrSubtitles: false, preconvert: false, notifications: {}, authMode: "open",
  }));
  global.fetch = async (url, ...rest) => {
    if (String(url).startsWith("http://127.0.0.1:")) return realFetch(url, ...rest);
    throw new Error("network is not allowed in this test");
  };
  S = (p) => require(path.join(root, "src", p));
  const config = S("config");
  assert.ok(config.DATA_DIR.startsWith(root), "the private root is in use, not the repo's data/");

  dir = path.join(movies, "Talk Film (2030)");
  fs.mkdirSync(dir, { recursive: true });
  film = path.join(dir, "Talk Film (2030).mkv");
  fs.writeFileSync(film, Buffer.alloc(40000, 1));
  files = {
    heLate: path.join(dir, "Talk Film (2030).Hebrew.srt"), // 3.4 s late: Resync moves it
    heRight: path.join(dir, "Talk Film (2030).Hebrew 2.srt"), // right as it is
    hePal: path.join(dir, "Talk Film (2030).Hebrew 3.srt"), // timed for PAL, and 2 s early
    enWrong: path.join(dir, "Talk Film (2030).English.srt"), // another film's lines
  };
  fs.writeFileSync(files.heLate, srtOf(shifted(TRUTH, 3.4)));
  fs.writeFileSync(files.heRight, srtOf(TRUTH));
  fs.writeFileSync(files.hePal, srtOf(shifted(TRUTH, -2, 23.976 / 25)));
  fs.writeFileSync(files.enWrong, srtOf(dialogue(240, 99)));

  scanner = S("media/scanner");
  subaudio = S("media/subaudio");
  audiosync = S("media/audiosync");
  subsync = S("media/subsync");
  const speech = speechOf(TRUTH);
  subaudio._internals.deps.speech = () => ({
    timeline: async (videoPath, opts = {}) => {
      speechCalls.push({ videoPath, ...opts, onProgress: !!opts.onProgress });
      if (opts.onProgress) opts.onProgress(0.5);
      await new Promise((r) => setTimeout(r, 300)); // the player sees "listening"
      return { speech, cached: false, ms: 300 };
    },
    alignInWorker: async (sp, cues, opts) => audiosync.align(sp, cues, opts),
  });
  scanner.scan();
  // (server.js does this on "synced": the library learns the new verdicts)
  subaudio.events.on("synced", () => scanner.scan());

  const express = require(path.join(root, "node_modules", "express"));
  const app = express();
  app.use(express.json());
  app.use(S("routes/subtitles"));
  app.use(S("routes/stream"));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  global.fetch = realFetch;
  await new Promise((r) => server.close(r));
  await new Promise((r) => setTimeout(r, 200));
  try { fs.rmdirSync(path.join(root, "node_modules")); } catch { try { fs.unlinkSync(path.join(root, "node_modules")); } catch {} }
  if (!fs.existsSync(path.join(root, "node_modules"))) {
    for (let i = 0; i < 20 && fs.existsSync(root); i++) {
      try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
      if (fs.existsSync(root)) await new Promise((r) => setTimeout(r, 150));
    }
  }
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
});

const item = () => scanner.findById(scanner.idForPath(film));
const trackOf = (file) => {
  const id = scanner.idForPath(file);
  return item().subtitles.find((t) => t.url === `/stream/subtitle/${id}`);
};
const served = async (file) => {
  const r = await realFetch(`${base}/stream/subtitle/${scanner.idForPath(file)}`);
  const text = await r.text();
  return { cues: subsync.parse(text), repair: r.headers.get("x-aurora-subtitle-repair"), cache: r.headers.get("cache-control") };
};
const until = async (body) => {
  for (let i = 0; i < 100; i++) {
    const r = await call("POST", "/api/subtitles/resync/status", body);
    if (r.body && (r.body.state === "done" || r.body.state === "failed")) return r.body;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error("the resync never finished");
};
const errs = (cues) => {
  // each served cue against the right time of the same line
  const right = new Map(TRUTH.map((c) => [c.text, c.start]));
  return cues.map((c) => Math.abs(c.start - right.get(c.text))).sort((a, b) => a - b);
};

test("Resync refuses what is not this title's subtitle", async () => {
  const id = scanner.idForPath(film);
  assert.equal((await call("POST", "/api/subtitles/resync", { id: "nope", track: "/stream/subtitle/x" })).status, 404);
  const r = await call("POST", "/api/subtitles/resync", { id, track: "/stream/subtitle/notlisted" });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /not one of this title's/);
  assert.equal((await call("POST", "/api/subtitles/resync/status", { id: "nope", track: "x" })).status, 404);
});

// The same track however a player holds it (2026-10-20: a Resync during
// playback was refused for every track of a title): absolute, with a query,
// a trailing slash; a sidecar of this video even when the listing in hand
// lags behind the files; never another title's track.
test("Resync knows the title's track in every spelling a player may send, and still refuses another title's", async () => {
  const id = item().id;
  const t = trackOf(files.heRight);
  const ok = async (track) => (await call("POST", "/api/subtitles/resync/status", { id, track })).status;
  assert.equal(await ok(t.url), 200);
  assert.equal(await ok(`${base}${t.url}`), 200, "absolute, as the player loaded it");
  assert.equal(await ok(`${t.url}?profile=abc&v=3#x`), 200, "with a query");
  assert.equal(await ok(`${t.url}/`), 200, "a trailing slash");
  // the listing in hand lags behind the files (a rescan in between): a
  // sidecar of this very video is still this title's
  const it = item();
  const was = it.subtitles;
  it.subtitles = was.filter((x) => x.url !== t.url);
  try {
    assert.equal(await ok(t.url), 200);
  } finally {
    it.subtitles = was;
  }
  // another video's text track, a file that is no subtitle: refused
  const other = await call("POST", "/api/subtitles/resync/status", { id, track: "/stream/embedded/someoneelse/0" });
  assert.equal(other.status, 404);
  assert.match(other.body.error, /not one of this title's/);
  assert.equal((await call("POST", "/api/subtitles/resync/status", { id, track: `/stream/subtitle/${id}` })).status, 404, "the video itself is not a subtitle");
});

// 2026-10-20 (TV and website, during playback): every Resync / status / undo
// of a playing title's tracks was refused — "that subtitle is not one of this
// title's" — and the same call worked once playback stopped. What can make the
// library in hand disagree with the files is pinned here: a build that failed
// half-way, a listing older than the files, a replaced file's own tracks.
const statusOf = async (id, track) => call("POST", "/api/subtitles/resync/status", { id, track });
const idOf = (kind, rel) => require("crypto").createHash("md5").update(`${kind}|${rel}`).digest("hex").slice(0, 12);

test("a library build that fails half-way changes nothing: every listed track still resolves, streams and resyncs", async () => {
  const id = item().id;
  const listed = item().subtitles.filter((t) => !t.embedded);
  assert.ok(listed.length >= 4);
  const sublang = S("media/sublang");
  const real = sublang.syncVerdict;
  // something the build asks throws for the film's first sidecar (English:
  // the film and that file are registered by then, the Hebrew ones not)
  sublang.syncVerdict = (p) => {
    if (p === files.enWrong) throw new Error("a store answered garbage");
    return real(p);
  };
  try {
    assert.throws(() => scanner.scan(), /garbage/);
  } finally {
    sublang.syncVerdict = real;
  }
  for (const t of listed) {
    const subId = t.url.split("/").pop();
    assert.ok(scanner.resolve(subId), `${t.label}: its id still resolves`);
    assert.equal((await realFetch(`${base}${t.url}`)).status, 200, `${t.label}: still served`);
    assert.equal((await statusOf(id, t.url)).status, 200, `${t.label}: still this title's`);
  }
  assert.equal(scanner.idForPath(film), id, "the path → id map kept too");
  scanner.scan();
});

test("Resync goes by the FILES when the library in hand is older than them: a sidecar no build has seen yet, of this title only", async () => {
  const config = S("config");
  const id = item().id;
  // a sidecar that arrived after the last build: not listed, not registered
  const ru = path.join(dir, "Talk Film (2030).Russian.srt");
  fs.writeFileSync(ru, srtOf(TRUTH));
  // another film's sidecar, registered (that film is in the library)
  const otherDir = path.join(path.dirname(dir), "Other Film (2031)");
  fs.mkdirSync(otherDir, { recursive: true });
  fs.writeFileSync(path.join(otherDir, "Other Film (2031).mkv"), Buffer.alloc(4000, 2));
  const otherSub = path.join(otherDir, "Other Film (2031).Hebrew.srt");
  fs.writeFileSync(otherSub, srtOf(TRUTH));
  try {
    const ruId = idOf("subtitle", path.relative(config.ROOT, ru));
    assert.equal(scanner.resolve(ruId), null, "no build has seen it");
    const r = await statusOf(id, `/stream/subtitle/${ruId}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const start = await call("POST", "/api/subtitles/resync", { id, track: `/stream/subtitle/${ruId}`, audio: 0 });
    assert.equal(start.status, 202);
    const done = await until({ id, track: `/stream/subtitle/${ruId}` });
    assert.equal(done.state, "done");
    speechCalls.length = 0; // (the next test counts the listens of its own presses)
    // another title's subtitle, listed in the library for that title: refused
    scanner.scan();
    const otherId = scanner.idForPath(otherSub);
    assert.ok(otherId, "the other film's sidecar is in the library");
    const no = await statusOf(id, `/stream/subtitle/${otherId}`);
    assert.equal(no.status, 404);
    assert.match(no.body.error, /not one of this title's/);
    // …and a made-up id
    assert.equal((await statusOf(id, "/stream/subtitle/0123456789ab")).status, 404);
  } finally {
    fs.rmSync(ru, { force: true });
    fs.rmSync(otherDir, { recursive: true, force: true });
    scanner.scan();
  }
});

test("an episode's subtitle files on disk: its season folder's and the show folder's own, by the listing's rules", async () => {
  const config = S("config");
  const show = path.join(showsRoot, "Talk Show");
  const season = path.join(show, "Season 1");
  fs.mkdirSync(season, { recursive: true });
  const ep = path.join(season, "Talk Show S01E01.mkv");
  fs.writeFileSync(ep, Buffer.alloc(4000, 3));
  fs.writeFileSync(path.join(season, "Talk Show S01E02.mkv"), Buffer.alloc(4000, 4));
  const inSeason = path.join(season, "Talk Show S01E01.English.srt");
  const inShow = path.join(show, "Talk Show S01E01.Hebrew.srt");
  const otherEp = path.join(season, "Talk Show S01E02.English.srt");
  for (const f of [inSeason, inShow, otherEp]) fs.writeFileSync(f, srtOf(TRUTH));
  try {
    scanner.scan();
    const epId = scanner.idForPath(ep);
    const listedIds = scanner.findById(epId).subtitles.map((t) => t.url.split("/").pop()).sort();
    const onDisk = scanner.subtitleFilesOf(ep);
    assert.deepEqual(onDisk.map((f) => f.path).sort(), [inSeason, inShow].sort());
    assert.deepEqual(onDisk.map((f) => f.id).sort(), listedIds, "the same ids the listing carries");
    for (const f of onDisk) assert.equal(f.id, idOf("subtitle", path.relative(config.ROOT, f.path)));
    // the show folder's sidecar while the listing in hand does not carry it
    const showSub = `/stream/subtitle/${scanner.idForPath(inShow)}`;
    const it = scanner.findById(epId);
    it.subtitles = it.subtitles.filter((t) => t.url !== showSub);
    assert.equal((await statusOf(epId, showSub)).status, 200);
    // the next episode's sidecar is not this one's
    assert.equal((await statusOf(epId, `/stream/subtitle/${scanner.idForPath(otherEp)}`)).status, 404);
  } finally {
    fs.rmSync(show, { recursive: true, force: true });
    scanner.scan();
  }
});

test("a replaced file (pinned to the title's id): its tracks inside the file carry that id, stream and resync", async () => {
  const config = S("config");
  const idpins = S("media/idpins");
  const metadata = S("media/metadata");
  const pDir = path.join(path.dirname(dir), "Pinned Film (2032)");
  fs.mkdirSync(pDir, { recursive: true });
  const pFile = path.join(pDir, "Pinned Film (2032).mkv");
  fs.writeFileSync(pFile, Buffer.alloc(4000, 5));
  const OLD = "a1b2c3d4e5f6";
  idpins.pin(pFile, OLD, path.join(pDir, "Pinned Film (2032).mp4"), Date.now());
  metadata._store.data[pFile] = {
    v: 1, mtime: fs.statSync(pFile).mtimeMs, duration: 100, start: 0, width: 0, height: 0, video: null, audioStreams: [],
    subtitleStreams: [{ index: 0, codec: "subrip", text: true, language: "eng", title: null, forced: false, sdh: false, commentary: false, default: false }],
  };
  try {
    scanner.scan();
    const it = scanner.findById(OLD);
    assert.ok(it, "the title keeps its id");
    const emb = it.subtitles.find((t) => t.embedded);
    assert.equal(emb.url, `/stream/embedded/${OLD}/0`, "the track carries the id the title has");
    assert.equal((await statusOf(OLD, emb.url)).status, 200);
    // an address from before (the path's own id) is still this file's track
    const own = idOf("video", path.relative(path.dirname(path.dirname(pFile)), pFile));
    assert.equal(scanner.ownIdOf(pFile), own);
    assert.equal((await statusOf(OLD, `/stream/embedded/${own}/0`)).status, 200);
    // a stream the file does not have: refused
    assert.equal((await statusOf(OLD, `/stream/embedded/${OLD}/7`)).status, 404);
  } finally {
    idpins.unpinId(OLD);
    delete metadata._store.data[pFile];
    fs.rmSync(pDir, { recursive: true, force: true });
    scanner.scan();
  }
});

test("Resync: answers at once, says how far it is, then moves the lines to what is said — served for everyone, the file untouched", async () => {
  const before = fs.readFileSync(files.heLate);
  const t = trackOf(files.heLate);
  assert.ok(t, "the Hebrew sidecar is listed");
  const body = { id: item().id, track: t.url, audio: 0 };
  const start = await call("POST", "/api/subtitles/resync", body);
  assert.equal(start.status, 202);
  assert.equal(start.body.state, "listening");
  // a second press joins the same work
  const again = await call("POST", "/api/subtitles/resync", body);
  assert.equal(again.body.state, "listening");
  await new Promise((r) => setTimeout(r, 120));
  const mid = await call("POST", "/api/subtitles/resync/status", body);
  assert.ok(mid.body.progress > 0 && mid.body.progress < 1, `progress while listening: ${JSON.stringify(mid.body)}`);
  const done = await until(body);
  assert.equal(done.state, "done");
  assert.equal(done.verdict, "moved");
  assert.equal(done.applied, true);
  assert.match(done.words, /^Moved 3\.4 s earlier$/);
  assert.equal(speechCalls.filter((c) => c.urgent).length, 1, "one urgent listen for both presses");
  assert.equal(speechCalls[0].audio, 0);

  const s = await served(files.heLate);
  assert.match(s.repair, /^audio: Moved 3\.4 s earlier \(resync\)/);
  assert.equal(s.cache, "no-cache", "the other devices revalidate and get it");
  const e = errs(s.cues);
  assert.ok(e[Math.floor(e.length / 2)] < 0.05 && e[Math.floor(e.length * 0.9)] < 0.05, `median/p90 error ${e[Math.floor(e.length / 2)]} / ${e[Math.floor(e.length * 0.9)]}`);
  assert.deepEqual(fs.readFileSync(files.heLate), before, "the file on disk is never changed");

  const listed = trackOf(files.heLate);
  assert.equal(listed.timing.verdict, "moved");
  assert.equal(listed.timing.by, "audio");
  assert.equal(listed.timing.resync, true);
  assert.equal(done.timing.verdict, "moved");
});

test("Resync of a subtitle that matches nothing: refused, and served exactly as it was", async () => {
  const t = trackOf(files.enWrong);
  const raw = await served(files.enWrong);
  const body = { id: item().id, track: t.url };
  await call("POST", "/api/subtitles/resync", body);
  const done = await until(body);
  assert.equal(done.verdict, "unmatched");
  assert.equal(done.applied, false);
  assert.equal(done.words, "Couldn't match — kept as it was");
  const s = await served(files.enWrong);
  assert.equal(s.repair, null);
  assert.deepEqual(s.cues, raw.cues);
  assert.ok(!trackOf(files.enWrong).star, "a track that matches nothing never has the ★");
});

test("undo: the file's own timing again, for everyone", async () => {
  const t = trackOf(files.heLate);
  const r = await call("POST", "/api/subtitles/resync/undo", { id: item().id, track: t.url });
  assert.equal(r.status, 200);
  const s = await served(files.heLate);
  assert.equal(s.repair, null);
  assert.ok(Math.abs(s.cues[0].start - (TRUTH[0].start + 3.4)) < 0.01, "as the file has it");
  assert.equal(trackOf(files.heLate).timing.verdict, "original");
  // and the background leaves it so
  assert.equal(subaudio._internals.needsWork({ kind: "file", path: files.heLate }, film), false);
});

test("background: every sidecar lined up with the audio when confident, and ONE ★ per language", async () => {
  const jobs = scanner.audioSyncWork().filter((j) => j.video === film);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].hebrew, true);
  const kinds = jobs[0].subs.map((s) => path.basename(s.path)).sort();
  assert.deepEqual(kinds, ["Talk Film (2030).Hebrew 2.srt", "Talk Film (2030).Hebrew 3.srt"], "what a Resync (even a refusal) or an undo settled is left alone");
  subaudio.enqueue(jobs[0]);
  for (let i = 0; i < 100 && !subaudio.idle(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(subaudio.idle());
  scanner.scan();
  assert.equal(speechCalls.filter((c) => !c.urgent).length, 1, "one listen for the whole file");

  const right = trackOf(files.heRight);
  const pal = trackOf(files.hePal);
  assert.equal(right.timing.verdict, "in-time");
  assert.equal(pal.timing.verdict, "moved", JSON.stringify(pal.timing));
  const s = await served(files.hePal);
  assert.match(s.repair, /^audio: Matched the frame rate/);
  const e = errs(s.cues);
  assert.ok(e[Math.floor(e.length * 0.9)] < 0.06, `PAL file p90 error ${e[Math.floor(e.length * 0.9)]}`);
  const r2 = await served(files.heRight);
  assert.equal(r2.repair, null, "a file in time is served as it is");

  const he = item().subtitles.filter((t) => t.lang === "he");
  assert.deepEqual(he.filter((t) => t.star).map((t) => t.label), [right.label], "the one in time as it is has the ★");
  assert.equal(right.starWhy, "Matches this release");
  assert.equal(item().subtitles.filter((t) => t.lang === "en" && t.star).length, 0, "English matched nothing: no ★");
});

test("the audio has the last word over the older line-up against the video's own track", () => {
  const right = { kind: "file", path: files.heRight };
  assert.equal(subaudio.trackSyncAllowed(right), false, "found in time by the audio");
  assert.equal(subaudio.trackSyncAllowed({ kind: "file", path: files.heLate }), false, "undone: the file's own timing");
  assert.equal(subaudio.trackSyncAllowed({ kind: "file", path: files.enWrong }), true, "the audio could not tell");
});

test("an edited subtitle file is judged again (its result goes stale)", async () => {
  const sub = { kind: "file", path: files.hePal };
  assert.ok(subaudio.planFor(sub));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(files.hePal, later, later);
  assert.equal(subaudio.planFor(sub), null);
  assert.equal(subaudio._internals.needsWork(sub, film), true);
});
