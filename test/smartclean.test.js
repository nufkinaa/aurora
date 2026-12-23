// Smart cleanup: every rule that decides whether a smart-downloaded episode
// may leave the disk, pinned on the pure decide(), then one run on a real
// (temporary) disk.
const test = require("node:test");
const assert = require("node:assert");

const { decide, before, apart } = require("../src/media/smartclean")._internals;

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-22T20:00:00Z");
const ALICE = { id: "p-alice", name: "Alice", prefs: {} };
const job = (over = {}) => ({ smart: true, status: "done", destPath: "D:/Shows/Show/Season 1/Show S01E03.mkv", profile: "p-alice", imdbId: "tt0903747", season: 1, episode: 3, ...over });
const seen = (season, episode, daysAgo, over = {}) => ({ season, episode, position: 2650, finished: true, updatedAt: NOW - daysAgo * DAY, ...over });
const partway = (season, episode, daysAgo, position = 900) => seen(season, episode, daysAgo, { position, finished: false });
// Alice finished S1 E3 three days ago and is well into E4.
const base = (over = {}) => ({ job: job(), requester: ALICE, mine: [seen(1, 3, 3), partway(1, 4, 0)], others: [], now: NOW, ...over });
const why = (over) => decide(base(over)).why;

test("finished it days ago and went on: it goes", () => {
  assert.deepEqual(decide(base()), { clean: true, why: "watched and moved on" });
});

test("never right after: two days of grace, half a day when the disk is nearly full", () => {
  const fresh = [seen(1, 3, 1.5), partway(1, 4, 0)];
  assert.equal(why({ mine: fresh }), "finished a short while ago");
  assert.equal(decide(base({ mine: fresh, tight: true })).clean, true);
  assert.equal(why({ mine: [seen(1, 3, 0.2), partway(1, 4, 0)], tight: true }), "finished a short while ago");
});

test("a show's first episode never goes by itself: the next person begins with it", () => {
  const first = { job: job({ episode: 1 }), mine: [seen(1, 1, 90), seen(1, 2, 80)] };
  assert.equal(why(first), "the show's first episode");
  assert.equal(why({ ...first, tight: true }), "the show's first episode", "also when the disk is nearly full");
  assert.equal(why({ firstShare: true }), "the show's first episode", "two episodes in one file");
  const pilot = [{ season: 1, episode: 0 }, { season: 1, episode: 1 }];
  assert.equal(why({ ...first, job: job({ episode: 0 }), order: pilot }), "the show's first episode");
  // (another season's first one is an episode like any other)
  assert.equal(decide(base({ job: job({ season: 2, episode: 1 }), mine: [seen(2, 1, 5), seen(2, 2, 3)] })).clean, true);
});

test("somebody who gets to it soon keeps it; somebody far away, or who stopped, does not", () => {
  assert.equal(why({ others: [[seen(1, 1, 4)]] }), "someone else gets to it soon");
  assert.equal(why({ others: [[partway(1, 2, 0)]] }), "someone else gets to it soon");
  assert.equal(decide(base({ others: [[seen(1, 1, 30)]] })).clean, true, "last watched a month ago");
  assert.equal(decide(base({ others: [[partway(1, 1, 1, 20)]] })).clean, true, "a peek is not watching");
  assert.equal(decide(base({ others: [[seen(1, 5, 1)]] })).clean, true, "already past it");
  assert.equal(decide(base({ others: [[seen(1, 1, 5), seen(1, 3, 4)]] })).clean, true, "already seen it");
  const ticked = [...Array(10)].map((_, i) => seen(1, i + 1, 1)); // "seen up to here", all at one time
  const next = { job: job({ episode: 12 }), mine: [seen(1, 12, 3), partway(1, 13, 0)] };
  assert.equal(why({ ...next, others: [ticked] }), "someone else gets to it soon", "they are at episode 10, not at 1");
  assert.equal(why({ ...next, others: [ticked.slice().reverse()] }), "someone else gets to it soon");
  const far = base({ job: job({ season: 1, episode: 12 }), mine: [seen(1, 12, 3), partway(1, 13, 0)], others: [[seen(1, 1, 1)]] });
  assert.equal(decide(far).clean, true, "eleven episodes away");
});

