// What a person keeps, when the library or somebody's name moves under it: the names, the
// watched marks, My List and the stars, on the server's own modules (test/support/home.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");

const H = require("./support/home")();
const profiles = H.S("profiles");
const scanner = H.S("media/scanner");
const imdb = H.S("media/imdb");
const { store, foldTitles } = profiles._internals;
for (const id of ["ann", "bob"]) store.data.profiles.push({ id, name: id === "ann" ? "Ann" : "Bob", color: "#888888", avatar: "🐼" });

// a scan's new listing
const film = (id, title, year, more = {}) => ({ id, type: "movie", title, year, cover: null, genres: ["Drama"], videoUrl: "x", ...more });
const show = (id, title, episodes) => ({ id, type: "show", title, year: null, cover: null, genres: [], seasons: [{ number: 1, episodes: episodes.map(([eid, n]) => ({ id: eid, season: 1, episode: n, title: `Episode ${n}`, videoUrl: "x" })) }] });
const listing = (movies, shows = []) => {
  const before = { movies: scanner.index.movies, shows: scanner.index.shows };
  Object.assign(scanner.index, { movies, shows });
  scanner.index.version++;
  scanner.events.emit("swapped", before, scanner.index);
  scanner.events.emit("scanned", { changed: true });
};

test("a name somebody else has is refused, and nothing else of that save goes in", async () => {
  const base = await H.listen("routes/profiles");
  const put = (body) => fetch(`${base}/api/profiles/bob`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const no = await put({ name: " ann ", color: "#112233" });
  assert.equal(no.status, 400, "red before: two people called Ann, and a kick from the admin page put both out");
  assert.equal(no.body.error, "That name is taken. Add a letter or a number to it.");
  assert.deepEqual([profiles.list().find((p) => p.id === "bob").name, profiles.list().find((p) => p.id === "bob").color], ["Bob", "#888888"]);
  assert.equal((await put({ name: "   " })).body.name, "Bob", "red before: a name of spaces");
  assert.equal((await put({ name: "BOB", color: "#112233" })).body.name, "BOB", "one's own name in other letters is no trouble");
});

test("a request for a profile brings no colour and no face but such as a profile can have", async () => {
  const ask = (name, more) => profiles.requestProfile({ name, realName: name, password: "abcd1234", ...more });
  const odd = (await ask("Odd", { color: "red;position:fixed;inset:0;z-index:99", avatar: { a: 1 } })).request;
  assert.match(odd.color, /^#[0-9a-f]{6}$/i, "red before: it went into the admin page's own styles");
  assert.equal(typeof odd.avatar, "string", "red before: every app's list of people was handed an object to draw");
  const fine = (await ask("Fine", { color: "#8b7bff", avatar: "🦊" })).request;
  assert.deepEqual([fine.color, fine.avatar], ["#8b7bff", "🦊"]);
});

test("an id learned later: everybody's rows of that title are found under it", () => {
  listing([film("m1", "Heat", 1995), film("m2", "Ronin", 1998)], [show("s1", "Silo", [["e1", 1], ["e2", 2]])]);
  imdb.remember("Heat", "movie", 1995, "tt0113277");
  profiles.setProgress("ann", "m1", 600, 6000);
  profiles.setProgress("ann", "m2", 700, 6000);
  profiles.setProgress("bob", "e2", 800, 3000);
  profiles.getProgressView("ann");
  assert.deepEqual(Object.keys(profiles.stateOf("ann").titles), ["tt0113277"]);
  imdb.remember("Ronin", "movie", 1998, "tt0122690");
  imdb.remember("Silo", "show", null, "tt14688458");
  assert.equal((profiles.titlesOf("ann").tt0122690 || {}).position, 700, "asked first by the recommendations of the household");
  assert.equal(profiles.getTitleRow("ann", "tt0122690").position, 700);
  assert.equal(profiles.getTitleRow("bob", "tt14688458:1:2").position, 800);
  // the same folder under another id: the row is there under it too
  listing([film("m1", "Heat", 1995), film("m2b", "Ronin", 1998)], [show("s1", "Silo", [["e1", 1], ["e2", 2]])]);
  assert.equal(profiles.getProgressView("ann").m2b.position, 700);
  for (const id of ["ann", "bob"]) assert.equal(foldTitles(profiles.stateOf(id), H.S("media/identity").titleKeyFor), false, "a whole fold finds nothing more to do");
});

test("a file taken for another title: when its id is put right, the other title is not watched any more", () => {
  listing([film("c1", "Crash", 1996)]);
  imdb.remember("Crash", "movie", 1996, "tt0375679"); // (the Crash of 2004)
  profiles.setProgress("ann", "c1", 5900, 6000);
  const other = { id: `torrent|${"cr".padEnd(40, "0")}|0`, type: "movie", title: "Crash", imdbId: "tt0375679" };
  profiles.setProgress("bob", other.id, 900, 6700, other, { at: Date.now() - 3600 * 1000 }); // Bob did begin that one, before
  profiles.setProgress("bob", "c1", 300, 6000);
  delete profiles.stateOf("ann").progress.c1; // (a title's row may be all there is of it)
  assert.equal(profiles.getTitleRow("ann", "tt0375679").finished, true);
  imdb.remember("Crash", "movie", 1996, "tt0115964");
  assert.equal(profiles.getTitleRow("ann", "tt0375679"), null, "red before: watched, for good");
  assert.equal(profiles.getTitleRow("ann", "tt0115964").finished, true);
  assert.deepEqual([profiles.getTitleRow("bob", "tt0375679").position, profiles.getTitleRow("bob", "tt0115964").position], [900, 300]);
});

test("marked watched before the title's id is known: it stays a mark, not something watched", () => {
  listing([film("m3", "Alien", 1979)]);
  profiles.setProgress("bob", "m3", 1200, 7000);
  profiles.markProgress("bob", [{ itemId: "m3", watched: true, duration: 7000 }]);
  imdb.remember("Alien", "movie", 1979, "tt0078748");
  const row = profiles.getTitleRow("bob", "tt0078748");
  assert.deepEqual([row.finished, row.marked], [true, true], "red before: \"finished\", as if it had been watched here");
  profiles.markProgress("bob", [{ itemId: "m3", watched: false }]);
  assert.equal(profiles.getTitleRow("bob", "tt0078748").position, 1200, "red before: 0, the place in it was gone");
});

test("a film whose file goes stays on My List, and keeps its stars", () => {
  imdb.remember("Dune", "movie", 2021, "tt1160419");
  const two = film("d1", "Dune", 2021, { copies: ["d2"] });
  listing([two, film("m1", "Heat", 1995), film("x1", "Home video", 2020)]);
  for (const id of ["d1", "m1", "x1"]) profiles.toggleWatchlist("ann", id, true);
  profiles.setRating("ann", "d1", 5);
  // the admin deletes the first of its two files: the other one is the film now
  listing([film("d2", "Dune", 2021), film("m1", "Heat", 1995), film("x1", "Home video", 2020)]);
  assert.deepEqual(profiles.watchlistItems("ann").map((c) => c.id), ["x1", "m1", "d2"], "red before: Dune was off the list");
  // and then that one too
  listing([film("m1", "Heat", 1995)]);
  const left = profiles.watchlistItems("ann");
  assert.deepEqual(left.map((c) => c.title), ["Heat", "Dune"], "(a film nobody knows the id of has nothing to stay as)");
  assert.deepEqual([left[1].source, left[1].imdbId, left[1].type, left[1].year], ["stream", "tt1160419", "movie", 2021]);
  assert.deepEqual(profiles.getRatings("ann"), { tt1160419: 5 });
  // it is downloaded again: one card, the library's
  listing([film("m1", "Heat", 1995), film("d9", "Dune", 2021)]);
  assert.deepEqual(profiles.watchlistItems("ann").map((c) => c.id), ["m1", "d9"]);
});

test("a film in two folders comes off My List from either of its cards", () => {
  listing([film("h1", "Heat", 1995), film("h2", "Heat", 1995), film("d9", "Dune", 2021)]);
  profiles.stateOf("bob").watchlist = ["h1", "d9"];
  profiles.toggleWatchlist("bob", "h2", false);
  assert.deepEqual(profiles.getWatchlist("bob"), ["d9"], "red before: \"off My List\", and there it still was");
  profiles.stateOf("bob").watchlist = ["h1", "d9"];
  profiles.toggleWatchlist("bob", { stream: true, imdbId: "tt0113277", type: "movie", title: "Heat" }, false);
  assert.deepEqual(profiles.getWatchlist("bob"), ["d9"], "red before: the same, from Search");
  // two films that were given one id by mistake are still two
  for (const t of ["Dune", "אושפיזין"]) imdb.remember(t, "movie", 2004, "tt0426155");
  listing([film("u1", "אושפיזין", 2004), film("u2", "אושפיזין", 2004), film("u3", "Dune", 2004)]);
  profiles.stateOf("bob").watchlist = ["u1", "u3"];
  profiles.toggleWatchlist("bob", "u2", false);
  assert.deepEqual(profiles.getWatchlist("bob"), ["u3"]);
});

test("an episode left in its end credits is over for the tidy-up too", () => {
  listing([], [show("s2", "Short Tales", [["t1", 1], ["t2", 2], ["t3", 3], ["t4", 4]])]);
  imdb.remember("Short Tales", "show", null, "tt7000001");
  H.S("media/introdetect").creditsStart = (id) => (id === "t3" ? 2500 : null);
  profiles.setProgress("ann", "t2", 610, 660); // "Next episode", pressed with 50 s of credits to go
  profiles.setProgress("ann", "t3", 2510, 2800); // the same, where they were found in the file
  profiles.setProgress("ann", "t4", 1000, 2800);
  const at = Date.now() + 3 * 86400e3;
  const job = { smart: true, status: "done", destPath: "x", profile: "ann", imdbId: "tt7000001", season: 1, episode: 1 };
  const { decide } = H.S("media/smartclean")._internals;
  const say = (episode) => decide({ job: { ...job, episode }, requester: { id: "ann" }, mine: profiles.showHistory("ann", "tt7000001"), now: at });
  for (const n of [2, 3]) assert.deepEqual(say(n), { clean: true, why: "watched and moved on" }, "red before: \"not finished\", and the file stayed for good");
  assert.equal(say(4).why, "not finished");
  assert.equal(profiles.getProgress("ann").t2.finished, false, "(the row stays as it was: opened again it goes on there)");
});

test("somebody guessing a password from ever new addresses does not push the person's own devices off the list", () => {
  const phone = { ip: "10.0.0.7", device: { browser: "Chrome", os: "Android" } };
  profiles.recordAccess("bob", phone);
  for (let i = 0; i < 40; i++) profiles.recordAccess("bob", { ip: `203.0.113.${i}`, device: phone.device, failed: true });
  const rows = profiles.accessFor("bob");
  assert.ok(rows.some((r) => r.ip === "10.0.0.7"), "red before: forty strangers, and not one device of Bob's");
  assert.ok(rows.length <= 30 && rows.some((r) => r.ip === "203.0.113.39"), "and the newest guesses are there to be seen");
  // a phone on the road has a new address every day: a guess is seen all the same
  store.data.access.bob = [];
  for (let i = 0; i < 40; i++) profiles.recordAccess("bob", { ip: `198.51.100.${i}`, device: phone.device });
  profiles.recordAccess("bob", { ip: "203.0.113.9", device: phone.device, failed: true });
  assert.equal(profiles.accessFor("bob").length, 30);
  assert.ok(profiles.accessFor("bob").some((r) => r.fails === 1));
});

test("a wrong password is not a visit of the person whose password it is", () => {
  const now = Date.now, DAY = 86400e3, t0 = now();
  const at = (t, how) => { Date.now = () => t; try { profiles.recordAccess("ann", { ip: "10.0.0.8", device: { browser: "TV", os: "Android" }, ...how }); } finally { Date.now = now; } };
  store.data.access.ann = [];
  at(t0 - 90 * DAY);
  at(t0 - DAY, { ip: "203.0.113.5", failed: true });
  at(t0, { failed: true }); // on the family's own TV
  assert.equal(profiles.lastSeenBefore("ann"), t0 - 90 * DAY, "red before: \"last seen today\", and what was kept for her while she is away was let go");
  store.data.access.ann = [{ key: "a|b", ip: "a", first: 1, last: 5000, count: 3, fails: 1 }, { key: "c|d", ip: "c", first: 1, last: 9000, count: 0, fails: 2 }];
  assert.equal(profiles.lastSeenBefore("ann"), 5000, "(rows from before)");
  store.data.access.ann = [{ key: "10.0.0.8|TV/Android", ip: "10.0.0.8", first: 1, last: t0 - 90 * DAY, count: 3, fails: 0 }];
  at(t0, { failed: true });
  assert.equal(profiles.lastSeenBefore("ann"), t0 - 90 * DAY, "(and a guess on one of those)");
});

test("whoever asks for a title in the name of no profile leaves no history behind", async () => {
  const base = await H.listen("routes/api");
  const left = [];
  const item = encodeURIComponent(`torrent|${"a".repeat(40)}|0`);
  for (const [path, who] of [["item/" + item, "gone1234"], ["home", "gone1234"], ["item/" + item, "__proto__"]]) {
    const r = await fetch(`${base}/api/${path}?profile=${who}`);
    assert.equal(r.status, 200);
    left.push(...Object.keys(Object.prototype));
    for (const k of Object.keys(Object.prototype)) delete Object.prototype[k];
  }
  assert.deepEqual(left, [], "red before: every object of the server had a \"progress\" and a \"watchlist\" then");
  assert.equal(Object.hasOwn(store.data.state, "gone1234"), false, "red before: a deleted person's open tab wrote them back into profiles.json");
  profiles.setVersion("gone1234", "tt1", "f1"); // (their download that lands afterwards)
  assert.equal(Object.hasOwn(store.data.state, "gone1234"), false);
});

test("a profile that is deleted takes its photo with it", () => {
  const fs = require("fs"), path = require("path");
  const file = path.join(H.config.DATA_DIR, "avatars", "cleo.jpg");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x");
  store.data.profiles.push({ id: "cleo", name: "Cleo", color: "#888888", avatar: "🐱", avatarImage: "/avatars/cleo.jpg?v=1" });
  assert.equal(profiles.remove("cleo"), true);
  assert.equal(fs.existsSync(file), false, "red before: anybody with the address still saw it, and so did every backup");
});

test("the next episode is another episode, not the same one's other file", () => {
  listing([], [show("s2", "The Bear", [["b1", 1], ["b1x", 1], ["b2", 2], ["b2x", 2]])]);
  assert.equal(profiles.nextEpisode("s2", "b1").id, "b2", "red before: b1x");
  assert.equal(profiles.nextEpisode("s2", "b2"), null, "red before: a finished show had one more to go");
});
