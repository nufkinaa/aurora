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
