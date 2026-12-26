// The pages you look around in: Movies and Shows (screens/browse.js), My List
// (screens/mylist.js) and Help me choose (screens/choose.js).
//
// The instance is offline: what the outside catalogue would say is answered by
// the page's own network here, and everything else by the private server.
const assert = require("node:assert/strict");
const { suite, waitForScreen, PHONE } = require("./helpers");

const ui = suite();

const names = (page, sel = ".grids .card") => page.evaluate((s) => [...document.querySelectorAll(s)].filter((c) => c.offsetParent).map((c) => (c.getAttribute("aria-label") || "").split(",")[0]), sel);
const are = (page, want, sel = ".grids .card") => page.waitForFunction(([w, s]) => JSON.stringify([...document.querySelectorAll(s)].filter((c) => c.offsetParent).map((c) => (c.getAttribute("aria-label") || "").split(",")[0])) === JSON.stringify(w), [want, sel]);
const hold = (page, want) => page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll(".grids .card")].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]).sort()) === JSON.stringify(w), want); // (in any order)
const card = (title) => `.grids .card[aria-label^="${title}"]`;
const menu = (page, words) => page.click(`.menu [role^="menuitem"]:has-text("${words}")`);
const toastSays = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll("#toasts .toast")].some((n) => n.textContent.includes(t)), text);
const film = (i, extra = {}) => ({ imdbId: `tt55${String(i).padStart(5, "0")}`, type: "movie", title: `Popular ${i}`, year: 2024, poster: null, genres: ["Drama"], ...extra });
// the outside catalogue: pages of films, or a failure
const catalogue = async (page, answer) => {
  const asked = [];
  await page.route(/\/api\/catalog\?/, (route) => {
    const q = Object.fromEntries(new URL(route.request().url()).searchParams);
    asked.push(q);
    const r = answer(q);
    return r ? route.fulfill({ json: r }) : route.fulfill({ status: 502, json: { error: "x" } });
  });
  return asked;
};
const lists = async (api, me) => (await api.get(`/api/profiles/${me.id}/watchlist`, await api.as(me))).items.map((i) => i.id);
const save = async (api, me, ids) => { const h = await api.as(me); for (const itemId of ids) await api.post(`/api/profiles/${me.id}/watchlist`, { itemId, add: true }, h); };

ui.test("Movies: popular titles with what is on this server among them; the next page comes by itself; a genre and a filter change the list", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 59, 60); // seen to the end
  const asked = await catalogue(page, (q) => {
    if (q.genre === "Comedy") return { items: [film(900, { title: "A Comedy", genres: ["Comedy"] })], hasMore: false };
    const p = Number(q.page || 0);
    return { items: Array.from({ length: 30 }, (_, i) => film(p * 100 + i)), hasMore: p < 2 };
  });
  await page.route(/\/api\/catalog\/genres/, (route) => route.fulfill({ json: { genres: ["Comedy", "Drama"] } }));
  await signIn(me);
  await goto("#/movies");
  await page.waitForSelector(card("Test Film Two"));
  assert.match((await names(page))[0], /^Popular 0$/, "what is popular leads");
  await page.waitForFunction(() => { scrollTo(0, 1e6); return document.querySelectorAll(".grids .card").length > 80; });
  assert.deepEqual([...new Set(asked.map((q) => Number(q.page || 0)))], [0, 1, 2]);
  const all = await names(page);
  assert.equal(new Set(all).size, all.length, "a title came twice");

  await page.click('.genres button:text-is("Comedy")');
  await page.waitForSelector(card("A Comedy"));
  await page.waitForFunction(() => !document.querySelector('.grids .card[aria-label^="Popular"]'));
  await page.click('.genres button:text-is("All")');
  await page.waitForSelector(card("Popular 0"));

  // only what plays at once, and not what was seen
  await page.click('[data-ui="browse.sort.open"]');
  await menu(page, "On this server");
  await hold(page, ["Test Film One", "Test Film Two"]);
  await page.click('[data-ui="browse.sort.open"]');
  await menu(page, "Not watched yet");
  await are(page, ["Test Film Two"]);
});

