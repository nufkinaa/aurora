// Two devices of one person: what one device plays, finishes or takes away changes what the
// other's open Home holds, and only then is it told to read Home again (realtime.homeMoved,
// called by routes/profiles.js). The real routes on a private server.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const home = require("./support/home");

let base, profiles, scanner;
let told = [];
const P = "ann";
const send = async (method, url, body) => {
  const r = await fetch(`${base}/api/profiles/${P}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal(r.status, 200, `${method} ${url}`);
  return r.json();
};
const row = () => profiles.continueWatching(P).map((c) => c.id);
// a save, and whether the row of Continue Watching really moved with it
const save = async (itemId, position, duration = 6000, more = {}) => {
  const [was, n] = [row().join(), told.length];
  await send("POST", "/progress", { itemId, position, duration, ...more });
  return { moved: row().join() !== was, told: told.length - n };
};

before(async () => {
  const H = home();
  profiles = H.S("profiles");
  scanner = H.S("media/scanner");
  H.S("realtime").homeMoved = (id) => told.push(id);
  profiles._internals.store.data.profiles.push({ id: P, name: "Ann", color: "#888", avatar: "x" });
  scanner.index.movies = [{ id: "film", type: "movie", title: "A Film", year: 2001 }, { id: "film2", type: "movie", title: "Another", year: 2002 }];
  scanner.index.shows = [{ id: "show", type: "show", title: "A Show", seasons: [{ number: 1, episodes: [1, 2, 3].map((n) => ({ id: `e${n}`, type: "episode", season: 1, episode: n, title: `Episode ${n}` })) }] }];
  scanner.index.version++;
  base = await H.listen("routes/profiles");
});
beforeEach(() => {
  told = [];
  const st = profiles.stateOf(P);
  for (const k of ["progress", "titles", "cwHidden", "upNextDismissed"]) st[k] = {};
});

test("a film begun from its first second: the other Home is told when it takes its place, not before", async () => {
  // (the players' first save comes a few seconds in, when no Home shows it yet)
  assert.deepEqual(await save("film", 5), { moved: false, told: 0 });
  assert.deepEqual(await save("film", 10), { moved: false, told: 0 });
  assert.deepEqual(await save("film", 15), { moved: true, told: 1 }, "now it is in Continue Watching");
  for (let at = 20; at < 200; at += 5) assert.equal((await save("film", at)).told, 0, `at ${at} s nothing changes`);
});

test("a film stopped in its credits leaves the row, and the other Home hears it", async () => {
  await save("film", 3000);
  assert.deepEqual(await save("film", 5400), { moved: false, told: 0 }, "90 %");
  assert.deepEqual(await save("film", 5600), { moved: true, told: 1 }, "93 %: over, as the row sees it");
  assert.deepEqual(await save("film", 5800), { moved: false, told: 0 });
});

test("an episode only looked into takes the card once it is watched", async () => {
  await save("e1", 900, 2400);
  assert.equal((await save("e3", 60, 2400)).moved, false, "a minute of another one: a peek");
  assert.deepEqual(await save("e3", 130, 2400), { moved: true, told: 1 });
  assert.deepEqual(await save("e3", 2390, 2400), { moved: true, told: 1 }, "finished");
});

test("going on with an older episode or film changes the row, and the other Home hears it once", async () => {
  await save("e1", 900, 2400);
  await save("film", 3000);
  await save("e2", 900, 2400);
  const ago = (id, min) => { profiles.stateOf(P).progress[id].updatedAt = Date.now() - min * 60000; };
  ago("e1", 60);
  ago("film", 40);
  ago("e2", 20);
  assert.deepEqual(row(), ["e2", "film"]);
  assert.deepEqual(await save("e1", 905, 2400), { moved: true, told: 1 }, "the show's card is episode 1 now");
  assert.deepEqual(row(), ["e1", "film"]);
  assert.deepEqual(await save("e1", 910, 2400), { moved: false, told: 0 });
  assert.deepEqual(await save("film", 3005), { moved: true, told: 1 }, "the film comes first");
  // what is first already stays where it is, however long the break
  ago("e1", 30);
  ago("film", 20);
  assert.deepEqual(await save("film", 3010), { moved: false, told: 0 });
});

test("an episode or a film seen to its end and opened again for a moment stays seen", async () => {
  const seen = (id) => profiles.clientHistory(P).progress[id].finished;
  await save("e1", 2390, 2400);
  await save("e2", 2390, 2400);
  await save("film", 5990);
  assert.deepEqual(row(), ["e3"], "episode 3 is next");
  assert.deepEqual(await save("e2", 4, 2400), { moved: false, told: 0 }, "not episode 2 again");
  await save("film", 6);
  assert.deepEqual([seen("e2"), seen("film")], [true, true]);
  // stopped in the credits is seen too
  await save("e3", 2345, 2400);
  await save("e3", 7, 2400);
  assert.equal(seen("e3"), true);
  // really begun again: from the eleventh second on
  assert.equal((await save("film", 11)).moved, true);
  assert.deepEqual([seen("film"), row()], [false, ["film"]]);
});

test("a mark by an older app, and what is taken out of the history, are told too", async () => {
  await save("film", 3000);
  await save("film2", 3000);
  told = [];
  await send("POST", "/progress", { itemId: "film", position: 6000, duration: 6000, marked: true });
  assert.deepEqual([row(), told.length], [["film2"], 1]);
  await send("DELETE", "/watch-history/film2");
  assert.deepEqual([row(), told.length], [[], 2]);
  await save("film2", 3000);
  told = [];
  await send("DELETE", "/watch-history");
  assert.deepEqual([row(), told.length], [[], 1]);
  // (the Follow button of the apps before TV 6.0.0: it is My List)
  await send("POST", "/follow", { imdbId: "tt0903747", title: "A Show" });
  assert.deepEqual([profiles.getWatchlist(P).length, told.length], [1, 2]);
});
