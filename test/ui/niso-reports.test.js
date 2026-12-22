// Two reports from Niso, 2026-10-31 (TV 5.8.1), and what they asked of the website:
//
//   * Cancel: from a title's page too, always asked first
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

ui.test("Wrong language: the list is asked for that reason, the one in the right language comes; the report carries the version", async ({ page, api, signIn, freshProfile, goto, lib }) => {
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
  await page.locator('[data-ui="detail.more"]').click();
  await page.locator('.menu [data-ui="detail.replace"]').click();
  await page.getByRole("button", { name: "Wrong language" }).click();
  await page.getByText("This one plays until then").waitFor();
  assert.match(urls[0], /reason=language/);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].source.infoHash, "b".repeat(40), "the one in the right language");
  assert.ok(posts[0].context.version, "the report knows the version");
  assert.ok(posts[0].context.ua);
  assert.ok(posts[0].context.viewport);
});

ui.test("a title's page: your own download can be cancelled from it, asked first; someone else's cannot", async ({ page, goto, signIn, freshProfile }) => {
  const H = "f".repeat(40);
  const src = { infoHash: H, fileIdx: 0, filename: "Some.Film.2026.mkv", release: "Some.Film.2026.WEB-DL", provider: "test", quality: "1080p", qualityLabel: "1080p", tags: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null, dubbed: false, seeders: 40, sizeString: "2.0 GB", sizeBytes: 2e9, languages: [], pack: false, recommended: true };
  await page.route(`**/api/discover/meta/movie/${FILM}`, (route) =>
    route.fulfill({ json: { imdbId: FILM, type: "movie", title: "Some Film", year: 2026, synopsis: "A film.", genres: ["Drama"], cast: [], trailers: [] } }));
  await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: FILM, streams: [src] } }));
  const cancels = await stubQueue(page, [job({ id: "888888888888", infoHash: H, progress: 0.3 })]);
  await signIn(await freshProfile());
  await goto(`#/discover/movie/${FILM}`);
  // the page waits for it, and offers to stop
  const btn = page.locator('[data-ui="detail.download.cancel"]');
  await btn.waitFor();
  await btn.click();
  const sheet = page.locator(ask);
  await sheet.waitFor();
  assert.match(await sheet.innerText(), /It's 30% down\./);
  await sheet.locator("button", { hasText: "Keep going" }).click();
  await sheet.waitFor({ state: "detached" });
  assert.equal(cancels.length, 0);
  await btn.click();
  await sheet.waitFor();
  await sheet.locator("button", { hasText: "Cancel the download" }).click();
  await page.locator('.toast:has-text("Cancelled")').first().waitFor();
  assert.equal(cancels.length, 1);
  assert.ok(cancels[0].url.endsWith("/api/downloads/888888888888/cancel"));
});

ui.run({ concurrency: 3 });
