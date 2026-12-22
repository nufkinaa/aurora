// Watching with no connection: what is saved on this device (js/offline.js,
// the worker that plays it, "On this device" in More).
//   - A save survives what browsers and phones do to pages: it is made in parts,
//     and after a reload, a closed tab or a dropped line it carries on from the
//     first missing one. (The test films are small: 128 KB parts here, so a
//     2.6 MB film is 20.)
//   - The copy plays and seeks with the network cut; what was watched on a plane
//     reaches the server afterwards, for the right person.
//   - A kids profile on the same device never sees a grown-up's copies.
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");
const { opener, controlled, until, pick, save, listSaved, savedIds, savedRecord } = require("./support/offline-page");

const ui = suite();
const open = opener(ui);
const PART = 131072;
const PARTS = { "aurora-offline-part-bytes": String(PART) };
const OFFLINE = [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/, /net::ERR/];

// the parts of the copy, wherever they are: the browser's file system, or its cache (Safari, Firefox)
const partCount = (page) => page.evaluate(async () => {
  let n = (await (await caches.open("aurora-media")).keys()).filter((r) => r.url.includes("/offline/part/")).length;
  try {
    const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("aurora-offline");
    for await (const [, dir] of base.entries()) for await (const [name] of dir.entries()) if (/^\d+$/.test(name)) n++;
  } catch {}
  return n;
});
const jobState = (page) => page.evaluate(() => (JSON.parse(localStorage.getItem("aurora-offline-jobs") || "[]")[0] || {}).state || null);

