// Aurora Wrapped's pure rules (public/js/wrappedrules.js): the viewer type
// table, what the hours feel like, which chapters a year has, the sky of
// nights, and the words for a kids profile.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "public/js/wrappedrules.js")).href);

const H = 3600;
// a plain, unremarkable year: nothing past any type's bar
const base = (over = {}) => ({
  since: "2026-01-10T20:00:00.000Z",
  totalSec: 40 * H,
  plays: 40,
  distinctTitles: 6,
  topTitles: [{ name: "A", sec: 9 * H }, { name: "B", sec: 8 * H }, { name: "C", sec: 7 * H }],
  topWeekday: 3,
  byWeekday: [5, 6, 6, 6, 6, 5, 6].map((h) => h * H),
  byHour: Array.from({ length: 24 }, (_, h) => (h >= 18 && h <= 22 ? 8 * H : 0)),
  byDevice: [{ name: "TV", sec: 30 * H }, { name: "Mobile", sec: 10 * H }],
  biggestDay: { day: "2026-03-01", sec: 3 * H },
  bestStreak: 3,
  lateNightSessions: 0,
  latestFinish: null,
  longestSession: { title: "A", watchedSec: 1.5 * H },
  activeDays: 30,
  topGenres: [{ name: "Drama", sec: 20 * H }, { name: "Comedy", sec: 10 * H }],
  started: 2,
  finished: 1,
  nightsFrom: "2026-01-10",
  nights: [[0, 60], [1, 50], [2, 40], [9, 90]],
  streak: { from: "2026-01-10", to: "2026-01-12" },
  ...over,
});

