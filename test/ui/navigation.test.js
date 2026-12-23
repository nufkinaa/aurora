// Navigation and the shell: every route renders, at a desktop and a phone
// size, with no console errors, no sideways scroll and no skeleton left
// behind; Back and Forward work.
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { suite, waitForScreen, assertNoHorizontalOverflow, DESKTOP, PHONE } = require("./helpers");
const { title } = require("./support/door");

const ui = suite({
  setup: async (srv) => {
    srv.profiles.open = await srv.api.createProfile("Open", { open: true });
  },
});

// One entry per route() in public/js/main.js: where to go, and what "it
// rendered" means there. The first test below fails when main.js gains a
// route this table does not know, so the list cannot silently go stale.
//   hash      what to open
//   lands     the hash the app should end on (default: the one opened)
//   selector  what must be in #app (default: a .screen)
//   text      a string the screen must show
//   toast     a toast the app must raise
const ROUTES = (lib) => ({
  "/": { hash: "#/", selector: ".screen .hero" },
  "/movies": { hash: "#/movies", text: "Movies" },
  "/shows": { hash: "#/shows", text: "Shows" },
  "/list": { hash: "#/list", text: "My List" },
  "/search": { hash: "#/search", selector: ".screen.finding" },
  "/search/:q": { hash: "#/search/Test%20Film", lands: "#/search", selector: ".screen.finding", text: "Test Film One" },
  "/movie/:id": { hash: `#/movie/${lib.film1.id}`, text: "Test Film One" },
  "/show/:id": { hash: `#/show/${lib.show.id}`, selector: ".screen .episodes .ep", text: "Test Show" },
  "/play/:id": { hash: `#/play/${lib.film1.id}`, selector: ".player video" },
  "/downloads": { hash: "#/downloads", text: "Downloads" },
  "/saved": { hash: "#/saved", text: "Downloads" },
  // no such party: a toast, and Home
  "/party/:code": { hash: "#/party/ZZZZ", lands: "#/", toast: "No party with that code" },
  // A catalogue title needs the outside world for everything it shows. With
  // none in reach the page must say so, with a way on; not hang or throw.
  "/discover/:type/:id": { hash: "#/discover/movie/tt0000001", selector: ".screen.title-page .empty .btn" },
  "/preferences": { hash: "#/preferences", phone: "#/you", text: "Settings" }, // (on a phone the groups of Settings stand on You)
  "/settings": { hash: "#/settings", lands: "#/preferences", phone: "#/you", text: "Settings" },
  "/you": { hash: "#/you", lands: "#/preferences/account", phone: "#/you", text: "Settings" },
  "/preferences/:group": { hash: "#/preferences/devices", text: "Devices" },
  "/wrapped": { hash: "#/wrapped", selector: ".screen.wrapped" }, // (an empty year, or the show)
  "/taste": { hash: "#/taste", text: "Pick a few you loved" },
  "/choose": { hash: "#/choose", text: "Help me choose" },
  "/pick": { hash: "#/pick", lands: "#/choose" },
  "/surprise": { hash: "#/surprise", lands: "#/choose" },
  "/ai": { hash: "#/ai", lands: "#/search" },
  "/new": { hash: "#/new", text: "What's new" },
  // household recommendations: the Show all page, and its "You sent" tab
  "/household": { hash: "#/household", text: "From people you know" },
  "/household/sent": { hash: "#/household/sent", text: "You sent" },
  // a franchise in order (the curated list ships with the server)
  "/franchise/:id": { hash: "#/franchise/toy-story", selector: ".screen .grids .card", text: "Toy Story 2" },
  // the Calendar: a profile with nothing in its list says how to fill it
  "/calendar": { hash: "#/calendar", text: "the shows you watch and the sequels of movies you watched show up here" },
  // a pairing code nobody issued (these two are on the door, not in the app)
  "/pair/:code": { hash: "#/pair/ABCD12", door: "That code has ended" },
  // {host}/link with no code: the field to type the TV's code into
  "/pair": { hash: "#/pair", door: "Sign in a TV" },
  // the phone as a remote [phone-remote]. (The walks run side by side as the
  // same profile, so the other walk's desktop page can be a device in the
  // list — the remote then picks it and names it in the address: no fixed
  // landing and no fixed words.)
  // "What do we watch tonight?": start or join; a code nobody issued goes back to the start
  "/group": { hash: "#/group", lands: null, selector: ".screen .lobby" },
  "/group/:code": { hash: "#/group/ZZZZ", text: "That room is closed" },
  "/remote": { hash: "#/remote", lands: null, selector: ".screen.rm" },
  "/remote/:id": { hash: "#/remote/tv-gone-000000", lands: null, selector: ".screen.rm" },
});
// The browser's own "Failed to load resource" line for the answers above
// that are SUPPOSED to be a 404.
const EXPECTED_404 = [/Failed to load resource.*404.*\/api\/(party|auth\/device\/describe)\//, /Failed to load resource.*404.*\/api\/profiles\/[^/]+\/group\/join/];

test("the route table covers every route in public/js/main.js", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "public", "js", "main.js"), "utf-8");
  const declared = [...src.matchAll(/^route\(\s*"([^"]+)"|\["(\/[\w/]+)", "#\//gm)].map((m) => m[1] || m[2]); // (and the old addresses that lead on)
  assert.ok(declared.length >= 15, `only found ${declared.length} route() calls — did main.js change shape?`);
  const known = Object.keys(ROUTES({ film1: {}, show: {} }));
  assert.deepEqual(declared.filter((r) => !known.includes(r)), [], "routes in main.js that navigation.test.js does not visit");
  assert.deepEqual(known.filter((r) => !declared.includes(r)), [], "routes this test visits that main.js no longer has");
});

