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
  const first = async () => (await discover.catalog({ type: "movie", category: "trending" })).items[0].title;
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

test("Movies, new: the first page comes with the first pages read, and page after page is the one list", async () => {
  const discover = require("../src/media/discover");
  const { catalogCache, catalogStore, setFetchJson } = discover._internals;
  const year = new Date().getFullYear();
  let round = 0; // (answers go out in rounds: what is asked together comes together)
  let waiting = [];
  setFetchJson((url) => new Promise((resolve) => {
    const y = Number(/genre=(\d{4})/.exec(url)[1]);
    const skip = Number((/skip=(\d+)/.exec(url) || [0, 0])[1]);
    const n = skip >= 5 * PAGE_SIZE ? 0 : PAGE_SIZE;
    waiting.push(() => resolve({ metas: Array.from({ length: n }, (_, i) => ({ id: `tt${y}${String(skip + i).padStart(4, "0")}`, name: `${y} ${skip + i}`, poster: "https://images.example/p.jpg", releaseInfo: String(y) })) }));
  }));
  const serve = async () => { round++; const now = waiting; waiting = []; now.forEach((f) => f()); await new Promise((r) => setTimeout(r, 5)); };
  const page = async (n) => {
    let out = null;
    discover.catalog({ type: "movie", category: "new", page: n }).then((r) => { out = r; });
    for (round = 0; !out && round < 10; ) { await new Promise((r) => setTimeout(r, 5)); if (!out) await serve(); }
    return out;
  };
  try {
    const one = await page(0);
    assert.strictEqual(round, 1);
    assert.strictEqual(one.hasMore, true);
    const all = [...one.items];
    for (let n = 1; n < 12; n++) { const p = await page(n); all.push(...p.items); if (!p.hasMore) break; }
    assert.strictEqual(all.length, 10 * PAGE_SIZE);
    assert.strictEqual(new Set(all.map((i) => i.imdbId)).size, all.length);
    assert.strictEqual(all[0].title, `${year} 0`);
    assert.strictEqual(all[5 * PAGE_SIZE].title, `${year - 1} 0`);
  } finally {
    setFetchJson(null);
    catalogCache.clear();
    for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  }
});

// ---------- Top rated ----------

// Cinemeta's popular list, 50 a page; `at(n)` says what stands at place n.
const POSTER = "https://images.example/p.jpg";
const popular = (n, at) => (url) => {
  assert.match(url, /\/catalog\/(movie|series)\/top[/.]/, "Top rated is made from what is popular");
  const skip = Number((/skip=(\d+)/.exec(url) || [0, 0])[1]);
  const metas = [];
  for (let i = skip; i < Math.min(n, skip + PAGE_SIZE); i++) metas.push({ id: `tt8${String(i).padStart(6, "0")}`, name: `Title ${i}`, poster: POSTER, releaseInfo: "2001", released: "2001-05-01T00:00:00.000Z", imdbRating: "7.0", ...at(i) });
  return { metas };
};
const withCinemeta = async (answer, run) => {
  const discover = require("../src/media/discover");
  const { catalogCache, catalogStore, ratedLists, setFetchJson } = discover._internals;
  const forget = () => { catalogCache.clear(); for (const k of [...catalogStore.keys()]) catalogStore.delete(k); };
  const { rows } = require("../src/media/scores")._internals; // (every test numbers its titles from nought)
  const clear = () => { forget(); ratedLists.clear(); for (const k of [...rows.keys()]) rows.delete(k); };
  clear();
  setFetchJson(async (url) => answer(url));
  try { return await run(discover, { ratedLists, forget }); } finally { setFetchJson(null); clear(); }
};
const DAY = 24 * 3600 * 1000;
const day = (ms) => new Date(ms).toISOString();

