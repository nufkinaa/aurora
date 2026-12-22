// "Let Aurora pick" in real browsers: a TV-sized page is the room's screen,
// two phone-sized pages are the people. The host lets Aurora pick, each phone
// says its vibe (chips, and Avi a line of his own), the one ask goes out (the
// model is a stub: test/ui/support/group-ai-stub.js — no key, nothing spent),
// and the room sees the same picks on every page, each with its why and who
// it suits. "Change my vibe", "Something else", "Swipe instead" and Play on a
// phone (which starts it on the big screen) are walked too. Screenshots go to
// docs/qa/group-ai/ when UI_GROUP_SHOTS=1.
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, PHONE, signIn, goto, assertNoHorizontalOverflow } = require("./helpers");

const SHOTS = process.env.UI_GROUP_SHOTS === "1" ? path.join(__dirname, "..", "..", "docs", "qa", "group-ai") : null;
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(650); // (the step's fade, the picks' rise)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const FILMS = [
  ["The Long Weekend", ["Comedy"], 2019], ["Paper Moons", ["Drama", "Romance"], 2016], ["North of Nowhere", ["Thriller"], 2021],
  ["Small Hours", ["Mystery", "Thriller"], 2018], ["Kitchen Rules", ["Comedy", "Family"], 2022], ["The Quiet Harbour", ["Drama"], 2015],
  ["Glass Garden", ["Sci-Fi"], 2020], ["Two for the Road Again", ["Comedy", "Romance"], 2017], ["Night Shift", ["Crime", "Thriller"], 2019],
  ["Lantern Festival", ["Animation", "Family"], 2021], ["The Last Orchard", ["Drama", "History"], 2014], ["Signal Lost", ["Sci-Fi", "Thriller"], 2023],
  ["Brass Band", ["Comedy", "Music"], 2016], ["Deep Water Blue", ["Documentary"], 2020], ["High Tide", ["Action", "Adventure"], 2018],
  ["Second Act", ["Comedy", "Drama"], 2024], ["Cold Open", ["Comedy", "Crime"], 2025], ["The Map Room", ["Mystery", "Adventure"], 2022],
];
const COLORS = ["#5b4bd6", "#2c7fb8", "#c0563b", "#2f8f6b", "#8a3fb0", "#b8862c", "#3b6fc0", "#a43b5e", "#407a3a", "#6a4fc2"];
const imdb = (i) => `tt81${String(100 + i).padStart(5, "0")}`;
const known = () => ({
  v: 1, at: Date.now(), tried: Date.now(),
  titles: FILMS.map(([title, genres, year], i) => ({
    imdbId: imdb(i), type: "movie", title, year, poster: `/qa-posters/${i}.svg`, rating: 6.4 + (i % 7) * 0.35, genres, cast: [], director: [], k: 300 + i * 20,
  })),
});
const posterSvg = (title, color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#0b0c14"/></linearGradient></defs><rect width="300" height="450" fill="url(#g)"/><circle cx="230" cy="90" r="46" fill="#ffffff" opacity=".14"/><text x="24" y="380" font-family="Segoe UI, Arial" font-size="30" font-weight="800" fill="#ffffff">${title.replace(/&/g, "&amp;")}</text></svg>`;

const ui = suite({
  server: {
    ownCode: true, // (the made posters go into public/)
    seed: { "cache/search-known.json": known() },
    preload: [path.join(__dirname, "support", "group-ai-stub.js")],
    env: { UI_GROUP_AI_STUB: "1" },
  },
  setup: async (srv) => {
    const dir = path.join(srv.code, "public", "qa-posters");
    fs.mkdirSync(dir, { recursive: true });
    FILMS.forEach(([title], i) => fs.writeFileSync(path.join(dir, `${i}.svg`), posterSvg(title, COLORS[i % COLORS.length])));
    srv.profiles.dana = await srv.api.createProfile("Dana", { open: true });
    srv.profiles.avi = await srv.api.createProfile("Avi", { open: true });
    for (const p of [srv.profiles.dana, srv.profiles.avi]) await srv.api.post(`/api/profiles/${p.id}/group/tutorial`, { seen: true });
  },
});

const pageFor = async (srv, profile, viewport) => {
  const phone = viewport.width < 600;
  const context = await ui.browser.newContext({
    viewport, serviceWorkers: "block",
    ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
  });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e && e.message)));
  await signIn(page, srv, profile);
  return { page, context, errors };
};
const stepOf = (page) => page.$eval(".screen.gp", (n) => n.dataset.step || null);
const pickTitles = (page) => page.$$eval(".gp-ai-pick .gp-ai-title", (l) => l.map((n) => n.textContent));

