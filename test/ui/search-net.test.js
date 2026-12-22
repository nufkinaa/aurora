// Search when the outside catalogue is slow or down (2026-10-26: "Sometimes
// the search doesn't find. It says it doesn't find. I leave the search and
// come back and then it finds. Example: La Cocina").
//
// Cinemeta's search is a stand-in here (support/slow-catalogue.js): it knows
// "La Cocina", and the test makes it slower than the page waits or refuses it.
// The screen never says "No results" for an answer that did not come, asks once
// more by itself, and has a button for when the catalogue is back.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { suite, PHONE } = require("./helpers");

const ui = suite({
  server: {
    preload: [path.join(__dirname, "support", "slow-catalogue.js")],
    env: { UI_SLOW_CATALOGUE: "1" },
    // (the breaker stays out of these: a catalogue that comes back is asked
    // at once, not after its cooldown — test/upstream.test.js has the breaker)
    config: { upstream: { hosts: { "v3-cinemeta.strem.io": { failThreshold: 1000 } } } },
  },
});

const BOX = "#find";
const setCatalogue = (srv, c) => fs.writeFileSync(path.join(srv.root, "slow-catalogue.json"), JSON.stringify(c));
const best = (page, title) => page.waitForFunction((t) => (document.querySelector(".find-body:not(.stale) .find-best .find-title") || {}).textContent === t, title, { timeout: 20000 });
// Everything the screen said while it searched: a "No results" that flashed and went is caught too.
const record = (page) => page.evaluate(() => {
  window.__said = "";
  new MutationObserver(() => { const b = document.querySelector(".find-body"); if (b) window.__said += `\n${b.textContent}`; }).observe(document.getElementById("app"), { subtree: true, childList: true });
});
const said = (page) => page.evaluate(() => window.__said);
const look = async ({ page, goto, signIn, freshProfile }, q) => {
  await signIn(await freshProfile());
  await goto("#/search");
  await record(page);
  const box = page.locator(page.viewportSize().width < 760 ? "#find-own" : "#find");
  await box.fill(q);
  await box.press("Enter");
};

ui.test("a catalogue slower than the page waits: the title comes all the same, and nobody is told there is nothing", async (h) => {
  setCatalogue(h.srv, { mode: "slow", delayMs: 3500 });
  await look(h, "la cocina");
  await best(h.page, "La Cocina");
  assert.doesNotMatch(await said(h.page), /No results|didn't answer/);
});

ui.test("a catalogue that is down: it says so with a button, which finds the title once it is back (phone)", { viewport: PHONE, allow: [/Failed to load resource/] }, async (h) => {
  const { page, srv } = h;
  setCatalogue(srv, { mode: "down" });
  await look(h, "tampopo");
  await page.waitForSelector(`.find-body .empty:has-text("The film catalogue didn't answer")`, { timeout: 20000 });
  assert.doesNotMatch(await said(page), /No results/);
  const asked = JSON.parse(fs.readFileSync(path.join(srv.root, "slow-catalogue-asked.json"), "utf-8")).filter((a) => a.q === "tampopo" && a.type === "movie");
  assert.ok(asked.length >= 2, `asked, then asked once more (${asked.length})`);
  setCatalogue(srv, { mode: "ok" });
  await page.click('.find-body [data-ui="search.retry"]');
  await best(page, "Tampopo");
  assert.equal(await page.locator(".find-body .empty").count(), 0);
});

ui.test("the library answers while the catalogue is down: its title stays, and a line says there may be more", async (h) => {
  setCatalogue(h.srv, { mode: "down" });
  await look(h, "test film one");
  await best(h.page, "Test Film One");
  await h.page.waitForSelector('.find-note:has-text("There may be more")', { timeout: 20000 });
  assert.equal(await h.page.textContent(".find-best .find-title"), "Test Film One");
});

ui.test("a catalogue that answered and knows nothing: a real \"No results\", and a way on", async (h) => {
  setCatalogue(h.srv, { mode: "ok" });
  await look(h, "zzqqxxyy");
  await h.page.waitForSelector('.find-body .empty:has-text("No results for “zzqqxxyy”")', { timeout: 20000 });
  assert.equal(await h.page.locator('.find-body .empty [href="#/choose"]').count(), 1);
});

ui.run();