// ---------- a save that is interrupted ----------
ui.test("phone: a reload in the middle of a save — it carries on by itself from the parts already here, not from zero; the copy then plays and seeks with the network cut", { allow: OFFLINE }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const film = srv.lib.film1;
  const { context, page, errors, go } = await open(srv, profile, PHONE, { set: PARTS });
  try {
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
    await controlled(page);
    // the parts' requests: counted, and after six the line "freezes"
    const ranges = [];
    let release;
    const held = new Promise((r) => { release = r; });
    await context.route("**/stream/video/**", async (route) => {
      const r = route.request().headers().range || "";
      ranges.push({ r, afterReload: reloaded });
      // the seventh part on: held (the line "freezes") until the page is gone
      if (!reloaded && ranges.length > 6) { await held; return route.abort("connectionreset").catch(() => {}); }
      route.continue().catch(() => {});
    });
    let reloaded = false;
    await page.locator('[data-ui="detail.offline"]').first().click();
    await pick(page, "Original");
    await until(async () => (await partCount(page)) >= 6, "six parts in");
    const before = await partCount(page);
    assert.equal(before, 6, `${before} parts in before the reload`);
    reloaded = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    release();
    // nobody presses anything: it carries on
    await until(async () => !!(await savedRecord(page, film.id)), "the save to finish by itself", 60000);
    const rec = await savedRecord(page, film.id);
    assert.equal(rec.format, 2);
    assert.equal(rec.store, "opfs", "Chrome saves into the browser's file system");
    assert.equal(rec.profileId, profile.id);
    assert.equal(await partCount(page), 20, "every part, once");
    const again = ranges.filter((x) => x.afterReload).map((x) => x.r);
    for (let n = 0; n < before; n++) {
      const r = `bytes=${n * PART}-${(n + 1) * PART - 1}`;
      // (a part held when the line froze may be asked again; one that had landed never is)
      assert.ok(!again.includes(r) || n >= before, `part ${n} was not fetched again (after the reload: ${again.join(", ")})`);
    }
    assert.ok(again.length <= 20 - before + 3, `${again.length} parts asked after the reload for ${20 - before} missing`);
    await context.unroute("**/stream/video/**");
    // played from the device, network cut: far ahead and back
    await go("#/saved", '[data-ui="saved.play"]');
    await context.setOffline(true);
    await page.locator('[data-ui="saved.play"]').first().click();
    await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.5 && /\/offline\/media\//.test(v.currentSrc); }, null, { timeout: 30000 });
    const seeks = await page.evaluate(async () => {
      const v = document.querySelector(".player video");
      const seek = (t) => new Promise((r) => { v.addEventListener("seeked", () => r(v.currentTime), { once: true }); v.currentTime = t; setTimeout(() => r(-1), 15000); });
      return [await seek(v.duration - 3), await seek(2)];
    });
    assert.ok(seeks[0] > 50, `seeked near the end (${seeks[0]})`);
    assert.ok(seeks[1] >= 1 && seeks[1] < 5, `and back (${seeks[1]})`);
    await context.setOffline(false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("desktop, the cache (as Safari and Firefox save): the line drops in the middle of a save — 'Waiting for the connection', then it carries on by itself", { allow: OFFLINE }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const film = srv.lib.film1;
  const { context, page, errors, go } = await open(srv, profile, DESKTOP, { set: { ...PARTS, "aurora-offline-opfs": "0" } });
  try {
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
    await controlled(page);
    let down = false;
    let seen = 0;
    await context.route("**/stream/video/**", (route) => {
      if (++seen === 5) down = true;
      if (down) return route.abort("connectionreset").catch(() => {});
      route.continue().catch(() => {});
    });
    await page.locator('[data-ui="detail.offline"]').first().click();
    await pick(page, "Original");
    await go("#/saved", '.device-job[data-state="retrying"]');
    const row = page.locator('.device-job[data-state="retrying"]');
    assert.match(await row.innerText(), /Waiting for the connection · \d+%[\s\S]*(trying again|carries on by itself)/);
    assert.equal(await row.locator("button", { hasText: "Cancel" }).count(), 1);
    down = false; // the line is back
    await until(async () => !!(await savedRecord(page, film.id)), "the save to carry on and finish", 60000);
    await page.waitForSelector(".device-jobs.hidden", { state: "attached" });
    assert.equal(await partCount(page), 20);
    assert.equal((await savedRecord(page, film.id)).store, "cache");
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("phone: minutes watched after a cold start with no server are kept for the right person and reach the server when it is back; a kids profile on the same phone sees only its own copies", { allow: OFFLINE }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const film = srv.lib.film1;
  const first = await open(srv, profile, PHONE, { set: PARTS });
  const { context } = first;
  try {
    // saved on a first visit, with nothing else done online
    await first.go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
    await controlled(first.page);
    await first.page.locator('[data-ui="detail.offline"]').first().click();
    await pick(first.page, "Original");
    await until(async () => !!(await savedRecord(first.page, film.id)), "saved");
    await first.page.waitForTimeout(800); // (the worker keeps the profiles and the history for an offline boot)
    await first.page.close();
    // the next morning, on a plane: Aurora opened from cold, no network at all
    await context.setOffline(true);
    const plane = await open(srv, profile, PHONE, { context, set: PARTS });
    await plane.page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
    await plane.page.waitForSelector('[data-ui="saved.play"]', { timeout: 30000 });
    await plane.page.locator('[data-ui="saved.play"]').first().click();
    await plane.page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.5; }, null, { timeout: 30000 });
    await plane.page.evaluate(() => { document.querySelector(".player video").currentTime = 30; });
    await plane.page.waitForTimeout(6000);
    await plane.page.evaluate(() => { location.hash = "#/saved"; });
    await until(async () => (await plane.page.evaluate(async () => (await import("/js/offline.js")).queuedProgress())).some((r) => r.position >= 30), "the minutes queued on the device");
    const q = await plane.page.evaluate(async () => (await import("/js/offline.js")).queuedProgress());
    assert.equal(q[0].profileId, profile.id, "kept for the person who watched");
    // landed: the line is back, the minutes reach the server
    await context.setOffline(false);
    await plane.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(async () => { const st = await srv.api.state(profile); return st.progress[film.id] && st.progress[film.id].position >= 30; }, "the server to have the minutes", 30000);
    // a kids profile on the same phone: none of the grown-up's copies
    const kid = await srv.api.createProfile(`K${Date.now().toString(36).slice(-5)}`, { open: true, kids: { maxAge: 7 } });
    const kidPage = await open(srv, kid, PHONE, { context, set: PARTS });
    await kidPage.go("#/saved", ".saved-section");
    await kidPage.page.waitForTimeout(800);
    assert.equal(await kidPage.page.locator(".saved-section .dl-row").count(), 0, "the kids profile sees no grown-up's copy");
    await kidPage.go(`#/play/${film.id}?offline=1`, "#app .screen");
    await kidPage.page.waitForTimeout(1500);
    assert.ok(!/#\/play\//.test(kidPage.page.url()), "and cannot play it by its address");
    assert.deepEqual(plane.errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

ui.test("desktop: Pause keeps what is saved and waits — no carrying on by itself after a reload; Resume finishes it from there", { allow: OFFLINE }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const film = srv.lib.film1;
  const { context, page, errors, go } = await open(srv, profile, DESKTOP, { set: PARTS });
  try {
    await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
    await controlled(page);
    let n = 0;
    let release;
    const held = new Promise((r) => { release = r; });
    await context.route("**/stream/video/**", async (route) => { if (++n > 5) await held; route.continue().catch(() => {}); });
    await page.locator('[data-ui="detail.offline"]').first().click();
    await pick(page, "Original");
    await until(async () => (await partCount(page)) >= 5, "five parts in");
    assert.equal(await page.evaluate(async (id) => (await import("/js/offline.js")).pauseJob(id), film.id), true);
    await until(async () => (await jobState(page)) === "paused", "paused");
    release();
    const kept = await partCount(page);
    assert.ok(kept >= 5, `${kept} parts kept`);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("aurora-offline-jobs"))[0].why), "user");
    // a reload: it stays paused (the person's own pause), nothing more is fetched
    const before = n;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(5000);
    assert.equal(await jobState(page), "paused");
    assert.equal(n, before, "nothing fetched while paused");
    assert.equal(await partCount(page), kept);
    // Resume
    await page.evaluate(async (id) => { (await import("/js/offline.js")).retryJob(id); }, film.id);
    await until(async () => !!(await savedRecord(page, film.id)), "finished after Resume");
    assert.equal(await partCount(page), 20);
    assert.ok(n - before <= 20 - kept + 1, `only the missing parts were asked (${n - before} for ${20 - kept})`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});


for (const opfs of ["1", "0"]) {
  ui.test(`desktop, ${opfs === "1" ? "the file system" : "the cache"}: the device runs out of room part-way — a plain message, and nothing half-saved is left`, async ({ srv, freshProfile }) => {
    const profile = await freshProfile();
    const film = srv.lib.film1;
    const { context, page, go } = await open(srv, profile, DESKTOP, { set: { ...PARTS, "aurora-offline-opfs": opfs } });
    try {
      await go(`#/movie/${film.id}`, '[data-ui="detail.offline"]');
      await controlled(page);
      // a real limit, a little above what is used now (the browser's own count says more is free)
      const cdp = await context.newCDPSession(page);
      const usage = await page.evaluate(async () => (await navigator.storage.estimate()).usage || 0);
      await cdp.send("Storage.overrideQuotaForOrigin", { origin: srv.url, quotaSize: usage + 700 * 1024 });
      await page.locator('[data-ui="detail.offline"]').first().click();
      await pick(page, "Original");
      await page.locator("#toasts .toast", { hasText: /ran out of room/ }).first().waitFor({ timeout: 60000 });
      await until(async () => (await jobState(page)) === "failed", "failed");
      assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem("aurora-offline-jobs"))[0].error), /this device ran out of room for it — free some space, or pick a smaller size/);
      await until(async () => (await partCount(page)) === 0, "nothing half-saved left");
      assert.equal(await savedRecord(page, film.id), null);
    } finally {
      await context.close().catch(() => {});
    }
  });
}

// ---------- what the pages are told ----------
ui.test("one live list of everything on the device (state, percent, bytes, speed, time left); a second tab hears of it", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, DESKTOP, { hash: "#/saved", set: PARTS });
  try {
    const film = srv.lib.film1;
    // every row the screen would be given, as it comes
    await page.evaluate(async () => {
      const o = await import("/js/offline.js");
      window.__rows = [];
      o.watchSaves((rows) => window.__rows.push(rows.map((r) => ({ ...r }))));
    });
    // the bytes held back a moment, so the save is seen under way
    let release;
    const held = new Promise((r) => { release = r; });
    let n = 0;
    await context.route("**/stream/video/**", async (route) => { if (++n > 4) await held; route.continue().catch(() => {}); });
    await page.evaluate(async (id) => {
      const o = await import("/js/offline.js");
      const { api } = await import("/js/api.js");
      window.__done = o.saveItem(await api.item(id), () => {}, async () => "original");
    }, film.id);
    await until(() => page.evaluate((id) => (window.__rows.at(-1) || []).some((r) => r.id === id && r.state === "saving" && r.bytes > 0), film.id), "a saving row with bytes");
    const saving = await page.evaluate((id) => window.__rows.at(-1).find((r) => r.id === id), film.id);
    assert.equal(saving.kind, "save");
    assert.ok(saving.totalBytes > 2e6, `total ${saving.totalBytes}`);
    assert.ok(saving.pct > 0 && saving.pct < 1);
    assert.ok(Math.abs(saving.bytes - saving.pct * saving.totalBytes) < 2, "bytes = pct × total");
    assert.ok("speed" in saving && "eta" in saving);
    assert.equal(await page.evaluate(async (id) => (await import("/js/offline.js")).stateOf(id), film.id), "saving");
    // a second tab of the same browser
    const other = await open(srv, profile, DESKTOP, { context, hash: "#/saved", set: PARTS });
    release();
    await page.evaluate(() => window.__done);
    const copy = await page.evaluate((id) => window.__rows.at(-1).find((r) => r.id === id), film.id);
    assert.equal(copy.kind, "copy");
    assert.equal(copy.state, "saved");
    assert.equal(copy.pct, 1);
    assert.ok(copy.bytes > 2e6);
    await until(() => other.page.evaluate(async (id) => (await import("/js/offline.js")).savedNow(id), film.id), "the other tab knows it is saved");
    // removed: everywhere at once
    await page.evaluate(async (id) => (await import("/js/offline.js")).removeSaved(id), film.id);
    assert.equal(await page.evaluate(async (id) => (await import("/js/offline.js")).stateOf(id), film.id), null);
    await until(async () => !(await other.page.evaluate(async (id) => (await import("/js/offline.js")).savedNow(id), film.id)), "the other tab hears the removal");
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

// ---------- keep the next episode ready ----------
// watched to the end, the way the player does it: the episode played from
// this device, its last seconds, then away from the player
const finishInPlayer = async (page, id) => {
  await page.evaluate((x) => { location.hash = `#/play/${x}?offline=1`; }, id);
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.3 && v.duration > 0; }, null, { timeout: 30000 });
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.currentTime = v.duration - 1.5; });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !v || v.ended || v.currentTime >= v.duration - 0.6; }, null, { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { location.hash = "#/saved"; });
};