const walk = (viewport, label) =>
  ui.test(`every route renders at ${label} (${viewport.width}×${viewport.height})`, { viewport, allow: EXPECTED_404 }, async ({ page, goto, signIn, profiles, lib, problems }) => {
    await signIn(profiles.open);
    await goto("#/");
    const failures = [];
    for (const [pattern, r] of Object.entries(ROUTES(lib))) {
      const before = problems.length;
      try {
        // each from a known place, so "the page left" is distinguishable
        await goto("#/new");
        if (r.door) {
          await goto(r.hash, { wait: false });
          await title(page, r.door);
          await assertNoHorizontalOverflow(page, pattern);
          continue;
        }
        await goto(r.hash, { selector: `#app ${r.selector || ".screen"}` });
        if (r.toast) await page.waitForFunction((t) => document.getElementById("toasts").innerText.includes(t), r.toast);
        const lands = viewport === PHONE && r.phone ? r.phone : r.lands === undefined ? r.hash : r.lands;
        if (lands) await page.waitForFunction((h) => location.hash === h, lands);
        if (r.text) await page.waitForFunction((t) => document.getElementById("app").innerText.includes(t), r.text);
        await waitForScreen(page);
        // the skeleton must not come back once the screen is up
        await page.waitForTimeout(250);
        assert.equal(await page.locator(".route-skel").count(), 0, "the route skeleton is still on the page");
        await assertNoHorizontalOverflow(page, pattern);
        if (pattern === "/play/:id") {
          // the player stacks over everything; leave it the way a viewer does
          await page.keyboard.press("Escape");
          await page.keyboard.press("Escape");
          await page.waitForSelector(".player", { state: "detached" });
        }
      } catch (e) {
        failures.push(`${pattern} (${r.hash}): ${String(e.message).split("\n")[0]}`);
      }
      for (const p of problems.slice(before)) failures.push(`${pattern} (${r.hash}): ${p}`);
      problems.length = before; // reported above, with the route's name on it
    }
    assert.deepEqual(failures, [], `${failures.length} route problem(s) at ${label}`);
  });

walk(DESKTOP, "desktop");
walk(PHONE, "phone");

ui.test("a page still on its way shows its name at once, where it stays", { viewport: PHONE }, async ({ page, signIn, profiles, goto }) => {
  await signIn(profiles.open);
  let letGo;
  const held = new Promise((r) => { letGo = r; });
  await page.route(/\/js\/screens\/whatsnew\.js/, async (route) => { await held; route.continue().catch(() => {}); });
  await goto("#/");
  await page.evaluate(() => { location.hash = "#/new"; });
  const place = (sel) => page.locator(sel).evaluate((n) => { const r = n.getBoundingClientRect(); return { text: n.textContent, left: r.left, mid: r.top + r.height / 2 }; });
  await page.waitForSelector(".route-skel .page-title");
  const first = await place(".route-skel .page-title");
  letGo();
  await waitForScreen(page);
  const then = await place(".wn .page-title");
  assert.equal(first.text, then.text);
  assert.ok(Math.abs(first.left - then.left) < 3 && Math.abs(first.mid - then.mid) < 6, JSON.stringify({ first, then }));
});

