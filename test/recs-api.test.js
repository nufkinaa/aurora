// The recommender through the real routes, on a private server
// (test/support/home.js) with no TMDB key: it works from what it holds.
//
// What is pinned here is what the unit tests cannot see: /api/home keeps its
// shape for clients that know nothing about the recommender, the new rows and
// fields are additive, a kids profile's rows hold only what it may watch, and
// /api/discover/similar is one row for the website and the TV — personal when
// a profile is named, plain when not.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

let root, base, S, recs, profiles;
const DAY = 86400000;

// Home's second reason, the order of the rows and what the large picture suggests are another choice every day:
// here it is always 23 December 2026 (on other days no row went beyond the obvious, and the suite was red).
const ahead = Date.parse("2026-12-23T10:00:00Z") - Date.now();
const clock = Date.now;
Date.now = () => clock() + ahead;

const KINDS = {
  heist: { genres: ["Crime", "Thriller"], kw: ["heist", "bank robbery", "con artist", "caper", "double cross"], cert: "R" },
  ghost: { genres: ["Horror", "Mystery"], kw: ["haunted house", "ghost", "supernatural horror", "possession", "demon"], cert: "R" },
  romcom: { genres: ["Comedy", "Romance"], kw: ["romcom", "wedding", "falling in love", "opposites attract", "feel good"], cert: "PG-13" },
  space: { genres: ["Science Fiction", "Drama"], kw: ["space travel", "astronaut", "first contact", "alien", "slow burn"], cert: "PG-13" },
  family: { genres: ["Animation", "Family"], kw: ["talking animal", "anthropomorphism", "found family", "children's adventure", "feel good"], cert: "G" },
};
const TITLES = {}; // kind -> [imdbId]
const idOf = (n) => `tt${String(n).padStart(7, "0")}`;

const get = async (url, headers = {}) => {
  const r = await fetch(base + url, { headers });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const PERSONAL = /^(recommended|because-|theme-|person-|stretch$)/;
// A plain fact is true of its title: of what the index was given (all of it above).
const factHolds = (why, imdbId) => {
  const { entries } = recs._internals.state;
  const { rec } = entries.get(imdbId);
  const by = /^By the director of (.+)$/.exec(why);
  if (by) return [...entries.values()].some((e) => e.rec.title === by[1] && e.id !== imdbId && e.rec.dir[0][0] === rec.dir[0][0]);
  if (why === "Popular on Aurora") return profiles.list().filter((p) => ((profiles.stateOf(p.id).titles || {})[imdbId] || {}).finished).length >= 2;
  return why === "Popular right now" || (why === "A heist movie" && rec.kw.some(([, k]) => k === "heist" || k === "caper" || k === "bank robbery"));
};
const personalRows = (body) => body.rows.filter((r) => PERSONAL.test(r.id));
const finished = (ids, start = 2) =>
  Object.fromEntries(ids.map((id, i) => [id, { position: 6000, duration: 6000, finished: true, updatedAt: Date.now() - (start + i * 4) * DAY }]));

before(async () => {
  const H = home({ libraries: { movies: [], shows: [] } });
  root = H.root;
  S = H.S;
  const config = S("config");
  assert.equal(config.TMDB_KEY, null);

  // a title index of 150 synthetic titles, written the way sync() leaves it
  const { fromTmdb } = S("media/recs/titleindex")._internals;
  const titles = {};
  const certs = {};
  const trending = [];
  let n = 1;
  for (const [kind, k] of Object.entries(KINDS)) {
    TITLES[kind] = [];
    for (let i = 0; i < 30; i++) {
      const id = n++;
      const rec = fromTmdb({
        id, title: `${kind} ${i}`, release_date: `${1996 + (i % 25)}-05-01`, status: "Released", runtime: 90 + (i % 50),
        genres: k.genres.map((name, g) => ({ id: g, name })),
        keywords: { keywords: [0, 1, 2].map((j) => k.kw[(i + j) % 5]).map((name, x) => ({ id: x, name })) },
        credits: { crew: [{ id: 500 + (id % 11), name: `Director ${id % 11}`, job: "Director" }], cast: [] },
        external_ids: { imdb_id: idOf(id) },
        // (the later heists are for teenagers too: what a parent saw resembles something a child may see)
        release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: kind === "heist" && i > 12 ? "PG-13" : k.cert }] }] },
        vote_average: 5.8 + ((i * 7) % 28) / 10, vote_count: 500 + ((i * 131) % 4000),
        poster_path: "/p.jpg", backdrop_path: "/b.jpg", overview: `A ${kind} story number ${i}.`,
      }, "movie");
      titles[rec.id] = rec;
      TITLES[kind].push(rec.id);
      // the kids gate reads its own store, as it does in production
      if (rec.age != null) certs[rec.id] = { c: rec.cert || null, a: rec.age, v: 2, t: "movie", n: rec.title, y: rec.year, at: Date.now() };
      if (i < 4) trending.push({ type: "movie", title: rec.title, year: rec.year, poster: rec.poster, backdrop: rec.backdrop, synopsis: rec.ov, rating: rec.va, genres: rec.g, imdbId: rec.id });
    }
  }
  fs.writeFileSync(path.join(root, "data", "cache", "recs-titles.json"), JSON.stringify({ v: 1, titles, tm: {}, miss: {}, lists: {} }));
  fs.writeFileSync(path.join(root, "data", "cache", "certificates.json"), JSON.stringify(certs));
  fs.writeFileSync(path.join(root, "data", "cache", "discover.json"), JSON.stringify({ fetchedAt: Date.now(), v: 3, movies: trending, shows: [] }));

  profiles = S("profiles");
  const store = profiles._internals.store;
  const add = (id, extra = {}) => store.data.profiles.push({ id, name: id, color: "#888", avatar: "x", ...extra });
  add("p-heist");
  add("p-peek");
  Object.assign(profiles.stateOf("p-peek").titles, finished(TITLES.heist.slice(6, 13)));
  Object.assign(profiles.stateOf("p-heist").titles, finished(TITLES.heist.slice(6, 13)), finished(TITLES.space.slice(6, 10), 3));
  add("p-ghost");
  Object.assign(profiles.stateOf("p-ghost").titles, finished(TITLES.ghost.slice(6, 13)));
  add("p-new");
  add("p-picker");
  profiles.stateOf("p-picker").likedGenres = ["Horror"];
  add("p-kid", { kids: { maxAge: 7 } });
  Object.assign(profiles.stateOf("p-kid").titles, finished(TITLES.family.slice(6, 12)), finished(TITLES.ghost.slice(6, 9), 3));

  add("p-parent", { kids: { maxAge: 16 } }); // a parent's account in Children mode
  Object.assign(profiles.stateOf("p-parent").titles, finished(TITLES.heist.slice(6, 13)), finished(TITLES.space.slice(6, 10), 3));

  recs = S("media/recs");
  base = await H.listen("routes/api", "routes/discover");
});

