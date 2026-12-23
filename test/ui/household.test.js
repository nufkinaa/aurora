// Recommendations between the people of a house, where they meet the rest of
// the website: one person muted, the switches in Settings, the toast when one
// arrives, and the end of a film. (The Share sheet: title.test.js. The page with what you got
// and what you sent: people.test.js. The rules: test/household.test.js.)
const assert = require("node:assert/strict");
const { suite, PHONE, DESKTOP, player, certificatesSeed, shot, signIn: signInAs, goto: gotoOn } = require("./helpers");

const ui = suite({
  server: { seed: { "cache/certificates.json": certificatesSeed({ film1: 0, film2: 18, show: 7 }) } },
});

let n = 0;
// a fresh open profile with a readable name ("Dana", "Dana2", …)
const seenNames = new Map();
const person = (api, name, o = {}) => {
  n++;
  const k = (seenNames.get(name) || 0) + 1;
  seenNames.set(name, k);
  return api.createProfile(k === 1 ? name : `${name}${k}`, { open: true, ...o });
};
const cat = (i) => ({ imdbId: `tt${8100000 + i}`, type: i % 2 ? "movie" : "show", title: `Catalogue ${i}`, year: 2024, poster: null });
const send = (api, from, to, title, note = "") => api.post(`/api/profiles/${from.id}/recommend`, { to: [].concat(to).map((p) => p.id), title, note });
const toastSays = (page, re) => page.waitForFunction((src) => [...document.querySelectorAll("#toasts .toast")].some((t) => new RegExp(src).test(t.innerText.replace(/\s+/g, " "))), re.source, { timeout: 15000 });
const HH_ROW = '#app section.row[data-row-id="household"]';

ui.test("a recommendation's own menu: No more from Avi, taken back with Undo; the next one from Avi does not come", { viewport: PHONE }, async ({ page, goto, signIn, api, lib }) => {
  const dana = await person(api, "Dana");
  const avi = await person(api, "Avi");
  const muted = async () => (await api.get(`/api/profiles/${dana.id}/household/settings`)).people.find((p) => p.id === avi.id).muted;
  const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await page.waitForTimeout(100); } throw new Error("never"); };
  await send(api, avi, [dana], { id: lib.film1.id }, "Watch this");
  await signIn(dana);
  await goto("#/household");
  const card = page.locator("#app .card", { hasText: "Test Film One" }).first();
  const mute = async () => { await card.locator(".card-more").click(); await page.locator(".menu-line", { hasText: `No more from ${avi.name}` }).click(); await card.waitFor({ state: "detached" }); };
  await mute();
  await until(muted);
  await page.locator("#toasts .toast button", { hasText: "Undo" }).click();
  await until(async () => !(await muted()));
  await card.waitFor();
  await mute();
  await until(muted);
});

ui.test("Settings: recommendations off and on again, and somebody muted is heard from again", { viewport: PHONE }, async ({ page, goto, signIn, api }) => {
  const dana = await person(api, "Dana");
  const avi = await person(api, "Avi");
  const settings = () => api.get(`/api/profiles/${dana.id}/household/settings`);
  const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await page.waitForTimeout(100); } throw new Error("never"); };
  await api.post(`/api/profiles/${dana.id}/household/settings`, { muted: [avi.id] });
  await signIn(dana);
  await goto("#/preferences/watching");
  const sw = page.locator('[data-ui="settings.recommend"]');
  await sw.click();
  await until(async () => (await settings()).on === false);
  await sw.click();
  await until(async () => (await settings()).on === true);
  await page.locator('[data-ui="settings.link"]', { hasText: "People you muted" }).click();
  await page.locator(".modal", { hasText: avi.name }).locator('[data-ui="settings.hh.mute"]').click();
  await until(async () => !(await settings()).people.find((p) => p.id === avi.id).muted);
});

ui.test("something arrives — a toast with Show, and the row takes it in", { viewport: PHONE }, async ({ page, goto, signIn, api }) => {
  const avi = await person(api, "Avi");
  const ben = await person(api, "Ben");
  await signIn(avi);
  // the live socket has said who it is: only then can a ping reach it
  const hello = new Promise((resolve) => page.on("websocket", (ws) => ws.on("framesent", (f) => { if (/"type":"hello"/.test(String(f.payload))) resolve(); })));
  await goto("#/");
  await page.waitForSelector("#app .screen");
  await hello;
  await page.waitForTimeout(300);
  const c = cat(3000 + n);
  await send(api, ben, avi, c, "Trust me");
  await toastSays(page, new RegExp(`${ben.name} recommended ${c.title}`));
  await page.waitForSelector(HH_ROW);
  await shot(page, "phone-14-arrival-toast");
  // Show opens the title (here a catalogue title, whose page cannot load
  // offline and goes back — the address it went to is what counts)
  await page.evaluate(() => { window.__hashes = []; addEventListener("hashchange", () => window.__hashes.push(location.hash)); });
  await page.locator("#toasts .toast", { hasText: "recommended" }).locator(".toast-act").click();
  await page.waitForFunction((id) => window.__hashes.some((h) => h.includes(id)), c.imdbId);
});

