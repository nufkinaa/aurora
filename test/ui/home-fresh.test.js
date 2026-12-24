// A faster first Home, without the screen changing under the viewer
// (elia, 2026-10-19). screens/home.js paints Home from the copy of the last
// answer this browser kept, before /api/home has answered; the new answer is
// then merged in by public/js/homeMerge.js's rule: the shelves on screen and
// their cards keep their places, the focused card stays, shelves off screen
// take the new answer, and the held parts catch up when the viewer scrolls,
// is idle, or leaves Home.
//
// Home's answers here are made up (page.route) so they can be big and can
// change in every way the server's do: shelves reordered, one dropped, a new
// one on top, cards re-ranked, one just added. Desktop and phone, both looks.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite({
  setup: async (srv) => {
    // the kids switch needs the household PIN
    const kids = await srv.api.call("GET", "/api/kids/status");
    srv.kidsAvailable = kids.status === 200 && Array.isArray(kids.body.ages);
    if (srv.kidsAvailable) await srv.api.adminPost("/api/admin/kids-pin", { pin: "2468" });
  },
});

// Made-up titles warm their pages on hover/focus (prefetch.js): those reads
// are refused by the private server, and that is fine here.
const ALLOW = [/Failed to load resource.*\/api\/(item|discover|library\/for)\b/, /Failed to load resource.*404/];

// ---------- the two answers ----------
const covers = (lib) => [lib.film1.cover, lib.film2.cover, lib.film3 && lib.film3.cover, lib.show.cover].filter(Boolean);
const title = (rowId, i) => `${rowId.toUpperCase()} Title ${i}`;
const item = (lib, rowId, i, extra = {}) => ({
  id: `fake-${rowId}-${i}`,
  type: i % 3 === 0 ? "show" : "movie",
  title: title(rowId, i),
  year: 2000 + (i % 20),
  cover: covers(lib)[i % covers(lib).length],
  ...extra,
});
const ROW_IDS = ["recs", "because", "new-movies", "trending", "upcoming", "genre-drama", "genre-comedy", "genre-crime", "genre-action", "movies"];
const answerA = (lib) => ({
  hero: [lib.film1, lib.film2, lib.show].map((x) => ({ id: x.id, type: x.type || (x.seasons ? "show" : "movie"), title: x.title, year: x.year, cover: x.cover, backdrop: x.backdrop || null })),
  rows: ROW_IDS.map((id) => ({ id, title: `Shelf ${id}`, items: Array.from({ length: 18 }, (_, i) => item(lib, id, i)) })),
});
// The server's next answer: a new shelf on top, the first two shelves'
// cards re-ranked (reversed), the third shelf dropped, the rest of the
// shelves in reverse order, one title in the first shelf just added.
const answerB = (lib) => {
  const a = answerA(lib);
  const rows = a.rows.map((r) => ({ ...r, items: r.items.slice() }));
  rows[0].items.reverse();
  rows[1].items.reverse();
  rows[0].items = rows[0].items.map((x) => (x.id === "fake-recs-1" ? { ...x, addedAt: Date.now() } : x));
  rows[rows.length - 1].items.reverse(); // "movies", far below the screen
  const [r0, r1, , ...rest] = rows;
  return { hero: a.hero, rows: [{ id: "party", title: "Shelf party", items: Array.from({ length: 6 }, (_, i) => item(lib, "party", i)) }, r0, r1, ...rest.reverse()] };
};

// Serve Home's answer from `state.body`; while `state.hold` is a promise, the
// answer waits for it (and `state.waiting` says so).
const serveHome = async (page) => {
  const st = { body: null, hold: null, waiting: 0, served: 0 };
  await page.route(/\/api\/home\?/, async (route) => {
    st.waiting++;
    if (st.hold) await st.hold;
    st.waiting--;
    st.served++;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(st.body) }).catch(() => {});
  });
  return st;
};
const gate = () => {
  let open;
  const p = new Promise((r) => (open = r));
  return { p, open };
};

