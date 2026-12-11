// A title page's actions on a wide screen (2026-12-11). A film's page had up
// to eleven buttons of equal weight in three or four wrapped rows. Now:
//   row 1   ONE primary (Play / Resume / Save & watch / Choose episode), its
//           other half beside it (Start over; Stream instead) and, while a TV
//           is on, Play on TV at the row's end;
//   row 2   Save to this device (a show: Choose episodes), My List, Trailer,
//           then More (•••);
//   More    the rest, as a menu: the same buttons with the same ids.
// Pinned here: which action is where for a film and a show, on the server and
// not, with something to resume and without; that neither row ever wraps, at
// 1440 / 1280 / 1024 / 800 px, when a TV comes on, a download starts or My
// List is pressed; the menu's lines, keys and ways out; and that a phone keeps
// its one strip. (public/js/screens/details.js, public/css/screens.css)
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { SimTV } = require("./support/sim-tv");
const { openMore } = require("./title-actions");

const ui = suite();
const WIDTHS = [1440, 1280, 1024, 800];
const at = (width) => ({ viewport: { width, height: 900 } });

// What is where, and how it lies. lead / row: the buttons in view in row 1
// and row 2, left to right; held: the ones waiting behind More. Places are
// measured from the block's own corner (the page under it may have scrolled).
const layout = (page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("#app .detail-actions")].pop();
  const strip = root.querySelector(":scope > .detail-actions-more");
  const holder = root.querySelector(":scope > .detail-actions-rest");
  const id = (b) => b.getAttribute("data-ui") || b.className;
  const seen = (b) => b.getClientRects().length > 0;
  const o = root.getBoundingClientRect();
  const box = (b) => { const r = b.getBoundingClientRect(); return { id: id(b), left: r.left - o.left, right: r.right - o.left, top: r.top - o.top, bottom: r.bottom - o.top, mid: (r.top + r.bottom) / 2 - o.top, width: r.width, words: !b.hasAttribute("data-icon-only") && !b.classList.contains("btn-icon"), title: b.title, name: b.getAttribute("aria-label") || "", text: (b.innerText || "").trim() }; };
  const lead = [...root.children].filter((c) => c !== strip && c !== holder && seen(c)).map(box);
  const row = strip ? [...strip.children].filter(seen).map(box) : [];
  return {
    lead, row,
    held: holder ? [...holder.children].map(id) : [],
    primaries: [...root.querySelectorAll(".btn-primary")].filter(seen).map(id),
    root: { right: o.width, width: o.width, height: o.height },
    more: !!root.querySelector(".detail-more"),
  };
});
const ids = (list) => list.map((b) => b.id);
// one line each, inside the block, row 2 under row 1
const assertTwoCalmRows = (L, label) => {
  for (const [name, list] of [["row 1", L.lead], ["row 2", L.row]]) {
    if (!list.length) continue;
    const mids = list.map((b) => b.mid);
    assert.ok(Math.max(...mids) - Math.min(...mids) <= 1.5, `${label}: ${name} is on more than one line (${JSON.stringify(list.map((b) => [b.id, Math.round(b.top)]))})`);
    for (let i = 1; i < list.length; i++) assert.ok(list[i].left >= list[i - 1].right + 4, `${label}: ${list[i].id} overlaps ${list[i - 1].id} in ${name}`);
    const last = list[list.length - 1];
    assert.ok(last.right <= L.root.right + 1, `${label}: ${name} runs ${Math.round(last.right - L.root.right)}px past the block (${JSON.stringify(ids(list))})`);
  }
  if (L.lead.length && L.row.length) assert.ok(Math.min(...L.row.map((b) => b.top)) >= Math.max(...L.lead.map((b) => b.bottom)) + 4, `${label}: row 2 is not under row 1`);
};
// the buttons of `was` are where they were, and the block is as tall as it was
const assertStill = (now, was, label, { except = [] } = {}) => {
  if (was.root) assert.ok(Math.abs(now.root.height - was.root.height) <= 0.6, `${label}: the block went from ${was.root.height}px tall to ${now.root.height}px`);
  const where = new Map([...now.lead, ...now.row].map((b) => [b.id, b]));
  for (const b of [...was.lead, ...was.row]) {
    if (except.includes(b.id)) continue;
    const n = where.get(b.id);
    assert.ok(n, `${label}: ${b.id} is gone from the rows`);
    assert.ok(Math.abs(n.left - b.left) <= 0.6 && Math.abs(n.top - b.top) <= 0.6 && Math.abs(n.width - b.width) <= 0.6,
      `${label}: ${b.id} moved (${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}w → ${Math.round(n.left)},${Math.round(n.top)} ${Math.round(n.width)}w)`);
  }
};
// a button without words says what it is: a tooltip and a name
const assertIconsNamed = (L, label) => {
  for (const b of [...L.lead, ...L.row]) {
    if (b.words && b.text) continue;
    assert.ok(b.title && b.name, `${label}: ${b.id} is an icon with no tooltip or no name (${JSON.stringify([b.title, b.name])})`);
  }
};
// (measured at rest: a screen slides its parts into place, a menu grows in)
const atRest = (page) => page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});
const settled = async (page) => {
  await page.locator("#app .detail-actions .detail-more").last().waitFor();
  await atRest(page);
};

