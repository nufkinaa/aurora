// Saving to a PHONE (elia, 2026-10-20: "phone is the second most popular
// platform so it has to be fast, stable and polished").
//
// The report: on his iPhone, an episode's offline button → Original "just
// says 'Preparing on the server' and does not start the download". The
// server had ONE slot for every copy, and a play-ready copy made ahead of
// time after a download held it while somebody's stream was being encoded;
// the person's ten-second repackaging waited behind it, saying nothing
// (src/media/offline.js, test/offline-queue.test.js). This server is put in
// that state on purpose (support/offline-busy.js): a viewer encode that does
// not end, and a made-ahead copy of Test Film Two waiting for the encoder.
//
// And what a phone is offered: Save offline (kept inside Aurora, playable with
// no server) wherever it used to be handed the raw file (on an iPhone that
// went to Files, outside Aurora, with no progress here) — a title's Download
// and an episode's menu. A computer has both.
//
// These pages have a service worker (it is what plays a saved copy), so they
// make their own contexts instead of the suite's.
const path = require("path");
const fs = require("fs");
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const ui = suite({
  server: { preload: [path.join(__dirname, "support", "offline-busy.js")], env: { UI_OFFLINE_BUSY: "1" } },
});
const SMALL = { width: 375, height: 667 };
const SHOTS = path.join(__dirname, "..", "..", "docs", "qa", "phone-offline");
const shot = async (page, name) => {
  if (!process.env.UI_SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `test-${name}.png`) }).catch(() => {});
};

const seedSignIn = async (page, profile) => {
  await page.addInitScript(({ id }) => {
    try {
      if (sessionStorage.getItem("ui-test-seeded")) return;
      sessionStorage.setItem("ui-test-seeded", "1");
      localStorage.setItem("aurora-profile", id);
      localStorage.setItem("aurora-kbd-hint", "1");
    } catch {}
  }, { id: profile.id });
};

// A page with its service worker, as a phone (touch, coarse pointer) or a computer.
const open = async (srv, profile, viewport, { init = null } = {}) => {
  const phone = viewport.width < 600;
  const context = await ui.browser.newContext({ viewport, serviceWorkers: "allow", ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.stack) || e)));
  await seedSignIn(page, profile);
  if (init) await page.addInitScript(init);
  const go = async (hash, selector = "#app .screen") => {
    if (!page.url().startsWith(srv.url)) await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
    else await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForSelector(selector, { timeout: 30000 });
  };
  return { context, page, errors, go };
};
const controlled = (page) => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
const pick = async (page, label) => {
  await page.waitForSelector(".offline-sheet .offline-opt");
  await page.locator(".offline-sheet .offline-opt", { hasText: label }).first().click();
};

