// GET /api/profiles/:id/state kept between changes (perf-server 2026-11-10),
// through the real route, on a private server (test/support/home.js).
//
// Pinned: the answer is byte for byte what the route composes; asked again
// with nothing changed it is served from memory; EVERY kind of write that
// changes it — a playback save, a mark, a rating, liked genres, a forgotten
// title, the library, the IMDb ids — ends the kept answer at once; somebody
// else watching does not; and it is its own pool (Home's kept answers are
// never pushed out by it).
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const zlib = require("zlib");
const home = require("./support/home");

let base, S, profiles, memo, pool, scanner;

const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.get(base + url, { headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const enc = res.headers["content-encoding"];
        const text = (enc === "br" ? zlib.brotliDecompressSync(raw) : enc === "gzip" ? zlib.gunzipSync(raw) : raw).toString("utf8");
        resolve({ status: res.statusCode, headers: res.headers, text });
      });
    });
    req.on("error", reject);
  });

before(async () => {
  const H = home({ libraries: { movies: [], shows: [] } });
  S = H.S;
  const config = S("config");
  profiles = S("profiles");
  const store = profiles._internals.store;
  for (const id of ["ann", "bob"]) store.data.profiles.push({ id, name: id, color: "#888", avatar: "x" });
  memo = S("lib/answermemo");
  scanner = S("media/scanner");
  // a history worth keeping: movies and episodes, streamed and not
  for (let i = 0; i < 300; i++) profiles.setProgress("ann", `torrent|${String(i).padStart(40, "a")}|0`, 600 + i, 6000, { title: `Film ${i}`, imdbId: `tt${9200000 + i}`, type: "movie" });
  profiles.setRating("ann", "tt9200001", 4);

  base = await H.listen(S("lib/blurup").middleware, "routes/profiles");
  pool = [...memo.pools].find((p) => p.name === "profile state");
});

const STATE = (p) => `/api/profiles/${p}/state`;
// what the route composes, as Express's res.json writes it
const composed = (p) => JSON.stringify({
  ...profiles.clientHistory(p),
  ratings: profiles.getRatings(p),
  likedGenres: profiles.getLikedGenres(p),
});
const ask = async (p, headers) => {
  const before = pool.stats.hits;
  const r = await get(STATE(p), headers);
  return { ...r, kept: pool.stats.hits === before + 1 };
};

test("the answer is what the route composes, and is kept while nothing changes", async () => {
  pool.clear();
  const first = await ask("ann", { "X-Blur": "1" });
  assert.equal(first.status, 200);
  assert.equal(first.kept, false);
  assert.equal(first.text, composed("ann"), "byte for byte");
  const second = await ask("ann", { "X-Blur": "1", "Accept-Encoding": "gzip, deflate, br" });
  assert.equal(second.kept, true);
  assert.equal(second.headers["content-encoding"], "br");
  assert.equal(second.text, first.text);
  const plain = await ask("ann", { "X-Blur": "1" });
  assert.equal(plain.kept, true);
  assert.equal(plain.text, first.text);
  // a client that has it: 304
  const again = await get(STATE("ann"), { "X-Blur": "1", "If-None-Match": plain.headers.etag });
  assert.equal(again.status, 304);
  // without placeholders asked: its own entry, the same bytes (state names no picture)
  const noBlur = await ask("ann", {});
  assert.equal(noBlur.kept, false);
  assert.equal(noBlur.text, first.text);
  // not a profile: refused before anything is kept
  assert.equal((await get(STATE("nobody"))).status, 404);
  assert.ok(![...pool._internals.entries.keys()].some((k) => k.includes("nobody")));
});

test("a stop in the end credits is finished in the answer; a film whose credits nobody knows goes on from its place", () => {
  const film = `torrent|${"c".repeat(40)}|0`;
  const episode = `torrent|${"d".repeat(40)}|0`;
  profiles.setProgress("bob", film, 5600, 6000, { title: "Long", imdbId: "tt9300001", type: "movie" }); // 93 %
  profiles.setProgress("bob", episode, 610, 660, { title: "Short", imdbId: "tt9300002", season: 1, episode: 1 }); // 50 s left
  profiles.setProgress("bob", `torrent|${"e".repeat(40)}|0`, 5000, 6000, { title: "Not yet", imdbId: "tt9300003", type: "movie" });
  const said = profiles.clientHistory("bob");
  assert.equal(said.progress[film].finished, false, "93 % of a film: opened again it goes on there");
  assert.equal(said.progress[episode].finished, true);
  assert.equal(said.episodeProgress["tt9300002:1:1"].finished, true);
  assert.equal(said.streamProgress.tt9300001.finished, false);
  assert.equal(said.streamProgress.tt9300003.finished, false);
  assert.equal(profiles.getProgressView("bob")[film].finished, false);
});