ui.test("let Aurora pick: a big screen and two phones, each with its vibe, see the same picks", { viewport: { width: 1920, height: 1080 }, timeout: 240000 }, async ({ page, srv, signIn: signInHere }) => {
  const { dana, avi } = srv.profiles;
  const pages = [];
  try {
    // ---------- the big screen starts a room; two phones join ----------
    await signInHere(dana);
    await goto(page, srv, "#/group", { selector: "#app .screen.gp" });
    await page.waitForSelector(".gp-start");
    await page.click('.gp-start [role="radio"]:has-text("Films and series")');
    await page.click('[data-ui="group.start"]');
    await page.waitForSelector(".gp-code");
    const code = (await page.$eval(".gp-code", (n) => n.textContent)).trim();
    const phones = [];
    for (const p of [dana, avi]) {
      const ph = await pageFor(srv, p, PHONE);
      pages.push(ph);
      await goto(ph.page, srv, `#/group/${code}`, { selector: "#app .screen.gp" });
      await ph.page.waitForSelector(".gp-lobby");
      phones.push(ph);
    }
    await page.waitForFunction(() => /are in/.test(document.querySelector(".gp-joined")?.textContent || ""));
    // the host's lobby offers it beside Start swiping; a guest does not get the key
    await page.waitForSelector('.gp-lobby [data-ui="group.ai"]');
    assert.match(await page.$eval(".gp-ai-line", (n) => n.textContent), /Everyone says their vibe/);
    assert.equal(await phones[1].page.$('.gp-lobby [data-ui="group.ai"]'), null);
    await shot(page, "web-tv-1-lobby");

    // ---------- Let Aurora pick: every seat says its vibe ----------
    await page.click('[data-ui="group.ai"]');
    await page.waitForSelector(".gp-vibed"); // the room's screen: the vibes coming in
    assert.match(await page.$eval(".gp-vibed .gp-wait-title", (n) => n.textContent), /^0 of 2 ready$/);
    const [danaP, aviP] = phones.map((p) => p.page);
    for (const p of [danaP, aviP]) await p.waitForSelector(".gp-vibe");
    assert.deepEqual(await danaP.$$eval('.gp-vibe [data-ui="group.vibe"]', (l) => l.map((n) => n.textContent)),
      ["Funny", "Cozy", "Something light", "Thrilling", "Mind-bending", "Romantic", "Scary", "Action-packed", "A good cry", "True story"]);
    // up to three: a fourth press lets the oldest go
    for (const v of ["Funny", "Cozy", "Scary", "Something light"]) await danaP.click(`.gp-vibe [data-ui="group.vibe"]:has-text("${v}")`);
    assert.deepEqual(await danaP.$$eval(".gp-vibe .pg-chip.on", (l) => l.map((n) => n.textContent)), ["Cozy", "Something light", "Scary"]);
    await danaP.click('.gp-vibe [data-ui="group.vibe"]:has-text("Scary")'); // and off again
    await shot(danaP, "web-phone-1-vibe");
    await assertNoHorizontalOverflow(danaP, "phone vibe");
    await danaP.click('[data-ui="group.vibe.done"]');
    await danaP.waitForSelector(".gp-vibed");
    await page.waitForFunction(() => /^1 of 2 ready$/.test(document.querySelector(".gp-vibed .gp-wait-title")?.textContent || ""));
    // changed her mind: back to the chips, her vibe kept
    await danaP.click('[data-ui="group.vibe.change"]');
    await danaP.waitForSelector(".gp-vibe");
    assert.deepEqual(await danaP.$$eval(".gp-vibe .pg-chip.on", (l) => l.map((n) => n.textContent)), ["Cozy", "Something light"]);
    await danaP.click('[data-ui="group.vibe.done"]');
    await danaP.waitForSelector(".gp-vibed");
    await shot(page, "web-tv-2-vibes");
    // Avi: a chip and a line of his own
    await aviP.click('.gp-vibe [data-ui="group.vibe"]:has-text("Thrilling")');
    await aviP.fill(".gp-vibe-text", "nothing too long");
    await aviP.click('[data-ui="group.vibe.done"]');

    // ---------- the one ask; the same picks everywhere ----------
    await page.waitForSelector(".gp-ai-pick");
    for (const p of [danaP, aviP]) await p.waitForSelector(".gp-ai-pick");
    const titles = await pickTitles(page);
    assert.ok(titles.length >= 1 && titles.length <= 3, titles.join(", "));
    assert.deepEqual(await pickTitles(danaP), titles);
    assert.deepEqual(await pickTitles(aviP), titles);
    const whys = await page.$$eval(".gp-ai-why", (l) => l.map((n) => n.textContent));
    assert.ok(whys.every((w) => w.length > 8 && !/\bP\d\b/.test(w)), whys.join(" | "));
    assert.ok(whys.some((w) => /Dana|Avi/.test(w)), "the reasons name the people");
    assert.match(await page.$eval(".gp-ai-for", (n) => n.textContent), /^For (Dana|Avi)/);
    const calls = JSON.parse(fs.readFileSync(path.join(srv.dataDir, "group-ai-calls.json"), "utf8"));
    assert.equal(calls.length, 1, "one model call");
    assert.match(calls[0].variable, /^P\d: Cozy, Something light\.$/m);
    assert.match(calls[0].variable, /^P\d: Thrilling\. In their words: "nothing too long"$/m);
    await shot(page, "web-tv-3-picks");
    await shot(danaP, "web-phone-2-picks");
    await assertNoHorizontalOverflow(danaP, "phone picks");
    // the phone's Play says where it plays
    assert.match(await danaP.$eval('.gp-ai-pick [data-ui="group.play"]', (n) => n.textContent), /Play on the big screen|Play on the TV/);

    // ---------- Something else: new picks, none of the same ----------
    await aviP.click('.gp-ai-more [data-ui="group.ask"]');
    await page.waitForFunction((had) => {
      const now = [...document.querySelectorAll(".gp-ai-pick .gp-ai-title")].map((n) => n.textContent);
      return now.length && now.every((t) => !had.includes(t));
    }, titles);
    const second = await pickTitles(page);

    // ---------- Swipe instead: the deck, from the picks ----------
    await danaP.click('[data-ui="group.swipe"]');
    await danaP.waitForSelector(".gp-card.top");
    const deck = await danaP.$$eval(".gp-card .ts-title", (l) => l.map((n) => n.textContent));
    assert.deepEqual(deck.filter((t) => titles.includes(t) || second.includes(t)), [], "what the room was shown is not dealt");
    assert.equal(await stepOf(page), "waiting");

    for (const ph of pages) assert.deepEqual(ph.errors, []);
  } finally {
    for (const ph of pages) await ph.context.close().catch(() => {});
  }
});

