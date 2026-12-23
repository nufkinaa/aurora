// /api/home and /api/library through the real routes, on a private
// server (test/support/home.js).
//
// What is pinned: an unchanged Home is served from memory with the same bytes
// and a strong validator, and is a 304 for a client that has it; and the
// INVALIDATION MATRIX — each kind of change ends exactly the kept answers it
// must (that profile's own writes: only that profile's; the library, the
// settings, who the profiles are: everybody's), a kids profile's answer is
// its own, and the TV's slim shape and the placeholder variant are their own.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const http = require("http");
const zlib = require("zlib");
const home = require("./support/home");

let root, base, S, profiles, memo, scanner;

// a raw request: the validator and the encoding are what is being tested
const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.get(base + url, { headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const enc = res.headers["content-encoding"];
        let text = "";
        try { text = (enc === "br" ? zlib.brotliDecompressSync(raw) : enc === "gzip" ? zlib.gunzipSync(raw) : raw).toString("utf8"); } catch {}
        let body = null;
        try { body = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, raw, text, body });
      });
    });
    req.on("error", reject);
  });

before(async () => {
  const H = home({ libraries: { movies: [], shows: [] } });
  root = H.root;
  S = H.S;
  const config = S("config");

  // a catalogue of 40 films, half of them rated for small children
  const movies = [];
  const certs = {};
  for (let i = 0; i < 40; i++) {
    const imdbId = `tt${String(9100000 + i)}`;
    const kidsOk = i % 2 === 0;
    movies.push({ type: "movie", title: `${kidsOk ? "Gentle" : "Grown"} Film ${i}`, year: 2010 + (i % 12), poster: `https://images.example/p${i}.jpg`, backdrop: `https://images.example/b${i}.jpg`, synopsis: `Story ${i}.`, rating: 6 + (i % 30) / 10, genres: kidsOk ? ["Family", "Animation"] : ["Thriller", "Crime"], imdbId });
    certs[imdbId] = { c: kidsOk ? "G" : "R", a: kidsOk ? 0 : 17, v: 2, t: "movie", n: movies[i].title, y: movies[i].year, at: Date.now() };
  }
  fs.writeFileSync(path.join(root, "data", "cache", "discover.json"), JSON.stringify({ fetchedAt: Date.now(), v: 3, movies, shows: [] }));
  fs.writeFileSync(path.join(root, "data", "cache", "certificates.json"), JSON.stringify(certs));

  profiles = S("profiles");
  const store = profiles._internals.store;
  for (const [id, extra] of [["ann", {}], ["bob", {}], ["kid", { kids: { maxAge: 7 } }]]) store.data.profiles.push({ id, name: id, color: "#888", avatar: "x", ...extra });
  memo = S("lib/answermemo");
  scanner = S("media/scanner");

  base = await H.listen(S("lib/blurup").middleware, "routes/api");
});

// Was this request answered from memory? (the module's own count)
const fromMemory = async (url, headers) => {
  const before = memo.stats.hits;
  const r = await get(url, headers);
  return { ...r, kept: memo.stats.hits === before + 1 };
};
const HOME = (p) => `/api/home?profile=${p}`;

test("an unchanged Home: composed once, then served from memory — the same bytes, a strong validator, private and revalidated", async () => {
  // (the very first Home after a start sets background fills going — release
  // verdicts, the billboard pool; when they land the answer is rebuilt once)
  await get(HOME("ann"));
  await new Promise((r) => setTimeout(r, 400));
  memo.clear();
  const first = await fromMemory(HOME("ann"));
  assert.equal(first.status, 200);
  assert.equal(first.kept, false);
  assert.ok(first.body.rows.length > 0 && Array.isArray(first.body.hero));
  assert.match(first.headers.etag, /^"[A-Za-z0-9_-]{22}"$/, "strong: no W/ prefix");
  assert.equal(first.headers["cache-control"], "private, no-cache");
  const second = await fromMemory(HOME("ann"));
  assert.equal(second.kept, true);
  assert.equal(second.text, first.text, "byte for byte");
  assert.equal(second.headers.etag, first.headers.etag);
  // fast: the repeat costs well under a millisecond of server work — here just "much less than composing"
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 50; i++) await get(HOME("ann"));
  const perRequestMs = Number(process.hrtime.bigint() - t0) / 1e6 / 50;
  assert.ok(perRequestMs < 15, `50 repeats over HTTP took ${perRequestMs.toFixed(2)} ms each`);
});

