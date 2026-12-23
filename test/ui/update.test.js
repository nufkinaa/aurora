// An update of the website under people who use it (public/sw.js, index.html, js/router.js): nobody
// stays on a version that is broken, nobody loses what they are typing, and a page never runs with
// code of another day.
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE, waitForScreen } = require("./helpers");
const { opener, until } = require("./support/offline-page");
const { SHELL_RECHECK_MS } = require("../../src/lib/assetver");

const ui = suite({ server: { ownCode: true } }); // (the updates are written into its public/)
const open = opener(ui);

const inCopy = (page, f) => page.evaluate(async (f) => { const r = await (await caches.open("aurora-shell-v1")).match(f); return r ? r.text() : null; }, f);
// The server has another main.js from here on. The old page is asked for BEFORE the file is written: the
// server hands out a page it wrote less than SHELL_RECHECK_MS ago and writes a new one for whoever comes
// later, so the first answer after the change is the old page or the new one, as it happens.
const release = async (srv, change) => {
  const f = path.join(srv.code, "public", "js", "main.js");
  const was = fs.readFileSync(f, "utf8");
  const boot = async () => /boot\.pack\.js\?v=(\w+)/.exec(await (await fetch(srv.url)).text())[1];
  let before;
  await until(async () => (before = await boot()), "the server has a page with its packs");
  await new Promise((r) => setTimeout(r, SHELL_RECHECK_MS + 100)); // (as a release comes: the last visit is a while ago)
  fs.writeFileSync(f, change(was));
  await until(async () => (await boot()) !== before, "the server has the new page");
  return () => release(srv, () => was);
};

ui.test("a release that dies at its start, then the repair: a device that keeps the broken page is over at the first visit", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  // (a context of its own, without the fence: with a route in it Chrome keeps nothing and asks for everything anew)
  const context = await ui.browser.newContext({ viewport: PHONE, serviceWorkers: "allow" });
  const main = path.join(srv.code, "public", "js", "main.js"), sound = fs.readFileSync(main);
  try {
    const { page } = await open(srv, profile, PHONE, { context, hash: "#/" });
    await until(() => inCopy(page, "/__shell-version"), "a whole copy");
    const first = await inCopy(page, "/");
    const repair = await release(srv, (s) => `throw new Error("this release is broken");\n${s}`);
    const visit = async () => { const v = await open(srv, profile, PHONE, { context }); await v.page.goto(`${srv.url}/`, { waitUntil: "load" }); return v.page; };
    const one = await visit();
    await until(async () => (await inCopy(one, "/")) !== first, "the broken one is what the device keeps");
    await one.reload({ waitUntil: "load" });
    assert.equal(await one.locator("#app > *").count(), 0, "it is broken");
    await one.close();
    await repair();
    const two = await visit();
    await waitForScreen(two, { timeout: 20000 });
  } finally {
    if (!sound.equals(fs.readFileSync(main))) fs.writeFileSync(main, sound); // (the tests after this one share the server)
    await context.close();
  }
});

ui.test("a browser without import maps keeps the modules it loads, each once: Downloads opens with no server there", async ({ srv, freshProfile }) => {
  const context = await ui.browser.newContext({ viewport: PHONE, serviceWorkers: "allow" });
  try {
    await context.route(`${srv.url}/`, async (route) => { // (what such a browser makes of the page)
      const res = await route.fetch();
      route.fulfill({ response: res, body: (await res.text()).replace(/<script type="importmap">.*?<\/script>/, "").replace(/L=m\?/, "L=0?") });
    });
    const asked = [];
    context.on("request", (r) => asked.push(r.url().slice(srv.url.length)));
    const { page } = await open(srv, await freshProfile(), PHONE, { context, hash: "#/" });
    await until(() => inCopy(page, "/__shell-version"), "a whole copy");
    const files = await page.evaluate(async () => (await (await caches.open("aurora-shell-v1")).keys()).map((r) => new URL(r.url).pathname));
    for (const f of ["/js/main.js", "/js/screens/downloads.js", "/js/offlineUi.js", "/js/ui.js"]) assert.ok(files.includes(f), `${f} is in the copy`);
    assert.deepEqual(files.filter((f) => /\.pack\.js$/.test(f)), []);
    assert.deepEqual(asked.filter((u) => /\.js\?v=|\.pack\.js/.test(u)), [], "nothing is loaded under a second address");
  } finally { await context.close(); }
});

const tell = (page) => page.evaluate(() => { window.__same = true; navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "newer" } })); });
const same = (page) => page.evaluate(() => !!window.__same);

ui.test("told of an update: not while somebody types, not from under a sheet; at the next change of screen after that", { viewport: DESKTOP }, async ({ page, signIn, freshProfile, goto, lib }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await tell(page);
  await page.click("#find");
  await page.keyboard.type("test film", { delay: 90 }); // (the first letter changes the screen)
  await page.waitForSelector("#app .screen .card");
  assert.equal(await page.inputValue("#find"), "test film");
  assert.ok(await same(page), "the page that was typed into is still there");
  await page.fill("#find", "");
  await page.evaluate(() => { document.activeElement.blur(); location.hash = "#/movies"; });
  await page.waitForFunction(() => !window.__same);
  await waitForScreen(page);
  assert.equal(await page.evaluate(() => location.hash), "#/movies", "over, on the screen that was asked for");
  // a sheet
  await tell(page);
  await page.evaluate(async (id) => { (await import("/js/ui.js")).openModal?.({ title: "A sheet", body: document.createElement("p") }); if (!document.querySelector(".ui-overlay")) document.body.append(Object.assign(document.createElement("div"), { className: "ui-overlay" })); location.hash = `#/movie/${id}`; }, lib.film1.id);
  await page.waitForTimeout(700);
  assert.ok(await same(page));
});

ui.test("an open page and code of another day: the page is loaded anew by itself, on the title that was pressed", { allow: [/does not provide an export named/, /Failed to load resource/] }, async ({ page, context, srv, signIn, freshProfile, goto, lib }) => {
  await signIn(await freshProfile());
  for (const wrong of [{ contentType: "text/javascript", body: 'import { aNameOfTomorrow } from "/js/ui.js"; export const renderTitle = aNameOfTomorrow;' }, { status: 404, body: "Not found" }]) {
    let old = true;
    await page.route(/\/js\/title\.pack\.js/, (route) => (old ? route.fulfill(wrong) : route.continue()));
    await goto("#/movies");
    await page.evaluate(() => { window.__same = true; sessionStorage.removeItem("aurora-mixed-reload"); });
    page.once("framenavigated", () => {});
    page.on("request", (r) => { if (r.isNavigationRequest()) old = false; });
    await page.evaluate((id) => { location.hash = `#/movie/${id}`; }, lib.film1.id);
    await page.waitForFunction(() => !window.__same);
    await page.waitForSelector('#app .screen h1, #app .screen [data-ui="detail.play"]');
    await page.unroute(/\/js\/title\.pack\.js/);
    await page.goto("about:blank");
  }
});

ui.run({ concurrency: 1 });
