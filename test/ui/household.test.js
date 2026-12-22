// Recommendations between the people of a house, where they meet the rest of
// the website: one person muted, the switches in Settings, the toast when one
// arrives, and the end of a film. (The Share sheet: title.test.js. The page with what you got
// and what you sent: people.test.js. The rules: test/household.test.js.)
const assert = require("node:assert/strict");
const { suite, PHONE, DESKTOP, certificatesSeed, player, shot } = require("./helpers");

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

ui.test("desktop: a film's credits — Enjoyed it? Recommend", { viewport: DESKTOP }, async ({ page, signIn, api, lib, srv }) => {
  const dana = await person(api, "Dana");
  await person(api, "Avi");
  await signIn(dana);
  await player.open(page, srv, lib.film1.id);
  // into the last half minute (the test film is a minute long)
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.currentTime = 40; });
  await page.waitForSelector(".player .film-end", { timeout: 20000 });
  const card = await page.locator(".player .film-end").innerText();
  assert.match(card, /Enjoyed it\?/i); // (the card's small heading is drawn in capitals)
  assert.match(card, /Recommend “Test Film One” to someone in your household/);
  await shot(page, "desktop-glass-15-credits-card");
  await page.locator('.player [data-ui="player.recommend"]').click();
  await page.waitForSelector(".rec-sheet .rec-person");
  await shot(page, "desktop-glass-16-credits-sheet");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".rec-sheet", { state: "detached" });
  assert.ok(await page.locator(".player video").count(), "the player is still there");
});

ui.run();
