// Aurora Wrapped's leaderboard (src/lib/wrappedrank.js rankOf, telemetry's
// cached hoursBoard): one person's own place among the people on the server,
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
const S = (profile, min) => ({ id: Math.random().toString(16).slice(2), profile, content: "A", startedAt: new Date(2026, 4, 1, 20).toISOString(), watchedSec: min * 60, device: { device: "TV" } });

test("the board: seconds per profile name, the same as each person's own Wrapped total", () => {
  telemetry.sessions.data.length = 0;
  telemetry.sessions.data.push(S("Wren", 60), S("Wren", 30), S("Dana", 200), { ...S("Dana", 0) }, { ...S("", 50), profile: null });
  telemetry._internals.boardReset();
  const b = telemetry.hoursBoard();
  assert.equal(b.get("Wren"), 90 * 60);
  assert.equal(b.get("Dana"), 200 * 60);
  assert.equal(b.size, 2);
  assert.equal(b.get("Wren"), telemetry.wrappedFor("Wren").totalSec);
});

test("a new name keeps the year: a session is the person's by their id, by the name only where it has no id", () => {
  telemetry.sessions.data.length = 0;
  telemetry.sessions.data.push(
    { ...S("Wren", 60), profileId: "w1" }, // before she changed her name
    { ...S("Birdie", 30), profileId: "w1" },
    { ...S("Wren", 200), profileId: "d1" }, // somebody else who took the old name since
    S("Birdie", 5), // from before ids were kept
  );
  telemetry._internals.boardReset();
  const wren = { id: "w1", name: "Birdie" };
  assert.equal(telemetry.wrappedFor(wren).totalSec, 95 * 60);
  assert.equal(telemetry.hoursOf(wren), 95 * 60, "the place on the board says the same hours");
  assert.equal(telemetry.wrappedFor({ id: "d1", name: "Wren" }).totalSec, 200 * 60);
  assert.equal(telemetry.hoursOf({ id: "d1", name: "Wren" }), 200 * 60);
  assert.deepEqual(telemetry.wrappedFor({ id: "n1", name: "Nobody" }), { empty: true });
});

test("the board is held: a request does not walk the sessions again (and is fresh after its time)", () => {
  telemetry.sessions.data.length = 0;
  telemetry.sessions.data.push(S("Wren", 60));
  telemetry._internals.boardReset();
  const t0 = 1_000_000;
  const first = telemetry.hoursBoard(t0);
  telemetry.sessions.data.push(S("Wren", 60));
  assert.equal(telemetry.hoursBoard(t0 + 60_000), first, "the same object within its time");
  assert.equal(telemetry.hoursBoard(t0 + 60_000).get("Wren"), 3600);
  assert.equal(telemetry.hoursBoard(t0 + telemetry._internals.BOARD_MS + 1).get("Wren"), 7200);
});