ui.test("the iPhone report: Original is saved in seconds while the server is busy with somebody's stream and a copy made ahead of time — never 'Preparing' for ever", async ({ srv, freshProfile }) => {
  const { context, page, errors, go } = await open(srv, await freshProfile(), PHONE);
  try {
    // the server is in the reported state: a made-ahead copy of this very film waits for the encoder
    const film = srv.lib.film2; // an MKV: Original is a repackaging (video copied, sound to AAC)
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]:not([disabled])');
    await controlled(page);
    const btn = page.locator('[data-ui="detail.offline"]').first();
    const t0 = Date.now();
    await btn.click();
    await pick(page, "Original");
    await page.waitForFunction(() => /Downloaded/.test(document.querySelector('[data-ui="detail.offline"]').textContent), null, { timeout: 30000 });
    const secs = (Date.now() - t0) / 1000;
    assert.ok(secs < 25, `saved in ${secs.toFixed(1)} s`);
    assert.ok(srv.log().some((l) => /\[offline\] ready \w+ at original/.test(l)), "the server made the copy");
    // it is on the device, and the made-ahead copy is still waiting (nothing was lost)
    await go("#/saved", ".saved-section");
    await page.locator(".saved-section .dl-row", { hasText: film.title }).waitFor();
    const ahead = await srv.api.get(`/api/offline/status/${film.id}?q=1080`);
    assert.equal(ahead.state, "queued");
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("a save that has to wait says why — on the title, My downloads and On this device, with a moving bar and Cancel; Cancel stops it on the server too", async ({ srv, freshProfile }) => {
  const { context, page, errors, go } = await open(srv, await freshProfile(), PHONE);
  try {
    const film = srv.lib.film1;
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]:not([disabled])');
    await controlled(page);
    const btn = page.locator('[data-ui="detail.offline"]').first();
    await btn.click();
    await pick(page, "480p"); // an encode: it waits while somebody's stream is being encoded
    await page.waitForFunction(() => /Waiting/.test(document.querySelector('[data-ui="detail.offline"]').textContent), null, { timeout: 15000 });
    const row = page.locator('.device-job[data-state="preparing"]');
    for (const [hash, heading] of [["#/downloads", /Saving to this device/], ["#/saved", /Saving now/]]) {
      await go(hash, ".device-jobs:not(.hidden) .device-job");
      assert.match(await page.locator(".device-jobs .row-title").innerText(), heading);
      const text = await row.innerText();
      assert.match(text, /Waiting for the server/);
      assert.match(text, /converting somebody's stream/);
      const bar = await row.locator(".dl-bar.dl-bar-idle").boundingBox();
      assert.ok(bar && bar.height >= 2 && bar.width > 100, "a bar that shows it is alive");
      const cancel = await row.locator("button", { hasText: "Cancel" }).boundingBox();
      assert.ok(cancel && cancel.height >= 40, "Cancel is a real tap target");
      await shot(page, `waiting-${hash.slice(2)}`);
    }
    // On this device: the save under way comes before Your files' picker (it was below the fold)
    const order = await page.evaluate(() => [".saving-host", ".lf"].map((s) => (document.querySelector(s) || { getBoundingClientRect: () => ({ top: -1 }) }).getBoundingClientRect().top));
    assert.ok(order[0] >= 0 && order[0] < order[1], `Saving now above Your files (${order})`);
    assert.ok(order[0] < 844, "and on the first screen");
    const status = await srv.api.get(`/api/offline/status/${film.id}?q=480`);
    assert.equal(status.state, "queued");
    assert.equal(status.wait.reason, "viewers");
    await row.locator("button", { hasText: "Cancel" }).click();
    await page.waitForSelector(".device-jobs.hidden", { state: "attached" });
    await pollPage(page, async (id) => (await (await fetch(`/api/offline/status/${id}?q=480`)).json()).state === "idle", film.id, { timeout: 10000 });
    assert.ok(srv.log().some((l) => new RegExp(`${film.id} at 480: cancelled`).test(l)), "the server was told");
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

for (const [name, viewport] of [["phone", PHONE], ["computer", DESKTOP]]) {
  const phone = viewport.width < 600;
  ui.test(`${name}: Download keeps it inside Aurora, from the title and from an episode's menu${phone ? "; no raw file on a phone" : "; the raw file is there too, in More"}`, async ({ srv, freshProfile }) => {
    const { context, page, errors, go } = await open(srv, await freshProfile(), viewport);
    try {
      const has = (ui) => page.locator(`.menu [data-ui="${ui}"]`).count();
      const menu = async (button) => { await page.locator(button).click(); await page.locator(".menu").waitFor(); };
      const shut = async () => { await page.keyboard.press("Escape"); await page.locator(".menu").waitFor({ state: "detached" }); };
      await go(`#/show/${srv.lib.show.id}`, "[data-ep]");
      await menu('[data-ep="1x1"] .icon-btn');
      assert.equal(await has("detail.episode.offline"), 1);
      await shut();
      await menu('[data-ui="detail.season.open"]');
      assert.equal(await has("detail.offline.choose"), 1);
      assert.equal(await has("detail.download.device"), phone ? 0 : 1);
      await shut();
      await go(`#/movie/${srv.lib.film1.id}`, '[data-ui="detail.offline"]:not([disabled])');
      await menu('[data-ui="detail.more"]');
      assert.equal(await has("detail.download.device"), phone ? 0 : 1);
      assert.deepEqual(errors, []);
    } finally {
      await context.close().catch(() => {});
    }
  });
}

ui.test("phone 375: an episode saved from its menu (progress there and in My downloads), played with the network cut, and removed only by saying so", { allow: [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/] }, async ({ srv, freshProfile }) => {
  const { context, page, errors, go } = await open(srv, await freshProfile(), SMALL);
  try {
    const inMenu = async () => {
      await page.locator('[data-ep="1x1"] .icon-btn').click();
      const line = page.locator('.menu [data-ui="detail.episode.offline"]');
      await line.waitFor();
      return line;
    };
    await go(`#/show/${srv.lib.show.id}`, "[data-ep]");
    await controlled(page);
    // the bytes held back: the save is seen under way
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route("**/stream/video/**", async (route) => { await held; route.continue().catch(() => {}); });
    await (await inMenu()).click();
    await pick(page, "Original");
    await pollPage(page, async () => (await import("/js/offline.js")).listJobs().length > 0);
    assert.match(await (await inMenu()).innerText(), /%|Waiting/);
    await page.keyboard.press("Escape");
    await go("#/downloads", '.device-job[data-state="saving"]');
    assert.match(await page.locator(".device-job").innerText(), /Test Show · S1 E1[\s\S]*Saving to this device · \d+%/);
    assert.equal(await page.locator(".device-job .dl-bar").count(), 1);
    assert.match(await page.locator(".dl-empty .empty-title").innerText(), /Nothing downloading to the server/, "the server's empty list does not contradict the save above it");
    await shot(page, "episode-saving-downloads");
    release();
    await page.unroute("**/stream/video/**");
    await page.waitForSelector(".device-jobs.hidden", { state: "attached", timeout: 30000 });
    // played from the device, with no network at all
    await go("#/saved", '[data-ui="saved.play"]');
    assert.match(await page.locator(".saved-section .dl-row").innerText(), /Test Show · S1 E1/);
    await context.setOffline(true);
    await page.locator('[data-ui="saved.play"]').first().click();
    await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && !v.paused && v.currentTime > 1; }, null, { timeout: 30000 });
    assert.match(await page.evaluate(() => document.querySelector(".player video").currentSrc), /\/offline\/media\//);
    await shot(page, "episode-offline-playing");
    await context.setOffline(false);
    // the menu says it is here; pressing that removes nothing by itself
    await go(`#/show/${srv.lib.show.id}`, "[data-ep]");
    const line = await inMenu();
    assert.match(await line.innerText(), /Downloaded/);
    await line.click();
    await page.locator("#toasts .toast-act", { hasText: "Remove" }).click();
    await page.locator("#toasts .toast", { hasText: "Removed from this device" }).waitFor();
    assert.doesNotMatch(await (await inMenu()).innerText(), /Downloaded/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("phone: no room on the device says so before anything is fetched; a save cancelled half-way leaves nothing behind", async ({ srv, freshProfile }) => {
  // a browser with 1 MB to spare
  const tight = () => {
    try {
      if (!sessionStorage.getItem("tight")) return;
      navigator.storage.estimate = async () => ({ quota: 4 * 1024 * 1024, usage: 3 * 1024 * 1024 });
    } catch {}
  };
  const { context, page, errors, go } = await open(srv, await freshProfile(), PHONE, { init: tight });
  try {
    const film = srv.lib.film1;
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]:not([disabled])');
    await controlled(page);
    await page.evaluate(() => sessionStorage.setItem("tight", "1"));
    await page.reload({ waitUntil: "domcontentloaded" });
    const btn = page.locator('[data-ui="detail.offline"]').first();
    await btn.waitFor();
    await btn.click();
    await pick(page, "Original");
    await page.locator("#toasts .toast", { hasText: /enough room on this device/ }).first().waitFor();
    await go("#/saved", '.device-job[data-state="failed"]');
    assert.match(await page.locator(".device-job").innerText(), /Didn't save[\s\S]*not enough room on this device[\s\S]*Try a smaller size/);
    assert.equal(await page.locator(".device-job button", { hasText: "Retry" }).count(), 1);
    await shot(page, "storage-full");
    await page.locator(".device-job button", { hasText: "Dismiss" }).click();
    await page.evaluate(() => sessionStorage.removeItem("tight"));
    await page.reload({ waitUntil: "domcontentloaded" });
    // cancelled while the bytes come in
    await page.route("**/stream/video/**", () => {}); // never answered
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
    await btn.click();
    await pick(page, "Original");
    await go("#/saved", '.device-job[data-state="saving"]');
    await page.locator(".device-job button", { hasText: "Cancel" }).click();
    await page.waitForSelector(".device-jobs.hidden", { state: "attached" });
    await page.locator("#toasts .toast", { hasText: "Save cancelled" }).first().waitFor();
    // (the clear-up runs on after the job is gone and the toast is up: the
    // record, then the subtitles saved before the picture — on a Linux runner
    // the two subtitle entries were still there when this was asked at once)
    const leftHere = () => page.evaluate(async () => {
      const cache = (await caches.open("aurora-media").then((c) => c.keys())).map((r) => new URL(r.url).pathname);
      // …nor in the browser's file system (where Chrome saves since round 2)
      let files = 0;
      try { const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("aurora-offline"); for await (const [, d] of base.entries()) for await (const _ of d.entries()) files++; } catch {}
      return { cache, files };
    });
    let left = await leftHere();
    for (const end = Date.now() + 10000; (left.cache.length || left.files) && Date.now() < end; left = await leftHere()) await page.waitForTimeout(200);
    assert.deepEqual(left.cache, [], "no half a film in the cache");
    assert.equal(left.files, 0, "no half a film in the file system");
    assert.equal(await page.locator(".saved-section .dl-row").count(), 0);
    await page.unroute("**/stream/video/**");
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.run({ concurrency: 2 });
