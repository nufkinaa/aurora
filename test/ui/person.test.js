// The person sheet (public/js/personSheet.js): press an actor or a director —
// in X-Ray on a title page, in X-Ray over a film, in a title page's cast line
// — and their photos and titles open on top of what is there, instead of the
// jump to Search this used to be. A press on a title puts it on My List, a
// second press takes it off, Details is the title's page.
//
// The private instance has no network, so the people are seeded where the
// server keeps them (data/cache/xray.json, person.json, person-titles.json —
// the shapes src/media/xray.js and person.js write): the SERVER answers
// /api/person from its cache, with its real per-profile marks and its real
// kids gate. Only pictures are answered by the browser stub (a 1×1 PNG).
//
//   Nora Chris (tmdb:525), a director:
//     Directed   Test Film One (in the library, all ages) · Test Film Two (in
//                the library, 18+) · Stars Between (not in the library, 6+)
//     Created    Test Show (in the library, 7+)
//     Appears in Unrated Thing (no age rating)
//   Ada Actor (tmdb:600): nobody the server knows — it has no key to ask with.
const assert = require("node:assert/strict");
const { suite, player, assertNoHorizontalOverflow, IDS, PHONE } = require("./helpers");
const { seed, STARS } = require("./support/person-seed");
const { hasAction, pressAction } = require("./title-actions");
const { overlapReport, crowded, LONG_NAME } = require("./support/person-layout");

const ui = suite({ server: { seed: seed() } });

// a 1×1 PNG for every proxied picture (the portraits): the instance cannot fetch them
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const pictures = (page) => page.route("**/img/ext**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));

const sheet = ".person-wrap .person-sheet";
const titleCard = (page, title) => page.locator(`${sheet} .pt:has(.pt-title:text-is("${title}"))`);
const titles = (page) => page.evaluate(() => [...document.querySelectorAll(".person-wrap .person-section")].map((s) => `${s.querySelector("h3").childNodes[0].textContent}: ${[...s.querySelectorAll(".pt-title")].map((t) => t.textContent).join(", ")}`));
const listed = async (api, me) => (await api.get(`/api/profiles/${me.id}/watchlist`, await api.as(me))).items.map((i) => i.imdbId || i.id);
const toastSays = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById("toasts").innerText), re.source);
const openXrayOnFilm = async ({ page, goto, lib }) => {
  await goto(`#/movie/${lib.film1.id}`);
  await pressAction(page, ".btn-xray"); // (behind More on a wide screen)
  await page.locator('.xray-panel .xr-person:has(.xr-name:text-is("Nora Chris"))').first().waitFor();
};
const pressPerson = (page, name, role) =>
  page.locator(`.xray-panel .xr-person:has(.xr-name:text-is("${name}"))${role ? `:has(.xr-role:text-is("${role}"))` : ""}`).first().click();

