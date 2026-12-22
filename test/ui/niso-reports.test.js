// Three reports from Niso, 2026-10-31 (TV 5.8.1), and what they asked of the website:
//
//   * "Wrong language → another version → canceled": a list that knows the reason,
//     a plain line for how the last try ended, the next candidates, and the report
//     carrying the client's version
//
// Nothing here downloads anything: the queue's and the sheet's answers are stubbed
// in the browser, in the shapes the server sends (test/replace-version.test.js and
// test/copylang.test.js hold the server's side).
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();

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
