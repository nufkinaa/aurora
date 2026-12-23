// Who is watching now and today's numbers (src/lib/activity.js): pure, from fixture data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { build, splitLabel } = require("../src/lib/activity");

const NOW = new Date(2026, 10, 4, 21, 0, 0).getTime(); // 21:00 local
const iso = (ms) => new Date(ms).toISOString();
const H = 3600 * 1000;
const client = (id, o = {}) => ({ id, ip: "10.0.0.5", device: { device: "TV", browser: "Aurora TV 5.8.4", os: "Xiaomi MiTV" }, profile: "Ann", activity: "Browsing", presence: "browsing", connectedAt: iso(NOW - H), lastSeen: iso(NOW - 2000), ...o });
const sess = (o) => ({ id: Math.random().toString(16).slice(2, 14), profile: "Ann", content: "A film", startedAt: iso(NOW - 2 * H), endedAt: iso(NOW - H), watchedSec: 1800, live: false, ...o });

test("episode labels split into show and episode", () => {
  assert.deepEqual(splitLabel("Only Murders in the Building S2E10"), { title: "Only Murders in the Building", episode: "S2 E10" });
  assert.deepEqual(splitLabel("Arrival"), { title: "Arrival", episode: null });
});

test("now and today from one set of fixtures", () => {
  const clients = [
    client("a", { activity: "Watching", details: "Silo S3E1", presence: "watching", playState: "playing", position: 600, posAt: NOW - 4000, mediaDuration: 2700, session: { startedAt: iso(NOW - 20 * 60000), watchedSec: 1180, state: "playing" } }),
    client("b", { profile: "Kim", device: { device: "Mobile", browser: "Chrome", os: "Android" }, activity: "Watching", details: "Arrival", presence: "paused", playState: "paused", position: 3000, mediaDuration: 6983, session: { startedAt: iso(NOW - 90 * 60000), watchedSec: 2900, state: "paused" } }),
    client("c", { profile: "Bob" }),
    client("d", { profile: "Zed", activity: "Watching", details: "Heat", presence: "quiet" }), // said "watching", then nothing: not answering
  ];
  const sessions = [
    sess({ content: "Silo S3E1", startedAt: iso(NOW - 20 * 60000), endedAt: null, watchedSec: 1180, live: true, state: "playing" }),
    sess({ profile: "Kim", content: "Arrival", startedAt: iso(NOW - 90 * 60000), endedAt: null, watchedSec: 2900, live: true, state: "paused" }),
    sess({ content: "Silo S3E0", startedAt: iso(NOW - 3 * H), watchedSec: 2400 }),
    sess({ content: "opened, never played", startedAt: iso(NOW - 4 * H), watchedSec: 2 }),
    sess({ profile: "Kim", content: "Arrival", startedAt: iso(NOW - 26 * H), endedAt: iso(NOW - 25 * H), watchedSec: 1200 }), // yesterday
    sess({ content: "Old film", startedAt: iso(NOW - 9 * 24 * H), endedAt: iso(NOW - 9 * 24 * H + 2 * H), watchedSec: 7000 }), // over a week ago
  ];
  const a = build({ now: NOW, clients, sessions });

  assert.deepEqual(a.now.map((r) => [r.profile, r.title, r.episode, r.state]), [["Ann", "Silo", "S3 E1", "playing"], ["Kim", "Arrival", null, "paused"]]);
  assert.equal(a.now[0].duration, 2700);
  assert.deepEqual([a.now[0].position, a.now[0].posAt, a.now[0].sittingSec], [600, NOW - 4000, 1180], "where it is, when that was read, and how long this sitting took");
  assert.deepEqual(a.counts, { watching: 1, paused: 1, screens: 3, away: 1 });
  assert.deepEqual(a.today, { watchSec: 1180 + 2900 + 2400, plays: 3, people: 2 }, "since local midnight, never-played opens left out");
});

test("open screens: one row a device, the busiest tab speaks for it; faces and posters where they are known", () => {
  const phone = { device: "Mobile", browser: "Safari", os: "iOS" };
  const a = build({
    now: NOW, sessions: [],
    clients: [
      client("t2", { ip: "10.0.0.9", device: phone, presence: "away", connectedAt: iso(NOW - 2 * H) }),
      client("t1", { ip: "10.0.0.9", device: phone, profileId: "p1", presence: "paused", activity: "Watching", details: "Silo S1E2" }),
      client("tv", { profile: null, presence: "wall" }),
      client("old", { profile: "Bob", presence: "away" }),
    ],
    personOf: (id, name) => (name === "Ann" ? { id: "p1", avatar: "fox" } : null),
    titleOf: (title, isEpisode) => (title === "Silo" && isEpisode ? { id: "s1", cover: "/img/x.jpg" } : null),
  });
  assert.deepEqual(a.screens.map((g) => [g.key, g.tabs, g.profile, g.presence, g.doing]), [["t1", 2, "Ann", "paused", "Silo S1E2"], ["tv", 1, null, "wall", null], ["old", 1, "Bob", "away", null]]);
  assert.equal(a.screens[0].since, iso(NOW - 2 * H), "since its first tab");
  assert.equal(a.now[0].screen, "t1", "its row leads to its screen");
  assert.deepEqual([a.now[0].person, a.now[0].item], [{ id: "p1", avatar: "fox" }, { id: "s1", cover: "/img/x.jpg" }]);
  assert.deepEqual(a.counts, { watching: 0, paused: 1, screens: 2, away: 1 });
});

test("a film that runs past midnight: what is watched after it is today's", () => {
  const now = new Date(2027, 0, 1, 0, 40).getTime(); // 1 January, 00:40
  const m = 60000;
  const at = (min) => iso(now + min * m);
  const a = build({
    now, clients: [],
    sessions: [
      sess({ profile: "Ann", startedAt: at(-100), lastPlayAt: at(0), updatedAt: at(0), endedAt: null, watchedSec: 6000, live: true }), // from 23:00, still on
      sess({ profile: "Kim", startedAt: at(-60), lastPlayAt: at(-30), endedAt: at(-30), watchedSec: 1800 }), // 23:40 to 00:10
      sess({ profile: "Bob", startedAt: at(-160), lastPlayAt: at(-41), updatedAt: at(5), endedAt: at(-41), watchedSec: 7000 }), // over before midnight
    ],
  });
  assert.deepEqual(a.today, { watchSec: 40 * 60 + 10 * 60, plays: 2, people: 2 });
});