ui.test("X-Ray → press a person → their sheet, titles by department; press a title → on My List; press again → off; Escape closes the sheet, then X-Ray", async (h) => {
  const { page, signIn, freshProfile, api, lib } = h;
  const me = await freshProfile();
  await signIn(me);
  await pictures(page);
  await openXrayOnFilm(h);
  const hashBefore = await page.evaluate(() => location.hash);

  await pressPerson(page, "Nora Chris", "Director");
  await page.locator(`${sheet} .person-section`).first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hashBefore, "a press on a person no longer jumps to Search");
  assert.equal(await page.locator(`${sheet} .person-name`).textContent(), "Nora Chris");
  assert.match(await page.locator(`${sheet} .person-sub`).textContent(), /Director · born 1970/);
  assert.equal(await page.locator(sheet).getAttribute("aria-modal"), "true");
  // what the household can play leads its group; the director's own department leads the sheet
  assert.deepEqual(await titles(page), [
    "Directed: Test Film One, Test Film Two, Stars Between",
    "Created: Test Show",
    "Appears in: Unrated Thing",
  ]);
  assert.equal(await titleCard(page, "Test Film One").locator(".pt-flag").textContent(), "In library");
  assert.equal(await titleCard(page, "Stars Between").locator(".pt-flag").isVisible(), false);
  assert.match(await titleCard(page, "Stars Between").locator(".pt-sub").textContent(), /2014 · Director · Writer/);
  assert.match(await page.locator(`${sheet} .person-how`).textContent(), /Press a title to put it on My List — press again to take it off/);
  assert.match(await page.locator(`${sheet} .person-bio`).textContent(), /filmmaker/);
  // the IMDb reference: the photos are not IMDb's, the page is one link away
  assert.equal(await page.locator(`${sheet} .person-imdb`).getAttribute("href"), "https://www.imdb.com/name/nm0634240/");
  assert.equal(await page.locator(`${sheet} .person-photo`).count(), 3);

  // a press adds…
  const stars = titleCard(page, "Stars Between");
  const card = stars.locator(".pt-card");
  assert.equal(await card.getAttribute("aria-pressed"), "false");
  assert.match(await card.getAttribute("aria-label"), /Press to add it to My List/);
  await card.click();
  await page.waitForFunction(() => document.querySelector('.person-wrap .pt.listed .pt-title')?.textContent === "Stars Between");
  assert.equal(await card.getAttribute("aria-pressed"), "true");
  await toastSays(page, /Stars Between: Added to My List/);
  assert.equal(await page.locator('#toasts .toast-act:text-is("Undo")').count(), 1, "the toast carries Undo");
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), [STARS]);
  // …it is a real My List entry, with what the list's filters need
  const entry = (await api.get(`/api/profiles/${me.id}/watchlist`, await api.as(me))).items[0];
  assert.deepEqual({ title: entry.title, type: entry.type, year: entry.year, genres: entry.genres }, { title: "Stars Between", type: "movie", year: 2014, genres: ["Sci-Fi", "Adventure"] });

  // …a second press takes it off again
  await card.click();
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.listed"));
  await toastSays(page, /Stars Between: removed from My List/);
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), []);

  // the keyboard: Enter on a focused card is the same press
  await card.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), [STARS]);
  // Tab never leaves the sheet
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => !!document.activeElement.closest(".person-wrap")), true, "Tab left the sheet");
  }

  // Escape: the sheet goes, X-Ray stays, focus is back on the person pressed
  await page.keyboard.press("Escape");
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.locator(".xray-panel").count(), 1, "X-Ray closed with the sheet");
  assert.equal(await page.evaluate(() => document.activeElement.querySelector(".xr-name")?.textContent), "Nora Chris");
  assert.equal(await page.evaluate(() => location.hash), hashBefore);
  // Escape again: X-Ray, and still the same page
  await page.keyboard.press("Escape");
  await page.locator(".xray-panel").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => location.hash), hashBefore);
  // the sheet's history entry is gone: one Back leaves the title page
  await page.waitForTimeout(150);
  await page.goBack();
  await page.waitForFunction((b) => location.hash !== b, hashBefore);
});

ui.test("an add only adds (no 'downloading', even if an older server says so), and Undo takes the title off the list again", async (h) => {
  const { page, signIn, freshProfile, api } = h;
  const me = await freshProfile();
  await signIn(me);
  // (an older server answered an add with what it started fetching; the
  // sheet no longer says anything about downloads — My List downloads are gone)
  await page.route("**/api/profiles/*/watchlist", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    if (JSON.parse(route.request().postData() || "{}").add) body.download = { queued: true, what: "film" };
    await route.fulfill({ json: body });
  });
  await openXrayOnFilm(h);
  await pressPerson(page, "Nora Chris", "Director");
  const stars = titleCard(page, "Stars Between");
  await stars.locator(".pt-card").click();
  await toastSays(page, /Stars Between: Added to My List(?! —)/);
  await page.waitForSelector(".person-wrap .pt.listed");
  assert.notEqual(await stars.locator(".pt-flag").innerText().catch(() => ""), "Downloading");
  assert.doesNotMatch(await stars.locator(".pt-card").getAttribute("aria-label"), /downloading/);
  assert.match(await stars.locator(".pt-card").getAttribute("aria-label"), /On My List: press to take it off/);
  assert.deepEqual(await listed(api, me), [STARS]);

  await page.locator('#toasts .toast-act:text-is("Undo")').click();
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), []);
});

