// Home's first screen (elia, 2026-12-23: "I really prefer that the hero would be only suggestions and not
// what's in continue watching"): a title Aurora suggests, large, and under it what is being watched, whole and
// at once in sight on every phone, iPad and computer.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();
const ALLOW = [/Failed to load resource/];
const IPHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" };
const IPAD = { hasTouch: true, isMobile: false, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15" };

// Home's answer, made up: `picks` suggestions over a row of what is being watched and two of posters.
const answer = (lib, { picks = 3, watching = 4, why = "Because you loved Arrival", name = null } = {}) => {
  const pic = lib.film1.backdrop || lib.film1.cover;
  const film = (id, i, more) => ({ id: `${id}-${i}`, imdbId: `tt88${id.length}000${i}`, type: "movie", source: "stream", title: `${id} ${i}`, year: 2001 + i, rating: 8.1, genres: ["Drama"], cover: lib.film1.cover, backdrop: pic, ...more });
  const place = { progress: { position: 600, duration: 6000, updatedAt: 5 } };
  const going = Array.from({ length: watching }, (_, i) => (i % 2
    ? film("Watching", i, { type: "episode", showId: `wshow-${i}`, season: 2, episode: i, showTitle: `Watching ${i}`, title: "The one with a long name that has to end somewhere", ...place })
    : film("Watching", i, { source: "downloaded", ...place })));
  return {
    hero: Array.from({ length: picks }, (_, i) => film("Suggested", i, { ...(name ? { title: name } : {}), synopsis: "Two lines of what it is about, or more of them when there is a wide screen for them to stand on.", ...(i === 1 ? {} : { why: `${why}${i || ""}` }) })),
    rows: [
      ...(watching ? [{ id: "continue", title: "Continue Watching", live: true, items: going }] : []),
      ...["recs", "movies"].map((id) => ({ id, title: `Shelf ${id}`, items: Array.from({ length: 14 }, (_, i) => film(id, i)) })),
    ],
  };
};
const serve = async (page, body) => {
  const st = { body, hold: null };
  // (a picture for every title, and no drawn names)
  await page.route(/\/img\/ext/, (r) => (/logo/.test(r.request().url()) ? r.fulfill({ status: 404 }) : r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#345"/></svg>' })));
  await page.route(/\/api\/home\?/, async (r) => { if (st.hold) await st.hold; await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(st.body) }).catch(() => {}); });
  return st;
};
const ready = (page) => page.waitForFunction(() => document.querySelector("#app .home")?.dataset.homeFresh === "merged" && document.querySelector(".hero-do") && document.querySelector('[data-row-id="recs"]'));
const said = (page) => page.evaluate(() => {
  const n = document.querySelector(".hero-name");
  return n && { name: n.getAttribute("aria-label") || n.textContent, why: document.querySelector(".hero-why")?.textContent || null };
});

const SIZES = [
  ["iPhone SE, the first", 320, 568, IPHONE], ["iPhone SE", 375, 667, IPHONE], ["iPhone 13 mini", 375, 812, IPHONE], ["iPhone 16", 393, 852, IPHONE], ["iPhone 16 in Safari", 393, 659, IPHONE], ["iPhone 16 Pro Max", 430, 932, IPHONE],
  ["iPad mini", 744, 1133, IPAD], ["iPad mini on its side", 1133, 744, IPAD], ["iPad Air", 820, 1180, IPAD], ["iPad Air on its side", 1180, 820, IPAD], ["iPad Pro", 1024, 1366, IPAD], ["iPad Pro on its side", 1366, 1024, IPAD],
  ["a small laptop", 1366, 650, null], ["a computer", 1440, 900, null], ["a large screen", 1920, 1080, null],
];
for (const [name, width, height, device] of SIZES) {
  ui.test(`${name}: what is being watched stands whole on the first screen, and nothing on the picture runs into anything`, { viewport: { width, height }, device: device || undefined, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
    await signIn(await freshProfile());
    await serve(page, answer(lib, { why: "Loved by fans of The Grand Budapest Hotel", name: "The Grand Budapest Hotel" }));
    await goto("#/");
    await ready(page);
    await page.waitForTimeout(1200); // (the typed name, when there is no drawn one)
    const m = await page.evaluate(() => {
      const box = (s) => { const n = document.querySelector(s); const b = n && n.getBoundingClientRect(); return b && b.height ? { top: b.top, bottom: b.bottom, left: b.left, right: b.right } : null; };
      const cards = [...document.querySelectorAll('[data-row-id="continue"] .card')].map((c) => c.getBoundingClientRect());
      const dock = box(".dock");
      return {
        floor: dock && dock.top > innerHeight / 2 ? dock.top : innerHeight,
        cards: Math.max(...cards.map((c) => c.bottom)), second: cards[1].left, row: box('[data-row-id="continue"]').top, hero: box(".hero").bottom,
        name: box(".hero-name .logo-art, .hero-name").top, brand: Math.max(...[".bar .brand", ".bar nav"].map((s) => { const b = box(s); return b && b.top < 60 && b.left < innerWidth / 2 && b.right > (box(".hero-name")?.left ?? 0) ? b.bottom : 0; })),
        do: [...document.querySelectorAll(".hero-do > *")].map((n) => { const b = n.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.right), Math.round(b.width), Math.round(b.height)]; }),
        size: [document.documentElement.scrollWidth, innerWidth],
      };
    });
    assert.ok(m.cards <= m.floor, `the row ends at ${m.cards}, the screen at ${m.floor}`);
    assert.ok(m.second < width - 24, "the next card looks round the edge");
    assert.ok(m.row >= m.hero - 1, "the row begins under the picture");
    assert.ok(m.name >= m.brand, `the name (${m.name}) keeps clear of the bar (${m.brand})`);
    assert.equal(new Set(m.do.map((b) => b[0] + b[3] / 2)).size, 1, `the buttons stand in one line: ${JSON.stringify(m.do)}`);
    assert.equal(m.do.length, 4);
    for (const [, right, w, h] of m.do) assert.ok(right <= width - 12 && w >= 44 && h >= 44, `a button: ${JSON.stringify(m.do)}`);
    assert.equal(m.size[0], m.size[1], "nothing is wider than the screen");
  });
}

