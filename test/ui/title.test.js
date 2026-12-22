// Title pages: a film's Play / Resume states, a show's episode list and the
// states of its episode cards, X-Ray with no network, Follow.
const assert = require("node:assert/strict");
const { suite, waitForScreen, IDS, PHONE } = require("./helpers");
const { action, hasAction, pressAction } = require("./title-actions"); // (some actions are behind More on a wide screen)

const ui = suite();

const primary = ".detail-actions > .btn-primary";
const playing = (page) =>
  page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && !v.paused && v.currentTime > 0.3; }, null, { timeout: 20000 });

ui.test("a film nobody has started offers Play, and Play opens the player", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  assert.equal(await page.textContent(".detail-title"), "Test Film One");
  assert.match(await page.textContent(".detail-meta"), /2020/);
  assert.equal((await page.textContent(primary)).trim(), "Play");
  assert.equal(await page.locator('[data-ui="detail.restart"]').count(), 0);
  assert.match(await page.textContent(".detail-server"), /On disk/);

  await page.click(primary);
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.film1.id);
  await playing(page);
});

ui.test("a film left part-way offers Resume at that time, and Start over really starts over", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 30, 60);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  assert.equal((await page.textContent(primary)).trim(), "Resume 0:30");
  assert.equal((await action(page, '[data-ui="detail.restart"]').textContent()).trim(), "Start over");
  await pressAction(page, '[data-ui="detail.restart"]');
  await page.waitForFunction((id) => location.hash === `#/play/${id}?restart=1`, lib.film1.id);
  await playing(page);
  const at = await page.evaluate(() => document.querySelector(".player video").currentTime);
  assert.ok(at < 8, `"Start over" began at ${at}s, not at the top`);
});

ui.test("a finished film is marked watched, and the mark can be taken off", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 59, 60);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  assert.equal((await page.textContent(primary)).trim(), "Play", "a finished film plays from the top, it does not resume");
  const mark = '[data-ui="detail.watched"]';
  await hasAction(page, mark);
  assert.equal(await action(page, mark).getAttribute("title"), "Mark unwatched");
  assert.equal(await action(page, mark).getAttribute("aria-label"), "Mark unwatched", "its name is what a press does");
  await pressAction(page, mark);
  // (the page repaints its actions: wait for the new button, not the old node)
  await page.waitForFunction(() => { const b = document.querySelector('.detail-actions [data-ui="detail.watched"]'); return !!b && b.title === "Mark watched" && b.getAttribute("aria-label") === "Mark watched"; });
  const progress = (await api.state(me)).progress[lib.film1.id];
  assert.ok(!progress || !progress.finished, "the server still has it as watched");
});

ui.test("a show lists its season's episodes, and an episode opens in the player", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/show/${lib.show.id}`, { selector: "#app .screen .episode-list .episode" });
  assert.equal(await page.textContent(".detail-title"), "Test Show");
  assert.match(await page.textContent(".detail-meta"), /1 season/);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".episode-list .episode")].map((e) => ({
    ep: e.dataset.ep,
    name: e.querySelector(".episode-name").textContent,
    owned: e.classList.contains("owned"),
    cc: [...e.querySelectorAll(".badge")].some((b) => b.textContent === "CC"),
    watched: [...e.querySelectorAll(".badge")].some((b) => b.textContent === "Watched"),
  })));
  assert.deepEqual(rows, [
    // (the three are on disk; "owned" is the card's own class for that)
    { ep: "1x1", name: "Episode 1", owned: true, cc: true, watched: false },
    { ep: "1x2", name: "Episode 2", owned: true, cc: true, watched: false },
    { ep: "1x3", name: "Episode 3", owned: true, cc: true, watched: false },
  ]);
  assert.equal((await page.textContent(primary)).trim(), "Play");

  // the hero's Play starts the first episode
  await page.click(primary);
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.e1.id);
  await playing(page);
  assert.match(await page.textContent(".player-subtitle"), /S1 E1/);
});

ui.test("the card of a downloaded 1080p episode plays it", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/show/${lib.show.id}`, { selector: "#app .screen .episode-list .episode" });
  await hasAction(page, ".btn-xray"); // the page has settled (the show's id is in)
  await page.click('.episode-list .episode[data-ep="1x3"]');
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.e3.id);
  await playing(page);
  assert.match(await page.textContent(".player-subtitle"), /S1 E3/);
});