ui.test("the title page's own My List button follows a press made in the sheet", async (h) => {
  const { page, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await openXrayOnFilm(h);
  const mine = page.locator(".detail-actions button:has(span:text-is('My List'))");
  const mineOn = page.locator(".detail-actions button:has(span:text-is('In My List'))");
  await mine.waitFor();
  await pressPerson(page, "Nora Chris", "Director");
  await titleCard(page, "Test Film One").locator(".pt-card").click();
  await mineOn.waitFor();
  await titleCard(page, "Test Film One").locator(".pt-card").click();
  await mine.waitFor();
});

ui.test("Details opens the title's page (button, the I key, a right-click) — and Back from it returns to where the sheet was opened", async (h) => {
  const { page, signIn, freshProfile, api, lib } = h;
  const me = await freshProfile();
  await signIn(me);
  // (the catalogue page of a title that is not in the library needs its
  // metadata, which this instance cannot fetch — without it that page gives
  // up and goes back by itself; a minimal answer lets it stand)
  await page.route(`**/api/discover/meta/movie/${STARS}`, (route) => route.fulfill({ json: { imdbId: STARS, type: "movie", title: "Stars Between", year: 2014, synopsis: "A film.", genres: ["Sci-Fi"] } }));
  await openXrayOnFilm(h);
  const from = `#/movie/${lib.film1.id}`;
  const there = (hash) => page.waitForFunction((x) => location.hash === x, hash);
  const backToSheet = async () => {
    await page.goBack();
    await there(from);
    // (the page being left can still be in the document while it fades: the newest one)
    await hasAction(page, ".btn-xray");
    await page.locator(".person-wrap").waitFor({ state: "detached" }); // (it fades for a fifth of a second)
    if (!(await page.locator(".xray-panel").count())) await pressAction(page, ".btn-xray");
    await pressPerson(page, "Nora Chris", "Director");
    await page.locator(`${sheet} .person-section`).first().waitFor();
  };

  await pressPerson(page, "Nora Chris", "Director");
  // a title that is not in the library: its catalogue page
  await titleCard(page, "Stars Between").locator(".pt-more").click();
  await there(`#/discover/movie/${STARS}`);
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector("#app .screen .detail-title")?.textContent === "Stars Between");
  await backToSheet();
  // a title in the library: its library page — by the keyboard
  await titleCard(page, "Test Show").locator(".pt-card").focus();
  await page.keyboard.press("i");
  await there(`#/show/${lib.show.id}`);
  await backToSheet();
  // …and a right-click (a hold, on a touch screen) is Details too, never an add
  await titleCard(page, "Test Film Two").locator(".pt-card").click({ button: "right" });
  await there(`#/movie/${lib.film2.id}`);
  assert.deepEqual(await listed(api, me), [], "opening a title's page must not put it on the list");
});