ui.test("as an app on an iPhone's Home Screen the picture is measured by the whole screen (100svh leaves out the notch there: WebKit 254868)", { viewport: { width: 393, height: 852 }, device: IPHONE, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await serve(page, answer(lib));
  await goto("#/");
  await ready(page);
  // (Chrome cannot be told that it is an installed app: what the stylesheet says for one, after what it says for a tab)
  const tall = await page.evaluate(() => {
    const found = [];
    const walk = (rules, where) => { for (const r of rules) { if (r.media) walk(r.cssRules, r.media.mediaText); else if (r.selectorText === ".home" && r.style.getPropertyValue("--tall")) found.push([where, r.style.getPropertyValue("--tall").trim()]); } };
    for (const s of document.styleSheets) try { walk(s.cssRules, ""); } catch {}
    return found;
  });
  assert.deepEqual(tall, [["", "100svh"], ["(display-mode: standalone)", "100vh"]]);
});

ui.test("an iPhone on its side: the name, the buttons and the pictures of what is being watched, all on the screen; the cards begin under their heading", { viewport: { width: 852, height: 393 }, device: IPHONE, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await serve(page, answer(lib, { name: "The Grand Budapest Hotel" }));
  await goto("#/");
  await ready(page);
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const [bar, name, play, pic, words] = [".bar nav, .bar .brand", ".hero-name", ".hero-do .btn-primary", '[data-row-id="continue"] .card-pic', '[data-row-id="continue"] .card-name'].map(box);
    return { bar: bar.bottom, name: [name.top, name.right], play: [play.top, play.left], pic: [pic.left, pic.bottom], words: words.bottom, high: innerHeight };
  });
  assert.ok(m.play[0] >= m.bar - 6 && m.name[1] <= m.play[1], `side by side, under the bar: ${JSON.stringify(m)}`);
  assert.ok(m.words <= m.high, `the cards and their names are on the screen: ${JSON.stringify(m)}`);
  // (where the notch takes some of the side, the first card still begins under the heading)
  const pad = await page.evaluate(() => { document.documentElement.style.setProperty("--safe-l", "59px"); const s = document.querySelector('[data-row-id="continue"] .row-scroller'); s.scrollBy(1, 0); return [getComputedStyle(s).scrollPaddingLeft, getComputedStyle(s).paddingLeft]; });
  assert.equal(pad[0], pad[1]);
});

