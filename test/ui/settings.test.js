// Settings: five groups, and what a person sets there is still so after a reload and on their
// other devices.
const assert = require("node:assert/strict");
const { suite, waitForScreen, PHONE, assertNoHorizontalOverflow } = require("./helpers");

const ui = suite();
const GROUPS = ["Account", "Watching", "Subtitles", "Downloads", "Devices"];
const line = (page, label) => page.locator(".set-main .line", { hasText: label }).first();
const open = async (h, group) => { await h.goto(`#/preferences/${group}`); await h.page.waitForSelector(".set-main .line"); };
const prefs = async (h, p) => ((await h.api.get("/api/profiles")).profiles || (await h.api.get("/api/profiles"))).find((x) => x.id === p.id).prefs || {};
// asked from here until it is so (these ask the server, not the page)
const until = async (fn, what) => { for (const end = Date.now() + 10000; ;) { if (await fn()) return; assert.ok(Date.now() < end, what); await new Promise((r) => setTimeout(r, 100)); } };
const said = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("toasts").innerText), re.source);

// (an iPad says it is a Mac)
const IPAD = { hasTouch: true, isMobile: false, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15" };
const UPRIGHT = { width: 820, height: 1180 };
const at = (page, hash) => page.waitForFunction((h) => (location.hash || "#/") === h, hash);
// The page You with somebody's past on it
const watchedSome = async (h) => {
  const p = await h.freshProfile();
  await h.api.setProgress(p, h.lib.film1.id, 40, 60);
  await h.api.setProgress(p, h.lib.e1.id, 30, 45);
  await h.signIn(p);
  return p;
};
const inYou = "#app .you";
const SEEN = ".you-seen .row:not([aria-hidden]) .card"; // (not the grey ones that keep their place)

ui.test("a phone: the groups stand on You, each one press away, and Back returns to it; their old address leads there", { viewport: PHONE }, async (h) => {
  const { page, goto } = h;
  await h.signIn(await h.freshProfile());
  await goto("#/");
  await goto("#/preferences");
  await at(page, "#/you");
  await page.goBack(); // (the old address is not a step on the way)
  await at(page, "#/");
  await goto("#/you");
  assert.deepEqual(await page.locator(`${inYou} [data-ui="settings.group"] b`).allInnerTexts(), GROUPS);
  assert.equal(await page.locator('[data-ui="you.settings"]').count(), 0, "no line that only leads to other lines");
  for (const name of GROUPS) {
    await page.locator('[data-ui="settings.group"]', { hasText: name }).first().click();
    await page.locator(".set-main h2", { hasText: name }).waitFor();
    await assertNoHorizontalOverflow(page, name);
    assert.equal(await page.innerText(".set-back"), "You");
    await page.click(".set-back");
    await page.waitForSelector(inYou);
  }
  await goto("#/");
  await goto("#/preferences/subtitles"); // (from elsewhere: back there, and it does not say You)
  assert.equal(await page.innerText(".set-back"), "Back");
  await page.click(".set-back");
  await at(page, "#/");
});

ui.test("a phone: You is full of you, and nothing on it stands a second time in a group", { viewport: PHONE }, async (h) => {
  const { page, goto } = h;
  await watchedSome(h);
  await goto("#/you");
  await page.locator(SEEN).nth(1).waitFor();
  assert.match(await page.innerText(".you-head"), /1\u00a0movie · 1\u00a0show/);
  await page.click('.you-seen [data-ui="settings.history"]');
  await at(page, "#/preferences/watched");
  await page.locator(".seen .line").nth(1).waitFor();
  assert.equal(await page.innerText(".set-back"), "You");
  await page.click(".set-back");
  await page.locator(SEEN).first().click();
  await page.waitForSelector(".title-page");
  await page.goBack();
  await page.waitForSelector(inYou);
  const here = await page.locator(`${inYou} .line b`).allInnerTexts();
  assert.equal(new Set(here).size, here.length, `a line twice: ${here}`);
  for (const g of ["account", "watching", "devices"]) {
    await open(h, g);
    await page.waitForTimeout(400); // (a part that asks the server first)
    const inside = await page.locator(".set-main .line b").allInnerTexts();
    assert.deepEqual(inside.filter((t) => here.includes(t)), [], `${g} says again what You says`);
    assert.deepEqual(await page.locator(".set-part").evaluateAll((els) => els.filter((e) => !e.querySelector(".line, p")).map((e) => e.innerText)), [], `${g}: a part with nothing in it`);
  }
});

ui.test("a phone: somebody new has no empty shelf, and a server from before the counts still fills the page", { viewport: PHONE }, async (h) => {
  const { page, goto } = h;
  await h.signIn(await h.freshProfile());
  await goto("#/you");
  await page.waitForSelector('[data-ui="settings.taste"]');
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".you-seen .row, .you-head small:not(:empty)").count(), 0);
  assert.match(await page.innerText('[data-ui="settings.taste"]'), /Pick a few you loved/);
  const old = Array.from({ length: 40 }, (_, i) => ({ key: `tt${9100000 + i}`, imdbId: `tt${9100000 + i}`, libraryId: null, type: "movie", title: `Old ${i}`, year: 2000, cover: null, episodes: 0, finished: true, at: 1 }));
  await page.route(/watch-history\?n=/, (r) => r.fulfill({ json: { items: old } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForScreen(page);
  await page.locator(SEEN).first().waitFor();
  await page.evaluate(() => { document.querySelector(".you-seen .row-scroller").scrollLeft = 1e5; });
  await page.waitForTimeout(300);
  assert.equal(await page.locator(SEEN).count(), 15);
});

ui.test("a tablet: You opens from the dock with every group beside it; Back leaves it in one step", { viewport: UPRIGHT, device: IPAD }, async (h) => {
  const { page, goto } = h;
  await watchedSome(h);
  await goto("#/movies");
  await page.click('#dock [data-ui="nav.you"]');
  await at(page, "#/you");
  await page.locator(".set-main .you-head").waitFor();
  await page.locator(SEEN).first().waitFor();
  const side = page.locator(".set-side");
  assert.deepEqual(await side.locator('a [class="line-icon"]').count(), 6, "You and the five");
  for (const name of [...GROUPS, "You", "Subtitles"]) {
    await side.locator("a", { hasText: name }).click();
    await page.locator(name === "You" ? ".set-main .you-head" : ".set-main h2", { hasText: name === "You" ? "" : name }).waitFor();
    assert.equal(await side.locator("[aria-current]").innerText(), name);
    assert.equal(await page.evaluate(() => scrollY), 0);
  }
  await at(page, "#/preferences/subtitles");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".set-main h2", { hasText: "Subtitles" }).waitFor(); // (its address says which)
  await page.goBack();
  await at(page, "#/movies");
  // a list taller than the screen is all in reach
  await page.setViewportSize({ width: 1180, height: 640 });
  await goto("#/you");
  await side.locator('[data-ui="you.report"]').click();
  await page.waitForSelector(".ui-overlay");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ui-overlay", { state: "detached" });
  // the same window made narrow is a phone's page, and wide again the tablet's
  await page.setViewportSize({ width: 507, height: 1000 });
  await page.waitForSelector(inYou);
  await page.setViewportSize(UPRIGHT);
  await page.waitForSelector(".set.beside .you-head");
});

ui.test("a phone on its side: You is there too, and Back from a group leads to it, turned round or not", { viewport: PHONE, device: { isMobile: true, hasTouch: true } }, async (h) => {
  const { page, goto } = h;
  await watchedSome(h);
  await goto("#/you");
  await page.locator('[data-ui="settings.group"]', { hasText: "Devices" }).click();
  await page.locator(".set-main h2", { hasText: "Devices" }).waitFor();
  await page.setViewportSize({ width: 852, height: 393 });
  await page.waitForFunction(() => innerWidth === 852); // (on a busy machine the page hears of it later, and draws You as for a phone held upright)
  await page.goBack();
  await page.locator(".you-head").waitFor();
  await at(page, "#/you");
  await assertNoHorizontalOverflow(page, "on its side");
  await page.locator('.set-side a:has-text("Watching")').click();
  await page.locator(".set-main h2", { hasText: "Watching" }).waitFor();
  // (the list is taller than this screen: its last line comes with the page, not at the end of a long group)
  await page.locator('.set-side a:has-text("Subtitles")').click();
  await page.locator(".set-main h2", { hasText: "Subtitles" }).waitFor();
  await page.waitForTimeout(300);
  assert.ok((await page.evaluate(() => scrollY)) <= 200, "another group is shown from its top (the way back to the old place pulled it down for four seconds)");
  const last = () => page.evaluate(() => Math.round([...document.querySelectorAll(".set-side .focusable")].pop().getBoundingClientRect().bottom));
  await page.evaluate(() => scrollTo(0, 0));
  const was = await last();
  await page.evaluate(() => scrollTo(0, 300));
  await page.waitForTimeout(100);
  assert.ok(Math.abs(was - 300 - (await last())) < 3, `${was} -> ${await last()}`);
  await page.setViewportSize(PHONE);
  await page.waitForSelector(".set-main .set-back");
  await goto("#/you");
  await page.waitForSelector(inYou);
});

ui.test("You: a newer answer changes the shelf where it stands; what is cleared is gone from it at once", { viewport: PHONE, allow: [/503/] }, async (h) => {
  const { page, goto, api, lib } = h;
  const p = await watchedSome(h);
  await goto("#/you");
  await page.locator(SEEN).nth(1).waitFor();
  await goto("#/list");
  await api.setProgress(p, lib.film2.id, 40, 60); // (watched on the TV meanwhile)
  await page.evaluate(async () => (await import("/js/api.js")).forgetWarm());
  let answer;
  const held = new Promise((r) => { answer = r; });
  await page.route(/watch-history\?n=/, async (r) => { await held; await r.fallback(); });
  await goto("#/you");
  assert.equal(await page.locator(SEEN).count(), 2, "what is known stands there at once");
  await page.evaluate(() => { document.querySelector(".you-seen .row-scroller").mark = 1; document.querySelector(".you-lines .line").mark = 1; });
  answer();
  await page.locator(SEEN).nth(2).waitFor();
  assert.deepEqual(await page.evaluate(() => [document.querySelector(".you-seen .row-scroller").mark, document.querySelector(".you-lines .line").mark]), [1, 1], "neither is made again under a finger");
  await page.unroute(/watch-history\?n=/);
  await page.click('.you-seen [data-ui="settings.history"]');
  await page.click('[data-ui="settings.history.clear"]');
  await page.click('.modal .btn:has-text("Clear everything")');
  await page.waitForSelector(".empty");
  await page.route(/watch-history\?n=/, (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.click(".set-back");
  await page.waitForSelector('[data-ui="settings.taste"]');
  await page.waitForTimeout(300);
  assert.equal(await page.locator(SEEN).count(), 0);
});

ui.test("a tablet: every name at the left is one line, Children mode's long one too", { viewport: { width: 744, height: 1133 }, device: { isMobile: true, hasTouch: true } }, async (h) => {
  const { page, goto, api } = h;
  const p = await h.freshProfile();
  await api.childMode(p, 7);
  await h.signIn(p);
  await goto("#/you");
  await page.locator(".set-side .focusable", { hasText: "Leave Children mode" }).waitFor();
  const tall = await page.evaluate(() => [...document.querySelectorAll(".set-side .focusable")].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); const at = [...r.getClientRects()].filter((b) => b.width > 1 && b.height > 1).map((b) => b.bottom); return Math.max(...at) - Math.min(...at) > 14; }).map((e) => e.innerText));
  assert.deepEqual(tall, []);
});