ui.test("a photo enlarges inside the sheet; arrows step through; Escape closes the photo, then the sheet", async (h) => {
  const { page, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await pictures(page);
  await openXrayOnFilm(h);
  await pressPerson(page, "Nora Chris", "Director");
  // no layout shift: the strip is as tall with its placeholders as with its photos
  const strip = page.locator(`${sheet} .person-photos`);
  await page.locator(`${sheet} .person-photo.in`).first().waitFor();
  const height = (await strip.boundingBox()).height;
  assert.ok(height > 100, `the photo strip is ${height}px tall`);
  // (the large photo comes in ON TOP of the small one: a slide is never without a picture — watched from here on)
  await page.evaluate(() => {
    const w = (window.__slides = { least: Infinity, most: 0 });
    new MutationObserver(() => {
      for (const s of document.querySelectorAll(".person-viewer-slide")) {
        const n = s.querySelectorAll("img").length;
        w.least = Math.min(w.least, n);
        w.most = Math.max(w.most, n);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator(`${sheet} .person-photo`).nth(0).click();
  const viewer = page.locator(`${sheet} .person-viewer`);
  await viewer.waitFor();
  assert.equal(await viewer.locator(".person-viewer-count").textContent(), "1 / 3");
  // (the first photo's sharp picture is asked for on the viewer's first frame: an arrow pressed before that frame moves
  // on without it, and it is asked for when the person comes back to that photo — here all three are waited for below)
  await page.waitForFunction(() => { const i = document.querySelector(".person-viewer-slide img"); return i && !i.dataset.full; });
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".person-viewer-count")?.textContent === "2 / 3");
  await viewer.locator(".person-viewer-nav.next").click();
  await page.waitForFunction(() => document.querySelector(".person-viewer-count")?.textContent === "3 / 3");
  assert.equal(await viewer.locator(".person-viewer-nav.next").isDisabled(), true);
  // the sharp picture is asked for through the server's image proxy, sized
  await page.waitForFunction(() => [...document.querySelectorAll(".person-viewer-slide img")].some((i) => /^\/img\/ext\?u=.*original.*&w=960$/.test(i.getAttribute("src"))));
  // …and it arrives over the small one, which goes only afterwards: never an empty slide, and nothing of the arrival is left
  await page.waitForFunction(() => {
    const large = [...document.querySelectorAll(".person-viewer-slide img")].filter((i) => /&w=960$/.test(i.getAttribute("src")));
    return large.length === 3 && [...document.querySelectorAll(".person-viewer-slide")].every((s) => s.querySelectorAll("img").length === 1) && !document.querySelector(".person-viewer-up");
  }, null, { timeout: 15000 });
  const slides = await page.evaluate(() => ({ ...window.__slides, inline: [...document.querySelectorAll(".person-viewer-slide img")].map((i) => i.style.opacity) }));
  assert.equal(slides.least, 1, "a photo was taken away before its larger one was there");
  assert.equal(slides.most, 2, "the larger photo did not come in over the small one");
  assert.deepEqual(slides.inline, ["", "", ""]);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });
  assert.equal(await page.locator(sheet).count(), 1, "Escape on the photo closed the whole sheet");
  await page.keyboard.press("Escape");
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.locator(".xray-panel").count(), 1);
});

ui.test("a title page's cast line: each name opens that person's sheet (the director too), found by name through the title", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  // (the instance has no catalogue: the page's metadata — where the cast line
  // comes from — is answered here; the person is the server's own answer)
  await page.route("**/api/discover/meta/**", (route) => route.fulfill({ json: {
    imdbId: IDS.film1, type: "movie", title: "Test Film One", year: 2020, synopsis: "A test.", cast: ["Ada Actor", "Nora Chris"], director: "Nora Chris", genres: ["Drama"],
  } }));
  const hash = `#/movie/${lib.film1.id}`;
  await goto(hash);
  const line = page.locator(".detail-cast");
  await line.waitFor();
  assert.match(await line.textContent(), /Cast Ada Actor · Nora Chris/);
  assert.match(await line.textContent(), /Director Nora Chris/);
  assert.doesNotMatch(await page.textContent(".detail-meta"), /Dir\./, "the director is in the cast line now, once");
  await line.locator('.cast-group:has(.cast-label:text-is("Director ")) .cast-name').click();
  await page.locator(`${sheet} .person-section`).first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hash);
  assert.equal(await page.locator(`${sheet} .person-name`).textContent(), "Nora Chris");
  assert.equal((await titles(page))[0], "Directed: Test Film One, Test Film Two, Stars Between");
  await page.locator(`${sheet} .person-close`).click();
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("cast-name")), true, "focus returns to the name pressed");
});

