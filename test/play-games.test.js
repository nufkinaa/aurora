// The pure parts of the three games built on the Aurora Play kit
// (public/js/play/): the draw's reel (Pick for me), the telling of a vote
// (Pick together), the deck's depth and pull, what a sitting of Taste says,
// and its constellation.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..");
const load = (f) => import(pathToFileURL(path.join(ROOT, "public/js/play", f)).href);

// ---------------------------------------------------------------- the reel
test("reel: the landing strip goes round the picks in their order and stops on the winner", async () => {
  const { landingStrip } = await load("reel.js");
  assert.deepEqual(landingStrip(6, 0, 9), [4, 5, 0, 1, 2, 3, 4, 5, 0]);
  assert.deepEqual(landingStrip(3, 2, 5), [1, 2, 0, 1, 2]);
  assert.deepEqual(landingStrip(2, 1, 4), [0, 1, 0, 1]);
  // one pick: nothing to pass on the way
  assert.deepEqual(landingStrip(1, 0, 9), [0]);
  assert.deepEqual(landingStrip(0, 0, 9), []);
  // a winner past the end counts round; a strip is never shorter than two
  assert.deepEqual(landingStrip(3, 4, 1), [0, 1]);
  for (const n of [2, 3, 6, 10]) {
    const s = landingStrip(n, n - 1);
    assert.equal(s.length, 9);
    assert.equal(s.at(-1), n - 1);
    for (let k = 1; k < s.length; k++) assert.equal(s[k], (s[k - 1] + 1) % n, "each cell is the next pick");
  }
});

test("reel: fast, then slowing, a hair past the payline and back onto it", async () => {
  const { reelPos, cellAt, stripShift, LAND_MS, RESPIN_MS, HOLD_MS } = await load("reel.js");
  assert.equal(reelPos(0, 8), 0);
  assert.equal(reelPos(1, 8), 8);
  assert.equal(reelPos(2, 8), 8);
  assert.equal(reelPos(-1, 8), 0);
  assert.equal(reelPos(0.5, 0), 0);
  // the first half covers most of the way (it slows)
  assert.ok(reelPos(0.5, 8) > 8 * 0.8);
  // it never runs backwards before the end of the run-in
  let prev = -1;
  for (let t = 0; t <= 0.68; t += 0.02) {
    const p = reelPos(t, 8);
    assert.ok(p >= prev, `forward at ${t}`);
    prev = p;
  }
  // it goes past the cell near the end — by less than a tenth of a cell — and comes back
  let most = 0;
  for (let t = 0.68; t < 1; t += 0.005) most = Math.max(most, reelPos(t, 8));
  assert.ok(most > 8 && most < 8.1, String(most));
  // the cell at the payline: the nearest one, so the last tick is the winner's
  assert.equal(cellAt(7.49), 7);
  assert.equal(cellAt(7.5), 8);
  assert.equal(cellAt(most), 8);
  assert.equal(cellAt(-3), 0);
  // the strip moves up by whole cells of its own height
  assert.equal(stripShift(0, 9), -0);
  assert.equal(stripShift(3, 9), -(3 / 9) * 100);
  assert.equal(stripShift(8, 9), -(8 / 9) * 100);
  assert.equal(stripShift(1, 0), -100);
  // the suspense is short: under two seconds to land, under one for another
  assert.ok(LAND_MS <= 2000 && RESPIN_MS < 1000 && HOLD_MS < 400);
});

// ---------------------------------------------------------------- the vote
test("tally: a star for every yes, then the maybes, then everyone else", async () => {
  const { tallyOf, MAX_MARKS } = await load("tally.js");
  assert.deepEqual(tallyOf({ yes: 2, maybe: 1, no: 1, missing: 0, of: 4 }), ["yes", "yes", "maybe", "no"]);
  assert.deepEqual(tallyOf({ yes: 2, maybe: 0, no: 0, missing: 0, of: 2 }), ["yes", "yes"]);
  // someone who gave no answer counts with the noes
  assert.deepEqual(tallyOf({ yes: 1, maybe: 0, no: 0, missing: 2, of: 3 }), ["yes", "no", "no"]);
  // numbers that do not add up never draw fewer marks than votes
  assert.deepEqual(tallyOf({ yes: 3, maybe: 1, of: 2 }), ["yes", "yes", "yes", "maybe"]);
  // nothing to draw
  assert.deepEqual(tallyOf(null), []);
  assert.deepEqual(tallyOf({}), []);
  assert.deepEqual(tallyOf({ yes: "x", of: 0 }), []);
  // a room too big for a row of stars
  assert.equal(tallyOf({ yes: MAX_MARKS, of: MAX_MARKS }).length, MAX_MARKS);
  assert.deepEqual(tallyOf({ yes: 7, maybe: 3, of: MAX_MARKS + 1 }), []);
});

