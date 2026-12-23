// Wrapped: what the server says about a year (seeded: support/wrapped-seed.js), and the show it
// becomes, driven the ways a person drives it.
const assert = require("node:assert/strict");
const { suite, signIn: enter, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const path = require("node:path");
const ws = require("./support/wrapped-seed");

// a real PNG for one poster: the top title's art comes from the metadata
// cache when the title is not on disk
const PNG = ws.plainPng(200, 300, [70, 40, 120]);

const ui = suite({
  // (the household for the leaderboard: three more people with hours — Wren's 136 make second of four;
  // Tiny is under an hour and Kiddo is in children mode: neither is in the field)
  server: { preload: [path.join(__dirname, "support", "wrapped-clock.js")], seed: ws.seed({ rich: "Wren", tiny: "Tiny", kids: "Kiddo" }, { pngs: { tt8300002: PNG }, field: { Dana: 150, Noor: 130, Avi: 90 } }) },
  setup: async (srv) => {
    srv.profiles.rich = await srv.api.createProfile("Wren", { open: true });
    srv.profiles.tiny = await srv.api.createProfile("Tiny", { open: true });
    srv.profiles.empty = await srv.api.createProfile("Nobody", { open: true });
    srv.profiles.kids = await srv.api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
    for (const n of ["Dana", "Noor", "Avi"]) await srv.api.createProfile(n, { open: true });
  },
});

ui.test("the answer carries what the story draws: the week, the day, the nights, the streak, pictures and genres", async ({ api, profiles }) => {
  const w = await api.get(`/api/profiles/${profiles.rich.id}/wrapped`);
  assert.equal(w.byHour.length, 24);
  assert.equal(w.byWeekday.length, 7);
  assert.ok(w.nights.length > 50 && w.nightsFrom);
  assert.equal(w.bestStreak, 13);
  assert.ok(w.streak.from < w.streak.to);
  // a title only the metadata cache knows: its genres count, its poster is there
  assert.equal(w.topTitles[0].name, "Northern Static");
  assert.equal(w.topTitles[0].poster, "/img/meta/tt8300002.png");
  assert.equal(w.topTitles[0].show, true);
  assert.ok(w.topGenres.length >= 3, JSON.stringify(w.topGenres));
  assert.ok(w.topTitles.some((t) => t.name === "הבית ברחוב הירקון"), "the Hebrew title is in the top five");
  // the fun ones
  assert.deepEqual({ title: w.binge.title, episodes: w.binge.episodes }, { title: "Kingdom of Ash", episodes: 6 });
  assert.deepEqual(w.abandoned, { title: "The Glass Orchard", watchedSec: 14 * 60, pct: 12 });
  assert.deepEqual(w.earliest, { h: 6, m: 12, title: "Paper Lanterns" });
  assert.equal(w.latestStart.h, 3);
});

ui.test("the place on the board: this person's own place and distances — no name, no one else's hours; none for kids or under an hour; a child's year names nothing above their age", async ({ api, profiles }) => {
  const child = await api.get(`/api/profiles/${profiles.kids.id}/wrapped`);
  assert.ok(child.topTitles.length === 5 && !/Blood Orchard/.test(JSON.stringify(child)), "a film for grown-ups is no part of a child's year");
  const w = await api.get(`/api/profiles/${profiles.rich.id}/wrapped`);
  assert.deepEqual(Object.keys(w.rank).sort(), ["aheadSec", "behindSec", "of", "rank"]);
  assert.deepEqual({ rank: w.rank.rank, of: w.rank.of }, { rank: 2, of: 4 });
  assert.equal(w.rank.behindSec, 150 * 3600 - w.totalSec);
  assert.equal(w.rank.aheadSec, w.totalSec - 130 * 3600);
  const raw = JSON.stringify(w);
  for (const other of ["Dana", "Noor", "Avi", "Kiddo", "Tiny"]) assert.ok(!raw.includes(other), `${other} is not in Wren's answer`);
  assert.equal((await api.get(`/api/profiles/${profiles.kids.id}/wrapped`)).rank, undefined, "a children-mode account has no place");
  assert.equal((await api.get(`/api/profiles/${profiles.tiny.id}/wrapped`)).rank, undefined, "under an hour: not in the field");
});

// The page the show is on; its light stands still while the test looks round
const at = (page, id) => page.waitForFunction((want) => (document.querySelector(".year") || { dataset: {} }).dataset.at === want, id);
const now = (page) => page.evaluate(() => (document.querySelector(".year") || { dataset: {} }).dataset.at || null);
const open = async ({ page, signIn, goto }, profile) => {
  await signIn(profile);
  await goto("#/wrapped");
  await at(page, "opening");
};
// every page's name, walked with the arrow
const walk = async (page) => {
  const seen = [await now(page)];
  for (let i = 0; i < 20; i++) {
    if (await page.locator('[data-ui="story.next"]').isDisabled()) break;
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction((was) => document.querySelector(".year").dataset.at !== was, seen[seen.length - 1]);
    seen.push(await now(page));
  }
  return seen;
};
const numbers = (page) => page.getByRole("heading", { name: /in numbers$/ }).waitFor();

ui.test("the show goes on by itself, waits on Space, moves by the arrows, and ends in the numbers", async (h) => {
  const { page, profiles } = h;
  await open(h, profiles.rich);
  await at(page, "hours"); // (nobody pressed anything)
  await page.keyboard.press("Space");
  await page.waitForTimeout(900);
  const stood = await page.evaluate(() => getComputedStyle(document.querySelector(".year-lit")).transform);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".year-lit")).transform), stood, "paused");
  await page.keyboard.press("ArrowLeft");
  await at(page, "opening");
  await page.keyboard.press("End");
  await at(page, "finale");
  await page.keyboard.press("Escape");
  await numbers(page);
  assert.match(await page.innerText(".numbers"), /2nd of 4/);
  await page.click('[data-ui="wrapped.story"]');
  await at(page, "opening");
});