ui.test("a tablet: You left and opened again before its answer is here still gets it", { viewport: { width: 820, height: 1180 }, device: { isMobile: true, hasTouch: true } }, async (h) => {
  const { page, goto } = h;
  await watchedSome(h);
  await goto("#/list");
  await page.evaluate(async () => (await import("/js/api.js")).forgetWarm());
  let answer;
  const held = new Promise((r) => { answer = r; });
  await page.route(/watch-history\?n=/, async (r) => { await held; await r.fallback(); });
  await goto("#/you");
  await page.locator('.set-side a:has-text("Account")').click();
  await page.locator(".set-main h2", { hasText: "Account" }).waitFor();
  await page.locator('.set-side a:has-text("You")').click();
  await page.locator(".you-seen .row[aria-hidden]").waitFor();
  answer();
  await page.locator(SEEN).nth(1).waitFor();
  assert.equal(await page.locator(".you-seen .row[aria-hidden]").count(), 0);
});

ui.test("You: while there is news, What's new stands near the top; once read, in its own place", { viewport: PHONE }, async (h) => {
  const { page, goto } = h;
  await h.signIn(await h.freshProfile());
  await page.addInitScript(() => { if (!sessionStorage.getItem("once")) { sessionStorage.setItem("once", "1"); localStorage.setItem("aurora-seen-version", "0.0.1"); } });
  const places = () => page.evaluate(() => [...document.querySelectorAll('.you [data-ui="you.new"]')].map((e) => (e.closest(".you-lines") ? "above" : "below")));
  await goto("#/list");
  await page.waitForSelector("#dock .face.news");
  await goto("#/you");
  await page.waitForSelector(".you-lines .menu-dot");
  assert.deepEqual(await places(), ["above"]);
  await page.click('[data-ui="you.new"]');
  await page.waitForFunction(() => !document.querySelector("#dock .face.news"));
  await goto("#/you");
  assert.deepEqual(await places(), ["below"]);
});