test("somebody who begins a show again has it all in front of them, however long ago they saw it", () => {
  const whole = [...Array(8)].map((_, i) => seen(1, i + 1, 400 - i)); // (all of it, a year ago)
  const again = [seen(1, 1, 2), seen(1, 2, 1), ...whole.slice(2)];
  assert.equal(why({ others: [again] }), "someone else gets to it soon", "they come to episode 3 tomorrow");
  assert.equal(decide(base({ others: [whole] })).clean, true, "seen, and not begun again");
  // the one it was fetched for: at episode 2 again, with 3 fetched just now
  assert.equal(why({ mine: again }), "they are watching the show again");
  assert.equal(decide(base({ mine: [seen(1, 1, 5), seen(1, 2, 4), seen(1, 3, 3), partway(1, 4, 0), ...whole.slice(4)] })).clean, true, "past it again: it goes");
});

test("how far somebody is counts across seasons", () => {
  const order = [...Array(10)].map((_, i) => ({ season: 1, episode: i + 1 })).concat([{ season: 2, episode: 1 }, { season: 2, episode: 2 }]);
  assert.equal(apart({ season: 1, episode: 9 }, { season: 2, episode: 2 }, order), 3);
  assert.equal(apart({ season: 1, episode: 9 }, { season: 2, episode: 2 }, null), 2, "no list: near only at the new season's start");
  assert.equal(apart({ season: 1, episode: 9 }, { season: 3, episode: 1 }, null), Infinity);
  assert.equal(before({ season: 1, episode: 10 }, { season: 2, episode: 1 }), true);
  assert.equal(before({ season: 2, episode: 1 }, { season: 1, episode: 10 }), false);
});

test("someone else part-way through it keeps it; left there months ago does not", () => {
  assert.equal(why({ others: [[partway(1, 3, 10)]] }), "someone else is part-way through it");
  assert.equal(decide(base({ others: [[partway(1, 3, 90)]] })).clean, true);
});

test("only what smart downloads fetched, whole, for this person", () => {
  assert.equal(why({ job: job({ smart: false }) }), "not a smart download");
  assert.equal(why({ job: job({ status: "downloading" }) }), "not finished downloading");
  assert.equal(why({ job: job({ destPath: null }) }), "not finished downloading");
  assert.equal(why({ requester: { id: "p-bob", name: "Bob", prefs: {} } }), "fetched for someone else");
  assert.equal(decide(base({ job: job({ profile: "Alice" }) })).clean, true, "older jobs stored the name");
  assert.equal(why({ requester: { ...ALICE, prefs: { smartCleanup: false } } }), "switched off");
  assert.equal(why({ manualShare: true }), "someone asked for it by hand");
  assert.equal(why({ inUse: true }), "someone is playing it right now");
});

test("not finished, or nothing later watched: it stays", () => {
  assert.equal(why({ mine: [partway(1, 3, 3), partway(1, 4, 0)] }), "not finished");
  assert.equal(why({ mine: [partway(1, 4, 0)] }), "not finished");
  assert.equal(why({ mine: [seen(1, 3, 3)] }), "nothing later watched yet");
  assert.equal(why({ mine: [seen(1, 3, 3), partway(1, 4, 0, 30)] }), "nothing later watched yet", "the next one started by itself");
  assert.equal(why({ mine: [seen(1, 3, 3), partway(1, 2, 0)] }), "nothing later watched yet", "went back");
});