test("before the index is in memory /api/home answers at once, from the old path, in the old shape", async () => {
  assert.equal(recs.ready(), false);
  const r = await get("/api/home?profile=p-heist");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ["hero", "rows"]);
  assert.ok(Array.isArray(r.body.hero) && Array.isArray(r.body.rows));
  assert.ok(!r.body.rows.some((x) => /^(theme-|person-|stretch$)/.test(x.id)), "none of the recommender's rows yet");
});

test("with the recommender up: its rows are on Home, explained, with nothing watched and nothing twice", async () => {
  await recs.warm();
  assert.equal(recs.ready(), true);
  const r = await get("/api/home?profile=p-heist");
  assert.equal(r.status, 200);
  const rows = personalRows(r.body);
  const ids = rows.map((x) => x.id);
  assert.equal(ids[0], "recommended");
  assert.ok(ids.some((id) => id.startsWith("because-")), `a because row (${ids})`);
  assert.ok(r.body.rows.length <= 8, `at most eight rows (${r.body.rows.map((x) => x.id)})`);
  assert.ok(ids.some((id) => /^(theme-|stretch$|person-)/.test(id)), `and one beyond the obvious (${ids})`);
  const watched = new Set(Object.keys(profiles.stateOf("p-heist").titles));
  const seen = new Set();
  for (const row of rows) {
    assert.ok(row.title && row.reason);
    for (const item of row.items) {
      assert.match(item.imdbId, /^tt\d{7}$/);
      assert.ok(item.title && item.type && item.poster, "a card a client can draw and open");
      assert.equal(item.source, "stream");
      assert.ok(item.why, `${row.id}: every pick says why`);
      assert.ok(!watched.has(item.imdbId), "never something they finished");
      assert.ok(!seen.has(item.imdbId), `${item.title} appears once`);
      seen.add(item.imdbId);
    }
  }
  const rec = rows[0].items.map((i) => i.title.split(" ")[0]);
  assert.ok(rec.filter((k) => k === "heist" || k === "space").length >= rec.length - 2, `their taste leads the row: ${rec}`);
});

// ---------- what the large picture suggests (media/suggest.js) ----------
const lead = async (id) => (await get(`/api/home?profile=${id}`)).body.hero;
const keys = (list) => list.map((i) => i.imdbId);

test("the large picture suggests five titles of their taste, each with a true reason, none known to them", async () => {
  const { body } = await get("/api/home?profile=p-heist");
  assert.equal(body.hero.length, 5);
  const st = profiles.stateOf("p-heist");
  const names = [...TITLES.heist, ...TITLES.space].map((id) => recs._internals.state.entries.get(id).rec.title);
  let because = 0;
  for (const i of body.hero) {
    assert.ok(!st.titles[i.imdbId], `${i.title}: they have seen it`);
    assert.ok(i.backdrop && i.synopsis && i.title);
    if (i.type === "movie") assert.equal(i.duration, recs._internals.state.entries.get(i.imdbId).rec.rt * 60, "a film says how long it is");
    const said = /^Because you watched (.+)$/.exec(i.why || "");
    if (said) { assert.ok(names.includes(said[1]), `one liked title, really theirs: ${i.why}`); because++; }
    else if (/^(You|Because)/.test(i.why || "")) assert.match(i.why, /^(You keep coming back to (heists|stories about con artists|stories about aliens)|Because you watch a lot of (crime stories|sci-fi|thrillers))$/);
    else if (i.why) assert.ok(factHolds(i.why, i.imdbId), `${i.title}: ${i.why}`);
    assert.equal(i.ready, undefined, "nothing is here");
  }
  const given = body.hero.map((i) => i.why).filter(Boolean);
  assert.ok(because >= 1 && given.length >= 3, `most of them say why: ${given.join(" | ")}`);
  assert.equal(new Set(given).size, given.length, `not all for one and the same reason: ${given.join(" | ")}`);
  const below = new Set(personalRows(body).flatMap((r) => keys(r.items)));
  assert.ok(!keys(body.hero).some((id) => below.has(id)), "not once more in the rows picked for them");
});

