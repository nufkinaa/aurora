// Choose together (#/group) in real browsers: a big screen that shows the room, and people on
// phones who come in by its code. The well-known list is seeded with films whose posters the
// private server has itself; "Let Aurora choose" asks a stand-in (support/group-ai-stub.js).
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, PHONE, signIn, goto, assertNoHorizontalOverflow } = require("./helpers");

// (enough for a few rounds: nobody is dealt the same film twice)
const GENRES = [["Comedy"], ["Drama", "Romance"], ["Thriller"], ["Mystery", "Thriller"], ["Comedy", "Family"], ["Sci-Fi"], ["Crime", "Drama"], ["Animation", "Family"], ["Action", "Adventure"]];
const FILMS = ["Paper", "Quiet", "Northern", "Second", "Lost", "Deep", "Last", "Small", "Long"].flatMap((a) => ["Moons", "Harbour", "Orchard", "Signal", "Weekend", "Road", "Lantern", "Tide", "Kitchen", "Map"].map((b) => `${a} ${b}`))
  .map((title, i) => [title, GENRES[i % GENRES.length], 2012 + (i % 13)]);
const known = {
  v: 1, at: Date.now(), tried: Date.now(),
  titles: FILMS.map(([title, genres, year], i) => ({
    imdbId: `tt80${String(100 + i).padStart(5, "0")}`, type: "movie", title, year, poster: `/qa-posters/${i}.svg`, rating: 6.4 + (i % 7) * 0.35, genres, cast: [], director: [], k: 300 + i * 5,
  })),
};
const svg = (i) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><rect width="300" height="450" fill="hsl(${i * 40} 45% 38%)"/></svg>`;

const ui = suite({
  server: {
    ownCode: true, // (the posters go into its public/)
    seed: { "cache/search-known.json": known },
    preload: [path.join(__dirname, "support", "group-ai-stub.js")],
    env: { UI_GROUP_AI_STUB: "1" },
  },
  setup: async (srv) => {
    const dir = path.join(srv.code, "public", "qa-posters");
    fs.mkdirSync(dir, { recursive: true });
    FILMS.forEach((f, i) => fs.writeFileSync(path.join(dir, `${i}.svg`), svg(i)));
    for (const name of ["Dana", "Avi", "Ben"]) srv.profiles[name] = await srv.api.createProfile(name, { open: true });
  },
});
const WIDE = { width: 1920, height: 1080 };

// Somebody else's phone, in the room the way the QR code takes them
const phoneOf = async (srv, name, code) => {
  const context = await ui.browser.newContext({ viewport: PHONE, serviceWorkers: "block", hasTouch: true, isMobile: true });
  await context.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }).catch(() => {}));
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e && e.message)));
  await signIn(page, srv, srv.profiles[name]);
  await goto(page, srv, `#/group/${code}`);
  await page.waitForSelector(".lobby");
  return page;
};
const open = async (page, srv) => {
  await goto(page, srv, "#/group");
  await page.waitForSelector(".lobby .qr svg");
  const code = await page.textContent(".lobby-code strong");
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(await page.evaluate(() => location.hash), `#/group/${code}`);
  return code;
};
const press = (page, ui) => page.locator(`:is(.screen, .menu, .modal) [data-ui="${ui}"]`).first().click();
const onlyShow = async (page) => { await page.click('.lobby [aria-label="More"]'); await press(page, "group.screen"); await page.waitForFunction(() => /Screen/.test(document.querySelector(".seats").innerText)); };
const title = (page) => page.evaluate(() => document.querySelector(".deck-card.top") && document.querySelector(".deck-about h1").textContent);
const next = (page, was) => page.waitForFunction((t) => !document.querySelector(".deck-card.top") || (document.querySelector(".deck-about h1") || {}).textContent !== t, was);
const picked = (page, name) => page.waitForFunction((t) => (document.querySelector(".tonight") || { innerText: "" }).innerText.includes(t), name);
// Every card, as `say(title)` answers it
const answerAll = async (page, say) => {
  for (let i = 0; i < 80; i++) {
    const t = await title(page);
    if (!t) return;
    await press(page, `group.${say(t)}`);
    await next(page, t);
  }
};