ui.test("a card says which episode, how much is left and when it ends; one press on the picture's My List saves the title", { viewport: { width: 393, height: 852 }, device: IPHONE, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib, api }) => {
  const me = await freshProfile();
  await signIn(me);
  await serve(page, answer(lib));
  await goto("#/");
  await ready(page);
  const words = await page.evaluate(() => [...document.querySelectorAll('[data-row-id="continue"] .card')].slice(0, 2).map((c) => [...c.querySelectorAll(".card-name, .card-meta")].map((n) => n.textContent)));
  assert.match(words[0].join(" | "), /^Watching 0 \| 1h 30m leftends \d/);
  assert.match(words[1].join(" | "), /^Watching 1 \| S2 E1 \u00b7 The one with a long name.* \| 1h 30m leftends \d/);
  assert.deepEqual(await said(page), { name: "Suggested 0", why: "Because you loved Arrival" });
  const list = page.locator('[data-ui="home.hero.mylist"]');
  assert.equal(await list.getAttribute("aria-label"), "Add to My List");
  await list.tap();
  await page.waitForFunction(() => document.querySelector('[data-ui="home.hero.mylist"]').getAttribute("aria-label") === "Remove from My List");
  const mine = await api.as(me);
  let saved = "";
  for (let i = 0; i < 40 && !saved.includes("Suggested 0"); i++) { saved = JSON.stringify(await api.get(`/api/profiles/${me.id}/watchlist`, mine)); await page.waitForTimeout(250); }
  assert.ok(saved.includes("Suggested 0"), saved);
  assert.match(await page.locator(".hero .facts").textContent(), /Not on the server yet/);
});

ui.test("a finger drawn across goes to the next suggestion and back; down the page it only scrolls; Not for me puts one away, with the way back", { viewport: { width: 393, height: 852 }, device: IPHONE, allow: ALLOW }, async ({ page, context, goto, signIn, freshProfile, lib, api }) => {
  const me = await freshProfile();
  await signIn(me);
  await serve(page, answer(lib));
  await goto("#/");
  await ready(page);
  const cdp = await context.newCDPSession(page);
  const draw = async (x0, y0, x1, y1) => {
    const at = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await at("touchStart", x0, y0);
    for (let i = 1; i <= 8; i++) { await at("touchMove", x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8); await page.waitForTimeout(16); }
    await at("touchEnd");
    await page.waitForTimeout(350);
  };
  const is = async (n) => {
    await page.waitForFunction((x) => document.querySelector(".hero-name").textContent === x, `Suggested ${n}`, { timeout: 4000 }).catch(() => {}); // (a busy computer turns late)
    assert.equal((await said(page)).name, `Suggested ${n}`);
  };
  await draw(300, 260, 110, 270);
  await is(1);
  assert.equal((await said(page)).why, null, "one without a reason says nothing");
  await draw(110, 260, 300, 250);
  await is(0);
  await draw(200, 300, 230, 120);
  await is(0);
  assert.ok(await page.evaluate(() => scrollY) > 40, "the page scrolled");
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));

  const pick = async (label) => { await page.tap('[data-ui="home.hero.more"]'); await page.locator(".menu-wrap:not(.leaving) .menu-line", { hasText: label }).tap(); await page.waitForFunction(() => !document.querySelector(".menu-wrap")); await page.waitForTimeout(200); };
  await pick("Suggest another");
  await is(1);
  await pick("Not for me");
  await is(2);
  await page.locator("#toasts", { hasText: "You won't see it here again" }).waitFor();
  await draw(110, 260, 300, 250);
  await is(0); // (the one put away is not in the round)
  await page.locator("#toasts button", { hasText: "Undo" }).tap();
  await page.waitForFunction(() => document.querySelector(".hero-name").textContent === "Suggested 1");
  // a press on the picture opens its page
  await page.touchscreen.tap(196, 200);
  await page.waitForURL(/tt88\d+1/);
});