// Every switch of every group: pressed, it turns; after a reload it still is so.
for (const [name, opts] of [["phone", { viewport: PHONE }], ["tablet", { viewport: UPRIGHT, device: IPAD }]]) {
  ui.test(`a ${name}: every switch of every group turns, and is still so after a reload`, opts, async (h) => {
    const { page } = h;
    await h.signIn(await h.freshProfile());
    const ASKS = "Also when Aurora is closed"; // (asks the browser first: a test of its own)
    const all = () => page.locator('.set-main .line[role="switch"]:visible').evaluateAll((els) => els.map((e) => ({ name: e.querySelector("b").innerText, on: e.getAttribute("aria-checked"), h: Math.round(e.getBoundingClientRect().height) })));
    const want = {};
    for (const g of GROUPS.map((x) => x.toLowerCase())) {
      await open(h, g);
      await page.waitForTimeout(400);
      // (one that shows others when it is turned: those are pressed too)
      const pressed = new Set([ASKS]);
      for (let one; (one = (await all()).find((x) => !pressed.has(x.name)));) {
        pressed.add(one.name);
        assert.ok(one.h >= 44, `${one.name} is ${one.h} px high`);
        const it = page.locator('.set-main .line[role="switch"]:visible', { hasText: one.name }).first();
        const was = await it.getAttribute("aria-checked");
        await it.click();
        await page.waitForFunction(([n, w]) => [...document.querySelectorAll('.set-main .line[role="switch"]')].some((e) => e.querySelector("b").innerText === n && e.getAttribute("aria-checked") !== w), [one.name, was]);
      }
      await page.waitForTimeout(300);
      want[g] = (await all()).filter((x) => x.name !== ASKS).map((x) => `${x.name}: ${x.on}`);
    }
    assert.ok(Object.values(want).flat().length >= 7, JSON.stringify(want));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForScreen(page);
    for (const g of Object.keys(want)) {
      await open(h, g);
      await page.waitForTimeout(400);
      assert.deepEqual((await all()).filter((x) => x.name !== ASKS).map((x) => `${x.name}: ${x.on}`), want[g], g);
    }
  });
}

