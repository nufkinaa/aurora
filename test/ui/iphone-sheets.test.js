// The sheets on an iPhone: what a line of them says is what happens. In Chrome,
// told to do what Safari does (support/iphone.js): elia held a poster on his
// phone, pressed Details, and nothing came (nor from Play), because the new page
// carried the closed sheet's mark and was stepped back from.
"use strict";
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const { iphone, finger, UA } = require("./support/iphone");

const PHONE = { width: 393, height: 852 };
const ui = suite();
const sheets = (page) => page.locator(".ui-overlay:not(.leaving)").count();
const at = (page) => page.evaluate(() => location.hash || "#/");
const lineOf = (page, name) => page.locator(".menu-wrap:not(.leaving) .menu-line").filter({ hasText: name });
// (the page is there, and still there after everything that lands late has landed)
const stays = async (page, hash, what) => {
  await page.waitForFunction((h) => location.hash === h, hash, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(700);
  assert.equal(await at(page), hash, what);
  assert.equal(await sheets(page), 0, `${what}: the sheet is gone`);
};

for (const lands of [0, 90]) {
  ui.test(`a poster held, then Details and Play${lands ? ", steps back landing late" : ""}`, { viewport: PHONE, device: { userAgent: UA } }, async ({ page, lib, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    await iphone(page, { lands });
    await goto("#/movies");
    const { press, hold } = await finger(page);
    const poster = page.locator(`#app .card[aria-label^="${lib.film1.title}"]`).first();
    for (const [line, to] of [["Details", `#/movie/${lib.film1.id}`], ["Play", `#/play/${lib.film1.id}`]]) {
      await poster.waitFor();
      await hold(poster);
      await page.waitForTimeout(400);
      assert.equal(await sheets(page), 1, "the menu is open");
      await press(lineOf(page, line).first());
      await stays(page, to, line);
      await page.goBack();
      await stays(page, "#/movies", "Back");
    }
  });
}

ui.run({ concurrency: 2 });
