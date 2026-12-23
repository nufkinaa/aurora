// Browse catalog rules. These cover the two ways "New" went wrong in
// production: it shared a cache key with Trending, and it trusted the shelf a
// title came from instead of the title's own release year.
const test = require("node:test");
const assert = require("node:assert");

const { cacheKey, isNewRelease, isFullPage, PAGE_SIZE, NEW_SPAN } =
  require("../src/media/discover")._internals;

// ---------- a search is kept under its own words ----------

test("two searches in Hebrew are two searches, one after the other and side by side", async () => {
  const discover = require("../src/media/discover");
  const shows = { "שטיסל": "Shtisel", "פאודה": "Fauda", "טהרן": "Tehran", "כיפת ברזל": "Iron Dome", "दीवाना": "Deewana", "दीवानी": "Deewani" };
  const asked = [];
  discover._internals.setFetchJson(async (url) => {
    const q = decodeURIComponent((/[?&]q=([^&]+)/.exec(url) || [])[1] || "");
    if (/tvmaze/.test(url)) { asked.push(q); return [{ show: { name: shows[q], image: { medium: "https://static.tvmaze.com/a.jpg" } } }]; }
    return /wikipedia/.test(url) ? { query: { search: [] } } : { metas: [] };
  });
  try {
    const first = await discover.search("שטיסל");
    assert.deepStrictEqual(first.shows.map((s) => s.title), ["Shtisel"]);
    assert.strictEqual(discover.searchCached("פאודה"), null, "the answer to another name is not this one's");
    const second = await discover.search("פאודה");
    assert.deepStrictEqual(second.shows.map((s) => s.title), ["Fauda"]);
    const both = await Promise.all([discover.search("טהרן"), discover.search("כיפת ברזל")]);
    assert.deepStrictEqual(both.map((r) => r.shows[0].title), ["Tehran", "Iron Dome"]);
    // the same words are still one search, however they are typed
    await discover.search("  כיפת-ברזל ");
    assert.strictEqual(asked.length, 4);
    // (in Hindi a vowel sign is the whole difference between two names)
    await discover.search("दीवाना");
    assert.deepStrictEqual((await discover.search("दीवानी")).shows.map((s) => s.title), ["Deewani"]);
  } finally {
    discover._internals.setFetchJson(null);
  }
});

// ---------- cache keys ----------

test("New and Trending in the same genre do not share a cache key", () => {
  // The bug: "New + Western" used to rewrite itself onto the `top` catalog, so
  // it produced the identical key to plain Trending + Western while caching a
  // year-filtered list. Whichever page loaded first decided what the other saw
  // — Trending poisoned New with 1967 westerns, and New poisoned Trending down
  // to a single title. New no longer touches `top` at all.
  const trending = cacheKey("movie", "top", "Western", 0);
  const news = cacheKey("movie", "year", "2026", 0);
  assert.notStrictEqual(trending, news);
});

test("a cache key separates type, catalog, extra and skip", () => {
  const base = cacheKey("movie", "top", "Western", 0);
  assert.notStrictEqual(base, cacheKey("series", "top", "Western", 0));
  assert.notStrictEqual(base, cacheKey("movie", "imdbRating", "Western", 0));
  assert.notStrictEqual(base, cacheKey("movie", "top", "Horror", 0));
  assert.notStrictEqual(base, cacheKey("movie", "top", "Western", 50));
});

test("no genre and an empty-string genre are the same request", () => {
  assert.strictEqual(cacheKey("movie", "top", null, 0), cacheKey("movie", "top", "", 0));
});

// ---------- what counts as "New" ----------

const meta = (year, genres = []) => ({ year, genres, imdbId: "tt1" });

test("a title older than the floor is not new, whatever shelf it came from", () => {
  // Real leak: Cinemeta's 2026 year catalog returns this on page 0.
  assert.strictEqual(isNewRelease(meta(1998, ["Comedy"]), 2025, null), false);
  assert.strictEqual(isNewRelease(meta(1967, ["Western"]), 2025, "Western"), false);
});

test("a title at or after the floor is new", () => {
  assert.strictEqual(isNewRelease(meta(2025), 2025, null), true);
  assert.strictEqual(isNewRelease(meta(2026), 2025, null), true);
});

test("a title with no release year is not new", () => {
  // Previously `!m.year ||` let these through, so undated entries counted as new.
  assert.strictEqual(isNewRelease(meta(null), 2025, null), false);
  assert.strictEqual(isNewRelease({ genres: [] }, 2025, null), false);
});

test("the genre must be on the title itself", () => {
  assert.strictEqual(isNewRelease(meta(2026, ["Drama", "Western"]), 2025, "Western"), true);
  assert.strictEqual(isNewRelease(meta(2026, ["Drama"]), 2025, "Western"), false);
  assert.strictEqual(isNewRelease(meta(2026, []), 2025, "Western"), false);
});

test("a missing genres array is treated as no genres, not a match", () => {
  assert.strictEqual(isNewRelease({ year: 2026 }, 2025, "Western"), false);
  assert.strictEqual(isNewRelease({ year: 2026 }, 2025, null), true);
});

test("the New window spans this year and last", () => {
  const thisYear = new Date().getFullYear();
  const floor = thisYear - (NEW_SPAN - 1);
  assert.strictEqual(isNewRelease(meta(thisYear), floor, null), true);
  assert.strictEqual(isNewRelease(meta(thisYear - 1), floor, null), true);
  assert.strictEqual(isNewRelease(meta(thisYear - 2), floor, null), false);
});

// ---------- end of catalog ----------

test("a short page means the catalog is exhausted", () => {
  assert.strictEqual(isFullPage(PAGE_SIZE), true);
  assert.strictEqual(isFullPage(46), true);   // Cinemeta trims a few per page
  assert.strictEqual(isFullPage(3), false);
  assert.strictEqual(isFullPage(0), false);
});

test("a page of Movies outlives a restart, and an old one is sent while the new one is fetched", async () => {
  const discover = require("../src/media/discover");
  const { catalogCache, catalogStore, setFetchJson } = discover._internals;
  const page = (name) => ({ metas: Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: `tt70000${String(i).padStart(2, "0")}`, name: `${name} ${i}`, poster: "https://images.example/p.jpg", releaseInfo: "2020" })) });
  const first = async () => (await discover.catalog({ type: "movie", category: "top" })).items[0].title;
  let answer = async () => page("Old");
  setFetchJson((...a) => answer(...a));
  try {
    assert.strictEqual(await first(), "Old 0");
    catalogCache.clear(); // a restart: only the disk is left
    answer = async () => { throw new Error("offline"); };
    assert.strictEqual(await first(), "Old 0");
    for (const e of catalogCache.values()) e.at -= 7 * 3600 * 1000;
    assert.strictEqual(await first(), "Old 0", "hours old, and Cinemeta down");
    answer = async () => page("New");
    assert.strictEqual(await first(), "Old 0", "nobody waits for the new one");
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(await first(), "New 0");
  } finally {
    setFetchJson(null);
    catalogCache.clear();
    for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  }
});