ui.test("a computer: the names stay at the left, one press shows another group, Back leaves Settings", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await goto("#/preferences");
  assert.deepEqual(await page.locator(".set-side a").allInnerTexts(), GROUPS);
  for (const name of ["Subtitles", "Devices"]) {
    await page.click(`.set-side a:has-text("${name}")`);
    await page.locator(".set-main h2", { hasText: name }).waitFor();
  }
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/movies");
  await goto("#/you"); // (a phone's address)
  await at(page, "#/preferences/account");
  assert.deepEqual(await page.locator(".set-part h3").allInnerTexts(), []);
  await goto("#/preferences/devices");
  await page.locator(".set-part h3", { hasText: "Help" }).waitFor();
});

ui.test("what is chosen belongs to the person: kept on the profile and there after a reload", async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await open(h, "watching");
  await line(page, "Always skip intros").click();
  await line(page, "Play the next episode").click();
  await open(h, "subtitles");
  await line(page, "Your language").click();
  await page.click('.menu-line:has-text("Hebrew")');
  await line(page, "If there is none").click();
  await page.click('.menu-line:has-text("English")');
  await line(page, "Size").click();
  await page.click('.menu-line:has-text("Large"):not(:has-text("Extra"))');
  await until(async () => { const v = await prefs(h, p); return v.skipIntros === true && v.autoplayNext === false && v.subLang === "he" && v.subLang2 === "en" && v.subSize === "L"; }, "the profile holds all five");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForScreen(page);
  await open(h, "subtitles");
  assert.match(await line(page, "Your language").innerText(), /Hebrew/);
  assert.match(await line(page, "If there is none").innerText(), /English/);
  await open(h, "watching");
  assert.equal(await line(page, "Always skip intros").getAttribute("aria-checked"), "true");
  assert.equal(await line(page, "Play the next episode").getAttribute("aria-checked"), "false");
});