ui.test("someone the server cannot look up: the sheet says so and offers the old way (Search), instead of a spinner", { allow: [/Failed to load resource.*\/api\/person\//] }, async (h) => {
  const { page, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await openXrayOnFilm(h);
  await pressPerson(page, "Ada Actor");
  const empty = page.locator(`${sheet} .xr-empty`);
  await empty.waitFor();
  assert.match(await empty.textContent(), /can't look people up yet/);
  assert.equal(await page.locator(`${sheet} .skeleton`).count(), 0, "a placeholder was left behind");
  await empty.locator('button:has-text("Search for Ada Actor")').click();
  await page.waitForFunction(() => location.hash === "#/search" || location.hash.startsWith("#/search/"));
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.inputValue('.screen input[type="search"], .screen input[type="text"]'), "Ada Actor");
});

ui.test("phone: the sheet rises over X-Ray's own sheet, fits the screen, and the Back gesture closes the top layer only", { viewport: PHONE }, async (h) => {
  const { page, goto, signIn, freshProfile, api, lib } = h;
  const me = await freshProfile();
  await signIn(me);
  await pictures(page);
  const hash = `#/movie/${lib.film1.id}`;
  await goto(hash);
  await page.locator(".detail-actions .btn-xray").last().click();
  await page.locator(".xray-sheet-page.in").waitFor();
  await page.locator('.xray-sheet-page .xr-person:has(.xr-name:text-is("Nora Chris"))').first().tap();
  await page.locator(`${sheet} .person-section`).first().waitFor();
  await page.waitForFunction(() => document.querySelector(".person-wrap .person-sheet").getAnimations().every((a) => a.playState === "finished")); // risen
  await assertNoHorizontalOverflow(page, "the person sheet on a phone");
  // a bottom sheet: full width, flush with the foot of the screen, over X-Ray
  const box = await page.locator(sheet).boundingBox();
  assert.equal(Math.round(box.width), PHONE.width);
  assert.ok(Math.abs(box.y + box.height - PHONE.height) <= 1, `the sheet ends at ${box.y + box.height}, the screen at ${PHONE.height}`);
  assert.ok(box.y >= 40, "the sheet leaves the top of the screen clear");
  assert.equal(await page.evaluate(() => {
    const r = document.querySelector(".person-wrap .person-close").getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).classList.contains("person-close");
  }), true, "X-Ray's sheet is drawn over the person sheet");
  // three posters a row, each wide enough to read
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector(".person-wrap .person-grid")).gridTemplateColumns.split(" ").length);
  assert.equal(cols, 3);
  // the sheet scrolls by itself; the page under it does not move
  const y0 = await page.evaluate(() => window.scrollY + document.body.scrollTop);
  await page.locator(`${sheet} .person-body`).evaluate((b) => { b.scrollTop = 400; });
  assert.ok(await page.locator(`${sheet} .person-body`).evaluate((b) => b.scrollTop) > 0, "the sheet's own list scrolls");
  assert.equal(await page.evaluate(() => window.scrollY + document.body.scrollTop), y0);
  assert.match(await page.locator(`${sheet} .person-how`).textContent(), /Hold one, or tap Details, for its page/);

  // a tap adds, a tap removes
  const card = titleCard(page, "Stars Between").locator(".pt-card");
  await card.tap();
  await page.waitForFunction(() => !!document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), [STARS]);
  await card.tap();
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));

  // an enlarged photo, then Back three times: the photo, the sheet, and only then the page
  await page.locator(`${sheet} .person-photo`).first().tap();
  await page.locator(`${sheet} .person-viewer`).waitFor();
  await page.goBack();
  await page.locator(`${sheet} .person-viewer`).waitFor({ state: "detached" });
  assert.equal(await page.locator(sheet).count(), 1);
  await page.goBack();
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.locator(".xray-sheet-page").count(), 1, "Back closed X-Ray together with the person sheet");
  assert.equal(await page.evaluate(() => location.hash), hash);
});

