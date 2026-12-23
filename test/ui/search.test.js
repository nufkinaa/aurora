// Search (public/js/screens/search.js): what you meant stands first and large
// with its own Play, a person before titles that carry their name, "s1e2" opens
// that episode, nothing on screen moves once it is there, an older answer never
// lands on a newer one, what you looked for is kept for you on every device,
// and a child finds only what it may see.
//
// The instance is offline, so everything the search knows beyond the three
// library titles is seeded where the server keeps what its title pages have
// fetched (data/cache/meta.json): a cast, genres and episode names.
//   Test Film One   Comedy, Drama   Tessa Example, Omar Sample
//   Test Film Two   Comedy          Tessa Example
//   Test Show       Mystery         Pat Person      S1 E2 "The Lighthouse"
const assert = require("node:assert/strict");
const { suite, waitForScreen, certificatesSeed, PHONE } = require("./helpers");

const meta = (imdbId, type, title, year, genres, cast, extra = {}) => ({
  at: Date.now(),
  v: 4,
  data: {
    id: imdbId, type, imdbId, title, year, poster: null, backdrop: null, logo: null, synopsis: "", genres, rating: null,
    runtime: null, cast, director: null, seasons: null, episodeCount: null, tmdbId: null, trailers: [],
    certificate: null, kidsAge: null, originalLanguage: null, ...extra,
  },
});
const ui = suite({
  server: {
    seed: {
      "cache/meta.json": {
        "movie|tt9000001": meta("tt9000001", "movie", "Test Film One", 2020, ["Comedy", "Drama"], ["Tessa Example", "Omar Sample"]),
        "movie|tt9000002": meta("tt9000002", "movie", "Test Film Two", 2021, ["Comedy"], ["Tessa Example"]),
        "series|tt9000003": meta("tt9000003", "show", "Test Show", null, ["Mystery"], ["Pat Person"], {
          seasons: [{ number: 1, episodes: [
            { season: 1, episode: 1, title: "Arrival at the Coast" },
            { season: 1, episode: 2, title: "The Lighthouse" },
            { season: 1, episode: 3, title: "Low Tide" },
          ] }],
          episodeCount: 3,
        }),
      },
      "cache/certificates.json": certificatesSeed({ film1: 0, show: 7, film2: 18 }),
    },
  },
  setup: async (srv) => {
    srv.profiles.kid = await srv.api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  },
});

const PIN = "4321";
const WIDE = "#find"; // the bar's field; a phone has its own on the screen
const OWN = "#find-own";
const name = (sel) => (page) => page.evaluate((s) => [...document.querySelectorAll(s)].map((c) => (c.getAttribute("aria-label") || "").split(",")[0]), sel);
const list = name(".find-body .grids .card");
const row = name(".find-body .row .card");
const best = (page, title) => page.waitForFunction((t) => (document.querySelector(".find-body:not(.stale) .find-best .find-title") || {}).textContent === t, title);
const answered = (page) => page.waitForFunction(() => document.querySelector(".find-body:not(.stale) :is(.find-best .find-title, .find-person, .card, .empty)"));

ui.test("the title you mean stands first with its own Play, however it is spelled; what goes with it lies under it", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const box = page.locator(WIDE);
  for (const [q, want] of [["test film one", "Test Film One"], ["TEST FILM TWO", "Test Film Two"], ["test-film: two!", "Test Film Two"], ["tset film two", "Test Film Two"], ["test film 2", "Test Film Two"]]) {
    await box.fill(q);
    await best(page, want);
  }
  await box.fill("test film one");
  await best(page, "Test Film One");
  await page.waitForSelector('.find-body .row-title:text-is("More like Test Film One")');
  assert.deepEqual(await row(page), ["Test Film Two"], "shares its cast and a genre; the show shares nothing");
  await page.click(".find-best .btn-primary");
  await page.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.film1.id);
});

