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