test("a day is said in the language of the sentence around it, and it is that day west of Greenwich too", async () => {
  const { awardsFor, roastsFor } = await load();
  const w = base({ binge: { title: "A", day: "2026-11-03", episodes: 6 }, biggestDay: { day: "2026-11-03", sec: 6 * H } });
  const plain = Date.prototype.toLocaleDateString;
  const tz = process.env.TZ;
  // a browser and a clock set to Hebrew, in New York
  Date.prototype.toLocaleDateString = function (l, o) { return plain.call(this, l && l.length ? l : "he", o); };
  process.env.TZ = "America/New_York";
  try {
    assert.equal(awardsFor(w)[0].line, "6 episodes of “A” on November 3. “Next episode” never stood a chance.");
    assert.equal(awardsFor(w).at(-1).line, "6.0 hours on November 3. The couch filed for overtime.");
    assert.ok(roastsFor(w, "Elia").includes("On November 3 you watched 6.0 hours. The sun called — you let it go to voicemail."));
  } finally {
    Date.prototype.toLocaleDateString = plain;
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test("viewer type: a plain year is The Casual; under three sittings, always The Newcomer", async () => {
  const { viewerType } = await load();
  assert.equal(viewerType(base()).id, "casual");
  assert.equal(viewerType(base({ plays: 2, lateNightSessions: 40 })).id, "newcomer");
  const t = viewerType(base());
  assert.ok(t.name && t.verdict && t.stars.length >= 2 && t.lines.length >= 1 && t.no >= 1);
});

test("viewer type: each rule wins when its stat is the one that stands out", async () => {
  const { viewerType } = await load();
  assert.equal(viewerType(base({ lateNightSessions: 9 })).id, "night-owl");
  assert.equal(viewerType(base({ biggestDay: { day: "2026-03-01", sec: 7 * H } })).id, "marathoner");
  assert.equal(viewerType(base({ topTitles: [{ name: "A", sec: 24 * H }] })).id, "loyalist");
  assert.equal(viewerType(base({ bestStreak: 14 })).id, "creature");
  assert.equal(viewerType(base({ finished: 9, started: 1 })).id, "finisher");
  assert.equal(viewerType(base({ distinctTitles: 30, plays: 40 })).id, "sampler");
  assert.equal(viewerType(base({ topGenres: ["a", "b", "c", "d", "e"].map((n) => ({ name: n, sec: 10 * H })) })).id, "explorer");
  assert.equal(viewerType(base({ byWeekday: [10, 1, 1, 1, 1, 10, 10].map((h) => h * H) })).id, "weekender");
  assert.equal(viewerType(base({ byDevice: [{ name: "Mobile", sec: 35 * H }, { name: "TV", sec: 5 * H }] })).id, "pocket");
});

test("viewer type: the strongest stat wins, a tie goes to the earlier row, and it is the same every time", async () => {
  const { viewerType } = await load();
  // night owl 10/5 = 2.0 against the streak 14/9 = 1.56
  assert.equal(viewerType(base({ lateNightSessions: 10, bestStreak: 14 })).id, "night-owl");
  // streak 27/9 = 3 beats the night owl's 2
  assert.equal(viewerType(base({ lateNightSessions: 10, bestStreak: 27 })).id, "creature");
  // exactly equal (2 and 2): the earlier row, the Night Owl
  assert.equal(viewerType(base({ lateNightSessions: 10, biggestDay: { day: "x", sec: 10 * H } })).id, "night-owl");
  const w = base({ lateNightSessions: 7 });
  assert.deepEqual(viewerType(w), viewerType(w));
  // older servers: no byHour / byWeekday — still a type, never a throw
  const old = base();
  delete old.byHour; delete old.byWeekday; delete old.nights; delete old.streak;
  assert.ok(viewerType(old).id);
});

test("viewer type: a kids profile gets the kind verdict, the same type", async () => {
  const { viewerType } = await load();
  const w = base({ lateNightSessions: 9 });
  const grown = viewerType(w);
  const kid = viewerType(w, { kids: true });
  assert.equal(kid.id, grown.id);
  assert.notEqual(kid.verdict, grown.verdict);
});

test("the hours, felt: the number, its unit, and a comparison that fits the size", async () => {
  const { hoursFelt } = await load();
  assert.deepEqual(hoursFelt(136 * H), { value: "136", unit: "hours", lines: ["That's 5 days and 16 hours, back to back.", "Or flying London to Sydney 6 times — without the jet lag."] });
  assert.equal(hoursFelt(2496 * H).value, "2,496");
  assert.deepEqual(hoursFelt(20 * H).lines, ["Enough to fly London to New York 3 times."]);
  assert.deepEqual(hoursFelt(6 * H), { value: "6.0", unit: "hours", lines: ["About 3 feature-length movies, credits included."] });
  assert.deepEqual(hoursFelt(42 * 60), { value: "42", unit: "minutes", lines: ["One episode and a snack. A gentle start."] });
  assert.equal(hoursFelt(60).unit, "minute");
  assert.equal(hoursFelt(48 * H).lines[0], "That's 2 days, back to back.");
  assert.equal(hoursFelt(71.6 * H).lines[0], "That's 3 days, back to back."); // (not "2 days and 24 hours")
  // rounded up to the next word: an hour is not "60 minutes", ten hours are not "10.0"
  assert.deepEqual(hoursFelt(3590), hoursFelt(H));
  assert.equal(hoursFelt(9.97 * H).value, "10");
});

test("chapters: a full year has them all; a tiny one and an older server's answer skip what they cannot show", async () => {
  const { chaptersFor } = await load();
  const full = base({ topTitles: [1, 2, 3, 4, 5].map((i) => ({ name: `T${i}`, sec: H })) });
  // (30 nights: the loyalty card; no place on the board and no awards: neither chapter)
  assert.deepEqual(chaptersFor(full), ["opening", "hours", "top", "podium", "genres", "night", "streak", "longest", "stamps", "type", "roasts", "finale"]);
  // the place comes right after the hours; two awards make a ceremony
  const rich = { ...full, rank: { rank: 3, of: 9, behindSec: 14 * H, aheadSec: 6 * H }, binge: { title: "T1", day: "2026-03-07", episodes: 6 }, earliest: { h: 6, m: 12, title: "T2" } };
  assert.deepEqual(chaptersFor(rich), ["opening", "hours", "rank", "top", "podium", "genres", "night", "streak", "longest", "stamps", "awards", "type", "roasts", "finale"]);
  // a kids profile: never the board
  assert.ok(!chaptersFor(rich, { kids: true }).includes("rank"));
  assert.ok(chaptersFor(rich, { kids: true }).includes("awards"));
  const tiny = { totalSec: 2520, plays: 1, distinctTitles: 1, topTitles: [{ name: "Arcadia Bay", sec: 2520 }], topGenres: [], bestStreak: 1, longestSession: { title: "Arcadia Bay", watchedSec: 2520 }, byHour: Array(24).fill(0), byWeekday: Array(7).fill(0), nights: [[0, 42]], nightsFrom: "2026-11-09", streak: { from: "2026-11-09", to: "2026-11-09" } };
  assert.deepEqual(chaptersFor(tiny), ["opening", "hours", "top", "type", "roasts", "finale"]);
  const old = base();
  delete old.byHour; delete old.nights; delete old.streak;
  assert.deepEqual(chaptersFor(old), ["opening", "hours", "top", "podium", "genres", "longest", "stamps", "type", "roasts", "finale"]);
});

test("the sky: every night is a star inside the box; the streak's nights rise into a constellation", async () => {
  const { skyLayout, CON_MAX } = await load();
  const w = base();
  for (const wide of [true, false]) {
    const s = skyLayout(w, wide);
    assert.equal(s.stars.length, 4);
    for (const st of s.stars) assert.ok(st.x > 0 && st.x < 1 && st.y > 0 && st.y < 1, JSON.stringify(st));
    assert.deepEqual(s.path, [0, 1, 2]);
    assert.equal(s.con.length, 3);
    assert.deepEqual(s.con.map((c) => c.i), [0, 1, 2]);
    for (const c of s.con) assert.ok(c.x >= 0.1 && c.x <= 0.9 && c.y >= 0.1 && c.y <= 0.9);
    // the constellation runs along the long side
    assert.ok(wide ? s.con[2].x > s.con[0].x : s.con[2].y > s.con[0].y);
    assert.equal(s.brightest, 0); // 60 minutes, the most of the three
  }
  // a very long streak is sampled down, first and last kept
  const nights = Array.from({ length: 100 }, (_, d) => [d, 30 + (d % 7)]);
  const long = skyLayout(base({ nights, nightsFrom: "2026-01-01", streak: { from: "2026-01-01", to: "2026-04-10" } }));
  assert.equal(long.path.length, 100);
  assert.equal(long.con.length, CON_MAX);
  assert.equal(long.con[0].i, 0);
  assert.equal(long.con[CON_MAX - 1].i, 99);
  assert.deepEqual(skyLayout({}), { stars: [], path: [], con: [], brightest: null, weeks: 0 });
});

test("the intervention: roasts for grown-ups, kind words for kids — never a roast to a kids profile", async () => {
  const { roastsFor, kindWordsFor } = await load();
  const w = base({ lateNightSessions: 9, bestStreak: 12, started: 9, finished: 2 });
  const r = roastsFor(w, "Maya");
  assert.ok(r.length >= 1 && r.length <= 4);
  assert.match(r.join(" "), /Commitment issues|3am/);
  const k = kindWordsFor(w, "Pip");
  assert.ok(k.length >= 1 && k.length <= 4);
  for (const line of k) assert.doesNotMatch(line, /Commitment|Bold strategy|relationship|voicemail|not a phase|misses you|overrated/);
  assert.match(roastsFor(base(), "Maya")[0], /Nothing to roast/);
  assert.match(kindWordsFor({ topTitles: [], activeDays: 1, distinctTitles: 1, bestStreak: 1, finished: 0 }, "Pip")[0], /just getting started/);
});

test("small words: the clock, the hour, the prime hour, shares", async () => {
  const { clock, hourLabel, primeHour, weekendShare, genreShares } = await load();
  assert.equal(clock(13260), "3:41");
  assert.equal(clock(59 * 60), "0:59");
  assert.deepEqual([0, 9, 12, 21].map(hourLabel), ["midnight", "9 am", "noon", "9 pm"]);
  assert.equal(primeHour(base()), 18);
  assert.equal(primeHour({}), null);
  assert.ok(Math.abs(weekendShare(base()) - 16 / 40) < 1e-9);
  const g = genreShares(base());
  assert.deepEqual(g.map((x) => Math.round(x.share * 100)), [67, 33]);
});

test("the intervention's lines: the server's pick as sent, else the rules; kids never roasted", async () => {
  const { interventionFor, roastsFor, kindWordsFor } = await load();
  const w = base({ lateNightSessions: 9 });
  assert.deepEqual(interventionFor(w, "Maya"), roastsFor(w, "Maya")); // an older server: no roasts
  const sent = ["B first, as sent.", "A second.", "x".repeat(140), "Four.", "Five is past the layout."];
  assert.deepEqual(interventionFor({ ...w, roasts: sent }, "Maya"), sent.slice(0, 4));
  assert.deepEqual(interventionFor({ ...w, roasts: ["", "  ", null, "Only this."] }, "Maya"), ["Only this."]);
  assert.deepEqual(interventionFor({ ...w, roasts: [] }, "Maya"), roastsFor(w, "Maya"));
  assert.deepEqual(interventionFor({ ...w, roasts: "nope" }, "Maya"), roastsFor(w, "Maya"));
  assert.deepEqual(interventionFor({ ...w, roasts: sent }, "Pip", { kids: true }), kindWordsFor(w, "Pip"));
});

// ---- 2026-12-02: the leaderboard, the awards, the loyalty card ----
test("the place on the board: only this person's own place and distances, in words", async () => {
  const { rankFor, fmtGap } = await load();
  assert.equal(fmtGap(41 * 60), "41 minutes");
  assert.equal(fmtGap(60 * 60), "1 hour");
  assert.equal(fmtGap(1.5 * H), "1.5 hours");
  assert.equal(fmtGap(14 * H), "14 hours");
  assert.equal(fmtGap(1234 * H), "1,234 hours");
  const r = (rank, of, behindSec = null, aheadSec = null) => rankFor(base({ rank: { rank, of, behindSec, aheadSec } }));
  // the top of the house
  assert.match(r(1, 14, null, 30 * H).lines[0], /^Nobody even came close: 30 hours ahead of #2\.$/);
  assert.match(r(1, 14, null, 2 * H).lines[0], /^#2 is 2 hours behind you\./);
  assert.equal(r(1, 2).lines.length, 2, "a field of two: a place, and no distances");
  assert.ok(!/\d+ (hours?|minutes?)/.test(r(1, 2).lines.join(" ")));
  // behind someone
  assert.match(r(3, 14, 41 * 60, 9 * H).lines[0], /^41 minutes behind #2\./);
  assert.match(r(2, 14, 14 * H, 9 * H).lines[0], /^14 hours behind #1\./);
  assert.match(r(4, 14, 5 * H, 40 * 60).lines[1], /^#5 is 40 minutes behind you\./);
  assert.match(r(14, 14, 5 * H).lines[1], /^Last place\./);
  // the flags the reveal and the share card read
  assert.deepEqual([r(1, 14).podium, r(3, 14).podium, r(4, 14).podium], [true, true, false]);
  assert.deepEqual([r(3, 4).flattering, r(4, 16).flattering, r(5, 16).flattering, r(8, 16).flattering], [true, true, false, false]);
  assert.equal(r(14, 14, 5 * H).last, true);
  // never more than two lines, never an exclamation mark (the voice)
  for (const x of [r(1, 14, null, 30 * H), r(2, 3, H), r(7, 14, 3 * H, 9 * H), r(14, 14, H)]) {
    assert.ok(x.lines.length >= 1 && x.lines.length <= 2);
    assert.ok(x.lines.every((l) => !l.includes("!") && l.length <= 100), x.lines.join(" | "));
  }
});

test("the place on the board: none for a kids profile, an older server, or a broken answer", async () => {
  const { rankFor } = await load();
  const ok = { rank: 2, of: 5, behindSec: H, aheadSec: H };
  assert.ok(rankFor(base({ rank: ok })));
  assert.equal(rankFor(base({ rank: ok }), { kids: true }), null);
  assert.equal(rankFor(base()), null);
  for (const bad of [{ rank: 0, of: 5 }, { rank: 6, of: 5 }, { rank: 1, of: 1 }, { rank: "1", of: 5 }, { rank: 1.5, of: 5 }, {}]) assert.equal(rankFor(base({ rank: bad })), null, JSON.stringify(bad));
});

test("the climb: a rung a person while they fit, else ten with mine in its place", async () => {
  const { ladderFor, LADDER_MAX } = await load();
  assert.deepEqual(ladderFor(3, 9), { rungs: 9, mine: 2 });
  assert.deepEqual(ladderFor(1, 2), { rungs: 2, mine: 0 });
  assert.equal(LADDER_MAX, 10);
  assert.deepEqual(ladderFor(1, 40), { rungs: 10, mine: 0 });
  assert.deepEqual(ladderFor(40, 40), { rungs: 10, mine: 9 });
  assert.equal(ladderFor(2, 40).mine, 1, "second is never drawn as first");
  assert.equal(ladderFor(39, 40).mine, 8, "nor the one before last as last");
  assert.equal(ladderFor(20, 40).mine, 4);
});

test("the awards: one true thing each, four at most; kids get the kind ones only", async () => {
  const { awardsFor, timeLabel } = await load();
  assert.equal(timeLabel(6, 12), "6:12 am");
  assert.equal(timeLabel(0, 5), "12:05 am");
  assert.equal(timeLabel(12, 0), "12:00 pm");
  assert.equal(timeLabel(15, 30), "3:30 pm");
  assert.deepEqual(awardsFor(base()), [], "a plain year has none");
  const w = base({
    binge: { title: "Low Orbit", day: "2026-03-07", episodes: 6 },
    abandoned: { title: "The Glass Orchard", watchedSec: 23 * 60, pct: 19 },
    rewatch: { title: "Low Orbit", episode: "S1 E2", times: 3 },
    earliest: { h: 6, m: 12, title: "Paper Lanterns" },
    latestStart: { h: 3, m: 10, title: "Signal Lost" },
    distinctTitles: 25,
  });
  const a = awardsFor(w);
  assert.deepEqual(a.map((x) => x.id), ["binge", "abandoned", "rewatch", "early"]);
  assert.match(a[0].line, /^6 episodes of “Low Orbit” on /);
  assert.match(a[1].line, /“The Glass Orchard” at 19%/);
  assert.match(a[2].line, /^“Low Orbit” S1 E2, 3 times over\./);
  assert.match(a[3].line, /6:12 am/);
  for (const x of a) { assert.ok(x.title && x.icon && x.line.length <= 140, x.line); assert.ok(!x.line.includes("!")); }
  // the thresholds: three episodes is an evening, 8 am is not early, 12:40 am is not late
  assert.deepEqual(awardsFor(base({ binge: { title: "A", day: "2026-03-07", episodes: 3 }, earliest: { h: 8, m: 0, title: "A" }, latestStart: { h: 0, m: 40, title: "A" } })), []);
  assert.deepEqual(awardsFor(base({ latestStart: { h: 3, m: 10, title: "A" }, distinctTitles: 25, finished: 9, started: 2, biggestDay: { day: "2026-03-01", sec: 6 * H } })).map((x) => x.id), ["late", "closer", "buffet", "sofa"]);
  // a very long title is cut, not left to run off the card
  const long = awardsFor(base({ abandoned: { title: "The Unbelievably Long and Winding Chronicles of the Lighthouse Keeper's Third Daughter", watchedSec: 900, pct: 9 } }))[0].line;
  assert.ok(long.includes("…") && long.length < 110, long);
  // kids: no walking out, no small hours, nothing at the child's expense
  const k = awardsFor(w, { kids: true });
  assert.deepEqual(k.map((x) => x.id), ["binge", "rewatch", "early", "buffet"]);
  assert.doesNotMatch(k.map((x) => x.line).join(" "), /never came back|Tomorrow-you|Brave|chance/);
});

test("the loyalty card: a stamp a night, ten to a card", async () => {
  const { stampsFor } = await load();
  assert.equal(stampsFor(base({ activeDays: 2 })), null);
  assert.deepEqual({ ...stampsFor(base({ activeDays: 7 })), lines: 0 }, { nights: 7, full: 0, shown: 7, cards: 0, lines: 0 });
  const s = stampsFor(base({ activeDays: 115 }));
  assert.deepEqual({ ...s, lines: 0 }, { nights: 115, full: 11, shown: 5, cards: 11, lines: 0 });
  assert.equal(s.lines[0], "115 nights. 11 cards filled.");
  assert.match(s.lines[1], /^5 more nights to a full card\./);
  // a year that ends on a full card shows it full, with the others under it
  const f = stampsFor(base({ activeDays: 30 }));
  assert.deepEqual({ ...f, lines: 0 }, { nights: 30, full: 3, shown: 10, cards: 2, lines: 0 });
  assert.match(f.lines[1], /^The tenth stamp gets you nothing\./);
  assert.match(stampsFor(base({ activeDays: 9 })).lines[1], /^1 more night to a full card/);
  assert.equal(stampsFor(base({ activeDays: 30 }), { kids: true }).lines.length, 1);
});

test("a full year has every chapter", async () => {
  const { chaptersFor } = await load();
  const all = chaptersFor(base({ topTitles: [1, 2, 3, 4, 5].map((i) => ({ name: `T${i}`, sec: H })), rank: { rank: 1, of: 3, behindSec: null, aheadSec: H }, binge: { title: "A", day: "2026-03-07", episodes: 5 }, earliest: { h: 5, m: 0, title: "A" } }));
  assert.equal(all.length, 14);
});

test("a length in words: one is one, and an hour is an hour", async () => {
  const { fmtH } = await load();
  assert.deepEqual([60, 125, 59 * 60, 3600, 3700, 5400, 9.97 * H, 40 * H].map(fmtH), ["1 minute", "2 minutes", "59 minutes", "1 hour", "1 hour", "1.5 hours", "10 hours", "40 hours"]);
});
