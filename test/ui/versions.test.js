// Is a movie on the server, and what is it: the line on its page, the mark on
// its poster, and the versions window: groups, formats, and how many people
// share a file, in green, yellow and red.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();
const ID = "tt9000077";
const file = (n, more) => ({ infoHash: String(n).repeat(40).slice(0, 40), fileIdx: 0, filename: `Far.Film.${n}.mkv`, release: `Far.Film.${n}`, provider: null, tags: [], formats: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null, dubbed: false, languages: [], pack: false, ...more });
const FILES = [
  file(1, { quality: "1080p", seeders: 300, sizeBytes: 3e9, tags: ["WEB-DL", "H.264"], recommended: true }),
  file(2, { quality: "2160p", seeders: 12, sizeBytes: 9e9, tags: ["REMUX", "H.265"], formats: ["Dolby Vision", "HDR10", "Dolby Atmos"], languages: ["EN", "HE"] }),
  file(3, { quality: "720p", seeders: 2, sizeBytes: 7e8, formats: ["DTS"] }),
];
const far = async (page, streams = FILES) => {
  await page.route(/\/api\/discover\/meta/, (r) => r.fulfill({ json: { id: ID, imdbId: ID, type: "movie", title: "Far Film", year: 2020, runtime: "100 min", genres: ["Drama"] } }));
  await page.route(/\/api\/torrents\/sources/, (r) => r.fulfill({ json: { imdbId: ID, streams, release: null } }));
};
const text = (page, sel) => page.locator(sel).evaluateAll((l) => l.map((e) => e.innerText.replace(/\s+/g, " ").trim()));

ui.test("a movie that is not here says so, and what it comes in; its line opens the versions", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await far(page);
  await goto(`#/discover/movie/${ID}`);
  await page.locator(".copy-line .tag").first().waitFor();
  assert.deepEqual(await text(page, ".copy-line"), ["Not on the server yet up to 4K Dolby Vision Dolby Atmos"]);
  await page.locator("button.copy-line").click();
  await page.locator(".versions .copy-facts").first().waitFor();
  assert.deepEqual(await text(page, ".versions .copy-sharp"), ["4K", "1080p", "720p"]);
  assert.deepEqual(await text(page, ".versions .copy b"), ["The sharpest picture", "The best choice", "For a slow connection"]);
  assert.deepEqual(await page.locator(".versions .copy-fact[class*=shared-]").evaluateAll((l) => l.map((e) => [e.className.split("shared-")[1], e.innerText.trim(), getComputedStyle(e).color])), [
    ["some", "12 sharing", "rgb(255, 216, 77)"], ["many", "300 sharing", "rgb(111, 240, 180)"], ["few", "2 sharing", "rgb(255, 111, 125)"]]);
  assert.match((await text(page, ".versions .copy"))[0], /Dolby Vision HDR10 Dolby Atmos .*Blu-ray, untouched, H\.265 English and Hebrew/);
});

ui.test("all files stand in groups by sharpness, and one sharpness can be looked at alone; nothing is wider than a small phone", { viewport: { width: 320, height: 568 } }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await far(page, [...FILES, file(4, { quality: "480p", seeders: 1, sizeBytes: 4e8, release: "Far.Film.With.A.Name.That.Never.Ends.2020.480p.DVDRip.x264.AAC.Everything.In.It-GROUPOFMANYPEOPLE", badHere: { label: "Bad sound" } })]);
  await goto(`#/discover/movie/${ID}?versions=1`);
  await page.locator('[data-ui="detail.sources.more"]').click();
  await page.locator(".file").first().waitFor();
  assert.deepEqual(await text(page, ".versions .version-head"), ["4K 1", "1080p 1", "720p 1", "Less than 720p 1"]);
  assert.match((await text(page, ".file")).at(-1), /Reported here: Bad sound/);
  const wide = await page.evaluate(() => { const box = document.querySelector(".modal-body").getBoundingClientRect(); return [...document.querySelectorAll(".modal-body *")].filter((e) => e.getBoundingClientRect().right > box.right + 1).length; });
  assert.equal(wide, 0);
  assert.ok((await page.locator(".file").first().boundingBox()).height < 260, "a row is as high as its words");
  await page.locator('.file-bar [role=tab]', { hasText: "1080p" }).click();
  assert.equal(await page.locator(".file").count(), 1);
  assert.equal(await page.locator(".versions .version-head").count(), 0);
});

ui.test("a movie that is here says so on its page and on its poster; one that is not wears no mark", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await page.route(/\/api\/catalog\?/, async (r) => r.fulfill({ json: { items: [
    { type: "movie", title: "Far Film", year: 2020, imdbId: ID, inLibrary: null, source: "stream" },
    { type: "movie", title: lib.film1.title, year: 2021, imdbId: "tt9000078", inLibrary: lib.film1.id, source: "stream" }], hasMore: false } }));
  await goto("#/movies");
  await page.locator(".card", { hasText: "Far Film" }).first().waitFor();
  const marked = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".grid .card")].map((c) => [c.getAttribute("aria-label"), !!c.querySelector(".on-server")])));
  const of = (name) => Object.entries(marked).find(([k]) => k.startsWith(name));
  assert.deepEqual(of("Far Film")[1], false);
  assert.equal(of(lib.film1.title)[1], true, JSON.stringify(marked));
  assert.match(of(lib.film1.title)[0], /on the server$/);
  await goto(`#/movie/${lib.film1.id}`);
  await page.locator(".copy-line .here").waitFor();
  assert.match((await text(page, ".copy-line"))[0], /^On the server/);
});

ui.run();
