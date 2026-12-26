// Children mode (2026-11-11, docs/children-mode.md) on the website: the
// account's own switch, from the profile menu (desktop), More (phone) and
// Settings.
//   - the first time on: who is watching + a passcode chosen twice; after that
//     ONE click (an age and Turn on), no passcode asked;
//   - on: the feed is filtered, the mint mark is on, the menu has no Switch
//     profile / downloads / Sign out; every other device signed in to the
//     account follows LIVE (the socket), and other accounts are untouched;
//   - a younger age is a tap; an older one, or leaving, takes the passcode;
//   - "Forgot the passcode?": the account's password turns it off.
// Ratings: Test Film One all ages, Test Show 7+, Test Film Two 18+.
const assert = require("node:assert/strict");
const { suite, signIn, waitForScreen, player, certificatesSeed, assertNoHorizontalOverflow } = require("./helpers");

const ui = suite({
  server: { seed: { "cache/certificates.json": certificatesSeed({ film1: 0, show: 7, film2: 18 }) } },
  setup: async (srv) => {
    srv.profiles.dad = await srv.api.createProfile("Dad", { open: true });
  },
});

const gridIs = (page, want) => // (in any order)
  page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll("#app .grids .card")].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]).sort()) === JSON.stringify(w), want, { timeout: 20000 });
// a picture or title the grown-up page asked for just before the switch, refused once it is on (the gate doing its job)
const REFUSED = /Failed to load resource.*403/;
const kidsOn = (page) => page.evaluate(() => document.documentElement.hasAttribute("data-kids"));
// The switch has been applied on this page (it says so: "Children mode is on — 7+" / "…is off")
const told = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById("toasts").innerText), re.source, { timeout: 20000 });
const sheet = (page) => page.locator(".modal", { has: page.locator(".ages") });
const pin = (page) => sheet(page).locator('input[name="pin"]');
const age = (page, a) => sheet(page).locator(`.ages [data-age="${a}"]`);
const openFromMenu = async (page) => {
  await page.click("#face");
  await page.click('[data-ui="child.open"]');
  await sheet(page).waitFor();
};
// Another browser (its own storage) signed in to a profile.
const pageFor = async (srv, profile) => {
  const context = await ui.browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await signIn(page, srv, profile);
  return { page, context };
};

ui.test("turning on: the first time asks who is watching and a passcode; the second time it is one click", { allow: [REFUSED] }, async ({ page, goto, signIn: enter, freshProfile, api }) => {
  const mum = await freshProfile();
  await enter(mum);
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  await openFromMenu(page);
  assert.deepEqual(await sheet(page).locator(".ages button").allTextContents(), ["All ages", "7", "12", "16"]);
  await age(page, 7).click();
  await pin(page).fill("24");
  await sheet(page).locator('[data-ui="child.on"]').click();
  await sheet(page).locator(".ask-note", { hasText: "4 to 6 digits" }).waitFor();
  await pin(page).fill("2468");
  await sheet(page).locator('[data-ui="child.on"]').click();
  await sheet(page).waitFor({ state: "detached" });
  await told(page, /Children mode is on: up to 7/);
  await goto("#/movies");
  await gridIs(page, ["Test Film One"]);

  // leave, then on again: no passcode asked
  await openFromMenu(page);
  await pin(page).fill("2468");
  await sheet(page).locator('[data-ui="child.off"]').click();
  await sheet(page).waitFor({ state: "detached" });
  await told(page, /Children mode is off/);
  await openFromMenu(page);
  assert.equal(await pin(page).count(), 0, "the passcode is remembered — not asked again");
  await age(page, 0).click();
  await sheet(page).locator('[data-ui="child.on"]').click();
  await told(page, /Children mode is on: all ages/);
  const view = await page.evaluate(async (id) => (await fetch(`/api/profiles/${id}/child-mode`)).json(), mum.id);
  assert.deepEqual([view.on, view.maxAge, view.passcodeSet], [true, 0, true]);
  await goto("#/movies");
  await gridIs(page, ["Test Film One"]);
  assert.ok(api);
});