ui.test("on: episode 1 watched to the end → episode 2 is saved here by itself, at the same quality; episode 1 stays", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, PHONE, { hash: "#/saved" });
  try {
    await page.evaluate(async () => { window.__smart = []; (await import("/js/offline.js")).smartNext.on((e) => window.__smart.push(e)); });
    assert.equal(await save(page, srv.lib.e1.id, "480"), "480");
    await page.evaluate(async () => (await import("/js/offline.js")).smartNext.set(true));
    assert.equal(await page.evaluate(async () => (await import("/js/offline.js")).smartNext.get()), true);
    await finishInPlayer(page, srv.lib.e1.id);
    await until(async () => (await savedIds(page)).includes(srv.lib.e2.id), "episode 2 saved by itself", 120000);
    const saved = new Map((await listSaved(page)).map((s) => [s.id, s.quality]));
    assert.equal(saved.get(srv.lib.e2.id), "480", "the same quality");
    assert.ok(saved.has(srv.lib.e1.id), "nothing removed by itself");
    const events = await page.evaluate(() => window.__smart.map((e) => [e.type, e.next && e.next.episode]));
    assert.ok(events.some((e) => e[0] === "saving" && e[1] === 2), JSON.stringify(events));
    assert.ok(events.some((e) => e[0] === "saved" && e[1] === 2), JSON.stringify(events));
    // the in-memory index knows it at once
    assert.equal(await page.evaluate(async (id) => (await import("/js/offline.js")).stateOf(id), srv.lib.e2.id), "saved");
    // and a second look does not save it again
    await page.evaluate(async () => (await import("/js/offline.js")).smartNext.check());
    assert.equal((await savedIds(page)).length, 2);
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

// ---------- what a person sees ----------
ui.test("in the player: Settings has Save to this device — one press, the size, and the row then says the film is here", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, DESKTOP, { hash: "#/saved" });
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
    await pick(page, "Original");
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
  const { context, page, errors } = await open(srv, grown, DESKTOP, { hash: "#/saved" });
  const as = async (profile, hash) => {
    await page.evaluate((id) => { localStorage.setItem("aurora-profile", id); }, profile.id);
    await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app .screen", { timeout: 30000 });
  };
  try {
    assert.ok(await save(page, srv.lib.film1.id));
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
    assert.deepEqual(errors, []);
  } finally {
    await context.close().catch(() => {});
  }
});