// ---------- a film on the server, left part-way ----------
const FILM_MENU = ["detail.sources", "detail.recommend", "detail.xray", "detail.download.device", "detail.watched"];
for (const width of WIDTHS) {
  ui.test(`${width}px, a film left part-way: Resume leads, three have their place under it, the rest is behind More — and nothing moves when a TV comes on or My List is pressed`, at(width), async ({ page, goto, signIn, freshProfile, api, lib, srv }) => {
    const me = await freshProfile();
    await api.setProgress(me, lib.film1.id, 30, 60);
    await signIn(me);
    await goto(`#/movie/${lib.film1.id}`);
    await settled(page);
    const L = await layout(page);
    const label = `${width}px`;

    assert.deepEqual(L.primaries, ["detail.play"], "one primary");
    assert.equal(L.lead[0].id, "detail.play");
    assert.equal(L.lead[0].text, "Resume 0:30");
    // Start over: beside Resume where the row has room for it (and for the TV
    // button that may come), else the first line of More
    const roomy = width === 1440 || width === 1024;
    assert.deepEqual(ids(L.lead), roomy ? ["detail.play", "detail.restart"] : ["detail.play"], `${label}: row 1`);
    assert.deepEqual(L.held, roomy ? FILM_MENU : ["detail.restart", ...FILM_MENU], `${label}: behind More`);
    assert.deepEqual(ids(L.row), ["detail.offline", "detail.mylist", "detail.more"], `${label}: row 2`);
    // the device button keeps its words at every width (they are where "Saving 43%" and "Saved on this
    // device" are read); My List has its own wherever they fit
    assert.ok(L.row[0].words && /^Save to this device$/.test(L.row[0].text), `${label}: Save to this device lost its words`);
    assert.equal(L.row[1].words, width !== 800, `${label}: My List's words`);
    assertTwoCalmRows(L, label);
    assertIconsNamed(L, label);
    assert.equal(await page.locator(".rm-playon").isVisible(), false, "Play on TV with no TV on");

    // a TV comes on: its button ends row 1, and everything else stays put
    const tv = new SimTV({ url: srv.url, profile: me, name: "Living room TV" });
    await tv.start();
    try {
      await page.locator(".detail-actions > .rm-playon").waitFor();
      const T = await layout(page);
      assert.deepEqual(ids(T.lead), [...ids(L.lead), "detail.playontv"], `${label}: row 1 with a TV on`);
      assert.deepEqual(ids(T.row), ids(L.row));
      assert.deepEqual(T.held, L.held, `${label}: a TV coming on changed what is behind More`);
      assertStill(T, L, `${label}, a TV came on`);
      assertTwoCalmRows(T, `${label}, a TV on`);
      assertIconsNamed(T, `${label}, a TV on`);
      const playOn = T.lead[T.lead.length - 1];
      assert.match(playOn.title, /^Play on Living room TV$/);
      assert.match(playOn.name, /^Play on Living room TV$/);
    } finally {
      await tv.stop();
    }
    await page.locator(".rm-playon").waitFor({ state: "hidden" });
    assertStill(await layout(page), L, `${label}, the TV went off`);

    // My List → In My List: nobody beside it moves
    await page.locator('.detail-actions [data-ui="detail.mylist"]').click();
    await page.waitForFunction(() => /In My List/.test(document.querySelector('.detail-actions [data-ui="detail.mylist"]').textContent));
    await page.mouse.move(2, 2); // (a button under the pointer is lifted a pixel)
    await atRest(page);
    const M = await layout(page);
    assertStill(M, L, `${label}, on My List`);
    assertTwoCalmRows(M, `${label}, on My List`);
    assertIconsNamed(M, `${label}, on My List`);
    if (!M.row[1].words) assert.equal(M.row[1].title, "In My List", "as an icon, My List's tooltip says its state");
  });
}