ui.test("typing in the bar from another page opens Search and never takes the focus away; Enter, Down and Back do what they should", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  const box = page.locator(WIDE);
  await box.focus();
  await page.keyboard.type("test show", { delay: 40 });
  await best(page, "Test Show");
  assert.equal(await page.inputValue(WIDE), "test show", "a letter was lost on the way");
  assert.equal(await page.evaluate(() => document.activeElement.id), "find");
  // (Down before the answer to the last letter is there: the new answer takes the focus over)
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => !!document.querySelector(".find-body.stale .find-best .btn-primary:focus")), true, "Down did not reach what stands there");
  await page.waitForSelector(".find-body:not(.stale)");
  assert.equal(await page.evaluate(() => !!document.querySelector(".find-best .btn-primary:focus")), true, "the focus fell off the page when the answer came");
  await box.focus();
  await page.keyboard.type("w");
  await best(page, "Test Show");
  // (the mouse passes over a button meanwhile: the letters still go to the field)
  const at = await page.locator(".find-best .btn-primary").boundingBox();
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.move(at.x + 40, at.y + 40, { steps: 4 });
  await page.keyboard.type("x");
  assert.equal(await page.inputValue(WIDE), "test showx");
  await page.keyboard.press("Backspace");
  await best(page, "Test Show");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Play");
  await page.click(".find-best .find-title");
  await page.waitForFunction((id) => location.hash.startsWith("#/show/" + id), lib.show.id);
  await page.goBack();
  await best(page, "Test Show");
  assert.equal(await page.inputValue(WIDE), "test show", "Back brings the words with it");
});

ui.test("an episode, by number or by name, leads to that episode", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  for (const q of ["test show s1e2", "test show 1x02", "test show season 1 episode 2"]) {
    await page.locator(WIDE).fill(q);
    await page.waitForFunction(() => /Season 1, Episode 2/.test((document.querySelector(".find-body:not(.stale) .find-episode") || {}).textContent || ""));
    assert.equal(await page.textContent(".find-best .find-title"), "Test Show");
  }
  await page.click(".find-best .btn-primary");
  await page.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.e2.id);
  await goto("#/search");
  await page.locator(WIDE).fill("the lighthouse");
  await page.waitForFunction(() => /Test Show/.test((document.querySelector(".find-body:not(.stale)") || {}).textContent || ""));
  assert.match(await page.textContent(".find-body"), /The Lighthouse/);
});

ui.test("somebody's name: the person first, with their titles", { allow: [/Failed to load resource.*\/api\/person\//] }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  await page.locator(WIDE).fill("tessa example");
  await page.waitForSelector('.find-body:not(.stale) .find-person .find-name:text-is("Tessa Example")');
  assert.deepEqual((await row(page)).slice(0, 2).sort(), ["Test Film One", "Test Film Two"]);
  assert.equal(await page.locator(".find-best").count(), 0, "no title stands in front of the person");
  await page.click(".find-person");
  await page.waitForSelector('[role="dialog"].person');
});

ui.test("the first answer is asked for as the letters are typed, and shown when the typing stops", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const asked = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname === "/api/search") asked.push([u.searchParams.get("q"), u.searchParams.has("ahead") ? "ahead" : u.searchParams.has("wait") ? "wait" : "plain"].join(" ")); });
  await page.locator(WIDE).pressSequentially("test show", { delay: 40 });
  await best(page, "Test Show");
  assert.ok(asked.includes("test show ahead") && asked.includes("test sh ahead"), asked.join(", "));
  assert.equal(asked.filter((a) => a.endsWith("plain")).length, 0, "not asked for a second time");
  assert.ok(asked.filter((a) => a.endsWith("wait")).every((a) => a.startsWith("test show ")), "the catalogue is asked for the whole words only");
});

