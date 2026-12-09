// The picture and sound formats on a source row (elia, 2026-12-09: "badges for
// sources that have dolby atmos dolby vision ... dts ... hdr10+ and hdr10").
// The server reads them off the release name (src/media/formats.js, pinned in
// test/formats.test.js) and sends `formats`; the row shows one badge each,
// picture warm and sound cool, and the words keep only the kind of copy and
// the codec. A row without formats (an older cached list) reads as before.
// Desktop and phone, both looks; nothing on the page wider than the screen.
const assert = require("node:assert/strict");
const path = require("node:path");
const { suite, DESKTOP, PHONE } = require("./helpers");

const ui = suite();

const FILM = "tt7700002";
const H = (c) => String(c).repeat(40);
const src = (c, o = {}) => ({
  infoHash: H(c), fileIdx: 0, filename: `Bright.Film.2026.mkv`, release: `Bright.Film.2026.${o.rel || "WEB-DL"}`,
  provider: "test", quality: "4K", qualityLabel: "4K", tags: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null,
  dubbed: false, seeders: 120, sizeString: "18.2 GB", sizeBytes: 18.2e9, languages: ["EN"], pack: false, ...o,
});
const STREAMS = [
  src("a", { rel: "2160p.BluRay.REMUX.DV.HDR10.TrueHD.Atmos", tags: ["DV", "HDR", "REMUX", "Atmos", "H.265"], formats: ["Dolby Vision", "HDR10", "Dolby Atmos"], recommended: true }),
  src("b", { rel: "2160p.WEB-DL.DDP5.1.HDR10Plus", tags: ["HDR", "WEB-DL", "DD+", "H.265"], formats: ["HDR10+", "Dolby Digital+"], seeders: 80, sizeString: "14.1 GB" }),
  src("c", { rel: "1080p.BluRay.DTS-X", quality: "1080p", qualityLabel: "1080p", tags: ["BluRay", "DTS", "H.264"], formats: ["DTS:X"], seeders: 60, sizeString: "9.8 GB" }),
  src("d", { rel: "1080p.BluRay.DTS-HD.MA", quality: "1080p", qualityLabel: "1080p", tags: ["BluRay", "DTS-HD", "H.264"], formats: ["DTS-HD MA"], seeders: 40, sizeString: "11 GB" }),
  src("e", { rel: "720p.WEBRip", quality: "720p", qualityLabel: "720p", tags: ["WEBRip", "H.264"], formats: [], seeders: 30, sizeString: "1.1 GB" }),
  // an older cached list: no `formats`, the words as they always were
  src("f", { rel: "1080p.BluRay.old", quality: "1080p", qualityLabel: "1080p", tags: ["BluRay", "Atmos", "H.265"], seeders: 10, sizeString: "6 GB" }),
];

const stage = async (page) => {
  await page.route(`**/api/discover/meta/movie/${FILM}`, (route) =>
    route.fulfill({ json: { imdbId: FILM, type: "movie", title: "Bright Film", year: 2026, synopsis: "A film in every format.", genres: ["Drama"], cast: [], trailers: [] } }));
  await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: FILM, streams: STREAMS } }));
  await page.route(/\/api\/downloads(\?|$)/, (route) => route.fulfill({ json: [] }));
};

const SHOTS = process.env.FMT_SHOTS || null;

for (const [name, viewport, look] of [["desktop", DESKTOP, "glass"], ["desktop classic", DESKTOP, "legacy"], ["phone", PHONE, "glass"], ["phone classic", PHONE, "legacy"]]) {
  ui.test(`${name}: each source wears its picture and sound formats as badges`, { viewport }, async ({ page, goto, signIn, freshProfile, api }) => {
    await stage(page);
    const me = await freshProfile();
    if (look === "legacy") await api.ok("PUT", `/api/profiles/${me.id}`, { look: "legacy" }, await api.as(me));
    await signIn(me);
    await goto(`#/discover/movie/${FILM}`, { selector: "#app .screen .detail-title" });
    const cards = page.locator(".sources-section .src-card");
    await cards.first().waitFor();
    assert.equal(await cards.count(), STREAMS.length);

    const pills = (i) => cards.nth(i).locator(".src-fmts .fp").allInnerTexts();
    const up = (a) => a.map((t) => t.toUpperCase());
    assert.deepEqual(up(await pills(0)), ["DOLBY VISION", "HDR10", "DOLBY ATMOS"]);
    assert.deepEqual(up(await pills(1)), ["HDR10+", "DOLBY DIGITAL+"]);
    assert.deepEqual(up(await pills(2)), ["DTS:X"]);
    assert.deepEqual(up(await pills(3)), ["DTS-HD MA"]);
    assert.equal(await cards.nth(4).locator(".src-fmts").count(), 0, "no formats, no badge line");
    assert.equal(await cards.nth(5).locator(".src-fmts").count(), 0, "an older list has no badge line");

    // picture warm, sound cool, the top ones filled
    assert.deepEqual(await cards.nth(0).locator(".src-fmts .fp").evaluateAll((n) => n.map((e) => e.className)), ["fp pic top dv", "fp pic", "fp snd top"]);
    // the words no longer repeat what the badges say…
    assert.equal(await cards.nth(0).locator(".src-name").innerText(), "REMUX · H.265");
    assert.equal(await cards.nth(2).locator(".src-name").innerText(), "BluRay · H.264");
    // …unless the list came without formats
    assert.equal(await cards.nth(5).locator(".src-name").innerText(), "BluRay · Atmos · H.265");
    // the badges say themselves to a screen reader
    assert.equal(await cards.nth(0).locator(".src-fmts").getAttribute("aria-label"), "Formats: Dolby Vision, HDR10, Dolby Atmos");

    // nothing on the page wider than the screen, and the badges stay inside their card
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page scrolls sideways");
    const inside = await cards.nth(0).evaluate((card) => {
      const c = card.getBoundingClientRect();
      return [...card.querySelectorAll(".fp")].every((p) => { const r = p.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1; });
    });
    assert.ok(inside, "a badge runs out of its card");

    if (SHOTS) {
      await page.locator(".sources-section").scrollIntoViewIfNeeded();
      await page.locator(".sources-section").screenshot({ path: path.join(SHOTS, `formats-${name.replace(/ /g, "-")}.png`) });
    }
  });
}

ui.run({ concurrency: 1 });
