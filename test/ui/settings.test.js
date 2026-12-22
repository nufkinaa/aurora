// Settings: five groups, and what a person sets there is still so after a reload and on their
// other devices.
const assert = require("node:assert/strict");
const { suite, waitForScreen, PHONE, assertNoHorizontalOverflow } = require("./helpers");

const ui = suite();
const GROUPS = ["Account", "Watching", "Subtitles", "Downloads", "Devices"];
const line = (page, label) => page.locator(".set-main .line", { hasText: label }).first();
const open = async (h, group) => { await h.goto(`#/preferences/${group}`); await h.page.waitForSelector(".set-main .line"); };
const prefs = async (h, p) => ((await h.api.get("/api/profiles")).profiles || (await h.api.get("/api/profiles"))).find((x) => x.id === p.id).prefs || {};
// asked from here until it is so (these ask the server, not the page)
const until = async (fn, what) => { for (const end = Date.now() + 10000; ;) { if (await fn()) return; assert.ok(Date.now() < end, what); await new Promise((r) => setTimeout(r, 100)); } };
const said = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("toasts").innerText), re.source);

ui.test("a phone: five names, each opens its own page and Back returns; nothing is wider than the screen", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/preferences");
  assert.deepEqual(await page.locator(".set-list b").allInnerTexts(), GROUPS);
  for (const name of GROUPS) {
    await page.locator(".set-list .line", { hasText: name }).first().click();
    await page.locator(".set-main h2", { hasText: name }).waitFor();
    await assertNoHorizontalOverflow(page, name);
    await page.click(".set-back");
    await page.waitForSelector(".set-list");
  }
});

ui.test("a computer: the names stay at the left, one press shows another group, Back leaves Settings", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await goto("#/preferences");
  assert.deepEqual(await page.locator(".set-side a").allInnerTexts(), GROUPS);
  for (const name of ["Subtitles", "Devices"]) {
    await page.click(`.set-side a:has-text("${name}")`);
    await page.locator(".set-main h2", { hasText: name }).waitFor();
  }
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/movies");
});

ui.test("what is chosen belongs to the person: kept on the profile and there after a reload", async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await open(h, "watching");
  await line(page, "Always skip intros").click();
  await line(page, "Play the next episode").click();
  await open(h, "subtitles");
  await line(page, "Your language").click();
  await page.click('.menu-line:has-text("Hebrew")');
  await line(page, "If there is none").click();
  await page.click('.menu-line:has-text("English")');
  await line(page, "Size").click();
  await page.click('.menu-line:has-text("Large"):not(:has-text("Extra"))');
  await until(async () => { const v = await prefs(h, p); return v.skipIntros === true && v.autoplayNext === false && v.subLang === "he" && v.subLang2 === "en" && v.subSize === "L"; }, "the profile holds all five");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForScreen(page);
  await open(h, "subtitles");
  assert.match(await line(page, "Your language").innerText(), /Hebrew/);
  assert.match(await line(page, "If there is none").innerText(), /English/);
  await open(h, "watching");
  assert.equal(await line(page, "Always skip intros").getAttribute("aria-checked"), "true");
  assert.equal(await line(page, "Play the next episode").getAttribute("aria-checked"), "false");
});

ui.test("a setting the server does not take goes back and says so", { allow: [/500/] }, async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await open(h, "watching");
  await page.route(`**/api/profiles/${p.id}`, (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"The disk is full"}' })));
  await line(page, "Always skip intros").click();
  await said(page, /disk is full/);
  assert.equal(await line(page, "Always skip intros").getAttribute("aria-checked"), "false");
});

ui.test("what you've watched: one line a title; Undo keeps it, without Undo it is gone; and all of it can go", async (h) => {
  const { page, lib, api } = h;
  const p = await h.freshProfile();
  await api.setProgress(p, lib.film1.id, 40, 60);
  await api.setProgress(p, lib.film2.id, 30, 60);
  await h.signIn(p);
  await h.goto("#/preferences/watched");
  const rows = page.locator(".seen .line:not([hidden])");
  await rows.nth(1).waitFor();
  const seen = async () => (await api.get(`/api/profiles/${p.id}/watch-history`)).items.length;
  await page.click('[aria-label="Remove Test Film One"]');
  assert.equal(await rows.count(), 1);
  await page.click(".toast-act");
  assert.equal(await rows.count(), 2);
  await page.click('[aria-label="Remove Test Film One"]');
  await h.goto("#/preferences/watching"); // (leaving settles it)
  await until(async () => (await seen()) === 1, "gone on the server once the Undo has passed");
  await h.goto("#/preferences/watched");
  await page.click('[data-ui="settings.history.clear"]');
  await page.click('.modal .btn:has-text("Clear everything")');
  await page.waitForSelector(".empty");
  assert.equal(await seen(), 0);
});

