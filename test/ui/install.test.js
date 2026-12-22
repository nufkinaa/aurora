// /install — the public product page (public/install.html, src/lib/installpage.js):
// open to anyone, also on a server that requires sign-in; shows every app's
// version and how to install it; says nothing about the household; and
// leaves /download (what TVs and the Downloader app use) exactly as it was.
// Its Download section (src/lib/releases.js): a tile per release that can be
// had, one click = the file by name (/download/<id>/latest), Verify with its
// SHA-256, the visitor's own device first, 320–1920 px, by keyboard.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const REPO = path.join(__dirname, "..", "..");
const APK = path.join(REPO, "public", "aurora-tv.apk");
const PKG = require(path.join(REPO, "package.json"));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// People whose names must never reach the page, and a release note that
// names them and a library title (the CHANGELOG the instance reads is its own
// copy: the note is added there, beside a line that must still show).
const PEOPLE = ["Zelphine", "Quorrow"];
const NOTE_KEPT = "The remote now remembers the last TV it controlled.";

const ui = suite({
  server: { ownCode: true }, // (builds and a release note are put into its public/ and CHANGELOG)
  setup: async (srv) => {
    // the published TV build, as the live server has it (the instance leaves the 45 MB file out)
    fs.copyFileSync(APK, path.join(srv.code, "public", "aurora-tv.apk"));
    for (const name of PEOPLE) srv.profiles[name] = await srv.api.createProfile(name, { open: true });
    const log = path.join(srv.code, "CHANGELOG.md");
    const text = fs.readFileSync(log, "utf8");
    const note = [
      "## 99.0.0 — 2099-01-01",
      "",
      `- **${NOTE_KEPT}**`,
      `- **Zelphine asked for this: Test Film One now starts faster.**`,
      `- **On Test Show every intro is now found.**`,
      "",
    ].join("\n");
    fs.writeFileSync(log, text.replace(/\n## /, `\n${note}\n## `));
    await srv.api.adminPost("/api/admin/auth-mode", { mode: "closed" });
  },
});

const get = (srv, url, opts = {}) => fetch(srv.url + url, { redirect: "manual", ...opts });

// ---- the Download section (lib/releases.js) ----
const TV_V = require(path.join(REPO, "src", "lib", "apkinfo")).read(APK, { hash: false }).versionName;
const UA = {
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  googletv: "Mozilla/5.0 (Linux; Android 11; MiTV-AXSO0 Build/RTM6.230109.067; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Safari/537.36 GoogleTV",
};
// the browser says it is that device (navigator.userAgent included), before the page loads
const asDevice = async (page, ua) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setUserAgentOverride", { userAgent: ua });
  // a Mac has no touch screen (a "Macintosh" with one is an iPad), whatever this machine has
  await page.addInitScript((touch) => { try { Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => touch, configurable: true }); } catch {} }, /Mobile|iPhone|Android/.test(ua) ? 5 : 0);
};
// The page once every published file's checksum is known (worked out in the
// background after a new build; until then the page is not kept).
const settled = async (srv, ids = ["tv"]) => {
  const end = Date.now() + 30000;
  for (;;) {
    const html = await (await get(srv, "/install")).text();
    if (ids.every((id) => html.includes(`id="sha-${id}"`))) return html;
    if (Date.now() > end) throw new Error(`no checksum on the page for ${ids.join(", ")}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};
const tiles = (page) => page.$$eval("#dl-grid > .dl", (els) => els.map((e) => ({ id: e.dataset.id, here: e.classList.contains("here") })));
// an Android phone build on the instance (any APK: the version is read out of the file)
const publishPhone = async (srv) => {
  fs.copyFileSync(APK, path.join(srv.code, "public", "aurora-phone.apk"));
  fs.writeFileSync(path.join(srv.code, "public", "phone-version.json"), JSON.stringify({ date: "2099-02-03" }));
  await new Promise((r) => setTimeout(r, 2100)); // (the page is kept two seconds)
  await settled(srv, ["tv", "phone"]);
};
const unpublishPhone = async (srv) => {
  fs.rmSync(path.join(srv.code, "public", "aurora-phone.apk"), { force: true });
  fs.rmSync(path.join(srv.code, "public", "phone-version.json"), { force: true });
  await new Promise((r) => setTimeout(r, 2100));
};

ui.test("signed out, on a server that requires sign-in: the page opens and shows the apps' versions", async ({ srv }) => {
  const res = await get(srv, "/install");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  const html = await res.text();
  // (the wall really is up: data needs a session)
  assert.equal((await get(srv, "/api/library")).status, 401);
  const tv = await (await get(srv, "/tv-version.json")).json();
  assert.ok(tv.versionName, "the TV build announces a version");
  assert.ok(html.includes(`Android TV <b>${tv.versionName}</b>`), "the hero names the TV app's version");
  assert.match(html, new RegExp(`Version ${tv.versionName.replace(/\./g, "\\.")} · <time datetime="\\d{4}-\\d{2}-\\d{2}">`), "the TV card has the version and its date");
  assert.ok(html.includes(`Website <b>${PKG.version}</b>`), "the hero names the website's version");
  assert.ok(html.includes(`>Coming soon<`), "no phone build yet: the phone slot says so");
  assert.ok(!/\{\{/.test(html), "every token was filled");
  // the stylesheets carry their content hash like every other shell's
  assert.match(html, /href="\/css\/install\.css\?v=[0-9a-f]{10}"/);
  // and the full list
  const changes = await get(srv, "/install/changes");
  assert.equal(changes.status, 200);
  assert.ok((await changes.text()).includes(NOTE_KEPT));
});

ui.test("the page says nothing about the household: no profile names, no library titles, no notes that name them", async ({ srv }) => {
  // the private instance's library, and its people
  const titles = ["Test Film One", "Test Film Two", "Test Show"];
  for (const url of ["/install", "/install/changes"]) {
    const html = await (await get(srv, url)).text();
    for (const n of PEOPLE) assert.ok(!new RegExp(`\\b${n}\\b`, "i").test(html), `${url} names the profile ${n}`);
    for (const t of titles) assert.ok(!html.includes(t), `${url} names the library title ${t}`);
    assert.ok(html.includes(NOTE_KEPT), `${url}: the note that names no one is shown`);
    // nothing but the page itself: no data from the API in it
    assert.ok(!/"(profiles|movies|shows)"\s*:/.test(html), `${url} carries data`);
  }
});

ui.test("desktop: every picture loads, the QR code is drawn for this server's /download, tabs switch, nothing overflows", async ({ page, srv }) => {
  const missing = [];
  page.on("response", (r) => { if (r.status() >= 400) missing.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${srv.url}/install`, { waitUntil: "load" });
  // every lazy picture, by scrolling the page through
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += innerHeight * 0.7) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); }
  });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20000 });
  const imgs = await page.evaluate(() => [...document.images].map((i) => ({ src: i.currentSrc, w: i.naturalWidth, alt: i.getAttribute("alt"), lazy: i.loading, width: i.getAttribute("width"), height: i.getAttribute("height") })));
  assert.ok(imgs.length >= 12, `${imgs.length} pictures`);
  for (const i of imgs) {
    assert.ok(i.w > 0, `${i.src} did not load`);
    assert.ok(i.alt !== null, `${i.src} has no alt`);
    assert.ok(i.width && i.height, `${i.src} has no size (layout would shift)`);
  }
  // the browser picked a modern format
  assert.ok(imgs.some((i) => /\.(avif|webp)$/.test(i.src)));
  assert.deepEqual(missing, [], "nothing on the page is missing");
  // the QR
  const qr = await page.locator("#qr svg").getAttribute("aria-label");
  assert.equal(qr, `QR code for ${srv.url}/download`);
  assert.ok(await page.locator("#qr svg path").count());
  // the address to type, as this browser reached the server
  assert.equal(await page.textContent("#tv-addr"), `${new URL(srv.url).host}/download`);
  // the tabs: one panel at a time, arrows move between them
  await page.click("#tab-tv");
  assert.equal(await page.isVisible("#notes-tv"), true);
  assert.equal(await page.isVisible("#notes-web"), false);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getAttribute("#tab-web", "aria-selected"), "true");
  assert.equal(await page.isVisible("#notes-web"), true);
  // the Download button is the very /download
  assert.equal(await page.getAttribute("#tv-download", "href"), "/download");
  for (const w of [1024, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 900 });
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
    assert.ok(m.sw <= m.iw, `${w}px: the page is ${m.sw}px wide`);
  }
});