ui.test("a setting the server does not take goes back and says so", { allow: [/500/] }, async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await open(h, "watching");
  await page.route(`**/api/profiles/${p.id}`, (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"The disk is full"}' })));
  await line(page, "Always skip intros").click();
  await said(page, /disk is full/);
  assert.equal(await line(page, "Always skip intros").getAttribute("aria-checked"), "false");
});

ui.test("what you've watched: one line a title; Undo keeps it, without Undo it is gone; and all of it can go", async (h) => {
  const { page, lib, api } = h;
  const p = await h.freshProfile();
  await api.setProgress(p, lib.film1.id, 40, 60);
  await api.setProgress(p, lib.film2.id, 30, 60);
  await h.signIn(p);
  await h.goto("#/preferences/watched");
  const rows = page.locator(".seen .line:not([hidden])");
  await rows.nth(1).waitFor();
  const seen = async () => (await api.get(`/api/profiles/${p.id}/watch-history`)).items.length;
  await page.click('[aria-label="Remove Test Film One"]');
  assert.equal(await rows.count(), 1);
  await page.click(".toast-act");
  assert.equal(await rows.count(), 2);
  await page.click('[aria-label="Remove Test Film One"]');
  await h.goto("#/preferences/watching"); // (leaving settles it)
  await until(async () => (await seen()) === 1, "gone on the server once the Undo has passed");
  await h.goto("#/preferences/watched");
  await page.click('[data-ui="settings.history.clear"]');
  await page.click('.modal .btn:has-text("Clear everything")');
  await page.waitForSelector(".empty");
  assert.equal(await seen(), 0);
});

ui.test("the name and the face change everywhere at once", async (h) => {
  const { page } = h;
  await h.signIn(await h.freshProfile());
  await open(h, "account");
  await page.click('[data-ui="settings.face"]');
  await page.fill(".face-dialog input", "Noa");
  await page.click('.face-grid button[aria-label^="Panda"]');
  await page.click('[data-ui="settings.face.save"]');
  await page.waitForSelector(".face-dialog", { state: "detached" });
  assert.match(await page.innerText(".set-main .who"), /Noa/);
  assert.equal(await page.getAttribute("#bar .avatar", "data-art"), "panda");
});

