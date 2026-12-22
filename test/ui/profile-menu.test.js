// The menu under your face, on a computer: the keyboard's way through it, the other people who
// use this device, and a window too short for it.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const { face, answer, title, inside } = require("./support/door");

const ui = suite({
  setup: async (srv) => {
    // an account that can sign out (the menu's last line)
    const p = await srv.api.createProfile("Mira");
    await srv.api.post("/api/auth/claim", { profileId: p.id, username: "mira" }, await srv.api.as(p));
    srv.profiles.mira = { ...p, username: "mira" };
    srv.profiles.noam = await srv.api.createProfile("Noam");
  },
});
// a browser signed in to an account: its session cookie, then its profile
const asMira = async ({ api, context, srv, signIn, profiles }) => {
  const login = await api.post("/api/auth/login", { username: "mira", password: profiles.mira.password });
  await context.addCookies([{ name: "aurora_session", value: login.session, url: srv.url }]);
  await signIn(profiles.mira);
};
const on = (page) => page.evaluate(() => { const n = document.activeElement; return n.id || (n.querySelector(".menu-words") || n).textContent; });
const lines = (page) => page.locator(".menu-line .menu-words").allTextContents();

ui.test("the keyboard: Enter opens it on its first line, the arrows go round it, Escape gives the face the focus back, Enter goes there", async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  await page.focus("#face");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".menu");
  const all = await lines(page);
  assert.equal(all[all.length - 1], "Sign out");
  assert.equal(await page.getAttribute("#face", "aria-expanded"), "true");
  for (const want of [...all, all[0]]) { assert.equal(await on(page), want); await page.keyboard.press("ArrowDown"); }
  await page.keyboard.press("End");
  assert.equal(await on(page), "Sign out");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".menu", { state: "detached" });
  assert.equal(await on(page), "face");
  assert.equal(await page.getAttribute("#face", "aria-expanded"), "false");
  await page.keyboard.press("Enter");
  await page.locator(".menu-line", { hasText: "Settings" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash === "#/preferences");
  await page.waitForSelector(".menu", { state: "detached" });
});

ui.test("somebody else who uses this device is one press away: their password, and Back is the page you were on", async ({ page, goto, signIn, profiles }) => {
  await signIn(profiles.noam);
  await goto("#/movies");
  await page.click("#face");
  await page.click('[data-ui="you.switch"]');
  await face(page, "Mira").click();
  await answer(page, "password", profiles.mira.password);
  await inside(page, "Mira");
  await page.evaluate((id) => sessionStorage.removeItem(`aurora-token-${id}`), profiles.noam.id); // (another day: this tab no longer holds Noam's unlock)
  await page.click("#face");
  await page.locator(".menu-line", { hasText: "Noam" }).click();
  await title(page, "Noam");
  await page.keyboard.press("Escape");
  await inside(page, "Mira");
  assert.equal(await page.evaluate(() => location.hash), "#/");
});

ui.test("a window too short for it: the menu stays inside, and every line can be reached", { viewport: { width: 900, height: 400 } }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  await page.focus("#face");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  const box = await page.locator(".menu").boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 400 && box.x >= 0 && box.x + box.width <= 900, JSON.stringify(box));
  for (let i = (await lines(page)).length; i > 0; i--) {
    const at = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return [r.top, r.bottom]; });
    assert.ok(at[0] >= box.y - 1 && at[1] <= box.y + box.height + 1, `${await on(page)} is out of view`);
    await page.keyboard.press("ArrowDown");
  }
});

ui.run({ concurrency: 2 });