ui.test("a big screen and three phones find a film: added, answered, taken back, moved on, and played on the big screen", { viewport: WIDE, timeout: 240000 }, async ({ page, srv, signIn: signInHere }) => {
  await signInHere(srv.profiles.Dana);
  const code = await open(page, srv);
  await onlyShow(page);
  const phones = {};
  try {
    for (const name of ["Dana", "Avi", "Ben"]) phones[name] = await phoneOf(srv, name, code);
    const { Dana, Avi, Ben } = phones;
    await page.waitForFunction(() => ["Dana", "Avi", "Ben"].every((n) => document.querySelector(".seats").innerText.includes(n)));

    // Avi wants a film in: that is already his yes
    await Avi.click('.lobby [aria-label="More"]');
    await press(Avi, "group.add");
    await Avi.fill('.add-sheet input[type="search"]', "test film");
    await Avi.click('.add-list .line:has-text("Test Film One")');
    await Avi.waitForSelector('.add-list .line:has-text("Test Film One") .val:text-is("In")');
    await Avi.keyboard.press("Escape");
    await page.waitForFunction(() => /Added: Test Film One/.test(document.querySelector(".lobby").innerText));

    await press(page, "group.deal");
    for (const p of [Dana, Avi, Ben]) await p.waitForSelector(".deck-card.top");
    await page.locator(".room-wait", { hasText: "Waiting for" }).waitFor();

    // what they will agree on: one of the films dealt
    const both = await Dana.evaluate(([id, c]) => fetch(`/api/profiles/${id}/group/${c}?device=${localStorage.getItem("aurora-group-device")}`).then((r) => r.json()).then((r) => r.session.deck.find((x) => x.title !== "Test Film One").title), [srv.profiles.Dana.id, code]);

    // one answer by throwing the card, one taken back
    const first = await title(Dana);
    const box = await Dana.locator(".deck-card.top").boundingBox();
    await Dana.mouse.move(box.x + 150, box.y + 200);
    await Dana.mouse.down();
    for (let k = 1; k <= 8; k++) await Dana.mouse.move(box.x + 150 - k * 26, box.y + 200 + k);
    await Dana.mouse.up();
    await next(Dana, first);
    await press(Dana, "group.undo");
    await Dana.waitForFunction((t) => document.querySelector(".deck-about h1").textContent === t, first);

    await answerAll(Dana, (t) => (["Test Film One", both].includes(t) ? "yes" : "no"));
    await answerAll(Avi, (t) => (assert.notEqual(t, "Test Film One", "he is not asked about his own"), t === both ? "yes" : "no"));
    await Avi.locator(".room-wait", { hasText: "Waiting for Ben" }).waitFor();
    await answerAll(Ben, (t) => (t === both ? "maybe" : "no"));

    for (const p of [page, Dana, Avi, Ben]) await picked(p, both);
    await assertNoHorizontalOverflow(Ben, "the pick on a phone");
    await press(Dana, "group.next");
    for (const p of [page, Ben]) await picked(p, "Test Film One");

    await press(Ben, "group.play");
    await Ben.locator(".room-wait", { hasText: "Look at the big screen" }).waitFor();
    await page.waitForFunction(() => /^#\/play\//.test(location.hash));
    for (const p of [Dana, Avi, Ben]) assert.deepEqual(p.errors, []);
  } finally {
    for (const p of Object.values(phones)) await p.context().close().catch(() => {});
  }
});

ui.test("a phone 320 wide: the room is there at once, codes nobody has say so, and the arrow keys answer", { viewport: { width: 320, height: 640 }, allow: [/status of 404 .*\/(group\/join|party)/] }, async ({ page, srv, signIn: signInHere, freshProfile }) => {
  await signInHere(await freshProfile());
  const code = await open(page, srv);
  await assertNoHorizontalOverflow(page, "the room");
  await press(page, "group.join");
  await page.locator(".modal input.code").pressSequentially("zzzz");
  await page.waitForFunction(() => /Nobody has that code/.test(document.querySelector(".modal .ask-note").textContent));
  await page.keyboard.press("Escape");
  await press(page, "group.deal");
  await page.waitForSelector(".deck-card.top");
  await assertNoHorizontalOverflow(page, "the cards");
  for (const key of ["ArrowRight", "ArrowLeft", "ArrowDown"]) { const t = await title(page); await page.keyboard.press(key); await next(page, t); }
  assert.match(await page.textContent(".deck-count"), /^4 of \d+$/);
  // coming back lands in the same room, on the same card
  const at = await title(page);
  await goto(page, srv, "#/movies");
  await goto(page, srv, "#/group");
  await page.waitForFunction((t) => document.querySelector(".deck-about h1") && document.querySelector(".deck-about h1").textContent === t, at);
  assert.equal(await page.evaluate(() => location.hash), `#/group/${code}`);
  await goto(page, srv, "#/group/ZZZZ");
  await page.getByText("That room is closed").waitFor();
  await page.getByRole("button", { name: "Start one here" }).click();
  await page.waitForFunction((c) => /^#\/group\/[A-Z0-9]{4}$/.test(location.hash) && !location.hash.endsWith(c), "ZZZZ");
});

ui.test("alone with less motion: the pick is simply there and Play is in reach; nobody said yes is said, and more films come", { viewport: PHONE, device: { reducedMotion: "reduce" } }, async ({ page, srv, signIn: signInHere, freshProfile }) => {
  await signInHere(await freshProfile());
  await open(page, srv);
  await press(page, "group.deal");
  await page.waitForSelector(".deck-card.top");
  await answerAll(page, () => "no");
  await page.getByText("No match this time").waitFor();
  await press(page, "group.again");
  await page.waitForSelector(".deck-card.top");
  const want = await title(page);
  await answerAll(page, (t) => (t === want ? "yes" : "no"));
  await picked(page, want);
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.target && a.effect.target.closest(".together")).map((a) => a.animationName || a.transitionProperty)), []);
  const bottom = await page.locator('[data-ui="group.play"]').evaluate((n) => n.getBoundingClientRect().bottom);
  assert.ok(bottom < PHONE.height - 60, `Play is above the dock (${bottom})`);
});

