// "Get Aurora" (/install): open to anyone, also on a server where everybody
// signs in; says nothing about the household; has the one right button for the
// device that asks; the other screens open in place; works without JavaScript;
// and /download, what TVs and the Downloader app know, is as it was.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const REPO = path.join(__dirname, "..", "..");
const APK = path.join(REPO, "public", "aurora-tv.apk");
const PKG = require(path.join(REPO, "package.json"));
const TV_V = require(path.join(REPO, "src", "lib", "apkinfo")).read(APK, { hash: false }).versionName;
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// People whose names must never reach the page. The release notes and the
// cards the instance reads are its own copies: lines that name them, or a
// title in the library, are put there beside lines that must still show.
const PEOPLE = ["Zelphine", "Quorrow"];
const TITLES = ["Test Film One", "Test Film Two", "Test Show"];
const NOTE = "The remote now remembers the last TV it controlled.";
const CARD = "Lantern mode";

const ui = suite({
  server: { ownCode: true },
  setup: async (srv) => {
    fs.copyFileSync(APK, path.join(srv.code, "public", "aurora-tv.apk")); // (the instance leaves the big files out)
    for (const name of PEOPLE) srv.profiles[name] = await srv.api.createProfile(name, { open: true });
    const put = (file, at, text) => {
      const s = fs.readFileSync(file, "utf8");
      assert.ok(at.test(s), `${file} has ${at}`);
      fs.writeFileSync(file, s.replace(at, (m) => text(m)));
    };
    put(path.join(srv.code, "CHANGELOG.md"), /\n## /, (m) => `\n## 99.0.0 — 2099-01-01\n\n- **${NOTE}**\n- **Zelphine asked for this: Test Film One now starts faster.**\n- **On Test Show every intro is now found.**\n${m}`);
    put(path.join(srv.code, "public", "js", "screens", "whatsnew.js"), /const FEATURES = \[/, (m) => `${m}
  { since: ROUND, title: "For Quorrow", what: "A list of its own." },
  { since: ROUND, title: "Test Show", what: "Its new season is here." },
  { since: ROUND, title: "${CARD}", what: "The night, a little darker." },`);
    await srv.api.adminPost("/api/admin/auth-mode", { mode: "closed" });
  },
});

const UA = {
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  tv: "Mozilla/5.0 (Linux; Android 11; MiTV-AXSO0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};
// (each test opens browsers of its own, one per device)
const test = (name, fn) => ui.test(name, (h) => fn({ srv: h.srv, browser: h.context.browser() }));
const broken = [];
const get = (srv, url, opts = {}) => fetch(srv.url + url, { redirect: "manual", ...opts });
// a browser of that device, on the page
const visit = async (browser, srv, ua, { path: at = "/install", touch = 0, ...opts } = {}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: UA[ua], serviceWorkers: "block", ...opts });
  await context.addInitScript((n) => { try { Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => n, configurable: true }); } catch {} }, touch);
  const page = await context.newPage();
  page.on("pageerror", (e) => broken.push(`${ua}: ${e}`));
  await page.goto(srv.url + at, { waitUntil: "load" });
  return page;
};
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, touch: 5 };
const seen = (page) => page.$$eval(".here", (els) => els.filter((e) => e.offsetParent).map((e) => e.dataset.for));
const lines = (page) => page.$$eval(".way", (els) => els.filter((e) => e.offsetParent).map((e) => e.id));
const white = (page) => page.$$eval(".btn-primary", (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
// an Android phone build on the instance (any APK: its version is read out of the file)
const withPhone = async (srv, fn) => {
  const file = path.join(srv.code, "public", "aurora-phone.apk");
  fs.copyFileSync(APK, file);
  try { await fn(); } finally { fs.rmSync(file, { force: true }); }
};

test("signed out, where everybody signs in: the page opens, complete, with the versions there are", async ({ srv }) => {
  assert.equal((await get(srv, "/api/library")).status, 401, "the wall is up");
  const res = await get(srv, "/install");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("vary") || "", /User-Agent/i, "a cache keeps one per device");
  const html = await res.text();
  assert.ok(html.includes(PKG.version) && html.includes(TV_V));
  assert.ok(!/\{\{|undefined/.test(html), "every token was filled");
  assert.ok(!/aurora-sky/.test(html), "the old sky is gone");
  const changes = await (await get(srv, "/install/changes")).text();
  assert.ok(changes.includes(NOTE) && !/\{\{|undefined/.test(changes));
});

test("nothing about the household: no names, no titles, no note or card that names them", async ({ srv }) => {
  for (const url of ["/install", "/install/changes"]) {
    const html = await (await get(srv, url)).text();
    for (const w of [...PEOPLE, ...TITLES]) assert.ok(!new RegExp(w, "i").test(html), `${url} says ${w}`);
  }
  assert.ok((await (await get(srv, "/install")).text()).includes(CARD), "the card that names no one is shown");
});

test("each device gets its own first screen, one white button at most, and only the others below", async ({ srv, browser }) => {
  await withPhone(srv, async () => {
    for (const [ua, opts, here, button, others] of [
      ["windows", {}, "computer", ["Open Aurora"], ["tv", "android", "ios"]],
      ["mac", {}, "computer", ["Open Aurora"], ["tv", "android", "ios"]],
      ["mac", { touch: 5 }, "iphone ipad", [], ["tv", "android", "computer"]], // (an iPad says it is a Mac)
      ["iphone", PHONE, "iphone ipad", [], ["tv", "android", "computer"]],
      ["android", PHONE, "android", ["Download"], ["tv", "ios", "computer"]],
      ["tv", { viewport: { width: 960, height: 540 } }, "tv", ["Download"], ["android", "ios", "computer"]],
    ]) {
      const page = await visit(browser, srv, ua, opts);
      assert.deepEqual(await seen(page), [here], ua);
      assert.deepEqual(await white(page), button, ua);
      assert.deepEqual(await lines(page), others, ua);
      // the button, or the first of the three taps, is there without scrolling
      const low = await page.evaluate(() => { const e = [...document.querySelectorAll(".btn-primary, .here .taps li")].find((x) => x.offsetParent); return e.getBoundingClientRect().bottom <= innerHeight; });
      assert.ok(low, `${ua}: what to press is on the first screen`);
      await page.context().close();
    }
  });
});

test("a TV starts on its button, and one press downloads Aurora-TV-<version>.apk, the right bytes", async ({ srv, browser }) => {
  const page = await visit(browser, srv, "tv", { viewport: { width: 960, height: 540 } });
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === "tv-get");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  assert.equal(dl.suggestedFilename(), `Aurora-TV-${TV_V}.apk`);
  assert.equal(sha(await dl.path()), sha(APK));
  await dl.delete();
  // the checksum of that very file, tucked away (worked out in the background after a new build)
  for (let i = 0; i < 100 && !(await page.locator("#sha-tv").count()); i++) { await new Promise((r) => setTimeout(r, 200)); await page.reload(); }
  assert.equal(await page.isVisible("#sha-tv"), false);
  await page.click(".sums summary");
  assert.equal(await page.innerText("#sha-tv"), sha(APK));
  await page.context().close();
  // Safari goes by the server's word alone
  const head = await get(srv, "/download/tv/latest", { method: "HEAD", headers: { "User-Agent": UA.iphone } });
  assert.equal(head.headers.get("content-disposition"), `attachment; filename="Aurora-TV-${TV_V}.apk"`);
});

test("an Android phone downloads its own app; before there is one it is sent to the website", async ({ srv, browser }) => {
  let page = await visit(browser, srv, "android", PHONE);
  assert.deepEqual(await white(page), ["Open Aurora"]);
  await page.context().close();
  await withPhone(srv, async () => {
    page = await visit(browser, srv, "android", PHONE);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".btn-primary:visible").tap()]);
    assert.equal(dl.suggestedFilename(), `Aurora-Phone-${TV_V}.apk`);
    assert.equal(sha(await dl.path()), sha(APK));
    await dl.delete();
    await page.context().close();
    assert.match((await get(srv, "/download/phone", { method: "HEAD" })).headers.get("content-disposition"), /attachment; filename="aurora-phone\.apk"/);
  });
});

test("the other screens open in place, by a link to them too, with this server's address and a code to scan", async ({ srv, browser }) => {
  const page = await visit(browser, srv, "windows", { path: "/install#tv" });
  await page.waitForFunction(() => document.querySelector("#tv").open);
  const host = new URL(srv.url).host;
  assert.ok((await page.innerText("#tv")).includes(`${host}/download`));
  assert.equal(await page.locator("#tv .qr svg").getAttribute("aria-label"), `QR code for ${srv.url}/download`);
  // by keyboard: the next line opens with Enter
  await page.focus("#android summary");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#android .qr svg");
  assert.equal(await page.locator("#android .qr svg").getAttribute("aria-label"), `QR code for ${srv.url}/install`);
  await page.context().close();
});

test("without JavaScript: the right button, the steps and the address are all there", async ({ srv, browser }) => {
  const context = await browser.newContext({ ...PHONE, touch: undefined, javaScriptEnabled: false, userAgent: UA.iphone });
  const page = await context.newPage();
  await page.goto(`${srv.url}/install`);
  await page.locator(".here .taps", { hasText: "Add to Home Screen" }).first().waitFor();
  await page.click("#tv summary");
  await page.locator("#tv strong", { hasText: `${new URL(srv.url).host}/download` }).waitFor();
  await context.close();
});

test("every picture loads, has its size and its words; nothing is wider than the window, 390 to 1920", async ({ srv, browser }) => {
  for (const [w, h] of [[390, 844], [768, 1024], [960, 540], [1440, 900], [1920, 1080]]) {
    const page = await visit(browser, srv, w < 760 ? "android" : "windows", { viewport: { width: w, height: h } });
    await page.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; for (const i of document.images) i.loading = "eager"; });
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    const bad = await page.evaluate(() => [...document.images].filter((i) => i.offsetParent && !(i.naturalWidth && i.alt && i.getAttribute("width") && i.getAttribute("height"))).map((i) => i.src));
    assert.deepEqual(bad, [], `${w}px`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `${w}px: ${wide}px too wide`);
    await page.context().close();
  }
  assert.deepEqual(broken, [], "no script on the page failed, on any device above");
});

ui.run({ concurrency: 1 });