test("Top rated: the best first; nothing without a rating, nothing that is not out yet", async () => {
  const now = Date.now();
  const year = new Date().getFullYear();
  const at = (i) => ({
    0: { name: "Nobody rated it", imdbRating: "", releaseInfo: String(year), released: null },
    1: { name: "Out next month", imdbRating: "9.9", releaseInfo: String(year), released: day(now + 30 * DAY) },
    2: { name: "Out some year", imdbRating: "9.8", releaseInfo: String(year + 1), released: null },
    3: { name: "No year at all", imdbRating: "9.7", releaseInfo: "", released: null },
    4: { name: "Good", imdbRating: "8.1" },
    70: { name: "The best", imdbRating: "9.3" },
    71: { name: "Second", imdbRating: "9.2" },
    990: { name: "Thirty people love it", imdbRating: "9.3" },
    5: { name: "New, and loved by the first to see it", imdbRating: "9.4", releaseInfo: String(year), released: day(now - 5 * DAY) },
  })[i] || {};
  await withCinemeta(popular(1000, at), async (discover) => {
    for (const type of ["movie", "show"]) {
      const { items } = await discover.catalog({ type, category: "top" });
      assert.deepStrictEqual(items.slice(0, 5).map((i) => i.title), ["The best", "Second", "New, and loved by the first to see it", "Thirty people love it", "Good"]);
      assert.ok(items.every((i) => i.rating > 0));
      assert.ok(items.every((i) => !("released" in i)), "a card is what it was");
    }
    const drama = await discover.catalog({ type: "movie", category: "top", genre: "Drama" });
    assert.strictEqual(drama.items[0].title, "The best");
  });
});

test("Top rated, scrolled to its end: every page full, every title once, and the best stay before the rest", async () => {
  const year = new Date().getFullYear();
  const at = (i) => (i % 10 === 3 ? { imdbRating: "" } : i % 25 === 4 ? { releaseInfo: String(year + 1), released: null } : { imdbRating: String(6 + (i * 7 % 30) / 10) });
  await withCinemeta(popular(5000, at), async (discover) => {
    const all = [];
    let n = 0;
    for (;; n++) {
      const p = await discover.catalog({ type: "movie", category: "top", page: n });
      if (p.hasMore) assert.strictEqual(p.items.length, PAGE_SIZE, `page ${n}`);
      all.push(...p.items);
      if (!p.hasMore) break;
    }
    assert.strictEqual(all.length, 860); // (1,000 read, 100 without a rating, 40 not out)
    assert.strictEqual(new Set(all.map((i) => i.imdbId)).size, all.length);
    for (let i = 1; i < all.length; i++) assert.ok(all[i].rating <= all[i - 1].rating + 1, `${i}`);
    assert.deepStrictEqual((await discover.catalog({ type: "movie", category: "top", page: n + 1 })).items, []);
  });
});

test("Top rated: a short genre ends where it ends", async () => {
  await withCinemeta(popular(63, () => ({})), async (discover) => {
    const [one, two] = [await discover.catalog({ type: "show", category: "top", genre: "Western" }), await discover.catalog({ type: "show", category: "top", genre: "Western", page: 1 })];
    assert.deepStrictEqual([one.items.length, one.hasMore, two.items.length, two.hasMore], [50, true, 13, false]);
  });
});

test("Top rated: ratings that change while somebody scrolls move nothing under them", async () => {
  let turned = false;
  const at = (i) => ({ imdbRating: String(turned ? 6 + (i % 30) / 10 : 9 - (i % 30) / 10) });
  await withCinemeta(popular(1000, at), async (discover, { ratedLists, forget }) => {
    const all = (await discover.catalog({ type: "movie", category: "top" })).items;
    turned = true;
    for (const l of ratedLists.values()) l.at -= 2 * 3600 * 1000; // (old enough to be made again, from pages that are read again)
    forget();
    for (let n = 1; n < 20; n++) all.push(...(await discover.catalog({ type: "movie", category: "top", page: n })).items);
    assert.strictEqual(new Set(all.map((i) => i.imdbId)).size, 1000);
  });
});

test("Top rated: a page of Cinemeta's that did not come is asked for again, and takes nothing away", async () => {
  let down = /skip=(100|350)\b/;
  const whole = popular(1000, () => ({}));
  await withCinemeta((url) => { if (down && down.test(url)) throw new Error("offline"); return whole(url); }, async (discover, { ratedLists }) => {
    const titles = async () => { await discover.catalog({ type: "movie", category: "top" }); return ratedLists.get("movie|").items.length; };
    assert.strictEqual(await titles(), 900);
    down = null;
    assert.strictEqual(await titles(), 1000);
    down = /./;
    for (const l of ratedLists.values()) l.at -= 30 * 3600 * 1000;
    assert.strictEqual(await titles(), 1000);
  });
});

