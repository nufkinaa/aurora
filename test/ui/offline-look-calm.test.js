// What a person SEES of offline watching on the website, second part
// (offline-look, 2026-11-10):
//   · the size sheet from a title page: its own title, the room on this
//     device, and — for a film with more than one sound — the Sound row, the
//     chosen one marked; the copy carries the sound that was picked
//   · a save the person paused: said in plain words, its bar resting in
//     amber, Resume carries on — and it never carries on by itself
//   · what waits for the server's copy: the waiting sign in its frame; the
//     two "and every new episode of …" rows, one at most, on a sheet that
//     never outgrows a phone
//   · no connection, calmly: one line that leads to On this device, what is
//     not here rests, a title page rests instead of failing, the copy plays,
//     and the line goes when the connection is back
//   · My downloads: its device buttons carry the same mark, never an emoji
// The machinery has its own tests: offline*.test.js.
const path = require("path");
const assert = require("node:assert/strict");
const { suite, DESKTOP } = require("./helpers");

// (a download is staged with the system lane's fake engine — nothing leaves
// the machine; see offline-wish.test.js)
const ui = suite({
  server: { preload: [path.join(__dirname, "support", "wish-stage.js")], env: { UI_WISH_STAGE: "1" } },
});

const open = async (srv, profile, viewport, hash = "#/saved", extra = {}) => {
  const phone = viewport.width < 600;
  const context = await ui.browser.newContext({ viewport, serviceWorkers: "allow", ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.stack) || e)));
  await page.addInitScript(({ id, extra }) => {
    try {
      localStorage.setItem("aurora-offline-bg", "0");
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
      if (sessionStorage.getItem("ui-test-seeded")) return;
      sessionStorage.setItem("ui-test-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-kbd-hint", "1");
    } catch {}
  }, { id: profile.id, extra });
  await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen", { timeout: 30000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  return { context, page, errors };
};
const until = async (fn, what, ms = 45000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const save = (page, id) => page.evaluate(async (x) => {
  const o = await import("/js/offline.js");
  const { api } = await import("/js/api.js");
  const s = await o.saveItem(await api.item(x), () => {}, async (opts) => (opts.some((q) => q.quality === "original") ? "original" : opts[0].quality));
  return !!s;
}, id);
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

ui.test("no connection, calmly: one line that leads to On this device; what is not here rests; a title page rests instead of failing; the copy plays; the line goes when the connection is back", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, DESKTOP);
  try {
    const here = srv.lib.film1.id, away = srv.lib.film2.id;
    assert.ok(await save(page, here));
    await go(page, "#/movies");
    // (a card says its title — and, when it is here, "on this device" — in its name)
    const card = (title) => `#app .card[aria-label^="${title}"]`;
    await page.waitForSelector(card("Test Film Two"));
    await until(() => page.evaluate(() => !!document.querySelector(".card .dev-mark")), "the mark on the saved film");
    assert.equal(await page.locator("#offline-banner").count(), 0);

    await context.setOffline(true);
    const line = page.locator("#offline-banner");
    await line.waitFor({ timeout: 30000 });
    assert.match(await line.innerText(), /^No connection\s*On this device$/);
    assert.equal(await line.getAttribute("role"), "status");
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains("net-off")));
    // what is on the device stays bright, what is not rests
    const dim = (title) => page.locator(card(title)).first().evaluate((e) => Number(getComputedStyle(e).opacity));
    await until(async () => (await dim("Test Film Two")) < 0.5, "the film that is not here rests");
    assert.equal(await dim("Test Film One"), 1);

    // a title that is not here: its page rests — no spinner, no raw words, no jump Home
    await go(page, `#/movie/${away}`);
    const rest = page.locator(".rest-page");
    await rest.waitFor();
    assert.equal(await rest.getAttribute("data-here"), "0");
    assert.match(await rest.innerText(), /No connection[\s\S]*Test Film Two[\s\S]*isn't on this device, so it waits for the connection/i);
    assert.deepEqual(await rest.locator(".rest-actions button").evaluateAll((els) => els.map((e) => e.dataset.ui)), ["saved.rest.open", "saved.rest.retry"]);

    // a title that IS here: its page opens as ever and says so…
    await go(page, `#/movie/${here}`);
    await until(() => page.evaluate(() => /Test Film One[\s\S]*Saved on this device/.test(document.querySelector("#app").innerText)), "the saved film's page");
    assert.equal(await page.locator(".rest-page").count(), 0);
    // …and Play plays the copy on this device — not a player that waits for a server that is not there
    await go(page, `#/play/${here}`);
    await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.3; }, null, { timeout: 30000 });
    assert.match(await page.evaluate(() => location.hash), /offline=1/);
    // over a copy that plays from the device the line has nothing to say
    assert.equal(await line.isVisible(), false);

    // Aurora opened anew with no connection, on a page it may hold no answer for: the shelf, or a page that rests — never a blank
    await go(page, "#/movies");
    await page.waitForSelector(card("Test Film Two"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await until(() => page.evaluate(() => !!document.querySelector("#app .rest-page, #app .card")), "the shelf or a resting page — not a blank", 30000);
    if (await rest.count()) assert.match(await rest.innerText(), /No connection[\s\S]*This page is resting[\s\S]*On this device[\s\S]*Try again/i);
    await line.waitFor({ timeout: 30000 });

    // the player asked for what is not here: one calm line, and back where you were
    await go(page, "#/saved");
    await page.waitForSelector(".saved-screen, .saved-section");
    // (already there: the line's link has nowhere to lead, and gives way)
    await until(async () => !(await line.locator("a").isVisible()), "the line's link gives way on the place itself");
    assert.match(await line.innerText(), /^No connection$/);
    await go(page, `#/play/${away}`);
    await until(() => page.evaluate(() => /isn't on this device — it plays when the connection is back/.test(document.getElementById("toasts").innerText)), "the calm line");
    await until(() => page.evaluate(() => !/^#\/play\//.test(location.hash)), "back out of the player");
    assert.equal(await page.locator(".player").count(), 0);

    // back on the line: the pill goes, by itself
    await context.setOffline(false);
    await until(async () => (await line.count()) === 0, "the line is gone", 60000);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("net-off")), false);
    await go(page, "#/movies");
    await page.waitForSelector(card("Test Film Two"));
    assert.equal(await dim("Test Film Two"), 1);
    const real = errors.filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|WebSocket|Failed to fetch|offline/i.test(e));
    assert.deepEqual(real, []);
  } finally {
    await context.setOffline(false).catch(() => {});
    await context.close().catch(() => {});
  }
});

ui.run({ concurrency: 1 });
