// Continue Watching after real playback (cw-fix, 2026-11-19 — elia: "continue
// watching is full of bugs and very unreliable … only 1 episode of a series
// can be there"). Real files, the website's own player, then Home:
//   - an episode played to its end from its card: back on Home the series is
//     ONE card, the next episode — the row used to keep the played episode
//     beside its up next for good (the merge held the card the answer had
//     dropped, and the focused card was never redrawn);
//   - a title opened and left at once keeps its resume point (every
//     open-and-back walked it four seconds back);
//   - watched on another device meanwhile: the card shows that device's
//     spot (the server's row), not "new" with no bar;
//   - "Remove from this row" and its Undo: the card comes back in its place, on the server too.
// Home opens on the newest of them (the big one, `lead`); the row below is the rest.
const assert = require("node:assert/strict");
const { suite, player, DESKTOP } = require("./helpers");
const { IDS } = require("../../scripts/ui-test-server");

const ui = suite();

const PLAY = '[data-ui="home.hero.play"]';
const CARDS = '[data-kind="continue"] .card';
// in the page: what is being watched, first the big one, then the row's cards
const watching = () => {
  const words = (n) => (n.getAttribute("aria-label") || n.innerText).replace(/\s+/g, " ");
  const big = document.querySelector(".home .hero-say:has(.hero-small, .hero-big)");
  const name = big && (big.querySelector(".hero-name img[alt]")?.alt || big.querySelector(".hero-name")?.textContent || "");
  return [...(big ? [`${name} ${big.innerText}`.replace(/\s+/g, " ")] : []), ...[...document.querySelectorAll('[data-kind="continue"] .card')].map(words)];
};
const labels = (page) => page.evaluate(watching);
const serverRow = async (api, p) => {
  const h = await api.get(`/api/home?profile=${p.id}`, await api.as(p));
  const r = (h.rows || []).find((x) => x.id === "continue");
  return r ? r.items : [];
};
const save = async (api, p, id, position, duration) => {
  await new Promise((r) => setTimeout(r, 15)); // each save its own updatedAt
  return api.post(`/api/profiles/${p.id}/progress`, { itemId: id, position, duration }, await api.as(p));
};
// what is on screen settles on `want` (Home paints its kept copy first and
// merges the server's answer in)
const rowIs = (page, test, what, timeout = 15000) =>
  page.waitForFunction(({ read, src }) => {
    const ls = new Function(`return (${read})()`)();
    return new Function("ls", `return (${src})(ls)`)(ls);
  }, { read: watching.toString(), src: test.toString() }, { timeout }).catch(async () => {
    throw new Error(`${what}: Home shows ${JSON.stringify(await labels(page))}`);
  });
const takeOff = async (page, card) => {
  await card.hover();
  await card.locator(".card-more").click();
  await page.locator(".menu-wrap", { hasText: "Remove from this row" }).getByText("Remove from this row").click();
};

ui.test("an episode played to its end from its card — back on Home the series is one card, the next episode", { viewport: DESKTOP }, async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.film1.id, 20, 60);
  await save(api, p, lib.e1.id, 20, 45);
  await signIn(p);
  await goto("#/");
  await page.locator(PLAY).waitFor({ timeout: 20000 });
  assert.match((await labels(page))[0], /S1 E1/);
  await page.click(PLAY);
  await page.waitForSelector(".player video", { timeout: 20000 });
  await player.playing(page, { min: 0.3 });
  // to the end of the episode
  await page.evaluate(() => { document.querySelector(".player video").currentTime = 43.5; });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !v || v.ended || v.currentTime > 44.2; }, null, { timeout: 15000 });
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached", timeout: 15000 });
  if (!/^#\/?$/.test(await page.evaluate(() => location.hash))) await goto("#/");
  await page.locator(PLAY).waitFor({ timeout: 20000 });
  await rowIs(page, (ls) => ls.filter((l) => /Test Show/.test(l)).length === 1 && ls.some((l) => /S1 E2/.test(l)) && ls.length === 2, "one card for the series, E2");
  // …and it stays that way once the viewer has been idle (the merge's "idle" moment)
  await page.waitForTimeout(6000);
  const seen = await labels(page);
  assert.equal(seen.filter((l) => /Test Show/.test(l)).length, 1, JSON.stringify(seen));
  assert.ok(!seen.some((l) => /S1 E1/.test(l)), `E1 still drawn: ${JSON.stringify(seen)}`);
  const items = await serverRow(api, p);
  assert.deepEqual(items.map((i) => i.id), [lib.e2.id, lib.film1.id]);
  assert.equal(items[0].upNext, true);
  assert.equal(items[0].seriesKey, `s:${IDS.show}`);
});