// ---------- what is on screen ----------
const onScreen = (page) =>
  page.evaluate(() => {
    const vh = innerHeight;
    const vw = innerWidth;
    const out = { rows: [], cards: [] };
    for (const row of document.querySelectorAll("#app [data-row-id]")) {
      const r = row.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || !r.height) continue;
      out.rows.push({ id: row.dataset.rowId, top: Math.round(r.top) });
      [...row.querySelectorAll(".row-scroller > .card")].forEach((c, i) => {
        const b = c.getBoundingClientRect();
        if (!(b.width > 0 && b.right > 0 && b.left < vw)) return;
        out.cards.push({ row: row.dataset.rowId, i, title: (c.getAttribute("aria-label") || "").split(",")[0], x: Math.round(b.left), y: Math.round(b.top) });
      });
    }
    return out;
  });
// ... once nothing moves any more (a focused card grows, pictures arrive)
const atEase = async (page) => {
  for (let last = null, same = 0, i = 0; ; i++) {
    const now = await onScreen(page);
    same = JSON.stringify(now) === JSON.stringify(last) ? same + 1 : 0;
    if (same === 5 || i > 100) return now;
    last = now;
    await page.waitForTimeout(100);
  }
};
const shelfTitles = (page, rowId) =>
  page.evaluate((id) => [...document.querySelectorAll(`#app [data-row-id="${id}"] .row-scroller > .card`)].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]), rowId);
const rowOrder = (page) => page.evaluate(() => [...document.querySelectorAll("#app [data-row-id]")].map((r) => r.dataset.rowId));
const homeData = (page, key) => page.evaluate((k) => (document.querySelector("#app .screen") || {}).dataset?.[k] || null, key);

// The first visit, so this browser keeps a copy: answer A, at once.
const firstVisit = async (page, goto, st, lib, profile) => {
  st.body = answerA(lib);
  await goto("#/");
  await page.waitForSelector('#app [data-row-id="recs"] .card');
  await page.waitForFunction((pid) => !!localStorage.getItem(`aurora-home-${pid}`), profile.id, { timeout: 10000 });
};
// The page at rest: the first shelf's place unchanged for half a second.
// After a reload Home keeps settling for a while (measured: the whole screen
// still sliding up 24 px over ~2 s, the last pixel late on a loaded box),
// and a "before" taken during that is not the place the merge must keep.
const atRest = (page) =>
  page.waitForFunction(() => {
    const r = document.querySelector('#app [data-row-id="recs"]');
    if (!r) return false;
    const top = r.getBoundingClientRect().top;
    const w = window.__rest || (window.__rest = { top, since: performance.now() });
    if (Math.abs(w.top - top) > 0.01) { w.top = top; w.since = performance.now(); return false; }
    if (performance.now() - w.since < 500) return false;
    window.__rest = null;
    return true;
  }, null, { polling: "raf", timeout: 15000 });

// Reload with answer B held back: Home must paint from the copy first.
const reloadHeld = async (page, st, lib) => {
  const g = gate();
  st.body = answerB(lib);
  st.hold = g.p;
  st.servedAtReload = st.served; // (the first visit may have asked twice: a library change at the server's start)
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('#app [data-row-id="recs"] .card', { timeout: 15000 });
  // the viewer scrolls the first shelves into view (on a desktop the
  // billboard fills the first screen): the first shelf a quarter of the way down
  await page.evaluate(() => {
    const r = document.querySelector('#app [data-row-id="recs"]');
    window.scrollTo({ top: Math.max(0, r.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.25), behavior: "instant" });
  });
  await page.waitForTimeout(250);
  await atRest(page);
  return g;
};

