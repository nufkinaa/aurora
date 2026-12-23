// People: what somebody you know told you to watch (public/js/screens/household.js)
// and somebody from a film (public/js/personSheet.js). Sending a title is
// household.test.js; the rules are in test/household*.test.js and test/person.test.js.
//
// The instance has no network, so the people of a film are seeded where the
// server keeps them (support/person-seed.js):
//   Nora Chris, a director: Test Film One and Test Film Two (18+) and Test Show,
//   all here; Stars Between, not here; Unrated Thing, no age rating.
const assert = require("node:assert/strict");
const { suite, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const { seed, STARS } = require("./support/person-seed");

const ui = suite({ server: { seed: seed() } });

const seen = new Map();
const person = (api, name, o = {}) => {
  const n = (seen.get(name) || 0) + 1;
  seen.set(name, n);
  return api.createProfile(n === 1 ? name : `${name}${n}`, { open: true, ...o });
};
const send = async (api, from, to, title, note = "") => api.post(`/api/profiles/${from.id}/recommend`, { to: [to.id], title, note }, await api.as(from));
const cards = (page) => page.locator("#app .grid .card").evaluateAll((n) => n.map((c) => c.getAttribute("aria-label")));

ui.test("From people you know: who sent it and what they wrote, Not for me with Undo", async ({ page, goto, signIn, api, lib }) => {
  const dana = await person(api, "Dana");
  const avi = await person(api, "Avi");
  await send(api, dana, avi, { id: lib.film1.id }, "Short, sweet and very odd");
  await send(api, dana, avi, { id: lib.show.id });
  await signIn(avi);
  await goto("#/household");
  await page.waitForSelector("#app .grid .card[aria-label]");
  const mine = await cards(page);
  assert.equal(mine.length, 2);
  assert.ok(mine.some((t) => t.includes("Test Film One") && t.includes(dana.name) && t.includes("Short, sweet and very odd")), JSON.stringify(mine));

  await page.click('#app .grid .card[aria-label^="Test Show"]', { button: "right" });
  await page.click('.menu [role^="menuitem"]:has-text("Not for me")');
  await page.waitForFunction(() => document.querySelectorAll("#app .grid .card").length === 1);
  await page.click('#toasts button:has-text("Undo")');
  await page.waitForFunction(() => document.querySelectorAll("#app .grid .card").length === 2);
});

ui.test("what you sent says what became of it", async ({ page, goto, signIn, api, lib }) => {
  const dana = await person(api, "Dana");
  const avi = await person(api, "Avi");
  await send(api, dana, avi, { id: lib.film1.id });
  await api.setProgress(avi, lib.film1.id, 59, 60);
  await signIn(dana);
  await goto("#/household/sent");
  await page.waitForSelector('#app .grid .card[aria-label^="Test Film One"]');
  assert.ok((await cards(page)).some((t) => t === `Test Film One: ${avi.name} has watched it`), JSON.stringify(await cards(page)));
});

const openNora = async ({ page, goto, signIn, api, me }) => {
  await signIn(me || await person(api, "Reader"));
  await goto("#/search");
  await page.route(/\/api\/search\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ json: { ...body, person: { id: "tmdb:525", name: "Nora Chris", dept: "Directing", photo: null, count: body.results.length, first: true } } });
  });
  await page.locator(page.viewportSize().width < 760 ? "#find-own" : "#find").fill("test film one");
  await page.click(".find-person");
  await page.waitForSelector(".person .grid .card[aria-label]");
};

ui.test("somebody from a film: two lines, what they made with what is here first; Escape closes only the sheet, a press opens the title", async (h) => {
  const { page } = h;
  await openNora(h);
  assert.equal(await page.textContent(".person .modal-title"), "Nora Chris");
  assert.match(await page.textContent(".person .modal-sub"), /Director.*born 1970/);
  const films = await page.locator(".person .grid .card").evaluateAll((n) => n.map((c) => c.getAttribute("aria-label").split(",")[0]));
  assert.deepEqual(films.slice(0, 3).sort(), ["Test Film One", "Test Film Two", "Test Show"], "what is here first");
  assert.ok(films.includes("Stars Between"));
  await page.keyboard.press("Escape");
  await page.waitForSelector(".person", { state: "detached" });
  assert.equal(await page.evaluate(() => location.hash), "#/search");
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("find-person")), true, "the focus is back where it was");
  await page.click(".find-person");
  await page.route(`**/api/discover/meta/movie/${STARS}**`, (route) => route.fulfill({ json: { imdbId: STARS, type: "movie", title: "Stars Between", year: 2014, genres: [], cast: [], trailers: [] } }));
  await page.click('.person .card[aria-label^="Stars Between"]');
  await page.waitForFunction((id) => location.hash === `#/discover/movie/${id}`, STARS);
  await page.waitForSelector(".person", { state: "detached" });
  // Back leads to where it was pressed: their films, over the page they were opened on
  await page.goBack();
  await page.waitForSelector('.person .grid .card[aria-label^="Stars Between"]');
  assert.equal(await page.evaluate(() => location.hash), "#/search");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".person", { state: "detached" });
});

ui.test("a full house at the door: the search field stays where it is while a name is typed, and Enter opens the one it means", async ({ page, srv, api }) => {
  for (let i = 0; i < 14; i++) await person(api, `Door ${String.fromCharCode(65 + i)}`);
  await page.goto(srv.url);
  const field = page.locator(".door-find");
  await field.waitFor();
  const middle = async () => { const b = await field.boundingBox(); return Math.round(b.x + b.width / 2); };
  const before = await middle();
  await field.pressSequentially("door c");
  await page.waitForFunction(() => document.querySelectorAll(".door-row .door-face").length === 1);
  assert.equal(await middle(), before);
  const low = await field.boundingBox();
  assert.ok((await page.locator(".door-row .door-face").boundingBox()).y >= low.y + low.height, "the face stands under the field");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".door", { state: "detached" });
});

ui.test("phone: a person's sheet fits, and a child sees only what is for them", { viewport: PHONE, allow: [/Failed to load resource.*403/] }, async (h) => {
  const { page, api } = h;
  await openNora({ ...h, me: await person(api, "Kid", { kids: { maxAge: 7 } }) });
  await assertNoHorizontalOverflow(page, "the person's sheet");
  const films = await page.locator(".person .grid .card").evaluateAll((n) => n.map((c) => c.getAttribute("aria-label").split(",")[0]));
  assert.ok(films.includes("Test Film One") && !films.includes("Test Film Two") && !films.includes("Unrated Thing"), JSON.stringify(films));
});

ui.test("somebody nobody knows: it says so and offers to search the name", { allow: [/Failed to load resource.*\/api\/person\//] }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  await page.route(/\/api\/search\?/, async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, person: { id: "tmdb:600", name: "Ada Actor", dept: "Acting", photo: null, count: body.results.length, first: true } } });
  });
  await page.fill("#find", "test film one");
  await page.click(".find-person");
  await page.click('.person [data-ui="person.search"]');
  await page.waitForSelector(".person", { state: "detached" });
  await page.waitForFunction(() => document.getElementById("find").value === "Ada Actor");
});

ui.run({ concurrency: 3 });