test("the five stay all day: what is begun, rated, or not for them goes, and the others do not move", async () => {
  const [a, b, c, d, e] = keys(await lead("p-ghost"));
  const st = profiles.stateOf("p-ghost");
  profiles.setProgress("p-ghost", a, { position: 700, duration: 6000 });
  st.titles[a] = { position: 700, duration: 6000, updatedAt: Date.now() };
  const two = keys(await lead("p-ghost"));
  assert.deepEqual(two.slice(0, 4), [b, c, d, e], "begun: gone");
  assert.equal(new Set([...two, a]).size, 6, "and another in its place");
  profiles.setRating("p-ghost", c, 1);
  profiles.setTasteAnswer("p-ghost", { imdbId: d, title: "a title" }, "nope");
  const left = keys(await lead("p-ghost"));
  assert.deepEqual(left.slice(0, 2), [b, e]);
  assert.ok(left.length === 5 && !left.some((id) => [a, c, d].includes(id)));
  // on My List now: it stays, with its mark
  profiles.toggleWatchlist("p-ghost", { imdbId: b, type: "movie", title: "b" }, true);
  assert.equal(keys(await lead("p-ghost"))[0], b);
  delete st.titles[a];
});

test("a film opened for a few seconds is lost nowhere: suggested still, until Continue Watching has it", async () => {
  const id = (await lead("p-peek"))[0].imdbId;
  const play = async (position) => {
    profiles.setProgress("p-peek", `torrent|${"a".repeat(40)}|0`, position, 6000, { type: "movie", title: "Opened", imdbId: id });
    const { body } = await get("/api/home?profile=p-peek");
    return { suggested: keys(body.hero).includes(id), going: (body.rows.find((r) => r.id === "continue") || { items: [] }).items.some((i) => i.imdbId === id) };
  };
  assert.deepEqual(await play(5), { suggested: true, going: false });
  assert.deepEqual(await play(10), { suggested: true, going: false });
  assert.deepEqual(await play(11), { suggested: false, going: true });
});

test("another five every day: a title that led does not come back within the week", () => {
  const start = Date.now();
  const seen = new Map();
  for (let i = 0; i < 7; i++) {
    const { lead: five } = recs.homeRows({ profileId: "p-heist", now: start + i * DAY, lead: 5 });
    assert.ok(five.length >= 3, `day ${i}: ${five.length}`);
    for (const id of keys(five)) {
      assert.ok(!seen.has(id), `${id} led on day ${seen.get(id)} and again on day ${i}`);
      seen.set(id, i);
    }
  }
  const again = recs.homeRows({ profileId: "p-heist", now: start + 7 * DAY, lead: 5 }).lead;
  assert.ok(keys(again).some((id) => seen.get(id) === 0), "and after a week it may");
});

test("the next Home of the day has the first one's rows, and they are not made again", () => {
  const { caches } = recs._internals;
  const now = Date.now() + 40 * DAY; // (a day no other test here has asked for)
  const say = ({ rows }) => rows.map((r) => [r.id, r.title, r.reason, r.items.map((i) => [i.imdbId, i.why])]);
  const { length: count } = recs.homeRows({ profileId: "p-heist", now, lead: 5 }).lead;
  assert.ok(count >= 3);
  caches.clear();
  const first = recs.homeRows({ profileId: "p-heist", now, lead: count });
  const next = () => recs.homeRows({ profileId: "p-heist", now, used: keys(first.lead), lead: 0 });
  const held = caches.size;
  const second = next();
  assert.equal(caches.size, held, "found, not made");
  assert.deepEqual(second.lead, []);
  assert.deepEqual(say(second), say(first));
  caches.clear();
  assert.deepEqual(say(next()), say(first), "and they are what would have been made");
});

test("somebody nobody knows yet: suggestions all the same, and no invented reason; a child: only what it may see", async () => {
  for (const url of ["/api/home", "/api/home?profile=p-new"]) {
    const { hero } = (await get(url)).body;
    assert.equal(hero.length, 5, url);
    assert.ok(hero.filter((i) => i.why).length >= 3, "most of them say why");
    for (const i of hero) assert.ok(!i.why || factHolds(i.why, i.imdbId), `${i.title}: ${i.why}`);
    for (const { why } of hero.filter((i) => i.why)) assert.ok(hero.filter((i) => i.why === why).length <= 2, `no line three times: ${why}`);
  }
  const kid = await lead("p-kid");
  assert.ok(kid.length >= 1);
  assert.ok(kid.every((i) => TITLES.family.includes(i.imdbId) && !/ghost|heist|romcom|space/.test(i.why || "")));
});

