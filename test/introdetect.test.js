// Intro/credits detection around the comparison itself (test/introprint.test.js):
// chapters, the cut to black, what is due and what is kept on file.
const test = require("node:test");
const assert = require("node:assert");

const { fromChapters } = require("../src/media/introdetect")._internals;

test("chapters named Intro / Credits are taken as the answer", () => {
  const ch = [
    { start: 0, end: 12, title: "Recap" },
    { start: 12, end: 92, title: "Opening" },
    { start: 92, end: 2500, title: "Episode" },
    { start: 2500, end: 2620, title: "End Credits" },
  ];
  assert.deepEqual(fromChapters(ch, 2620), { intro: { start: 12, end: 92 }, credits: { start: 2500 } });
  assert.deepEqual(fromChapters([{ start: 0, end: 100, title: "Chapter 1" }], 2620), { intro: null, credits: null });
  // a release that names both: "Intro" is the scene before the titles (anime), and an
  // opening scene is no titles at all
  const intro = (...titles) => (fromChapters(titles.map((title, i) => ({ start: i * 90, end: i * 90 + 90, title })), 1440).intro || {}).start;
  assert.equal(intro("Intro", "OP", "Part A", "Part B", "ED"), 90);
  assert.equal(intro("Intro", "Opening", "Part A"), 90);
  assert.equal(intro("Cold Opening", "Intro", "Part A"), 90);
  assert.equal(intro("Opening", "Part A"), 0);
  assert.equal(intro("Opening Scene", "Part A"), undefined);
});

test("coverage: counts every library episode (a season of one is compared with the show's others now), and what the store says about them", () => {
  const scanner = require("../src/media/scanner");
  const introdetect = require("../src/media/introdetect");
  const saved = scanner.index.shows;
  scanner.index.shows = [
    { id: "s1", seasons: [
      { episodes: [{ id: "e1" }, { id: "e2" }, { id: "e3" }] },
      { episodes: [{ id: "lonely" }] }, // a single-episode season: analysed too since analysis 3
    ] },
  ];
  try {
    const c = introdetect.coverage();
    assert.equal(c.episodes, 4);
    assert.equal(c.analyzed, 0);
    assert.equal(c.intro, 0);
    assert.equal(c.credits, 0);
  } finally {
    scanner.index.shows = saved;
  }
});

// ---------- credits start: the picture's last word ----------
{
  const { parseBlackdetect, snapToBlack } = require("../src/media/introdetect")._internals;
  test("blackdetect lines parse, and the credits snap LATER onto the cut to black", () => {
    const log = "[blackdetect @ 0x1] black_start:13.4 black_end:14.2 black_duration:0.8\n[blackdetect @ 0x1] black_start:20 black_end:33.9 black_duration:13.9\n";
    const segs = parseBlackdetect(log);
    assert.deepEqual(segs, [{ start: 13.4, end: 14.2 }, { start: 20, end: 33.9 }]);
    assert.equal(snapToBlack(segs, 2), 13.4, "audio said 2s into the window; the picture goes dark at 13.4");
    assert.equal(snapToBlack(segs, 13.6), null, "already in black: the audio was right");
    assert.equal(snapToBlack([{ start: 60, end: 70 }], 2), null, "a black a minute later is not this episode's credits");
    assert.equal(snapToBlack([], 2), null, "credits over the picture: no opinion");
  });
}

// ---------- the pass: what is due, "nothing to say" on file, one stat per file ----------
{
  const { analysisDue, noneRecord, NONE_RETRY_MS, ANALYSIS_V: V, mtimeOf, mtimeMemoFor } = require("../src/media/introdetect")._internals;
  const NOW = 1_800_000_000_000;

  test("due: never analysed, a changed file, an older analysis — exactly as before", () => {
    assert.equal(analysisDue(undefined, 5, NOW), true);
    assert.equal(analysisDue({ mtime: 4, v: V, intro: null, credits: null, source: "audio" }, 5, NOW), true, "the file changed");
    assert.equal(analysisDue({ mtime: 5, v: V - 1, intro: { start: 1, end: 2 } }, 5, NOW), true, "an older analysis version");
    assert.equal(analysisDue({ mtime: 5, intro: null, credits: null, source: null, db: {} }, 5, NOW), true, "a record the databases made (no v)");
    assert.equal(analysisDue({ mtime: 5, v: V, intro: { start: 1, end: 2 }, source: "audio", at: 0 }, 5, NOW), false);
    assert.equal(analysisDue({ mtime: 5, v: V, intro: null, credits: null, source: "audio", at: 0 }, 5, NOW), false, "analysed, found nothing: settled as before");
  });

  test("an episode the analysis could say nothing about is on file as such, and tried again after a week", () => {
    const rec = noneRecord(undefined, 5, NOW);
    assert.deepEqual(rec, { mtime: 5, at: NOW, v: V, intro: null, credits: null, source: null, none: true });
    assert.equal(analysisDue(rec, 5, NOW + 60000), false, "not decoded again after the next scan");
    assert.equal(analysisDue(rec, 5, NOW + NONE_RETRY_MS - 1), false);
    assert.equal(analysisDue(rec, 5, NOW + NONE_RETRY_MS + 1), true, "a decode can fail for a passing reason");
    assert.equal(analysisDue(rec, 6, NOW + 60000), true, "or at once when the file changes");
    // what the databases said about it rides along
    const db = { at: 1, intro: { start: 3, end: 9 }, source: "skipdb" };
    assert.deepEqual(noneRecord({ mtime: 5, at: 1, intro: null, credits: null, source: null, db }, 5, NOW).db, db);
    assert.equal(noneRecord({ mtime: 4, at: 1, intro: null, credits: null, source: null, db }, 5, NOW).db, undefined, "…unless it was about another file");
  });

  test("an answer already on file for this file is never replaced by 'nothing'", () => {
    assert.equal(noneRecord({ mtime: 5, v: V - 1, intro: { start: 10, end: 40 }, credits: null, source: "audio" }, 5, NOW), null);
    assert.equal(noneRecord({ mtime: 5, v: V - 1, intro: null, credits: { start: 1200 }, source: "chapters" }, 5, NOW), null);
    assert.notEqual(noneRecord({ mtime: 4, v: V, intro: { start: 10, end: 40 }, source: "audio" }, 5, NOW), null, "a changed file starts over");
  });

  test("the player's answer for such a record is the empty one it always got", () => {
    const introdetect = require("../src/media/introdetect");
    const empty = introdetect.get("no-such-episode-id");
    assert.deepEqual([empty.intro, empty.credits, empty.recap, empty.preview, empty.source], [null, null, null, null, null]);
  });

  test("inside a run a file's date is read from the disk once; outside, every time", () => {
    const fs = require("fs");
    const real = fs.statSync;
    let stats = 0;
    fs.statSync = function (...a) { stats++; return real.apply(this, a); };
    try {
      const here = __filename;
      const direct = mtimeOf(here);
      mtimeOf(here);
      assert.equal(stats, 2, "no memo outside a run");
      stats = 0;
      mtimeMemoFor(() => {
        assert.equal(mtimeOf(here), direct);
        assert.equal(mtimeOf(here), direct);
        assert.equal(mtimeOf("no/such/file.mkv"), 0);
        assert.equal(mtimeOf("no/such/file.mkv"), 0);
      });
      assert.equal(stats, 2, "one read per file, missing files included");
      stats = 0;
      mtimeOf(here);
      assert.equal(stats, 1, "and nothing is remembered once the run is over");
    } finally { fs.statSync = real; }
  });
}