ui.test("deep links open straight on their screen after a cold load", async ({ page, signIn, profiles, lib, srv }) => {
  await signIn(profiles.open);
  for (const [hash, text] of [
    [`#/show/${lib.show.id}`, "Test Show"],
    [`#/movie/${lib.film2.id}`, "Test Film Two"],
    ["#/preferences", "Settings"],
    ["#/list", "My List"],
  ]) {
    await page.goto(`${srv.url}/${hash}`);
    await waitForScreen(page);
    await page.waitForFunction((t) => document.getElementById("app").innerText.includes(t), text);
    assert.equal(await page.evaluate(() => location.hash), hash);
    assert.equal(await page.locator(".route-skel").count(), 0);
  }
});

ui.test("Back and Forward walk the history; the Back key leaves a sub-page", async ({ page, goto, signIn, profiles, lib }) => {
  await signIn(profiles.open);
  await goto("#/");
  await page.click('.bar a[href="#/movies"]');
  await page.waitForSelector('.grid .card[aria-label^="Test Film One"]');
  await page.click('.grid .card[aria-label^="Test Film One"]');
  await page.waitForFunction((id) => location.hash === `#/movie/${id}`, lib.film1.id);
  await page.waitForSelector(".title-page .tools");

  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.waitForSelector('.grid .card[aria-label^="Test Film One"]');
  assert.equal(await page.locator('.bar a[href="#/movies"][aria-current="page"]').count(), 1, "the nav marks the screen you came back to");

  await page.goForward();
  await page.waitForFunction((id) => location.hash === `#/movie/${id}`, lib.film1.id);
  await page.waitForFunction(() => /Test Film One/.test(document.title));

  // Escape is "Back" on a keyboard (and on a TV remote)
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.waitForSelector(".grid .card");
});

ui.test("an unknown route and a malformed one both fall back to Home", async ({ page, goto, signIn, profiles }) => {
  await signIn(profiles.open);
  await goto("#/movies");
  await goto("#/no-such-screen", { wait: false });
  await page.waitForFunction(() => location.hash === "#/");
  await page.waitForSelector(".screen .hero");
  await goto("#/search/%", { wait: false }); // a broken %-escape
  await page.waitForFunction(() => location.hash === "#/");
  await page.waitForSelector(".screen .hero");
});

// Two renders at once (router.js): Back to Search while the title page is
// still waiting for its data used to leave BOTH screens in #app — two
// Search boxes, the late title page drawn under it. The title's own answer
// is held here so the overlap happens every time.
ui.test("Back while a title page is still loading leaves one screen: the one Back went to", async ({ page, goto, signIn, profiles, lib }) => {
  await signIn(profiles.open);
  await goto("#/search");
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route(`**/api/item/${lib.film1.id}*`, async (route) => { await held; await route.continue(); });
  await page.evaluate((id) => { location.hash = `#/movie/${id}`; }, lib.film1.id);
  await page.waitForFunction(() => /^#\/movie\//.test(location.hash));
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/search");
  await waitForScreen(page, { selector: ".screen.finding" });
  release(); // the title page's answer arrives after Search is up
  await page.waitForTimeout(1500);
  await page.unroute(`**/api/item/${lib.film1.id}*`);
  assert.equal(await page.locator("#app .screen").count(), 1, "one screen in #app");
  assert.equal(await page.locator("#app .title-page").count(), 0, "the late title page is not drawn");
  // and the Search that stayed works
  await page.locator("#find").fill("test film");
  await page.waitForSelector("#app .find-best .btn-primary");
});

ui.run({ concurrency: 2 });

ui.test("letters that come too late for the first page are there on the next one", async ({ page, goto, signIn, profiles }) => {
  let given = 0;
  await page.route(/aurora-text-latin\.woff2/, async (r) => { given++; await new Promise((z) => setTimeout(z, 1500)); await r.continue(); });
  await signIn(profiles.open);
  const width = () => page.evaluate(() => {
    const s = Object.assign(document.createElement("span"), { textContent: "Wonderful evening RQg" });
    s.style.cssText = "font:600 100px var(--font);position:absolute;white-space:nowrap";
    document.body.append(s);
    const w = s.offsetWidth;
    s.remove();
    return w;
  });
  await page.reload();
  await waitForScreen(page);
  const first = await width();
  await page.waitForTimeout(2000);
  assert.equal(await width(), first, "the page somebody is reading does not change its letters");
  const before = given;
  await goto("#/movies");
  await page.waitForFunction(() => [...document.fonts].filter((f) => f.family.includes("Aurora Text") && f.status === "loaded").length > 1);
  assert.notEqual(await width(), first);
  assert.ok(given <= before + 1);
});