ui.test("over a film: the sheet opens on top of X-Ray, the film stays paused under it, Escape peels one layer at a time and the film resumes", async (h) => {
  const { page, srv, signIn, freshProfile, api, lib } = h;
  const me = await freshProfile();
  await signIn(me);
  await player.open(page, srv, lib.film1.id);
  await player.press(page, "X-Ray");
  await page.locator('.player .xray-sheet .xr-person:has(.xr-name:text-is("Nora Chris"))').first().waitFor();
  assert.equal((await player.state(page)).paused, true, "X-Ray pauses the film");
  const hash = await page.evaluate(() => location.hash);

  await page.locator('.player .xray-sheet .xr-person:has(.xr-name:text-is("Nora Chris"))').first().click();
  await page.locator(`${sheet} .person-section`).first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hash, "the press left the player");
  assert.equal((await player.state(page)).paused, true);
  assert.equal(await page.locator(`${sheet} .person-imdb`).count(), 0, "nothing links out of the app over a film");
  assert.equal(await titleCard(page, "Stars Between").locator(".pt-more").getAttribute("title"), "Open its page (leaves the film)");
  await assertNoOverlap(page, "over a film"); // (the layout checks, below)
  // the sheet is the top layer: its close button is what a click there reaches
  assert.equal(await page.evaluate(() => {
    const r = document.querySelector(".person-wrap .person-close").getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).classList.contains("person-close");
  }), true);

  await titleCard(page, "Stars Between").locator(".pt-card").click();
  await page.waitForFunction(() => !!document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));
  assert.deepEqual(await listed(api, me), [STARS]);
  assert.equal((await player.state(page)).paused, true, "adding a title must not touch the film");

  await page.keyboard.press("Escape");
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.locator(".player .xray-sheet").count(), 1, "Escape closed X-Ray together with the sheet");
  assert.equal((await player.state(page)).paused, true, "the film resumed while X-Ray is still open");
  assert.equal(await page.evaluate(() => location.hash), hash);
  await page.keyboard.press("Escape");
  await page.locator(".player .xray-sheet").waitFor({ state: "detached" });
  await player.playing(page, { id: lib.film1.id });
});

ui.test("over a FULLSCREEN film the sheet is inside the fullscreen element (visible), and says what a press did inside itself", async (h) => {
  const { page, srv, signIn, freshProfile, lib, t } = h;
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await player.press(page, "Fullscreen");
  const full = await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 4000 }).then(() => true, () => false);
  if (!full) return t.skip("this browser refused element fullscreen");
  await player.press(page, "X-Ray");
  await page.locator('.player .xray-sheet .xr-person:has(.xr-name:text-is("Nora Chris"))').first().click();
  await page.locator(`${sheet} .person-section`).first().waitFor();
  assert.equal(await page.evaluate(() => !!document.fullscreenElement && document.fullscreenElement.contains(document.querySelector(".person-wrap"))), true,
    "an overlay outside the fullscreen element is not drawn");
  assert.equal(await page.locator(sheet).isVisible(), true);
  // toasts live outside the fullscreen element: the sheet says it itself
  await titleCard(page, "Stars Between").locator(".pt-card").click();
  await page.waitForFunction(() => /Stars Between: Added to My List/.test(document.querySelector(".person-wrap .person-status.on")?.textContent || ""));
  await page.locator('.person-status .toast-act:text-is("Undo")').click();
  await page.waitForFunction(() => !document.querySelector(".person-wrap .pt.listed") && !document.querySelector(".person-wrap .pt.busy"));
  await page.keyboard.press("Escape");
  await page.locator(".person-wrap").waitFor({ state: "detached" });
  assert.equal(await page.locator(".player .xray-sheet").count(), 1);
});

