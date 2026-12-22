// "Problem with this copy? → Get another version" in the web app: the title
// page of a film you own, an episode's sources (hold the episode), the
// player's menu — desktop and phone, both looks.
//
// The private instance cannot download anything (no network, no torrent),
// so the answers that would need one are stubbed in the browser with the
// exact shapes src/media/replace.js sends: the source list, the request, the
// cancel. What the server can answer offline — the sheet's opening question
// (the copy, the reasons, who may) and its refusals — is the real server's.
// The replacement itself (the swap, the id, the carry-over) is tested in
// test/replace-version.test.js.
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, PHONE, DESKTOP, player, assertNoHorizontalOverflow, certificatesSeed } = require("./helpers");

const SHOTS = path.join(__dirname, "..", "..", "docs", "qa", "replace-version");
const shot = async (page, name) => {
  if (!process.env.REPLACE_SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(450); // (past the sheet's fade-in)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
};

const ui = suite({
  // (a kids profile only opens a title rated for it)
  server: { seed: { "cache/certificates.json": certificatesSeed({ film1: 0, show: 7, film2: 18 }) } },
  setup: async (srv) => {
    srv.profiles.kid = await srv.api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  },
});

const HASH = (c) => String(c).repeat(40);
const stream = (c, over = {}) => ({
  infoHash: HASH(c), fileIdx: 0, quality: "1080p", qualityLabel: "1080p", sizeBytes: 2.1e9, sizeString: "2.1 GB", seeders: 120,
  provider: "TestProv", release: `Test.Film.One.2020.1080p.WEB-${c.toUpperCase()}`, cam: false, dubbed: false, languages: [], tags: [], pack: false, ...over,
});
const STREAMS = [
  stream("b", { recommended: true }),
  stream("c", { quality: "720p", qualityLabel: "720p", sizeBytes: 9e8, seeders: 40, release: "Test.Film.One.2020.720p.BluRay" }),
  stream("d", { release: "Test.Film.One.2020.1080p.HC", badHere: { reason: "burned", label: "Burned-in subtitles" } }),
];

// The answers a real download would need, stubbed: GET …/sources, POST, POST …/cancel.
const stubReplace = async (page, { streams = STREAMS, active = null } = {}) => {
  const calls = { posts: [], cancels: [] };
  let live = active;
  await page.route((url) => /^\/api\/replace\/[^/]+\/sources$/.test(url.pathname), (route) => route.fulfill({ json: { streams, current: { quality: "1080p", sizeBytes: 1.5e9, release: "Test.Film.One.2020.1080p.HC.WEB" } } }));
  await page.route((url) => /^\/api\/replace\/[^/]+\/cancel$/.test(url.pathname), (route) => {
    calls.cancels.push(JSON.parse(route.request().postData() || "{}"));
    live = null;
    route.fulfill({ json: { ok: true } });
  });
  await page.route((url) => /^\/api\/replace\/[^/]+$/.test(url.pathname), async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const body = JSON.parse(req.postData() || "{}");
      calls.posts.push({ url: req.url(), body });
      live = { id: "r1", libraryId: "x", reason: body.reason, reasonLabel: { burned: "Burned-in subtitles", picture: "Bad picture", sound: "Bad sound", language: "Wrong language", other: "Other" }[body.reason], status: "approved", phase: null, progress: 0, waiting: false, jobId: "j1", by: "me", mine: true };
      return route.fulfill({ json: { ok: true, replacement: live, job: { id: "j1", status: "approved" } } });
    }
    if (!live) return route.fallback(); // the real server answers what it can
    const real = await route.fetch();
    const json = await real.json();
    return route.fulfill({ json: { ...json, active: live, can: false, code: "busy" } });
  });
  return calls;
};

const sheet = ".replace-wrap .replace-copy";
const openFromTitle = async (page) => {
  await page.waitForSelector('[data-ui="detail.replace"]');
  await page.click('[data-ui="detail.replace"]');
  await page.waitForSelector(`${sheet} [data-ui="replace.reason"]`);
};

