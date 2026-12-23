// X-Ray: one entry per person, the billed names first, and what makes a
// series an anthology.
const test = require("node:test");
const assert = require("node:assert");
const { _internals: x } = require("../src/media/xray");

test("a person appears once; a second character folds into the first; photos fill in", () => {
  const out = x.mergePeople([
    { name: "Jesse Plemons", role: "Robert Daly" },
    { name: "Jesse Plemons", role: "Captain Daly", photo: "p.jpg" },
    { name: "Q36301", role: "Amelia Brand" }, // a Wikidata id with no label is not a name
    { name: "Cristin Milioti" },
  ]);
  assert.deepEqual(out.map((p) => p.name), ["Jesse Plemons", "Cristin Milioti"]);
  assert.equal(out[0].role, "Robert Daly / Captain Daly");
  assert.equal(out[0].photo, "p.jpg");
});

test("top-billed names lead, everyone else keeps their order", () => {
  const out = x.billedFirst([{ name: "C" }, { name: "A" }, { name: "D" }, { name: "B" }], ["A", "B"]);
  assert.deepEqual(out.map((p) => p.name), ["A", "B", "C", "D"]);
});

test("an anthology is a series with (almost) no regular cast", () => {
  assert.equal(x.isAnthology([]), true); // Black Mirror
  assert.equal(x.isAnthology([{ name: "Host" }]), true);
  assert.equal(x.isAnthology(new Array(11).fill({ name: "x" })), false); // Breaking Bad
});

test("crew lines pick jobs by name, once each", () => {
  const crew = [{ name: "Joe Wright", job: "Director" }, { name: "Rashida Jones", job: "Teleplay" }, { name: "Charlie Brooker", job: "Story" }, { name: "Joe Wright", job: "Director" }];
  assert.deepEqual(x.crewLine(crew, ["^director$"]), ["Joe Wright"]);
  assert.deepEqual(x.crewLine(crew, ["writer", "teleplay", "story"]), ["Rashida Jones", "Charlie Brooker"]);
});

test("names in any letters are people of their own, and an accent is not another person", () => {
  const out = x.mergePeople([
    { name: "ליאור אשכנזי", role: "אבא" },
    { name: "שירה האס", role: "אמא" },
    { name: "김선영", role: "Mother" },
    { name: "Penélope Cruz", role: "Raimunda" },
    { name: "Penelope Cruz", photo: "p.jpg" },
  ]);
  assert.deepEqual(out.map((p) => [p.name, p.role, p.photo]), [["ליאור אשכנזי", "אבא", null], ["שירה האס", "אמא", null], ["김선영", "Mother", null], ["Penélope Cruz", "Raimunda", "p.jpg"]]);
  assert.deepEqual(x.billedFirst([{ name: "ליאור אשכנזי" }, { name: "שירה האס" }], ["שירה האס"]).map((p) => p.name), ["שירה האס", "ליאור אשכנזי"]);
});

// ---------- the whole answer, with made-up hosts ----------
const upstream = require("../src/lib/upstream");
const { get } = require("../src/media/xray");
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 23, 20).getTime();
const cast = (names) => names.map((name) => ({ person: { name }, character: { name: `${name}'s role` } }));
let world; // what the hosts say: { cinemeta, lookup, cast, byNumber: {n}, episode: {id} } — a missing one is a server that fails
let asked = [];
const house = (t, now = NOW) => {
  const real = global.fetch;
  t.mock.timers.enable({ apis: ["Date"], now });
  upstream._internals._reset();
  asked = [];
  global.fetch = async (url) => {
    const u = String(url);
    asked.push(u);
    const n = Number((/[?&]number=(\d+)/.exec(u) || [])[1]);
    const id = (/\/episodes\/(\d+)/.exec(u) || [])[1];
    const body = u.includes("cinemeta") ? world.cinemeta : u.includes("lookup/shows") ? world.lookup : u.includes("/cast") ? world.cast : n ? (world.byNumber || {})[n] : id ? (world.episode || {})[id] : undefined;
    return body === undefined ? new Response("no", { status: 500 }) : new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  t.after(() => { global.fetch = real; upstream._internals._reset(); });
  // (a host that failed is left alone for a while, and good answers are kept ten minutes)
  return { later: (ms) => { t.mock.timers.setTime(Date.now() + ms); upstream._internals._reset(); } };
};
const REGULARS = cast(["Ada Lowe", "Ben Ortiz", "Cleo Marsh", "Dan Weiss"]);
const WORDS = { meta: { name: "Night Show", cast: ["Ada Lowe"], imdbRating: "8.1", videos: [1, 2, 3].map((e) => ({ season: 1, episode: e, name: `E${e}`, overview: "What happens.", released: `2020-01-0${e}T00:00:00.000Z` })) } };
const EP = (n, airdate) => ({ id: n * 10, name: `E${n}`, airdate, summary: "What happens." });
const GUESTS = (name) => ({ _embedded: { guestcast: cast([name]), guestcrew: [{ guestCrewType: "Director", person: { name: "Eve Stone" } }] } });
const guests = (r) => r.episode.guests.map((g) => g.name);

test("TVMaze knows the show but not its cast right now: the billed names stand there, it is no anthology", async (t) => {
  house(t);
  world = { cinemeta: WORDS, lookup: { id: 5 } };
  const r = await get({ type: "series", imdbId: "tt7100004" });
  assert.equal(r.anthology, false);
  assert.deepEqual(r.cast.map((p) => p.name), ["Ada Lowe"]);
});
