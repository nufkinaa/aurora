// "Has it really come out, and is there a good copy?" on a film's page (elia,
// 2026-10-26: "You immediately run to download it even if it's a CAM").
//
//   * only cinema recordings: the page says so, Play asks first, and nothing
//     is fetched until the person says yes
//   * good copies too: Play takes the best one, never the cinema recording,
//     however well it is shared, and asks nothing
//
// The private instance has no network: the film's metadata and its sources
// are answered here, in the shapes the server sends (test/releasekind.test.js
// pins those), and every POST to the downloads API is caught.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();

const FILM = "tt7700001";
const LINE = "Not out in good quality yet";
const src = (c, o = {}) => ({
  infoHash: String(c).repeat(40), fileIdx: 0, filename: "Nowhere.Film.2026.mkv", release: "Nowhere.Film.2026.WEB-DL",
  provider: "test", quality: "1080p", qualityLabel: "1080p", tags: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null,
  dubbed: false, seeders: 40, sizeString: "2.0 GB", sizeBytes: 2e9, languages: ["EN"], pack: false, ...o,
});
const CAM = src("c", { release: "Nowhere.Film.2026.HDCAM", cam: true, prerelease: "cam", badge: "CAM", warning: "CAM \u2014 filmed in a cinema", seeders: 2400 });

const open = async ({ page, goto, signIn, freshProfile }, streams, release) => {
  const posted = [];
  await page.route(`**/api/discover/meta/movie/${FILM}*`, (r) => r.fulfill({ json: { imdbId: FILM, type: "movie", title: "Nowhere Film", year: 2026, synopsis: "A film still in cinemas.", genres: ["Drama"], cast: [], trailers: [] } }));
  await page.route(/\/api\/torrents\/sources\?/, (r) => r.fulfill({ json: { imdbId: FILM, streams, ...(release ? { release } : {}) } }));
  await page.route(/\/api\/downloads(\?|$)/, (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ json: [] });
    const b = r.request().postDataJSON();
    posted.push(b.infoHash);
    return r.fulfill({ json: { job: { id: "job1", status: "approved", progress: 0, infoHash: b.infoHash, fileIdx: 0, imdbId: b.imdbId, title: b.title, type: "movie", mine: true } } });
  });
  await signIn(await freshProfile());
  await goto(`#/discover/movie/${FILM}`);
  return { posted, play: page.locator('[data-ui="detail.play"]') };
};

ui.test("only cinema recordings: the page says so, Play asks first, and only a yes fetches one", async (h) => {
  const { page } = h;
  const { posted, play } = await open(h, [CAM], { state: "early-only", line: LINE, note: "In cinemas since 3 Oct 2026" });
  await page.getByText(LINE).first().waitFor();
  await play.click();
  await page.getByRole("button", { name: "I'll wait" }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(posted, []);
  await play.click();
  await page.getByRole("button", { name: "Get it anyway" }).click();
  await page.getByRole("button", { name: "Keep browsing" }).waitFor();
  assert.deepEqual(posted, [CAM.infoHash]);
});

ui.test("good copies too: Play takes the best one and asks nothing", async (h) => {
  const best = src("g", { recommended: true, seeders: 12 });
  const { posted, play } = await open(h, [CAM, src("k", { hardsub: true, seeders: 800 }), best], { state: "good", line: null, note: null });
  await play.click();
  await h.page.getByRole("button", { name: "Keep browsing" }).waitFor();
  assert.deepEqual(posted, [best.infoHash]);
});

ui.test("an older server says only `cam`: still never fetched by itself", async (h) => {
  const { posted, play } = await open(h, [{ ...CAM, prerelease: undefined, badge: undefined, warning: undefined }]);
  await play.click();
  await h.page.getByRole("button", { name: "I'll wait" }).waitFor();
  assert.deepEqual(posted, []);
});

ui.run();