// ---------- More ----------
ui.test("More is a menu of the rest: icon and words on every line, arrows / Home / End, Escape hands the focus back; a press outside and a change of page close it", at(1440), async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const hash = `#/movie/${lib.film1.id}`;
  await goto(hash);
  await settled(page);
  const more = page.locator(".detail-actions .detail-more");
  assert.equal(await more.getAttribute("aria-label"), "More");
  assert.equal(await more.getAttribute("title"), "More");
  assert.equal(await more.getAttribute("aria-haspopup"), "menu");
  assert.equal(await more.getAttribute("aria-expanded"), "false");

  // by keyboard
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".detail-more-menu");
  await menu.waitFor();
  assert.equal(await menu.getAttribute("role"), "menu");
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  const lines = await menu.evaluate((m) => [...m.querySelectorAll(".menu-item")].map((b) => ({
    id: b.getAttribute("data-ui"), role: b.getAttribute("role"), words: b.innerText.trim(), icon: !!b.querySelector("svg"),
    left: Math.round(b.querySelector("svg").getBoundingClientRect().left), button: b.classList.contains("btn"),
  })));
  assert.deepEqual(lines.map((l) => [l.id, l.words]), [
    ["detail.sources", "Other versions"],
    ["detail.recommend", "Recommend"],
    ["detail.xray", "X-Ray"],
    ["detail.download.device", "Download the file"],
    ["detail.watched", "Mark watched"],
  ]);
  assert.ok(lines.every((l) => l.role === "menuitem" && l.icon && !l.button), JSON.stringify(lines));
  assert.equal(new Set(lines.map((l) => l.left)).size, 1, `the icons are not in one column: ${JSON.stringify(lines.map((l) => l.left))}`);
  assert.equal(await menu.locator(".menu-sep").count(), 1, "one line between the title's actions and the copy's");

  // it opens at its button: the same left edge, 8px off it, inside the window
  await atRest(page);
  const place = await page.evaluate(() => {
    const m = document.querySelector(".detail-more-menu").getBoundingClientRect();
    const b = document.querySelector(".detail-actions .detail-more").getBoundingClientRect();
    return { dx: m.left - b.left, under: m.top - b.bottom, over: b.top - m.bottom, top: m.top, bottom: m.bottom, vh: innerHeight };
  });
  assert.ok(Math.abs(place.dx) <= 1, `the menu's left edge is ${place.dx}px off its button's`);
  assert.ok(Math.abs(place.under - 8) <= 1 || Math.abs(place.over - 8) <= 1, `the menu is not next to its button (${JSON.stringify(place)})`);
  assert.ok(place.top >= 8 && place.bottom <= place.vh - 8, `the menu leaves the window (${JSON.stringify(place)})`);

  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-ui"));
  assert.equal(await focused(), "detail.sources", "the first line has the focus");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "detail.recommend");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(), "detail.watched", "up from the first line is the last");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "detail.sources", "down from the last line is the first");
  await page.keyboard.press("End");
  assert.equal(await focused(), "detail.watched");
  await page.keyboard.press("Home");
  assert.equal(await focused(), "detail.sources");
  await page.keyboard.press("ArrowRight"); // (goes nowhere: the page's own arrow keys stay out of it)
  assert.equal(await focused(), "detail.sources");

  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert.equal(await focused(), "detail.more", "Escape gives the focus back to More");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => location.hash), hash, "Escape left the page");
  // …and the lines are the page's buttons again, as they were
  assert.deepEqual((await layout(page)).held, lines.map((l) => l.id));
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".detail-actions-rest > *")].map((b) => [b.classList.contains("btn"), b.classList.contains("menu-item"), b.getAttribute("role")])),
    lines.map(() => [true, false, null]));
  assert.ok(await page.evaluate(() => document.querySelector(".detail-actions .btn-xray").classList.contains("btn-icon")));

  // a press on the button again closes it
  await more.click();
  await menu.waitFor();
  await more.click();
  await menu.waitFor({ state: "detached" });
  // it stays with its button while the page scrolls, and goes when the button has left the screen
  await more.click();
  await menu.waitFor();
  await atRest(page);
  const gap = () => page.evaluate(() => {
    const m = document.querySelector(".detail-more-menu").getBoundingClientRect();
    const b = document.querySelector(".detail-actions .detail-more").getBoundingClientRect();
    return [Math.abs(m.left - b.left) <= 1, Math.abs(Math.min(Math.abs(m.top - b.bottom), Math.abs(b.top - m.bottom)) - 8) <= 1];
  });
  assert.deepEqual(await gap(), [true, true]);
  await page.evaluate(() => window.scrollBy(0, 60));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await menu.count(), 1, "a small scroll closed the menu");
  assert.deepEqual(await gap(), [true, true], "the menu did not follow its button");
  // (the test film's page is short: room to scroll the button off the screen)
  await page.evaluate(() => { document.querySelector("#app .screen").style.minHeight = "2400px"; window.scrollTo(0, 1200); });
  await menu.waitFor({ state: "detached" });
  await page.evaluate(() => { document.querySelector("#app .screen").style.minHeight = ""; window.scrollTo(0, 0); });
  // a press outside closes it
  await more.click();
  await menu.waitFor();
  await page.locator(".detail-title").click();
  await menu.waitFor({ state: "detached" });
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  // Tab leaves it, from the button on
  await more.click();
  await menu.waitFor();
  await page.keyboard.press("Tab");
  await menu.waitFor({ state: "detached" });
  // a change of page closes it
  await more.click();
  await menu.waitFor();
  await page.evaluate(() => { location.hash = "#/movies"; });
  await menu.waitFor({ state: "detached" });
});