// PRESSING AN EPISODE YOU DO NOT HOLD (owner, 2026-10-10): the best source
// starts downloading at once, as on the TV, AND that episode's sources open
// below — in place: the page does not scroll and nothing takes the focus from
// the card that was pressed. Everything the page asks about the catalogue,
// the sources and the download is answered here: no real download is started.
const CAT = "tt7654321";
const HASH_FIRST = "a".repeat(40);
const HASH_BEST = "b".repeat(40);
const catalogueShow = async (page, posted) => {
  const episodes = Array.from({ length: 18 }, (_, i) => ({ season: 1, episode: i + 1, title: `Catalogue ${i + 1}`, released: "2020-01-01T00:00:00.000Z" }));
  // (the page asks for a series' metadata as "show", as every other asker
  // does; the server answers "series" and "show" alike)
  await page.route(`**/api/discover/meta/*/${CAT}`, (route) =>
    route.fulfill({ json: { type: "show", imdbId: CAT, title: "Catalogue Show", year: 2020, genres: [], cast: [], trailers: [], seasons: [{ number: 1, episodes }] } }));
  await page.route(/\/api\/torrents\/sources\?/, (route) =>
    route.fulfill({ json: { imdbId: CAT, streams: [
      { infoHash: HASH_FIRST, fileIdx: 0, name: "Catalogue.Show.S01.720p", title: "Catalogue.Show.S01.720p", quality: "720p", sizeBytes: 7e8, sizeString: "700 MB", seeders: 40, provider: "test" },
      { infoHash: HASH_BEST, fileIdx: 0, name: "Catalogue.Show.S01.1080p", title: "Catalogue.Show.S01.1080p", quality: "1080p", sizeBytes: 2e9, sizeString: "2.0 GB", seeders: 25, provider: "test", recommended: true },
      { infoHash: "c".repeat(40), fileIdx: 0, name: "Catalogue.Show.S01.480p", title: "Catalogue.Show.S01.480p", quality: "480p", sizeBytes: 3e8, sizeString: "300 MB", seeders: 9, provider: "test" },
    ] } }));
  await page.route(/\/api\/downloads(\?|$)/, (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.fulfill({ json: [] });
    const body = req.postDataJSON();
    posted.push(body);
    return route.fulfill({ json: { job: { id: `job${posted.length}`, status: "downloading", phase: "downloading", progress: 0.12, infoHash: body.infoHash, fileIdx: body.fileIdx, imdbId: body.imdbId, season: body.season, episode: body.episode, title: body.title, label: body.label, mine: true } } });
  });
};

ui.test("pressing an episode you do not hold saves the best source and opens its sources in place — no scroll, no focus change, no second job", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  const posted = [];
  await catalogueShow(page, posted);
  await goto(`#/discover/series/${CAT}`, { selector: '#app .screen .episode-list .episode[data-ep="1x12"]' });
  const card = page.locator('.episode-list .episode[data-ep="1x12"]');
  assert.ok(!(await card.evaluate((c) => c.classList.contains("owned"))), "the episode is on disk — this test needs one that is not");

  // somewhere down the page, the way a person would be when they press it
  await card.evaluate((c) => c.scrollIntoView({ block: "center" }));
  await card.focus();
  const before = await page.evaluate(() => ({ y: Math.round(window.scrollY), ep: document.activeElement && document.activeElement.dataset.ep }));
  assert.ok(before.y > 0, "the page did not scroll at all: the test would prove nothing about the scroll position");
  assert.equal(before.ep, "1x12");

  await page.keyboard.press("Enter");

  // (a) a download of the BEST source is requested — the one marked recommended, not the first listed
  await page.waitForFunction(() => document.querySelector('.episode-list .episode[data-ep="1x12"]')?.classList.contains("dl"));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].infoHash, HASH_BEST);
  assert.deepEqual([posted[0].type, posted[0].imdbId, posted[0].season, posted[0].episode], ["show", CAT, 1, 12]);

  // (b) that episode's sources are on the page, below
  await page.waitForFunction(() => /Sources · S1 E12/.test(document.querySelector("#app .screen").innerText));
  assert.ok((await page.locator(".sources-section .src-list > *").count()) >= 3, "the sources list is not in the DOM");
  assert.ok(await page.locator(".sources-section").isVisible());

  // …and the viewer has not been moved
  const after = await page.evaluate(() => ({ y: Math.round(window.scrollY), ep: document.activeElement && document.activeElement.dataset.ep }));
  assert.equal(after.y, before.y, "the page scrolled");
  assert.equal(after.ep, "1x12", "the focus left the card that was pressed");
  assert.equal(await page.evaluate(() => location.hash), `#/discover/series/${CAT}`);

  // pressed again while it is on its way: no second job, the sources stay
  await page.keyboard.press("Enter");
  await page.locator('.toast:has-text("its sources are below")').first().waitFor();
  assert.equal(posted.length, 1, "a second download was requested for the same episode");
  assert.ok((await page.locator(".sources-section .src-list > *").count()) >= 3);
  const again = await page.evaluate(() => Math.round(window.scrollY));
  assert.equal(again, before.y, "the second press scrolled the page");
});

