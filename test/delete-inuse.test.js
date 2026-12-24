// No deletion pulls a file out from under a viewer — through the real
// routes, on a private server with real files (test/support/home.js):
//
//   * a file's bytes are asked for through the real stream route
//     (/stream/video/:id, /stream/download/:id), which stamps it "in use"
//     (lib/inuse.js) — exactly what a playing player does every few seconds;
//   * the admin's per-file delete and the movie / show folder delete then
//     answer 409 with a sentence the admin page shows, and the file stays;
//   * smart cleanup (media/smartclean.js) postpones: not cleaned while it is
//     being read, cleaned on a later check once nobody is;
//   * the admin's list of titles and the title's own screen say it is playing.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

const ADMIN = "private-test-admin";
let root, base;
let S, config, scanner, inuse, downloads, profiles, smartclean;
const admin = { "X-Admin-Password": ADMIN };

const call = async (method, url, { body, headers = {} } = {}) => {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json };
};
// What a player does: ask for some of the file's bytes.
const play = async (id, route = "video") => {
  const r = await fetch(`${base}/stream/${route}/${id}`, { headers: { Range: "bytes=0-1023" } });
  await r.arrayBuffer();
  assert.ok(r.status === 206 || r.status === 200, `the stream route served ${id}: ${r.status}`);
};
// The stamp is older than the window: the player stopped minutes ago.
const stopPlaying = (id) => inuse.touch(id, Date.now() - inuse.WINDOW_MS - 1000);

let movies, shows;
const writeVideo = (p, fill) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(40000, fill)); return p; };

before(async () => {
  const H = home({ adminPassword: ADMIN });
  root = H.root;
  movies = H.movies;
  shows = H.shows;
  S = H.S;
  config = S("config");
  scanner = S("media/scanner");
  inuse = S("lib/inuse");
  downloads = S("media/downloads");
  profiles = S("profiles");
  smartclean = S("media/smartclean");

  base = await H.listen("routes/stream", "routes/admin", "routes/admin-overview");
});

const epIds = (title) => {
  const show = scanner.index.shows.find((s) => s.title === title);
  return { show, eps: show.seasons.flatMap((se) => se.episodes) };
};

test("the per-file delete refuses an episode someone is playing (409, a sentence), keeps the file, and deletes it once they stopped", async () => {
  const e1 = writeVideo(path.join(shows, "Busy Show", "Season 01", "Busy Show S01E01.mkv"), 1);
  const e2 = writeVideo(path.join(shows, "Busy Show", "Season 01", "Busy Show S01E02.mkv"), 2);
  fs.writeFileSync(path.join(shows, "Busy Show", "Season 01", "Busy Show S01E01.en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nhi\n");
  scanner.scan();
  const id1 = scanner.idForPath(e1);
  const id2 = scanner.idForPath(e2);
  assert.ok(id1 && id2);

  await play(id1);
  assert.equal(inuse.streamingNow(id1), true, "the stream route stamped it");
  const refused = await call("DELETE", `/api/admin/library/file/${id1}`, { headers: admin });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "streaming");
  assert.match(refused.body.error, /^Someone is playing this right now — try again when they have stopped\.$/);
  assert.equal(fs.existsSync(e1), true, "the file stays");
  assert.equal(fs.existsSync(e1.replace(/\.mkv$/, ".en.srt")), true, "…with its subtitles");

  // the episode beside it, which nobody is playing, deletes as before
  const ok = await call("DELETE", `/api/admin/library/file/${id2}`, { headers: admin });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(fs.existsSync(e2), false);

  // the show's screen says which episode is playing
  const { show } = epIds("Busy Show");
  const episode = async () => (await call("GET", `/api/admin/titles/${show.id}`, { headers: admin })).body.list[0].episodes.find((e) => e.id === id1);
  assert.equal((await episode()).playing, true);

  // the whole show's folder: refused while a file in it is played
  const folder = await call("DELETE", `/api/admin/library/show/${show.id}`, { headers: admin });
  assert.equal(folder.status, 409);
  assert.equal(folder.body.code, "streaming");
  assert.match(folder.body.error, /Someone is playing a file in this folder right now/);
  assert.equal(fs.existsSync(e1), true);

  // they stopped (the stamp is older than the window): it goes
  stopPlaying(id1);
  assert.equal((await episode()).playing, false);
  const later = await call("DELETE", `/api/admin/library/file/${id1}`, { headers: admin });
  assert.equal(later.status, 200, JSON.stringify(later.body));
  assert.equal(fs.existsSync(e1), false);
});