test("tie: only when the first two got the same votes and it was not 'everyone said yes'", async () => {
  const { isTie } = await load("tally.js");
  const pick = (yes, maybe, no, extra = {}) => ({ yes, maybe, no, missing: 0, of: yes + maybe + no, ...extra });
  assert.equal(isTie({ picks: [pick(1, 1, 0), pick(1, 1, 0)] }), true);
  assert.equal(isTie({ picks: [pick(1, 1, 0), pick(1, 1, 0), pick(0, 1, 1)] }), true);
  // a clear first
  assert.equal(isTie({ picks: [pick(2, 0, 0), pick(1, 1, 0)] }), false);
  assert.equal(isTie({ picks: [pick(1, 1, 0), pick(1, 0, 1)] }), false);
  // everyone said yes to both: a win, not a draw
  assert.equal(isTie({ picks: [pick(2, 0, 0, { everyone: true }), pick(2, 0, 0, { everyone: true })] }), false);
  // one pick, none, nothing
  assert.equal(isTie({ picks: [pick(1, 1, 0)] }), false);
  assert.equal(isTie({ picks: [] }), false);
  assert.equal(isTie({}), false);
  assert.equal(isTie(null), false);
  assert.equal(isTie({ picks: [pick(1, 1, 0), null] }), false);
});

// ---------------------------------------------------------------- the deck

// ---------------------------------------------------------------- Taste's remark
test("taste: this sitting's answers -> the genres loved, the ones refused, the counts", async () => {
  const { readTaste } = await load("tasteread.js");
  const r = readTaste([
    { verdict: "love", genres: ["Sci-Fi", "Thriller"] },
    { verdict: "love", genres: ["Sci-Fi", "Sci-Fi"] }, // a genre said twice counts once
    { verdict: "love", genres: ["Comedy"] },
    { verdict: "nope", genres: ["Comedy", "Horror"] },
    { verdict: "nope", genres: ["Horror"] },
    { verdict: "nope", genres: ["Thriller", "Western"] },
    { verdict: "skip", genres: ["Sci-Fi"] },
    { verdict: "what", genres: ["Sci-Fi"] },
    null,
  ]);
  assert.equal(r.love, 3);
  assert.equal(r.nope, 3);
  assert.equal(r.skip, 1);
  // loved more often than refused, most loved first (Comedy and Thriller: one each way -> not there)
  assert.deepEqual(r.liked, [{ genre: "Sci-Fi", n: 2 }]);
  assert.deepEqual(r.top, { genre: "Sci-Fi", n: 2 });
  // refused twice or more and never loved
  assert.deepEqual(r.less, [{ genre: "Horror", n: 2 }]);
  const none = readTaste([]);
  assert.deepEqual(none, { love: 0, nope: 0, skip: 0, liked: [], less: [], top: null });
  assert.deepEqual(readTaste(null), none);
  // the same count: by name, so the order never jumps about
  assert.deepEqual(readTaste([{ verdict: "love", genres: ["Music", "Crime"] }]).liked.map((g) => g.genre), ["Crime", "Music"]);
});

test("taste: what it says at a milestone depends on the answers so far", async () => {
  const { milestone } = await load("tasteread.js");
  assert.equal(milestone(1, { love: 2 }), "First stars are lit");
  assert.equal(milestone(1, { love: 0, nope: 6 }), "Tough crowd — keep going");
  assert.equal(milestone(2, { love: 4, top: { genre: "Sci-Fi", n: 2 } }), "A pattern is showing: Sci-Fi");
  assert.equal(milestone(2, { love: 1, top: { genre: "Sci-Fi", n: 1 } }), "Halfway there");
  assert.equal(milestone(3, { love: 1, nope: 9, top: { genre: "Sci-Fi", n: 3 } }), "Picky. Aurora likes that.");
  assert.equal(milestone(3, { love: 6, nope: 4, top: { genre: "Crime", n: 3 } }), "You keep loving Crime");
  assert.equal(milestone(3, { love: 2, nope: 2, top: { genre: "Crime", n: 1 } }), "Almost there");
  // the fourth is the reward itself: no words here
  assert.equal(milestone(4, { love: 9 }), "");
  assert.equal(milestone(1, null), "Tough crowd — keep going");
  // every line is short enough for one line over the card on a small phone
  for (const k of [1, 2, 3]) for (const r of [{ love: 0 }, { love: 9, nope: 0, top: { genre: "Science Fiction", n: 5 } }, { love: 0, nope: 9 }]) {
    assert.ok(milestone(k, r).length <= 40, milestone(k, r));
  }
});