ui.test("a slow answer to older words never lands on the newer ones, and old results dim at once", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  const box = page.locator(WIDE);
  await box.fill("test film one");
  await best(page, "Test Film One");
  let held = 0;
  await page.route(/\/api\/search\?[^#]*q=test%20film%20two/, async (route) => {
    held++;
    await new Promise((r) => setTimeout(r, 900));
    route.continue().catch(() => {});
  });
  await box.fill("test film two");
  assert.equal(await page.locator(".find-body").evaluate((n) => n.classList.contains("stale")), true, "what is on screen is no longer the answer");
  await box.press("Enter"); // asked at once
  await box.fill("test show");
  await box.press("Enter");
  await best(page, "Test Show");
  for (let i = 0; i < 14; i++) {
    assert.equal(await page.textContent(".find-best .find-title"), "Test Show");
    await page.waitForTimeout(100);
  }
  assert.ok(held >= 1, "the older words were really asked");
});

ui.test("what you looked for is yours on every device, runs again with a press, and can be forgotten", async ({ page, goto, signIn, freshProfile, api }) => {
  // (this instance has a household PIN — the child below needs one — and an open profile's token is asked with it)
  const me = { ...(await freshProfile()), pin: PIN };
  await signIn(me);
  await goto("#/search");
  const box = page.locator(WIDE);
  const looked = () => page.locator('[data-ui="search.recent.pick"]').allTextContents();
  const server = async () => (await api.get(`/api/profiles/${me.id}/searches`, await api.as(me))).items;
  for (const [q, want] of [["test show", "Test Show"], ["test film two", "Test Film Two"]]) {
    await box.fill(q);
    await box.press("Enter");
    await best(page, want);
  }
  for (let i = 0; i < 40 && (await server()).length < 2; i++) await page.waitForTimeout(50);
  assert.deepEqual(await server(), ["test film two", "test show"]);

  // another device: nothing of this in its own storage
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("aurora-recent-searches")) localStorage.removeItem(k); });
  await page.reload();
  await waitForScreen(page);
  await page.waitForSelector('[data-ui="search.recent.pick"]');
  assert.deepEqual(await looked(), ["test film two", "test show"]);
  await page.click('[data-ui="search.recent.pick"]:has-text("test show")');
  await best(page, "Test Show");
  assert.equal(await page.inputValue(WIDE), "test show");

  await box.fill("");
  await page.click('[aria-label="Forget test film two"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-ui="search.recent.pick"]').length === 1);
  for (let i = 0; i < 40 && (await server()).length > 1; i++) await page.waitForTimeout(50);
  assert.deepEqual(await server(), ["test show"]);

  // a child on the same account and browser is shown none of it, not even this browser's copy
  await api.childMode(me, 12, PIN);
  await page.reload();
  await waitForScreen(page);
  await page.waitForTimeout(600);
  assert.deepEqual(await looked(), []);
});

ui.test("a child finds only what it may see", { allow: [/Failed to load resource.*403/] }, async ({ page, goto, signIn, profiles }) => {
  await signIn(profiles.kid);
  await goto("#/search");
  const box = page.locator(WIDE);
  const all = async () => [...await page.locator(".find-best .find-title").allTextContents(), ...await list(page), ...await row(page)];
  for (const q of ["test film", "test film two", "tessa example", "comedy", "test film one"]) {
    await box.fill(q);
    await box.press("Enter");
    await page.waitForTimeout(700);
    await answered(page);
    assert.ok(!(await all()).includes("Test Film Two"), `the 18+ film came up for "${q}"`);
  }
  await best(page, "Test Film One");
});

