// What a person SEES of offline watching on the website (offline-look, 2026-11-10):
//   · "On this device" as a home of its own — nothing yet: two lines that
//     teach and what is worth having, one press each; with copies: a show's
//     episodes together and in order, the next one first, the room on the
//     device, "Remove watched" in one press, Remove with Undo, the "Keep the
//     next episode ready" switch
//   · "Pack for a trip": pick how long, what Aurora proposes (what you are in
//     the middle of — ticked; what is only new — offered, never ticked by
//     itself), the total, one press saves
//   · the one mark on a poster card, only when the device has a copy
// The machinery (js/offline.js) has its own tests: offline*.test.js.
const assert = require("node:assert/strict");
const { suite, DESKTOP } = require("./helpers");

const ui = suite();

const open = async (srv, profile, viewport, hash = "#/saved") => {
  const phone = viewport.width < 600;
  const context = await ui.browser.newContext({ viewport, serviceWorkers: "allow", ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.stack) || e)));
  // (the private instance has no way out: its routes that ask the outside world answer 502/404 — as helpers.js allows)
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const where = (m.location() && m.location().url) || "";
    if (where && !where.startsWith(srv.url) && /Failed to load resource/.test(m.text())) return;
    if (/Failed to load resource.*\/(api\/(discover|catalog|torrents|xray|segments|subtitles|popular|ai)\b|img\/(ext|poster|meta)\b)/.test(`${m.text()} ${where}`)) return;
    errors.push(`console: ${m.text()} (${where})`);
  });
  await page.addInitScript(({ id }) => {
    try {
      localStorage.setItem("aurora-offline-bg", "0");
      if (sessionStorage.getItem("ui-test-seeded")) return;
      sessionStorage.setItem("ui-test-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-kbd-hint", "1");
    } catch {}
  }, { id: profile.id });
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
// a copy on the device, the way a press makes it (Original: the file as it is)
const save = (page, id) => page.evaluate(async (x) => {
  const o = await import("/js/offline.js");
  const { api } = await import("/js/api.js");
  const s = await o.saveItem(await api.item(x), () => {}, async (opts) => (opts.some((q) => q.quality === "original") ? "original" : opts[0].quality));
  return !!s;
}, id);
const savedIds = (page) => page.evaluate(async () => (await (await import("/js/offline.js")).listSaved()).map((s) => s.id));
const repaint = async (page) => {
  await page.evaluate(() => { location.hash = "#/"; });
  await page.waitForSelector("#app .screen:not(.saved-screen)", { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => { location.hash = "#/saved"; });
  await page.waitForSelector(".saved-section", { timeout: 20000 });
};
const pickOriginal = async (page) => {
  await page.waitForSelector(".offline-sheet .offline-opt");
  await page.locator(".offline-sheet .offline-opt", { hasText: "Original" }).first().click();
};

ui.test("in the player: Settings has Save to this device — one press, the size, and the row then says the film is here", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, DESKTOP);
  try {
    await page.evaluate((id) => { location.hash = `#/play/${id}`; }, srv.lib.film2.id);
    await page.waitForSelector(".player");
    const openSettings = async () => {
      await until(() => page.evaluate(() => {
        if (document.querySelector('.player [data-ui="player.offline"]')) return true;
        const b = document.querySelector('.player [data-ui="player.settings.open"]');
        if (b) b.click();
        return false;
      }), "the Settings menu with its Save row");
    };
    await openSettings();
    const row = page.locator('.player [data-ui="player.offline"]');
    assert.equal(await row.getAttribute("data-state"), "none");
    assert.match(await row.innerText(), /Save to this device[\s\S]*plays with no connection/);
    await row.click();
    // the menu steps aside for the size sheet
    await pickOriginal(page);
    await until(async () => (await savedIds(page)).includes(srv.lib.film2.id), "the film on the device");
    assert.equal(await page.locator('.player [data-ui="player.offline"]').count(), 0, "the menu closed on the press");
    await openSettings();
    await until(async () => (await row.getAttribute("data-state")) === "saved", "the row says saved");
    assert.match(await row.innerText(), /Saved on this device[\s\S]*Remove/);
    assert.match((await row.getAttribute("aria-label")) || (await row.innerText()), /Saved on this device|Remove from this device/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("a kids profile on the same device: the grown-up's copy is not on its place, not on a poster, not in its nav — and is still there for the grown-up afterwards", async ({ srv, freshProfile }) => {
  const grown = await freshProfile();
  const kid = await freshProfile({ kids: { maxAge: 7 } });
  const { context, page, errors } = await open(srv, grown, DESKTOP);
  const as = async (profile, hash) => {
    await page.evaluate((id) => { localStorage.setItem("aurora-profile", id); }, profile.id);
    await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app .screen", { timeout: 30000 });
  };
  try {
    assert.ok(await save(page, srv.lib.film1.id));
    await repaint(page);
    await page.waitForSelector(".dev-row");
    // the same browser, the child's profile
    await as(kid, "#/saved");
    await page.waitForSelector(".saved-section, .saved-empty", { timeout: 20000 });
    await until(() => page.evaluate(() => !!document.querySelector(".saved-empty")), "the child's place is empty");
    assert.deepEqual(await page.evaluate(async () => { const { state } = await import("/js/state.js"); return state.profile && { id: state.profile.id, kids: !!state.profile.kids }; }), { id: kid.id, kids: true }, "the page is the child's");
    assert.equal(await page.locator(".dev-row, .dev-group").count(), 0, "none of the grown-up's copies");
    const words = await page.locator(".saved-screen").innerText();
    assert.doesNotMatch(words, /Test Film One/);
    assert.doesNotMatch(words, /saved here/, "no count of somebody else's copies");
    await page.evaluate(() => { location.hash = "#/movies"; });
    await page.waitForSelector("#app .screen:not(.saved-screen)");
    await page.waitForTimeout(1500); // (the marks come a moment after the cards)
    assert.equal(await page.locator('#app .dev-mark[data-state="saved"]').count(), 0, "no mark on a poster");
    assert.equal(await page.locator('#nav-saved .dev-mark[data-state="saved"], .nav-dev-ring[data-state="saved"]').count(), 0, "no mark in the nav");
    // nothing was taken away: the grown-up still has it
    await as(grown, "#/saved");
    await page.waitForSelector(".dev-row", { timeout: 20000 });
    assert.match(await page.locator(".dev-row").first().innerText(), /Test Film One/);
    assert.deepEqual(await savedIds(page), [srv.lib.film1.id]);
    // (the test changes profile by hand, not through the picker: on the way back the
    // first questions for the grown-up go out before its door is opened again)
    assert.deepEqual(errors.filter((e) => !(/403/.test(e) && e.includes(`/api/profiles/${grown.id}/`))), []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.run({ concurrency: 1 });