ui.test("a film somebody loved: who would like it, and one press tells them", { viewport: DESKTOP }, async ({ page, signIn, api, lib, srv }) => {
  const dana = await person(api, "Dana");
  for (const n of ["Avi", "Ben", "Gil", "Zoe"]) await person(api, n);
  await signIn(dana);
  // (the server's guess: Zoe first)
  await page.route("**/recommend/people*", async (r) => { const got = await (await r.fetch()).json(); for (const p of got.people) if (p.name.startsWith("Zoe")) p.might = 0.02; await r.fulfill({ json: got }); });
  await player.open(page, srv, lib.film1.id);
  await player.jump(page, 40); // the last half minute (the film is a minute long)
  await page.locator(".player .end-words button", { hasText: "Loved it" }).click({ timeout: 20000 });
  const faces = page.locator(".player .end-face");
  await faces.first().waitFor();
  assert.ok((await faces.count()) <= 3);
  assert.match(await faces.first().textContent(), /Zoe/);
  await shot(page, "desktop-15-who-would-like-it");
  await faces.first().click();
  await page.waitForFunction(() => /Sent/.test(document.querySelector(".player .end-face").textContent));
  assert.ok(await page.locator(".player video").count(), "the player is still there");
});

ui.test("in a big household: who might love it stands above everyone; what they loved is said in one line", { viewport: PHONE }, async ({ page, goto, signIn, api, lib }) => {
  const avi = await person(api, "Avi");
  await signIn(avi);
  const people = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `Person ${String.fromCharCode(76 - i)}`, avatar: "🙂", state: "ok", line: "", waitMin: 0, ...(i === 3 ? { might: 0.04 } : i === 7 ? { might: 0.01 } : {}) }));
  await page.route("**/recommend/people*", (r) => r.fulfill({ json: { people, noteMax: 140, perPerson: 4, perHour: 12 } }));
  await page.route("**/household/loved", (r) => r.fulfill({ json: { items: [{ key: "tt1", title: "Arrival", who: ["Dana"], line: "Dana loved Arrival" }] } }));
  await goto(`#/movie/${lib.film1.id}`);
  await page.locator('[data-ui="detail.recommend"]').click();
  await page.waitForSelector('.share-people [data-pid="x7"]');
  assert.deepEqual(await page.locator(".share-people h3").allInnerTexts(), ["Might love it", "Everyone"]);
  assert.deepEqual((await page.locator(".share-people .person b").allInnerTexts()).slice(0, 5), ["Copy link", "Person E", "Person I", "Person A", "Person B"]);
  await shot(page, "phone-15-might-love");
  await page.keyboard.press("Escape");
  await page.evaluate(async (profile) => (await import("/js/ws.js")).emit({ type: "household_loved", profile }), avi.id);
  await toastSays(page, /Dana loved Arrival/);
});

ui.test("Watch together: pick who to ask in; it reaches them where they are, and only them", { viewport: PHONE }, async ({ page, goto, signIn, api, lib, context, srv }) => {
  const dana = await person(api, "Dana");
  const avi = await person(api, "Avi");
  const ben = await person(api, "Ben");
  const cleo = await person(api, "Cleo");
  await signIn(dana);
  const others = [];
  for (const [who, where] of [[avi, "#/"], [ben, "#/"], [cleo, "#/movies"]]) {
    const ctx = await context.browser().newContext({ viewport: PHONE, serviceWorkers: "block" });
    const pg = await ctx.newPage();
    await signInAs(pg, srv, who);
    const hello = new Promise((ok) => pg.on("websocket", (ws) => ws.on("framesent", (f) => { if (/"type":"hello"/.test(String(f.payload))) ok(); })));
    await gotoOn(pg, srv, where);
    await pg.waitForSelector("#app .screen");
    await hello;
    others.push({ ctx, pg });
  }
  const [a, b, c] = others;
  try {
    await goto(`#/movie/${lib.film1.id}`);
    await page.locator('[data-ui="detail.more"]').click();
    await page.locator('[data-ui="detail.party"]').click();
    for (const who of [avi, cleo]) await page.locator(`.share-people [data-pid="${who.id}"]`).click();
    await shot(page, "phone-16-ask-in");
    await page.locator('[data-ui="party.ask.send"]').click();
    await page.waitForFunction(() => /^#\/play\/.*party=/.test(location.hash));
    // away from Home a notice says it; on Home the page's own line does, and that is enough
    await toastSays(c.pg, new RegExp(`${dana.name} is watching`));
    await a.pg.waitForSelector('[data-ui="home.party"]');
    await a.pg.waitForTimeout(900);
    assert.equal(await a.pg.locator("#toasts .toast", { hasText: "is watching" }).count(), 0, "said once");
    await shot(a.pg, "phone-17-asked-in");
    assert.equal(await b.pg.locator('[data-ui="home.party"]').count(), 0, "who was not asked sees nothing");
    await c.pg.locator("#toasts .toast", { hasText: "is watching" }).locator(".toast-act").click();
    await a.pg.locator('[data-ui="home.party"]').click();
    for (const pg of [a.pg, c.pg]) await pg.waitForFunction(() => /^#\/play\/.*party=/.test(location.hash));
  } finally {
    for (const o of others) await o.ctx.close();
  }
});

ui.run();