ui.test("Home paints from the kept copy before /api/home answers, and the new answer moves nothing on screen", { allow: ALLOW }, async ({ page, signIn, freshProfile, goto, lib, api }) => {
  const me = await freshProfile();
  await signIn(me);
  const st = await serveHome(page);
  await firstVisit(page, goto, st, lib, me);

  const g = await reloadHeld(page, st, lib);
  // painted from the copy while the server's answer is still held back
  assert.equal(await homeData(page, "homeSrc"), "snapshot");
  assert.ok(st.waiting >= 1 && st.served === st.servedAtReload, `the answer is still on its way (waiting ${st.waiting}, served ${st.served - st.servedAtReload} since the reload)`);
  assert.deepEqual((await rowOrder(page)).slice(0, 3), ["recs", "because", "new-movies"]);
  // desktop: a card has focus (the keyboard / a TV-style remote)
  const focused = await page.evaluate(() => {
    const c = document.querySelectorAll('#app [data-row-id="recs"] .row-scroller > .card')[2];
    c.dataset.testMark = "focused";
    c.focus({ preventScroll: true });
    return (c.getAttribute("aria-label") || "").split(",")[0];
  });
  const before = await atEase(page);
  assert.ok(before.cards.length >= 3, `cards on screen: ${before.cards.length}`);

  // the server answers
  g.open();
  st.hold = null;
  await page.waitForFunction(() => /^(pending|merged)$/.test(document.querySelector("#app .screen").dataset.homeFresh || ""));
  const after = await atEase(page);

  // nothing on screen moved: the same cards, in the same places
  assert.deepEqual(after.rows, before.rows, "the shelves on screen are where they were");
  assert.deepEqual(after.cards.map((c) => [c.row, c.i, c.title, c.x, c.y]), before.cards.map((c) => [c.row, c.i, c.title, c.x, c.y]), "a card on screen moved or changed");
  assert.equal(await homeData(page, "homeMoved"), "0");
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.testMark), "focused", "the focused card is still the focused node");
  // the data on screen updated in place: "RECS Title 1" says New
  const tagged = await page.evaluate(() => {
    const c = [...document.querySelectorAll('#app [data-row-id="recs"] .row-scroller > .card')].find((x) => /^RECS Title 1\b/.test(x.getAttribute("aria-label") || ""));
    return c ? [...c.querySelectorAll(".mark")].some((m) => m.textContent === "New") : null;
  });
  if (before.cards.some((c) => c.title === "RECS Title 1")) assert.equal(tagged, true, "New is drawn in place");
  // the new shelf did not push in on top: it waits below the shelves on screen
  const order = await rowOrder(page);
  assert.notEqual(order[0], "party");
  assert.ok(order.includes("party"), `the new shelf is on the page: ${order.join(",")}`);
  // a shelf below the screen already has the new answer's order
  const offscreen = "movies";
  assert.ok(!after.rows.some((r) => r.id === offscreen));
  const b = answerB(lib);
  const want = b.rows.find((r) => r.id === offscreen);
  if (want) {
    const got = await page.evaluate((id) => { const s = document.querySelector(`#app [data-row-id="${id}"] .row-scroller`); if (s && s._fillRow) s._fillRow(); return [...s.children].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]); }, offscreen);
    assert.deepEqual(got, want.items.map((x) => x.title), `${offscreen} (off screen) takes the new answer at once`);
  }

  // a later scroll: the shelves that were on screen take the new answer
  // once they have left it — so coming back shows the new data
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await page.waitForTimeout(700);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await atEase(page);
  const recsNow = await shelfTitles(page, "recs");
  const recsB = b.rows.find((r) => r.id === "recs").items.map((x) => x.title);
  if (focused) {
    // (the focused card stays where it was, the rest follow the new answer)
    assert.equal(recsNow[2], focused);
  } else {
    assert.deepEqual(recsNow.slice(0, 6), recsB.slice(0, 6), "after the scroll, the shelf shows the new order");
  }
  // the shelf the server dropped is gone now that it has been off screen
  assert.ok(!(await rowOrder(page)).includes("new-movies"), "the dropped shelf went once it was off screen");
});