ui.test("an episode with no sources starts nothing and says so where the sources would be", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  const posted = [];
  await catalogueShow(page, posted);
  await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: CAT, streams: [] } }));
  await goto(`#/discover/series/${CAT}`, { selector: '#app .screen .episode-list .episode[data-ep="1x2"]' });
  await page.click('.episode-list .episode[data-ep="1x2"]');
  await page.waitForFunction(() => /No sources found/.test(document.querySelector("#app .screen").innerText));
  assert.equal(posted.length, 0);
  assert.ok(!(await page.locator('.episode-list .episode[data-ep="1x2"]').evaluate((c) => c.classList.contains("dl"))));
});

ui.test("episode cards show watched, in-progress and up-next; the hero continues where you are", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.e1.id, 44, 45); // finished
  await api.setProgress(me, lib.e2.id, 15, 45); // a third of the way in
  await signIn(me);
  await goto(`#/show/${lib.show.id}`, { selector: "#app .screen .episode-list .episode" });

  const row = (n) => page.locator(`.episode-wrap:has(.episode[data-ep="1x${n}"])`);
  await row(1).locator('.badge:text-is("Watched")').waitFor();
  assert.equal(await row(1).locator('.ep-action[aria-label="Mark unwatched"]').count(), 1);
  assert.equal(await row(1).locator(".episode-bar").count(), 0, "a watched episode shows no progress bar");

  const width = await row(2).locator(".episode-bar > div").evaluate((d) => parseFloat(d.style.width));
  assert.ok(width > 25 && width < 42, `episode 2's bar is ${width}% wide, expected about a third`);
  assert.equal(await row(2).locator(".ep-up-next").count(), 1, "the episode you are on is tagged UP NEXT");
  assert.equal(await row(3).locator(".badge:text-is('Watched')").count(), 0);

  assert.match((await page.textContent(primary)).trim(), /^Continue S1 E2 · 0:15$/);
});

ui.test("Mark watched on an episode sticks: the card, the server, and after a reload", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto(`#/show/${lib.show.id}`, { selector: "#app .screen .episode-list .episode" });
  const row3 = page.locator('.episode-wrap:has(.episode[data-ep="1x3"])');
  await row3.locator('.ep-action[aria-label="Mark watched"]').click();
  await row3.locator('.badge:text-is("Watched")').waitFor();
  await row3.locator('.ep-action[aria-label="Mark unwatched"]').waitFor();
  const p = (await api.state(me)).progress[lib.e3.id];
  assert.ok(p && p.finished, "the server does not have episode 3 as watched");

  await page.reload();
  await waitForScreen(page, { selector: "#app .screen .episode-list .episode" });
  await page.locator('.episode-wrap:has(.episode[data-ep="1x3"]) .badge:text-is("Watched")').waitFor();

  await page.locator('.episode-wrap:has(.episode[data-ep="1x3"]) .ep-action[aria-label="Mark unwatched"]').click();
  await page.locator('.episode-wrap:has(.episode[data-ep="1x3"]) .ep-action[aria-label="Mark watched"]').waitFor();
});

