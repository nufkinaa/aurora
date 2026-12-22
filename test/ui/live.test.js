// Live data: a change in the library reaches an open grid without a reload,
// and the grid keeps the filter it had. The change is a real one — a film
// folder dropped into the private instance's library, then the rescan the
// admin page's button asks for (POST /api/admin/rescan), which is what tells
// every connected browser (WebSocket: library_updated).
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const ui = suite();
const FOLDER = "Test Film Three (2022)";

const add = (srv) => fs.cpSync(path.join(srv.extras, "movies", FOLDER), path.join(srv.library.movies, FOLDER), { recursive: true });
const remove = async (srv) => {
  const dir = path.join(srv.library.movies, FOLDER);
  // (Windows: the server may still be reading the file it just probed)
  for (let i = 0; i < 40 && fs.existsSync(dir); i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    if (fs.existsSync(dir)) await new Promise((r) => setTimeout(r, 150));
  }
};
const gridIs = (page, want) =>
  page.waitForFunction((w) => {
    const got = [...document.querySelectorAll("#app .screen > .grid .card")].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]);
    return JSON.stringify(got) === JSON.stringify(w);
  }, want);
const socketUp = (page) => pollPage(page, async () => (await import("/js/state.js")).state.ws?.readyState === 1);

ui.test("a film added to the library appears in the open Movies grid, filter kept, no reload; removed, it goes", async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 59, 60); // watched: the Unwatched filter hides it
  await signIn(me);
  await goto("#/movies");
  await socketUp(page);
  const chip = page.locator('.filter-bar .chip:has-text("Unwatched")');
  await chip.click();
  await gridIs(page, ["Test Film Two"]);
  await page.evaluate(() => { window.__sameDocument = true; });

  try {
    add(srv);
    await api.rescan();
    await gridIs(page, ["Test Film Three", "Test Film Two"]);
    assert.equal(await page.evaluate(() => window.__sameDocument), true, "the page was reloaded to show the new film");
    assert.ok(await page.locator('.filter-bar .chip:has-text("Unwatched")').evaluate((c) => c.classList.contains("on")), "the Unwatched filter was dropped by the update");
    assert.equal(await page.evaluate(() => location.hash), "#/movies");

    // with the filter off, all three — the watched one included
    await page.locator('.filter-bar .chip:has-text("Unwatched")').click();
    await gridIs(page, ["Test Film One", "Test Film Three", "Test Film Two"]);
    assert.match(await page.textContent(".browse-head .count"), /^3 downloaded/);
  } finally {
    await remove(srv);
    await api.rescan();
  }
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  assert.equal(await page.evaluate(() => window.__sameDocument), true);
});

// ---------- not all at once (the stampede) ----------
// Every "the library changed" used to be answered by every device in the same
// instant. The server now sends ONE message per burst of changes, and a tab
// waits a random 0.5–5 s before asking again — unless Home is on its screen.

ui.test("Home is never fetched twice at once, a 429 is waited out and tried again, and the waits are the documented ones", async ({ page, goto, signIn, freshProfile, allow }) => {
  allow(/status of 429/); // the browser's own note about the refusal this test stages
  const me = await freshProfile();
  await signIn(me);
  await goto("#/shows");
  // one request in flight per profile, whoever asks
  let homes = 0;
  page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/home") homes++; });
  const same = await page.evaluate(async (pid) => {
    const { api } = await import("/js/api.js");
    const [a, b, c] = await Promise.all([api.home(pid), api.home(pid), api.home(pid)]);
    return a === b && b === c && Array.isArray(a.rows);
  }, me.id);
  assert.equal(same, true);
  assert.equal(homes, 1, "three callers, one request");

  // "too many at once": the client waits what it is told (plus a little) and asks again
  let n = 0;
  await page.route("**/api/server-info", async (route) => {
    n++;
    if (n === 1) return route.fulfill({ status: 429, headers: { "Retry-After": "1", "Content-Type": "application/json" }, body: JSON.stringify({ error: "Too many requests at once" }) });
    return route.continue();
  });
  const retried = await page.evaluate(async () => {
    const { api } = await import("/js/api.js");
    const t0 = performance.now();
    const info = await api.serverInfo();
    return { ms: performance.now() - t0, ok: !!(info && info.authMode) };
  });
  await page.unroute("**/api/server-info");
  assert.equal(retried.ok, true, "the second try's answer is what the caller gets");
  assert.equal(n, 2);
  assert.ok(retried.ms >= 950 && retried.ms < 4000, `waited ${Math.round(retried.ms)} ms (Retry-After 1 s, plus up to 1.5 s)`);

  // the two waits, as functions: a refresh, and a reconnect
  const waits = await page.evaluate(async () => {
    const ws = await import("/js/ws.js");
    return {
      gridMin: ws.refreshDelay({ home: false, caused: false, random: () => 0 }),
      gridMax: ws.refreshDelay({ home: false, caused: false, random: () => 1 }),
      home: [ws.refreshDelay({ home: true, caused: false, random: () => 0 }), ws.refreshDelay({ home: true, caused: false, random: () => 1 })],
      mine: ws.refreshDelay({ home: false, caused: true, random: () => 1 }),
      reconnect: [ws.reconnectWait(1000, () => 0), ws.reconnectWait(1000, () => 1), ws.reconnectWait(30000, () => 0), ws.reconnectWait(30000, () => 1)],
    };
  });
  assert.deepEqual(waits, { gridMin: 500, gridMax: 5000, home: [0, 300], mine: 300, reconnect: [500, 1000, 15000, 30000] });
});

// one at a time: these tests change the library on disk, which every page sees
ui.run({ concurrency: 1 });