ui.test("the phone slot lights up by itself once an Android phone build is published", async ({ page, srv }) => {
  const apk = path.join(srv.code, "public", "aurora-phone.apk");
  const json = path.join(srv.code, "public", "phone-version.json");
  fs.copyFileSync(APK, apk); // (any APK: the version is read out of the file)
  fs.writeFileSync(json, JSON.stringify({ date: "2099-02-03" }));
  try {
    await new Promise((r) => setTimeout(r, 2100)); // (the page is kept two seconds)
    await page.goto(`${srv.url}/install`, { waitUntil: "load" });
    assert.equal(await page.getAttribute("#android", "data-state"), "ready");
    assert.ok(await page.locator('#android a[href="/download/phone"]').isVisible());
    assert.equal(await page.locator("#android .soon-badge").isVisible(), false);
    assert.match(await page.textContent("#android .ver"), /Version \d+\.\d+\.\d+ · February 3, 2099/);
  } finally {
    fs.rmSync(apk, { force: true });
    fs.rmSync(json, { force: true });
  }
});

ui.test("desktop Chrome: one click on the TV tile downloads Aurora-TV-<version>.apk, the right bytes; Verify shows the same SHA-256", async ({ page, srv }) => {
  await settled(srv);
  await asDevice(page, UA.windows);
  await page.goto(`${srv.url}/install`, { waitUntil: "load" });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('.dl[data-id="tv"] .dl-hit')]);
  assert.equal(dl.suggestedFilename(), `Aurora-TV-${TV_V}.apk`);
  const got = sha(fs.readFileSync(await dl.path()));
  assert.equal(got, sha(fs.readFileSync(APK)));
  await dl.delete();
  // Verify: closed until asked, then the checksum of that very file
  const sum = page.locator('.dl[data-id="tv"] .dl-sum');
  assert.equal(await sum.isVisible(), false);
  await page.click('.dl[data-id="tv"] .dl-verify summary');
  assert.equal(await sum.isVisible(), true);
  assert.equal((await page.textContent("#sha-tv")).trim(), got);
  assert.ok((await sum.textContent()).includes(`Aurora-TV-${TV_V}.apk`));
  // the panel stays inside its tile
  const [t, p] = await Promise.all([page.locator('.dl[data-id="tv"]').boundingBox(), sum.boundingBox()]);
  assert.ok(p.x >= t.x && p.y >= t.y && p.x + p.width <= t.x + t.width + 0.5 && p.y + p.height <= t.y + t.height + 0.5, "the checksum panel stays within its tile");
  // "Release notes" opens What's new on that app's tab
  await page.click('.dl[data-id="web"] a[data-notes]');
  assert.equal(await page.getAttribute("#tab-web", "aria-selected"), "true");
  await page.click('.dl[data-id="tv"] a[data-notes]');
  assert.equal(await page.getAttribute("#tab-tv", "aria-selected"), "true");
  assert.equal(await page.isVisible("#notes-tv"), true);
});