test("a film being saved for offline (/stream/download) counts as in use: its folder delete is refused, then allowed", async () => {
  const f = writeVideo(path.join(movies, "Busy Film (2020)", "Busy Film (2020).mkv"), 3);
  scanner.scan();
  const id = scanner.idForPath(f);
  assert.ok(id);
  await play(id, "download");
  const list = await call("GET", "/api/admin/titles", { headers: admin });
  assert.equal(list.body.titles.find((m) => m.id === id).playing, true);
  const refused = await call("DELETE", `/api/admin/library/movie/${id}`, { headers: admin });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "streaming");
  assert.equal(fs.existsSync(f), true);
  stopPlaying(id);
  const ok = await call("DELETE", `/api/admin/library/movie/${id}`, { headers: admin });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(fs.existsSync(path.dirname(f)), false, "the folder is gone");
});

test("a delete that breaks in the middle is answered, not left waiting", async (t) => {
  writeVideo(path.join(movies, "Broken Film (2020)", "Broken Film (2020).mkv"), 5);
  scanner.scan();
  const id = scanner.index.movies.find((m) => m.title === "Broken Film").id;
  const broken = () => { throw new Error("broken"); };
  t.mock.method(S("lib/fileinuse"), "folderInUse", broken);
  t.mock.method(S("media/copies"), "resolveRef", broken);
  t.mock.method(console, "error", () => {}); // (express writes it down)
  const soon = { headers: admin, signal: AbortSignal.timeout(5000) };
  assert.equal((await fetch(`${base}/api/admin/library/movie/${id}`, { ...soon, method: "DELETE" })).status, 500);
  assert.equal((await fetch(`${base}/api/admin/library/copies/delete`, { ...soon, method: "POST" })).status, 500);
});

