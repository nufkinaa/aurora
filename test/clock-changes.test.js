// The days the clocks change, on a server in Israel (forward on Friday 26 March 2027 at 02:00, back on Sunday
// 31 October 2027 at 02:00): one day has 23 hours and one has 25, and a night has no 02:00.
process.env.TZ = "Asia/Jerusalem";
const test = require("node:test");
const assert = require("node:assert/strict");

const telemetry = require("../src/telemetry");
const js = require("../src/lib/jsonstore");

const kept = telemetry.sessions.data.splice(0);
test.after(() => { telemetry.sessions.data.splice(0, Infinity, ...kept); js.flushAll(); });
const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();

test("the admin's chart of what was watched has every day once, late in the evening and just after midnight too", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const days = (now, n) => { t.mock.timers.setTime(now); return telemetry.analytics(n).byDay; };
  telemetry.sessions.data.push({ id: "a", profile: "Dana", content: "A", startedAt: new Date(at(2027, 10, 31, 21)).toISOString(), watchedSec: 3600, device: {} });
  const autumn = days(at(2027, 11, 3, 23, 30), 7);
  assert.deepEqual(autumn.map((d) => d.day), ["2027-10-28", "2027-10-29", "2027-10-30", "2027-10-31", "2027-11-01", "2027-11-02", "2027-11-03"]);
  assert.equal(autumn.reduce((sec, d) => sec + d.watchSec, 0), 3600, "an hour watched once is told once");
  const spring = days(at(2027, 3, 30, 0, 20), 7);
  assert.deepEqual(spring.map((d) => d.day), ["2027-03-24", "2027-03-25", "2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29", "2027-03-30"]);
});
