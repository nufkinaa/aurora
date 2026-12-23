// What somebody asked Aurora to get, once it has come: Home's "Ready to watch"
// (src/media/readyrow.js), whose it is, taking it off; and what happens when the file has gone
// since (src/media/gonetitles.js): nothing goes on offering it, and the answer says what it was.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const until = require("./support/until");
const home = require("./support/home");

let H, base, downloads, scanner, profiles, realtime, readyrow;
let ann, ben;
const sent = [];
const DAY = 86400e3;
const FILM = "tt7300001";
const SHOW = "tt7300002";
const write = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(4096, 7)); return file; };
const get = async (url) => { const r = await fetch(base + url); return { status: r.status, body: await r.json() }; };
const post = async (url, body) => { const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const rows = async (who) => (await get(`/api/home?profile=${who.id}`)).body.rows;
const ready = async (who) => ((await rows(who)).find((r) => r.id === "ready") || { items: [] }).items.map((i) => i.title);
const mine = async (who) => (await get(`/api/downloads?profile=${who.id}`)).body.filter((j) => j.mine).map((j) => j.id);
let n = 0;
const landed = (destPath, over = {}) => {
  const job = { id: `job${++n}`, infoHash: String(n).padStart(40, "a"), fileIdx: 0, type: "movie", imdbId: FILM, title: "Quiet Harbour", label: "Quiet Harbour", status: "done", progress: 1, profile: ann.id, at: new Date(Date.now() - DAY).toISOString(), doneAt: new Date(Date.now() - DAY).toISOString(), destPath, ...over };
  downloads._internals.store.data.push(job);
  return job;
};
const film = () => path.join(H.movies, "Quiet Harbour (2021)", "Quiet.Harbour.2021.1080p.mkv");
const episode = (e) => path.join(H.shows, "Night Ferry", "Season 1", `Night.Ferry.S01E0${e}.1080p.mkv`);

before(async () => {
  H = home();
  downloads = H.S("media/downloads");
  scanner = H.S("media/scanner");
  profiles = H.S("profiles");
  realtime = H.S("realtime");
  readyrow = H.S("media/readyrow");
  realtime.broadcastAll = (m) => sent.push(m);
  base = await H.listen("routes/api", "routes/downloads");
  const person = (name, id) => { const p = { id, name, createdAt: Date.now(), prefs: {} }; profiles._internals.store.data.profiles.push(p); return p; };
  ann = person("Ann", "aaaaaaaaaaaa");
  ben = person("Ben", "bbbbbbbbbbbb");
  write(film());
  for (const e of [1, 2, 3]) write(episode(e));
  H.S("media/imdb").remember("Quiet Harbour", "movie", 2021, FILM);
  H.S("media/imdb").remember("Night Ferry", "show", null, SHOW);
  scanner.scan();
});

test("what came is on Home until it is gone on with, watched, taken off or a month old; for who asked, and for who joined", async () => {
  assert.deepEqual(await ready(ann), []);
  const f = landed(film(), { also: [ben.id] });
  const eps = [1, 2, 3].map((e) => landed(episode(e), { type: "show", imdbId: SHOW, title: "Night Ferry", label: `Night Ferry S1 E${e}`, season: 1, episode: e, doneAt: new Date(Date.now() - 2 * 3600e3).toISOString() }));
  // (a landing makes both their Homes anew; the queue was written by hand here)
  for (const p of [ann, ben]) profiles.setRating(p.id, "x", 1);
  assert.deepEqual(await ready(ann), ["Night Ferry", "Quiet Harbour"], "one card a title, the newest first");
  assert.deepEqual(await ready(ben), ["Quiet Harbour"]);
  assert.ok((await mine(ben)).includes(f.id), "who joined a download has it among theirs");
  const row = (await rows(ann)).find((r) => r.id === "ready");
  assert.equal(row.title, "Ready to watch");
  assert.equal(row.live, true);

  // an episode begun: Continue Watching holds the show from here
  const ep1 = scanner.idForPath(episode(1));
  profiles.setProgress(ann.id, ep1, 600, 1800);
  assert.deepEqual(await ready(ann), ["Quiet Harbour"]);
  // ...and put off that row, it does not come back here
  profiles.clearProgress(ann.id, ep1);
  assert.deepEqual(await ready(ann), ["Quiet Harbour"]);
  // a film watched to the end
  profiles.setProgress(ben.id, scanner.idForPath(film()), 5990, 6000);
  assert.deepEqual(await ready(ben), []);
  // taken off: for her alone, and the film and its job stay
  assert.equal((await post(`/api/downloads/${f.id}/dismiss`, { profile: ann.id })).status, 200);
  assert.deepEqual(await ready(ann), []);
  assert.ok(!(await mine(ann)).includes(f.id));
  assert.ok((await mine(ben)).includes(f.id));
  assert.ok(fs.existsSync(film()));
  // ...and Undo
  assert.equal((await post(`/api/downloads/${f.id}/dismiss`, { profile: ann.id, undo: true })).status, 200);
  assert.deepEqual(await ready(ann), ["Quiet Harbour"]);
  await post(`/api/downloads/${f.id}/dismiss`, { profile: ann.id });
  assert.equal(eps.length, 3);
});

test("the rule alone: a month, a file that is gone, the show's other episodes", () => {
  const now = Date.now();
  const at = (d) => new Date(now - d * DAY).toISOString();
  const lib = { f: { id: "f", imdbId: "tt1", title: "F" }, g: { id: "g", title: "G" }, e1: { id: "e1", showId: "s" }, e2: { id: "e2", showId: "s" }, s: { id: "s", imdbId: "tt2", title: "S" } };
  const seen = new Set();
  const names = (jobs, over = {}) => readyrow.pick(jobs, { find: (id) => lib[id] || null, done: (id) => seen.has(id), now, ...over }).map((i) => i.title);
  assert.deepEqual(names([{ libraryId: "f", doneAt: at(29) }, { libraryId: "g", doneAt: at(31) }, { libraryId: "nope", doneAt: at(1) }, { libraryId: null, doneAt: at(1) }]), ["F"]);
  const both = [{ libraryId: "e1", doneAt: at(3) }, { libraryId: "e2", doneAt: at(2) }];
  assert.deepEqual(names(both), ["S"]);
  seen.add("e1");
  assert.deepEqual(names(both), ["S"], "one is left");
  seen.add("e2");
  assert.deepEqual(names(both), []);
  seen.clear();
  assert.deepEqual(names(both, { cw: [{ id: "torrent|x", imdbId: "tt2" }] }), []);
  assert.deepEqual(names(both, { letGo: () => now - 1 * DAY }), []);
  assert.deepEqual(names(both, { letGo: () => now - 9 * DAY }), ["S"], "put off before it came: asked for again since");
});

test("two want the same thing: one lets go, the other still gets it", async () => {
  const j = landed(null, { status: "approved", progress: 0, imdbId: "tt7300009", title: "Slow Boat", label: "Slow Boat", also: [ben.id], doneAt: null });
  let r = await post(`/api/downloads/${j.id}/cancel`, { profile: ann.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.job.mine, false);
  assert.equal(r.body.job.status, "approved");
  assert.ok((await mine(ben)).includes(j.id));
  r = await post(`/api/downloads/${j.id}/cancel`, { profile: ann.id });
  assert.equal(r.status, 403, "no longer hers to stop");
  r = await post(`/api/downloads/${j.id}/cancel`, { profile: ben.id });
  assert.equal(r.body.job.status, "canceled", "nobody wants it any more");
  await post(`/api/downloads/${j.id}/dismiss`, { profile: ben.id });
});

test("a film on a disk that is still waking up: its page comes after a moment, and nobody else waits for that disk", async (t) => {
  const { existsSync } = fs;
  const { access } = fs.promises;
  let held = 0;
  t.mock.method(fs, "existsSync", (p) => { if (p === film()) held++; return existsSync(p); });
  t.mock.method(fs.promises, "access", (p, ...a) => (p === film() ? new Promise(() => {}) : access(p, ...a)));
  const r = await get(`/api/item/${scanner.idForPath(film())}?profile=${ann.id}`);
  assert.equal(r.status, 200, "not known to be gone");
  assert.equal(r.body.title, "Quiet Harbour");
  assert.equal(held, 0, "looks for it while the whole server waits");
});

test("a file that is gone: it leaves every open page at once, and its id says what it was", async () => {
  const gone = scanner.idForPath(episode(2));
  const job = downloads.rawJobs().find((j) => j.destPath === episode(2));
  sent.length = 0;
  // deleted by hand: the library still lists it when Play is pressed
  fs.unlinkSync(episode(2));
  let r = await get(`/api/item/${gone}?profile=${ann.id}`);
  assert.equal(r.status, 404);
  assert.deepEqual(r.body.was, { imdbId: SHOW, type: "show", title: "Night Ferry", season: 1, episode: 2 });
  await until(() => sent.some((m) => m.type === "download_removed" && m.id === job.id), "every open page to drop it");
  assert.equal(scanner.findById(gone), null, "the listing heard of it");
  // ...and from then on, from what was noted when the listing changed
  r = await get(`/api/item/${gone}?profile=${ann.id}`);
  assert.equal(r.status, 404);
  assert.equal(r.body.was.title, "Night Ferry");
  assert.equal(r.body.now, null);
  assert.deepEqual(Object.keys((await get("/api/item/ffffffffffff")).body).sort(), ["error", "now", "was"]);

  // filed under another name: the address of old leads to the file of now
  const was = scanner.idForPath(film());
  const now = path.join(path.dirname(film()), "Quiet Harbour (2021) Remastered 2160p.mkv");
  fs.renameSync(film(), now);
  scanner.scan();
  if (scanner.findById(was)) return; // (the same id: nothing to find)
  r = await get(`/api/item/${was}?profile=${ann.id}`);
  assert.equal(r.status, 404);
  assert.equal(r.body.now, scanner.idForPath(now));
});
