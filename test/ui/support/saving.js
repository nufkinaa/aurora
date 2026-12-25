"use strict";
// Pages that keep films on the device: a real service worker (it is what plays a copy), someone
// signed in, and the few things every offline test does there.
const assert = require("node:assert/strict");
const filmSizes = require("./film-sizes");

const until = async (fn, what, ms = 60000) => {
  for (const end = Date.now() + ms; ;) {
    if (await Promise.resolve().then(fn).catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const controlled = (page) => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });

// device: what this browser keeps in localStorage before Aurora starts ({ key: value }).
const open = async (ui, srv, profile, viewport, { context = null, device = {}, init = null, workers = "allow" } = {}) => {
  const phone = viewport.width < 600;
  const ctx = context || await ui.browser.newContext({ viewport, serviceWorkers: workers, ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  if (!context) await ctx.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (r) => r.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.stack) || e)));
  await page.addInitScript(({ id, device }) => {
    try {
      for (const [k, v] of Object.entries(device)) localStorage.setItem(k, v);
      if (sessionStorage.getItem("ui-test-seeded")) return;
      sessionStorage.setItem("ui-test-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-kbd-hint", "1");
    } catch {}
  }, { id: profile.id, device: { "aurora-offline-bg": "0", ...device } });
  await page.addInitScript(filmSizes);
  if (init) await page.addInitScript(init);
  const go = async (hash, selector = "#app .screen") => {
    if (!page.url().startsWith(srv.url)) await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    else await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForSelector(selector, { timeout: 30000 });
  };
  await go("#/downloads");
  if (workers === "allow") await controlled(page);
  return { context: ctx, page, errors, go };
};

// Download pressed, as a title's page and an episode's row press it, and the size answered (it
// is asked once a device). -> once the question is gone
const press = async (page, id, size = "Best") => {
  await page.evaluate(async (x) => {
    const [{ download }, { api }] = await Promise.all([import("/js/offlineButtons.js"), import("/js/api.js")]);
    const item = await api.item(x);
    download(item);
  }, id);
  if (!size) return;
  await page.locator('[data-ui="download.size"]', { hasText: new RegExp(`^${size}`) }).click();
  await page.waitForSelector('[data-ui="download.size"]', { state: "detached" });
};
// a copy as the engine makes it, nothing asked. -> its size word
const save = (page, id, quality = "original") => page.evaluate(async ({ id, quality }) => {
  const [o, { api }] = await Promise.all([import("/js/offline.js"), import("/js/api.js")]);
  const s = await o.saveItem(await api.item(id), () => {}, async (opts) => (opts.some((x) => x.quality === quality) ? quality : opts[0].quality));
  return s && s.quality;
}, { id, quality });
// (a record still `pending` is a copy whose parts are landing)
const saved = (page, id) => page.evaluate(async (x) => { const r = await (await import("/js/offline.js")).getSaved(x); return r && !r.pending ? r : null; }, id);
const all = (page) => page.evaluate(async () => (await (await import("/js/offline.js")).listSaved()).map((s) => s.id));
const job = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("aurora-offline-jobs") || "[]")[0] || null);
// what is left of any copy, wherever the browser keeps it: its cache, or its file system
const parts = (page) => page.evaluate(async () => {
  let n = (await (await caches.open("aurora-media")).keys()).filter((r) => r.url.includes("/offline/part/")).length;
  try {
    const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("aurora-offline");
    for await (const [, dir] of base.entries()) for await (const [name] of dir.entries()) if (/^\d+$/.test(name)) n++;
  } catch {}
  return n;
});
// it plays, and from this device
const plays = (page) => page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.5 && /\/offline\/media\//.test(v.currentSrc); }, null, { timeout: 30000 });
const row = (page, id) => page.locator(`.dl-row[data-key="d:${id}"]`);
const card = (page, name) => page.locator('.card[data-ui="saved.open"]', { hasText: name });
// from its poster on Downloads: its page opens, and Play plays it
const playCard = async (page, name) => { await card(page, name).click({ timeout: 30000 }); await page.locator('[data-ui="detail.play"]').click(); await plays(page); };
const menu = async (page, host, line) => { await page.locator(".menu-line").first().waitFor({ state: "detached" }); await host.locator('[data-ui="downloads.more"]').click(); await page.locator(".menu-line", { hasText: line }).click(); };

module.exports = { open, until, controlled, press, save, saved, all, job, parts, plays, row, card, playCard, menu, assert };
