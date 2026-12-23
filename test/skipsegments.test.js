// The judgement calls of the public-timestamp module: which database answer
// is trusted, which is dropped, and what counts as a plausible segment.
const test = require("node:test");
const assert = require("node:assert");
const { _internals: s } = require("../src/media/skipsegments");

test("the two response shapes normalise to seconds under Aurora's names", () => {
  const a = s.fromSkipDb({ segments: { intro: { start_ms: 61000, end_ms: 91000, match: "exact", confidence: 0.93 }, recap: null, outro: { start_ms: 2760000, end_ms: 2820000, match: "shifted" }, preview: null } });
  assert.deepEqual(a.intro, { start: 61, end: 91, match: "exact", confidence: 0.93 });
  assert.equal(a.credits.start, 2760, "SkipDB's outro is Aurora's credits");
  const b = s.fromTidb({ intro: [{ start_ms: 228650, end_ms: 246025 }], credits: [{ start_ms: 3431000, end_ms: null }] });
  assert.deepEqual(b.intro, { start: 228.7, end: 246 });
  assert.deepEqual(b.credits, { start: 3431, end: null });
});

test("an exact or shifted SkipDB match is used on its own", () => {
  const out = s.merge({ intro: { start: 61, end: 91, match: "exact" } }, {}, 2820);
  assert.deepEqual(out.intro, { start: 61, end: 91 });
  assert.equal(out.source, "skipdb");
});

test("a lone out-of-range answer is dropped — a wrong Skip button is worse than none", () => {
  const out = s.merge({ intro: { start: 229, end: 246, match: "out-of-range", confidence: 0.6 } }, {}, 3480);
  assert.equal(out.intro, null);
  assert.equal(out.source, null);
});

test("two databases agreeing within 5s rescue an uncertain match", () => {
  const out = s.merge(
    { intro: { start: 229.5, end: 246.5, match: "out-of-range", confidence: 0.6 } },
    { intro: { start: 228.7, end: 246 } },
    3480,
  );
  assert.deepEqual(out.intro, { start: 228.7, end: 246 }, "the matched database's numbers are the ones kept");
  assert.equal(out.source, "skipdb+theintrodb");
});

test("TheIntroDB alone is accepted; a low-confidence agnostic SkipDB guess is not", () => {
  assert.deepEqual(s.merge({}, { recap: { start: 0, end: 62 } }, 2700).recap, { start: 0, end: 62 });
  assert.equal(s.merge({ intro: { start: 30, end: 60, match: "agnostic", confidence: 0.4 } }, {}, 0).intro, null);
  assert.deepEqual(s.merge({ intro: { start: 30, end: 60, match: "agnostic", confidence: 0.8 } }, {}, 0).intro, { start: 30, end: 60 });
});

test("plausibility: intros live early and are short, credits live late", () => {
  assert.equal(s.plausible("intro", { start: 60, end: 120 }, 2700), true);
  assert.equal(s.plausible("intro", { start: 60, end: 62 }, 2700), false, "two seconds is not an intro");
  assert.equal(s.plausible("intro", { start: 2000, end: 2060 }, 2700), false, "not in the second half");
  assert.equal(s.plausible("intro", { start: 60, end: 900 }, 2700), false, "fourteen minutes is not an intro");
  assert.equal(s.plausible("credits", { start: 2600, end: null }, 2700), true);
  assert.equal(s.plausible("credits", { start: 600, end: null }, 2700), false);
  assert.equal(s.plausible("recap", { start: 0, end: 75 }, 2700), true);
});

test("credits in the middle of the film are nobody's answer, a trusted database's neither", () => {
  // two episodes in one file, the database has the first one's credits
  const db = s.merge({}, { intro: { start: 30, end: 90 }, credits: { start: 2550, end: null } }, 5300);
  assert.equal(db.credits, null);
  const trust = { "theintrodb:credits": { n: 4, ok: 4, eps: [] }, "theintrodb:intro": { n: 4, ok: 4, eps: [] } };
  const I = require("../src/media/introdetect")._internals;
  assert.equal(I.chooseCredits({ db }, trust), null);
  assert.equal(I.chooseIntro({ db }, trust).start, 30);
});

