// Wrapped season on Home (public/js/wrappedPromo.js): the shortcut sits above the
// shelves until 2027-01-01 00:00 in Israel, opens the story, can be put away per
// profile, never makes the page scroll sideways — and is gone once the year turns.
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE, assertNoHorizontalOverflow } = require("./helpers");

const ui = suite();
const UNTIL = Date.UTC(2026, 11, 31, 22, 0, 0);
const shots = process.env.WRAPPED_PROMO_SHOTS; // a folder: pictures for the owner

// (the shown tests run on the real date; after the season they have nothing to check)
const season = Date.now() < UNTIL;

for (const [label, vp] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`Wrapped shortcut on Home (${label}): shown, opens the story, can be hidden`, { wrappedPromo: true }, async ({ page, signIn, freshProfile, goto }) => {
    if (!season) return;
    await page.setViewportSize(vp);
    const me = await freshProfile();
    await signIn(me);
    await goto("#/");
    const card = page.locator('[data-ui="home.wrapped"]');
    await card.waitFor();
    assert.match(await card.textContent(), /Wrapped 2026/);
    assert.match(await card.textContent(), /your year is ready/i);
    await assertNoHorizontalOverflow(page);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.waitForTimeout(1500);
      await page.locator(".wp-strip").screenshot({ path: path.join(shots, `wrapped-shortcut-${label}.png`) });
      await page.screenshot({ path: path.join(shots, `wrapped-shortcut-${label}-page.png`) });
    }
    await card.click();
    await page.waitForFunction(() => location.hash.startsWith("#/wrapped"));
    await goto("#/");
    await page.locator('[data-ui="home.wrapped.hide"]').click();
    assert.equal(await page.locator(".wp-strip").count(), 0, "put away");
    await goto("#/wrapped");
    await goto("#/");
    await page.locator(".row").first().waitFor();
    assert.equal(await page.locator(".wp-strip").count(), 0, "stays away for this profile");
  });
}

ui.test("Wrapped shortcut: gone from 1 January 2027 (Israel)", { wrappedPromo: true }, async ({ page, signIn, freshProfile, goto }) => {
  await page.setViewportSize(DESKTOP);
  await page.clock.setFixedTime(UNTIL + 60e3);
  await signIn(await freshProfile());
  await goto("#/");
  await page.locator(".row").first().waitFor();
  assert.equal(await page.locator(".wp-strip").count(), 0);
});

ui.run({ concurrency: 1 });