ui.test("the outside catalogue is down: what is on this server is there all the same, with a way to try again", { allow: [/Failed to load resource/] }, async ({ page, goto, signIn, freshProfile }) => {
  let up = false;
  await catalogue(page, () => (up ? { items: [film(1)], hasMore: false } : null));
  await signIn(await freshProfile());
  await goto("#/movies");
  await hold(page, ["Test Film One", "Test Film Two"]);
  up = true;
  await page.click('[data-ui="browse.retry"]');
  await page.waitForSelector(card("Popular 1"));
  await page.click('.bar [data-ui="nav.shows"]');
  await page.waitForSelector(card("Test Show"));
});

ui.test("My List changed in another tab: seen on coming back to this one", async ({ page, goto, signIn, freshProfile, lib }) => {
  const who = await freshProfile();
  await signIn(who);
  await goto("#/list");
  await page.getByText("Nothing saved yet").waitFor();
  const comeBack = () => page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 20000;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const elsewhere = (on) => page.evaluate(([id, item, yes]) => fetch(`/api/profiles/${id}/watchlist`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId: item, add: yes }) }).then((r) => r.status), [who.id, lib.film1.id, on]);
  assert.equal(await elsewhere(true), 200);
  await comeBack();
  await page.waitForSelector(card("Test Film One"));
  assert.equal(await elsewhere(false), 200);
  await comeBack();
  await page.getByText("Nothing saved yet").waitFor();
});

ui.test("Back from a title lands on the same genre and the same place", async ({ page, goto, signIn, freshProfile }) => {
  await catalogue(page, (q) => ({ items: Array.from({ length: 60 }, (_, i) => film(i, { genres: [q.genre || "Drama"] })), hasMore: false }));
  await page.route(/\/api\/catalog\/genres/, (route) => route.fulfill({ json: { genres: ["Comedy"] } }));
  await signIn(await freshProfile());
  await goto("#/movies");
  await page.click('.genres button:text-is("Comedy")');
  await page.waitForSelector(card("Popular 40"));
  await page.evaluate(() => scrollTo(0, 700));
  await page.waitForTimeout(200);
  await goto("#/list");
  await page.goBack();
  await page.waitForSelector(card("Popular 40"));
  await page.waitForFunction(() => Math.abs(scrollY - 700) < 40);
  assert.equal(await page.textContent(".genres .on"), "Comedy");
});

ui.test("Back, Forward and a reload: each page of the way stands where it was left", async ({ page, goto, signIn, freshProfile }) => {
  await catalogue(page, () => ({ items: Array.from({ length: 60 }, (_, i) => film(i)), hasMore: false }));
  await signIn(await freshProfile());
  const at = async (hash, y) => {
    await page.waitForFunction(([h, to]) => location.hash === h && Math.abs(scrollY - to) < 40, [hash, y]);
    await page.waitForTimeout(150);
  };
  for (const [hash, y] of [["#/movies", 700], ["#/shows", 400]]) {
    await goto(hash);
    await page.waitForSelector(card("Popular 40"));
    await page.evaluate((to) => scrollTo(0, to), y);
    await at(hash, y);
  }
  await goto("#/list");
  await page.goBack();
  await at("#/shows", 400);
  await page.goBack();
  await at("#/movies", 700);
  await page.goForward();
  await at("#/shows", 400);
  await page.reload();
  await at("#/shows", 400);
  await page.goBack();
  await at("#/movies", 700);
});

ui.test("phone: far down a long page, Back lands on the poster you left", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await catalogue(page, (q) => ({ items: Array.from({ length: 60 }, (_, i) => film(+q.page * 60 + i)), hasMore: +q.page < 5 }));
  await signIn(await freshProfile());
  await goto("#/movies");
  await page.waitForFunction(() => { scrollTo(0, document.documentElement.scrollHeight); return document.querySelectorAll(".grids .card").length > 260; }, null, { polling: 100 });
  const top = () => page.evaluate(() => Math.round(document.querySelector('.grids .card[aria-label^="Popular 200"]').getBoundingClientRect().top));
  await page.evaluate(() => scrollBy(0, document.querySelector('.grids .card[aria-label^="Popular 200"]').getBoundingClientRect().top - 200));
  await page.waitForTimeout(300);
  const was = await top();
  await page.click(card("Popular 200"));
  await page.waitForFunction(() => location.hash.startsWith("#/discover/"));
  await page.goBack();
  await page.waitForSelector(card("Popular 200"));
  await page.waitForFunction((w) => Math.abs(document.querySelector('.grids .card[aria-label^="Popular 200"]').getBoundingClientRect().top - w) < 12, was);
});