test("a re-ask one database missed keeps what it said last time", () => {
  const old = { intro: { start: 60, end: 90 }, recap: { start: 0, end: 40 }, credits: null, preview: null, source: "theintrodb" };
  const fresh = { intro: { start: 61, end: 91 }, recap: null, credits: { start: 2600, end: null }, preview: null, source: "skipdb" };
  const out = s.keepKnown(fresh, old);
  assert.deepEqual(out.intro, { start: 61, end: 91 }, "the new answer wins where it has one");
  assert.deepEqual(out.recap, { start: 0, end: 40 }, "the missed recap is kept");
  assert.deepEqual(out.credits, { start: 2600, end: null });
  assert.equal(out.source, "skipdb+theintrodb");
  assert.deepEqual(s.keepKnown(fresh, undefined), fresh, "nothing old, nothing to keep");
});

test("a recap two databases agreed on stays agreed on a day one of them is down", () => {
  const said = [{ recap: { start: 0, end: 40, match: "exact" } }, { recap: { start: 2, end: 41 } }];
  const both = s.merge(said[0], said[1], 2700);
  assert.equal(both.agreed.recap, true);
  const alone = s.merge(said[0], {}, 2700);
  assert.equal(alone.agreed, undefined);
  assert.equal(s.keepKnown(alone, both, ["theintrodb"]).agreed.recap, true, "or its Skip recap is gone for the day");
  // it answered, and no longer says so; or it said another place
  assert.equal(s.keepKnown(alone, both, []).agreed, undefined);
  assert.equal(s.keepKnown(alone, s.merge({}, { recap: { start: 60, end: 90 } }, 2700), ["theintrodb"]).agreed, undefined);
});

test("an answer is fresh for less than a day, so the daily round always re-asks it", () => {
  assert.ok(s.FRESH_MS < 24 * 3600 * 1000);
  assert.ok(s.FRESH_MS >= 12 * 3600 * 1000, "but not so short that every play re-asks");
});

test("cache keys separate cuts of different length, not jitter of a few seconds", () => {
  assert.equal(s.keyFor("tt1", 1, 2, 2700), s.keyFor("tt1", 1, 2, 2705));
  assert.notEqual(s.keyFor("tt1", 1, 2, 2700), s.keyFor("tt1", 1, 2, 2790));
});

test("a library episode's answer stays on its own record: thousands of them do not push the streamed ones out of the cache", async (t) => {
  const { lookup, cached } = require("../src/media/skipsegments");
  const config = require("../src/config");
  const was = config.SKIP_DATABASES;
  config.SKIP_DATABASES = true;
  t.after(() => { config.SKIP_DATABASES = was; });
  let down = false;
  t.mock.method(require("../src/lib/upstream"), "fetch", async (url) => {
    const tidb = /theintrodb/i.test(url);
    if (down && tidb) throw new Error("down");
    return { ok: true, status: 200, json: async () => (tidb ? { intro: [{ start_ms: 60000, end_ms: 90000 }] } : null) };
  });
  const q = { imdbId: "tt7654321", season: 1, episode: 3, duration: 2700 };
  const first = await lookup(q, { force: true, library: true });
  assert.deepEqual(first.intro, { start: 60, end: 90 }, JSON.stringify(first));
  assert.equal(cached(q), undefined, "nothing of it is kept here");
  // one database down on another day: what it said is taken from the record
  down = true;
  const second = await lookup(q, { force: true, library: true, known: first });
  assert.deepEqual(second.intro, { start: 60, end: 90 });
  assert.deepEqual(second.each, first.each, "and that it was the one who said it");
  // a streamed episode's is kept here, as before
  down = false;
  await lookup(q);
  assert.deepEqual(cached(q).intro, { start: 60, end: 90 });
});