test("If-None-Match on Home: 304 with no body while nothing changed; 200 with the new answer after a change", async () => {
  const a = await get(HOME("ann"));
  const same = await get(HOME("ann"), { "If-None-Match": a.headers.etag });
  assert.equal(same.status, 304);
  assert.equal(same.raw.length, 0, "no body");
  assert.equal(same.headers.etag, a.headers.etag);
  // the profile changes something Home shows
  const lead = a.body.hero[0];
  profiles.setRating("ann", lead.imdbId, 4);
  const changed = await get(HOME("ann"), { "If-None-Match": a.headers.etag });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, a.headers.etag);
  assert.ok(!changed.body.hero.some((i) => i.imdbId === lead.imdbId), "a title they rated has been seen: it no longer leads");
  // and the compressed form carries its own validator, which also earns a 304
  const br = await get(HOME("ann"), { "Accept-Encoding": "br" });
  assert.equal(br.headers["content-encoding"], "br");
  assert.match(br.headers.etag, /-br"$/);
  assert.deepEqual(br.body, changed.body);
  assert.equal((await get(HOME("ann"), { "Accept-Encoding": "br", "If-None-Match": br.headers.etag })).status, 304);
});

test("the invalidation matrix: each kind of change ends exactly the kept answers it must", async () => {
  const prime = async () => { memo.clear(); await get(HOME("ann")); await get(HOME("bob")); await get("/api/home"); await get("/api/library"); };
  const state = async () => ({
    ann: (await fromMemory(HOME("ann"))).kept,
    bob: (await fromMemory(HOME("bob"))).kept,
    nobody: (await fromMemory("/api/home")).kept,
    library: (await fromMemory("/api/library")).kept,
  });
  const kidToo = async () => ({ ...(await state()), kid: (await fromMemory(HOME("kid"))).kept });
  const ALL_KEPT = { ann: true, bob: true, nobody: true, library: true };
  const item = (n) => ({ stream: true, imdbId: `tt91000${n}`, type: "movie", title: `Film ${n}`, poster: "https://images.example/p.jpg", year: 2012 });

  await prime();
  assert.deepEqual(await state(), ALL_KEPT, "nothing changed: everything from memory");

  // ---- one profile's own writes end ONLY that profile's Home
  const personal = [
    ["progress", () => profiles.setProgress("ann", "tt9100003", 300, 6000, { title: "Grown Film 3", imdbId: "tt9100003", type: "movie" })],
    ["My List", () => profiles.toggleWatchlist("ann", item(11), true)],
    ["a rating", () => profiles.setRating("ann", "tt9100005", 5)],
    ["liked genres", () => profiles.setLikedGenres("ann", ["Thriller"])],
  ];
  for (const [what, change] of personal) {
    await prime();
    change();
    assert.deepEqual(await state(), { ann: false, bob: true, nobody: true, library: true }, `${what}: ann's Home only`);
  }

  // ---- what everybody's answer is built from ends everybody's
  await prime();
  scanner.events.emit("scanned");
  assert.deepEqual(await state(), { ann: false, bob: false, nobody: false, library: false }, "a library scan");

  await prime();
  const settings = S("lib/settings");
  settings.data.maxActiveDownloads = 3;
  settings.save();
  assert.deepEqual(await state(), { ann: false, bob: false, nobody: false, library: true }, "a setting (Home; the library list does not read settings)");

  await prime();
  profiles._internals.store.data.profiles.find((p) => p.id === "bob").name = "Bobby";
  profiles._internals.store.save();
  assert.deepEqual(await state(), { ann: false, bob: false, nobody: false, library: true }, "who the profiles are");

  await prime();
  profiles.setChildMode("kid", 12);
  assert.equal((await state()).ann, false, "a kids limit changed");
  profiles.setChildMode("kid", 7);

  // ---- the catalogue's own lists move all day: a grown-up's answer may be half an hour behind
  // them (it is made again behind the scenes, below), a child's never is
  S("media/recs")._internals.state.gen ||= 1;
  await prime();
  await get(HOME("kid"));
  S("media/recs")._internals.state.gen++;
  assert.deepEqual(await kidToo(), { ...ALL_KEPT, kid: false }, "the recommender rebuilt its index");

  const rated = { imdbId: "tt9100003", type: "movie", title: "Grown Film 3", year: 2012, certificate: "PG" };
  await prime();
  await get(HOME("kid"));
  S("media/discover").noteCertificate(rated);
  assert.deepEqual(await kidToo(), { ...ALL_KEPT, kid: false }, "an age rating was learnt");

  await prime();
  await get(HOME("kid"));
  S("media/discover").noteCertificate(rated);
  assert.deepEqual(await kidToo(), { ...ALL_KEPT, kid: true }, "the same rating learnt again");

  // ---- somebody else watching moves nothing of mine (the common case, every 5 s)
  await prime();
  for (let i = 0; i < 5; i++) profiles.setProgress("bob", "tt9100007", 100 + i * 5, 6000, { title: "Grown Film 7", imdbId: "tt9100007", type: "movie" });
  assert.deepEqual(await state(), { ann: true, bob: false, nobody: true, library: true }, "bob watching: only bob's Home");

  // ---- and time: nothing is kept past the window
  await prime();
  await get(HOME("kid"));
  for (const e of memo._internals.entries.values()) e.at = Date.now() - memo.MAX_AGE_MS - 1;
  assert.deepEqual(await kidToo(), { ...ALL_KEPT, kid: false }, "thirty seconds for a child's");
  for (const e of memo._internals.entries.values()) e.at = Date.now() - memo.READY_AGE_MS - 1;
  assert.deepEqual(await state(), { ann: false, bob: false, nobody: false, library: false }, "forty minutes for the others");
});