for (const [vp, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${vp}: a film you own — say what's wrong, pick another version, it is on its way; Cancel keeps the copy`, { viewport }, async ({ page, api, signIn, freshProfile, goto, lib }) => {
    const me = await freshProfile();
    const calls = await stubReplace(page);
    await signIn(me);
    await goto(`#/movie/${lib.film1.id}`);
    const line = page.locator('[data-ui="detail.replace"]');
    await line.waitFor();
    assert.match(await line.innerText(), /Problem with this copy\?\s*Get another version/);
    await line.evaluate((n) => n.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const seen = await line.evaluate((n) => {
      const r = n.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: r.top, bottom: r.bottom, h: innerHeight, mine: !!hit && n.contains(hit), what: hit ? hit.className : null };
    });
    assert.ok(seen.mine && seen.top >= 0 && seen.bottom <= seen.h, `the line can be seen and pressed: ${JSON.stringify(seen)}`);
    await shot(page, `${vp}-1-title`);
    await openFromTitle(page);

    // step 1: what is wrong — the real server's reasons
    const card = page.locator(sheet);
    assert.match(await card.innerText(), /What's wrong with this copy\?/);
    const reasons = await page.locator(`${sheet} [data-ui="replace.reason"]`).allInnerTexts();
    assert.deepEqual(reasons, ["Burned-in subtitles", "Bad picture", "Bad sound", "Wrong language", "Other"]);
    // (the sheet moves focus 40 ms after it paints — replaceCopy.js focusFirst — so wait for it:
    // read at once, a loaded machine still had it on the opener now and then)
    await page.waitForFunction(() => document.activeElement && document.activeElement.textContent === "Burned-in subtitles", null, { timeout: 3000 }).catch(() => {});
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.textContent), "Burned-in subtitles", "focus lands on the first reason");
    if (vp === "phone") await assertNoHorizontalOverflow(page, "the reasons sheet");
    await shot(page, `${vp}-2-reasons`);

    // step 2: the other versions
    await page.click(`${sheet} [data-ui="replace.reason"]:has-text("Burned-in subtitles")`);
    await page.waitForSelector(`${sheet} [data-ui="replace.pick"]`);
    assert.match(await card.innerText(), /Get another version/);
    assert.match(await card.innerText(), /Your copy stays playable until the new one is in\./);
    const rows = page.locator(`${sheet} [data-ui="replace.pick"]`);
    assert.equal(await rows.count(), 3);
    assert.match(await rows.nth(0).innerText(), /★ BEST/);
    assert.match(await rows.nth(0).innerText(), /1080p · 2\.\d GB · 120 seeders · TestProv/);
    assert.match(await rows.nth(2).innerText(), /Reported here: Burned-in subtitles/);
    if (vp === "phone") await assertNoHorizontalOverflow(page, "the versions sheet");
    await shot(page, `${vp}-3-versions`);

    // Back goes to the reasons, not out of the sheet
    await page.click(`${sheet} .rc-back`);
    await page.waitForSelector(`${sheet} [data-ui="replace.reason"]`);
    await page.click(`${sheet} [data-ui="replace.reason"]:has-text("Burned-in subtitles")`);
    await page.waitForSelector(`${sheet} [data-ui="replace.pick"]`);
    await page.fill(`${sheet} .rc-note`, "white letters over the picture");
    await rows.nth(0).click();
    await page.waitForSelector(`${sheet} [data-ui="replace.cancel"]`);
    assert.equal(calls.posts.length, 1);
    const sent = calls.posts[0];
    assert.ok(sent.url.includes(`/api/replace/${lib.film1.id}`));
    assert.equal(sent.body.profile, me.id);
    assert.equal(sent.body.reason, "burned");
    assert.equal(sent.body.note, "white letters over the picture");
    assert.deepEqual(sent.body.source, { infoHash: HASH("b"), fileIdx: 0 });
    const text = await card.innerText();
    assert.match(text, /Another version is on its way/);
    assert.match(text, /Queued to download/);
    assert.match(text, /Reason: Burned-in subtitles/);
    assert.match(await page.locator(".toast").last().innerText(), /Getting another version — your copy stays playable until it's in\./);
    await shot(page, `${vp}-4-on-its-way`);

    // Cancel — keep this copy: asked first, nothing is sent until the answer
    await page.click(`${sheet} [data-ui="replace.cancel"]`);
    const ask = page.locator(".modal-backdrop:not(.replace-wrap) .confirm-sheet");
    await ask.waitFor();
    assert.match(await ask.innerText(), /Cancel this version\?/);
    assert.equal(calls.cancels.length, 0);
    await ask.locator("button", { hasText: "Cancel — keep this copy" }).click();
    await page.waitForSelector(".replace-wrap", { state: "detached" });
    assert.equal(calls.cancels.length, 1);
    assert.equal(calls.cancels[0].profile, me.id);
    await page.waitForFunction(() => /Cancelled — your copy stays as it was\./.test(document.body.innerText));
  });
}

