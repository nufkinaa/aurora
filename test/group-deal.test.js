// "What do we watch tonight?": which titles a room is dealt (routes/group.js), over the
// handlers, with a small library and catalogue of its own. The sessions themselves are in
// grouppick.test.js, the whole thing on a real server in grouppick-server.test.js.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

require("../src/config").ONLINE_METADATA = false;
const profiles = require("../src/profiles");
const scanner = require("../src/media/scanner");
const discover = require("../src/media/discover");
const availability = require("../src/media/availability");
const wellknown = require("../src/media/wellknown");
const recs = require("../src/media/recs");
const gp = require("../src/lib/grouppick");
const groupdealt = require("../src/lib/groupdealt");
const router = require("../src/routes/group");

profiles._internals.store.save = () => {};
profiles._internals.store.data = {
  profiles: [{ id: "dana", name: "Dana" }, { id: "avi", name: "Avi" }, { id: "ben", name: "Ben" }, { id: "noa", name: "Noa", kids: { maxAge: 12 } }],
  state: {}, pending: [], access: {},
};
assert.equal(profiles.kidsOf("noa").maxAge, 12);

const film = (n, extra = {}) => ({ imdbId: `tt${7000000 + n}`, type: "movie", title: `Film ${n}`, year: 2001, poster: `https://img.test/${n}.jpg`, genres: ["Drama"], ...extra });
const rated = (m, age) => discover.noteCertificate({ imdbId: m.imdbId, type: "movie", title: m.title, year: m.year, certificate: String(age), kidsAge: age }, { save: false });
// what there is tonight
const world = ({ library = [], known = [], popular = [], index = null } = {}) => {
  gp._internals.reset();
  groupdealt._internals.db().data.people = {};
  scanner.index.movies = library.map((m) => ({ ...m, id: `lib-${m.imdbId}`, cover: m.poster }));
  wellknown._internals.useStore({ data: { v: 1, at: Date.now(), tried: 0, titles: known.map((m, k) => ({ k, ...m })) }, save() {} });
  discover.trendingCached = () => ({ movies: popular, shows: [] });
  discover.catalogCachedItems = () => [];
  const entries = (index || []).map((m) => ({ id: m.imdbId, v: { themes: null }, rec: { id: m.imdbId, k: "movie", title: m.title, year: m.year, poster: m.poster, g: m.genres, vc: m.votes || 0, va: 8, cert: m.cert } }));
  recs.ready = () => !!index;
  recs._internals.state.entries = new Map(entries.map((e) => [e.id, e]));
  recs._internals.candidatesFor = () => entries;
  recs._internals.modelFor = () => null;
};
const ask = async (who, method, path, body = {}) => {
  const route = `/api/profiles/:id/group${path.replace(/^\/[A-Z0-9]{4}(?=\/|$)/, "/:code")}`;
  const code = (/^\/([A-Z0-9]{4})(?=\/|$)/.exec(path) || [])[1];
  const { stack } = router.stack.find((l) => l.route && l.route.path === route && l.route.methods[method]).route;
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  // (req.kids: routes/api.js says it of every request made as a child)
  await stack[stack.length - 1].handle({ params: { id: who, code }, query: { device: `${who}-1`, ...body }, body: { device: `${who}-1`, ...body }, kids: profiles.kidsOf(who) }, res);
  return { status: res.code, ...res.body };
};
const open = async (who, body = {}) => (await ask(who, "post", "", { settings: { kind: "movie" }, ...body })).session.code;
const titles = (r) => r.session.deck.map((c) => c.title).sort();

