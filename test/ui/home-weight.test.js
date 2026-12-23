// What Home's first and next visit weigh (a phone on a thin line comes first). Everything that
// reaches the browser is counted, also what its service worker fetches, until nothing more comes. The limits stand
// a little above what it weighs: who makes it heavier sees it here.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const { weigh } = require("./support/weigh");

const ui = suite();
const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const COMPUTER = { viewport: { width: 1440, height: 900 } };

// Five suggestions, a row of what is being watched, and a long page of posters under it.
const home = (lib) => {
  const film = (id, i, more) => ({ id: `${id}-${i}`, imdbId: `tt77${id.length}00${10 + i}`, type: "movie", source: "stream", title: `${id} ${i}`, year: 2001 + i, rating: 8.1, genres: ["Drama"], cover: `https://images.metahub.space/poster/small/tt77${id.length}00${10 + i}/img`, ...more });
  const place = { progress: { position: 600, duration: 6000, updatedAt: 5 } };
  const watching = [lib.film1, lib.film2].map((x, i) => ({ ...film("Watching", i), id: x.id, title: x.title, source: "downloaded", ...place }));
  return {
    hero: Array.from({ length: 5 }, (_, i) => film("Suggested", i)),
    rows: [{ id: "continue", title: "Continue Watching", live: true, items: [...watching, ...[2, 3, 4].map((i) => film("Watching", i, place))] },
      ...["a", "bb", "ccc", "dddd", "eeeee", "ffffff", "ggggggg", "hhhhhhhh", "iiiiiiiii", "jjjjjjjjjj"].map((id) => ({ id, title: `Shelf ${id}`, items: Array.from({ length: 20 }, (_, i) => film(id, i)) }))],
  };
};
const large = (files) => files.filter((f) => /background/.test(f.url) && Number(new URL(f.url, "http://x").searchParams.get("w")) >= 960).map((f) => /tt\d+/.exec(decodeURIComponent(f.url))[0]).sort();
const heavy = (files) => [...files].sort((a, b) => b.kb - a.kb).slice(0, 12).map((f) => `${f.kb.toFixed(1)} ${decodeURIComponent(f.url).slice(0, 110)}`).join("\n");

for (const [name, device, first, next] of [["a phone", PHONE, 1700, 180], ["a computer", COMPUTER, 1900, 130]]) {
  ui.test(`${name}: what Home's first visit and the next one weigh, and nothing comes twice`, { timeout: 180000 }, async ({ srv, freshProfile, t }) => {
    const me = await freshProfile();
    const body = home(srv.lib);
    const about = body.hero.map((x) => [`/api/discover/meta/movie/${x.imdbId}`, () => ({ imdbId: x.imdbId, type: "movie", title: x.title, year: x.year, genres: x.genres, synopsis: "A film.", cast: [], trailers: [] })]);
    const scale = await weigh(srv, { "/api/home": () => body, ...Object.fromEntries(about) });
    // (standing still: the large picture does not go on by itself, which is another picture every ten seconds)
    const context = await ui.browser.newContext({ ...device, reducedMotion: "reduce", serviceWorkers: "allow" });
    try {
      // (no `route` here: with one the browser keeps nothing in its cache, and everything comes twice)
      const outside = new Set();
      context.on("request", (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(scale.url)) outside.add(new URL(r.url()).host); });
      await context.addInitScript((id) => { try { localStorage.setItem("aurora-profile", id); localStorage.setItem("aurora-kbd-hint", "1"); localStorage.setItem("aurora.wrappedPromo.hidden.all", "1"); } catch {} }, me.id);
      const visit = async () => {
        const page = await context.newPage();
        await page.goto(`${scale.url}/#/`, { timeout: 60000 });
        await page.waitForSelector("#app .home .hero-img.in", { timeout: 60000 });
        const what = await scale.rest();
        return { page, ...what, on: await page.locator(".hero-name").getAttribute("aria-label") };
      };
      const one = await visit();
      t.diagnostic(`first visit ${one.kb} KB, ${one.files.length} files\n${heavy(one.files)}`);
      assert.ok(one.kb <= first, `the first visit weighs ${one.kb} KB, no more than ${first} allowed:\n${heavy(one.files)}`);
      const twice = one.files.filter((f, i) => f.status === 200 && f.kb > 2 && one.files.findIndex((x) => x.url.split("?v=")[0] === f.url.split("?v=")[0]) !== i);
      assert.deepEqual(twice.map((f) => f.url), [], "nothing comes twice");
      assert.deepEqual(large(one.files), [body.hero[0], body.rows[0].items[0], body.hero[1]].map((x) => x.imdbId).sort(), "the large pictures: the suggestion, the film one press away, and the suggestion after this one");

      // the next one stands there with the picture that has come, and so does its own page
      await one.page.locator('[data-ui="home.hero.more"]').click();
      await one.page.locator(".menu-line", { hasText: "Suggest another" }).click();
      await one.page.waitForFunction((n) => document.querySelector(".hero-name").getAttribute("aria-label") === n && document.querySelector(".hero-img.in"), body.hero[1].title);
      const turned = await scale.rest(3500);
      assert.deepEqual(large(turned.files), [body.hero[2].imdbId], "only the one after it is fetched");
      await one.page.locator('[data-ui="home.hero.details"]').click();
      await one.page.waitForSelector(".title-page .hero-img.in", { timeout: 30000 });
      assert.deepEqual(large((await scale.rest(3000)).files), [], "its page shows the same picture");
      await one.page.close();

      const two = await visit();
      t.diagnostic(`next visit ${two.kb} KB, ${two.files.length} files\n${heavy(two.files)}`);
      assert.equal(two.on, body.hero[2].title, "it opens on the suggestion whose picture is here");
      assert.deepEqual(large(two.files), [body.hero[3].imdbId], "one new picture a visit");
      assert.deepEqual([...outside], [], "everything comes from the server");
      assert.ok(two.kb <= next, `the next visit weighs ${two.kb} KB, no more than ${next} allowed:\n${heavy(two.files)}`);
    } finally {
      await context.close().catch(() => {});
      scale.close();
    }
  });
}

ui.run();
