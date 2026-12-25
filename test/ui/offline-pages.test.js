// What is on this device has its real page: a poster on Downloads opens the film's or the show's
// own page, with its picture, its story, its episodes and who is in it, with a connection and
// without one. (The made-up catalogue: support/made-up.js.)
const { suite, DESKTOP, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const madeUp = require("./support/made-up");
const { open, until, press, save, saved, all, plays, card, assert } = require("./support/saving");

const ui = suite({ server: madeUp.server() });
const CUT = [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/, /net::ERR/];
const withPage = (viewport, fn) => async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const h = await open(ui, srv, profile, viewport);
  try { await fn({ ...h, srv, lib: srv.lib, profile }); assert.deepEqual(h.errors, []); } finally { await h.context.close().catch(() => {}); }
};
const at = (page) => page.evaluate(() => location.hash);
// what is kept beside the copies: the words of pages, and pictures
const beside = (page) => page.evaluate(async () => (await (await caches.open("aurora-media")).keys()).map((k) => new URL(k.url).pathname).filter((p) => /^\/(offline\/page|img)\//.test(p)));
const pageKept = (page, id) => until(() => page.evaluate(async (key) => !!(await (await (await caches.open("aurora-media")).match(key)).json()).whole, `/offline/page/${id}`), "its page is kept with it");
// Aurora shut, and opened again with no network at all
const reopened = async ({ page, context, srv, profile }) => {
  await page.close();
  await context.setOffline(true);
  const cold = await context.newPage();
  await cold.addInitScript((id) => localStorage.setItem("aurora-profile", id), profile.id);
  await cold.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
  return cold;
};
const seen = (page, sel) => page.waitForFunction((s) => { const i = document.querySelector(s); return i && i.complete && i.naturalWidth > 0; }, sel, { timeout: 15000 });
const play = (page) => page.locator('[data-ui="detail.play"]');
const row = (page, key) => page.locator(`[data-ep="${key}"]`);
const line = (page, words) => page.locator(".menu-line", { hasText: words });

ui.test("a film, no connection: its page has the picture, the story and the cast; Play plays the copy; Back is the page; it goes with its last copy", { allow: CUT }, withPage(DESKTOP, async (h) => {
  const { lib, context } = h;
  assert.equal(await save(h.page, lib.film1.id), "original");
  await pageKept(h.page, lib.film1.id);
  await h.page.waitForTimeout(800); // (the worker keeps who you are for a start with no server)
  const page = await reopened(h);
  await card(page, "Test Film One").click({ timeout: 30000 });
  await play(page).waitFor();
  assert.equal(await at(page), `#/movie/${lib.film1.id}?here=1`);
  assert.match(await page.locator(".hero-story").innerText(), /lighthouse keeper finds a logbook/);
  await seen(page, ".hero-img.in");
  await page.locator(".people .actor", { hasText: "Nora Chris" }).first().waitFor();
  assert.deepEqual(await page.locator(".tool:disabled .tool-word").allInnerTexts(), ["My List", "Rate", "Share", "More"], "what needs the server waits for it");
  await assertNoHorizontalOverflow(page, "a film's page with no connection");
  assert.match(await page.locator(".hero-note").innerText(), /^No connection\. What's on this device still plays\.$/);
  assert.equal(await page.locator("#offline-banner").isVisible(), false, "said once");
  await play(page).click();
  await plays(page);
  await page.goBack();
  await play(page).waitFor();
  await page.locator(".tool", { hasText: "Downloaded" }).click();
  await line(page, "Remove from this device").click();
  await page.waitForFunction(() => location.hash.startsWith("#/downloads"));
  await page.locator(".toast-act", { hasText: "Undo" }).click();
  await card(page, "Test Film One").click();
  await play(page).waitFor();
  await context.setOffline(false);
  await page.waitForFunction(() => !document.querySelector(".hero-note, .tool:disabled"), null, { timeout: 45000 }); // (the connection is back: so is the whole page)
}));

ui.test("a show on a phone, no connection: all its episodes, each with its picture; those on the device play, the others say they are not here; one comes off in two presses", { allow: CUT }, withPage(PHONE, async (h) => {
  const { lib, context } = h;
  for (const e of [lib.e1, lib.e3]) await save(h.page, e.id);
  await pageKept(h.page, lib.show.id);
  await h.page.waitForTimeout(800);
  const page = await reopened(h);
  await card(page, "Test Show").click({ timeout: 30000 });
  await row(page, "1x6").waitFor();
  assert.deepEqual(await page.locator(".ep").evaluateAll((n) => n.map((e) => /Not on this device/.test(e.innerText))), [false, true, false, true, true, true]);
  await seen(page, '[data-ep="1x5"] img');
  assert.match(await play(page).innerText(), /Play/);
  await assertNoHorizontalOverflow(page, "a show's page with no connection");
  await row(page, "1x5").locator(".ep-go").click();
  await page.locator(".toast", { hasText: "That episode isn't on this device" }).waitFor();
  await row(page, "1x3").locator(".ep-go").click();
  await plays(page);
  await page.goBack();
  await row(page, "1x3").locator(".icon-btn").click();
  await line(page, "Remove from this device").click();
  await row(page, "1x3").filter({ hasText: "Not on this device" }).waitFor();
  await until(async () => (await all(page)).join() === lib.e1.id, "the other one stays");
  await context.setOffline(false);
}));

ui.test("with a connection: the page is whole, Play takes the copy on this device, another episode comes from the server; what was kept goes with the copy", withPage(DESKTOP, async ({ page, lib, go }) => {
  await save(page, lib.e2.id);
  await pageKept(page, lib.show.id);
  assert.ok((await beside(page)).length > 6, "its pictures too");
  await card(page, "Test Show").click();
  await play(page).waitFor();
  assert.match(await play(page).innerText(), /Play/);
  await page.waitForFunction(() => !document.querySelector(".tool:disabled"));
  await play(page).click();
  await page.waitForFunction((x) => location.hash === x, `#/play/${lib.e2.id}?offline=1`);
  await plays(page);
  await page.goBack();
  await row(page, "1x3").locator(".ep-go").click();
  await page.waitForFunction((x) => location.hash === x, `#/play/${lib.e3.id}`);
  await go("#/downloads", ".downloads .card");
  await page.evaluate(async (id) => (await import("/js/offline.js")).removeSaved(id), lib.e2.id);
  await until(async () => !(await beside(page)).length, "nothing is left beside it");
}));

ui.test("the page is there before the copy is: whoever leaves as it lands has all of it; a catalogue that gave no answer is asked again; one that is stopped leaves nothing", { allow: CUT }, withPage(DESKTOP, async ({ page, context, lib }) => {
  let go, silent = false;
  const held = new Promise((ok) => { go = ok; });
  await context.route("**/stream/video/**", async (route) => { await held; route.continue().catch(() => {}); });
  await context.route("**/api/discover/meta/**", (route) => (silent ? route.fulfill({ status: 502, json: { error: "Not yet" } }) : route.continue()));
  await press(page, lib.film1.id);
  await pageKept(page, lib.film1.id);
  assert.ok(!(await saved(page, lib.film1.id)), "still coming in");
  await page.evaluate(async (id) => (await import("/js/offline.js")).cancelJob(id), lib.film1.id);
  await until(async () => !(await beside(page)).length, "stopped: nothing is left");
  silent = true;
  await press(page, lib.e2.id, null);
  const words = () => page.evaluate(async (key) => { const r = await (await caches.open("aurora-media")).match(key); return r ? r.json() : null; }, `/offline/page/${lib.show.id}`);
  await until(words, "its words are kept");
  await page.waitForTimeout(1500);
  assert.ok(!(await words()).whole, "not called whole without the catalogue's half");
  silent = false;
  go();
  await until(() => saved(page, lib.e2.id), "it landed");
  await pageKept(page, lib.show.id);
  assert.ok((await words()).meta.seasons.length, "its seasons too");
}));

ui.test("taken off the server: Downloads still opens its page, and it plays", { allow: CUT }, withPage(DESKTOP, async ({ page, context, lib }) => {
  await save(page, lib.film2.id);
  await pageKept(page, lib.film2.id);
  await context.route("**/api/item/**", (r) => r.fulfill({ status: 404, json: { error: "Not found" } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await card(page, "Test Film Two").click();
  await play(page).waitFor();
  assert.match(await page.locator(".hero-story").innerText(), /lighthouse keeper finds a logbook/);
  await play(page).click();
  await plays(page);
}));

ui.run({ concurrency: 1 });