// ---------- the layout: nothing on top of anything (elia, 2026-10-17: "on
// actor/director popup the elements [are] over each other") ----------
// support/person-layout.js says what is checked: the header's parts, the
// photos, the biography, the titles (poster, words, Details, the + mark, the
// flag and the watch bar) and the enlarged photo do not overlap, and nothing
// spills out of the sheet. One window, resized through every width the sheet
// has a layout for; at each, the top of the list and its end.
const SIZES = [
  { width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 1280, height: 720 },
  { width: 820, height: 1180 }, // iPad portrait
  { width: 932, height: 430 }, { width: 844, height: 390 }, // a phone on its side
  { width: 430, height: 932 }, { width: 390, height: 844 }, { width: 360, height: 780 },
];
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector(".person-wrap .person-sheet");
  // (the placeholders' shimmer runs for ever: only the animations that end count)
  return !!s && s.getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity);
});
const assertNoOverlap = async (page, where) => {
  await page.mouse.move(0, 0);
  await settled(page);
  const problems = await page.evaluate(overlapReport);
  assert.deepEqual(problems, [], `${where}:\n  ${problems.join("\n  ")}`);
};
const sweepSizes = async (page, look) => {
  const body = page.locator(`${sheet} .person-body`);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await body.evaluate((b) => { b.scrollTop = 0; });
    await assertNoOverlap(page, `${look} ${size.width}x${size.height}, top`);
    await body.evaluate((b) => { b.scrollTop = b.scrollHeight; });
    await assertNoOverlap(page, `${look} ${size.width}x${size.height}, end of the list`);
  }
};
// the server's own answer for Nora Chris, made as crowded as a person gets
const crowdedPerson = (page) => page.route("**/api/person/**", async (route) => {
  const res = await route.fetch();
  await route.fulfill({ json: crowded(await res.json()) });
});

for (const look of ["glass", "legacy"]) {
  ui.test(`layout (${look} look): a long name, twenty photos, sixty long titles without posters — nothing overlaps and nothing leaves the sheet, from 1920 wide down to 360, and on a phone on its side`, async (h) => {
    const { page, signIn, freshProfile, api } = h;
    const me = await freshProfile();
    if (look === "legacy") await api.ok("PUT", `/api/profiles/${me.id}`, { look: "legacy" }, await api.as(me));
    await signIn(me);
    await pictures(page);
    await crowdedPerson(page);
    await openXrayOnFilm(h);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.look || "legacy"), look);
    await pressPerson(page, "Nora Chris", "Director");
    await page.locator(`${sheet} .person-section`).first().waitFor();
    assert.equal(await page.locator(`${sheet} .person-name`).textContent(), LONG_NAME);
    assert.equal(await page.locator(`${sheet} .person-photo`).count(), 20);
    assert.equal(await page.locator(`${sheet} .pt`).count(), 60);
    // (a part-watched card has its watch bar: the flag must stand clear of it)
    assert.ok(await page.locator(`${sheet} .pt-card.pt-progress .card-progress`).count() > 0);
    // no posters: the titled tiles stand in (after the picture and its backup failed)
    await page.waitForFunction(() => document.querySelectorAll(".person-wrap .pt-card .card-fallback").length >= 6);
    await sweepSizes(page, look);
    // the enlarged photo: on a phone, on its side, and on a desktop
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(size);
      await page.locator(`${sheet} .person-body`).evaluate((b) => { b.scrollTop = 0; });
      await page.locator(`${sheet} .person-photo`).nth(1).click();
      await page.locator(`${sheet} .person-viewer`).waitFor();
      await page.waitForFunction(() => document.querySelector(".person-viewer-count")?.textContent === "2 / 20");
      await page.waitForTimeout(450); // (the strip glides to the photo)
      await assertNoOverlap(page, `${look} enlarged photo at ${size.width}x${size.height}`);
      await page.keyboard.press("Escape");
      await page.locator(`${sheet} .person-viewer`).waitFor({ state: "detached" });
    }
  });
}