test("a child who comes in late: what is over their age leaves the titles added, the deck and the picks", async () => {
  const mild = film(1), rough = film(2), mild2 = film(3);
  world({ library: [mild, rough, mild2] });
  for (const [m, age] of [[mild, 7], [rough, 18], [mild2, 0]]) rated(m, age);
  // while the room gathers
  let code = await open("dana");
  await ask("dana", "post", `/${code}/add`, { title: { imdbId: rough.imdbId } });
  assert.deepEqual((await ask("noa", "post", "/join", { code })).session.added, []);
  assert.deepEqual(titles(await ask("dana", "post", `/${code}/start`)), ["Film 1", "Film 3"]);
  // while it swipes
  world({ library: [mild, rough, mild2] });
  code = await open("dana");
  await ask("avi", "post", "/join", { code });
  const dealt = await ask("dana", "post", `/${code}/start`);
  assert.deepEqual(titles(dealt), ["Film 1", "Film 2", "Film 3"]);
  const key = dealt.session.deck.find((c) => c.title === "Film 2").key;
  await ask("avi", "post", `/${code}/vote`, { key, verdict: "yes" });
  assert.deepEqual(titles(await ask("noa", "post", "/join", { code })), ["Film 1", "Film 3"]);
  // (a web page still holds the card it was dealt: its answer is taken, and the next one comes)
  const late = await ask("dana", "post", `/${code}/vote`, { key, verdict: "yes" });
  assert.deepEqual([late.ok, late.answered, late.of], [true, 0, 2]);
  // at the result
  world({ library: [mild, rough, mild2] });
  code = await open("dana");
  const deck = (await ask("dana", "post", `/${code}/start`)).session.deck;
  for (const c of deck) await ask("dana", "post", `/${code}/vote`, { key: c.key, verdict: c.title === "Film 1" ? "no" : "yes" });
  const there = await ask("dana", "get", `/${code}`);
  assert.deepEqual(there.session.result.picks.map((p) => p.card.title).sort(), ["Film 2", "Film 3"]);
  assert.deepEqual((await ask("noa", "post", "/join", { code })).session.result.picks.map((p) => p.card.title), ["Film 3"]);
});

test("a child who comes in late: what is right for them stays", async () => {
  // the recommender's index has them, each with its rating; nothing else on the server knows one
  world({ index: [film(11, { cert: "7" }), film(12, { cert: "7" }), film(13, { cert: "18" })] });
  const code = await open("dana");
  await ask("avi", "post", "/join", { code });
  assert.equal((await ask("dana", "post", `/${code}/start`)).session.deck.length, 3);
  const there = await ask("noa", "post", "/join", { code });
  assert.deepEqual(titles(there), ["Film 11", "Film 12"]);
  assert.ok(!there.session.deck.some((c) => "certificate" in c), "(the server's own note)");
});

test("a child who was in the room and left: the others are dealt their own titles again", async () => {
  world({ index: [film(11, { cert: "7" }), film(12, { cert: "7" }), film(13, { cert: "18" })] });
  const code = await open("dana");
  await ask("noa", "post", "/join", { code });
  await ask("noa", "post", `/${code}/leave`);
  assert.deepEqual(titles(await ask("dana", "post", `/${code}/start`)), ["Film 11", "Film 12", "Film 13"]);
});

test("a child who comes in at the pick: every screen hears that the pick is another one", async () => {
  const mild = film(1), rough = film(2);
  world({ library: [mild, rough] });
  rated(mild, 7);
  rated(rough, 18);
  const code = await open("dana");
  await ask("avi", "post", "/join", { code });
  const { deck } = (await ask("dana", "post", `/${code}/start`)).session;
  const say = async (who, title, verdict) => ask(who, "post", `/${code}/vote`, { key: deck.find((c) => c.title === title).key, verdict });
  await say("dana", "Film 1", "maybe"); await say("avi", "Film 1", "yes");
  await say("dana", "Film 2", "yes"); await say("avi", "Film 2", "yes");
  const had = (await ask("dana", "get", `/${code}`)).session.result;
  assert.equal(had.picks[had.index].card.title, "Film 2");
  await new Promise((r) => setTimeout(r, 5));
  await ask("noa", "post", "/join", { code });
  const now = (await ask("dana", "get", `/${code}`)).session.result;
  assert.equal(now.picks[now.index].card.title, "Film 1");
  // (the website draws the pick again when its place or its time is another: screens/group.js)
  assert.notDeepEqual([now.index, now.at], [had.index, had.at]);
});