ui.test("another profile on the same browser never gets the first one's copy", { allow: ALLOW }, async ({ page, signIn, freshProfile, goto, lib }) => {
  const one = await freshProfile();
  const two = await freshProfile();
  await signIn(one);
  const st = await serveHome(page);
  await firstVisit(page, goto, st, lib, one);
  // the same browser, now the second profile, its Home answer held back
  const g = gate();
  st.hold = g.p;
  await page.evaluate((id) => localStorage.setItem("aurora-profile", id), two.id);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#app [data-row-id]").length), 0, "no shelves before the second profile's own answer");
  g.open();
  st.hold = null;
  await page.waitForSelector('#app [data-row-id="recs"] .card');
  assert.equal(await homeData(page, "homeSrc"), "network");
});

// (403: the made-up Home goes on naming a grown-up's titles, whose pictures a kids profile does not get)
ui.test("a profile made a kids one since the copy was kept is not painted from it; nor is a copy over a day old", { allow: [...ALLOW, /Failed to load resource.*403/] }, async ({ page, signIn, freshProfile, goto, lib, api, srv }) => {
  const me = await freshProfile();
  await signIn(me);
  const st = await serveHome(page);
  await firstVisit(page, goto, st, lib, me);
  // over a day old
  await page.evaluate((pid) => {
    const k = `aurora-home-${pid}`;
    const v = JSON.parse(localStorage.getItem(k));
    v.at = Date.now() - 25 * 3600 * 1000;
    localStorage.setItem(k, JSON.stringify(v));
  }, me.id);
  let g = gate();
  st.hold = g.p;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#app [data-row-id]").length), 0, "a day-old copy is not painted");
  g.open();
  st.hold = null;
  await page.waitForSelector('#app [data-row-id="recs"] .card');
  await page.waitForFunction((pid) => { const v = JSON.parse(localStorage.getItem(`aurora-home-${pid}`) || "null"); return v && Date.now() - v.at < 60000; }, me.id, { timeout: 10000 });
  if (!srv.kidsAvailable) return;
  // made a kids profile: its copy (kept as a grown-up's) must not be painted
  await api.childMode(me, 7);
  g = gate();
  st.hold = g.p;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#app [data-row-id]").length), 0, "the grown-up copy is not painted for the kids profile");
  g.open();
  st.hold = null;
});

ui.test("the large picture belongs to the title on the page: another title a moment later, both pictures on their way; and one that has none", { allow: [/Failed to load resource/] }, async ({ page, goto, signIn, freshProfile }) => {
  await page.route(/\/img\/ext\?/, async (route) => {
    const u = decodeURIComponent(route.request().url());
    if (/tt7000003/.test(u)) return route.fulfill({ status: 404, body: "" });
    await new Promise((r) => setTimeout(r, /tt7000001/.test(u) ? 350 : 200));
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' }).catch(() => {});
  });
  await signIn(await freshProfile());
  await goto("#/");
  await page.evaluate(async () => {
    const { hero } = await import("/js/hero.js");
    const spec = (n) => ({ item: { id: `tt700000${n}`, imdbId: `tt700000${n}`, title: `Title ${n}` }, facts: [], actions: [] });
    window._h = hero(spec(1));
    document.querySelector("#app .screen").prepend(window._h.node);
    window._set = (n) => window._h.set(spec(n));
    window._set(2);
  });
  const pictures = () => page.evaluate(() => [...window._h.node.querySelectorAll(".hero-img")].map((i) => /tt700000\d/.exec(decodeURIComponent(i.src))[0]).join());
  await page.waitForTimeout(1500);
  assert.equal(await pictures(), "tt7000002");
  await page.evaluate(() => window._set(3));
  await page.waitForTimeout(1500);
  assert.equal(await pictures(), "");
  // (the stars beside it are the same ones all the time: a new title does not move the sky)
  assert.equal(await page.evaluate(() => window._h.node.querySelectorAll(".hero-stars canvas").length), 1);
});

