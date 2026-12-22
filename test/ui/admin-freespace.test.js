// Admin → Downloads: the disk forecast on top ("about 40 days until full at
// this week's pace") and "Free up space" — what is SAFE to remove (finished
// by everyone who started it, on nobody's My List, old enough, plus extra
// copies), a calm line with the list behind "Details", each row with why and
// its own Remove, ticked rows removed together under ONE question, and a
// Copy for Claude. Nothing is removed without a yes.
//
// The first tests hand the page a made-up answer (GET /api/admin/library/freeup,
// GET /api/admin/disk) and catch the remove (POST …/freeup/delete), at desktop
// and phone width; the last goes through the private instance's real library,
// real watch state and a real delete.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, openDetails } = require("./helpers");

const FILM1 = "Test Film One (2020)";
const EXTRA_FILM = `${FILM1}.WEB.720p.mp4`; // sorts after the original: the original stays the indexed one
const ui = suite({
  setup: async (srv) => {
    srv.profiles.anna = await srv.api.createProfile("Anna", { open: true });
    const filmDir = path.join(srv.library.movies, FILM1);
    fs.copyFileSync(path.join(filmDir, `${FILM1}.mp4`), path.join(filmDir, EXTRA_FILM));
    await srv.api.rescan();
    await new Promise((r) => setTimeout(r, 1500));
  },
});

const SHOTS = process.env.FS_SHOTS || path.join(os.tmpdir(), "aurora-agents", "downloads-next-disk", "shots");
const shot = async (page, name, el = null) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await (el ? page.locator(el) : page).screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const enter = async (page, srv) => {
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
};
const toastSays = (page, re) => page.waitForFunction((src) => [...document.querySelectorAll("#toasts .toast")].some((t) => new RegExp(src).test(t.textContent)), re.source);

ui.test("the real thing: a film Anna finished and the extra copy are offered and removed under one question; the rest stays", async ({ page, srv, api, lib, profiles }) => {
  const anna = profiles.anna;
  await api.setProgress(anna, lib.film2.id, 59, 60);
  // …and last she started film one (her last title is kept for her while she
  // is away and never suggested — media/untouched.js; film one is not finished)
  await api.setProgress(anna, lib.film1.id, 5, 60);
  await enter(page, srv);
  await page.click('.tab[data-tab="downloads"]');
  await openDetails(page, "d-free");
  await page.click("#fs-toggle");
  await page.waitForFunction(() => /Suggested to delete|Nothing to suggest/.test(document.getElementById("fs-line").textContent));
  await page.fill("#fs-days", "0");
  await page.press("#fs-days", "Enter");
  await page.waitForSelector(`#fs-card .fs-check[data-key="m:${lib.film2.id}"]`);
  assert.match(await page.locator(`#fs-safe [data-fs-key="m:${lib.film2.id}"]`).innerText(), /Test Film Two[\s\S]*watched by Anna, nobody's My List, \d+ days? old/);
  assert.equal(await page.locator(`#fs-card .fs-check[data-key="m:${lib.film1.id}"]`).count(), 0, "nobody finished film one");
  const dup = page.locator("#fs-dups .fs-row");
  assert.equal(await dup.count(), 1);
  assert.match(await dup.innerText(), new RegExp(`${EXTRA_FILM.replace(/[.()]/g, "\\$&")}[\\s\\S]*stays`));
  await shot(page, "real-desktop", 'details.more[data-more="d-free"]');
  await page.click("#fs-all");
  assert.match(await page.textContent("#fs-remove"), /^Remove 2 \(/);
  await page.click("#fs-remove");
  await page.locator("dialog.ask").waitFor();
  await page.click("dialog.ask .ask-yes");
  await page.waitForSelector("#fs-result:not(.hidden)");
  assert.match(await page.innerText("#fs-result"), /Removed 2 of 2 — [\d.]+ [KMG]?B freed\./);
  await toastSays(page, /Removed 2 of 2/);
  const tree = await api.adminGet("/api/admin/library/tree");
  assert.ok(!tree.movies.some((m) => m.id === lib.film2.id), "film two is off the disk");
  assert.ok(tree.movies.some((m) => m.id === lib.film1.id), "film one stays");
  assert.ok(!fs.existsSync(path.join(srv.library.movies, FILM1, EXTRA_FILM)), "the extra copy is gone");
  assert.ok(fs.existsSync(path.join(srv.library.movies, FILM1, `${FILM1}.mp4`)), "the copy that stays, stays");
});

ui.run({ concurrency: 1 });
