// An iPhone lets a film start only inside a press, and only the element that was pressed for
// (support/webkit.js is that rule). One press on Play is enough all the same, the next episode
// starts though nobody pressed, and the phone's own full screen goes along with it.
"use strict";
const assert = require("node:assert/strict");
const { suite, player, goto } = require("./helpers");
const { asWebKit } = require("./support/webkit");

const ui = suite();
const IPHONE = { width: 393, height: 852 };
const jumpTo = (page, s) => page.evaluate((at) => { document.querySelector(".player video").currentTime = at; }, s);
const wk = (page) => page.evaluate(() => ({ refused: window.__wk.refused, fs: window.__wk.fs.join(" ") }));

ui.test("one tap on Play is enough on an iPhone: the film plays, with sound, and is refused nothing", { viewport: IPHONE, device: { hasTouch: true, isMobile: true } }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator("#app .btn-primary:visible").first().tap();
  await player.playing(page, { id: lib.film1.id });
  assert.equal(await page.evaluate(() => document.querySelector(".player video").muted), false);
  assert.equal((await wk(page)).refused, 0);
});

ui.test("an iPhone goes on to the next episode by itself, and back into its own full screen", { viewport: IPHONE, device: { hasTouch: true, isMobile: true }, timeout: 90000 }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator(".dock a, .dock button").first().tap(); // (one press, long before)
  await goto(page, srv, `#/play/${lib.e1.id}`, { selector: "#app .player video" });
  await player.playing(page, { id: lib.e1.id });
  await page.evaluate(() => document.querySelector(".player video").webkitEnterFullscreen());
  await jumpTo(page, 43);
  await player.playing(page, { id: lib.e2.id, timeout: 40000 });
  await page.waitForFunction(() => window.__wk.fs.length === 3);
  assert.deepEqual(await wk(page), { refused: 0, fs: "in gone in" });
});

ui.test("a film that ends in the iPhone's own full screen closes it: what comes now is on our page", { viewport: IPHONE, device: { hasTouch: true, isMobile: true }, timeout: 60000 }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator("#app .btn-primary:visible").first().tap();
  await player.playing(page, { id: lib.film1.id });
  await page.evaluate(() => document.querySelector(".player video").webkitEnterFullscreen());
  await jumpTo(page, 58);
  await page.waitForSelector(".player-end", { timeout: 20000 });
  assert.equal((await wk(page)).fs, "in out");
});

ui.run();
