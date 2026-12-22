// The pure parts of the games built on the Aurora Play kit
// (public/js/play/): the telling of a vote (Pick together), the deck's depth and pull, what a sitting of Taste says,
// and its constellation.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..");
const load = (f) => import(pathToFileURL(path.join(ROOT, "public/js/play", f)).href);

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