ui.test("let Aurora pick: Play on a phone starts the pick on the big screen", { viewport: { width: 1920, height: 1080 }, timeout: 180000 }, async ({ page, srv, signIn: signInHere }) => {
  const { dana, avi } = srv.profiles;
  const pages = [];
  try {
    await signInHere(avi);
    await goto(page, srv, "#/group", { selector: "#app .screen.gp" });
    await page.waitForSelector(".gp-start");
    await page.click('.gp-start [role="radio"]:has-text("Films and series")');
    await page.click('[data-ui="group.start"]');
    await page.waitForSelector(".gp-code");
    const code = (await page.$eval(".gp-code", (n) => n.textContent)).trim();
    const ph = await pageFor(srv, dana, PHONE);
    pages.push(ph);
    await goto(ph.page, srv, `#/group/${code}`, { selector: "#app .screen.gp" });
    await ph.page.waitForSelector(".gp-lobby");
    await page.click('[data-ui="group.ai"]');
    await ph.page.waitForSelector(".gp-vibe");
    await ph.page.click('[data-ui="group.vibe.any"]');
    await ph.page.waitForSelector(".gp-ai-pick, .gp-ai h1");
    if (!(await ph.page.$(".gp-ai-pick"))) return; // (the small catalogue ran dry: said plainly — checked in the server test)
    const first = await ph.page.$eval(".gp-ai-pick .gp-ai-title", (n) => n.textContent);
    await ph.page.click('.gp-ai-pick [data-ui="group.play"]');
    await ph.page.waitForSelector(".gp-chosen");
    assert.match(await ph.page.$eval(".gp-chosen", (n) => n.textContent), /Starting on the big screen/);
    // the big screen opens it (a catalogue title: its page)
    await page.waitForFunction(() => !document.querySelector(".screen.gp") || /#\/(play|show|discover)\//.test(location.hash), null, { timeout: 15000 });
    assert.match(page.url(), /#\/(play|show|discover)\//, `the screen opened ${first}`);
    assert.deepEqual(ph.errors, []);
  } finally {
    for (const p of pages) await p.context.close().catch(() => {});
  }
});

ui.run();