const to = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

ui.test("no connection, calmly: one line that leads to On this device; what is not here rests; a title page rests instead of failing; the copy plays; the line goes when the connection is back", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, DESKTOP, { hash: "#/saved" });
  try {
    const here = srv.lib.film1.id, away = srv.lib.film2.id;
    assert.ok(await save(page, here));
    await to(page, "#/movies");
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
    await to(page, `#/movie/${away}`);
    const rest = page.locator(".rest-page");
    await rest.waitFor();
    assert.equal(await rest.getAttribute("data-here"), "0");
    assert.match(await rest.innerText(), /No connection[\s\S]*Test Film Two[\s\S]*isn't on this device, so it waits for the connection/i);
    assert.deepEqual(await rest.locator(".rest-actions button").evaluateAll((els) => els.map((e) => e.dataset.ui)), ["saved.rest.open", "saved.rest.retry"]);

    // a title that IS here: its page opens as ever and says so…
    await to(page, `#/movie/${here}`);
    await until(() => page.evaluate(() => /Test Film One[\s\S]*Saved on this device/.test(document.querySelector("#app").innerText)), "the saved film's page");
    assert.equal(await page.locator(".rest-page").count(), 0);
    // …and Play plays the copy on this device — not a player that waits for a server that is not there
    await to(page, `#/play/${here}`);
    await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.3; }, null, { timeout: 30000 });
    assert.match(await page.evaluate(() => location.hash), /offline=1/);
    // over a copy that plays from the device the line has nothing to say
    assert.equal(await line.isVisible(), false);

    // Aurora opened anew with no connection, on a page it may hold no answer for: the shelf, or a page that rests — never a blank
    await to(page, "#/movies");
    await page.waitForSelector(card("Test Film Two"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await until(() => page.evaluate(() => !!document.querySelector("#app .rest-page, #app .card")), "the shelf or a resting page — not a blank", 30000);
    if (await rest.count()) assert.match(await rest.innerText(), /No connection[\s\S]*This page is resting[\s\S]*On this device[\s\S]*Try again/i);
    await line.waitFor({ timeout: 30000 });

    // the player asked for what is not here: one calm line, and back where you were
    await to(page, "#/saved");
    await page.waitForSelector(".saved-screen, .saved-section");
    // (already there: the line's link has nowhere to lead, and gives way)
    await until(async () => !(await line.locator("a").isVisible()), "the line's link gives way on the place itself");
    assert.match(await line.innerText(), /^No connection$/);
    await to(page, `#/play/${away}`);
    await until(() => page.evaluate(() => /isn't on this device — it plays when the connection is back/.test(document.getElementById("toasts").innerText)), "the calm line");
    await until(() => page.evaluate(() => !/^#\/play\//.test(location.hash)), "back out of the player");
    assert.equal(await page.locator(".player").count(), 0);

    // back on the line: the pill goes, by itself
    await context.setOffline(false);
    await until(async () => (await line.count()) === 0, "the line is gone", 60000);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("net-off")), false);
    await to(page, "#/movies");
    await page.waitForSelector(card("Test Film Two"));
    assert.equal(await dim("Test Film Two"), 1);
    assert.deepEqual(errors.filter((e) => !/Failed to fetch|offline/i.test(e)), []);
  } finally {
    await context.setOffline(false).catch(() => {});
    await context.close().catch(() => {});
  }
});

ui.run({ concurrency: 3 });
