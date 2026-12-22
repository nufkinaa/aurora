// Three reports from Niso, 2026-10-31 (TV 5.8.1), and what they asked of the website:
//
//   * how many downloads this person has, by where they are (a count: no limit)
//   * Cancel: from My downloads and from a title's page, always asked first
//   * "Wrong language → another version → canceled": a list that knows the reason,
//     a plain line for how the last try ended, the next candidates, and the report
//     carrying the client's version
//
// Nothing here downloads anything: the queue's and the sheet's answers are stubbed
// in the browser, in the shapes the server sends (test/replace-version.test.js and
// test/copylang.test.js hold the server's side).
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");

const ui = suite();

const FILM = "tt7700002";
const job = (over = {}) => ({
  id: "aaaaaaaaaaaa", infoHash: "a".repeat(40), fileIdx: 0, imdbId: FILM, title: "Some Film", label: "Some Film", type: "movie",
  season: null, episode: null, quality: "1080p", sizeBytes: 4e9, poster: null, provider: null,
  status: "downloading", phase: "downloading", copyProgress: null, progress: 0, downloadSpeed: 0, peers: 0,
  error: null, at: new Date().toISOString(), approvedAt: null, doneAt: null,
  holdReason: null, autoApproved: true, seenAt: null, smart: false, resolvedAt: null, libraryId: null,
  race: null, raceNote: null, mine: true, replaces: null, canceledBy: null, ...over,
});
const stubQueue = async (page, jobs) => {
  const cancels = [];
  await page.route((url) => url.pathname === "/api/downloads", (route) => route.fulfill({ json: jobs }));
  await page.route((url) => /^\/api\/downloads\/[^/]+\/cancel$/.test(url.pathname), (route) => {
    cancels.push({ url: route.request().url(), body: route.request().postDataJSON() });
    route.fulfill({ json: { ok: true } });
  });
  return cancels;
};
const ask = ".modal-backdrop:not(.replace-wrap) .confirm-sheet";

for (const [vp, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${vp}: My downloads counts this person's downloads, what is moving comes first, and Cancel always asks`, { viewport }, async ({ page, goto, signIn, freshProfile }) => {
    const running = job({ id: "111111111111", title: "Running Film", label: "Running Film", progress: 0.02 });
    const jobs = [
      job({ id: "000000000001", title: "Ready One", label: "Ready One", status: "done", libraryId: "lib1", doneAt: new Date().toISOString() }),
      job({ id: "000000000002", title: "Ready Two", label: "Ready Two", status: "done", libraryId: "lib2", doneAt: new Date().toISOString() }),
      running,
      job({ id: "222222222222", title: "Queued Film", label: "Queued Film", status: "approved", phase: null }),
      // somebody else's: not counted, no Cancel
      job({ id: "333333333333", title: "Dor's Film", label: "Dor's Film", mine: false, by: "Dor" }),
    ];
    const cancels = await stubQueue(page, jobs);
    await signIn(await freshProfile());
    await goto("#/downloads");
    await page.waitForSelector('.dl-row[data-id="111111111111"]');
    assert.equal((await page.locator(".dl-summary").innerText()).trim(), "1 downloading · 1 queued · 2 ready");
    // moving, then waiting, then what is ready
    const sections = await page.locator(".dl-moving h2, .dl-queued h2, .dl-ready h2").allInnerTexts();
    assert.deepEqual(sections.map((s) => s.replace(/\d+/g, "").trim()), ["Downloading now", "Waiting", "Ready to play"]);
    assert.equal(await page.locator('.dl-row[data-id="333333333333"] button', { hasText: "Cancel" }).count(), 0, "someone else's stays theirs");

    // 2%: it used to go straight through
    const btn = page.locator('.dl-row[data-id="111111111111"] [data-ui="downloads.cancel"]');
    await btn.click();
    const sheet = page.locator(ask);
    await sheet.waitFor();
    assert.match(await sheet.innerText(), /Cancel “Running Film”\?/);
    assert.match(await sheet.innerText(), /It's 2% down\./);
    await sheet.locator("button", { hasText: "Keep going" }).click();
    await sheet.waitFor({ state: "detached" });
    assert.equal(cancels.length, 0);
    await page.waitForFunction(() => !document.querySelector('.dl-row[data-id="111111111111"] [data-ui="downloads.cancel"]').disabled);

    // a queued one asks too
    await page.locator('.dl-row[data-id="222222222222"] [data-ui="downloads.cancel"]').click();
    await sheet.waitFor();
    assert.match(await sheet.innerText(), /You can always ask for it again\./);
    await sheet.locator("button", { hasText: "Cancel the download" }).click();
    await page.locator('.toast:has-text("Cancelled “Queued Film”")').first().waitFor();
    assert.equal(cancels.length, 1);
    assert.ok(cancels[0].url.endsWith("/api/downloads/222222222222/cancel"));
    assert.ok(cancels[0].body.profile, "the profile goes with it");
  });
}

ui.test("Wrong language: the sheet asks for that list, says what it left out, marks the language; the report carries the version", async ({ page, api, signIn, freshProfile, goto, lib }) => {
  const stream = (c, o = {}) => ({ infoHash: String(c).repeat(40), fileIdx: 0, quality: "1080p", qualityLabel: "1080p", sizeBytes: 2e9, seeders: 90, provider: "x", release: `Test.Film.One.${c}`, ...o });
  const urls = [];
  const posts = [];
  await page.route((url) => /^\/api\/replace\/[^/]+\/sources$/.test(url.pathname), (route) => {
    urls.push(route.request().url());
    route.fulfill({ json: {
      streams: [stream("b", { recommended: true, langFit: "right", langLabel: "English" }), stream("c", { langFit: "unknown", langLabel: null }), stream("d", { langFit: "other", langLabel: "Hindi", tried: { status: "canceled", label: "Tried here: cancelled" } })],
      note: "Versions in English first. 2 in Russian left out.",
      current: { quality: "1080p", sizeBytes: 1.5e9, release: "Test.Film.One.RUS" },
    } });
  });
  await page.route((url) => /^\/api\/replace\/[^/]+$/.test(url.pathname), async (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, replacement: { id: "r1", reason: "language", reasonLabel: "Wrong language", status: "approved", progress: 0, mine: true }, job: { id: "j1", status: "approved" } } });
    }
    return route.fallback();
  });
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await page.click('[data-ui="detail.replace"]');
  const sheet = ".replace-wrap .replace-copy";
  await page.click(`${sheet} [data-ui="replace.reason"]:has-text("Wrong language")`);
  await page.waitForSelector(`${sheet} [data-ui="replace.pick"]`);
  assert.match(urls[0], /reason=language/);
  const text = await page.locator(sheet).innerText();
  assert.match(text, /Versions in English first\. 2 in Russian left out\./);
  assert.match(text, /Tried here: cancelled/);
  assert.equal(await page.locator(`${sheet} .rc-lang`).first().innerText(), "English");
  await page.locator(`${sheet} [data-ui="replace.pick"]`).first().click();
  await page.waitForSelector(`${sheet} [data-ui="replace.cancel"]`);
  assert.equal(posts.length, 1);
  assert.ok(posts[0].context.version, "the report knows the version");
  assert.ok(posts[0].context.ua);
  assert.ok(posts[0].context.viewport);

  // the first focus is Close, not Cancel: a stray Enter must not end it
  await page.waitForFunction(() => document.activeElement && document.activeElement.textContent === "Close");
});

ui.run({ concurrency: 3 });
