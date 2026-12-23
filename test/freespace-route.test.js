// "Free up space" through the REAL routes (src/routes/admin.js):
// GET /api/admin/library/freeup lists what is safe to remove (with the disk
// forecast), POST /api/admin/library/freeup/delete removes ONLY the keys the
// admin confirmed, each checked again — still safe, nobody playing it — and
// through the existing deletes (a film's folder, an episode's file, one copy).
//
// On a private server with real files (test/support/home.js).
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

const ADMIN = "private-test-admin";
const DAY = 86400e3;
let root, base;
let S, scanner, inuse, profiles;
const admin = { "X-Admin-Password": ADMIN };

const call = async (method, url, { body, headers = admin } = {}) => {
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
const play = async (id) => {
  const r = await fetch(`${base}/stream/video/${id}`, { headers: { Range: "bytes=0-1023" } });
  await r.arrayBuffer();
  assert.ok(r.status === 206 || r.status === 200, `the stream route served ${id}: ${r.status}`);
};
const stopPlaying = (id) => inuse.touch(id, Date.now() - inuse.WINDOW_MS - 1000);
// (a file's date can be set, the day its copy was made cannot: it is as old as the test says)
const copiedIn = new Map(); // path -> when this copy was made
const writeVideo = (p, fill, size, daysOld) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(size, fill));
  const t = (Date.now() - daysOld * DAY) / 1000;
  fs.utimesSync(p, t, t);
  return p;
};
const pstate = (pid) => {
  const st = profiles._internals.store.data;
  st.state = st.state || {};
  st.state[pid] = st.state[pid] || {};
  st.state[pid].progress = st.state[pid].progress || {};
  st.state[pid].watchlist = st.state[pid].watchlist || [];
  return st.state[pid];
};
const finished = (pid, id) => { pstate(pid).progress[id] = { position: 2650, duration: 2700, finished: true, updatedAt: Date.now() - 5 * DAY }; };
const partway = (pid, id) => { pstate(pid).progress[id] = { position: 600, duration: 2700, finished: false, updatedAt: Date.now() }; };
const onList = (pid, id) => { pstate(pid).watchlist.push(id); };

const paths = {};
const ids = {};
let movies, shows;

before(async () => {
  const H = home({ adminPassword: ADMIN });
  root = H.root;
  movies = H.movies;
  shows = H.shows;
  // 3 days of download history: two finished downloads
  const iso = (d) => new Date(Date.now() - d * DAY).toISOString();
  fs.writeFileSync(path.join(root, "data", "downloads.json"), JSON.stringify([
    { id: "dlaaaaaaaaa1", title: "Older Pull", type: "movie", status: "done", at: iso(3), doneAt: iso(2.5), sizeBytes: 6 * 1024 ** 3 },
    { id: "dlaaaaaaaaa2", title: "Newer Pull", type: "movie", status: "done", at: iso(1), doneAt: iso(0.5), sizeBytes: 3 * 1024 ** 3 },
  ]));
  S = H.S;
  const config = S("config");
  scanner = S("media/scanner");
  inuse = S("lib/inuse");
  profiles = S("profiles");

  base = await H.listen("routes/stream", "routes/admin");

  paths.safe = writeVideo(path.join(movies, "Safe Film (2001)", "Safe Film (2001).mkv"), 1, 50000, 94);
  paths.midway = writeVideo(path.join(movies, "Midway Film (2002)", "Midway Film (2002).mkv"), 2, 40000, 94);
  paths.listed = writeVideo(path.join(movies, "Listed Film (2003)", "Listed Film (2003).mkv"), 3, 30000, 94);
  paths.fresh = writeVideo(path.join(movies, "Fresh Film (2004)", "Fresh Film (2004).mkv"), 4, 20000, 5);
  paths.later = writeVideo(path.join(movies, "Later Film (2005)", "Later Film (2005).mkv"), 5, 25000, 94);
  // one film held twice in its folder: the bigger 1080p is the one indexed
  paths.twiceA = writeVideo(path.join(movies, "Twice Film (2010)", "A Twice Film 1080p.mkv"), 6, 60000, 94);
  paths.twiceB = writeVideo(path.join(movies, "Twice Film (2010)", "B Twice Film 720p.mkv"), 7, 20000, 94);
  for (let e = 1; e <= 3; e++) paths[`e${e}`] = writeVideo(path.join(shows, "Free Show", "Season 01", `Free Show S01E0${e}.mkv`), 10 + e, 10000 + e * 1000, 120);
  S("media/untouched")._internals.use({ bornAt: (abs) => copiedIn.get(abs) || 0 });
  scanner.scan();
  for (const k of Object.keys(paths)) if (k !== "twiceB") ids[k] = scanner.idForPath(paths[k]);
  for (const [k, v] of Object.entries(ids)) assert.ok(v, `${k} is in the library`);

  const pstore = profiles._internals.store;
  pstore.data.profiles.push({ id: "p-ann", name: "Ann", prefs: {} });
  pstore.data.profiles.push({ id: "p-ben", name: "Ben", prefs: {} });
  for (const k of ["safe", "midway", "listed", "fresh", "later", "e1", "e2", "e3"]) finished("p-ann", ids[k]);
  finished("p-ben", ids.safe);
  partway("p-ben", ids.midway);
  onList("p-ben", ids.listed);
  // everyone has been on Aurora since their last play (an away person's last
  // title is kept for them and never suggested — media/untouched.js)
  pstore.data.access = pstore.data.access || {};
  pstore.data.access["p-ann"] = [{ key: "test", ip: "127.0.0.1", device: null, first: Date.now(), last: Date.now(), count: 1, fails: 0 }];
  pstore.data.access["p-ben"] = [{ key: "test", ip: "127.0.0.1", device: null, first: Date.now(), last: Date.now(), count: 1, fails: 0 }];
});

