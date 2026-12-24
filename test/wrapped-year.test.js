// Whose year Wrapped tells, and by whose clock: the apps say "your 2026" all through January and
// "your 2027" from February on (tv-native play/wrapped/story.ts yearOf), and the hours are the ones on the
// wall of the person who watched, wherever the server stands. (src/telemetry.js, src/lib/wallclock.js,
// GET /api/profiles/:id/wrapped)
const test = require("node:test");
const assert = require("node:assert/strict");

const telemetry = require("../src/telemetry");
const profiles = require("../src/profiles");
const { wallOf } = require("../src/lib/wallclock");
const js = require("../src/lib/jsonstore");

const { clock, boardReset } = telemetry._internals;
const { store } = profiles._internals;
const real = { rows: telemetry.sessions.data.splice(0), now: clock.now, data: store.data, save: store.save };
test.after(() => {
  telemetry.sessions.data.splice(0, Infinity, ...real.rows);
  clock.now = real.now;
  Object.assign(store, { data: real.data, save: real.save });
  js.flushAll();
});

// (by this process's own clock, so that the year is the same in every zone the tests run in)
const on = (y, m, d, h = 20, min = 0) => new Date(y, m - 1, d, h, min);
const sat = (id, content, start, min, more = {}) => ({ id: Math.random().toString(16).slice(2), profileId: id, profile: id, content, startedAt: start.toISOString(), watchedSec: min * 60, device: { device: "TV" }, ...more });
const asked = (id, now, { rows, progress = {}, tz } = {}) => {
  telemetry.sessions.data.splice(0, Infinity, ...rows);
  boardReset();
  clock.now = () => now.getTime();
  store.save = () => {};
  store.data = { profiles: ["wren", "dana"].map((x) => ({ id: x, name: x })), state: { [id]: { progress } }, pending: [], access: {} };
  const st = require("../src/routes/profiles").stack.find((l) => l.route && l.route.path === "/api/profiles/:id/wrapped").route.stack;
  let body = null;
  const res = { set: () => res, status: () => res, json: (b) => { body = b; }, end() {} };
  st[st.length - 1].handle({ params: { id }, query: tz ? { tz } : {}, get: () => undefined, headers: {} }, res);
  return body;
};

const film = { duration: 100 * 60, position: 20 * 60 };
const rows = [
  sat("dana", "Low Orbit · S1 E9", on(2027, 1, 9), 600),
  sat("wren", "The Glass Orchard", on(2027, 1, 6), 78, { duration: 100 * 60, position: 98 * 60 }),
  sat("wren", "Low Orbit · S1 E3", on(2027, 1, 5), 50),
  sat("wren", "Low Orbit · S1 E2", on(2026, 12, 31), 40),
  sat("dana", "Arcadia Bay", on(2026, 12, 30), 90),
  sat("wren", "The Glass Orchard", on(2026, 11, 1), 20, film),
  sat("wren", "Low Orbit · S1 E1", on(2026, 10, 31), 60),
];
const at = (y, m, d) => on(y, m, d, 12).getTime();
const progress = {
  a: { position: 1, duration: 9, finished: true, updatedAt: at(2026, 10, 31) },
  b: { position: 9, duration: 9, finished: true, updatedAt: 0, marked: true, markedAt: at(2026, 9, 1), prior: null },
  c: { position: 5, duration: 9, finished: false, updatedAt: at(2026, 12, 31) },
  d: { position: 9, duration: 9, finished: true, updatedAt: at(2027, 1, 6) },
  e: { position: 5, duration: 9, finished: false, updatedAt: at(2027, 1, 5) },
};

test("\"Your 2026\", opened in January, is 2026: nothing watched since New Year is in it, and the household's places are that year's", () => {
  for (const now of [on(2027, 1, 1, 0, 0), on(2027, 1, 20)]) {
    const w = asked("wren", now, { rows, progress });
    assert.equal(w.totalSec, 120 * 60);
    assert.deepEqual([w.plays, w.nightsFrom, w.nights.map(([d]) => d)], [3, "2026-10-31", [0, 1, 61]]);
    assert.equal(w.lastWatchedAt, on(2026, 12, 31).toISOString());
    assert.deepEqual([w.finished, w.started], [2, 1]);
    // Dana's ten hours of January are no part of 2026
    assert.deepEqual([w.rank.rank, w.rank.of], [1, 2]);
  }
  const old = asked("wren", on(2026, 12, 31, 23, 59), { rows: rows.slice(3), progress });
  assert.equal(old.totalSec, 120 * 60, "and the last minute of the year says the same as January does");
});