ui.test("a line of More does what its button did: X-Ray opens from the keyboard, shows as open in the menu, and closing it puts the focus on More", at(1280), async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await settled(page);
  const more = page.locator(".detail-actions .detail-more");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.locator(".detail-more-menu").waitFor();
  await page.locator('.detail-more-menu [data-ui="detail.xray"]').focus();
  await page.keyboard.press("Enter");
  await page.locator(".xray-panel").waitFor();
  await page.locator(".detail-more-menu").waitFor({ state: "detached" });
  assert.equal(await page.locator(".detail-actions .btn-xray").getAttribute("aria-pressed"), "true");
  // open: its line says so (a tick at its end)
  const menu = await openMore(page);
  assert.equal(await menu.locator('.btn-xray[aria-pressed="true"]').count(), 1);
  assert.notEqual(await menu.locator(".btn-xray").evaluate((b) => getComputedStyle(b, "::after").content), "none");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  // Back closes X-Ray, and the focus is on something in view
  await page.keyboard.press("Escape");
  await page.locator(".xray-panel").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-ui")), "detail.more");

  // "Other versions" by pointer: the list below gets the focus, the menu is gone
  await openMore(page);
  await page.locator('.detail-more-menu [data-ui="detail.sources"]').click();
  await page.locator(".detail-more-menu").waitFor({ state: "detached" });
  await page.waitForFunction(() => !!document.activeElement && !!document.activeElement.closest(".sources-section"));
});