ui.test("the faces by mood: a word shows its faces, nothing moves, and only what is in sight is asked for", async (h) => {
  const { page } = h;
  const { FACES, MOODS } = require("../../src/lib/faces");
  const p = await h.freshProfile(); // (a fox)
  const asked = [];
  page.on("request", (r) => { const m = r.url().match(/\/faces\/(.+)-s\.webp/); if (m) asked.push(m[1]); });
  await h.signIn(p);
  await open(h, "account");
  await page.click('[data-ui="settings.face"]');
  const words = page.locator(".face-dialog [role=tab]");
  const shown = () => page.$$eval(".face-grid button", (all) => all.filter((b) => b.offsetHeight).map((b) => b.getAttribute("aria-label").split(", ")[0]));
  const stands = () => page.evaluate(() => [".face-dialog", ".face-dialog .words", ".face-grid", ".face-dialog .btn-primary"].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.top, b.height]; }));
  assert.deepEqual(await words.allInnerTexts(), ["All", ...MOODS.map((m) => m.says)]);
  assert.equal(await page.innerText(".face-dialog [role=tab][aria-selected=true]"), "All");
  assert.equal((await shown()).length, FACES.length);
  assert.ok(await page.evaluate(() => { const [g, b] = [".face-grid", ".face-grid [aria-checked=true]"].map((s) => document.querySelector(s).getBoundingClientRect()); return b.top >= g.top && b.bottom <= g.bottom; }), "their own face is in sight");
  await page.waitForFunction(() => document.querySelectorAll(".face-grid img").length > 5);
  assert.ok(asked.length < FACES.length / 1.5, `${asked.length} pictures asked for at once`);
  await page.$eval(".face-dialog", (n) => Promise.all(n.getAnimations().map((a) => a.finished))); // (it has come up)
  const before = await stands();
  for (const m of ["angry", "neon", ""]) {
    await page.click(`.face-dialog [data-mood="${m}"]`);
    const theirs = FACES.filter((f) => !m || f.mood === m).map((f) => f.says);
    assert.deepEqual(await shown(), theirs);
    assert.deepEqual(await stands(), before, "the words, the faces and the buttons stand where they stood");
    if (m) await page.waitForFunction((n) => [...document.querySelectorAll(".face-grid img")].filter((i) => i.offsetHeight && i.complete && i.naturalWidth).length === n, theirs.length);
  }
  // the keys: down to the faces and up again, also when the list has scrolled
  const at = () => page.evaluate(() => document.activeElement.getAttribute("role"));
  for (const y of [400, 420, 440, 460]) {
    await page.locator(".face-grid").evaluate((g, y) => { g.scrollTop = y; }, y);
    await page.focus('.face-dialog [data-mood="cozy"]');
    await page.keyboard.press("ArrowUp");
    assert.ok(await page.evaluate(() => !document.activeElement.closest(".face-grid, .words")), "up from the words is what stands over them, not a face that is out of sight");
  }
  await page.focus('.face-dialog [data-mood="cozy"]');
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  assert.equal(await at(), "radio");
  await page.keyboard.press("ArrowUp");
  assert.equal(await at(), "tab");
  await page.click('.face-grid button[aria-label^="Panda"]');
  await page.click('[data-ui="settings.face.save"]');
  await page.waitForSelector(".face-dialog", { state: "detached" });
  assert.equal(await page.getAttribute("#bar .avatar", "data-art"), "panda");
});

ui.test("the faces on a phone on its side: a word brings its faces into sight", { viewport: { width: 844, height: 390 } }, async (h) => {
  const { page } = h;
  await h.signIn(await h.freshProfile());
  await h.goto("#/");
  await page.evaluate(() => import("/js/settings/account.js").then((m) => m.openFace(() => {})));
  await page.click('.face-dialog [data-mood="angry"]');
  await page.waitForFunction(() => {
    const [sheet, face] = [".face-dialog .modal-body", ".face-grid button:not([hidden])"].map((s) => document.querySelector(s).getBoundingClientRect());
    return face.top >= sheet.top && face.bottom <= sheet.bottom;
  });
});

ui.test("the faces in Children mode: those for grown-ups are in no mood", async (h) => {
  const { FACES } = require("../../src/lib/faces");
  const { page } = h;
  await h.signIn(await h.freshProfile({ kids: { maxAge: 12 } }));
  await h.goto("#/");
  await page.evaluate(() => import("/js/settings/account.js").then((m) => m.openFace(() => {})));
  await page.waitForSelector(".face-dialog [role=tab]");
  const said = await page.$$eval(".face-grid button", (all) => all.map((b) => b.getAttribute("aria-label").split(", ")[0]));
  assert.deepEqual(said, FACES.filter((f) => !f.grown).map((f) => f.says));
});

ui.test("a new password: the old one is asked, a wrong one is said on the spot, and this device stays in", { allow: [/401/] }, async (h) => {
  const { page, api } = h;
  const p = await api.createProfile("Pwd" + Date.now().toString(36).slice(-5));
  await h.signIn(p);
  await open(h, "account");
  await page.click('[data-ui="settings.password"]');
  const [old, fresh] = [page.locator(".modal input").nth(0), page.locator(".modal input").nth(1)];
  await old.fill("not-this-one");
  await fresh.fill("a-new-one-1");
  await page.click('.modal .btn-primary');
  await page.waitForFunction(() => /not your password/.test(document.querySelector(".modal .set-trouble").textContent));
  await old.fill(p.password);
  await page.click('.modal .btn-primary');
  await said(page, /New password saved/);
  await h.goto("#/movies");
  await page.waitForSelector(".card");
  assert.equal((await api.call("POST", `/api/profiles/${p.id}/unlock`, { password: "a-new-one-1" })).status, 200);
});