ui.test("the row changes under a finger: the press goes to the title that stood there", { viewport: { width: 393, height: 852 }, device: IPHONE, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const st = await serve(page, answer(lib));
  await page.clock.install();
  await goto("#/");
  await ready(page);
  const [a, b, ...rest] = st.body.rows[0].items;
  st.body = { ...st.body, rows: [{ ...st.body.rows[0], items: [b, a, ...rest] }, ...st.body.rows.slice(1)] };
  const first = () => page.evaluate(() => { const c = document.querySelector('[data-row-id="continue"] .card'); const x = c.querySelector(".card-pic").getBoundingClientRect(); return { name: c.querySelector(".card-name").textContent, x: x.left + x.width / 2, y: x.top + x.height / 2 }; });
  const spot = await first();
  assert.equal(spot.name, "Watching 0");
  // the new answer lands, and in the same moment (the clock stands) the finger comes down where "Watching 0" was
  await page.clock.pauseAt(Date.now() + 3600e3);
  await page.evaluate(() => dispatchEvent(new Event("aurora-watched")));
  for (let i = 0; i < 80 && (await first()).name !== "Watching 1"; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await first()).name, "Watching 1", "it was watched on the TV: it comes first at once");
  // (every address it goes to: the server has no such title, so the player comes straight back to Home)
  const been = [];
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) been.push(decodeURIComponent(f.url())); });
  await page.touchscreen.tap(spot.x, spot.y);
  for (let i = 0; i < 80 && !been.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(been[0] || "it stayed where it was", /play\/Watching-0/);
});

ui.test("the new answer and a party to join change nothing on the first screen", { viewport: { width: 393, height: 852 }, device: IPHONE, allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  const st = await serve(page, answer(lib));
  let party = [];
  await page.route(/\/api\/part(y|ies)\b/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ parties: party }) }));
  await goto("#/");
  await ready(page);
  await page.waitForFunction((pid) => !!localStorage.getItem(`aurora-home-${pid}`) && JSON.parse(localStorage.getItem("aurora-led") || "{}")[pid]?.length === 2, me.id);
  // the next visit: the kept copy first; the day's other suggestions and a party come after it
  let open;
  st.hold = new Promise((r) => (open = r));
  const next = answer(lib);
  st.body = { ...next, hero: next.hero.map((x, i) => ({ ...x, id: `other-${i}`, imdbId: `tt99${i}`, title: `Other ${i}` })) };
  party = [{ code: "ABCD", title: "Dune", host: "Dana" }];
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-row-id="continue"] .card');
  await page.waitForTimeout(600);
  const spots = () => page.evaluate(() => [".hero", ".hero-do", '[data-row-id="continue"]', '[data-row-id="continue"] .card'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top)));
  const before = [await said(page), await spots()];
  assert.equal(before[0].name, "Suggested 1", "another one than last time");
  st.hold = null;
  open();
  await ready(page);
  await page.locator(".notes .note", { hasText: "Dana is watching Dune" }).waitFor();
  await page.waitForTimeout(400);
  assert.deepEqual([await said(page), await spots()], before);
  const line = await page.locator(".notes .note button").boundingBox();
  assert.ok(line.y < 130 && line.x > 120 && line.x + line.width <= 393 - 12, `beside the mark, at the top: ${JSON.stringify(line)}`);
  await page.touchscreen.tap(line.x + line.width / 2, line.y + line.height / 2);
  await page.waitForURL(/#\/party\/ABCD/);
});

ui.test("nothing begun: the picture and the rows; nothing to suggest: what is being watched begins the page", { allow: ALLOW }, async ({ page, goto, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  // (a visit that has nothing kept; what is kept is written when the page is at rest, so it is waited for)
  const anew = async () => {
    await page.waitForFunction((id) => !!localStorage.getItem(`aurora-home-${id}`), me.id);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("aurora-home-")) localStorage.removeItem(k); });
    await page.reload({ waitUntil: "domcontentloaded" });
  };
  const st = await serve(page, answer(lib, { watching: 0 }));
  await goto("#/");
  await ready(page);
  assert.equal(await page.locator('[data-row-id="continue"]').count(), 0);
  assert.equal((await said(page)).name, "Suggested 0");
  const tall = await page.evaluate(() => document.querySelector(".hero").offsetHeight);
  st.body = answer(lib, { picks: 0 });
  await anew();
  await page.waitForSelector('[data-row-id="continue"] .card');
  assert.equal(await page.locator(".hero").count(), 0);
  st.body = answer(lib);
  await anew();
  await ready(page);
  assert.equal(await page.evaluate(() => document.querySelector(".hero").offsetHeight), tall, "as high with the row as without it");
});

ui.run({ concurrency: 2 });
