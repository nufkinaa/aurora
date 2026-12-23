// "Pick a few you loved" (#/taste): a tap says so and is saved at once, another takes it back,
// others come on asking and any title can be looked up, and somebody new meets the page once,
// before Home. The private server is given a well-known list of its own
// (data/cache/search-known.json), its posters drawn here.
const assert = require("node:assert/strict");
const { suite, waitForScreen, assertNoHorizontalOverflow, PHONE } = require("./helpers");
const { answer, face } = require("./support/door");

const GENRES = ["Horror", "Comedy", "Drama", "Sci-Fi", "Animation", "Crime", "Romance", "Documentary", "Thriller", "Fantasy"];
const COLORS = ["#5b3b8c", "#2c6e8f", "#8f4b2c", "#2c8f5a", "#8f2c6a", "#6a8f2c", "#2c3e8f", "#8f7a2c"];
const posterOf = (i, title) =>
  "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="${COLORS[i % COLORS.length]}"/>` +
    `<text x="150" y="225" font-family="sans-serif" font-size="26" fill="#fff" text-anchor="middle">${title}</text></svg>`);
const KNOWN = Array.from({ length: 80 }, (_, i) => {
  const type = i % 3 === 2 ? "series" : "movie";
  const title = `Known ${type === "series" ? "Show" : "Film"} ${i + 1}`;
  return {
    imdbId: `tt8${String(100000 + i).padStart(6, "0")}`, type: type === "series" ? "show" : "movie", title,
    year: 1975 + ((i * 7) % 50), poster: posterOf(i, title), rating: 6.5 + (i % 25) / 10,
    genres: [GENRES[i % GENRES.length], GENRES[(i * 3 + 1) % GENRES.length]], // (HTML-escaped, as Cinemeta sends names: the line must read plain — src/lib/htmltext.js)
    cast: ["Ann O&apos;Actor", "Bo Actor"], director: ["Cy Director"],
    k: i,
  };
});

const ui = suite({
  server: { seed: { "cache/search-known.json": { v: 1, at: Date.now(), tried: Date.now(), titles: KNOWN } } },
});

const tiles = (page) => page.locator(".loved-grid .love");
const names = (page) => tiles(page).evaluateAll((l) => l.map((n) => n.getAttribute("aria-label")));
const loved = async (api, p) => (await api.get(`/api/profiles/${p.id}/taste`, await api.as(p))).liked.map((t) => t.title).sort();
const until = async (fn, want, what) => {
  let got;
  for (let i = 0; i < 60; i++) { got = await fn(); if (JSON.stringify(got) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(got, want, what);
};
const open = async ({ page, goto, signIn, freshProfile }) => {
  const p = await freshProfile();
  await signIn(p);
  await goto("#/taste");
  await page.waitForFunction(() => document.querySelectorAll(".loved-grid .love").length === 12);
  return p;
};

ui.test("a tap loves, another takes it back; the server has it, and a reload shows it", async (h) => {
  const { page, api } = h;
  const p = await open(h);
  const [a, b, c] = await names(page);
  for (const n of [a, b, c]) await tiles(page).and(page.getByLabel(n, { exact: true })).click();
  await until(() => loved(api, p), [a, b, c].sort());
  await tiles(page).and(page.getByLabel(b, { exact: true })).click();
  await until(() => loved(api, p), [a, c].sort(), "taken back");
  await page.reload();
  await waitForScreen(page);
  const before = page.locator(".row", { hasText: "You loved" }).locator(".love");
  await before.first().waitFor(); // (the page asks the server first)
  assert.deepEqual((await before.evaluateAll((l) => l.map((n) => n.getAttribute("aria-label")))).sort(), [a, c].sort());
  assert.ok(!(await names(page)).some((n) => [a, c].includes(n)), "what was said is not asked again");
  await before.first().click();
  await until(async () => (await loved(api, p)).length, 1, "an old answer can be taken back there");
});

ui.test("others come in the place of what was not loved, and a title can be looked up", async (h) => {
  const { page, api } = h;
  const p = await open(h);
  const first = await names(page);
  await tiles(page).nth(4).click();
  await page.click('[data-ui="taste.more"]');
  await page.waitForFunction((was) => { const now = [...document.querySelectorAll(".loved-grid .love")].map((n) => n.getAttribute("aria-label")); return now[4] === was[4] && now.filter((n) => was.includes(n)).length === 1; }, first);
  // (which twelve stand there differs from person to person: the one looked up must not be the one
  // loved already, a second tap takes it back)
  const other = first[4] === "Known Film 41" ? "Known Film 44" : "Known Film 41";
  await page.fill('[data-ui="taste.search"]', other);
  const hit = tiles(page).and(page.getByLabel(other, { exact: true }));
  await hit.click();
  await until(() => loved(api, p), [first[4], other].sort());
  await page.fill('[data-ui="taste.search"]', "");
  await page.waitForFunction(() => document.querySelectorAll(".loved-grid .love").length === 12);
});

ui.test("a tap that was not saved is taken back on the page, and says so", { allow: [/Failed to load resource.*taste/] }, async (h) => {
  const { page } = h;
  await open(h);
  await page.route("**/taste/answer", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":""}' }));
  await tiles(page).first().click();
  await page.waitForFunction(() => /wasn't saved/.test(document.getElementById("toasts").innerText));
  assert.equal(await tiles(page).first().getAttribute("aria-pressed"), "false");
});

ui.test("somebody new on a phone: the page once, before Home; Skip goes home, and it does not come again", { viewport: PHONE }, async ({ page, goto, api }) => {
  const p = await api.createProfile("Newcomer");
  await goto("#/", { wait: false });
  await face(page, p.name).click();
  await answer(page, "password", p.password);
  await page.waitForFunction(() => location.hash === "#/taste" && document.querySelectorAll(".loved-grid .love").length === 12);
  await assertNoHorizontalOverflow(page, "the posters on a phone");
  const done = page.locator('[data-ui="taste.done"]');
  assert.equal(await done.textContent(), "Skip");
  await tiles(page).first().click();
  assert.equal(await done.textContent(), "Done");
  await done.click();
  await page.waitForFunction(() => location.hash === "#/");
  await page.reload();
  await waitForScreen(page);
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => location.hash), "#/");
});

ui.run({ concurrency: 2 });