test("admin only", async () => {
  assert.equal((await call("GET", "/api/admin/library/freeup", { headers: {} })).status, 403);
  assert.equal((await call("POST", "/api/admin/library/freeup/delete", { body: { keys: ["m:x"] }, headers: {} })).status, 403);
});

test("somebody in the middle of a film's other version is in the middle of the film: removing it removes both", async () => {
  const other = scanner.filmCopiesOf(ids.twiceA)[0].id;
  const list = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body;
  const offered = (d) => [...d.safe.flatMap((x) => x.ids), ...d.never.map((x) => x.id)].includes(ids.twiceA);
  const untouched = S("media/untouched")._internals.data();
  const ann = pstate("p-ann").progress;
  const ben = pstate("p-ben").progress;
  assert.ok(offered(await list()), "nobody played it for 94 days");
  finished("p-ann", ids.twiceA);
  assert.ok(offered(await list()), "Ann finished it, nobody else began it");
  untouched.plays[ids.twiceA] = { at: Date.now() - 5 * DAY, by: "p-ann" };
  assert.equal((await list()).safe.find((x) => x.ids.includes(ids.twiceA)).fileBytes, 80000, "and says what both take: \"give me 100 GB\" ticks until there is enough");
  delete untouched.plays[ids.twiceA];
  partway("p-ben", other);
  untouched.plays[other] = { at: Date.now(), by: "p-ben" };
  assert.ok(!offered(await list()), "Ben is in the middle of the 720p");
  finished("p-ben", other);
  delete untouched.plays[other];
  assert.ok(offered(await list()), "Ben finished it too");
  delete ann[ids.twiceA];
  delete ben[other];
});

test("a film on somebody's My List is on it whichever version they chose to play", async () => {
  const other = scanner.filmCopiesOf(ids.twiceA)[0].id;
  assert.equal(scanner.findById(other).id, other, "(its page has the chosen version's id, and My List gets that)");
  const untouched = S("media/untouched");
  const offered = async () => {
    const d = (await call("GET", "/api/admin/library/freeup?days=60")).body;
    return [d.safe.some((x) => x.ids.includes(ids.twiceA)), d.never.some((x) => x.id === ids.twiceA)];
  };
  assert.deepEqual(await offered(), [false, true], "nobody ever watched it");
  onList("p-ben", other);
  untouched.setSettings({ untouchedKeepMyList: true });
  assert.deepEqual(await offered(), [false, false], "Ben's My List is kept, as the admin says");
  untouched.setSettings({ untouchedKeepMyList: false });
  finished("p-ann", ids.twiceA);
  untouched._internals.data().plays[ids.twiceA] = { at: Date.now() - 5 * DAY, by: "p-ann" };
  assert.deepEqual(await offered(), [false, false], "nor as \"everybody finished it\"");
  pstate("p-ben").watchlist.pop();
  assert.deepEqual(await offered(), [true, false], "off his list again");
  delete pstate("p-ann").progress[ids.twiceA];
  delete untouched._internals.data().plays[ids.twiceA];
});

