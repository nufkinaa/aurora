// "Suggest what to delete" as a list to choose from (admin → Downloads → On
// disk, elia 2026-10-26: "a place to SELECT what to delete from the
// suggestions"): a tick per item (all ticked at first), episodes under their
// show with a show tick that can be mixed, Select all / none, the live
// "N items · X GB will be freed", Delete selected with a confirm that names
// the count and the size, then what was deleted and what was kept, and the
// list refreshes. One being watched right now is greyed: "being watched".
//
// The first tests hand the page a made-up list (GET /api/admin/library/suggest)
// and catch the delete (POST …/suggest/delete), so every shape is on screen;
// the last one goes through the private instance's real library, real watch
// state, a real "playing" file and a real delete.
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, openDetails } = require("./helpers");

const ui = suite({
  setup: async (srv) => {
    srv.profiles.anna = await srv.api.createProfile("Anna", { open: true });
  },
});

const SHOTS = process.env.FP_SHOTS || path.join(os.tmpdir(), "aurora-agents", "feat-admin-delete-pick", "shots");

const enter = async (page, srv) => {
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
};
const onDisk = async (page) => {
  await page.click('.tab[data-tab="downloads"]');
  await openDetails(page, "d-disk");
  await page.waitForSelector("#lib-tree .lib-row");
};

const total = (page) => page.locator("#fp-total").innerText();
const box = (page, id) => page.locator(`#fp-list .fp-check[data-id="${id}"]`);

ui.test("the real thing: finished items are suggested, one being played is greyed, and only the ticked one is deleted", async ({ page, srv, api, lib, profiles }) => {
  const anna = profiles.anna;
  // Anna finished film one, and episodes one and two (a 60 s film, 45 s episodes)
  await api.setProgress(anna, lib.film1.id, 59, 60);
  await api.setProgress(anna, lib.e1.id, 44, 45);
  await api.setProgress(anna, lib.e2.id, 44, 45);
  // …and last she started film two (her last title is kept for her while she
  // is away and never suggested — media/untouched.js; film two is not finished)
  await api.setProgress(anna, lib.film2.id, 5, 60);
  // somebody is playing episode two right now (the stream route stamps it in use)
  const r = await fetch(`${srv.url}/stream/video/${lib.e2.id}`, { headers: { Range: "bytes=0-4095" } });
  await r.arrayBuffer();
  assert.ok(r.status === 206 || r.status === 200);

  await enter(page, srv);
  await onDisk(page);
  await page.fill("#free-gb", "50");
  await page.click("#free-suggest");
  await page.waitForSelector("#fp-list .fp-row");
  assert.equal(await box(page, lib.film1.id).isChecked(), true);
  assert.equal(await box(page, lib.e1.id).isChecked(), true);
  assert.equal(await box(page, lib.e2.id).isDisabled(), true, "the one being played");
  assert.match(await page.locator(`#fp-list [data-fp-id="${lib.e2.id}"]`).innerText(), /being watched/);
  assert.equal(await box(page, lib.film2.id).count(), 0, "nobody finished film two");
  assert.equal(await box(page, lib.e3.id).count(), 0);
  assert.match(await page.locator(`#fp-list [data-fp-id="${lib.film1.id}"]`).innerText(), /Finished by 1 person, last watched today · nobody is part-way through/);
  assert.match(await total(page), /^2 items · /);
  await page.locator("#free-pick").screenshot({ path: path.join(SHOTS, "desktop-real.png") });

  // keep the film, delete the episode
  await box(page, lib.film1.id).click();
  assert.match(await total(page), /^1 item · /);
  await page.click("#fp-delete");
  await page.locator("dialog.ask").waitFor();
  assert.match(await page.locator("dialog.ask").innerText(), /Delete 1 item — [\d.]+ [KMG]?B\?/);
  await page.click("dialog.ask .ask-yes");
  await page.waitForSelector("#fp-result:not(.hidden)");
  assert.match(await page.locator("#fp-result").innerText(), /Deleted 1 of 1 — [\d.]+ [KMG]?B freed\./);
  // the list refreshed: the film is still offered, the episode is gone
  await page.waitForFunction((id) => !document.querySelector(`#fp-list .fp-check[data-id="${id}"]`), lib.e1.id);
  assert.equal(await box(page, lib.film1.id).count(), 1);
  const tree = await api.adminGet("/api/admin/library/tree");
  const eps = tree.shows.flatMap((s) => s.seasons.flatMap((se) => se.episodes.map((e) => e.id)));
  assert.ok(!eps.includes(lib.e1.id), "episode one is off the disk");
  assert.ok(eps.includes(lib.e2.id), "episode two (being played) stays");
  assert.ok(tree.movies.some((m) => m.id === lib.film1.id), "the film that was unticked stays");
});
ui.run();