test("searching in a room with a child finds what the child may see, not nothing", async () => {
  const rough = Array.from({ length: 12 }, (_, i) => film(i, { title: `Night ${i}`, votes: 9 }));
  const mild = film(50, { title: "Night at the Museum" });
  world({ library: [...rough, mild] });
  for (const m of rough) rated(m, 18);
  rated(mild, 7);
  const code = await open("dana");
  const found = async () => (await ask("dana", "get", `/${code}/search`, { q: "night" })).results.map((x) => x.title);
  assert.ok((await found()).length >= 5);
  await ask("noa", "post", "/join", { code });
  assert.deepEqual(await found(), ["Night at the Museum"]);
});

test("a film of the library that does not fit the choices does not come back as one from the catalogue", async () => {
  const long = film(1, { duration: 150 * 60 }), short = film(2, { duration: 80 * 60 });
  world({ library: [long, short], known: [film(1), film(2), film(3)] });
  const code = await open("dana", { settings: { kind: "movie", length: "90" } });
  assert.deepEqual(titles(await ask("dana", "post", `/${code}/start`)), ["Film 2", "Film 3"]);
});

test("somebody who comes in while the others swipe is not dealt the same titles another night", async () => {
  world({ library: Array.from({ length: 30 }, (_, i) => film(i)) });
  let code = await open("dana");
  const first = titles(await ask("dana", "post", `/${code}/start`));
  assert.equal(first.length, 20);
  await ask("avi", "post", "/join", { code });
  code = await open("avi");
  await ask("ben", "post", "/join", { code });
  const next = titles(await ask("avi", "post", `/${code}/start`));
  assert.equal(next.length, 10);
  assert.ok(!next.some((t) => first.includes(t)));
});

test("a film still only in cinemas is not dealt, whichever list it is on", async () => {
  const year = new Date().getFullYear();
  const inCinemas = film(1, { year });
  world({ known: [inCinemas, film(2)], popular: [inCinemas, film(3)] });
  const { isReleased } = availability;
  availability.isReleased = (m) => m.imdbId !== inCinemas.imdbId;
  try {
    const code = await open("dana");
    assert.deepEqual(titles(await ask("dana", "post", `/${code}/start`)), ["Film 2", "Film 3"]);
  } finally { availability.isReleased = isReleased; }
});

test("the most famous films count as seen, also when the recommender's index has them", async () => {
  // twenty everybody knows, and thirty others; a deck is twenty cards
  const famous = Array.from({ length: 20 }, (_, i) => film(i, { votes: 2e6 }));
  const others = Array.from({ length: 30 }, (_, i) => film(100 + i, { votes: 2e4 }));
  const dealt = async (index) => {
    world({ known: famous, popular: others, index });
    const code = await open("dana");
    const deck = titles(await ask("dana", "post", `/${code}/start`));
    return deck.filter((t) => famous.some((f) => f.title === t)).length;
  };
  const without = await dealt(null);
  assert.ok(without <= 4, `${without} of 20 without the index`);
  const withIt = await dealt([...famous, ...others]);
  assert.ok(withIt <= 4, `${withIt} of 20 with it`);
});

test("a child's account on the TV that only shows the room counts too", async () => {
  const mild = film(1), rough = film(2);
  world({ library: [mild, rough] });
  rated(mild, 7);
  rated(rough, 18);
  const code = await open("noa", { role: "screen", app: "tv" });
  await ask("dana", "post", "/join", { code });
  assert.deepEqual(titles(await ask("noa", "post", `/${code}/start`)), ["Film 1"]);
});