ui.test("a title opened and left at once keeps its resume point", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.film1.id, 30, 60);
  await signIn(p);
  await goto("#/");
  await page.locator(PLAY).waitFor({ timeout: 20000 });
  for (let i = 0; i < 3; i++) {
    await page.evaluate((id) => { location.hash = `#/play/${id}`; }, lib.film1.id);
    await page.waitForSelector(".player video", { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector(".player video").readyState >= 1, null, { timeout: 15000 });
    await page.evaluate(() => history.back());
    await page.waitForSelector(".player", { state: "detached", timeout: 15000 });
  }
  await page.waitForTimeout(1500); // (any save on its way)
  const st = await api.state(p);
  assert.equal(st.progress[lib.film1.id].position, 30, "three opens and backs, the resume point where it was (it walked 4 s back each time)");
});

ui.test("watched on another device meanwhile: the card shows that device's spot, and its press starts there", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.e1.id, 20, 45);
  await signIn(p);
  await goto("#/");
  await page.locator(PLAY).waitFor({ timeout: 20000 });
  await goto("#/movies");
  // the TV finishes E1 and is 20 s into E2
  await save(api, p, lib.e1.id, 45, 45);
  await save(api, p, lib.e2.id, 20, 45);
  await goto("#/");
  await rowIs(page, (ls) => ls.length === 1 && /S1 E2/.test(ls[0]) && /min left/.test(ls[0]) && !/new/.test(ls[0]), "E2 with the TV's spot");
  await page.click(PLAY);
  await page.waitForSelector(".player video", { timeout: 20000 });
  await player.playing(page, { min: 0.3 });
  const t = await page.evaluate(() => document.querySelector(".player video").currentTime);
  assert.ok(t >= 15 && t <= 22, `E2 started at ${t.toFixed(1)} s, not at the TV's 20 s (less the 4 s run-up)`);
});

ui.test("two devices open: what is taken off or saved on one moves on the other by itself", async ({ page, srv, context, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.e2.id, 20, 45);
  await save(api, p, lib.film1.id, 20, 60);
  await signIn(p);
  await goto("#/");
  await rowIs(page, (ls) => ls.length === 2, "both");
  const as = await api.as(p);
  await page.waitForFunction(() => document.querySelector(".home[data-home-fresh=merged]"));
  await page.waitForTimeout(1500); // (what this page asked for by itself is in)
  // (taken off on a device whose own socket is down just now)
  await api.call("DELETE", `/api/profiles/${p.id}/progress/${encodeURIComponent(lib.e2.id)}`, undefined, as);
  await rowIs(page, (ls) => ls.length === 1 && /Test Film One/.test(ls[0]), "the episode is gone from the open Home");
  const other = await context.newPage();
  await other.goto(`${srv.url}/#/list`, { waitUntil: "domcontentloaded" });
  await other.getByText("Nothing saved yet").waitFor();
  await api.post(`/api/profiles/${p.id}/watchlist`, { itemId: lib.film2.id }, as);
  await other.locator('.card[aria-label^="Test Film Two"]').waitFor({ timeout: 10000 });
  await other.close();
});

ui.test("Remove from this row and its Undo: the card comes back in its place, and stays there", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.e2.id, 20, 45);
  await save(api, p, lib.film1.id, 20, 60); // newest: first
  await signIn(p);
  await goto("#/");
  const ep = page.locator(CARDS, { hasText: "S1 E2" });
  await ep.waitFor({ timeout: 20000 });
  await takeOff(page, ep);
  await page.waitForFunction(() => /Removed/.test(document.getElementById("toasts").innerText));
  assert.deepEqual((await serverRow(api, p)).map((i) => i.id), [lib.film1.id]);
  await page.locator("#toasts button", { hasText: "Undo" }).click();
  await rowIs(page, (ls) => ls.length === 2 && /Test Film One/.test(ls[0]) && /S1 E2/.test(ls[1]), "both, the film first");
  // the server agrees: the series is back, behind the film (it was first after an Undo before)
  for (let i = 0; i < 20; i++) {
    const ids = (await serverRow(api, p)).map((x) => x.id);
    if (ids.length === 2) { assert.deepEqual(ids, [lib.film1.id, lib.e2.id]); break; }
    await page.waitForTimeout(150);
    assert.ok(i < 19, "the Undo never reached the server");
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await rowIs(page, (ls) => ls.length === 2 && /Test Film One/.test(ls[0]) && /S1 E2/.test(ls[1]), "after a reload: both, in their places");
});