ui.test("the API: v2 is one ranked list with a related tail; a client from before still gets `results` + `catalog`; recents need the profile", async ({ api, lib }) => {
  const v2 = await api.get("/api/search?v=2&q=test%20film%20one");
  assert.deepEqual(Object.keys(v2), ["q", "results", "related", "relatedLabel", "relatedKind", "anchor", "pending", "catalogFailed", "tookMs"]);
  assert.deepEqual(v2.results.map((x) => [x.id, x.title, x.source, x.inLibrary, x.match.tier, x.match.kind]), [[lib.film1.id, "Test Film One", "downloaded", lib.film1.id, 1000, "title"]]);
  assert.equal("seasons" in v2.results[0], false);
  assert.deepEqual(v2.related.map((x) => [x.title, x.why.kind, x.why.label]), [["Test Film Two", "cast", "With Tessa Example"]]);
  assert.equal(v2.relatedLabel, "More like Test Film One");
  assert.ok(v2.tookMs < 50, `the search took ${v2.tookMs} ms of server time`);
  assert.deepEqual((await api.get("/api/search?v=2&q=")).results, []);

  const old = await api.get("/api/search?q=test%20film%20one");
  assert.deepEqual(Object.keys(old), ["results", "catalog"]);
  assert.deepEqual(old.results.map((x) => x.id), [lib.film1.id]);
  assert.deepEqual(old.catalog, []);
  assert.deepEqual(await api.get("/api/search?q="), { results: [] });

  const sug = await api.get("/api/search/suggest?v=2&q=tes");
  assert.deepEqual(sug.suggestions.map((x) => x.kind), ["title", "title", "title", "person"]);
  const before = await api.get("/api/search/suggest?q=test%20fi"); // the old shape: titles only
  assert.ok(before.suggestions.length && before.suggestions.every((x) => x.title && !("kind" in x)));

  assert.equal((await api.call("GET", "/api/profiles/nobody/searches")).status, 404);
  assert.equal((await api.call("POST", "/api/profiles/nobody/searches", { q: "dune" })).status, 404);
});

ui.test("phone: its own field, the same answer, nothing wider than the screen; nothing that is there moves", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  assert.equal(await page.locator(WIDE).isVisible(), false);
  await page.locator(OWN).pressSequentially("test film one", { delay: 30 });
  await best(page, "Test Film One");
  const at = () => page.locator(".find-best").evaluate((n) => [n, n.querySelector(".btn-primary")].map((x) => { const b = x.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); }));
  const first = await at();
  await page.waitForSelector(".find-body .row .card");
  await page.waitForTimeout(900);
  assert.deepEqual(await at(), first, "the best match moved when the rest arrived");
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  assert.ok(m.sw <= m.iw + 1, `the page overflows sideways: ${m.sw} > ${m.iw}`);
});

const asked = async (page, text) => { await page.locator(WIDE).fill(text); await page.keyboard.press("Enter"); };
const suggested = (page) => page.waitForFunction(() => /Made Up 1[^]*Made Up 2/.test(document.querySelector(".find-films")?.innerText || ""));
const answer = { items: [1, 2].map((n) => ({ type: "movie", title: `Made Up ${n}`, year: 2001, imdbId: `tt880000${n}`, poster: null, source: "stream", why: `Reason ${n}` })) };

ui.test("a question the recommender could not answer: Try again asks it again", { allow: [/400/] }, async ({ page, goto, signIn, freshProfile }) => {
  let n = 0;
  await page.route("**/api/ai/status", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/ai/recommend", (route) => (++n === 1 ? route.fulfill({ status: 400, json: { error: "The recommender didn't answer. Try again in a moment." } }) : route.fulfill({ json: answer })));
  await signIn(await freshProfile());
  await goto("#/search");
  await asked(page, "a sad movie set in space");
  await page.click('.find-films [data-ui="search.retry"]');
  await suggested(page);
  assert.equal(n, 2);
});

ui.test("whether questions can be asked is asked again when the server did not say", { allow: [/503/] }, async ({ page, goto, signIn, freshProfile }) => {
  let up = false;
  await page.route("**/api/ai/status", (route) => route.fulfill(up ? { json: { enabled: true } } : { status: 503, json: { error: "Starting" } }));
  await page.route("**/api/ai/recommend", (route) => route.fulfill({ json: answer }));
  await signIn(await freshProfile());
  const said = page.waitForResponse("**/api/ai/status");
  await goto("#/search");
  await said;
  await page.waitForTimeout(300);
  up = true;
  await asked(page, "a sad movie set in space");
  await suggested(page);
});

ui.run();
