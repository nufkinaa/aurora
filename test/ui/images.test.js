// Pictures: blur-up placeholders give way to the real poster (none is left
// blurred), and a poster that cannot be loaded becomes the titled tile.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();

// Every poster on the page, as the browser has it.
const posters = (page, scope = "#app") =>
  page.evaluate((scope) => [...document.querySelectorAll(`${scope} img.card-poster`)].map((img) => ({
    src: img.getAttribute("src"),
    loaded: img.complete && img.naturalWidth > 0,
    in: img.classList.contains("img-in"),
    blurup: img.classList.contains("img-blurup"),
    placeholder: img.style.backgroundImage || "",
    filter: getComputedStyle(img).filter,
    opacity: getComputedStyle(img).opacity,
    shown: img.offsetParent !== null, // (a poster the layout hides at this size is not judged)
    cls: img.className,
  })).filter((p) => p.shown), scope);
// "Sharp": no blur left on it (a finished blur-up transition reads blur(0px)).
const blurPx = (filter) => { const m = /blur\(([\d.]+)px\)/.exec(filter || ""); return m ? Number(m[1]) : 0; };
// Every poster has arrived AND finished appearing: loaded, marked in, its
// placeholder taken off (half a second after the picture is in), no blur and
// full opacity once the fade has run. A poster that never gets there is the
// bug this file is for, and shows up as a timeout here.
const settled = async (page, n, where = "the page") => {
  // lazy pictures only load near the viewport: bring each one there first
  await page.waitForFunction((n) => document.querySelectorAll("#app img.card-poster").length >= n, n);
  for (const img of await page.locator("#app img.card-poster").all()) {
    if (await img.isVisible()) await img.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  }
  try {
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll("#app img.card-poster")].filter((i) => i.offsetParent !== null);
      return imgs.every((i) => {
        const cs = getComputedStyle(i);
        const blur = /blur\(([\d.]+)px\)/.exec(cs.filter || "");
        return i.complete && i.naturalWidth > 0 && i.classList.contains("img-in") && !i.style.backgroundImage &&
          (!blur || Number(blur[1]) === 0) && cs.opacity === "1";
      });
    }, null, { timeout: 8000 });
  } catch {
    const stuck = (await posters(page)).filter((p) => p.shown && !(p.loaded && p.in && !p.placeholder && blurPx(p.filter) === 0 && p.opacity === "1"));
    assert.fail(`${where}: ${stuck.length} poster(s) never finished appearing: ${JSON.stringify(stuck)}`);
  }
};
const assertSharp = (list, where, { min = 1 } = {}) => {
  assert.ok(list.length >= min, `${where}: ${list.length} poster(s) on show, expected at least ${min}`);
  for (const p of list) {
    assert.ok(p.loaded && p.in, `${where}: ${p.src} is not in its loaded state`);
    assert.equal(p.placeholder, "", `${where}: ${p.src} still shows its placeholder behind it`);
    assert.equal(blurPx(p.filter), 0, `${where}: ${p.src} is still blurred (${p.filter})`);
    assert.equal(p.opacity, "1", `${where}: ${p.src} is not fully faded in`);
  }
};

ui.test("posters end sharp on Movies, Shows and Home", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const p = await freshProfile();
  await api.post(`/api/profiles/${p.id}/progress`, { itemId: lib.film1.id, position: 20, duration: 60 }, await api.as(p));
  await api.post(`/api/profiles/${p.id}/progress`, { itemId: lib.film2.id, position: 20, duration: 60 }, await api.as(p)); // (two to go on with: the second is a card on Home)
  await signIn(p);
  await goto("#/movies");
  await settled(page, 2, "Movies");
  assertSharp(await posters(page), "Movies");
  await goto("#/shows");
  await settled(page, 1, "Shows");
  assertSharp(await posters(page), "Shows");
  await goto("#/");
  await page.waitForSelector("#app .card img.card-poster");
  await settled(page, 1, "Home");
  assertSharp(await posters(page), "Home");
});

// Asked for its place by itself, each picture had the page laid out again: a brisk scroll through a long
// list was one layout a picture (tools/backend-perf/inuse.js, "movies").
ui.test("pictures that arrive are looked at together, just before the next frame, and all of them appear", async ({ page, goto, signIn, freshProfile }) => {
  await page.addInitScript(() => {
    window.__asked = { inLoad: 0, all: 0 };
    const real = HTMLImageElement.prototype.getBoundingClientRect;
    HTMLImageElement.prototype.getBoundingClientRect = function () {
      window.__asked.all++;
      if (window.event && window.event.type === "load") window.__asked.inLoad++;
      return real.call(this);
    };
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "image") await new Promise((r) => setTimeout(r, 400)); // (later than a cache would answer)
    return route.fallback();
  });
  await signIn(await freshProfile());
  await goto("#/movies");
  await settled(page, 2, "Movies");
  const asked = await page.evaluate(() => window.__asked);
  assert.ok(asked.all > 0, "a picture that took a moment is asked where it is");
  assert.equal(asked.inLoad, 0, `${asked.inLoad} picture(s) had the page laid out for themselves`);
});

ui.test("a poster that cannot be loaded falls back to the tile with the title on it", {
  allow: [/Failed to load resource.*404.*\/img\//],
}, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const cover = lib.film1.cover;
  let asked = 0;
  await page.route(`**${cover}*`, (route) => { asked++; route.fulfill({ status: 404, body: "" }); });

  await goto("#/movies");
  const card = page.locator('.grid .card[aria-label^="Test Film One"]');
  // (one retry after a second and a half, then the tile)
  const tile = card.locator(".card-fallback");
  await tile.waitFor({ timeout: 10000 });
  assert.equal(await tile.textContent(), "Test Film One");
  assert.equal(await card.locator("img.card-poster").count(), 0, "the broken <img> is still in the card");
  assert.ok(asked >= 2, `the poster was asked for ${asked} time(s): a transient failure deserves one retry`);

  // the card still works, and its neighbour is untouched
  await settled(page, 1);
  assertSharp((await posters(page)).filter((p) => !p.src.startsWith(cover)), "the other poster");
  await card.click();
  await page.waitForFunction((id) => location.hash === `#/movie/${id}`, lib.film1.id);
});

ui.run({ concurrency: 2 });