// A breathing star is drawn with every refresh of the screen: on a page nobody touches that was five sixths
// of all the work, and under a sheet its glass was made anew each time (tools/backend-perf/inuse.js).
ui.test("the stars breathe while the page is used, and stand still when nobody moves, while it is scrolled and when a sheet is open", { allow: ALLOW, viewport: { width: 390, height: 844 } }, async ({ page, signIn, freshProfile, goto }) => {
  await signIn(await freshProfile());
  await page.clock.install();
  await goto("#/movies");
  await page.waitForSelector("#app .tune");
  const stars = () => page.evaluate(() => [...new Set([...document.querySelectorAll(".sky b")].map((b) => getComputedStyle(b).animationPlayState))].join());
  await page.mouse.move(120, 100);
  await page.clock.runFor(5000);
  assert.equal(await stars(), "running", "in use: they breathe");
  await page.clock.runFor(20000);
  assert.equal(await stars(), "paused", "nobody has moved for twenty seconds");
  await page.mouse.move(100, 100);
  assert.equal(await stars(), "running", "a hand on the page wakes them");
  await page.evaluate(() => new Promise((done) => { addEventListener("scroll", done, { capture: true, once: true }); scrollTo(0, 200); }));
  assert.equal(await stars(), "paused", "the page is being scrolled");
  await page.mouse.move(110, 100);
  assert.equal(await stars(), "paused", "a finger that goes along does not wake them");
  await page.clock.runFor(1600);
  assert.equal(await stars(), "running", "a moment after it they go on");
  assert.equal(await page.evaluate(() => [".sky-far", ".sky-stars"].flatMap((s) => document.querySelector(s).getAnimations()).length), 0, "and the sky did not go along");
  await page.evaluate(() => scrollTo(0, 0));
  await page.clock.runFor(1600);
  await page.locator("#app .tune").click();
  await page.waitForSelector(".menu-wrap");
  assert.equal(await stars(), "paused", "a sheet is open over them");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".menu-wrap", { state: "detached" });
  await page.clock.runFor(1600); // (a sheet that goes scrolls the page back to its place)
  assert.equal(await stars(), "running", "the sheet is gone");
});

// The large picture is a suggestion, never what somebody is watching (elia, 2026-12-23). Nobody touches Home: it
// goes on to the next one, and the first press stops it. The row under it stays as it is.
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  ui.test(`left alone, Home goes on through its suggestions, and a press stops it; the next visit opens on the next (${viewport.width} wide)`, { allow: ALLOW, viewport }, async ({ page, signIn, freshProfile, goto, lib }) => {
    const brief = (x) => ({ id: x.id, type: x.type || (x.seasons ? "show" : "movie"), title: x.title, year: x.year, cover: x.cover, backdrop: x.backdrop || null, duration: 6000 });
    // (on a line that has room: a measurement on this test's clock says anything)
    await page.addInitScript(() => { try { localStorage.setItem("aurora-data-mode", "full"); } catch {} });
    await signIn(await freshProfile());
    const st = await serveHome(page);
    const [mine, also, two] = [lib.film1, lib.film2, lib.show].map(brief);
    mine.progress = { position: 600, duration: 6000 };
    also.progress = { position: 900, duration: 6000 };
    const one = item(lib, "picks", 1, { duration: 6000, why: "Because you loved Arrival" });
    st.body = { hero: [one, also, two], rows: [{ id: "continue", title: "Continue Watching", live: true, items: [mine, also] }, { id: "recs", title: "Shelf recs", items: Array.from({ length: 12 }, (_, i) => item(lib, "recs", i)) }] };
    await page.clock.install();
    await goto("#/");
    const now = () => page.evaluate(() => {
      const name = document.querySelector(".hero-say .hero-name");
      return {
        name: name.textContent || name.getAttribute("aria-label"),
        why: document.querySelector(".hero-why")?.textContent || null,
        row: [...document.querySelectorAll('[data-row-id="continue"] .card')].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]),
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    const is = async (want) => { const n = await now(); assert.ok(n.name.includes(want.title), `${n.name} is on show, not ${want.title}`); assert.deepEqual([n.why, n.row, n.fits], [want.why || null, [mine.title, also.title], true]); };
    await page.waitForSelector('[data-row-id="continue"] .card');
    await page.waitForFunction(() => document.querySelector("#app .screen").dataset.homeFresh === "merged");
    await is(one);
    await page.clock.runFor(10500);
    await is(two); // (never the one that is being watched)
    await page.clock.runFor(10000);
    await is(one);
    await page.keyboard.press("Shift");
    await page.clock.runFor(60000);
    await is(one);
    // its button is that title's, and coming back finds the same one
    await page.locator('.hero-do [data-ui="home.hero.more"]').click();
    await page.keyboard.press("Escape");
    await goto(`#/show/${two.id}`);
    await goto("#/");
    await page.waitForSelector('[data-row-id="continue"] .card');
    await is(one);
    // (it opens on the next one once that one's picture is on the device; the server may take seconds to cut a still)
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem("aurora-led") || "{}")).some((l) => l.length === 2), null, { timeout: 30000 });
    await page.reload();
    await page.waitForSelector('[data-row-id="continue"] .card');
    await is(two);
  });
}

