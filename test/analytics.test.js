// What the admin's Watch time adds up (src/telemetry.js analytics).
const test = require("node:test");
const assert = require("node:assert/strict");
const telemetry = require("../src/telemetry");

const DAY = 86400 * 1000;
const sitting = (at, o = {}) => ({ id: `s${at}`, content: "Some film", startedAt: new Date(at).toISOString(), watchedSec: 600, profile: "Ann", profileId: "p-ann", ip: "10.0.0.1", device: { device: "TV" }, ...o });
const only = (...list) => { telemetry.sessions.data.length = 0; telemetry.sessions.data.push(...list); };
test.after(() => only());

test("the chart has every day once, also in the weeks after the clocks changed", (t) => {
  const was = process.env.TZ;
  process.env.TZ = "Asia/Jerusalem";
  try {
    // (25 October 2026 has 25 hours there, 27 March 23)
    for (const [now, first] of [["2026-10-28T21:30:00Z", 22], ["2026-03-29T21:30:00Z", 24]]) {
      t.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
      const days = telemetry.analytics(7).byDay.map((d) => Number(d.day.slice(-2)));
      t.mock.timers.reset();
      assert.deepEqual(days, Array.from({ length: 7 }, (_, i) => first + i), now);
    }
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test("a person and a film may be called what JavaScript calls its own", () => {
  only(...["constructor", "__proto__"].map((w) => sitting(Date.now() - 1000, { profile: w, profileId: undefined, content: w })));
  try {
    const a = telemetry.analytics(7);
    assert.deepEqual(a.byProfile.map((p) => [p.name, p.watchSec]).sort(), [["__proto__", 600], ["constructor", 600]]);
    assert.deepEqual(a.topTitles.map((x) => [x.content, x.viewers]).sort(), [["__proto__", 1], ["constructor", 1]]);
    assert.equal({}.plays, undefined);
  } finally {
    for (const o of [Object, Object.prototype]) for (const k of ["watchSec", "plays"]) delete o[k];
  }
});

test("somebody who changed their name is one person, under the name of now; one who left keeps theirs", (t) => {
  t.mock.method(require("../src/profiles"), "list", () => [{ id: "p-ann", name: "Anna" }, { id: "p-bob", name: "Bob" }]);
  const now = Date.now();
  only(
    sitting(now - 1000, { profile: "Anna" }), sitting(now - DAY), sitting(now - 2 * DAY, { content: "Another film" }),
    sitting(now - DAY, { profile: "Bob", profileId: "p-bob" }), sitting(now - DAY, { profile: "Gone", profileId: "p-gone" }), sitting(now - DAY, { profile: "Old", profileId: undefined }),
  );
  const a = telemetry.analytics(7);
  assert.deepEqual(a.byProfile.map((p) => [p.name, p.plays, p.titles]), [["Anna", 3, 2], ["Bob", 1, 1], ["Gone", 1, 1], ["Old", 1, 1]]);
  assert.equal(a.topTitles.find((x) => x.content === "Some film").viewers, 4);
});

test("what was watched stands at the hours it went on for, not all at the hour it began", () => {
  // (Watch time also says between which hours almost nobody watches, "a good time to restart")
  const day = new Date();
  day.setDate(day.getDate() - 2);
  const at = (h, m) => new Date(day).setHours(h, m, 0, 0);
  const ended = (ms) => ({ endedAt: new Date(ms).toISOString(), updatedAt: new Date(ms).toISOString() });
  const hours = () => telemetry.analytics(7).heatmap[day.getDay()].map((sec, h) => [h, sec]).filter(([, sec]) => sec);
  only(sitting(at(20, 30), { watchedSec: 9000, ...ended(at(23, 0)) }));
  assert.deepEqual(hours(), [[20, 1800], [21, 3600], [22, 3600]]);
  // with a quarter of an hour's pause in it: as much as was watched, over the time it took
  only(sitting(at(20, 0), { watchedSec: 6300, ...ended(at(22, 0)) }));
  assert.deepEqual(hours(), [[20, 3150], [21, 3150]]);
  // nothing known of its end: the hour it began
  only(sitting(at(20, 30)));
  assert.deepEqual(hours(), [[20, 600]]);
});

test("a title that was opened and never played is nobody's play, as on the page that says who watched today", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 10, 10, 12) });
  const now = Date.now();
  const opened = { watchedSec: 0, content: "Never began", profile: "Bob", profileId: "p-bob" };
  only(sitting(now - 1000), sitting(now - 2000, opened), sitting(now - 3000, { ...opened, watchedSec: 4 }));
  const a = telemetry.analytics(1);
  assert.deepEqual([a.totals.plays, a.byProfile.map((p) => p.name), a.topTitles.map((x) => x.content)], [1, ["Ann"], ["Some film"]]);
  const { today } = require("../src/lib/activity").build({ now, clients: [], sessions: telemetry.sessions.data });
  assert.deepEqual([today.plays, today.people], [a.totals.plays, a.byProfile.length]);
  // (one that is just beginning is on both)
  only(sitting(now - 1000, { ...opened, live: true }));
  assert.equal(telemetry.analytics(1).totals.plays, 1);
});