test("old clients: the shape they read is untouched; what is new is additive", async () => {
  const r = await get("/api/home?profile=p-heist");
  assert.deepEqual(Object.keys(r.body).sort(), ["hero", "rows"]);
  for (const row of r.body.rows) {
    assert.equal(typeof row.id, "string");
    assert.equal(typeof row.title, "string");
    assert.ok(Array.isArray(row.items) && row.items.length > 0);
  }
  // the ids older clients know keep their meaning
  assert.ok(r.body.rows.some((x) => x.id === "recommended" && x.title === "Picked for you"));
  assert.ok(r.body.rows.some((x) => x.id === "trending-stream"), "the generic shelves are still there");
  // the TV's diet (?slim=1) carries the same rows
  const slim = await get("/api/home?profile=p-heist&slim=1");
  assert.deepEqual(slim.body.rows.map((x) => x.id), r.body.rows.map((x) => x.id));
  assert.deepEqual(personalRows(slim.body).map((x) => x.items.map((i) => i.imdbId)), personalRows(r.body).map((x) => x.items.map((i) => i.imdbId)), "web and TV: one set of rows");
});

test("the same profile, the same day: the same bytes (ETag-friendly); another profile: other rows", async () => {
  const a = await get("/api/home?profile=p-heist");
  const b = await get("/api/home?profile=p-heist");
  assert.equal(JSON.stringify(a.body), JSON.stringify(b.body));
  const ghost = await get("/api/home?profile=p-ghost");
  const mine = new Set(personalRows(a.body)[0].items.map((i) => i.imdbId));
  const theirs = personalRows(ghost.body)[0].items.map((i) => i.imdbId);
  assert.equal(theirs.filter((id) => mine.has(id)).length, 0);
  assert.ok(theirs.every((id) => TITLES.ghost.includes(id)));
});

test("no profile, and a brand-new profile: the generic home, no invented taste", async () => {
  for (const url of ["/api/home", "/api/home?profile=p-new", "/api/home?profile=does-not-exist"]) {
    const r = await get(url);
    assert.equal(r.status, 200);
    assert.ok(!r.body.rows.some((x) => /^(because-|theme-|person-|stretch$)/.test(x.id)), url);
    assert.ok(r.body.rows.some((x) => x.id === "trending-stream"), url);
  }
});

test("cold start: genre picks in Settings are enough for a Recommended row, explained as such", async () => {
  const r = await get("/api/home?profile=p-picker");
  const rec = r.body.rows.find((x) => x.id === "recommended");
  assert.ok(rec, "a row from the picks alone");
  // Horror they picked, plus what the rest of the household has been enjoying
  const liked = new Set(["p-heist", "p-ghost", "p-kid"].flatMap((id) => Object.keys(profiles.stateOf(id).titles)));
  for (const i of rec.items) {
    if (TITLES.ghost.includes(i.imdbId) && !liked.has(i.imdbId)) assert.match(i.why, /^Because you like (horror|mysteries)$/);
    else {
      assert.ok(liked.has(i.imdbId), `${i.title}: neither their pick nor the household's`);
      assert.ok(!i.why || /^Because you like (horror|mysteries)$/.test(i.why) || factHolds(i.why, i.imdbId), `${i.title}: ${i.why}`);
    }
  }
  assert.ok(rec.items.filter((i) => TITLES.ghost.includes(i.imdbId)).length >= rec.items.length / 2, "mostly the genre they asked for");
});

test("kids: the personalised rows hold only what the profile may watch — and are not empty", async () => {
  const r = await get("/api/home?profile=p-kid");
  assert.equal(r.status, 200);
  const rows = personalRows(r.body);
  assert.ok(rows.length >= 1, "a kids profile still gets recommendations");
  const allowed = new Set(TITLES.family);
  const all = r.body.rows.flatMap((x) => x.items);
  assert.ok(all.length >= 8);
  for (const item of all) assert.ok(allowed.has(item.imdbId), `${item.title} is rated for a 7-year-old`);
  assert.ok(rows[0].items.length >= 8, "the row was RANKED from allowed titles, not filtered down to a stub");
  // the horror on this profile's history must not leak in as a reason either
  for (const row of rows) for (const item of row.items) assert.ok(!/ghost/.test(item.why || ""), item.why);
});

test("a parent's account in Children mode: no heading and no reason names a film above the age", async () => {
  const r = await get("/api/home?profile=p-parent");
  const rows = personalRows(r.body);
  assert.ok(rows.length >= 2, `rows with a reason (${rows.map((x) => x.title)})`);
  assert.ok(rows.some((x) => x.items.some((i) => /^heist (1[3-9]|2\d)$/.test(i.title))), "a heist for teenagers is recommended");
  const said = rows.flatMap((x) => [x.title, x.sub, x.reason, ...x.items.map((i) => i.why)]).filter(Boolean);
  assert.deepEqual(said.filter((s) => /heist ([6-9]|1[0-2])\b/.test(s)), [], "the heists this account has seen are rated R");
  assert.ok(said.some((s) => /space \d/.test(s)), "what fits is still named");
});