ui.test("turned on over an open Home: nothing for grown-ups is painted meanwhile, and a page with nothing says so", { allow: [REFUSED] }, async ({ page, goto, signIn: enter, freshProfile, lib }) => {
  await page.route(/\/api\/home(\?|$)/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const child = !!res.headers()["x-aurora-kids"];
    if (child) await new Promise((r) => setTimeout(r, 900)); // (a slow line: what stands there meanwhile is what a child sees)
    return route.fulfill({ response: res, json: { ...body, hero: child ? [] : body.hero, rows: child ? [] : [{ id: "new", title: "New here", items: [lib.film2] }] } });
  });
  await enter(await freshProfile());
  await goto("#/");
  const film = page.locator('#app .card[aria-label^="Test Film Two"]');
  await film.waitFor();
  await page.evaluate(() => {
    window.__seen = [];
    const before = document.querySelector(".home"); // (the page the grown-up had open; the child's is drawn after it)
    const look = () => { const now = document.querySelector(".home"); if (now && now !== before && /Test Film Two/.test(now.innerHTML)) window.__seen.push(Math.round(performance.now())); requestAnimationFrame(look); };
    look();
  });
  await openFromMenu(page);
  await pin(page).fill("2468");
  await sheet(page).locator('[data-ui="child.on"]').click();
  await page.getByText("Nothing for this age yet").waitFor();
  assert.deepEqual(await page.evaluate(() => window.__seen), [], "a film for grown-ups stood on Home in Children mode");
  await goto("#/choose");
  await page.locator(".choosing .empty", { hasText: "Nothing for this age yet" }).waitFor();
  await goto("#/search");
  await page.waitForSelector('[data-ui="search.choose"]');
  assert.equal(await page.locator('[data-ui="search.together"], [data-ui="home.together"]').count(), 0, "choosing together is not for a child");
  await goto("#/");
  await page.click("#face");
  await page.click('[data-ui="child.open"]');
  await pin(page).fill("2468");
  await sheet(page).locator('[data-ui="child.off"]').click();
  await film.waitFor();
  assert.equal(await page.locator("#app .empty").count(), 0, "a page with titles does not say it has none");
});

ui.test("a film for grown-ups that plays stops at once, one for all goes on; a wall with nothing that fits asks for a few pages and says so", { allow: [REFUSED] }, async ({ page, goto, signIn: enter, freshProfile, api, srv, lib }) => {
  const mum = await freshProfile();
  await enter(mum);
  await goto("#/list");
  const other = await pageFor(srv, mum);
  try {
    let pages = 0; // (that the wall asks for: what is read ahead, once after each switch, is not the wall's)
    await page.route(/\/api\/catalog\?/, (route) => { if (/type=show/.test(route.request().url())) pages++; return route.fulfill({ json: { items: [], hasMore: true } }); });
    for (const [film, stays] of [[lib.film1, true], [lib.film2, false]]) {
      await other.page.goto(`${srv.url}/#/play/${film.id}`, { waitUntil: "domcontentloaded" });
      await player.playing(other.page, { id: film.id, min: 0.3 });
      await api.post(`/api/profiles/${mum.id}/child-mode`, { maxAge: 7, newPasscode: "1357" });
      if (stays) {
        await told(other.page, /Children mode is on/);
        await other.page.waitForTimeout(700);
        assert.equal(await other.page.locator(".player video").count(), 1, "one for all ages goes on");
        await api.post(`/api/profiles/${mum.id}/child-mode/off`, { passcode: "1357" });
        await told(other.page, /Children mode is off/);
      } else await other.page.waitForSelector(".player", { state: "detached", timeout: 8000 });
    }
    await told(page, /Children mode is on/);
    pages = 0;
    await goto("#/shows");
    await page.waitForFunction(() => !document.querySelector("#app .browse .skeleton"));
    await page.waitForTimeout(800);
    assert.ok(pages <= 5, `the wall asked for ${pages} pages`);
  } finally {
    await other.context.close();
  }
});

