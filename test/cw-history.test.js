// Continue Watching's history writes, through the real route (test/support/home.js):
//   - a late save (an offline copy's queued minutes) carries `at`: older than
//     the title's history it is dropped, newer it keeps its own time — it
//     used to be stamped "now" and take the row back to the plane's episode;
//   - the Undo of a ✕ (`undo`) brings the series back (the ✕ stamped it off
//     the row) in its old place (`at`);
//   - the route says `stale` for a dropped save;
//   - a library episode whose file is gone is known again by its title row.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const http = require("http");
const home = require("./support/home");

let root, base, S, profiles;

const post = (url, body) =>
  new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(base + url, { method: "POST", agent: false, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end(data);
  });

before(async () => {
  const H = home({ libraries: { movies: [], shows: [] } });
  root = H.root;
  S = H.S;
  profiles = S("profiles");
  const store = profiles._internals.store;
  for (const id of ["ann", "bob"]) store.data.profiles.push({ id, name: id, color: "#888", avatar: "x" });
  base = await H.listen("routes/profiles");
});

const SILO = (hash, season, episode) => ({ id: `torrent|${hash.padEnd(40, "0")}|0`, type: "movie", title: `Silo · S${season} E${episode}`, imdbId: "tt14688458", season, episode });
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); // (each save its own millisecond)
const ids = (p) => profiles.continueWatching(p).map((i) => i.id);

test("a late save older than the title's history is dropped; a newer one keeps its own time", () => {
  const e3 = SILO("a3", 1, 3);
  const e5 = SILO("a5", 1, 5);
  const t0 = Date.now() - 60 * 60 * 1000;
  // on the plane (an hour ago): E3 to 20 minutes — queued on the phone
  // meanwhile, on the TV: E5, now
  profiles.setProgress("ann", e5.id, 900, 3000, e5);
  pause();
  assert.deepEqual(ids("ann"), [e5.id]);
  // the phone lands and sends its queue: E3 is older than the row the series' newest?
  // E3 has no row: written, with its own time — so it is not the newest
  assert.equal(profiles.setProgress("ann", e3.id, 1200, 3000, e3, { at: t0 }), true);
  assert.equal(profiles.getProgress("ann")[e3.id].updatedAt, t0);
  assert.deepEqual(ids("ann"), [e5.id], "red before: the replay was stamped now and E3 took the series' card");
  // the same episode watched further on the TV than the queued spot: the queued one is dropped
  profiles.setProgress("ann", e5.id, 1500, 3000, e5);
  assert.equal(profiles.setProgress("ann", e5.id, 600, 3000, e5, { at: t0 + 1000 }), false);
  assert.equal(profiles.getProgress("ann")[e5.id].position, 1500);
  // a stamp from the future is never later than now
  const before = Date.now();
  profiles.setProgress("ann", e5.id, 1600, 3000, e5, { at: Date.now() + 10 * 60 * 1000 });
  assert.ok(profiles.getProgress("ann")[e5.id].updatedAt <= Date.now() && profiles.getProgress("ann")[e5.id].updatedAt >= before);
});

test("the route: a dropped late save answers stale; an ordinary save is as before", async () => {
  const e = SILO("b1", 2, 1);
  let r = await post("/api/profiles/bob/progress", { itemId: e.id, position: 900, duration: 3000, item: e });
  assert.deepEqual(r.body, { ok: true });
  r = await post("/api/profiles/bob/progress", { itemId: e.id, position: 300, duration: 3000, item: e, at: Date.now() - 3600 * 1000 });
  assert.deepEqual(r.body, { ok: true, stale: true });
  assert.equal(profiles.getProgress("bob")[e.id].position, 900);
  r = await post("/api/profiles/bob/progress", { itemId: e.id, position: 950, duration: 3000, item: e, at: "soon" });
  assert.deepEqual(r.body, { ok: true }, "a malformed `at` is ignored: an ordinary save");
  assert.equal(profiles.getProgress("bob")[e.id].position, 950);
});

