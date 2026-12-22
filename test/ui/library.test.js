// Library and search: the Movies / Shows grids, their filters, finding a
// title and opening it, My List.
const assert = require("node:assert/strict");
const { suite, waitForScreen } = require("./helpers");

const ui = suite();

const card = (title) => `.grid .card[aria-label^="${title}"]`;
// The newest toast says exactly this (its words, without the icon); null: no toast is up.
const lastToastIs = (page, text) => page.waitForFunction((t) => {
  const all = [...document.querySelectorAll("#toasts .toast")];
  if (t === null) return all.length === 0;
  const last = all[all.length - 1];
  return !!last && last.children[1].textContent === t;
}, text, { timeout: 15000 });
const titles = (page, scope = "#app .screen > .grid") =>
  page.evaluate((sel) => [...document.querySelectorAll(`${sel} .card`)].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]), scope);
const gridIs = (page, want) =>
  page.waitForFunction((w) => {
    const got = [...document.querySelectorAll("#app .screen > .grid .card")].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]);
    return JSON.stringify(got) === JSON.stringify(w);
  }, want);

ui.test("Movies and Shows list the library's titles", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  assert.match(await page.textContent(".browse-head .count"), /^2 downloaded/);

  await page.click('#nav a[data-route="#/shows"]');
  await page.waitForFunction(() => location.hash === "#/shows");
  await gridIs(page, ["Test Show"]);
  assert.match(await page.textContent(".browse-head .count"), /^1 downloaded/);
});

ui.test("Unwatched hides what has been watched, and comes off again", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 59, 60); // seen to the end
  await signIn(me);
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);

  const chip = page.locator('.filter-bar .chip:has-text("Unwatched")');
  await chip.click();
  await gridIs(page, ["Test Film Two"]);
  assert.ok(await chip.evaluate((c) => c.classList.contains("on")), "the chip shows it is on");

  await chip.click();
  await gridIs(page, ["Test Film One", "Test Film Two"]);
});

ui.test("the category pills change the grid: Downloaded is the library, a catalogue shelf is empty offline, All brings it back", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  const pill = (name) => page.locator(`.cat-row .cat-pill:text-is("${name}")`);

  await pill("Downloaded").click();
  await page.waitForFunction(() => document.querySelector(".cat-row .cat-pill.on").textContent === "Downloaded");
  await gridIs(page, ["Test Film One", "Test Film Two"]);

  // "Top rated" is a catalogue shelf: it needs the outside world. With none
  // in reach it must come up empty (or say so), never throw or spin forever.
  await pill("Top rated").click();
  await page.waitForFunction(() => document.querySelector(".cat-row .cat-pill.on").textContent === "Top rated");
  await page.waitForFunction(() => !document.querySelector("#app .screen > .grid .skeleton, #app .screen > .grid .grid-skel"));

  await pill("All").click();
  await gridIs(page, ["Test Film One", "Test Film Two"]);
});

ui.test("the box above the grid narrows it as you type", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await gridIs(page, ["Test Film One", "Test Film Two"]);
  const box = page.locator('.screen input[aria-label="Search Movies"]');
  await box.fill("film two");
  await gridIs(page, ["Test Film Two"]);
  await page.click('.screen .search-clear');
  await gridIs(page, ["Test Film One", "Test Film Two"]);
});

ui.test("Search finds a title, and opening the result lands on its page", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const box = page.locator('.screen input[type="search"]');
  await box.fill("Test Film One");
  await page.waitForSelector(`#app .screen > ${card("Test Film One")}`);
  assert.deepEqual((await titles(page)).filter((t) => t.startsWith("Test")), ["Test Film One"]);

  await page.click(`#app .screen > ${card("Test Film One")}`);
  await page.waitForFunction((id) => location.hash === `#/movie/${id}`, lib.film1.id);
  await waitForScreen(page);
  await page.waitForFunction(() => /Test Film One/.test(document.title));
});

ui.test("Search finds a show by part of its name; nonsense finds nothing and says so", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const box = page.locator('.screen input[type="search"]');
  await box.fill("test sho");
  await page.waitForSelector(`#app .screen > ${card("Test Show")}`);
  await page.click(`#app .screen > ${card("Test Show")}`);
  await page.waitForFunction((id) => location.hash === `#/show/${id}`, lib.show.id);
  await page.waitForSelector("[data-ep]");

  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/search");
  await page.locator('.screen input[type="search"]').fill("zzqqxxyy");
  // (this instance is offline: the catalogue cannot be asked, and the screen
  // says that rather than "No results" — search-net.test.js has both)
  await page.waitForFunction(() => !document.querySelector("#app .screen > .grid .card") && /zzqqxxyy|Nothing|No |Couldn't reach the catalogue/i.test(document.querySelector("#app .screen").innerText), null, { timeout: 20000 });
});

ui.test("My List sorts and filters what is in it", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  const headers = await api.as(me);
  // listed in this order, so "Recently listed" shows the show first
  for (const id of [lib.film2.id, lib.film1.id, lib.show.id]) {
    await api.post(`/api/profiles/${me.id}/watchlist`, { itemId: id, add: true }, headers);
  }
  await signIn(me);
  await goto("#/list");
  await gridIs(page, ["Test Show", "Test Film One", "Test Film Two"]);

  await page.click('.filter-bar .picker-btn:has-text("Sort")');
  await page.click('.dropdown .dropdown-item:text-is("A – Z")');
  await gridIs(page, ["Test Film One", "Test Film Two", "Test Show"]);

  await page.click('.filter-bar .chip:text-is("Series")');
  await gridIs(page, ["Test Show"]);
  await page.click('.filter-bar .chip:text-is("Series")');
  await gridIs(page, ["Test Film One", "Test Film Two", "Test Show"]);
});

ui.run({ concurrency: 4 });