ui.test("the name and the face change everywhere at once", async (h) => {
  const { page } = h;
  await h.signIn(await h.freshProfile());
  await open(h, "account");
  await page.click('[data-ui="settings.face"]');
  await page.fill(".face-dialog input", "Noa");
  await page.click('.face-grid button[aria-label^="Panda"]');
  await page.click('[data-ui="settings.face.save"]');
  await page.waitForSelector(".face-dialog", { state: "detached" });
  assert.match(await page.innerText(".set-main .who"), /Noa/);
  assert.equal(await page.getAttribute("#bar .avatar", "data-art"), "panda");
});

ui.test("a new password: the old one is asked, a wrong one is said on the spot, and this device stays in", { allow: [/401/] }, async (h) => {
  const { page, api } = h;
  const p = await api.createProfile("Pwd" + Date.now().toString(36).slice(-5));
  await h.signIn(p);
  await open(h, "account");
  await page.click('[data-ui="settings.password"]');
  const [old, fresh] = [page.locator(".modal input").nth(0), page.locator(".modal input").nth(1)];
  await old.fill("not-this-one");
  await fresh.fill("a-new-one-1");
  await page.click('.modal .btn-primary');
  await page.waitForFunction(() => /not your password/.test(document.querySelector(".modal .set-trouble").textContent));
  await old.fill(p.password);
  await page.click('.modal .btn-primary');
  await said(page, /New password saved/);
  await h.goto("#/movies");
  await page.waitForSelector(".card");
  assert.equal((await api.call("POST", `/api/profiles/${p.id}/unlock`, { password: "a-new-one-1" })).status, 200);
});

ui.test("signed-in devices: one line per kind of device, five then All; Sign out everywhere else keeps this one", async (h) => {
  const { page, api, context, srv } = h;
  const p = await api.createProfile("Sess" + Date.now().toString(36).slice(-5));
  const username = p.name.toLowerCase();
  await api.post("/api/auth/claim", { profileId: p.id, username }, await api.as(p));
  const UA = ["Windows NT 10.0) Chrome/120.0", "Macintosh; Intel Mac OS X 10_15) Version/17.0 Safari/605", "X11; Linux x86_64) Chrome/120.0", "Windows NT 10.0; rv:120.0) Gecko/20100101 Firefox/120.0", "iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604", "Linux; Android 14; Pixel 8) Chrome/120.0 Mobile Safari/537"];
  for (let i = 0; i < 24; i++) await fetch(`${srv.url}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": `Mozilla/5.0 (${UA[i % UA.length]}` }, body: JSON.stringify({ username, password: p.password }) });
  await context.request.post(`${srv.url}/api/auth/login`, { data: { username, password: p.password } });
  await h.signIn(p);
  await open(h, "devices");
  await page.waitForSelector('[data-ui="settings.devices.all"]');
  const names = () => page.locator('.set-part:has(h3:has-text("Signed in")) .line b').allInnerTexts();
  assert.equal((await names()).length, 6, "five and Sign out everywhere else");
  await page.click('[data-ui="settings.devices.all"]');
  const all = (await names()).slice(0, -1);
  assert.ok(all.length >= 6 && new Set(all).size === all.length, `no device twice: ${all}`);
  await page.click('[data-ui="settings.signout.all"]');
  await page.click('.modal .btn:has-text("Sign out")');
  await said(page, /Only this device/);
  await h.goto("#/movies");
  await page.waitForSelector(".card");
});

ui.test("a browser that refuses notifications: said in words, and Aurora still tells it in the app", async (h) => {
  const { page } = h;
  const p = await h.freshProfile();
  await h.signIn(p);
  await page.addInitScript(() => { if ("Notification" in window) Notification.requestPermission = () => Promise.resolve("denied"); });
  await open(h, "downloads");
  await line(page, "Also when Aurora is closed").click();
  await said(page, /doesn't let it send/);
  assert.equal(await line(page, "Tell me when something is ready").getAttribute("aria-checked"), "true");
  assert.notEqual(await page.evaluate(() => localStorage.getItem("aurora-notify-ready")), "1");
});

ui.run({ concurrency: 2 });