test("the episodes somebody comes to next are not offered: not as \"everybody finished it\", not as \"nobody ever watched it\"", async () => {
  const offered = async () => {
    const d = (await call("GET", "/api/admin/library/freeup?days=60")).body;
    return [...d.safe.flatMap((x) => x.ids), ...d.never.map((x) => x.id)].filter((id) => [ids.e1, ids.e2, ids.e3].includes(id)).sort();
  };
  const all = [ids.e1, ids.e2, ids.e3].sort();
  const ann = pstate("p-ann").progress;
  const ben = pstate("p-ben").progress;
  assert.deepEqual(await offered(), all, "Ann finished the show");
  finished("p-ben", ids.e1);
  assert.deepEqual(await offered(), [ids.e1], "Ben finished the first one some days ago");
  delete ann[ids.e3];
  const { plays, boosts } = S("media/untouched")._internals.data();
  const played = plays[ids.e3];
  for (const k of Object.keys(boosts)) delete boosts[k]; // (which of hers was the last is a matter of a millisecond here)
  delete plays[ids.e3];
  assert.deepEqual(await offered(), [ids.e1], "nor what neither of them has got to");
  ben[ids.e1].updatedAt = Date.now() - 30 * DAY;
  ann[ids.e2].updatedAt = Date.now() - 30 * DAY;
  ann[ids.e1].updatedAt = Date.now() - 31 * DAY;
  assert.deepEqual(await offered(), all, "both gave it up a month ago");
  finished("p-ann", ids.e1);
  finished("p-ann", ids.e2);
  finished("p-ann", ids.e3);
  plays[ids.e3] = played;
  delete ben[ids.e1];
});

test("while a drive does not answer, nothing on it is offered, nor the copy that is left on another", async (t) => {
  const list = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body;
  const before = await list();
  assert.ok(before.safe.some((x) => x.key === `m:${ids.later}`));
  assert.equal(before.duplicates[0].fileName, "B Twice Film 720p.mkv");
  const drives = S("lib/drives");
  t.mock.method(drives, "isDown", (abs) => abs === paths.later || abs === paths.twiceA);
  const d = await list();
  assert.ok(!d.safe.some((x) => x.key === `m:${ids.later}`), "a delete there would only hang");
  assert.equal(d.duplicates.length, 0, "the 720p is the only one anybody can play now");
});

test("a film kept in the same folder on two drives: with the one away the other is no second copy", async (t) => {
  const { LIBRARIES } = S("config");
  const nas = path.join(root, "nas", "movies");
  const there = writeVideo(path.join(nas, "Mirrored Film (2014)", "Mirrored Film (2014).mkv"), 30, 9500, 94);
  const here = writeVideo(path.join(movies, "Mirrored Film (2014)", "Mirrored Film (2014).mkv"), 30, 9500, 94);
  LIBRARIES.movies.unshift(nas);
  try {
    await scanner.scanAsync({ force: true });
    const spare = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body.duplicates.filter((x) => x.name === "Mirrored Film (2014)");
    const [row] = await spare();
    assert.ok(row, "two of it");
    t.mock.method(S("lib/drives"), "isDown", (abs) => abs.startsWith(nas));
    assert.deepEqual(await spare(), [], "the one here is the only one anybody can play");
    const r = await call("POST", "/api/admin/library/freeup/delete", { body: { keys: [row.key], days: 60 } });
    assert.equal(r.body.deleted.length, 0);
    assert.ok(fs.existsSync(here));
  } finally {
    LIBRARIES.movies.shift();
    for (const p of [there, here]) fs.rmSync(path.dirname(p), { recursive: true });
    await scanner.scanAsync({ force: true });
  }
});

