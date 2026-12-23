// Back to Home, from far down it: what was on the screen stands where it stood. Safari does not hold a
// page still when a shelf above turns out lower than the room that was kept for it; Chrome does. So only
// UI_BROWSER=webkit shows the fault (docs/testing.md); in Chrome this passes either way.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const world = require("./support/made-up");
const { phone } = require("./support/apple");

const ui = suite({ server: world.server(), setup: world.setup });

ui.test("Back to Home from its last shelves: they stand where they stood", { viewport: phone.viewport, device: phone.device, allow: world.allow }, async ({ page, srv }) => {
  const who = await world.livedIn(srv);
  await world.outside(page);
  page.setDefaultTimeout(45000);
  await page.addInitScript((id) => localStorage.setItem("aurora-profile", id), who.id);
  await page.goto(`${srv.url}/#/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll("[data-row-id]").length > 5);
  const last = () => page.evaluate(() => { const all = [...document.querySelectorAll("[data-row-id]")]; const n = all[all.length - 1]; return { row: n.dataset.rowId, top: Math.round(n.getBoundingClientRect().top) }; });
  // down as a finger goes, so that every shelf on the way is drawn
  await page.evaluate(async () => {
    for (let was = -1; scrollY !== was;) { was = scrollY; scrollBy({ top: 90, behavior: "instant" }); for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r)); }
  });
  const stood = await last();
  await page.evaluate(() => { location.hash = "#/new"; });
  await page.waitForFunction(() => !document.querySelector("[data-row-id]") && document.querySelector("#app .screen"));
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => document.querySelectorAll("[data-row-id]").length > 5 && scrollY > 200);
  await page.waitForTimeout(1500); // (the answer that comes after Back draws some shelves again)
  const now = await last();
  assert.equal(now.row, stood.row);
  assert.ok(Math.abs(now.top - stood.top) <= 4, `the last shelf stood at ${stood.top} px and stands at ${now.top} px`);
});

ui.run();