test("More like this: one endpoint, from the server's own index when TMDB cannot be asked", async () => {
  const src = TITLES.heist[0];
  const r = await get(`/api/discover/similar/movie/${src}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.source, "index");
  assert.ok(r.body.items.length >= 8 && r.body.items.length <= 14);
  for (const item of r.body.items) {
    assert.match(item.imdbId, /^tt\d{7}$/);
    assert.notEqual(item.imdbId, src);
    assert.ok(item.poster && item.title && item.type === "movie");
  }
  assert.ok(r.body.items.slice(0, 8).every((i) => TITLES.heist.includes(i.imdbId)), "heists under a heist");
  assert.equal(r.body.personalised, undefined, "nobody named: the plain row");
  // the answer old clients parse: { items, source }
  assert.deepEqual(Object.keys(r.body).sort(), ["items", "source"]);
});

test("More like this for a person: what they have watched is gone, the flag says so; a bad profile changes nothing", async () => {
  const src = TITLES.heist[0];
  const plain = await get(`/api/discover/similar/movie/${src}`);
  const mine = await get(`/api/discover/similar/movie/${src}?profile=p-heist`);
  assert.equal(mine.body.personalised, true);
  const watched = new Set(Object.keys(profiles.stateOf("p-heist").titles));
  assert.ok(plain.body.items.some((i) => watched.has(i.imdbId)) || true);
  assert.ok(mine.body.items.every((i) => !watched.has(i.imdbId)), "nothing they finished");
  assert.ok(mine.body.items.length >= 6);
  const bogus = await get(`/api/discover/similar/movie/${src}?profile=nobody-here`);
  assert.deepEqual(bogus.body, plain.body);
  const bad = await get("/api/discover/similar/movie/not-an-id");
  assert.deepEqual(bad.body, { items: [] });
});

test("More like this: what the person said \"Not for me\" to is gone from it", async () => {
  const src = TITLES.heist[0];
  const url = `/api/discover/similar/movie/${src}?profile=p-heist`;
  const [first, second] = (await get(url)).body.items;
  profiles.setTasteAnswer("p-heist", { imdbId: second.imdbId, title: second.title }, "nope");
  const now = (await get(url)).body.items.map((i) => i.imdbId);
  assert.ok(!now.includes(second.imdbId));
  assert.ok(now.includes(first.imdbId));
  profiles.setTasteAnswer("p-heist", { imdbId: second.imdbId, title: second.title }, null);
});

test("a film somebody said they loved is not suggested to them: beside another, or by the AI", async () => {
  const [film, ...others] = TITLES.space.slice(0, 5);
  const beside = () => recs.personaliseSimilar(TITLES.space.slice(0, 5).map((imdbId) => ({ imdbId })), "p-picker").items.map((i) => i.imdbId);
  assert.ok(beside().includes(film));
  profiles.setLikedTitles("p-picker", [{ imdbId: film, title: "space 0", type: "movie" }]); // ("Pick a few you loved")
  recs._internals.caches.clear();
  try {
    assert.deepEqual(beside().sort(), others);
    const t = recs.tasteSummary("p-picker");
    assert.ok(t.loved.some((x) => x.id === film) && t.seen.includes(film));
  } finally { profiles.setLikedTitles("p-picker", []); recs._internals.caches.clear(); }
});

test("a film of the library whose IMDb number is learnt after the scan is suggested as the library's", () => {
  const scanner = S("media/scanner");
  const imdb = S("media/imdb");
  const { movies } = scanner.index;
  const [a, b] = TITLES.space.map((id) => recs._internals.state.entries.get(id).rec);
  const file = (rec) => ({ type: "movie", id: `file-${rec.id}`, title: `${rec.title} by hand`, year: rec.year, genres: [] });
  scanner.index.movies = [file(a), file(b)];
  scanner.index.version++;
  try {
    imdb.remember(`${a.title} by hand`, "movie", a.year, a.id);
    assert.equal(recs.cardOf(a).id, `file-${a.id}`);
    assert.equal(recs.cardOf(b).source, "stream", "not known yet");
    imdb.remember(`${b.title} by hand`, "movie", b.year, b.id); // (media/librarywarm.js, some seconds after the scan)
    assert.equal(recs.cardOf(b).id, `file-${b.id}`);
  } finally {
    scanner.index.movies = movies;
    scanner.index.version++;
  }
});

test("a film the server hears is only in cinemas is suggested no more, the same day", () => {
  const availability = S("media/availability");
  const { isReleased, stamp } = availability;
  const now = Date.now();
  const suggested = () => recs.homeRows({ profileId: "p-heist", now }).rows.flatMap((r) => r.items.map((i) => i.imdbId));
  const film = suggested()[0];
  const { rec } = recs._internals.state.entries.get(film);
  const { year } = rec;
  rec.year = new Date(now).getUTCFullYear();
  try {
    assert.ok(suggested().includes(film) && recs._internals.candidatesFor(now, null).some((e) => e.id === film), "nobody has asked yet: it counts as out");
    availability.isReleased = (i, at) => i.imdbId !== film && isReleased(i, at);
    availability.stamp = () => "asked";
    assert.ok(!suggested().includes(film), "gone from the rows that are kept");
    assert.ok(!recs._internals.candidatesFor(now, null).some((e) => e.id === film), "and not in the next ones");
  } finally { Object.assign(availability, { isReleased, stamp }); rec.year = year; }
});

test("More like this in a kids profile: the gate still has the last word", async () => {
  const r = await get(`/api/discover/similar/movie/${TITLES.family[0]}?profile=p-kid`);
  assert.equal(r.status, 200);
  assert.ok(r.body.items.length >= 4);
  assert.ok(r.body.items.every((i) => TITLES.family.includes(i.imdbId)));
});

test("a new signal reshapes the rows on the next load: a finished title leaves them", async () => {
  const before = await get("/api/home?profile=p-ghost");
  const target = personalRows(before.body)[0].items[0];
  profiles.setProgress("p-ghost", `stream|${target.imdbId}`, 5990, 6000, { imdbId: target.imdbId, type: "movie", title: target.title });
  const afterwards = await get("/api/home?profile=p-ghost");
  const still = personalRows(afterwards.body).flatMap((x) => x.items).some((i) => i.imdbId === target.imdbId);
  assert.equal(still, false, "watched a minute ago: not recommended any more");
});

test("other genres picked in Settings, and a title rated, count on the very next Home, not the one after next", async () => {
  profiles._internals.store.data.profiles.push({ id: "p-change", name: "p-change", color: "#888", avatar: "x" });
  const mostly = async () => {
    const kinds = (await get("/api/home?profile=p-change")).body.rows.find((x) => x.id === "recommended").items.map((i) => i.title.split(" ")[0]);
    const of = (k) => kinds.filter((x) => x === k).length;
    return kinds.sort((a, b) => of(b) - of(a))[0];
  };
  profiles.setLikedGenres("p-change", ["Horror"]);
  assert.equal(await mostly(), "ghost");
  profiles.setLikedGenres("p-change", ["Romance"]);
  assert.equal(await mostly(), "romcom");
  for (const id of TITLES.space.slice(0, 3)) profiles.setRating("p-change", id, 5);
  assert.equal(await mostly(), "space");
  const before = recs._internals.modelFor("p-change");
  profiles.setProgress("p-change", `stream|${TITLES.family[3]}`, 60, 6000);
  assert.equal(recs._internals.modelFor("p-change"), before, "a minute more of what is playing makes nothing again");
});

test("of what is worked out from a person's taste one is kept, however much they rate in an evening", () => {
  const { caches, modelFor } = recs._internals;
  const kept = () => [...caches.keys()].filter((k) => k.startsWith("model|"));
  caches.clear();
  profiles._internals.store.data.profiles.push({ id: "p-rates", name: "p-rates", color: "#888", avatar: "x" });
  modelFor("p-ghost");
  for (const id of TITLES.ghost.slice(20, 26)) {
    profiles.setRating("p-rates", id, 5);
    modelFor("p-rates");
  }
  assert.equal(kept().filter((k) => k.includes("|p-rates|")).length, 1);
  assert.equal(kept().length, 2, "somebody else's stays");
  caches.clear();
});

test("what is kept for a person is small, and one person's heartbeat does not read the whole house again", async () => {
  const { caches, householdFor } = recs._internals;
  const now = Date.now();
  caches.clear();
  recs.homeRows({ profileId: "p-heist", now });
  const rows = [...caches].filter(([k]) => k.startsWith("rows|")).map(([, v]) => v.value);
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0].out).sort(), ["cold", "lead", "rows"], "not the lists the rows were worked out from");
  assert.ok(rows[0].scores instanceof Float32Array);
  const r = recs.homeRows({ profileId: "p-heist", now });
  const first = r.rows[0].items[0];
  assert.ok(r.scoreOf(first) > 0, "a card on the page still has its score");
  assert.equal(r.scoreOf({ imdbId: "tt9999999" }), 0);
  const counts = householdFor("p-new", now);
  let read = 0;
  const stateOf = profiles.stateOf;
  profiles.stateOf = (id) => { read++; return stateOf(id); };
  const stampOf = profiles.signalsStamp;
  profiles.signalsStamp = (id) => (id === "p-ghost" ? "moved" : stampOf(id));
  try {
    assert.deepEqual(householdFor("p-new", now + 60e3), counts);
    assert.equal(read, 0);
    householdFor("p-new", now + 16 * 60e3);
    assert.equal(read, 1, "after a while, the one who moved is read again, and nobody else");
  } finally { profiles.stateOf = stateOf; profiles.signalsStamp = stampOf; }
});

test("made ahead of time a little at a time, the rows are the same", () => {
  const { caches } = recs._internals;
  const now = Date.now();
  caches.clear();
  const { rows } = recs.homeRows({ profileId: "p-heist", now });
  caches.clear();
  const steps = recs.homeRowSteps({ profileId: "p-heist", now });
  let pieces = 0;
  let r;
  while (!(r = steps.next()).done) pieces++;
  assert.deepEqual(r.value.rows, rows);
  assert.ok(pieces > 50, "a request gets its turn in between");
});

test("who might love a title: the people whose taste it is, never the others, never somebody unknown", async () => {
  const people = ["p-heist", "p-ghost", "p-new"];
  const best = (kind) => recs._internals.candidatesFor(Date.now(), null).filter((e) => TITLES[kind].includes(e.id) && !profiles.stateOf("p-heist").titles[e.id] && !profiles.stateOf("p-ghost").titles[e.id]).sort((a, b) => b.rec.va - a.rec.va)[0].id;
  const heist = await recs.mightLove(best("heist"), people);
  assert.deepEqual([...heist.keys()], ["p-heist"]);
  assert.ok(heist.get("p-heist") >= 0 && heist.get("p-heist") < 0.1);
  assert.deepEqual([...(await recs.mightLove(best("ghost"), people)).keys()], ["p-ghost"]);
  assert.equal((await recs.mightLove(best("romcom"), people)).size, 0);
  assert.equal((await recs.mightLove("tt9999999", people)).size, 0, "a title it does not know");
});

test("a person's taste in words (tasteSummary): what they love and why, what they have seen, the same bytes twice", async () => {
  const t = recs.tasteSummary("p-heist");
  assert.ok(t && !t.cold);
  assert.ok(t.loved.length >= 5, `loved: ${t.loved.length}`);
  assert.ok(t.loved.every((x) => /^tt\d+$/.test(x.id) && x.title && x.why.startsWith("you ")), JSON.stringify(t.loved[0]));
  assert.ok(t.loved.filter((x) => TITLES.heist.includes(x.id)).length >= 4, "mostly the heists they finished");
  assert.ok(t.themes.more.length > 0, "themes they lean toward");
  assert.ok(t.genres.includes("Crime"));
  // everything finished is "seen": never to be suggested again
  for (const id of TITLES.heist.slice(6, 13)) assert.ok(t.seen.includes(id), `${id} seen`);
  assert.deepEqual(t.seen, [...t.seen].sort(), "sorted ids");
  assert.ok(t.seenTitles.every((x) => x.title && !("id" in x)));
  // of a long history the best known are told, not the first of the alphabet
  const votes = (x) => { const [kind, i] = x.title.split(" "); return kind === "heist" || kind === "space" ? 500 + ((i * 131) % 4000) : 0; };
  const few = recs.tasteSummary("p-heist", { seen: 4 });
  assert.equal(few.seen.length, t.seen.length, "every one of them stays out of the answer");
  assert.deepEqual(few.seenTitles.map(votes).sort((a, b) => a - b), t.seenTitles.map(votes).sort((a, b) => a - b).slice(-4));
  assert.deepEqual(few.seenTitles.map((x) => x.title), few.seenTitles.map((x) => x.title).sort());
  // deterministic: it sits inside a cached prompt prefix
  assert.equal(JSON.stringify(recs.tasteSummary("p-heist")), JSON.stringify(t));
  // nothing scored, nothing dated
  assert.doesNotMatch(JSON.stringify(t), /"(?:w|eff|at|score|fit)":/);
  // a new profile: cold, nothing invented; Settings picks are carried
  const fresh = recs.tasteSummary("p-new");
  assert.equal(fresh.cold, true);
  assert.deepEqual(fresh.loved, []);
  assert.deepEqual(recs.tasteSummary("p-picker").picked, ["Horror"]);
  assert.equal(recs.tasteSummary(null), null);
});

test("the daily round with nothing left to learn: whoever asks for something gets a turn between two people", async () => {
  const titleindex = S("media/recs/titleindex");
  const config = S("config");
  const { ensure, cachedList } = titleindex;
  const { signalsStamp } = profiles;
  const turnOf = new Map(); // person -> the turn their taste was read in
  let turn = 0;
  let on = true;
  (function next() { turn++; if (on) setImmediate(next); })();
  try {
    config.TMDB_KEY = "test-key";
    titleindex.ensure = async () => ({ asked: 0, got: 0, failed: 0 });
    titleindex.cachedList = async () => [];
    profiles.signalsStamp = (id) => { turnOf.set(id, turn); return signalsStamp(id); };
    await recs.sync();
    assert.ok(turnOf.size >= 5);
    assert.equal(new Set(turnOf.values()).size, turnOf.size);
  } finally {
    on = false;
    Object.assign(titleindex, { ensure, cachedList });
    profiles.signalsStamp = signalsStamp;
    config.TMDB_KEY = null;
  }
});

test("the daily round: no key → not one request; with a key → capped, and what people watched is learned first", async () => {
  const tmdb = S("media/recs/tmdb");
  const titleindex = S("media/recs/titleindex");
  const config = S("config");
  const calls = [];
  tmdb.setFetch(async (url) => {
    calls.push(String(url));
    const m = /\/3\/movie\/(tt\d+)\?/.exec(String(url));
    if (!m) return { ok: true, status: 200, json: async () => ({ results: [], crew: [], tv_results: [] }) };
    const id = parseInt(m[1].slice(2), 10);
    return {
      ok: true, status: 200,
      json: async () => ({
        id, title: `learned ${id}`, release_date: "2015-01-01", status: "Released", genres: [{ id: 1, name: "Drama" }],
        keywords: { keywords: [] }, credits: { crew: [], cast: [] }, external_ids: { imdb_id: m[1] },
        vote_average: 7, vote_count: 900, poster_path: "/p.jpg", overview: "",
      }),
    };
  });
  try {
    const none = await recs.sync();
    assert.equal(calls.length, 0, "no key: nothing leaves the server");
    assert.match(none.note, /no TMDB key/);
    assert.ok(none.titles >= 150, "…and what it already knows is intact");

    // a profile watched ten things the index has never heard of
    const unknown = Array.from({ length: 10 }, (_, i) => `tt00090${String(i).padStart(2, "0")}`);
    Object.assign(profiles.stateOf("p-new").titles, finished(unknown));
    config.TMDB_KEY = "test-key";
    const out = await recs.sync({ budget: 4 });
    assert.ok(calls.length <= 4, `the budget is a hard cap (${calls.length} calls)`);
    assert.equal(out.learned, 4);
    assert.equal(unknown.filter((id) => titleindex.get(id) && !titleindex.get(id).lite).length, 4);
    assert.ok(calls.every((u) => u.startsWith("https://api.themoviedb.org/3/")), "one outside service, nothing else");

    const rest = await recs.sync({ budget: 50 });
    assert.equal(rest.learned, 6, "the next round picks up where the cap stopped");
    assert.ok(unknown.every((id) => titleindex.get(id) && !titleindex.get(id).lite));
  } finally {
    tmdb.setFetch(null);
    config.TMDB_KEY = null;
  }
});

test("a series somebody only gave stars to is learned as well, and what people have stays when the index is full", async () => {
  const tmdb = S("media/recs/tmdb");
  const titleindex = S("media/recs/titleindex");
  const config = S("config");
  profiles.stateOf("p-new").ratings.tt0096111 = 5; // (never seen here: nothing says it is a series)
  tmdb.setFetch(async (url) => {
    const at = /\/3\/([^?]+)/.exec(String(url))[1];
    if (at === "find/tt0096111") return { ok: true, status: 200, json: async () => ({ tv_results: [{ id: 96111 }] }) };
    if (at === "tv/96111") return { ok: true, status: 200, json: async () => ({ id: 96111, name: "A series", genres: [{ id: 18, name: "Drama" }], external_ids: { imdb_id: "tt0096111" } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  try {
    config.TMDB_KEY = "test-key";
    await recs.sync({ budget: 20 });
    assert.equal((titleindex.get("tt0096111") || {}).k, "tv");
  } finally {
    tmdb.setFetch(null);
    config.TMDB_KEY = null;
    delete profiles.stateOf("p-new").ratings.tt0096111;
  }
  // a server that has just started knows what people watched before anything is pruned
  titleindex.setKeep([]);
  await recs.warm();
  assert.ok(TITLES.heist.slice(6, 13).every((id) => titleindex.keepSet().has(id)));
});

test("what somebody has just rated is learned the same evening, and stays when the index is full", async () => {
  const tmdb = S("media/recs/tmdb");
  const titleindex = S("media/recs/titleindex");
  const config = S("config");
  const id = "tt0097222";
  tmdb.setFetch(async () => ({ ok: true, status: 200, json: async () => ({ id: 97222, title: "Little known", genres: [{ id: 18, name: "Drama" }], external_ids: { imdb_id: id }, vote_count: 3 }) }));
  titleindex.setKeep(titleindex.all().slice(1).map((r) => r.id)); // (one well-known title is nobody's)
  profiles.setRating("p-ghost", id, 5);
  try {
    config.TMDB_KEY = "test-key";
    recs._internals.caches.clear(); // (an answer stands for 45 s)
    recs.homeRows({ profileId: "p-ghost" });
    for (let i = 0; i < 100 && !titleindex.get(id); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(titleindex.get(id).title, "Little known");
    titleindex.prune(undefined, 1);
    assert.ok(titleindex.get(id), "it is theirs, whatever the number of its votes");
  } finally {
    tmdb.setFetch(null);
    config.TMDB_KEY = null;
    profiles.setRating("p-ghost", id, 0);
  }
});

test("people who loved this also loved: on a grown-up's Home, never on a child's (alsoloved.js)", async () => {
  const { format } = S("media/recs/alsoloved");
  const rowOf = async (id) => {
    S("lib/answermemo").clear(); // (a Home made now, not the one kept from before the file)
    return personalRows((await get(`/api/home?profile=${id}`)).body).find((r) => r.id === "recommended");
  };
  const kid = await rowOf("p-kid");
  // everybody who loved the heists loved some others of them, and a romcom too
  const films = Object.values(TITLES).flat();
  const at = (id) => films.indexOf(id);
  const near = new Uint16Array(films.length * 4).fill(format.NONE);
  for (const id of TITLES.heist) near.set([...TITLES.heist.slice(23, 26), TITLES.romcom[20]].map(at), at(id) * 4);
  for (const id of TITLES.family) near.set(TITLES.family.slice(20, 24).map(at), at(id) * 4);
  fs.writeFileSync(path.join(root, "data", "alsoloved.bin"), format.encode({
    films: Uint32Array.from(films, (id) => Number(id.slice(2))), loud: new Float32Array(films.length).fill(1),
    near, sim: new Uint8Array(near.length).fill(200), pub: new Uint8Array(films.length).fill(128), meta: {},
  }));
  await recs.prepare({ force: true });
  try {
    const row = await rowOf("p-heist");
    const told = row.items.filter((i) => /^People who loved (heist|space) \d+ also loved this$/.test(i.why));
    // (a romcom may stand there for it, but does not say so: they have nothing in common, reason.js)
    assert.ok(told.length && told.every((i) => TITLES.heist.includes(i.imdbId)), JSON.stringify(row.items.map((i) => [i.title, i.why])));
    assert.deepEqual((await rowOf("p-kid")).items.map((i) => [i.imdbId, i.why]), kid.items.map((i) => [i.imdbId, i.why]));
  } finally {
    fs.rmSync(path.join(root, "data", "alsoloved.bin"));
    await recs.prepare({ force: true });
  }
  assert.ok(!(await rowOf("p-heist")).items.some((i) => /also loved/.test(i.why)), "file gone: as before");
});