ui.test("a phone: of Continue Watching the first title has its picture ahead, the second only its page's words, though every title in view was asked about before", { viewport: { width: 390, height: 844 }, allow: ALLOW }, async ({ page, signIn, freshProfile, goto, lib }) => {
  const home = await serveHome(page);
  home.body = answerA(lib);
  const begun = [1, 2, 3].map((n) => ({ id: `tt770000${n}`, imdbId: `tt770000${n}`, source: "stream", type: "movie", title: `Begun ${n}`, year: 2001, cover: lib.film1.cover }));
  home.body.rows.unshift({ id: "continue", title: "Continue Watching", items: begun });
  // what merely stands there costs the server no question to anybody outside (?ahead=1)
  const ahead = [];
  page.on("request", (r) => { const m = /discover\/meta\/movie\/(tt77\d+)(.*)$/.exec(r.url()); if (m && !m[2]) ahead.push(m[1]); });
  const asked = new Set();
  page.on("request", (r) => { const m = /background.*(tt770000\d)/.exec(decodeURIComponent(r.url())); if (m && +new URL(r.url()).searchParams.get("w") > 1000) asked.add(m[1]); });
  await signIn(await freshProfile());
  await goto("#/");
  await page.waitForSelector("#app .home .card");
  for (let i = 0; i < 150 && !asked.size; i++) await page.waitForTimeout(100); // (once the line has been measured)
  await page.waitForTimeout(1000);
  assert.deepEqual([...asked], ["tt7700001"]);
  assert.deepEqual([...new Set(ahead)].sort(), ["tt7700001", "tt7700002"]);
});

ui.test("a phone whose line nobody has measured: no large picture comes that was not asked for, and the page does not go on by itself", { viewport: { width: 390, height: 844 }, allow: [...ALLOW, /Failed to load resource.*503/] }, async ({ page, signIn, freshProfile, goto, lib }) => {
  const home = await serveHome(page);
  const film = (n) => ({ id: `tt770000${n}`, imdbId: `tt770000${n}`, source: "stream", type: "movie", title: `Film ${n}`, year: 2001, cover: lib.film1.cover });
  home.body = { hero: [1, 2, 3].map(film), rows: [{ id: "continue", title: "Continue Watching", items: [4, 5].map(film) }, ...answerA(lib).rows] };
  await page.route(/\/api\/netprobe/, (r) => r.fulfill({ status: 503, body: "" }).catch(() => {}));
  const asked = new Set();
  page.on("request", (r) => { const m = /background.*(tt770000\d)/.exec(decodeURIComponent(r.url())); if (m && +new URL(r.url()).searchParams.get("w") > 900) asked.add(m[1]); });
  await signIn(await freshProfile());
  await page.clock.install();
  await goto("#/");
  await page.waitForSelector("#app .home .card");
  await page.clock.runFor(45000);
  assert.equal(await page.locator(".hero-name").first().getAttribute("aria-label").then(async (a) => a || (await page.locator(".hero-name").first().textContent())), "Film 1");
  assert.deepEqual([...asked], ["tt7700001"]);
});

ui.run({ concurrency: 2 });