// ---------- end to end, on a real (temporary) disk ----------
// Every store is swapped for an in-memory fake with a no-op save BEFORE
// anything runs, and the library root is a temp dir — so this exercises the
// real delete path (libfiles, sidecars, empty-folder pruning, job pruning)
// without any chance of touching live data or the real library.
test("end to end: the watched episode + its subtitles leave the disk; everything else stays", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const config = require("../src/config");
  const scanner = require("../src/media/scanner");
  const downloads = require("../src/media/downloads");
  const profiles = require("../src/profiles");
  const smartclean = require("../src/media/smartclean");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-clean-"));
  const s1 = path.join(root, "Breaking Bad", "Season 1");
  fs.mkdirSync(s1, { recursive: true });
  const ep3 = path.join(s1, "Breaking Bad S01E03.mkv");
  const ep3sub = path.join(s1, "Breaking Bad S01E03.he.srt");
  const ep2 = path.join(s1, "Breaking Bad S01E02.mkv"); // hand-downloaded
  for (const f of [ep3, ep3sub, ep2]) fs.writeFileSync(f, "x".repeat(1024));

  config.LIBRARIES.shows = [root];
  config.LIBRARIES.movies = [];
  scanner.scan();
  scanner.scanOf = async () => {}; // the real scan would re-index the live library roots

  const dstore = downloads._internals.store;
  dstore.save = () => {};
  dstore.data = [
    { id: "j3", smart: true, status: "done", destPath: ep3, profile: "p-alice", imdbId: "tt0903747", season: 1, episode: 3, label: "Breaking Bad · S1 E3" },
    { id: "j2", smart: false, status: "done", destPath: ep2, profile: "p-alice", imdbId: "tt0903747", season: 1, episode: 2 },
  ];
  const pstore = profiles._internals.store;
  pstore.save = () => {};
  pstore.data = {
    profiles: [{ id: "p-alice", name: "Alice", prefs: {} }],
    state: {
      "p-alice": {
        // finished S1E2 and S1E3, opened S1E4
        progress: {}, streamItems: {},
        titles: {
          "tt0903747:1:2": { position: 2600, duration: 2700, finished: true, updatedAt: 1, itemId: "torrent|aaa|0" },
          "tt0903747:1:3": { position: 2650, duration: 2700, finished: true, updatedAt: 2, itemId: "torrent|bbb|0" },
          "tt0903747:1:4": { position: 20, duration: 2700, finished: false, updatedAt: 3, itemId: "torrent|ccc|0" },
        },
      },
    },
    pending: [],
    access: {},
  };

  // barely into E4: nothing happens yet
  let r = await smartclean.sweep();
  assert.deepEqual(r.cleaned, []);
  assert.ok(fs.existsSync(ep3));

  // properly into E4
  pstore.data.state["p-alice"].titles["tt0903747:1:4"].position = 300;

  // Bob wants every new episode of it on his phone, and the phone has been off since this one came
  const wishes = require("../src/media/offlinewish");
  const wish = { id: "w3", profileId: "p-bob", deviceId: "phone-bob", scope: "title", type: "show", state: "ready", libraryId: scanner.idForPath(ep3), quality: "720", readyAt: Date.now() - 3 * DAY };
  wishes._internals.setDeps({ store: { data: { wishes: [wish] }, save() {} }, offline: {}, now: () => Date.now(), log() {}, broadcast() {} });
  assert.deepEqual((await smartclean.sweep()).cleaned, []);
  assert.ok(require("../src/lib/slices").finish(smartclean.coming()).has(wish.libraryId), "nor does Make room offer it");
  wishes.remove("p-bob", "w3", { saved: true }); // his phone has it

  r = await smartclean.sweep();
  assert.equal(r.cleaned.length, 1);
  assert.equal(r.cleaned[0].job, "j3");
  assert.equal(fs.existsSync(ep3), false, "the smart episode is gone");
  assert.equal(fs.existsSync(ep3sub), false, "its sidecar subtitle went with it");
  assert.equal(fs.existsSync(ep2), true, "the hand-downloaded episode is untouched");
  assert.equal(fs.existsSync(s1), true, "the season folder stays while it still holds files");
  assert.deepEqual(dstore.data.map((j) => j.id), ["j2"], "the cleaned job dropped off the downloads list");

  fs.rmSync(root, { recursive: true, force: true });
});