ui.test("a series taken off comes back on the same visit once it is watched again elsewhere", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.e2.id, 20, 45);
  await save(api, p, lib.film1.id, 20, 60);
  await signIn(p);
  await goto("#/");
  const ep = page.locator(CARDS, { hasText: "S1 E2" });
  await ep.waitFor({ timeout: 20000 });
  await takeOff(page, ep);
  await page.waitForFunction(() => /Removed/.test(document.getElementById("toasts").innerText));
  await rowIs(page, (ls) => ls.length === 1 && /Test Film One/.test(ls[0]), "the series is off");
  // an answer after that (the server has it off too)
  await api.adminPost("/api/admin/rescan");
  await page.waitForTimeout(1500);
  // the TV watches E3; the next answer this visit gets brings the series back
  await save(api, p, lib.e3.id, 20, 45);
  await api.adminPost("/api/admin/rescan");
  await rowIs(page, (ls) => ls.length === 2 && ls.some((l) => /S1 E3/.test(l)), "red before: the series stayed filtered out for the whole visit");
});

ui.test("Resume starts a film like an episode, the big one and its card; an episode up next, and a mark, can be taken back", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.e1.id, 45, 45);
  await save(api, p, lib.film2.id, 20, 60);
  await save(api, p, lib.film1.id, 20, 60);
  await signIn(p);
  await goto("#/");
  const undo = page.locator("#toasts button", { hasText: "Undo" });
  const all = (ls) => ls.length === 3 && /Test Film One/.test(ls[0]) && /Test Film Two/.test(ls[1]) && /S1 E2/.test(ls[2]);
  await rowIs(page, all, "both films and the episode after the one that was finished");
  // one press, and the film runs (it opened the film's page)
  await page.click(PLAY);
  await player.playing(page, { id: lib.film1.id, min: 10 });
  await page.goBack();
  await page.locator(CARDS, { hasText: "Test Film Two" }).click();
  await player.playing(page, { id: lib.film2.id, min: 10 });
  await page.goBack();
  await page.locator(PLAY).waitFor();
  // an "up next" card goes with a way back
  await takeOff(page, page.locator(CARDS, { hasText: "S1 E2" }));
  await rowIs(page, (ls) => !ls.some((l) => /S1 E2/.test(l)), "the episode up next is off");
  await undo.click();
  await rowIs(page, (ls) => ls.some((l) => /S1 E2/.test(l)), "and back");
  assert.ok((await serverRow(api, p)).some((x) => x.id === lib.e2.id), "the server has it back too");
  // marked as watched from the big one's menu: Home moves on at once, and back
  await page.click('[data-ui="home.hero.more"]');
  await page.locator(".menu-wrap:not(.leaving) .menu-line", { hasText: "Mark as watched" }).click(); // (the last menu may still be fading out)
  await rowIs(page, (ls) => ls.length === 2, "the film that was marked is gone");
  await page.locator("#toasts button", { hasText: "Undo" }).last().click();
  await rowIs(page, (ls) => ls.length === 3, "and back again");
});

ui.test("the second title they begin puts the first one in Also watching at once", async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const p = await freshProfile();
  await save(api, p, lib.film1.id, 20, 60);
  await signIn(p);
  await goto("#/");
  await rowIs(page, (ls) => ls.length === 1 && /Test Film One/.test(ls[0]), "one title, the big one");
  await page.evaluate((id) => { location.hash = `#/play/${id}`; }, lib.film2.id);
  await player.playing(page, { id: lib.film2.id, min: 0.3 });
  await page.evaluate(() => { document.querySelector(".player video").currentTime = 25; });
  await player.playing(page, { id: lib.film2.id, min: 25.5 });
  await page.goBack();
  await rowIs(page, (ls) => ls.length === 2 && /Test Film Two/.test(ls[0]) && /Test Film One/.test(ls[1]), "red before: the first one was gone until the next visit");
});

ui.run({ concurrency: 1 });