// (the finger was on its way to "Name" when the line of a TV came in above it: the robot's press-13, once in 13 runs)
for (const [what, wait, least] of [["a moment after the page: it is drawn with them, and nothing goes down a line", 300, 1], ["not at all: the page does not wait for it", 0, 0]]) {
  ui.test(`Devices: the list of the TVs comes ${what}`, async (h) => {
    const { page } = h;
    await h.signIn(await h.freshProfile());
    await page.addInitScript(([wait]) => {
      // the server's own list is not heard, only this one
      const own = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage");
      Object.defineProperty(WebSocket.prototype, "onmessage", { ...own, set(fn) { own.set.call(this, (e) => { if (!String(e.data).includes('"remote_devices"')) fn.call(this, e); }); } });
      const tv = { deviceId: "tv-1", name: "Living room TV", kind: "tv", form: "tv", mine: true, wall: false, caps: {}, state: { screen: "home", appState: "active" } };
      window.stood = [];
      let named = 0;
      new MutationObserver(() => {
        // (set before the page's own timer, and shorter than it: first on the slowest machine too)
        if (wait && !named && document.querySelector(".set-main h2")) {
          const ws = import("/js/ws.js");
          named = setTimeout(async () => (await ws).emit({ type: "remote_devices", devices: [tv], now: Date.now() }), wait);
        }
        const n = document.querySelector('[data-ui="settings.devname"]'), y = n && Math.round(n.getBoundingClientRect().top);
        if (n && window.stood.at(-1) !== y) window.stood.push(y);
      }).observe(document, { childList: true, subtree: true });
    }, [wait]);
    await h.goto("#/preferences/devices");
    await page.waitForSelector('[data-ui="settings.devname"]');
    if (least) await page.waitForSelector('[data-ui="settings.tv"]');
    await page.waitForTimeout(300);
    const stood = await page.evaluate(() => window.stood);
    assert.equal(stood.length, 1, `"Name" stood at ${stood.join(" px, then at ")} px`);
    assert.equal(await page.locator('[data-ui="settings.tv"]').count(), least);
  });
}

ui.test("signed-in devices: one line per kind of device, five then All; Sign out everywhere else keeps this one", async (h) => {
  const { page, api, context, srv } = h;
  const p = await api.createProfile("Sess" + Date.now().toString(36).slice(-5));
  const username = p.name.toLowerCase();
  await api.post("/api/auth/claim", { profileId: p.id, username }, await api.as(p));
  const UA = ["Windows NT 10.0) Chrome/120.0", "Macintosh; Intel Mac OS X 10_15) Version/17.0 Safari/605", "X11; Linux x86_64) Chrome/120.0", "Windows NT 10.0; rv:120.0) Gecko/20100101 Firefox/120.0", "iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604", "Linux; Android 14; Pixel 8) Chrome/120.0 Mobile Safari/537"];
  for (let i = 0; i < 24; i++) await fetch(`${srv.url}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": `Mozilla/5.0 (${UA[i % UA.length]}` }, body: JSON.stringify({ username, password: p.password }) });
  await context.request.post(`${srv.url}/api/auth/login`, { data: { username, password: p.password } });
  await h.signIn(p);
  await open(h, "devices");
  await page.waitForSelector('[data-ui="settings.devices.all"]');
  const names = () => page.locator('.set-part:has(h3:has-text("Signed in")) .line b').allInnerTexts();
  assert.equal((await names()).length, 6, "five and Sign out everywhere else");
  await page.click('[data-ui="settings.devices.all"]');
  const all = (await names()).slice(0, -1);
  assert.ok(all.length >= 6 && new Set(all).size === all.length, `no device twice: ${all}`);
  await page.click('[data-ui="settings.signout.all"]');
  await page.click('.modal .btn:has-text("Sign out")');
  await said(page, /Only this device/);
  await h.goto("#/movies");
  await page.waitForSelector(".card");
});

ui.test("a browser that refuses notifications: said in words, and Aurora still tells it in the app", async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await page.addInitScript(() => { if ("Notification" in window) Notification.requestPermission = () => Promise.resolve("denied"); });
  await open(h, "downloads");
  await line(page, "Also when Aurora is closed").click();
  await said(page, /doesn't let it send/);
  assert.equal(await line(page, "Tell me when something is ready").getAttribute("aria-checked"), "true");
  assert.notEqual(await page.evaluate(() => localStorage.getItem("aurora-notify-ready")), "1");
});

ui.run({ concurrency: 2 });