test("Undo of a ✕: the series comes back, in its old place", () => {
  const film = { id: `torrent|${"f1".padEnd(40, "0")}|0`, type: "movie", title: "Arrival", imdbId: "tt2543164" };
  const ep = SILO("c2", 1, 2);
  pause(); // (after bob's show from the test before)
  profiles.setProgress("bob", ep.id, 800, 3000, ep);
  const was = { ...profiles.getProgress("bob")[ep.id] };
  pause();
  profiles.setProgress("bob", film.id, 1200, 6900, film);
  assert.deepEqual(ids("bob").slice(0, 2), [film.id, ep.id]);
  profiles.clearProgress("bob", ep.id);
  assert.ok(!ids("bob").includes(ep.id), "the ✕ took the series off");
  // what the website's Undo sends: the row back, `at` its old stamp, `undo`
  profiles.setProgress("bob", ep.id, was.position, was.duration, ep, { at: was.updatedAt, undo: true });
  assert.deepEqual(ids("bob").slice(0, 2), [film.id, ep.id], "red before: hidden (the ✕'s stamp is newer than the old row), or first");
  assert.equal(profiles.stateOf("bob").cwHidden.tt14688458, undefined);
});

test("a library episode whose file is gone is known by the title row it wrote", () => {
  const state = { progress: { gone1: { position: 3000, duration: 3000, finished: true, updatedAt: 5 } }, streamItems: {}, titles: { "tt14688458:1:2": { position: 3000, duration: 3000, finished: true, updatedAt: 5, itemId: "gone1" }, "tt2543164": { itemId: "film9", updatedAt: 1 } } };
  const d = profiles._internals.continueDeps(state);
  assert.deepEqual(d.goneEpisode("gone1"), { imdbId: "tt14688458", season: 1, episode: 2 });
  assert.equal(d.goneEpisode("film9"), null, "a film's row is no episode");
  assert.equal(d.goneEpisode("nope"), null);
});

test("a late save from a device whose clock is behind: how long ago is read from its own clock (sentAt)", () => {
  const e = SILO("d7", 3, 1);
  const behind = 10 * 60 * 1000; // the phone's clock runs ten minutes slow
  // another device saved this episode just now (server clock)
  profiles.setProgress("ann", e.id, 600, 3000, e);
  pause();
  // the phone, with no server, watched on to 20:00 a moment later; on its own
  // clock that moment reads ten minutes ago, and it sends right away
  const phoneNow = Date.now() - behind;
  assert.equal(profiles.setProgress("ann", e.id, 1200, 3000, e, { at: phoneNow }), false,
    "(as before, `at` alone: ten minutes \"old\" on the server's clock — dropped)");
  const ok = profiles.setProgress("ann", e.id, 1200, 3000, e, { at: phoneNow, sentAt: phoneNow });
  assert.equal(ok, true, "with sentAt the phone's clock being slow does not matter");
  assert.equal(profiles.getProgress("ann")[e.id].position, 1200);
  assert.ok(Math.abs(profiles.getProgress("ann")[e.id].updatedAt - Date.now()) < 2000, "stamped on the server's clock");
  const at = phoneNow - 60 * 60 * 1000;
  // and one really older than the server's history is still dropped
  profiles.setProgress("ann", e.id, 1500, 3000, e);
  assert.equal(profiles.setProgress("ann", e.id, 900, 3000, e, { at, sentAt: phoneNow + 5 * 60 * 1000 }), false);
});