test("a film copied in by hand keeps its old date, and is as old here as its copy is", async () => {
  const list = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body;
  assert.ok((await list()).safe.some((x) => x.key === `m:${ids.safe}`));
  copiedIn.set(paths.safe, Date.now() - 2 * DAY);
  copiedIn.set(paths.twiceA, Date.now() - 2 * DAY);
  try {
    const d = await list();
    assert.ok(!d.safe.some((x) => x.key === `m:${ids.safe}`), "seen by everybody, but it came two days ago");
    assert.ok(!d.never.some((x) => x.id === ids.twiceA), "nobody played it yet: it came two days ago");
  } finally { copiedIn.clear(); }
  assert.ok((await list()).never.some((x) => x.id === ids.twiceA), "never played for 94 days");
  copiedIn.set(paths.twiceB, Date.now() - 2 * DAY);
  try {
    assert.ok(!(await list()).never.some((x) => x.id === ids.twiceA), "a second version came two days ago, and removing the film removes both");
  } finally { copiedIn.clear(); }
  // Aurora moves it to another drive: the copy there is made today
  const untouched = S("media/untouched");
  copiedIn.set(paths.safe, Date.now() - 90 * DAY);
  untouched.moved([paths.safe, path.join(movies, "nothing.mkv")]);
  copiedIn.set(paths.safe, Date.now());
  assert.ok((await list()).safe.some((x) => x.key === `m:${ids.safe}`), "moved, not new");
  untouched.moved([paths.safe]);
  assert.ok((await list()).safe.some((x) => x.key === `m:${ids.safe}`), "moved again");
  untouched._internals.data().moved[ids.safe].at -= 10 * DAY;
  assert.ok(!(await list()).safe.some((x) => x.key === `m:${ids.safe}`), "a copy made long after the move is a new one");
  copiedIn.clear();
  delete untouched._internals.data().moved[ids.safe];
  assert.ok(Math.abs(scanner.walkedStat(paths.safe).born - fs.statSync(paths.safe).birthtimeMs) <= 1, "the library's look at the disk brings it");
});

test("a film with the admin's own file among its versions is the admin's: removing it removes that one too", async () => {
  const untouched = S("media/untouched");
  const list = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body;
  const offered = (d) => d.never.some((x) => x.id === ids.twiceA);
  assert.ok(offered(await list()));
  untouched.noteUpload(paths.twiceB);
  const { uploads } = untouched._internals.data();
  for (const k of Object.keys(uploads)) uploads[k] = Date.now() - 94 * DAY;
  let d = await list();
  assert.ok(!offered(d), "added by hand, long ago");
  assert.equal(d.untouched.exempt.uploads, 1);
  untouched.setSettings({ untouchedUploads: true });
  assert.ok(offered(await list()), "offered when the admin says so");
  untouched.setSettings({ untouchedUploads: false });
  for (const k of Object.keys(uploads)) delete uploads[k];
});

test("a film's other file that is much shorter is not offered as a second copy of it", async (t) => {
  const spare = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body.duplicates.length;
  assert.equal(await spare(), 1);
  const real = scanner.findById;
  t.mock.method(scanner, "findById", (id) => { const it = real(id); return it && { ...it, duration: id === ids.twiceA ? 7200 : 2400 }; });
  assert.equal(await spare(), 0);
});

test("\"Always keep it\" and \"Files I added myself\" hold for a second copy too", async () => {
  const untouched = S("media/untouched");
  const spare = async () => (await call("GET", "/api/admin/library/freeup?days=60")).body.duplicates.map((x) => x.fileName);
  assert.deepEqual(await spare(), ["B Twice Film 720p.mkv"]);
  untouched.pin(ids.twiceA, true, { name: "Twice Film", kind: "movie" });
  assert.deepEqual(await spare(), [], "kept is never offered");
  untouched.pin(ids.twiceA, false);
  untouched.noteUpload(paths.twiceB);
  assert.deepEqual(await spare(), [], "the admin's own file");
  untouched.setSettings({ untouchedUploads: true });
  assert.deepEqual(await spare(), ["B Twice Film 720p.mkv"], "offered when the admin says so");
  untouched.setSettings({ untouchedUploads: false });
  const { uploads } = untouched._internals.data();
  for (const k of Object.keys(uploads)) delete uploads[k];
  untouched.noteUpload(paths.twiceA);
  assert.deepEqual(await spare(), ["B Twice Film 720p.mkv"], "the download beside the admin's own file is a second copy");
  for (const k of Object.keys(uploads)) delete uploads[k];
});

