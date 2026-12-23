// What you asked Aurora to get and that has come: "Ready to watch" on Home, never on Downloads
// (src/media/readyrow.js, public/js/readyRow.js). And a title whose file has gone since: the page
// says which one, and gets it again (src/media/gonetitles.js, public/js/gone.js).
//
// Downloads are staged with a fake engine and made to land (support/wish-stage.js).
const path = require("path");
const fs = require("fs");
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");

const ui = suite({ server: { preload: [path.join(__dirname, "support", "wish-stage.js")], env: { UI_WISH_STAGE: "1" } } });

let n = 0;
const stage = async (srv, cmd) => {
  const dir = path.join(srv.root, "wish-stage");
  const name = `${Date.now()}${String(++n).padStart(3, "0")}`;
  for (let i = 0; i < 100 && !fs.existsSync(dir); i++) await new Promise((r) => setTimeout(r, 100));
  fs.writeFileSync(path.join(dir, `${name}.tmp`), JSON.stringify(cmd));
  fs.renameSync(path.join(dir, `${name}.tmp`), path.join(dir, `${name}.json`));
  const done = path.join(dir, `${name}.done.json`);
  for (let i = 0; i < 300 && !fs.existsSync(done); i++) await new Promise((r) => setTimeout(r, 100));
  const out = JSON.parse(fs.readFileSync(done, "utf-8"));
  assert.ok(out.ok, `stage ${cmd.op}: ${out.error}`);
  return out;
};
const filmFile = (srv) => path.join(srv.media, "movies", "Test Film One (2020)", "Test Film One (2020).mp4");
const get = (srv, me, title, imdbId) => {
  const hash = require("crypto").createHash("sha1").update(title + Date.now()).digest("hex");
  return stage(srv, { op: "create", hash, src: filmFile(srv), fields: { type: "movie", imdbId, title, year: 2024, quality: "720p", profile: me.id } }).then(() => ({ land: () => stage(srv, { op: "land", hash }) }));
};
const ready = (page) => page.locator('[data-row-id="ready"]');
const card = (page, name) => ready(page).locator(`.card[aria-label^="${name}"]`);

ui.test("it lands: Home has it at once under Ready to watch, its menu takes it off and Undo brings it back, and gone on with it leaves", { viewport: PHONE }, async ({ page, srv, api, goto, signIn, freshProfile }) => {
  const me = await freshProfile();
  const film = await get(srv, me, "Harbour Film", "tt9820001");
  await signIn(me);
  await goto("#/");
  await page.waitForSelector("[data-row-id]");
  assert.equal(await ready(page).count(), 0);
  await film.land();
  await card(page, "Harbour Film").waitFor({ timeout: 30000 });
  assert.equal(await ready(page).locator(".row-title").innerText(), "Ready to watch");
  await goto("#/downloads");
  await page.waitForSelector(".empty");
  assert.doesNotMatch(await page.innerText("#app"), /Harbour/);

  await goto("#/");
  await card(page, "Harbour Film").click({ button: "right" });
  await page.locator(".menu-line", { hasText: "Remove from this row" }).click();
  await ready(page).locator(".card").waitFor({ state: "detached" });
  await page.locator("#toasts .toast-act", { hasText: "Undo" }).click();
  await card(page, "Harbour Film").waitFor();
  // ...and once more, with an answer of the server between the two: the shelf itself is gone by then
  await card(page, "Harbour Film").click({ button: "right" });
  await page.locator(".menu-line", { hasText: "Remove from this row" }).click();
  await ready(page).locator(".card").waitFor({ state: "detached" });
  await page.evaluate(async () => (await import("/js/ws.js")).emit({ type: "library_updated" }));
  await ready(page).waitFor({ state: "detached" });
  await page.locator("#toasts .toast-act", { hasText: "Undo" }).last().click();
  await card(page, "Harbour Film").waitFor();
  const rows = async () => (await api.get(`/api/home?profile=${me.id}`)).rows;
  for (let i = 0; i < 50 && !(await rows()).some((r) => r.id === "ready"); i++) await page.waitForTimeout(100);
  const row = (await rows()).find((r) => r.id === "ready");
  assert.deepEqual(row.items.map((i) => i.title), ["Harbour Film"]);

  await api.post(`/api/profiles/${me.id}/progress`, { itemId: row.items[0].id, position: 20, duration: 60 });
  assert.equal((await rows()).some((r) => r.id === "ready"), false, "Continue Watching has it from here");
});

ui.test("its file is gone: Play says which one and stands on its page, where it can be had again; its old page is that page too", { viewport: PHONE, allow: [/status of 404/, /status of 50\d/] }, async ({ page, srv, api, goto, signIn, freshProfile }) => {
  const me = await freshProfile();
  await (await get(srv, me, "Vanished Film", "tt9820002")).land();
  let item = null;
  for (let i = 0; i < 100 && !item; i++) { item = (await api.library()).movies.find((m) => m.title === "Vanished Film"); if (!item) await page.waitForTimeout(100); }
  await page.route("**/api/discover/meta/movie/tt9820002*", (r) => r.fulfill({ json: { imdbId: "tt9820002", type: "movie", title: "Vanished Film", year: 2024, runtime: "100 min", synopsis: "Gone.", genres: ["Drama"], cast: [], trailers: [] } }));
  await signIn(me);
  await goto("#/");
  await card(page, "Vanished Film").waitFor();
  let kept = false;
  const record = await (await fetch(`${srv.url}/api/item/${item.id}?profile=${me.id}`)).json();
  const files = fs.readdirSync(srv.root, { recursive: true }).filter((f) => /Vanished Film[^\\/]*\.mp4$/.test(f));
  assert.ok(files.length, "it landed somewhere under the test's own folder");
  for (const f of files) fs.unlinkSync(path.join(srv.root, f));
  await page.evaluate((id) => { location.hash = `#/play/${id}`; }, item.id);
  await page.waitForFunction(() => location.hash === "#/discover/movie/tt9820002", null, { timeout: 15000 });
  const said = page.locator("#toasts .toast", { hasText: "Vanished Film isn't on Aurora any more" });
  await said.waitFor();
  assert.equal(await said.locator(".toast-act").innerText(), "Get it again");
  // read about a moment before the file went, as a title's page does ahead of Play: said all the same
  await page.route(`**/api/item/${item.id}?*`, async (route) => {
    if (kept) return route.continue();
    kept = true;
    await route.fulfill({ json: record });
  });
  await goto("#/", { selector: "[data-row-id]" });
  await page.evaluate((id) => { location.hash = `#/play/${id}`; }, item.id);
  await page.waitForFunction(() => location.hash === "#/discover/movie/tt9820002", null, { timeout: 30000 });
  assert.ok(kept);
  await page.unroute(`**/api/item/${item.id}?*`);
  // the page it had in the library
  await goto("#/", { selector: "[data-row-id]" });
  await ready(page).waitFor({ state: "detached", timeout: 15000 });
  await page.evaluate((id) => { location.hash = `#/movie/${id}`; }, item.id);
  await page.waitForFunction(() => location.hash === "#/discover/movie/tt9820002", null, { timeout: 15000 });
  await page.locator(".title-page", { hasText: "Vanished Film" }).waitFor();
});

ui.run({ concurrency: 1 });
