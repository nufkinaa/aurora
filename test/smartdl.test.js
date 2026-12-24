// Smart downloads: the rules that decide WHICH episode and WHICH source get
// queued, pinned on the pure halves.
const test = require("node:test");
const assert = require("node:assert");

const { nextEpisode, pickSource, farEnough } = require("../src/media/smartdl")._internals;

const META = {
  seasons: [
    { number: 0, episodes: [{ season: 0, episode: 1, released: "2008-01-01" }] },
    { number: 1, episodes: [
      { season: 1, episode: 1, released: "2008-01-20" },
      { season: 1, episode: 2, released: "2008-01-27" },
    ] },
    { number: 2, episodes: [
      { season: 2, episode: 1, released: "2009-03-08" },
      { season: 2, episode: 2, released: "2999-01-01" }, // not aired yet
    ] },
  ],
};

test("it starts three minutes in, a tenth into a short one, a third into the first thing watched of a show", () => {
  assert.equal(farEnough(170, 3000, false), false);
  assert.equal(farEnough(180, 3000, false), true);
  assert.equal(farEnough(70, 660, false), true, "an eleven-minute cartoon");
  assert.equal(farEnough(180, 3000, true), false, "a pilot is a try");
  assert.equal(farEnough(1000, 3000, true), true);
});

test("next episode: same season first, then the next season's first, specials skipped", () => {
  assert.deepEqual(nextEpisode(META, 1, 1).episode, 2);
  assert.equal(nextEpisode(META, 1, 2).season, 2);
  assert.equal(nextEpisode(META, 1, 2).episode, 1);
});

test("next episode: an unaired one is not next, and the finale has none", () => {
  assert.equal(nextEpisode(META, 2, 1), null);
  assert.equal(nextEpisode(META, 2, 2), null);
  assert.equal(nextEpisode({ seasons: [] }, 1, 1), null);
});

test("next episode: one that is only announced has no date, and nobody has it yet", () => {
  const of = (...dates) => ({ seasons: [{ number: 1, episodes: dates.map((released, i) => ({ season: 1, episode: i + 1, released })) }] });
  assert.equal(nextEpisode(of("2008-01-20", null, null), 1, 1), null);
  assert.equal(nextEpisode(of("2008-01-20", null, "2999-01-01"), 1, 1), null);
  assert.equal(nextEpisode(of("2008-01-20", null, "2008-02-03"), 1, 1).episode, 2, "the one after it is out");
  assert.equal(nextEpisode(of(null, null), 1, 1).episode, 2, "a show without any dates");
});

const STREAMS = [
  { infoHash: "a", quality: "2160p", recommended: false },
  { infoHash: "b", quality: "1080p", recommended: true },
  { infoHash: "c", quality: "720p", cam: true },
  { infoHash: "d", quality: "720p", dubbed: true },
  { infoHash: "e", quality: "720p" },
];

test("source: same quality as what is playing when available", () => {
  assert.equal(pickSource(STREAMS, "720p").infoHash, "e"); // not the CAM, not the dub
  assert.equal(pickSource(STREAMS, "2160p").infoHash, "a");
});

test("source: not a copy nobody shares while others do", () => {
  // (the list goes by quality and size first: a small copy without sharers stands above a bigger one with fifty)
  const list = [
    { infoHash: "dead", quality: "1080p", seeders: 0, recommended: true },
    { infoHash: "alive", quality: "1080p", seeders: 50 },
    { infoHash: "dead4k", quality: "2160p", seeders: 0 },
  ];
  assert.equal(pickSource(list, "1080p").infoHash, "alive");
  assert.equal(pickSource(list, "2160p").infoHash, "alive");
  assert.equal(pickSource(list, null).infoHash, "alive");
  assert.equal(pickSource([list[0], list[2]], "1080p").infoHash, "dead", "nobody shares any of them: as before");
  assert.equal(pickSource([list[0], { ...list[1], hardsub: true }], "1080p").infoHash, "dead", "burned-in subtitles stay the last choice");
});

test("source: otherwise the ★ BEST pick, never CAM/dubbed (a pack competes like any source)", () => {
  assert.equal(pickSource(STREAMS, "480p").infoHash, "b");
  assert.equal(pickSource(STREAMS, null).infoHash, "b");
  assert.equal(pickSource([{ infoHash: "x", cam: true }], null), null);
  assert.equal(pickSource([], "1080p"), null);
});