ui.test("Let Aurora choose: everybody says a mood, one question goes out, and everybody sees the same films", { viewport: WIDE, timeout: 240000 }, async ({ page, srv, signIn: signInHere }) => {
  await signInHere(srv.profiles.Dana);
  const code = await open(page, srv);
  await onlyShow(page);
  const people = [];
  try {
    for (const name of ["Dana", "Avi"]) people.push(await phoneOf(srv, name, code));
    const [Dana, Avi] = people;
    assert.equal(await Avi.locator('[data-ui="group.ai"]').count(), 0, "whoever opened the room decides how");
    await press(page, "group.ai");
    for (const p of people) await p.waitForSelector(".moods");
    const mood = (p, name) => p.locator(".moods button", { hasText: name }).click();
    const on = (p) => p.locator('.moods [aria-pressed="true"]').allTextContents();
    // three at most: a fourth lets the oldest go
    for (const m of ["Funny", "Cozy", "Scary", "Something light"]) await mood(Dana, m);
    assert.deepEqual((await on(Dana)).sort(), ["Cozy", "Scary", "Something light"]);
    await mood(Dana, "Scary");
    await assertNoHorizontalOverflow(Dana, "the moods on a phone");
    await press(Dana, "group.vibe.done");
    await page.locator(".room-wait", { hasText: "Waiting for Avi" }).waitFor();
    await press(Dana, "group.vibe.change");
    assert.deepEqual((await on(Dana)).sort(), ["Cozy", "Something light"], "her mood is kept");
    await press(Dana, "group.vibe.done");
    await mood(Avi, "Thrilling");
    await Avi.fill('.room-wait input[aria-label="Something else"]', "nothing too long");
    await press(Avi, "group.vibe.done");

    const titles = (p) => p.locator(".found-list h2").allTextContents();
    for (const p of [page, ...people]) await p.waitForSelector(".found-list article");
    const first = await titles(page);
    assert.ok(first.length >= 1 && first.length <= 3, first.join(", "));
    for (const p of people) assert.deepEqual(await titles(p), first);
    const calls = JSON.parse(fs.readFileSync(path.join(srv.dataDir, "group-ai-calls.json"), "utf8"));
    assert.equal(calls.length, 1);
    assert.match(calls[0].variable, /^P\d: Cozy, Something light\.$/m);
    assert.match(calls[0].variable, /^P\d: Thrilling\. In their words: "nothing too long"$/m);
    await assertNoHorizontalOverflow(Dana, "the films on a phone");

    // others, none of the same; then films to answer after all
    await press(Avi, "group.ask");
    await page.waitForFunction((had) => { const now = [...document.querySelectorAll(".found-list h2")].map((n) => n.textContent); return now.length && now.every((t) => !had.includes(t)); }, first);
    const second = await titles(page);
    await press(Dana, "group.play");
    await page.waitForFunction(() => /^#\/(play|show|discover)\//.test(location.hash));
    assert.ok(second.length);
    for (const p of people) assert.deepEqual(p.errors, []);
  } finally {
    for (const p of people) await p.context().close().catch(() => {});
  }
});

ui.run();