ui.test("whose year decides the pages: all of them, one sitting's few, and no place on the board for a child", async (h) => {
  const { page, profiles, context, srv } = h;
  await open(h, profiles.rich);
  const all = await walk(page);
  for (const id of ["opening", "hours", "rank", "top", "podium", "genres", "night", "streak", "longest", "awards", "type", "roasts", "finale"]) assert.ok(all.includes(id), id);
  for (const [who, no] of [["tiny", ["rank", "podium", "streak"]], ["kids", ["rank"]]]) {
    const other = await context.browser().newContext({ serviceWorkers: "block", viewport: PHONE });
    const p = await other.newPage();
    await enter(p, srv, profiles[who]);
    await p.goto(`${srv.url}/#/wrapped`);
    await at(p, "opening");
    const seen = await walk(p);
    assert.equal(seen[seen.length - 1], "finale");
    for (const id of no) assert.ok(!seen.includes(id), `${who}: ${id}`);
    await other.close();
  }
});

ui.test("a phone: the right side is next, the left is back, a finger held stops it, and every page fits", { viewport: PHONE }, async (h) => {
  const { page, profiles } = h;
  await open(h, profiles.rich);
  await page.touchscreen.tap(330, 300);
  await at(page, "hours");
  await page.touchscreen.tap(40, 300);
  await at(page, "opening");
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.waitForSelector(".year.paused");
  await page.mouse.up();
  await page.waitForSelector(".year:not(.paused)");
  assert.equal(await now(page), "opening", "holding is not a tap");
  for (;;) {
    // (as it stands once everything on it has come)
    await page.evaluate(() => { for (const n of document.querySelectorAll(".year-page:not(.gone)")) for (const x of n.getAnimations({ subtree: true })) try { x.finish(); } catch { } });
    await assertNoHorizontalOverflow(page, await now(page));
    // nothing written lies under the planet's edge or over the side
    const out = await page.evaluate(() => { const g = document.querySelector(".year .door-foot").getBoundingClientRect().top; return [...document.querySelectorAll(".year-page:not(.gone) :is(h1, h2, p, b, strong)")].filter((n) => n.offsetParent && !n.closest("[aria-hidden]") && n.textContent.trim()).map((n) => [n.textContent.trim().slice(0, 30), n.getBoundingClientRect()]).filter(([, r]) => r.width && (r.left < -1 || r.right > innerWidth + 1 || r.bottom > g + 1)).map(([t]) => t); });
    assert.deepEqual(out, [], await now(page));
    if ((await now(page)) === "finale") break;
    await page.keyboard.press("ArrowRight");
  }
});

ui.test("the picture to share: 1080 by 1920, handed to the phone's sheet where there is one, else saved", async (h) => {
  const { page, profiles } = h;
  await page.addInitScript(() => {
    navigator.canShare = () => !window.__noShare;
    navigator.share = async (d) => { const b = await createImageBitmap(d.files[0]); window.__shared = { w: b.width, h: b.height, name: d.files[0].name, text: d.text }; };
  });
  await open(h, profiles.rich);
  await page.keyboard.press("Escape");
  await numbers(page);
  await page.click('[data-ui="wrapped.share"]');
  await page.waitForFunction(() => window.__shared);
  const got = await page.evaluate(() => window.__shared);
  assert.deepEqual([got.w, got.h], [1080, 1920]);
  assert.match(got.name, /^aurora-wrapped-\d{4}\.png$/);
  await page.evaluate(() => { window.__noShare = true; });
  const [file] = await Promise.all([page.waitForEvent("download"), page.click('[data-ui="wrapped.share"]')]);
  assert.match(file.suggestedFilename(), /^aurora-wrapped-\d{4}\.png$/);
});

ui.test("less motion: the numbers first, and the show stands on each page until asked", { device: { reducedMotion: "reduce" } }, async (h) => {
  const { page, signIn, goto, profiles } = h;
  await signIn(profiles.rich);
  await goto("#/wrapped");
  await numbers(page);
  await page.click('[data-ui="wrapped.story"]');
  await at(page, "opening");
  await page.waitForTimeout(7000);
  assert.equal(await now(page), "opening");
});

ui.test("nothing watched yet says so and leads somewhere; leaving the show leaves nothing running", async (h) => {
  const { page, signIn, goto, profiles, srv, context } = h;
  await signIn(profiles.empty);
  await goto("#/wrapped");
  await page.getByText("Your sky is still dark").waitFor();
  await page.getByRole("button", { name: "Find something" }).click();
  await page.waitForFunction(() => location.hash === "#/");
  const p = await context.browser().newContext({ serviceWorkers: "block" }).then((c) => c.newPage());
  await enter(p, srv, profiles.rich);
  await p.goto(`${srv.url}/#/wrapped`);
  await at(p, "opening");
  await p.evaluate(() => { location.hash = "#/movies"; });
  await p.waitForFunction(() => !document.querySelector(".year") && !document.documentElement.classList.contains("stage"));
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.evaluate(() => location.hash), "#/movies");
  await p.context().close();
});

ui.run({ concurrency: 2 });
