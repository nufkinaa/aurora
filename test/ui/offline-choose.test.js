// "Download episodes" (js/offlineChoose.js): one list to tick, whatever the season; what is here
// already says so, what the server does not have yet comes by itself later, and the size is
// asked once.
const { suite, DESKTOP, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const { open, until, save, all, assert } = require("./support/saving");

const ui = suite();
// the show as its page hands it over: the three episodes on the server, a fourth that is out but
// not here yet, and a second season that is not out
const choose = (page, id) => page.evaluate(async (x) => {
  const [{ openChooser }, { api }] = await Promise.all([import("/js/offlineChoose.js"), import("/js/api.js")]);
  const show = await api.item(x);
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString();
  openChooser({
    title: show.title, id: show.id, imdbId: show.imdbId || "tt9000003", poster: null,
    seasons: [
      { number: 1, episodes: [...show.seasons[0].episodes.map((e) => ({ season: 1, episode: e.episode, title: e.title, local: e })), { season: 1, episode: 4, title: "Episode 4", released: day(-2) }] },
      { number: 2, episodes: [{ season: 2, episode: 1, title: "Episode 1", released: day(300) }] },
    ],
  });
}, id);
const words = (page, key) => page.locator(`.pick-many .line[data-key="${key}"]`).innerText();
const ticked = (page) => page.$$eval('.pick-many .line[aria-checked="true"]', (rows) => rows.map((r) => r.dataset.key));

for (const [name, viewport] of [["phone", PHONE], ["desktop", DESKTOP]]) {
  ui.test(`${name}: the next ones come ticked; one press downloads what is there and asks for the rest`, async ({ srv, freshProfile }) => {
    const profile = await freshProfile();
    const { lib } = srv;
    await srv.api.setProgress(profile, lib.e1.id, 44, 45); // the first one watched
    const { context, page, errors } = await open(ui, srv, profile, viewport);
    try {
      await save(page, lib.e2.id);
      await choose(page, lib.show.id);
      await page.waitForSelector(".pick-many .line");
      assert.match(await words(page, "1x2"), /On this device/);
      assert.equal(await page.locator('.line[data-key="1x2"]').evaluate((n) => n.tagName), "DIV", "one that is here cannot be ticked");
      assert.match(await words(page, "1x4"), /Downloads when it's ready/);
      assert.deepEqual(await ticked(page), ["1x3", "1x4"]);
      await page.getByRole("tab", { name: "Season 2" }).click();
      assert.match(await words(page, "2x1"), /Downloads when it's out/);
      assert.deepEqual(await ticked(page), ["2x1"]);
      await page.click('.line[data-key="2x1"]');
      await page.getByRole("tab", { name: "Season 1" }).click();
      const everything = page.locator('[data-ui="offline.choose.all"]');
      await everything.click();
      assert.deepEqual(await ticked(page), ["1x1", "1x3", "1x4"]);
      await everything.click();
      const go = page.locator('[data-ui="offline.choose.save"]');
      assert.equal(await go.isDisabled(), true, "nothing ticked");
      await page.click('.line[data-key="1x3"]');
      await page.click('.line[data-key="1x4"]');
      assert.equal(await go.innerText(), "Download 2");
      const box = await go.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, "the button is on the screen");
      await assertNoHorizontalOverflow(page, "choosing episodes");
      await go.click();
      await page.locator('[data-ui="download.size"]', { hasText: "Best" }).click();
      await until(async () => (await all(page)).includes(lib.e3.id), "episode 3 is here");
      const wishes = async () => (await srv.api.get(`/api/profiles/${profile.id}/offline-wishes`, await srv.api.as(profile))).wishes;
      await until(async () => (await wishes()).length === 1, "episode 4 is asked for");
      const [w] = await wishes();
      assert.deepEqual([w.season, w.episode, w.quality], [1, 4, "original"], "at the size that was chosen, asked once");
      await choose(page, lib.show.id);
      await page.waitForSelector(".pick-many .line");
      assert.match(await words(page, "1x3"), /On this device/);
      assert.equal(await page.locator('.line[data-key="1x4"]').evaluate((n) => n.tagName), "DIV", "nor one that is on its way");
      assert.deepEqual(errors, []);
    } finally { await context.close().catch(() => {}); }
  });
}

ui.run({ concurrency: 1 });
