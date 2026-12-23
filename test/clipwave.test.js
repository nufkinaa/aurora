// The Clipwave door (src/routes/clipwave.js), where a whole server is not needed: cuts that
// are hung up on, a drive that is away, a borrowed poster. The contract itself, end to end:
// test/server-routes.test.js. The library is a few made-up items, ffmpeg a process that
// only writes.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const cp = require("child_process");
const express = require("express");
const until = require("./support/until");

// (before the router takes its own hold of spawn)
const realSpawn = cp.spawn;
let cuts = 0;
cp.spawn = (cmd, args, opts) => {
  if (!args.includes("pipe:1")) return realSpawn(cmd, args, opts);
  cuts++;
  return realSpawn(process.execPath, ["-e", "const b=Buffer.alloc(1<<20);let n=0;const w=()=>{while(n++<200)if(!process.stdout.write(b))return process.stdout.once('drain',w)};w()"], opts);
};
const config = require("../src/config");
config.ffmpegAvailable = true;
const scanner = require("../src/media/scanner");
const router = require("../src/routes/clipwave");
const token = require("../src/lib/clipwavetokens").create("test").token;
const { jobs, resetOpus } = router._internals;

const ITEM = { id: "film1", type: "movie", title: "Paper Harbor", year: 2019, subtitles: [], cover: null };
let file = __filename;
scanner.findById = (id) => (id === ITEM.id ? ITEM : null);
scanner.resolve = (id) => (id === ITEM.id ? { kind: "video", path: file } : null);