ui.test("layout on a phone: the placeholders while the person loads sit side by side, and the titles that replace them too; no photo and one photo leave no hole", { viewport: { width: 360, height: 780 } }, async (h) => {
  const { page, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await pictures(page);
  let release;
  const held = new Promise((r) => { release = r; });
  let shape = (d) => d;
  await page.route("**/api/person/**", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await held;
    await route.fulfill({ json: shape(body) });
  });
  await page.goto(`${h.srv.url}/#/movie/${h.lib.film1.id}`, { waitUntil: "domcontentloaded" });
  await page.locator(".detail-actions .btn-xray").last().click();
  await page.locator(".xray-sheet-page.in").waitFor();
  await page.locator('.xray-sheet-page .xr-person:has(.xr-name:text-is("Nora Chris"))').first().tap();
  // still loading: the skeleton
  await page.locator(`${sheet} .person-titles .skeleton`).first().waitFor();
  await assertNoOverlap(page, "the placeholders");
  release();
  await page.locator(`${sheet} .person-section`).first().waitFor();
  await assertNoOverlap(page, "the titles in place of the placeholders");
  // the same person with no photo, then with one: the strip folds away / holds one
  for (const [label, fn, count] of [["no photo", (d) => ({ ...d, photos: [] }), 0], ["one photo", (d) => ({ ...d, photos: d.photos.slice(0, 1) }), 1]]) {
    shape = fn;
    await page.locator(`${sheet} .person-close`).tap();
    await page.locator(".person-wrap").waitFor({ state: "detached" });
    await page.locator('.xray-sheet-page .xr-person:has(.xr-name:text-is("Nora Chris"))').first().tap();
    await page.locator(`${sheet} .person-section`).first().waitFor();
    assert.equal(await page.locator(`${sheet} .person-photo`).count(), count, label);
    await assertNoOverlap(page, label);
  }
});

// LAST, and the file runs one test at a time: making a kids profile changes
// the household for everyone (see kids.test.js).
ui.test("a kids profile sees only the titles within its age — unrated ones hidden too — and no biography", async (h) => {
  const { page, signIn, api, t } = h;
  const status = await api.call("GET", "/api/kids/status");
  if (!(status.status === 200 && Array.isArray(status.body.ages))) return t.skip("this server has no kids profiles");
  const kid = await api.createProfile("Kiddo", { open: true });
  await api.adminPost(`/api/admin/profiles/${kid.id}/kids`, { kids: { maxAge: 7 } });
  kid.kids = { maxAge: 7 };
  await signIn(kid);
  await openXrayOnFilm(h);
  await pressPerson(page, "Nora Chris", "Director");
  await page.locator(`${sheet} .person-section`).first().waitFor();
  // Test Film Two (18+) and the unrated one are not there; 0, 6 and 7 are
  assert.deepEqual(await titles(page), ["Directed: Test Film One, Stars Between", "Created: Test Show"]);
  assert.equal(await page.locator(`${sheet} .person-bio`).isVisible(), false);
  // …and that is the server's doing, not the page's
  const direct = await api.get(`/api/person/tmdb:525?profile=${kid.id}`);
  assert.deepEqual(direct.credits.map((c) => c.title).sort(), ["Stars Between", "Test Film One", "Test Show"]);
  assert.equal(direct.bio, null);
  assert.equal(direct.kids, true);
  const grownUp = await api.get("/api/person/tmdb:525");
  assert.equal(grownUp.credits.length, 5);
});

ui.run({ concurrency: 1 });