ui.test("My List: a title leaves the page at once, Undo puts it back where it was, and the server knows both", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await save(api, me, [lib.film2.id, lib.film1.id, lib.show.id]); // latest added first
  await signIn(me);
  await goto("#/list");
  await are(page, ["Test Show", "Test Film One", "Test Film Two"]);
  await page.click(card("Test Film One"), { button: "right" });
  assert.match(await page.locator('.menu [role^="menuitem"]').first().textContent(), /Remove from My List/, "taking it off is the first line here");
  await menu(page, "Remove from My List");
  await are(page, ["Test Show", "Test Film Two"]);
  await toastSays(page, "Undo");
  for (let i = 0; i < 40 && (await lists(api, me)).length > 2; i++) await page.waitForTimeout(50);
  assert.deepEqual(await lists(api, me), [lib.show.id, lib.film2.id]);
  await page.click('#toasts button:has-text("Undo")');
  await are(page, ["Test Show", "Test Film One", "Test Film Two"]);
  for (let i = 0; i < 40 && (await lists(api, me)).length < 3; i++) await page.waitForTimeout(50);
  assert.equal((await lists(api, me)).length, 3);
});

ui.test("My List: a removal the server refuses puts the title back and says so", { allow: [/Failed to load resource.*\/watchlist/] }, async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await save(api, me, [lib.film2.id, lib.film1.id]);
  await signIn(me);
  await goto("#/list");
  await are(page, ["Test Film One", "Test Film Two"]);
  await page.route("**/api/profiles/*/watchlist", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 503, json: { error: "" } }) : route.continue()));
  await page.click(card("Test Film One"), { button: "right" });
  await menu(page, "Remove from My List");
  await are(page, ["Test Film One", "Test Film Two"]);
  await page.waitForSelector("#toasts .toast");
  assert.equal((await lists(api, me)).length, 2);
});

ui.test("My List: what you have finished lies folded at the bottom; an empty list says what it is for", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/list");
  await page.waitForSelector(".empty");
  assert.equal(await page.locator('.empty [href="#/movies"]').count(), 1);
  await save(api, me, [lib.film2.id, lib.film1.id]);
  await api.setProgress(me, lib.film1.id, 59, 60);
  await page.reload();
  await waitForScreen(page);
  await are(page, ["Test Film Two"]);
  await page.click('[data-ui="mylist.watched"]');
  await are(page, ["Test Film Two", "Test Film One"]);
});

ui.test("My List on a phone: Edit takes several off at once, with one Undo", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await save(api, me, [lib.film2.id, lib.film1.id, lib.show.id]);
  await signIn(me);
  await goto("#/list");
  await are(page, ["Test Show", "Test Film One", "Test Film Two"]);
  await page.click('[data-ui="mylist.edit"]');
  await page.click(card("Test Show"));
  await page.click(card("Test Film Two"));
  assert.equal(await page.evaluate(() => location.hash), "#/list", "a press chooses, it does not open");
  assert.match(await page.textContent('[data-ui="mylist.remove"]'), /Remove 2/);
  await page.click('[data-ui="mylist.remove"]');
  await are(page, ["Test Film One"]);
  for (let i = 0; i < 40 && (await lists(api, me)).length > 1; i++) await page.waitForTimeout(50);
  assert.deepEqual(await lists(api, me), [lib.film1.id]);
  await page.click('#toasts button:has-text("Undo")');
  await are(page, ["Test Show", "Test Film One", "Test Film Two"]);
});

