// "Save it to this device too" — before the server has it (elia, 2026-11-10:
// "…schedule download to phone before it downloaded to the server").
// docs/downloads.md; the server side is test/offline-wish*.test.js.
//
// A download is STAGED on the private instance with a fake engine
// (support/wish-stage.js — nothing leaves the machine) and made to land; the
// page, opened or not, saves the title by itself. These pages have a service
// worker, so they make their own contexts (as offline.test.js does).
const path = require("path");
const fs = require("fs");
const { suite, DESKTOP, PHONE } = require("./helpers");
const { open: openPage, until, all, plays, row, card, menu, assert } = require("./support/saving");

const ui = suite({
  server: { preload: [path.join(__dirname, "support", "wish-stage.js")], env: { UI_WISH_STAGE: "1" } },
});

let n = 0;
const stage = async (srv, cmd) => {
  const dir = path.join(srv.root, "wish-stage");
  for (let i = 0; i < 100 && !fs.existsSync(dir); i++) await new Promise((r) => setTimeout(r, 100));
  const name = `${Date.now()}${String(++n).padStart(3, "0")}`;
  fs.writeFileSync(path.join(dir, `${name}.tmp`), JSON.stringify(cmd));
  fs.renameSync(path.join(dir, `${name}.tmp`), path.join(dir, `${name}.json`));
  const done = path.join(dir, `${name}.done.json`);
  for (let i = 0; i < 300; i++) {
    if (fs.existsSync(done)) {
      const out = JSON.parse(fs.readFileSync(done, "utf-8"));
      assert.ok(out.ok, `stage ${cmd.op}: ${out.error}`);
      return out;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`stage ${cmd.op}: no answer`);
};
const hashOf = (s) => require("crypto").createHash("sha1").update(s + Date.now() + Math.random()).digest("hex");
const filmFile = (srv) => path.join(srv.media, "movies", "Test Film One (2020)", "Test Film One (2020).mp4");
const episodeFile = (srv, e) => path.join(srv.media, "shows", "Test Show", "Season 1", `Test Show S01E0${e}.mp4`);

const open = (srv, profile, viewport, context = null) => openPage(ui, srv, profile, viewport, { context });
const savedHere = (page, title) => page.evaluate(async (t) => (await (await import("/js/offline.js")).listSaved()).some((s) => s.title === t), title);
const wishesOf = async (srv, profile) => (await srv.api.get(`/api/profiles/${profile.id}/offline-wishes`, await srv.api.as(profile))).wishes;

const onItsWay = (page, title) => page.locator('.dl-row[data-key^="s:"]', { hasText: title });
const waits = (page, title) => page.locator('.dl-row[data-key^="w:"]', { hasText: title });
// "Download when it's ready", from the menu of a film on its way
const wish = async (page, title, size = "Best") => {
  await menu(page, onItsWay(page, title), "Download when it's ready");
  await page.locator('[data-ui="download.size"]', { hasText: size }).click();
  await waits(page, title).waitFor();
};

ui.test("a phone: a film on its way → Download when it's ready → it lands → it is here by itself, and plays with the network cut", { allow: [/Failed to load resource/, /ERR_INTERNET_DISCONNECTED/, /WebSocket/] }, async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const hash = hashOf("film");
  await stage(srv, { op: "create", hash, src: filmFile(srv), fields: { type: "movie", imdbId: "tt9810001", title: "Wish Film", year: 2024, quality: "1080p", profile: profile.id } });
  const { context, page, errors } = await open(srv, profile, PHONE);
  try {
    await wish(page, "Wish Film");
    assert.match(await waits(page, "Wish Film").innerText(), /Downloads when it's ready/);
    const [w] = await wishesOf(srv, profile);
    assert.deepEqual([w.state, w.quality], ["waiting", "original"]);
    await stage(srv, { op: "land", hash });
    await card(page, "Wish Film").waitFor({ timeout: 60000 });
    await until(async () => (await wishesOf(srv, profile)).length === 0, "the wish to end");
    await page.locator("#toasts .toast", { hasText: "is on this device" }).first().waitFor();
    await context.setOffline(true);
    await card(page, "Wish Film").click();
    await plays(page);
    await context.setOffline(false);
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); }
});

ui.test("the page is closed, the film lands: the next time Aurora is opened it downloads by itself", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const hash = hashOf("closed");
  await stage(srv, { op: "create", hash, src: filmFile(srv), fields: { type: "movie", imdbId: "tt9810002", title: "Later Film", year: 2024, quality: "720p", profile: profile.id } });
  const { context, page } = await open(srv, profile, DESKTOP);
  try {
    await wish(page, "Later Film");
    await until(async () => (await wishesOf(srv, profile)).length === 1, "the wish");
    await page.close();
    await stage(srv, { op: "land", hash });
    await until(async () => (await wishesOf(srv, profile))[0].state === "ready", "the server has it ready");
    const again = await open(srv, profile, DESKTOP, context);
    await again.go("#/");
    await until(() => savedHere(again.page, "Later Film"), "here by itself");
    await until(async () => (await wishesOf(srv, profile)).length === 0, "the wish to end");
    assert.deepEqual(again.errors, []);
  } finally { await context.close().catch(() => {}); }
});

ui.test("a film that will not come: its line says so, and Stop clears it here and on the server", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { jobId } = await stage(srv, { op: "create", hash: hashOf("cancel"), src: filmFile(srv), fields: { type: "movie", imdbId: "tt9810003", title: "Gone Film", year: 2024, quality: "720p", profile: profile.id } });
  const { context, page, errors } = await open(srv, profile, PHONE);
  try {
    await wish(page, "Gone Film", "Good");
    await stage(srv, { op: "fail", jobId });
    await waits(page, "Gone Film").filter({ hasText: "It didn't download" }).waitFor({ timeout: 30000 });
    await menu(page, waits(page, "Gone Film"), "Stop");
    await until(async () => (await wishesOf(srv, profile)).length === 0, "gone on the server");
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); }
});

// (made on the phone app, or before this page: they go on working, and can be stopped)
ui.test("every new episode of a show: each one that lands downloads by itself, another season's too, until it is stopped", async ({ srv, freshProfile }) => {
  const profile = await freshProfile();
  const { context, page, errors } = await open(srv, profile, PHONE);
  try {
    await page.evaluate(async () => (await import("/js/offlineWish.js")).addWish({ type: "show", imdbId: "tt9810005", scope: "show", showTitle: "Long Show", title: "Long Show" }, "original"));
    await waits(page, "Long Show").filter({ hasText: "New episodes download by themselves" }).waitFor();
    for (const [season, src] of [[1, 1], [2, 2]]) {
      const hash = hashOf(`s${season}`);
      await stage(srv, { op: "create", hash, src: episodeFile(srv, src), fields: { type: "show", imdbId: "tt9810005", title: "Long Show", season, episode: 1, quality: "720p" } });
      await stage(srv, { op: "land", hash });
      await until(async () => (await all(page)).length === season, `season ${season}'s first is here`, 90000);
    }
    await menu(page, waits(page, "Long Show"), "Stop");
    await until(async () => (await wishesOf(srv, profile)).length === 0, "stopped");
    assert.equal((await all(page)).length, 2, "what is here stays");
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); }
});

ui.run({ concurrency: 2 });