// ---------- a film that is not on the server ----------
const FILM = "tt7000001";
const HASH = "b".repeat(40);
const catalogueFilm = async (page) => {
  await page.route(`**/api/discover/meta/movie/${FILM}`, (route) =>
    route.fulfill({ json: { imdbId: FILM, type: "movie", title: "Plane Film", year: 2025, runtime: "100 min", synopsis: "For the flight.", genres: ["Drama"], cast: [], trailers: ["abc123"] } }));
  const best = {
    infoHash: HASH, fileIdx: 0, filename: "Plane.Film.2025.1080p.WEB-DL.mkv", release: "Plane.Film.2025.1080p.WEB-DL", provider: "test", quality: "1080p", qualityLabel: "1080p", tags: [], cam: false,
    prerelease: null, hardsub: false, badge: null, warning: null, dubbed: false, seeders: 40, sizeString: "2.0 GB", sizeBytes: 2e9, languages: ["EN"], pack: false, recommended: true,
  };
  await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: FILM, streams: [best], best } }));
  // (no real download: the server's answer is written here)
  await page.route(/\/api\/downloads(\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: [] });
    const b = route.request().postDataJSON();
    return route.fulfill({ json: { job: { id: "abcabcabcabc", status: "downloading", phase: "downloading", progress: 0.43, infoHash: b.infoHash, fileIdx: 0, imdbId: b.imdbId, title: b.title, type: "movie", mine: true } } });
  });
};
for (const width of WIDTHS) {
  ui.test(`${width}px, a film that is not here yet: Save & watch leads with Stream instead beside it; a download starting shows its progress there and moves nothing under it`, at(width), async ({ page, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    await catalogueFilm(page);
    await goto(`#/discover/movie/${FILM}`, { selector: '#app [data-ui="detail.save"]' });
    await page.locator(".sources-section .src-card").first().waitFor({ state: "attached" });
    await settled(page);
    const label = `${width}px`;
    const L = await layout(page);
    assert.deepEqual(L.primaries, ["detail.save"], "one primary");
    assert.deepEqual(ids(L.lead), ["detail.save", "detail.sources"], `${label}: row 1`);
    assert.equal(L.lead[1].text, "Stream instead");
    assert.deepEqual(ids(L.row), ["detail.mylist", "detail.trailer", "detail.more"], `${label}: row 2`);
    assert.ok(L.row[0].words && L.row[1].words, `${label}: My List and Trailer have their words`);
    assert.deepEqual(L.held, ["detail.recommend", "detail.xray", "detail.watched"], `${label}: behind More`);
    assertTwoCalmRows(L, label);

    await page.locator('#app [data-ui="detail.save"]').click();
    // (the sheet that says what happens next)
    await page.locator(".dl-confirm .btn-primary").click();
    await page.locator('.detail-actions [data-ui="detail.download.cancel"]').waitFor();
    await page.locator('.detail-actions [data-ui="detail.offline.wish"]').waitFor();
    const D = await layout(page);
    // the progress is on the page, on the primary; Cancel beside it
    assert.match(D.lead[0].text, /^Downloading · 43%$/);
    assert.deepEqual(ids(D.lead).slice(0, 2), ["detail.save", "detail.download.cancel"], `${label}: row 1 while it downloads`);
    // Stream instead: still beside them where the row has room, else the first line of More
    if (ids(D.lead).includes("detail.sources")) assert.deepEqual(D.held, L.held);
    else assert.deepEqual(D.held, ["detail.sources", ...L.held], `${label}: Stream instead went missing`);
    // "This device too" arrives in row 2, before More: My List and Trailer do not move
    assert.deepEqual(ids(D.row), ["detail.mylist", "detail.trailer", "detail.offline.wish", "detail.more"], `${label}: row 2 while it downloads`);
    assertStill(D, { lead: [], row: L.row, root: L.root }, `${label}, a download started`, { except: ["detail.more"] });
    assert.ok(D.row[0].words && D.row[1].words, `${label}: a download starting took My List's or Trailer's words`);
    assertTwoCalmRows(D, `${label}, downloading`);
    assertIconsNamed(D, `${label}, downloading`);
  });
}

// ---------- a show ----------
ui.test("a show on the server: Play leads; Choose episodes and My List under it; All episodes, Recommend, Follow and X-Ray behind More", at(1440), async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/show/${lib.show.id}`, { selector: "#app .screen .episode-list .episode" });
  await page.locator(".detail-actions .btn-follow").waitFor({ state: "attached" });
  await settled(page);
  const L = await layout(page);
  assert.deepEqual(L.primaries, ["detail.play"]);
  assert.deepEqual(ids(L.lead), ["detail.play"]);
  assert.deepEqual(ids(L.row), ["detail.offline.choose", "detail.mylist", "detail.more"]);
  assert.deepEqual(L.held, ["detail.sources", "detail.recommend", "detail.follow", "detail.xray"]);
  assertTwoCalmRows(L, "a show");
  const menu = await openMore(page);
  assert.deepEqual(await menu.evaluate((m) => [...m.querySelectorAll(".menu-item")].map((b) => b.innerText.trim())), ["All episodes", "Recommend", "Follow", "X-Ray"]);
  assert.equal(await menu.locator(".menu-sep").count(), 0);
  // Follow, from the menu: its line says Following the next time the menu opens
  await menu.locator(".btn-follow").click();
  await page.waitForFunction(() => document.querySelector(".btn-follow").getAttribute("aria-pressed") === "true");
  const again = await openMore(page);
  assert.equal((await again.locator(".btn-follow").innerText()).trim(), "Following");
  await again.locator(".btn-follow").click();
  await page.waitForFunction(() => document.querySelector(".btn-follow").getAttribute("aria-pressed") === "false");
});

const SHOW = "tt7654321";
for (const width of [1440, 800]) {
  ui.test(`${width}px, a show that is not here yet: its way to the episodes ("Choose episode") is the one primary`, at(width), async ({ page, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    const episodes = Array.from({ length: 6 }, (_, i) => ({ season: 1, episode: i + 1, title: `Catalogue ${i + 1}`, released: "2020-01-01T00:00:00.000Z" }));
    await page.route(`**/api/discover/meta/*/${SHOW}`, (route) =>
      route.fulfill({ json: { type: "show", imdbId: SHOW, title: "Catalogue Show", year: 2020, genres: [], cast: [], trailers: ["abc123"], seasons: [{ number: 1, episodes }] } }));
    await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: SHOW, streams: [] } }));
    await goto(`#/discover/series/${SHOW}`, { selector: '#app .screen .episode-list .episode[data-ep="1x6"]' });
    await settled(page);
    const L = await layout(page);
    assert.deepEqual(L.primaries, ["detail.sources"], "one primary");
    assert.deepEqual(ids(L.lead), ["detail.sources"]);
    assert.equal(L.lead[0].text, "Choose episode");
    assert.deepEqual(ids(L.row), ["detail.offline.choose", "detail.mylist", "detail.trailer", "detail.more"]);
    assert.deepEqual(L.held, ["detail.recommend", "detail.follow", "detail.xray"]);
    assertTwoCalmRows(L, `${width}px`);
    assertIconsNamed(L, `${width}px`);
    // with no room for all the words, Trailer and My List give theirs up (a tooltip names them); the saver keeps its own
    assert.ok(L.row[0].words, "Choose episodes has its words");
    assert.deepEqual([L.row[1].words, L.row[2].words], width === 1440 ? [true, true] : [false, false], "My List's and Trailer's words");
    // the menu lines up with its button: left edges, or — with no room to the right — right edges
    await openMore(page);
    const edges = await page.evaluate(() => {
      const m = document.querySelector(".detail-more-menu").getBoundingClientRect();
      const b = document.querySelector(".detail-actions .detail-more").getBoundingClientRect();
      return { left: m.left - b.left, right: m.right - b.right, inside: m.left >= 8 && m.right <= innerWidth - 8 };
    });
    assert.ok(edges.inside && Math.abs(width === 1440 ? edges.left : edges.right) <= 1, `${width}px: the menu is not lined up with More (${JSON.stringify(edges)})`);
  });
}

// ---------- a phone, and a window that changes size ----------
ui.test("a phone keeps its one strip: every action in it, no More", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 30, 60);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  await page.locator(".detail-actions .btn-xray").waitFor();
  const m = await page.evaluate(() => {
    const root = document.querySelector("#app .detail-actions");
    return {
      kids: [...root.children].map((c) => c.getAttribute("data-ui") || c.className.split(" ")[0]),
      strip: [...root.querySelector(".detail-actions-more").children].map((c) => c.getAttribute("data-ui")),
      more: document.querySelectorAll(".detail-more, .detail-actions-rest, .detail-more-menu").length,
      iconOnly: document.querySelectorAll(".detail-actions [data-icon-only]").length,
    };
  });
  assert.deepEqual(m.kids, ["detail.play", "detail-actions-more"]);
  assert.deepEqual(m.strip, ["detail.restart", "detail.playontv", "detail.offline", "detail.sources", "detail.mylist", "detail.recommend", "detail.xray", "detail.watched"]);
  assert.equal(m.more, 0, "a More button or its holder on a phone");
  assert.equal(m.iconOnly, 0);
});

// (allow: the test film's backdrop is a still the server may not have cut yet
// when a new window size asks for it again — nothing to do with the buttons)
ui.test("a window made narrow and wide again: the strip, then the two rows — the same buttons, no copies", { ...at(1280), allow: [/\/img\/still\//] }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await settled(page);
  const wide = await layout(page);
  const all = () => page.evaluate(() => [...document.querySelectorAll("#app .detail-actions [data-ui]")].map((b) => b.getAttribute("data-ui")).sort());
  const before = await all();
  assert.equal(new Set(before).size, before.length, "an id is on the page twice");

  // (the menu is open when the window changes: it closes)
  await openMore(page);
  await page.setViewportSize({ width: 600, height: 900 });
  await page.locator(".detail-more-menu").waitFor({ state: "detached" });
  await page.waitForFunction(() => !document.querySelector("#app .detail-actions .detail-more"));
  const narrow = await page.evaluate(() => ({
    strip: [...document.querySelector("#app .detail-actions-more").children].map((c) => c.getAttribute("data-ui")),
    seen: [...document.querySelector("#app .detail-actions-more").children].filter((c) => c.getClientRects().length && !c.hidden).length,
    classes: [...document.querySelectorAll("#app .detail-actions-more > *")].every((b) => b.classList.contains("btn") && !b.classList.contains("menu-item") && !b.hasAttribute("data-icon-only")),
  }));
  assert.deepEqual(narrow.strip, ["detail.playontv", "detail.offline", "detail.sources", "detail.mylist", "detail.recommend", "detail.xray", "detail.download.device", "detail.watched"]);
  assert.ok(narrow.classes, "a button kept the menu's or the icon-only look in the strip");
  assert.deepEqual([...(await all()), "detail.more"].sort(), before);

  await page.setViewportSize({ width: 1280, height: 900 });
  await settled(page);
  const back = await layout(page);
  assert.deepEqual([ids(back.lead), ids(back.row), back.held], [ids(wide.lead), ids(wide.row), wide.held]);
  assertTwoCalmRows(back, "wide again");
  assert.deepEqual(await all(), before);
});

ui.test("the classic look: the same two rows and the same menu", at(1280), async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { look: "legacy" }, await api.as(me));
  await api.setProgress(me, lib.film1.id, 30, 60);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.look || "legacy"), "legacy");
  const L = await layout(page);
  assert.deepEqual(L.primaries, ["detail.play"]);
  assert.equal(ids(L.row).pop(), "detail.more");
  assertTwoCalmRows(L, "classic");
  assertIconsNamed(L, "classic");
  const menu = await openMore(page);
  assert.deepEqual(await menu.evaluate((m) => [...m.querySelectorAll(".menu-item")].map((b) => b.getAttribute("data-ui"))), L.held);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
});

ui.run({ concurrency: 2 });
