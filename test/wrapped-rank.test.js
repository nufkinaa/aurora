// Aurora Wrapped's leaderboard (src/lib/wrappedrank.js rankOf, telemetry's
// cached secondsOf): one person's own place among the people on the server,
// and distances — never a name, never another person's hours.
const test = require("node:test");
const assert = require("node:assert/strict");

const { rankOf, MIN_SEC } = require("../src/lib/wrappedrank");
const telemetry = require("../src/telemetry");
const js = require("../src/lib/jsonstore");

const H = 3600;
const rows = (o) => Object.entries(o).map(([id, h]) => ({ id, sec: Math.round(h * H) }));

test("the place: most hours first, with the distance to the neighbours", () => {
  const f = rows({ a: 150, b: 136, c: 130, d: 90, e: 12 });
  assert.deepEqual(rankOf("a", f), { rank: 1, of: 5, behindSec: null, aheadSec: 14 * H });
  assert.deepEqual(rankOf("b", f), { rank: 2, of: 5, behindSec: 14 * H, aheadSec: 6 * H });
  assert.deepEqual(rankOf("e", f), { rank: 5, of: 5, behindSec: 78 * H, aheadSec: null });
});

test("the field: under an hour is not in it — not as a rival, and not as the person asking", () => {
  const f = rows({ a: 10, b: 5, c: 3, tiny: 0.9, none: 0 });
  assert.equal(MIN_SEC, 3600);
  assert.equal(rankOf("a", f).of, 3);
  assert.equal(rankOf("c", f).aheadSec, null, "the last of the field: the person under an hour is not a neighbour");
  assert.equal(rankOf("tiny", f), null);
  assert.equal(rankOf("nobody", f), null);
  assert.equal(rankOf("a", []), null);
});

test("alone in the field there is no place; with two there is a place and no distances", () => {
  assert.equal(rankOf("a", rows({ a: 10, tiny: 0.2 })), null);
  assert.deepEqual(rankOf("a", rows({ a: 10, b: 4 })), { rank: 1, of: 2, behindSec: null, aheadSec: null });
  assert.deepEqual(rankOf("b", rows({ a: 10, b: 4 })), { rank: 2, of: 2, behindSec: null, aheadSec: null });
});

test("equal hours share a place; the distances are to the nearest who differ", () => {
  const f = rows({ a: 20, b: 10, c: 10, d: 4 });
  assert.deepEqual(rankOf("b", f), { rank: 2, of: 4, behindSec: 10 * H, aheadSec: 6 * H });
  assert.deepEqual(rankOf("c", f), { rank: 2, of: 4, behindSec: 10 * H, aheadSec: 6 * H });
  assert.equal(rankOf("d", f).rank, 4);
});

test("what leaves is four numbers: nothing of anyone else", () => {
  const r = rankOf("b", rows({ a: 150, b: 136, c: 130 }));
  assert.deepEqual(Object.keys(r).sort(), ["aheadSec", "behindSec", "of", "rank"]);
});

// ---- the cached board ----
const kept = [];
test.before(() => { kept.push(...telemetry.sessions.data.splice(0)); });
test.after(() => { telemetry.sessions.data.length = 0; telemetry.sessions.data.push(...kept); telemetry._internals.boardReset(); js.flushAll(); });
const S = (profile, min) => ({ id: Math.random().toString(16).slice(2), profile, content: "A", startedAt: new Date(telemetry.wrapYear(), 4, 1, 20).toISOString(), watchedSec: min * 60, device: { device: "TV" } });

const only = (...rows) => { telemetry.sessions.data.length = 0; telemetry.sessions.data.push(...rows); telemetry._internals.boardReset(); };
const has = (person) => [telemetry.secondsOf(person) / 60, (telemetry.wrappedFor(person).totalSec || 0) / 60];

test("a person's hours: the same on the board (You, the household's places) and in their own Wrapped", () => {
  only(S("Wren", 60), S("Wren", 30), S("Dana", 200), { ...S("Dana", 0) }, { ...S("", 50), profile: null });
  assert.deepEqual(has({ id: "w1", name: "Wren" }), [90, 90]);
  assert.deepEqual(has({ id: "d1", name: "Dana" }), [200, 200]);
  assert.deepEqual(has({ id: "n1", name: "Nobody" }), [0, 0]);
  assert.deepEqual(has({}), [0, 0], "a row that kept nobody is nobody's");
});

test("the board is held: a request does not walk the sessions again (and is fresh after its time)", () => {
  only(S("Wren", 60));
  const t0 = 1_000_000;
  const wren = { id: "w1", name: "Wren" };
  assert.equal(telemetry.secondsOf(wren, t0), 3600);
  telemetry.sessions.data.push(S("Wren", 60));
  assert.equal(telemetry.secondsOf(wren, t0 + 60_000), 3600, "the same within its time");
  assert.equal(telemetry.secondsOf(wren, t0 + telemetry._internals.BOARD_MS + 1), 7200);
});

test("hours follow a person through a new name, and are nobody else's of the same name", () => {
  const of = (row, profileId) => ({ ...row, profileId });
  only(of(S("Robin", 30), "w1"), of(S("Wren", 60), "w1"), of(S("Robin", 200), "r9"));
  assert.deepEqual(has({ id: "w1", name: "Robin" }), [90, 90]);
  assert.deepEqual(has({ id: "r9", name: "Robin" }), [200, 200]);
  assert.deepEqual(has({ id: "x2", name: "Wren" }), [0, 0], "somebody new who takes the old name starts at nothing");
  assert.deepEqual(has({ id: "x3", name: "w1" }), [0, 0], "a name that looks like an id is a name");
});

