// Pages for the offline tests. They need their service worker (it is what
// plays a copy saved on the device), so they make their own browser contexts
// instead of the suite's.
"use strict";
const filmSizes = require("./film-sizes");

// const open = opener(ui);
// open(srv, profile, viewport, o) -> { context, page, errors, go }
//   o.context  the same browser again (a second tab, a later visit)
//   o.hash     go there and wait until the worker looks after the page
//   o.set      localStorage of the device, set before every load. The page's own
//              loop fetches the parts, not the browser's Background Fetch, unless
//              it says otherwise.
//   o.init     more for the page to run before its own code
//   go(hash, selector)   there, and wait for the selector
const opener = (ui) => async (srv, profile, viewport, { context = null, hash = null, set = {}, init = null } = {}) => {
  const phone = viewport.width < 600;
  const ctx = context || await ui.browser.newContext({ viewport, serviceWorkers: "allow", ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  if (!context) await ctx.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.stack) || e)));
  await page.addInitScript(({ id, set }) => {
    try {
      for (const [k, v] of Object.entries(set)) localStorage.setItem(k, v);
      if (sessionStorage.getItem("ui-test-seeded")) return;
      sessionStorage.setItem("ui-test-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-kbd-hint", "1");
    } catch {}
  }, { id: profile.id, set: { "aurora-offline-bg": "0", ...set } });
  await page.addInitScript(filmSizes);
  if (init) await page.addInitScript(init);
  const go = async (hash, selector = "#app .screen") => {
    if (!page.url().startsWith(srv.url)) await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    else await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForSelector(selector, { timeout: 30000 });
  };
  if (hash) { await go(hash); await controlled(page); }
  return { context: ctx, page, errors, go };
};
const controlled = (page) => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });

const until = async (fn, what, ms = 60000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

// "How big should downloads be?" (asked once on a device): one press on `label`
const pick = (page, label) => page.locator('.pick-one [data-ui="download.size"]', { hasText: label }).first().click();
// a copy on the device, the way a press makes it -> its quality
const save = (page, id, quality = "original") => page.evaluate(async ({ id, quality }) => {
  const o = await import("/js/offline.js");
  const { api } = await import("/js/api.js");
  const s = await o.saveItem(await api.item(id), () => {}, async (opts) => (opts.some((x) => x.quality === quality) ? quality : opts[0].quality));
  return s && s.quality;
}, { id, quality });
const listSaved = (page) => page.evaluate(async () => (await (await import("/js/offline.js")).listSaved()).map(({ id, title, showTitle, quality }) => ({ id, title, showTitle, quality })));
const savedIds = async (page) => (await listSaved(page)).map((s) => s.id);
// (a record still `pending` is a save whose parts are landing, not a saved copy)
const savedRecord = (page, id) => page.evaluate(async (x) => { const r = await (await import("/js/offline.js")).getSaved(x); return r && !r.pending ? r : null; }, id);

module.exports = { opener, controlled, until, pick, save, listSaved, savedIds, savedRecord };