test("a show on two disks is deleted from both; one that can be deleted only in part is listed as what is left of it", async (t) => {
  const disk2 = path.join(root, "disk2");
  config.LIBRARIES.shows = [shows, disk2];
  t.after(() => { config.LIBRARIES.shows = [shows]; });
  const make = () => [
    writeVideo(path.join(shows, "Far Show", "Season 01", "Far Show S01E01.mkv"), 5),
    writeVideo(path.join(disk2, "Far Show", "Season 01", "Far Show S01E02.mkv"), 6),
  ];
  const [a, b] = make();
  scanner.scan();
  const { show, eps } = epIds("Far Show");
  assert.equal(eps.length, 2);
  // somebody plays the one on the second disk
  await play(scanner.idForPath(b));
  assert.equal((await call("DELETE", `/api/admin/library/show/${show.id}`, { headers: admin })).status, 409);
  stopPlaying(scanner.idForPath(b));
  assert.ok(fs.existsSync(a) && fs.existsSync(b));
  const rm = fs.promises.rm;
  t.mock.method(fs.promises, "rm", (dir, ...rest) => (dir.startsWith(disk2) ? Promise.reject(Object.assign(new Error("EBUSY: locked"), { code: "EBUSY" })) : rm(dir, ...rest)));
  assert.equal((await call("DELETE", `/api/admin/library/show/${show.id}`, { headers: admin })).status, 500);
  assert.deepEqual(epIds("Far Show").eps.map((e) => e.fileName), ["Far Show S01E02.mkv"]);
  t.mock.restoreAll();
  make();
  scanner.scan();
  const r = await call("DELETE", `/api/admin/library/show/${epIds("Far Show").show.id}`, { headers: admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([a, b].map((f) => fs.existsSync(f)), [false, false]);
  assert.equal(scanner.index.shows.some((s) => s.title === "Far Show"), false);
});

test("of a library folder inside another one only the show goes that was deleted", async (t) => {
  const kids = path.join(shows, "Kids");
  config.LIBRARIES.shows = [shows, kids];
  t.after(() => { config.LIBRARIES.shows = [shows]; fs.rmSync(kids, { recursive: true, force: true }); });
  const [a, b] = ["Near Show", "Other Show"].map((n) => writeVideo(path.join(kids, n, `${n} S01E01.mkv`), 5));
  scanner.scan();
  const r = await call("DELETE", `/api/admin/library/show/${epIds("Near Show").show.id}`, { headers: admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([a, b].map((f) => fs.existsSync(f)), [false, true]);
});

test("a film that goes out over one long request is in use until that request ends, not for its first five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const f = writeVideo(path.join(movies, "Long Film (2019)", "Long Film (2019).mkv"), 6);
  fs.truncateSync(f, 64 * 1024 * 1024); // more than the line between them holds
  scanner.scan();
  const id = scanner.idForPath(f);
  for (const route of ["video", "download"]) {
    const res = await new Promise((done, fail) => require("http").get(`${base}/stream/${route}/${id}`, done).on("error", fail));
    res.pause();
    t.mock.timers.tick(8 * 60 * 1000);
    assert.equal(inuse.streamingNow(id), true, `/stream/${route}: still playing after eight minutes`);
    const refused = await call("DELETE", `/api/admin/library/movie/${id}`, { headers: admin });
    assert.equal(refused.status, 409);
    assert.equal(fs.existsSync(f), true);
    res.destroy();
    await new Promise((r) => setTimeout(r, 200));
    t.mock.timers.tick(4 * 60 * 1000);
    assert.equal(inuse.streamingNow(id), true, "(they may only have skipped, or lost the line)");
    t.mock.timers.tick(2 * 60 * 1000);
    assert.equal(inuse.streamingNow(id), false, "gone for five minutes");
  }
  // a client that left while the route was still looking something up
  await new Promise((done) => {
    const srv = require("http").createServer((req, res) => res.once("close", () => { inuse.hold(id, res); srv.close(done); req.socket.destroy(); }));
    srv.listen(0, "127.0.0.1", () => { const q = require("http").get({ port: srv.address().port, host: "127.0.0.1" }); q.on("error", () => {}); setTimeout(() => q.destroy(), 50); });
  });
  t.mock.timers.tick(6 * 60 * 1000);
  assert.equal(inuse.streamingNow(id), false, "not in use for ever");
});

test("the in-use check finds a file by any spelling of its path (case on Windows), and only files inside a folder count for it", () => {
  const fileinuse = S("lib/fileinuse");
  const f = writeVideo(path.join(movies, "Spelled Film (2021)", "Spelled Film (2021).mkv"), 4);
  scanner.scan();
  const id = scanner.idForPath(f);
  inuse.touch(id);
  assert.equal(fileinuse.fileInUse(f), true);
  if (process.platform === "win32") assert.equal(fileinuse.fileInUse(f.toUpperCase()), true, "case-blind, like the file system");
  assert.equal(fileinuse.folderInUse(path.dirname(f)), true);
  assert.equal(fileinuse.folderInUse(movies), true, "the library root holds it too");
  assert.equal(fileinuse.folderInUse(path.join(movies, "Spelled Film (2021) Extras")), false, "a sibling folder with a longer name is not its folder");
  assert.equal(fileinuse.fileInUse(path.join(path.dirname(f), "Other.mkv")), false);
  stopPlaying(id);
  assert.equal(fileinuse.fileInUse(f), false);
  assert.equal(fileinuse.folderInUse(path.dirname(f)), false);
});

test("smart cleanup postpones a watched episode someone is playing, that is being moved or that the admin keeps, and cleans it on a later check", async () => {
  const dir = path.join(shows, "Smart Show", "Season 01");
  const ep3 = writeVideo(path.join(dir, "Smart Show S01E03.mkv"), 5);
  scanner.scan();
  const id3 = scanner.idForPath(ep3);
  assert.ok(id3);
  const dstore = downloads._internals.store;
  dstore.data.push({ id: "smart3aaaaaa", smart: true, status: "done", destPath: ep3, profile: "p-alice", imdbId: "tt0903799", season: 1, episode: 3, label: "Smart Show · S1 E3" });
  const pstore = profiles._internals.store;
  pstore.data.profiles.push({ id: "p-alice", name: "Alice", prefs: {} });
  pstore.data.state = pstore.data.state || {};
  pstore.data.state["p-alice"] = {
    progress: {}, streamItems: {},
    titles: {
      "tt0903799:1:3": { position: 2650, duration: 2700, finished: true, updatedAt: 2, itemId: "torrent|bbb|0" },
      "tt0903799:1:4": { position: 300, duration: 2700, finished: false, updatedAt: 3, itemId: "torrent|ccc|0" },
    },
  };
  // Alice finished E3 and is well into E4 — but somebody (another device,
  // signed in as nobody) is playing E3 right now.
  await play(id3);
  let r = await smartclean.sweep();
  assert.deepEqual(r.cleaned, []);
  assert.equal(fs.existsSync(ep3), true, "not from under a viewer");

  // nobody on it any more, but the show is on its way to another drive
  stopPlaying(id3);
  const arrived = S("lib/busyfiles").register((abs) => (abs.startsWith(path.join(shows, "Smart Show")) ? "being moved to another drive" : null));
  r = await smartclean.sweep();
  assert.deepEqual(r.cleaned, [], "not out of a move");
  assert.equal(fs.existsSync(ep3), true);
  arrived();

  // the admin pressed "Always keep it" on the show
  const untouched = S("media/untouched");
  const { show } = epIds("Smart Show");
  untouched.pin(show.id, true, { name: "Smart Show", kind: "show" });
  r = await smartclean.sweep();
  assert.deepEqual(r.cleaned, [], "kept is kept");
  assert.equal(fs.existsSync(ep3), true);
  untouched.pin(show.id, false);

  // later: the next hourly look cleans it
  r = await smartclean.sweep();
  assert.equal(r.cleaned.length, 1);
  assert.equal(fs.existsSync(ep3), false);
});