test("the list: finished by everyone who started it, on nobody's My List, old enough — plus the extra copy; with the forecast", async () => {
  const r = await call("GET", "/api/admin/library/freeup?days=60");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body;
  assert.equal(d.days, 60);
  const keys = d.safe.map((x) => x.key).sort();
  assert.deepEqual(keys, [`m:${ids.later}`, `m:${ids.safe}`, `s:${scanner.index.shows[0].id}`].sort(), "midway (Ben is part-way), listed (Ben's My List), fresh (5 days) and the unwatched Twice Film are not offered");
  const safe = d.safe.find((x) => x.key === `m:${ids.safe}`);
  assert.equal(safe.why, "watched by Ann and Ben, nobody's My List, 94 days old");
  const show = d.safe.find((x) => x.kind === "show");
  assert.match(show.why, /^3 episodes \(S01E01–S01E03\) watched by Ann, nobody's My List, 120\+ days old$/);
  assert.equal(d.duplicates.length, 1);
  assert.equal(d.duplicates[0].fileName, "B Twice Film 720p.mkv");
  assert.match(d.duplicates[0].why, /^an extra 720p copy — the 1080p copy \(.+\) stays and is the one the app plays$/);
  // …and the 45-day rule's own group (media/untouched.js): Twice Film, 94 days
  // in the library and never played, is "Never played"
  assert.deepEqual(d.never.map((x) => x.id), [ids.twiceA]);
  assert.match(d.never[0].why, /^Never played · arrived /);
  assert.equal(d.totals.all.count, 5);
  // the forecast: 9 GB in the 3 days recorded so far
  assert.equal(d.forecast.state, "filling");
  assert.match(d.forecast.line, /until full at the pace of the 3 days recorded so far$/);
  assert.ok(d.disk.free > 0);
  // fewer days lets the fresh one in
  const zero = await call("GET", "/api/admin/library/freeup?days=0");
  assert.ok(zero.body.safe.some((x) => x.key === `m:${ids.fresh}`));
});

test("the list is worked out a few files at a time, and one title's copies without the rest of the library", async () => {
  const freespace = S("media/freespace");
  const work = freespace.gathering({ days: 60 });
  let steps = 0;
  let r;
  while (!(r = work.next()).done) steps++;
  assert.ok(steps > Object.keys(ids).length, `${steps} places to stop at`);
  assert.deepEqual(r.value.duplicates, freespace.gather({ days: 60 }).duplicates);
  const copies = S("media/copies");
  const one = copies.view().find((g) => g.copies.some((c) => c.libraryId === ids.twiceA));
  const { value } = (() => { const g = copies.viewing(new Set([ids.twiceA])); let x; do x = g.next(); while (!x.done); return x; })();
  assert.deepEqual(value, [one], "both files of that film, and nothing else");
});

test("a film whose drive is away is not said to be deleted", async () => {
  const libroots = S("lib/libroots");
  fs.renameSync(movies, `${movies}-away`);
  libroots._reset();
  const r = await call("POST", "/api/admin/library/freeup/delete", { body: { keys: [`m:${ids.safe}`], days: 60 } });
  fs.renameSync(`${movies}-away`, movies);
  libroots._reset();
  assert.deepEqual([r.status, r.body.deleted, r.body.freedBytes], [200, [], 0]);
  assert.match(r.body.skipped[0].why, /drive/);
  assert.deepEqual((await call("GET", "/api/admin/library/freeup?days=60")).body.removed, [], "nor listed under Deleted lately");
});

test("remove: only the confirmed keys, each checked again; a key no longer safe and a made-up key are kept", async () => {
  // between the list and the yes, Ben puts Later Film on his My List
  onList("p-ben", ids.later);
  const dup = (await call("GET", "/api/admin/library/freeup?days=60")).body.duplicates[0];
  const r = await call("POST", "/api/admin/library/freeup/delete", { body: { keys: [`m:${ids.safe}`, dup.key, `m:${ids.later}`, `m:${ids.midway}`, "m:nope"], days: 60 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.deleted.map((x) => x.key).sort(), [`m:${ids.safe}`, dup.key].sort());
  assert.deepEqual(r.body.skipped.map((x) => [x.key, x.reason]).sort(), [[`m:${ids.later}`, "not-safe"], [`m:${ids.midway}`, "not-safe"], ["m:nope", "not-safe"]].sort());
  assert.ok(r.body.freedBytes >= 50000 + 20000);
  assert.ok(!fs.existsSync(paths.safe), "the safe film's file is gone");
  assert.ok(!fs.existsSync(path.dirname(paths.safe)), "with its folder (the On disk delete)");
  assert.ok(!fs.existsSync(paths.twiceB), "the extra copy is gone");
  assert.ok(fs.existsSync(paths.twiceA), "the copy that stays, stays");
  for (const k of ["midway", "listed", "fresh", "later"]) assert.ok(fs.existsSync(paths[k]), `${k} is untouched`);
  // the list no longer offers them
  const after = (await call("GET", "/api/admin/library/freeup?days=60")).body;
  assert.ok(!after.safe.some((x) => x.key === `m:${ids.safe}`));
  assert.equal(after.duplicates.length, 0);
});

test("a show's episode being played is kept; the others go", async () => {
  await play(ids.e2);
  const d = (await call("GET", "/api/admin/library/freeup?days=60")).body;
  const show = d.safe.find((x) => x.kind === "show");
  assert.deepEqual(show.ids.sort(), [ids.e1, ids.e3].sort(), "the one being played is not among what it removes");
  assert.equal(show.episodes.find((e) => e.id === ids.e2).inUse, true);
  const r = await call("POST", "/api/admin/library/freeup/delete", { body: { keys: [show.key], days: 60 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.deleted.length, 1);
  assert.ok(!fs.existsSync(paths.e1) && !fs.existsSync(paths.e3));
  assert.ok(fs.existsSync(paths.e2), "the one being played stays");
  stopPlaying(ids.e2);
});

test("a title in two places: one goes, and the page does not say of either that the other stays when both are ticked", async () => {
  // the big copy is old and done with, the small one came three days ago
  const oldEp = writeVideo(path.join(shows, "Doubled Show", "Season 01", "Doubled Show S01E02 1080p.mkv"), 20, 30000, 120);
  const newEp = writeVideo(path.join(shows, "Doubled Show", "Season 01", "Doubled Show S01E02 720p.mkv"), 21, 9000, 3);
  const oldFilm = writeVideo(path.join(movies, "Doubled Film (2012)", "Doubled Film (2012).mkv"), 22, 35000, 94);
  const newFilm = writeVideo(path.join(movies, "Doubled Film small (2012)", "Doubled Film small (2012).mkv"), 23, 9000, 3);
  // (and one whose copies are both old: the small one is a second copy, counted once)
  const bothA = writeVideo(path.join(movies, "Paired Film (2013)", "Paired Film (2013).mkv"), 24, 36000, 94);
  const bothB = writeVideo(path.join(movies, "Paired Film small (2013)", "Paired Film small (2013).mkv"), 25, 8000, 94);
  const imdb = S("media/imdb");
  for (const [t, y, tt] of [["Doubled Film", 2012, "tt8000001"], ["Paired Film", 2013, "tt8000002"]]) for (const name of [t, `${t} small`]) imdb.remember(name, "movie", y, tt);
  await scanner.scanAsync({ force: true });
  const id = (p) => scanner.idForPath(p);
  const { plays } = S("media/untouched")._internals.data();
  for (const p of [oldEp, newEp]) { finished("p-ann", id(p)); plays[id(p)] = { at: Date.now() - 5 * DAY, by: "p-ann" }; }
  const d = (await call("GET", "/api/admin/library/freeup?days=60")).body;
  const all = ["safe", "duplicates", "idle", "never"].flatMap((g) => d[g]).filter((r) => !r.inUse);
  const files = all.flatMap((r) => (r.kind === "show" ? r.ids : [r.id || r.ids[0]]));
  assert.ok(files.includes(id(oldEp)) && files.includes(id(oldFilm)) && files.includes(id(bothA)) && files.includes(id(bothB)));
  assert.ok(d.safe.some((r) => r.kind === "show" && r.ids.includes(id(oldEp))), "Ann finished it");
  assert.equal(new Set(files).size, files.length, "each file once");
  assert.equal(d.duplicates.length, 1);
  assert.equal(d.duplicates[0].id, id(bothB));
  // the admin presses "All"
  const r = await call("POST", "/api/admin/library/freeup/delete", { body: { keys: all.map((x) => x.key), days: 60 } });
  assert.deepEqual(r.body.skipped, []);
  assert.ok(![oldEp, oldFilm, bothA, bothB].some((p) => fs.existsSync(p)));
  assert.ok(fs.existsSync(newEp), "the episode's new copy is what is left of it");
  assert.ok(fs.existsSync(newFilm), "and the film's");
});

test("bad bodies are refused", async () => {
  assert.equal((await call("POST", "/api/admin/library/freeup/delete", { body: {} })).status, 400);
  assert.equal((await call("POST", "/api/admin/library/freeup/delete", { body: { keys: [] } })).status, 400);
  assert.equal((await call("POST", "/api/admin/library/freeup/delete", { body: { keys: "m:x" } })).status, 400);
});