ui.test("Chrome on an Android phone: once a phone build is published its tile comes first and one tap downloads Aurora-Phone-<version>.apk", { viewport: { width: 390, height: 844 } }, async ({ page, srv }) => {
  await publishPhone(srv);
  try {
    await asDevice(page, UA.android);
    await page.goto(`${srv.url}/install`, { waitUntil: "load" });
    const list = await tiles(page);
    assert.deepEqual(list.map((x) => x.id), ["phone", "tv", "ios", "web"]);
    assert.equal(list[0].here, true);
    assert.ok(!(await page.textContent(".dl-later")).includes("Android phone"), "no longer on the Coming later line");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.tap('.dl[data-id="phone"] .dl-hit')]);
    assert.equal(dl.suggestedFilename(), `Aurora-Phone-${TV_V}.apk`);
    assert.equal(sha(fs.readFileSync(await dl.path())), sha(fs.readFileSync(APK)));
    await dl.delete();
    assert.equal((await page.textContent("#sha-phone")).trim(), sha(fs.readFileSync(APK)));
    // and the old door is as it was
    assert.match((await get(srv, "/download/phone", { method: "HEAD" })).headers.get("content-disposition"), /attachment; filename="aurora-phone\.apk"/);
  } finally {
    await unpublishPhone(srv);
  }
});

ui.test("Safari on an iPhone (as far as Chrome can stand in): its own tile leads to the Home Screen steps; a file link downloads on the server's word alone", { viewport: { width: 390, height: 844 } }, async ({ page, srv }) => {
  await settled(srv);
  await asDevice(page, UA.iphone);
  await page.goto(`${srv.url}/install`, { waitUntil: "load" });
  assert.equal((await tiles(page))[0].id, "ios");
  await page.click('.dl[data-id="ios"] .dl-hit');
  await page.waitForFunction(() => location.hash === "#ios");
  // (Safari honours Content-Disposition with or without the download
  // attribute: the response names the file by itself, whoever asks)
  const res = await get(srv, "/download/tv/latest", { method: "HEAD", headers: { "User-Agent": UA.iphone } });
  assert.equal(res.headers.get("content-disposition"), `attachment; filename="Aurora-TV-${TV_V}.apk"`);
});

ui.run({ concurrency: 1 });