test("an episode stopped in its end credits can be marked as not watched", () => {
  const cartoon = { title: "Short", imdbId: "tt9300004", season: 1, episode: 1 };
  const id = `torrent|${"f".repeat(40)}|0`;
  profiles.setProgress("bob", id, 610, 660, cartoon); // 50 s left: every app shows it as watched
  const said = () => [profiles.clientHistory("bob").progress[id].finished, profiles.clientHistory("bob").episodeProgress["tt9300004:1:1"].finished];
  assert.deepEqual(said(), [true, true]);
  profiles.markProgress("bob", [{ itemId: id, watched: false, duration: 660 }]);
  assert.deepEqual(said(), [false, false], "red before: \"Marked as not watched\", and it stayed watched");
  // ticked and unticked, it is the same; an Undo puts the place back where it was
  profiles.setProgress("bob", id, 610, 660, cartoon);
  profiles.markProgress("bob", [{ itemId: id, watched: true, duration: 660 }]);
  profiles.markProgress("bob", [{ itemId: id, watched: false, duration: 660 }]);
  assert.deepEqual(said(), [false, false]);
  profiles.markProgress("bob", [{ itemId: id, watched: false, restore: { position: 610, duration: 660, finished: false, updatedAt: Date.now() } }]);
  assert.equal(profiles.getProgress("bob")[id].position, 610);
  // half of it seen: its place stays
  profiles.setProgress("bob", id, 300, 660, cartoon);
  profiles.markProgress("bob", [{ itemId: id, watched: false, duration: 660 }]);
  assert.equal(profiles.getProgress("bob")[id].position, 300);
});

test("every write that changes the answer ends the kept one at once", async () => {
  const fresh = async (why, change) => {
    await ask("ann", {});
    assert.equal((await ask("ann", {})).kept, true, `primed (${why})`);
    change();
    const r = await ask("ann", {});
    assert.equal(r.kept, false, why);
    assert.equal(r.text, composed("ann"), `${why}: the new answer`);
  };
  await fresh("a playback save (the watch journal, not a full write)", () => profiles.setProgress("ann", `torrent|${"a".repeat(40)}|0`, 700, 6000));
  await fresh("a playback tick a few seconds on", () => profiles.setProgress("ann", `torrent|${"a".repeat(40)}|0`, 705, 6000));
  await fresh("a new title played", () => profiles.setProgress("ann", `torrent|${"b".repeat(40)}|0`, 30, 6000, { title: "New", imdbId: "tt9299999", type: "movie" }));
  await fresh("a rating", () => profiles.setRating("ann", "tt9200002", 5));
  await fresh("liked genres", () => profiles.setLikedGenres("ann", ["Drama"]));
  await fresh("marked watched", () => profiles.markProgress("ann", [{ itemId: `torrent|${"a".repeat(40)}|0`, watched: true, duration: 6000 }]));
  await fresh("marked unwatched", () => profiles.markProgress("ann", [{ itemId: `torrent|${"a".repeat(40)}|0`, watched: false }]));
  await fresh("a title forgotten", () => profiles.clearProgress("ann", `torrent|${"b".repeat(40)}|0`));
  await fresh("any write of profiles.json", () => profiles._internals.store.save());
  await fresh("the library changed", () => { scanner.index.version = (scanner.index.version || 0) + 1; });
});

test("what somebody else does leaves my kept answer alone; nothing is kept past two minutes", async () => {
  await ask("ann", {});
  for (let i = 0; i < 5; i++) profiles.setProgress("bob", `torrent|${"d".repeat(40)}|0`, 100 + i * 5, 6000, { title: "Bob's", imdbId: "tt9288888", type: "movie" });
  profiles.setRating("bob", "tt9288888", 5);
  profiles.addSearch("bob", "dune");
  profiles.setLikedGenres("bob", ["Comedy"]);
  profiles.markProgress("bob", [{ itemId: `torrent|${"d".repeat(40)}|0`, watched: true, duration: 6000 }]);
  assert.equal((await ask("ann", {})).kept, true, "bob's evening: ann's answer stays");
  const bob = await ask("bob", {});
  assert.equal(bob.text, composed("bob"));
  for (const e of pool._internals.entries.values()) e.at = Date.now() - pool.MAX_AGE_MS - 1;
  assert.equal((await ask("ann", {})).kept, false);
});

test("its own pool: Home's kept answers are not pushed out, and the pool is bounded", async () => {
  memo.clear();
  pool.clear();
  await ask("ann", {});
  await ask("bob", {});
  assert.equal(memo._internals.entries.size, 0, "nothing in Home's pool");
  assert.equal(pool._internals.entries.size, 2);
  assert.ok(pool.MAX_ENTRIES <= 64);
});

test("after a scan everybody's history is found under its titles again, and each person's by themselves when they ask first", async () => {
  const row = { position: 60, duration: 6000, finished: false, updatedAt: Date.now() };
  for (const [p, id] of [["ann", "tt9300001"], ["bob", "tt9300002"]]) profiles.stateOf(p).progress[`stream|${id}`] = { ...row };
  scanner.index.version++;
  scanner.events.emit("scanned", { changed: true, version: scanner.index.version });
  assert.equal(profiles.getTitleRow("bob", "tt9300002").position, 60, "asked in the same moment");
  for (let i = 0; i < 100 && !profiles.stateOf("ann").titles.tt9300001; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(profiles.stateOf("ann").titles.tt9300001.position, 60, "and the one nobody asked for");
});
