// Keeping films on the device, as a person does it: one press, one question about the size (once
// for ever), and it is on Downloads, playing with no network at all.
//
// The server is busy on purpose (support/offline-busy.js): a viewer's encode that does not end,
// and a copy of Test Film Two made ahead of time that waits for the encoder. That is how elia's
// iPhone once said "Preparing on the server" for ever.
const path = require("path");
const { suite, DESKTOP, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const { open, until, press, save, saved, all, job, parts, plays, row, card, playCard, menu, assert } = require("./support/saving");

const ui = suite({ server: { preload: [path.join(__dirname, "support", "offline-busy.js")], env: { UI_OFFLINE_BUSY: "1" } } });
const CUT = [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/, /net::ERR/];
const withPage = (viewport, fn, opts) => async ({ srv, freshProfile }) => {
  const profile = await freshProfile(opts && opts.person);
  const h = await open(ui, srv, profile, viewport, opts);
  try { await fn({ ...h, srv, lib: srv.lib, profile }); assert.deepEqual(h.errors, []); } finally { await h.context.close().catch(() => {}); }
};
const toastSays = (page, text) => page.locator("#toasts .toast", { hasText: text }).first().waitFor();

ui.test("a phone: the best size lands though the server is busy, and the size is never asked again", withPage(PHONE, async ({ page, srv, lib }) => {
  await press(page, lib.film2.id, "Best"); // (an MKV: repackaged on the server)
  await card(page, "Test Film Two").waitFor({ timeout: 120000 });
  assert.equal((await srv.api.get(`/api/offline/status/${lib.film2.id}?q=1080`)).state, "queued", "the copy made ahead of time still waits its turn");
  await press(page, lib.film1.id, null);
  await card(page, "Test Film One").waitFor({ timeout: 30000 });
  assert.match(await page.innerText(".dl-room"), /used, room for/);
}));

ui.test("from a title's page: Download, its progress on the button, then Downloaded, where Remove is; an episode from its own menu", withPage(PHONE, async ({ page, go, lib }) => {
  const tool = page.locator('[data-ui="detail.offline"]');
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route("**/stream/video/**", async (route) => { await held; route.continue().catch(() => {}); });
  await go(`#/movie/${lib.film1.id}`, '[data-ui="detail.offline"]:not([disabled])');
  await tool.click();
  await page.locator('[data-ui="download.size"]', { hasText: /^Best/ }).click();
  await tool.filter({ hasText: "%" }).waitFor();
  release();
  await tool.filter({ hasText: "Downloaded" }).waitFor({ timeout: 30000 });
  await tool.click();
  await page.locator(".menu-line", { hasText: "Remove from this device" }).click();
  await tool.filter({ hasText: /^Download$/ }).waitFor();
  await go(`#/show/${lib.show.id}`, '[data-ep="1x1"]');
  await page.locator('[data-ep="1x1"] .icon-btn').click();
  await page.locator(".menu-line", { hasText: "Download" }).click();
  await until(async () => (await all(page)).includes(lib.e1.id), "the episode is here");
}));

ui.test("one that has to wait is there from the first second, says so in plain words, and Stop stops it on the server too, also when it was paused first", withPage(PHONE, async ({ page, srv, lib }) => {
  const onServer = async () => (await srv.api.get(`/api/offline/status/${lib.film2.id}?q=480`)).state;
  for (const paused of [false, true]) {
    // an encode: it waits behind somebody's stream
    await page.evaluate(async (id) => {
      const [o, { api }] = await Promise.all([import("/js/offline.js"), import("/js/api.js")]);
      o.saveItem(await api.item(id), () => {}, async () => "480").catch(() => {});
    }, lib.film2.id);
    await row(page, lib.film2.id).waitFor();
    assert.match(await row(page, lib.film2.id).innerText(), /Test Film Two\s+(Getting ready|Waiting)/);
    await until(async () => (await onServer()) === "queued", "asked for on the server");
    if (paused) {
      await menu(page, row(page, lib.film2.id), "Pause");
      await row(page, lib.film2.id).filter({ hasText: "Paused" }).waitFor();
      assert.equal(await onServer(), "queued", "a pause leaves the server at it");
    }
    await menu(page, row(page, lib.film2.id), "Stop");
    await row(page, lib.film2.id).waitFor({ state: "detached" });
    await until(async () => (await onServer()) === "idle", "the server was told");
  }
}));

ui.test("an episode on a phone: its progress, then it plays with the network cut; the page says there is no connection and keeps what is here", { allow: CUT }, withPage(PHONE, async ({ page, context, lib }) => {
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route("**/stream/video/**", async (r) => { await held; r.continue().catch(() => {}); });
  await press(page, lib.e1.id);
  await row(page, lib.e1.id).waitFor();
  assert.match(await row(page, lib.e1.id).innerText(), /Test Show S1 E1/);
  release();
  await card(page, "Test Show").waitFor({ timeout: 30000 });
  await context.setOffline(true);
  await page.waitForFunction(() => /No connection/.test(document.querySelector(".dl-note:not([hidden])")?.innerText || ""));
  assert.equal(await page.locator('[data-ui="downloads.trip"]').isVisible(), false, "nothing is offered that needs a connection");
  await assertNoHorizontalOverflow(page, "no connection");
  await playCard(page, "Test Show");
  await context.setOffline(false);
}));

ui.test("opened from cold with no server: Aurora comes up on Downloads, and what is here plays", { allow: CUT }, withPage(PHONE, async ({ page, context, srv, lib, profile }) => {
  assert.equal(await save(page, lib.film1.id), "original");
  await page.waitForTimeout(800); // (the worker keeps who you are for a start with no server)
  await page.close();
  await context.setOffline(true);
  const cold = await context.newPage();
  await cold.addInitScript((id) => localStorage.setItem("aurora-profile", id), profile.id);
  await cold.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
  await playCard(cold, "Test Film One");
  await context.setOffline(false);
}));

ui.test("a show is one poster; its episodes come off one by one or all at once, and Undo brings them back", withPage(DESKTOP, async ({ page, lib }) => {
  for (const e of [lib.e1, lib.e2, lib.e3]) await save(page, e.id);
  const show = card(page, "Test Show");
  await show.filter({ hasText: "3 episodes" }).waitFor();
  await show.click();
  const takeOff = async () => {
    await page.locator('[data-ep="1x2"] .icon-btn').click();
    await page.locator(".menu-line", { hasText: "Remove from this device" }).click();
  };
  await takeOff();
  await page.click('.toast-act:text-is("Undo")'); // (an episode that has just come in may say so beside it)
  await page.waitForTimeout(6500);
  assert.equal((await all(page)).length, 3, "Undo kept it");
  await takeOff();
  await until(async () => (await all(page)).length === 2, "gone once the Undo has passed");
  await page.goBack();
  await menu(page, show, "Remove them all");
  await show.waitFor({ state: "detached" });
  await page.click('.toast-act:text-is("Undo")');
  await show.filter({ hasText: "2 episodes" }).waitFor();
}));

ui.test("what you finished goes in one press", withPage(DESKTOP, async ({ page, srv, lib, profile }) => {
  for (const f of [lib.film1, lib.e1]) await save(page, f.id);
  await srv.api.setProgress(profile, lib.film1.id, 59, 60);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click('[data-ui="downloads.clearwatched"]:has-text("Remove 1 watched")');
  await until(async () => (await all(page)).join() === lib.e1.id, "only the watched one went");
}));

ui.test("no room on the device: said before anything is fetched, with a way on; one stopped half-way leaves nothing behind", withPage(PHONE, async ({ page, lib }) => {
  await page.evaluate(() => sessionStorage.setItem("tight", "1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await press(page, lib.film1.id);
  await toastSays(page, "Not enough room on this device");
  await row(page, lib.film1.id).filter({ hasText: "Not enough room" }).waitFor();
  await menu(page, row(page, lib.film1.id), "Stop");
  await page.evaluate(() => sessionStorage.removeItem("tight"));
  await page.waitForFunction(() => !(history.state && history.state.over)); // (the menu's own step back has landed)
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await page.route("**/stream/video/**", () => {}); // never answered
  await press(page, lib.film1.id, null);
  await row(page, lib.film1.id).waitFor();
  await page.waitForTimeout(1000);
  await menu(page, row(page, lib.film1.id), "Stop");
  await until(() => page.evaluate(async () => {
    if ((await (await caches.open("aurora-media")).keys()).length) return false;
    try { const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("aurora-offline"); for await (const [, d] of base.entries()) for await (const _ of d.entries()) return false; } catch {}
    return true;
  }), "no half a film anywhere", 15000);
}, { init: () => { try { if (sessionStorage.getItem("tight")) navigator.storage.estimate = async () => ({ quota: 4 * 1024 * 1024, usage: 3 * 1024 * 1024 }); } catch {} } }));

ui.test("Fill up for a trip: what you are watching and what else there is, within the time and the room; one press brings it", withPage(PHONE, async ({ page, srv, lib, profile }) => {
  await srv.api.setProgress(profile, lib.e1.id, 20, 45);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click('[data-ui="downloads.trip"]');
  const first = page.locator('[data-ui="downloads.trip.go"]').first();
  await first.filter({ hasText: /2 hours[\s\S]*Test Show/ }).waitFor();
  assert.match(await first.innerText(), /MB$/, "and what it comes to");
  await first.click();
  await page.locator('[data-ui="download.size"]', { hasText: "Best" }).click();
  await until(async () => { const ids = await all(page); return ids.includes(lib.e1.id) && ids.includes(lib.film1.id); }, "the episode you stopped in and a film are here", 120000);
}));

ui.test("Children mode on the same device sees only its own: not on the page, not by the address; and the grown-up's copy is still there afterwards", { allow: [/403/] }, async ({ srv, freshProfile }) => {
  const [grown, kid] = [await freshProfile(), await freshProfile({ kids: { maxAge: 7 } })];
  const a = await open(ui, srv, grown, DESKTOP);
  try {
    await save(a.page, srv.lib.film1.id);
    await card(a.page, "Test Film One").waitFor();
    const b = await open(ui, srv, kid, DESKTOP, { context: a.context });
    await b.page.waitForSelector(".empty");
    assert.equal(await b.page.locator(".card").count(), 0);
    await b.go(`#/play/${srv.lib.film1.id}?offline=1`);
    await b.page.waitForTimeout(1500);
    assert.ok(!/#\/play\//.test(b.page.url()), "and it does not play by its address");
    assert.ok(await saved(a.page, srv.lib.film1.id));
  } finally { await a.context.close().catch(() => {}); }
});

// ---------- interrupted ----------
// (128 KB a part: the film is twenty of them)
const SMALL = { "aurora-offline-part-bytes": "131072" };

ui.test("a reload in the middle: it carries on by itself from what is already here, and the copy plays and seeks with the network cut", { allow: CUT }, withPage(PHONE, async ({ page, context, lib }) => {
  const asked = [];
  let reloaded = false;
  let release;
  const held = new Promise((r) => { release = r; });
  await context.route("**/stream/video/**", async (route) => {
    asked.push({ part: Number((/bytes=(\d+)/.exec(route.request().headers().range) || [])[1]) / 131072, reloaded });
    if (!reloaded && asked.length > 6) { await held; return route.abort("connectionreset").catch(() => {}); }
    route.continue().catch(() => {});
  });
  await press(page, lib.film1.id);
  await until(async () => (await parts(page)) === 6, "six parts in");
  reloaded = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  release();
  await card(page, "Test Film One").waitFor({ timeout: 60000 });
  assert.equal(await parts(page), 20, "every part, once");
  assert.deepEqual(asked.filter((x) => x.reloaded && x.part < 6), [], "nothing already here is fetched again");
  await context.setOffline(true);
  await playCard(page, "Test Film One");
  const at = await page.evaluate(async () => {
    const v = document.querySelector(".player video");
    await new Promise((r) => { v.addEventListener("seeked", r, { once: true }); v.currentTime = v.duration - 3; });
    return v.currentTime;
  });
  assert.ok(at > 50, `far ahead (${at})`);
  await context.setOffline(false);
}, { device: SMALL }));

ui.test("as Safari keeps it: the line drops in the middle, the page says it waits, and it carries on by itself", { allow: CUT }, withPage(DESKTOP, async ({ page, context, lib }) => {
  let down = false;
  let seen = 0;
  await context.route("**/stream/video/**", (route) => {
    if (++seen === 5) down = true;
    if (down) return route.abort("connectionreset").catch(() => {});
    route.continue().catch(() => {});
  });
  await press(page, lib.film1.id);
  await row(page, lib.film1.id).filter({ hasText: "Waiting for the connection" }).waitFor();
  down = false;
  await card(page, "Test Film One").waitFor({ timeout: 60000 });
  assert.equal((await saved(page, lib.film1.id)).store, "cache");
}, { device: { ...SMALL, "aurora-offline-opfs": "0" } }));

// ---------- keep the next episode with me ----------
ui.test("an episode of mine watched to the end: the next one downloads by itself, once, and nothing is taken away", withPage(PHONE, async ({ page, lib }) => {
  const engine = (what) => page.evaluate(async (w) => { const o = await import("/js/offline.js"); return w === "on" ? o.smartNext.set(true) : o.smartNext.check(); }, what);
  await save(page, lib.e1.id);
  await engine("on");
  await page.evaluate((x) => { location.hash = `#/play/${x}?offline=1`; }, lib.e1.id);
  await plays(page);
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.currentTime = v.duration - 1.5; });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !v || v.ended || v.currentTime >= v.duration - 0.6; });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { location.hash = "#/downloads"; });
  await until(async () => (await all(page)).includes(lib.e2.id), "episode 2 is here");
  assert.equal((await saved(page, lib.e2.id)).quality, "original", "the same size as the one watched");
  await engine("check");
  assert.equal(await job(page), null, "not started again");
  assert.ok((await all(page)).includes(lib.e1.id), "episode 1 stays");
}));

ui.run({ concurrency: 2 });