test("\"Your 2027\" begins with 2027", () => {
  const w = asked("wren", on(2027, 2, 1, 0, 0), { rows, progress });
  assert.deepEqual([w.totalSec, w.plays, w.since], [128 * 60, 2, on(2027, 1, 5).toISOString()]);
  assert.deepEqual([w.finished, w.started], [1, 1]);
  assert.deepEqual([w.rank.rank, w.rank.of], [2, 2]);
  assert.deepEqual(asked("wren", on(2027, 2, 1), { rows: rows.slice(3) }), { empty: true }, "nothing watched this year yet");
});

test("a film left in 2026 and gone back to in January was not walked out of", () => {
  assert.equal(asked("wren", on(2027, 1, 20), { rows }).abandoned, null);
  assert.equal(asked("wren", on(2027, 1, 20), { rows: rows.slice(3) }).abandoned.title, "The Glass Orchard");
});

test("all there ever was stays all there ever was for the page You", () => {
  asked("wren", on(2027, 1, 20), { rows });
  assert.equal(telemetry.secondsOf({ id: "wren" }), 248 * 60);
  assert.equal(telemetry.secondsOf({ id: "wren" }, undefined, 2026), 120 * 60);
  assert.equal(telemetry.secondsOf({ id: "wren" }, undefined, 2027), 128 * 60);
  assert.equal(telemetry.secondsOf({ id: "wren" }), 248 * 60);
});

test("the hours, the days and the year are the asking person's, not the server's", () => {
  const utc = (t) => new Date(`${t}Z`);
  const night = [
    sat("wren", "Low Orbit · S1 E4", utc("2026-12-31T22:30"), 30), // Jerusalem: half past midnight on New Year's Day
    sat("wren", "Low Orbit · S1 E3", utc("2026-12-04T23:15"), 60), // Saturday 5 December, 01:15
    sat("wren", "Low Orbit · S1 E2", utc("2026-07-10T21:05"), 60), // summer: Saturday 11 July, 00:05
    sat("wren", "Low Orbit · S1 E1", utc("2026-07-09T18:00"), 60), // Thursday 9 July, 21:00
  ];
  const w = asked("wren", on(2027, 1, 10), { rows: night, tz: "Asia/Jerusalem" });
  assert.equal(w.plays, 3);
  assert.deepEqual(w.byHour.flatMap((sec, h) => (sec ? [h] : [])), [0, 1, 21]);
  assert.deepEqual(w.byWeekday.map((sec) => sec / 3600), [0, 0, 0, 0, 1, 0, 2]);
  assert.deepEqual(w.latestStart, { h: 1, m: 15, title: "Low Orbit" });
  assert.equal(w.latestFinish.hour, 2);
  assert.deepEqual([w.nightsFrom, w.streak.to], ["2026-07-09", "2026-12-05"]);
  const la = asked("wren", on(2027, 1, 10), { rows: night, tz: "America/Los_Angeles" });
  assert.deepEqual([la.plays, la.lateNightSessions, la.latestStart], [4, 0, null]);
});

test("a wall's clock: the same as the zone's own at every hour of two years, the days the clocks change among them; an unknown zone is the server's", () => {
  const from = Date.UTC(2026, 0, 1) + 17 * 60000;
  for (const tz of ["Asia/Jerusalem", "America/New_York", "Australia/Lord_Howe", "Asia/Kathmandu", "UTC"]) {
    const f = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, dateStyle: "short", timeStyle: "medium" });
    const wall = wallOf(tz);
    for (let h = 0; h < 731 * 24; h++) {
      const ms = from + h * 3600e3;
      const says = wall(ms).toISOString().slice(0, 19).replace("T", " ");
      if (says !== f.format(ms)) assert.equal(says, f.format(ms), tz);
    }
  }
  for (const tz of [undefined, "", "Mars/Base"]) {
    const d = new Date(2026, 6, 4, 5, 6);
    const w = wallOf(tz)(d.getTime());
    assert.deepEqual([w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes()], [6, 4, 5, 6]);
  }
});