ui.test("Help me choose: one title with its reason, another at a press, the one before it again, and the same one after Back", async ({ page, goto, signIn, freshProfile }) => {
  const show = (i) => ({ ...film(200 + i), type: "show", title: `Series ${i}` });
  await page.route(/\/img\/x\.jpg/, (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' }));
  await page.route(/\/api\/profiles\/[^/]+\/home|\/api\/home/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const put = (it) => ({ ...it, id: `disc:${it.imdbId}`, source: "stream", cover: "/img/x.jpg", duration: it.type === "show" ? null : 5400 });
    body.rows = [
      { id: "because-1", title: "Because you watched Heat", items: Array.from({ length: 6 }, (_, i) => put(film(i))) },
      { id: "trending-movie", title: "Popular", items: [...Array.from({ length: 3 }, (_, i) => put(film(100 + i))), put(show(1)), put(show(2))] },
    ];
    await route.fulfill({ json: body });
  });
  await signIn(await freshProfile());
  await goto("#/choose");
  await page.waitForSelector(".choose-hero .hero-do .btn-primary");
  const name = () => page.evaluate(() => document.querySelector(".choose-hero [data-ui='choose.play']").getAttribute("aria-label").slice(5));
  const changes = (was) => page.waitForFunction((w) => !document.querySelector("[data-ui='choose.play']").getAttribute("aria-label").endsWith(w), was);
  const had = [await name()];
  assert.match(await page.textContent(".choose-hero .hero-small"), /Because you watched Heat|Popular right now/);
  const facts = await page.textContent(".choose-hero .facts");
  assert.match(facts, /1h 30m/);
  assert.doesNotMatch(facts, /ends/, "this film has to come first: nobody knows when it would end");
  for (let i = 0; i < 5; i++) {
    await page.click('[data-ui="choose.again"]');
    await changes(had[had.length - 1]);
    had.push(await name());
  }
  assert.equal(new Set(had).size, had.length, "nothing comes twice before everything was shown");
  // (the way to the others, with "Previous" beside it, is not behind the dock on a low phone)
  const size = page.viewportSize();
  for (const [width, height] of [[375, 553], [360, 560], [320, 568], [390, 664]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => { const n = document.querySelector('[data-ui="choose.together"]'); const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 6)); });
  }
  await page.setViewportSize(size);
  await page.click('[data-ui="choose.back"]');
  await changes(had[5]);
  assert.equal(await name(), had[4], "the one before is a press away");
  await page.click('.choose-kinds button:has-text("A show")');
  await page.waitForFunction(() => /Series/.test(document.querySelector("[data-ui='choose.play']").getAttribute("aria-label")));
  const last = await name();
  await goto("#/list");
  await page.goBack();
  await page.waitForSelector(".choose-hero .hero-do .btn-primary");
  assert.equal(await name(), last);
});

// (on a low screen, between the bars of a phone's browser, the way to the others was behind the dock: nobody saw there was one)
ui.test("Choose together stands beside Help me choose, on Search and at the end of Home, and is seen on a low phone", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  const seen = (ui) => page.waitForFunction((u) => {
    const n = document.querySelector(`[data-ui="${u}"]`);
    if (!n) return false;
    const r = n.getBoundingClientRect();
    const at = (y) => { const e = document.elementFromPoint(r.left + r.width / 2, y); return !!e && n.contains(e); };
    return r.left >= 0 && r.right <= innerWidth && at(r.top + 4) && at(r.bottom - 4);
  }, ui);
  const row = (a, b) => page.evaluate(([x, y]) => { const [p, q] = [x, y].map((u) => document.querySelector(`[data-ui="${u}"]`).getBoundingClientRect()); return Math.abs(p.top - q.top) < 2 && q.left >= p.right; }, [a, b]);
  for (const [width, height] of [[390, 664], [360, 560], [320, 568], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await goto("#/search");
    await seen("search.choose");
    await seen("search.together");
    assert.ok(await row("search.choose", "search.together"), `side by side on Search, ${width} wide`);
    await goto("#/");
    await page.locator('[data-ui="home.together"]').scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await seen("home.together");
    assert.ok(await row("home.choose", "home.together"), `side by side on Home, ${width} wide`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `nothing wider than ${width}`);
  }
  await page.click('[data-ui="home.together"]');
  await page.waitForFunction(() => location.hash.startsWith("#/group"));
});

ui.test("the old addresses lead to Help me choose and to Search", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  for (const [old, now] of [["#/pick", "#/choose"], ["#/surprise", "#/choose"], ["#/ai", "#/search"]]) {
    await goto(old);
    await page.waitForFunction((h) => location.hash === h, now);
  }
});

ui.run({ concurrency: 3 });