ui.test("the player's menu: “Problem with this copy?” opens the sheet over the film", async ({ page, srv, signIn, freshProfile, lib }) => {
  await stubReplace(page);
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  const items = await player.menu(page, "Settings");
  const entry = items.find((i) => i.text === "Problem with this copy?");
  assert.ok(entry, `the menu has the entry: ${JSON.stringify(items.map((i) => i.text))}`);
  assert.equal(entry.tag, "Get another version");
  await page.click('.player .menu [data-ui="player.replace"]');
  await page.waitForSelector(`${sheet} [data-ui="replace.reason"]`);
  assert.match(await page.locator(sheet).innerText(), /Test Film One/);
  await shot(page, "desktop-glass-7-player");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".replace-wrap", { state: "detached" });
  assert.ok(await page.locator(".player video").count(), "the player is still there");
});

ui.test("a kids profile: no entry on the title page, and the server refuses it", { allow: [/Failed to load resource.*403.*\/api\/replace\//] }, async ({ page, api, signIn, goto, lib, profiles }) => {
  await signIn(profiles.kid);
  await goto(`#/movie/${lib.film1.id}`);
  await page.waitForSelector(".detail-hero");
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-ui="detail.replace"]').count(), 0);
  const r = await api.call("GET", `/api/replace/${lib.film1.id}?profile=${profiles.kid.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.can, false);
  assert.equal(r.body.code, "kids");
  assert.equal(r.body.why, "A kids profile can't replace a copy.");
  const post = await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: profiles.kid.id, reason: "burned", source: { infoHash: HASH("b") } });
  assert.equal(post.status, 403);
  assert.equal(post.body.code, "kids");
});

ui.test("the real server: a grown-up may, a source the title does not offer is refused, nothing to cancel", async ({ api, freshProfile, lib }) => {
  const me = await freshProfile();
  const r = await api.call("GET", `/api/replace/${lib.film1.id}?profile=${me.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.can, true, JSON.stringify(r.body));
  assert.equal(r.body.item.title, "Test Film One");
  assert.equal(r.body.active, null);
  assert.equal(r.body.reasons.length, 5);
  const ep = await api.call("GET", `/api/replace/${lib.e2.id}?profile=${me.id}`);
  assert.equal(ep.body.item.type, "episode");
  assert.equal(ep.body.item.display, "Test Show · S1 E2");
  assert.equal((await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: me.id, reason: "nope", source: { infoHash: HASH("b") } })).body.code, "reason");
  // (offline: the source list cannot be fetched, so nothing can be checked against it — refused)
  const bad = await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: me.id, reason: "burned", source: { infoHash: HASH("b") } });
  assert.ok(bad.status >= 400 && ["provider", "source"].includes(bad.body.code), JSON.stringify(bad));
  assert.equal((await api.call("POST", `/api/replace/${lib.film1.id}/cancel`, { profile: me.id })).status, 404);
  assert.equal((await api.call("GET", "/api/replace/000000000000?profile=" + me.id)).status, 404);
  // the admin's list is there (empty: nothing was replaced)
  assert.deepEqual((await api.adminGet("/api/admin/replacements")).replacements, []);
  const people = await api.adminGet("/api/admin/people");
  assert.ok(people.people.every((p) => Array.isArray(p.replaced)), "every person's sheet carries their replaced copies");
});

ui.run({ concurrency: 2 });