ui.test("live on every device of the account — and only that account", { allow: [REFUSED] }, async ({ page, goto, signIn: enter, freshProfile, srv, profiles }) => {
  const mum = await freshProfile();
  await enter(mum);
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  const other = await pageFor(srv, mum);   // mum's second device
  const dad = await pageFor(srv, profiles.dad);
  try {
    for (const p of [other.page, dad.page]) {
      await p.goto(`${srv.url}/#/movies`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await waitForScreen(p, { timeout: 30000 });
      await gridIs(p, ["Test Film One", "Test Film Two"]);
    }
    // on, from the first device
    await openFromMenu(page);
    await age(page, 7).click();
    await pin(page).fill("1357");
    await sheet(page).locator('[data-ui="child.on"]').click();
    // the second device follows by itself (the socket), lands on Home, and is filtered
    await told(other.page, /Children mode is on: up to 7/);
    await other.page.evaluate(() => { location.hash = "#/movies"; });
    await gridIs(other.page, ["Test Film One"]);
    // the second device's own pictures and video requests are locked too (its cookie)
    const lock = await other.page.evaluate(async () => (await (await fetch("/api/kids/status")).json()).lock);
    assert.equal(lock && lock.profile, mum.id);
    // dad's browser: untouched
    await dad.page.waitForTimeout(1500);
    assert.equal(await kidsOn(dad.page), false);
    await dad.page.evaluate(() => { location.hash = "#/shows"; });
    await dad.page.evaluate(() => { location.hash = "#/movies"; });
    await gridIs(dad.page, ["Test Film One", "Test Film Two"]);

    // off, from the SECOND device: the first follows
    await openFromMenu(other.page);
    await pin(other.page).fill("1357");
    await sheet(other.page).locator('[data-ui="child.off"]').click();
    await told(page, /Children mode is off/);
    assert.equal(await page.evaluate(async () => (await (await fetch("/api/kids/status")).json()).lock), null, "the first device's lock is gone too");
    await goto("#/movies");
    await gridIs(page, ["Test Film One", "Test Film Two"]);
  } finally {
    await other.context.close();
    await dad.context.close();
  }
});

ui.test("while on: a younger age is a tap; an older one takes the passcode", { allow: [/Failed to load resource.*40[13]/] }, async ({ page, goto, signIn: enter, freshProfile }) => {
  const mum = await freshProfile();
  await enter(mum);
  await goto("#/");
  await page.evaluate(async (id) => fetch(`/api/profiles/${id}/child-mode`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxAge: 12, newPasscode: "8642" }) }), mum.id);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-kids"));
  await goto("#/shows");
  await gridIs(page, ["Test Show"]);
  // younger: All ages, one tap, no passcode
  await openFromMenu(page);
  await age(page, 0).click();
  await sheet(page).waitFor({ state: "detached" });
  await told(page, /on: all ages/);
  await goto("#/shows");
  await gridIs(page, []);
  // older again: the passcode
  await openFromMenu(page);
  await age(page, 12).click();
  const allow = sheet(page).locator('.btn-primary[data-ui="child.age"]');
  assert.equal(await allow.textContent(), "Allow up to 12");
  await pin(page).fill("1111");
  await allow.click();
  await sheet(page).locator(".ask.no").waitFor();
  await pin(page).fill("8642");
  await allow.click();
  await sheet(page).waitFor({ state: "detached" });
  await told(page, /on: up to 12/);
  await goto("#/shows");
  await gridIs(page, ["Test Show"]);
});

ui.test("forgot the passcode: the account's own password turns Children mode off", { allow: [/Failed to load resource.*40[13]/] }, async ({ page, goto, signIn: enter, srv }) => {
  const mum = await srv.api.createProfile(`Mum${Date.now().toString(36).slice(-4)}`, { password: "mum-secret-9" });
  await enter(mum);
  await goto("#/");
  await page.evaluate(async (id) => fetch(`/api/profiles/${id}/child-mode`, { method: "POST", headers: { "Content-Type": "application/json", "X-Profile-Token": sessionStorage.getItem(`aurora-token-${id}`) }, body: JSON.stringify({ maxAge: 7, newPasscode: "2468" }) }), mum.id);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-kids"));
  await openFromMenu(page);
  await sheet(page).locator('[data-ui="child.forgot"]').click();
  const proof = page.locator('.modal input[name="password"]');
  await proof.fill("wrong-one");
  await proof.press("Enter");
  await page.locator(".modal .ask.no").waitFor();
  await proof.fill("mum-secret-9");
  await proof.press("Enter");
  await told(page, /Children mode is off/);
  // the next one asks for a new passcode
  await openFromMenu(page);
  assert.equal(await pin(page).count(), 1);
});

// (REFUSED: a picture or a title the page asked for just before the switch
// is refused once Children mode is on — the gate doing its job)
ui.test("a phone 320 wide: on and off from your page, the ages in one row, nothing spills", { viewport: { width: 320, height: 640 }, allow: [REFUSED] }, async ({ page, goto, signIn: enter, freshProfile }) => {
  await enter(await freshProfile());
  await goto("#/you");
  await page.click('[data-ui="child.open"]');
  await sheet(page).waitFor();
  const tops = await sheet(page).locator(".ages button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, `the four ages are on one row (${tops})`);
  await assertNoHorizontalOverflow(page);
  await age(page, 7).click();
  await pin(page).fill("2468");
  await sheet(page).locator('[data-ui="child.on"]').click();
  await told(page, /Children mode is on/);
  await goto("#/you");
  await page.locator('[data-ui="child.open"]', { hasText: "Leave Children mode" }).waitFor();
  for (const no of ["you.switch", "you.signout"]) assert.equal(await page.locator(`#app [data-ui="${no}"]`).count(), 0, `${no} in Children mode`);
});

ui.run({ concurrency: 2 });