test("Top rated while Cinemeta is away: not an empty list, but one that did not come", async () => {
  await withCinemeta(() => { throw new Error("offline"); }, async (discover) => {
    const page = await discover.catalog({ type: "movie", category: "top" });
    assert.deepStrictEqual(page, { items: [], page: 0, hasMore: false, failed: true });
  });
});

test("Top rated: pages that take long are not waited for: they join the list behind, and nobody asks for them twice", async () => {
  const whole = popular(1000, () => ({}));
  let come;
  const late = new Promise((r) => { come = r; });
  const asked = [];
  await withCinemeta(async (url) => { asked.push(url); if (/skip=[1-9]\d\d\b/.test(url)) await late; return whole(url); }, async (discover, { ratedLists }) => {
    const open = () => discover.catalog({ type: "show", category: "top", genre: "Mystery", waiting: true });
    const t = Date.now();
    const first = await open();
    assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
    assert.strictEqual(first.items.length, PAGE_SIZE);
    assert.strictEqual(first.hasMore, true);
    assert.strictEqual(ratedLists.get("series|Mystery").items.length, 100);
    const again = Date.now();
    await open();
    assert.ok(Date.now() - again < 200, "the second one waits for nothing");
    // (not there within the wait: said, or whoever scrolls would go on to the page after it)
    const none = await discover.catalog({ type: "show", category: "top", genre: "Mystery", page: 3, waiting: true });
    assert.deepStrictEqual([none.items, none.hasMore, none.failed], [[], true, true]);
    const further = discover.catalog({ type: "show", category: "top", genre: "Mystery", page: 3, waiting: true });
    come();
    assert.strictEqual((await further).items.length, PAGE_SIZE, "who scrolls on gets what was still on its way");
    assert.strictEqual(ratedLists.get("series|Mystery").items.length, 1000);
    assert.strictEqual(new Set(asked).size, asked.length);
  });
});

test("Top rated: the recommender hears of the pages somebody opened, not of all that was read", async () => {
  await withCinemeta(popular(1000, () => ({})), async (discover) => {
    await discover.catalog({ type: "movie", category: "top" });
    assert.strictEqual(discover.catalogCachedItems().length, PAGE_SIZE);
    await discover.catalog({ type: "movie", category: "top", page: 1 });
    assert.strictEqual(new Set(discover.catalogCachedItems().map((i) => i.imdbId)).size, 2 * PAGE_SIZE);
  });
});

test("the hero goes on drawing from this year's list, not from the best of all time", () => {
  const { sourcePlan } = require("../src/media/hero")._internals;
  const from = new Set();
  for (let d = 0; d < 6; d++) for (const s of sourcePlan(Date.UTC(2026, 0, 1 + d), ["Drama", "Comedy", "Horror", "Action"], ["Drama", "Comedy", "Horror", "Action"])) from.add(s.category);
  assert.deepStrictEqual([...from].sort(), ["new", "recent", "trending"]);
});

test("the hero's list is Cinemeta's own, page by page", async () => {
  const asked = [];
  await withCinemeta((url) => { asked.push(url); return { metas: [] }; }, (discover) => discover.catalog({ type: "movie", category: "recent", genre: "Drama", page: 2 }));
  assert.deepStrictEqual(asked, ["https://v3-cinemeta.strem.io/catalog/movie/imdbRating/genre=Drama&skip=100.json"]);
});

test("a page Cinemeta did not give is not the end of the list", async () => {
  const discover = require("../src/media/discover");
  const { catalogCache, catalogStore, ratedLists, setFetchJson } = discover._internals;
  setFetchJson(async () => { throw new Error("offline"); });
  try {
    for (const category of ["trending", "new", "top"]) {
      const page = await discover.catalog({ type: "movie", category, page: 1 });
      assert.deepStrictEqual([page.items, page.failed], [[], true], category);
    }
    setFetchJson(async () => ({ metas: [] }));
    for (const category of ["trending", "top"]) assert.ok(!("failed" in (await discover.catalog({ type: "movie", category, page: 2 }))), category);
  } finally {
    setFetchJson(null);
    catalogCache.clear();
    ratedLists.clear();
    for (const k of [...catalogStore.keys()]) catalogStore.delete(k);
  }
});