test("Home is kept ready: what the person did is in it once they have stopped, before they ask", async () => {
  const { look, made, entries, ready } = memo._internals;
  const now = Date.now();
  const looks = async (at) => { const did = []; for (let k; (k = look(at)); await made()) did.push(k); return did; };
  memo.clear();
  ready.clear();
  const before = await get(HOME("ann"));
  await get(HOME("kid"));
  const [key] = ready.keys();
  assert.deepEqual([...ready.keys()], [key], "a child's is only ever made for a request");
  assert.deepEqual(await looks(now + memo.SETTLE_MS + 100), [key], "once more a moment after the first: what it set going has landed");
  assert.deepEqual(await looks(now + memo.SETTLE_MS + 200), []);

  const lead = before.body.hero[0].imdbId;
  profiles.setRating("ann", lead, 4);
  const t = now + 60000;
  assert.deepEqual(await looks(t), [], "she may not be done");
  assert.deepEqual(await looks(t + memo.SETTLE_MS), [key]);
  for (const e of entries.values()) e.at = Date.now();
  const after = await fromMemory(HOME("ann"));
  assert.equal(after.kept, true);
  assert.ok(!after.body.hero.some((i) => i.imdbId === lead), "a title she rated has been seen: it no longer leads");
  memo.clear();
  assert.equal((await fromMemory(HOME("ann"))).text, after.text, "the same bytes as one made for a request");
});

test("Next for you: an episode stopped in its end credits is not new again", async () => {
  const discover = S("media/discover");
  const was = discover.metaCached;
  const released = new Date(Date.now() - 3 * 86400e3).toISOString();
  discover.metaCached = (type, id) => id === "tt9400001"
    ? { imdbId: id, type: "show", title: "Short Show", seasons: [{ number: 1, episodes: [{ season: 1, episode: 1, title: "One", released }] }] }
    : was(type, id);
  try {
    profiles.toggleWatchlist("bob", { stream: true, imdbId: "tt9400001", type: "show", title: "Short Show" }, true);
    const next = async () => ((await get(HOME("bob"))).body.rows.find((r) => r.id === "new-episodes") || { items: [] }).items.map((i) => i.title);
    assert.deepEqual(await next(), ["Short Show"]);
    const ep = `torrent|${"9".repeat(40)}|0`;
    profiles.setProgress("bob", ep, 610, 660, { title: "Short Show · S1 E1", imdbId: "tt9400001", season: 1, episode: 1 }); // 50 s left
    assert.equal(profiles.clientHistory("bob").progress[ep].finished, true, "its page shows the tick");
    assert.deepEqual(await next(), []);
  } finally { discover.metaCached = was; }
});

