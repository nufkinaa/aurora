// Admin → Downloads → Free up space, with the 45-day rule (media/untouched.js):
// the calm line on top ("Suggested to delete: … — … nobody touched for 45
// days"), and behind Details the groups with their reasons — Nobody watched
// for 45+ days, Never played, Watched by everyone, Extra copies — each row with
// its size, drive and who asked for it, Select all per group, the total
// selected and ONE question; Kept for people who are away (Remove anyway asks
// the stronger, typed question), Kept by you (Keep / Unpin), Not offered right
// now, the settings and Removed recently. Nothing is removed without a yes.
//
// The first tests hand the page a made-up answer and catch every write, at
// desktop and phone width; the last runs on the private instance's real
// library with a throwaway film 70 days old.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, openDetails } = require("./helpers");

const OLD = "Old Forgotten Film (2001)";
const ui = suite({
  setup: async (srv) => {
    // a throwaway copy of a test film, 70 days in the library, never played
    const src = path.join(srv.library.movies, "Test Film One (2020)", "Test Film One (2020).mp4");
    const dir = path.join(srv.library.movies, OLD);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `${OLD}.mp4`);
    fs.copyFileSync(src, dest);
    const t = (Date.now() - 70 * 86400e3) / 1000;
    fs.utimesSync(dest, t, t);
    await srv.api.rescan();
    await new Promise((r) => setTimeout(r, 1500));
  },
});

const SHOTS = process.env.UT_SHOTS || path.join(os.tmpdir(), "aurora-agents", "auto-cleanup", "shots");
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
const openFree = async (page) => {
  await page.click('.tab[data-tab="downloads"]');
  await openDetails(page, "d-free");
  await page.waitForFunction(() => /Suggested to delete|Nothing to suggest/.test(document.getElementById("fs-line").textContent));
};
const check = (page, key) => page.locator(`#fs-card .fs-check[data-key="${key}"]`);

ui.test("the real thing: a film 70 days in the library, never played, is suggested; Keep takes it out; removed only after the yes", async ({ page, srv, api }) => {
  const tree0 = await api.adminGet("/api/admin/library/tree");
  const film = tree0.movies.find((m) => m.title === "Old Forgotten Film");
  assert.ok(film, "the throwaway film is in the library");
  const file = path.join(srv.library.movies, OLD, `${OLD}.mp4`);
  await enter(page, srv);
  await openFree(page);
  await page.click("#fs-toggle");
  await page.waitForSelector(`#fs-never [data-fs-key="x:${film.id}"]`);
  assert.match(await page.locator(`#fs-never [data-fs-key="x:${film.id}"]`).innerText(), /Old Forgotten Film \(2001\)[\s\S]*Never played · arrived \w+ \d+/);
  assert.ok(fs.existsSync(file), "listing removed nothing");
  // Keep: it leaves the suggestions and shows under Kept by you
  await page.click(`[data-fs-keep="${film.id}"]`);
  await page.waitForSelector(`#fs-pinned [data-fs-pin="${film.id}"]`);
  assert.equal(await page.locator(`#fs-never [data-fs-key="x:${film.id}"]`).count(), 0);
  await page.click(`[data-fs-unpin="${film.id}"]`);
  await page.waitForSelector(`#fs-never [data-fs-key="x:${film.id}"]`);
  // tick it, Never mind: still there; yes: gone, and in Removed recently
  await check(page, `x:${film.id}`).click();
  await page.click("#fs-remove");
  await page.locator("dialog.ask").waitFor();
  await page.click("dialog.ask .ask-no");
  await page.waitForTimeout(300);
  assert.ok(fs.existsSync(file), "Never mind removed nothing");
  await page.click("#fs-remove");
  await page.locator("dialog.ask").waitFor();
  await page.click("dialog.ask .ask-yes");
  await page.waitForSelector("#fs-result:not(.hidden)");
  assert.match(await page.innerText("#fs-result"), /Removed 1 of 1/);
  assert.ok(!fs.existsSync(file), "the file is gone");
  await page.waitForFunction(() => /Old Forgotten Film \(2001\)/.test(document.getElementById("fs-removed").textContent));
  assert.match(await page.innerText("#fs-removed"), /Old Forgotten Film \(2001\)[\s\S]*Never played · arrived/);
  const tree = await api.adminGet("/api/admin/library/tree");
  assert.ok(!tree.movies.some((m) => m.id === film.id), "gone from the library index");
  assert.ok(tree.movies.some((m) => m.title === "Test Film One"), "the rest stays");
  await shot(page, "ut-real-desktop", 'details.more[data-more="d-free"]');
});

ui.run({ concurrency: 1 });
