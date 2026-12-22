// The calendar's month on the website (public/js/calgrid.js): the same cases
// tv-native/__tests__/logic/calendar-grid.test.ts holds for the apps.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const web = () => import(pathToFileURL(path.join(__dirname, "..", "public/js/calgrid.js")).href);

test("the website's helpers hold the apps' cases", async () => {
  const { monthWeeks, firstPick, monthPick, cellOf } = await web();
  const sun = monthWeeks("2026-11", 0);
  assert.equal(sun.length, 5);
  assert.deepEqual([sun[0][0], sun[4][6]], ["2026-11-01", "2026-12-05"]);
  const mon = monthWeeks("2026-11", 1);
  assert.equal(mon.length, 6);
  assert.deepEqual([mon[0][0], mon[0][6], mon[5][6]], ["2026-10-26", "2026-11-01", "2026-12-06"]);
  assert.equal(monthWeeks("2026-02", 0).length, 4);
  assert.equal(monthWeeks("2026-08", 6)[0][0], "2026-08-01");

  const byDay = {};
  for (let t = Date.parse("2026-09-25T00:00:00Z"); t <= Date.parse("2027-02-14T00:00:00Z"); t += 86400000) {
    byDay[new Date(t).toISOString().slice(0, 10)] = { label: "", date: null, items: [] };
  }
  const m = (key, last) => ({ key, first: `${key}-01`, last });
  const grid = { byDay, to: "2027-02-14", months: [m("2026-10", "2026-10-31"), m("2026-11", "2026-11-30"), m("2026-12", "2026-12-31"), m("2027-01", "2027-01-31")] };
  const cal = (days) => {
    const g = { ...grid, byDay: { ...byDay } };
    for (const d of days) g.byDay[d] = { label: "", date: null, items: [{ key: d }] };
    return { today: "2026-11-09", grid: g };
  };
  assert.equal(firstPick(cal(["2026-11-09", "2026-11-11"])), "2026-11-09");
  assert.equal(firstPick(cal(["2026-11-02", "2026-11-11"])), "2026-11-11");
  assert.equal(firstPick(cal(["2026-12-20"])), "2026-12-20");
  assert.equal(firstPick(cal(["2026-11-02"])), "2026-11-09");
  assert.equal(monthPick(grid, "2026-10-31", "2026-11", "2026-11-09"), "2026-11-09");
  assert.equal(monthPick(grid, "2026-12-31", "2026-10", "2026-11-09"), "2026-10-31");
  assert.equal(monthPick(grid, "2027-01-31", "2026-12", "2026-11-09"), "2026-12-31");
  assert.equal(monthPick(grid, "2026-12-15", "2026-11", "2026-11-09", true), "2026-11-15");
  const c = cellOf(cal(["2026-11-09"]).grid, "2026-11-09", "2026-11", "2026-11-09");
  assert.deepEqual([c.n, c.inMonth, c.past, c.today, c.items.length], [9, true, false, true, 1]);
});