test("a kids profile never gets another profile's kept answer — and its own is filtered every time it is served", async () => {
  memo.clear();
  const grown = await get(HOME("ann"));
  const allTitles = grown.body.rows.flatMap((r) => r.items.map((i) => i.title));
  assert.ok(allTitles.some((t) => /^Grown Film/.test(t)), "the grown-up Home has grown-up films");
  const kid = await fromMemory(HOME("kid"));
  assert.equal(kid.kept, false, "not ann's, not anybody's");
  const kidTitles = kid.body.rows.flatMap((r) => r.items.map((i) => i.title)).concat(kid.body.hero.map((i) => i.title));
  assert.ok(kidTitles.length > 0);
  assert.ok(kidTitles.every((t) => /^Gentle Film/.test(t)), `only what a 7-year-old may see: ${kidTitles.filter((t) => !/^Gentle/.test(t)).slice(0, 3)}`);
  const again = await fromMemory(HOME("kid"));
  assert.equal(again.kept, true);
  assert.equal(again.text, kid.text, "the kept kids answer is the filtered one");
  assert.notEqual(again.headers.etag, grown.headers.etag);
  // ann asking again still gets ann's
  const annAgain = await fromMemory(HOME("ann"));
  assert.equal(annAgain.kept, true);
  assert.equal(annAgain.text, grown.text);
  // the kids limit is part of the key: a stricter limit is a different answer at once
  profiles.setChildMode("kid", 12);
  assert.equal((await fromMemory(HOME("kid"))).kept, false);
  profiles.setChildMode("kid", 7);
  // the library list too
  const libKid = await get("/api/library?profile=kid");
  const libAll = await get("/api/library");
  assert.equal(libKid.status, 200);
  assert.equal(libAll.status, 200);
});

test("the TV's slim shape and the placeholder variant are answers of their own", async () => {
  memo.clear();
  const web = await get(HOME("ann"));
  const slim = await fromMemory(`${HOME("ann")}&slim=1`);
  assert.equal(slim.kept, false, "not the website's bytes");
  assert.deepEqual(slim.body.rows.map((r) => r.id), web.body.rows.map((r) => r.id), "the same rows");
  assert.equal((await fromMemory(`${HOME("ann")}&slim=1`)).kept, true);
  const blur = await fromMemory(HOME("ann"), { "X-Blur": "1" });
  assert.equal(blur.kept, false, "a client that asks for placeholders is keyed apart");
  assert.equal((await fromMemory(HOME("ann"))).kept, true, "and the plain one is still kept");
});

test("a burst of the same request: one composition, everyone answered", async () => {
  memo.clear();
  const before = { ...memo.stats };
  const answers = await Promise.all(Array.from({ length: 40 }, () => get(HOME("bob"))));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(new Set(answers.map((a) => a.text)).size, 1);
  assert.equal(memo.stats.stored - before.stored, 1, "composed once");
  assert.equal(memo.stats.hits - before.hits, 39);
});

test("a Home that cannot be made is that person's error, and the next one is made all the same", async () => {
  const real = profiles.getLikedGenres;
  memo.clear();
  profiles.getLikedGenres = () => { throw new Error("made to fail"); };
  try {
    const both = await Promise.all([get(HOME("ann")), get(HOME("ann"))]);
    assert.deepEqual(both.map((r) => r.status), [500, 500]);
  } finally { profiles.getLikedGenres = real; }
  assert.equal((await get(HOME("ann"))).status, 200);
  assert.equal((await get(HOME("bob"))).status, 200);
});