for (const [what, hash, sub] of [
  ["a film", (lib) => `#/movie/${lib.film1.id}`, null],
  ["a show", (lib) => `#/show/${lib.show.id}`, "the whole series"],
]) {
  ui.test(`X-Ray on ${what} opens with nothing known (no network) and closes again`, async ({ page, goto, signIn, freshProfile, lib }) => {
    await signIn(await freshProfile());
    await goto(hash(lib));
    const btn = action(page, ".btn-xray");
    await hasAction(page, ".btn-xray"); // it appears once the title's IMDb id is known
    assert.equal(await btn.getAttribute("aria-pressed"), "false");

    await pressAction(page, ".btn-xray");
    const panel = page.locator(".xray-panel");
    await panel.waitFor();
    assert.equal(await btn.getAttribute("aria-pressed"), "true");
    // The lookup has nowhere to go. The panel has to settle on its "nothing
    // known" line: not a spinner that never ends, not an exception.
    await panel.locator(".xr-empty").waitFor();
    assert.equal(await panel.locator(".xr-loading").count(), 0);
    if (sub) assert.equal(await panel.locator(".xr-sub").textContent(), sub);

    await panel.locator(".xr-close").click();
    await panel.waitFor({ state: "detached" });
    assert.equal(await btn.getAttribute("aria-pressed"), "false");

    // and the Back key closes it too, without leaving the page
    await pressAction(page, ".btn-xray");
    await panel.waitFor();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => location.hash), hash(lib));
    assert.equal(await page.locator("#app .screen.xray-on").count(), 0);
  });
}

ui.test("Follow is offered on a show, toggles, and persists on the profile", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto(`#/show/${lib.show.id}`);
  const follow = action(page, ".btn-follow");
  await hasAction(page, ".btn-follow");
  assert.equal((await follow.textContent()).trim(), "Follow");
  assert.equal(await follow.getAttribute("aria-pressed"), "false");

  await pressAction(page, ".btn-follow");
  await page.waitForFunction(() => document.querySelector(".btn-follow").getAttribute("aria-pressed") === "true");
  assert.equal((await follow.textContent()).trim(), "Following");
  await page.waitForFunction(() => /Following Test Show/.test(document.getElementById("toasts").innerText));
  assert.deepEqual((await api.profile(me.id)).follows, [IDS.show]);

  await page.reload();
  await waitForScreen(page);
  await page.waitForFunction(() => { const b = document.querySelector(".btn-follow"); return b && b.getAttribute("aria-pressed") === "true"; });

  await pressAction(page, ".btn-follow");
  await page.waitForFunction(() => document.querySelector(".btn-follow").getAttribute("aria-pressed") === "false");
  assert.deepEqual((await api.profile(me.id)).follows, []);
});

ui.test("a rating given on the title page is kept", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto(`#/movie/${lib.film2.id}`);
  await page.click('.star-rating .star[aria-label="4 stars"]');
  await page.waitForFunction(() => document.querySelectorAll(".star-rating .star.on").length === 4);
  // (the stars light at the press; the save is on its way behind the page's
  // other requests — read the server until it has landed)
  let ratings = {};
  for (let i = 0; i < 100 && !Object.keys(ratings).length; i++) {
    ({ ratings } = await api.state(me));
    if (!Object.keys(ratings).length) await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual(Object.values(ratings), [4]);
  await page.reload();
  await waitForScreen(page);
  await page.waitForFunction(() => document.querySelectorAll(".star-rating .star.on").length === 4);
});

// ---------- the actions ----------
ui.test("a film left part-way: Resume leads; More holds the rest as a menu — the arrows walk it, Escape gives the focus back, a press outside closes it", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 30, 60);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  const strip = page.locator("#app .detail-actions").last();
  await strip.locator('[data-ui="detail.play"]').waitFor();
  assert.equal((await strip.locator('[data-ui="detail.play"]').innerText()).trim(), "Resume 0:30");
  const more = strip.locator('[data-ui="detail.more"]');
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-ui"));
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator('[role="menu"]');
  await menu.waitFor();
  const lines = await menu.locator('[role="menuitem"]').evaluateAll((n) => n.map((b) => b.getAttribute("data-ui")));
  for (const id of ["detail.sources", "detail.recommend", "detail.xray", "detail.watched"]) assert.ok(lines.includes(id), `More has no ${id}: ${lines}`);
  assert.equal(await focused(), lines[0]);
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), lines[1]);
  await page.keyboard.press("End");
  assert.equal(await focused(), lines[lines.length - 1]);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert.equal(await focused(), "detail.more");
  assert.ok(page.url().endsWith(`#/movie/${lib.film1.id}`), "Escape left the page");
  await more.click();
  await menu.waitFor();
  await page.locator(".detail-title").click();
  await menu.waitFor({ state: "detached" });
  // …and a line does what it says
  await more.click();
  await menu.locator('[data-ui="detail.watched"]').click();
  await strip.locator('[data-ui="detail.watched"][title="Mark unwatched"]').waitFor({ state: "attached" });
});