let port = 0;
let server = null;
test.before(async () => {
  server = http.createServer(express().use(router));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
test.after(() => { cp.spawn = realSpawn; server.closeAllConnections(); server.close(); });
const headers = { Authorization: `Bearer ${token}` };
const ask = (p) => fetch(`http://127.0.0.1:${port}/clipwave/v1/items/${ITEM.id}${p}`, { headers });
// asks, reads nothing of the answer, and hangs up. -> the status
const hangUp = (p, after = "response") => new Promise((resolve, reject) => {
  const q = http.get({ port, host: "127.0.0.1", path: `/clipwave/v1/items/${ITEM.id}${p}`, headers });
  q.on("response", (res) => { res.on("error", () => {}); setTimeout(() => { q.destroy(); resolve(res.statusCode); }, 150); });
  q.on("error", (e) => (after === "response" ? reject(e) : resolve(null)));
  if (after !== "response") after.then(() => q.destroy());
});

test("a cut whose reader hangs up in the middle gives its place back: the next ones are cut too", async () => {
  for (let i = 0; i < 4; i++) {
    assert.equal(await hangUp("/clip?start=0&end=5"), 200, `cut ${i + 1}`);
    await until(() => jobs() === 0, "the place of the cut is free again", 5000);
  }
});

test("a reader that is gone before its cut begins starts none", async (t) => {
  let looked;
  const looking = new Promise((r) => { looked = r; });
  let answer;
  t.mock.method(require("../src/lib/spawner"), "run", () => { looked(); return new Promise((r) => { answer = () => r({ stdout: "libopus" }); }); });
  resetOpus(null);
  const before = cuts;
  const gone = new Promise((r) => server.once("connection", (s) => s.once("close", r)));
  await hangUp("/audio", looking);
  await gone;
  answer();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(cuts, before, "nobody waits for this sound: it is not made");
  assert.equal(jobs(), 0);
});

test("a drive that is away: \"try again in a minute\", and nobody waits for the drive", async (t) => {
  const away = path.join(path.parse(__filename).root, "away", "Paper Harbor.mkv");
  file = away;
  t.after(() => { file = __filename; });
  t.mock.method(require("../src/lib/drives"), "unavailableFor", (abs) => (abs === away ? { name: "Films" } : null));
  const touched = [];
  for (const how of ["statSync", "existsSync"]) {
    const real = fs[how];
    t.mock.method(fs, how, (p, ...rest) => { if (p === away) touched.push(how); return real.call(fs, p, ...rest); });
  }
  resetOpus(true);
  for (const p of ["/clip?start=0&end=5", "/audio"]) {
    const r = await ask(p);
    assert.equal(r.status, 503, p);
    assert.equal(r.headers.get("retry-after"), "60");
    assert.equal((await r.json()).error.code, "busy");
  }
  assert.equal((await ask("")).status, 200, "what is known of the film is told");
  assert.deepEqual(touched, [], "a dead network drive holds up the whole server for as long as it is asked");
});

// The film has a subtitle file beside it.
const sidecar = (t, at) => {
  ITEM.subtitles = [{ lang: "en", label: "English", url: "/stream/subtitle/sub1" }];
  const resolve = scanner.resolve;
  scanner.resolve = (id) => (id === "sub1" ? { kind: "subtitle", path: at } : resolve(id));
  t.after(() => { ITEM.subtitles = []; scanner.resolve = resolve; });
};
test("a subtitle file next to a film on a drive that is away: the same answer, and nobody waits for it either", async (t) => {
  const away = path.join(path.parse(__filename).root, "away", "Paper Harbor.en.srt");
  sidecar(t, away);
  t.mock.method(require("../src/lib/drives"), "unavailableFor", (abs) => (abs === away ? { name: "Films" } : null));
  const real = fs.readFileSync;
  let read = 0;
  t.mock.method(fs, "readFileSync", (p, ...rest) => { if (p === away) read++; return real.call(fs, p, ...rest); });
  const r = await ask("/subtitles/x_sub1");
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("retry-after"), "60");
  assert.equal(read, 0, "the whole server would wait for that drive");
});

test("a .vtt file beside a film is told as SRT, not with the way WebVTT writes things", async (t) => {
  const at = path.join(config.DATA_DIR, "Paper Harbor.en.vtt");
  fs.writeFileSync(at, [
    "WEBVTT", "",
    "00:01.000 --> 00:02.000 line:90%", "<v Dana>Tom &amp; Jerry &lt;3", "",
    "00:03.000 --> 00:04.000", "<c.yellow><i.loud>Go</i></c> <00:03.500>now", "",
  ].join("\n"));
  sidecar(t, at);
  assert.equal(await (await ask("/subtitles/x_sub1")).text(), [
    "1", "00:00:01,000 --> 00:00:02,000", "Tom & Jerry <3", "",
    "2", "00:00:03,000 --> 00:00:04,000", "<i>Go</i> now", "",
  ].join("\n"));
  // (an .srt has no such way: what it says, it says)
  const srt = at.replace(/vtt$/, "srt");
  fs.writeFileSync(srt, "1\n00:00:01,000 --> 00:00:02,000\n&amp; is an ampersand\n");
  sidecar(t, srt);
  assert.match(await (await ask("/subtitles/x_sub1")).text(), /&amp; is an ampersand/);
});

const find = async (q) => (await (await fetch(`http://127.0.0.1:${port}/clipwave/v1/search?q=${encodeURIComponent(q)}`, { headers })).json()).items;
test("a film that landed just now is found with its id and the poster Aurora borrows for it", async (t) => {
  const movies = scanner.index.movies;
  t.after(() => { scanner.index.movies = movies; ITEM.cover = null; delete ITEM.coverIsBackup; delete ITEM.imdbId; });
  t.mock.method(require("../src/media/imdb"), "cachedIdFor", (title) => (title === ITEM.title ? "tt1234567" : null));
  scanner.index.movies = [ITEM];
  scanner.index.version++;
  const items = await find("paper");
  assert.deepEqual(items.map((i) => [i.id, i.imdbId, i.posterPath]), [["film1", "tt1234567", "/v1/items/film1/poster"]]);
});

test("a film called \"10x10\" and a show called \"3x3 Eyes\" are found by their names; \"haven 3x07\" is still that episode", async (t) => {
  const { movies, shows } = scanner.index;
  t.after(() => { Object.assign(scanner.index, { movies, shows }); scanner.index.version++; });
  const show = (id, title, season, episode) => ({ id, type: "show", title, cover: null, seasons: [{ number: season, episodes: [{ id: `${id}-ep`, title: "The Door", season, episode }] }] });
  scanner.index.movies = [{ id: "m-ten", type: "movie", title: "10x10", year: 2018 }];
  scanner.index.shows = [show("s-eyes", "3x3 Eyes", 1, 1), show("s-haven", "Haven", 3, 7)];
  scanner.index.version++;
  const ids = async (q) => (await find(q)).map((i) => i.id);
  assert.deepEqual(await ids("10x10"), ["m-ten"]);
  assert.deepEqual(await ids("3x3 eyes"), ["s-eyes"]);
  assert.deepEqual(await ids("haven 3x07"), ["s-haven-ep"]);
});

test("a title is found however its words are joined: \"spiderman\", \"oceans eleven\", \"law and order\"", async (t) => {
  const { movies } = scanner.index;
  t.after(() => { scanner.index.movies = movies; scanner.index.version++; });
  scanner.index.movies = [["Spider-Man", 2002], ["Ocean's Eleven", 2001], ["Law & Order", 1990], ["Spiderhead", 2022], ["The Return", 2003]]
    .map(([title, year], i) => ({ id: `m${i}`, type: "movie", title, year, cover: null }));
  scanner.index.version++;
  const titles = async (q) => (await find(q)).map((i) => i.title);
  for (const [q, title] of [["spiderman", "Spider-Man"], ["spiderman 2002", "Spider-Man"], ["spider head", "Spiderhead"], ["oceans eleven", "Ocean's Eleven"], ["ocean’s eleven", "Ocean's Eleven"], ["law and order", "Law & Order"], ["law & order", "Law & Order"], ["law order", "Law & Order"]]) assert.deepEqual(await titles(q), [title], q);
  assert.deepEqual(await titles("there"), [], "\"The Return\" only looks like it with its spaces gone");
});

test("a film without a cover of its own has the poster Aurora borrowed for it", async (t) => {
  const online = require("../src/media/online");
  const png = path.join(config.DATA_DIR, "borrowed.png");
  fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  t.mock.method(online, "posterFile", (name) => (name === "borrowed.png" ? png : null));
  const fallback = require("../src/media/posterfallback");
  const asked = [];
  t.mock.method(fallback, "resolve", async (q) => { asked.push(q); return "borrowed.png"; });
  ITEM.cover = fallback.urlFor({ imdbId: "tt1234567", type: "movie", title: "Paper Harbor", year: 2019 });
  t.after(() => { ITEM.cover = null; });
  const r = await ask("/poster");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.deepEqual(asked, [{ imdbId: "tt1234567", type: "movie", title: "Paper Harbor", year: 2019 }]);
});
