// The admin page's words for how long ago (public/admin/core.js `ago`): days are days of the
// house's calendar, not stretches of 24 hours.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const core = () => {
  const text = fs.readFileSync(path.join(__dirname, "../public/admin/core.js"), "utf8").replace(/^import .*$/gm, "");
  return import(`data:text/javascript;base64,${Buffer.from(`const FACES = [], FACES_V = 0, addEventListener = () => {};\n${text}`).toString("base64")}`);
};

test("yesterday is the day before, on the house's clock", async (t) => {
  const { ago, useClock } = await core();
  useClock({ tz: "Asia/Jerusalem" });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-04T09:00:00+02:00") }); // a Monday
  assert.equal(ago("2027-01-03T22:00:00+02:00"), "11\u00a0hours ago");
  assert.equal(ago("2027-01-03T08:00:00+02:00"), "yesterday");
  assert.equal(ago("2027-01-02T22:00:00+02:00"), "2 days ago", "35 hours, but Saturday");
  assert.equal(ago("2026-12-28T23:00:00+02:00"), "7 days ago");
  assert.equal(ago("2026-12-20T22:00:00+02:00"), "2 weeks ago");
  assert.equal(ago("2025-12-20T22:00:00+02:00"), "over a year ago");
  // twenty-four hours over the night the clocks go back are still yesterday
  t.mock.timers.setTime(Date.parse("2026-10-25T23:30:00+02:00"));
  assert.equal(ago("2026-10-24T23:50:00+03:00"), "yesterday");
});