test("minutes from the plane, delivered late, take back neither a mark nor a ✕ made since", () => {
  const plane = Date.now() - 3600 * 1000;
  const e = SILO("e9", 5, 1);
  // 20 minutes on the phone with no server; back home it is marked watched on the TV first
  profiles.markProgress("ann", [{ itemId: `stream|${e.imdbId}|5|1`, watched: true, duration: 3000 }]);
  assert.equal(profiles.setProgress("ann", e.id, 1200, 3000, e, { at: plane, sentAt: Date.now() }), false);
  assert.equal(profiles.getTitleRow("ann", `${e.imdbId}:5:1`).finished, true, "red before: 20 minutes in, and back on the row");
  assert.ok(!ids("ann").includes(e.id));
  // watched on after the mark: that counts
  assert.equal(profiles.setProgress("ann", e.id, 1500, 3000, e, { at: Date.now() + 60 * 1000 }), true);
  assert.equal(profiles.getTitleRow("ann", `${e.imdbId}:5:1`).finished, false);

  const film = { id: `torrent|${"f9".padEnd(40, "0")}|0`, type: "movie", title: "Heat", imdbId: "tt0113277" };
  profiles.setProgress("ann", film.id, 600, 10200, film);
  profiles.clearProgress("ann", film.id); // the ✕ on the TV
  assert.equal(profiles.setProgress("ann", film.id, 1200, 10200, film, { at: plane, sentAt: Date.now() }), false);
  assert.ok(!ids("ann").includes(film.id), "red before: the film came back");
});

test("minutes from the plane, delivered late, do not bring back what was taken out of \"What you've watched\" since", () => {
  const plane = Date.now() - 3600 * 1000;
  const film = { id: `torrent|${"fa".padEnd(40, "0")}|0`, type: "movie", title: "Ronin", imdbId: "tt0122690" };
  const late = (f) => profiles.setProgress("bob", f.id, 1200, 7000, f, { at: plane, sentAt: Date.now() });
  const other = { ...film, id: film.id.replace("fa", "fb"), title: "Alien", imdbId: "tt0078748" };
  const listed = () => profiles.watchHistory("bob").map((l) => l.title);
  profiles.setProgress("bob", film.id, 600, 7000, film);
  profiles.forgetHistory("bob", film.imdbId);
  assert.equal(late(film), false);
  assert.ok(!listed().includes("Ronin"), "red before: there it was again");
  assert.equal(late(other), true, "another film's minutes count");
  assert.ok(listed().includes("Alien"));
  profiles.forgetHistory("bob");
  assert.equal(late(other), false);
  assert.deepEqual(listed(), [], "red before: cleared, and one line in it by the evening");
  // played since: that is his history now
  assert.equal(profiles.setProgress("bob", film.id, 60, 7000, film), true);
  assert.deepEqual(listed(), ["Ronin"]);
});

test("the Undo of a ✕ is written to profiles.json (the journal does not carry the lifted hide)", () => {
  const ep = SILO("u5", 4, 2);
  profiles.setProgress("bob", ep.id, 800, 3000, ep);
  const was = { ...profiles.getProgress("bob")[ep.id] };
  profiles.clearProgress("bob", ep.id);
  const store = profiles._internals.store;
  store.flush();
  assert.equal(store.dirty, false);
  profiles.setProgress("bob", ep.id, was.position, was.duration, ep, { at: was.updatedAt, undo: true });
  assert.equal(store.dirty, true, "red before: only the journal heard of it");
  store.flush();
  const onDisk = JSON.parse(fs.readFileSync(path.join(root, "data", "profiles.json"), "utf-8"));
  assert.equal((onDisk.state.bob.cwHidden || {}).tt14688458, undefined, "the hide is gone on disk too");
});

test("Follow is gone: what somebody followed is at the old end of their My List, once; an older app's Follow adds to it", async () => {
  const { store } = profiles._internals;
  const ann = store.data.profiles.find((p) => p.id === "ann");
  profiles.toggleWatchlist("ann", { stream: true, imdbId: "tt0000021", type: "show", title: "Listed" }, true);
  ann.follows = [{ imdbId: "tt0000021", title: "Listed", at: 1 }, { imdbId: "tt0000022", title: "Followed", at: 2 }];
  assert.equal(profiles.followsToList(), 1);
  const ids = () => profiles.getWatchlist("ann").map((e) => e.imdbId);
  assert.deepEqual(ids(), ["tt0000022", "tt0000021"]);
  assert.ok(!("follows" in ann));
  assert.equal(profiles.followsToList(), 0);
  assert.deepEqual((await post("/api/profiles/ann/follow", { imdbId: "tt0000023", on: true, title: "Asked by an old app" })).body, { ok: true, follows: ["tt0000023"] });
  assert.deepEqual(ids(), ["tt0000022", "tt0000021", "tt0000023"]);
});