const src = (c, o = {}) => ({
  infoHash: c.repeat(40), fileIdx: 0, filename: "Any.Film.2026.1080p.mkv", release: "Any.Film.2026.1080p.WEB-DL", provider: "test", quality: "1080p", qualityLabel: "1080p",
  tags: [], formats: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null, dubbed: false, seeders: 40, sizeString: "2 GB", sizeBytes: 2e9, languages: ["EN"], pack: false, ...o,
});
const FILM = "tt7700009";
// a film from the catalogue with these sources; the instance has no way out,
// so the answers are written here
const catalogueFilm = async (page, streams, best = null) => {
  await page.route(`**/api/discover/meta/movie/${FILM}`, (r) => r.fulfill({ json: { imdbId: FILM, type: "movie", title: "Any Film", year: 2026, synopsis: "", genres: [], cast: [], trailers: [] } }));
  await page.route(/\/api\/torrents\/sources\?/, (r) => r.fulfill({ json: { imdbId: FILM, streams, best } }));
};

ui.test("a film that is not here yet: Save & watch starts the ★ Best, says what happens next, and the button becomes its progress with Cancel beside it", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  const best = src("b", { recommended: true });
  await catalogueFilm(page, [src("a"), best], best);
  let asked = null;
  await page.route(/\/api\/downloads(\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: [] });
    asked = route.request().postDataJSON();
    return route.fulfill({ json: { job: { id: "abcabcabcabc", status: "downloading", phase: "downloading", progress: 0.43, infoHash: asked.infoHash, fileIdx: 0, imdbId: asked.imdbId, title: asked.title, type: "movie", mine: true } } });
  });
  await goto(`#/discover/movie/${FILM}`, { selector: '#app [data-ui="detail.save"]' });
  await page.locator(".sources-section .src-card").first().waitFor({ state: "attached" });
  await page.locator('#app [data-ui="detail.save"]').click();
  await page.getByRole("dialog").getByRole("button", { name: /can't wait/ }).click();
  await page.locator('.detail-actions [data-ui="detail.download.cancel"]').waitFor();
  assert.match(await page.locator('#app [data-ui="detail.save"]').innerText(), /Downloading · 43%/);
  assert.equal(asked.infoHash, best.infoHash);
});

ui.test("a source says its picture and sound formats, in words a screen reader has too", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await catalogueFilm(page, [src("a", { tags: ["DV", "HDR", "REMUX", "Atmos", "H.265"], formats: ["Dolby Vision", "HDR10", "Dolby Atmos"] }), src("b")]);
  await goto(`#/discover/movie/${FILM}`, { selector: "#app .sources-section .src-card" });
  const cards = page.locator(".sources-section .src-card");
  assert.equal(await cards.nth(0).getByLabel("Formats: Dolby Vision, HDR10, Dolby Atmos").count(), 1);
  assert.match(await cards.nth(0).innerText(), /dolby vision\s+hdr10\s+dolby atmos/i);
  assert.equal(await cards.nth(1).getByLabel(/^Formats/).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page scrolls sideways");
});

ui.test("a source picked from a title's list opens in the player (none of them marked as the best one)", { allow: [/Failed to load resource/] }, async ({ page, signIn, freshProfile, goto }) => {
  await catalogueFilm(page, [src("a"), src("b", { quality: "720p", qualityLabel: "720p" })]);
  await signIn(await freshProfile());
  await goto(`#/discover/movie/${FILM}`, { selector: "#app .sources-section .src-card" });
  await page.locator(".sources-section .src-stream").first().click();
  await page.waitForSelector("#app .player video");
  assert.match(decodeURIComponent(page.url()), /#\/play\/torrent\|a{40}\|0$/);
});

ui.run({ concurrency: 4 });
