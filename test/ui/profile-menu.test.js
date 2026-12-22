// The profile menu on a computer (the avatar's chip, top right), redesigned
// 2026-12-11. elia: twelve plain lines, no icons, no grouping, while the
// phone's More menu shows the same places with icons, a rule between groups
// and the page you are on lit — "the two should feel like one product".
// Pinned here:
//  · every line leads with its icon, the icons in one column, the words in
//    the next (your name on the words' line, your avatar on the icons');
//  · the groups and their order: you | your places | help | the way out;
//  · the page you are on is lit, and said (aria-current), as More does;
//  · the keyboard: Enter opens it on its first line, the arrows walk it in
//    order and stay inside, Escape closes it and the chip has the focus
//    again; opened with a pointer, no line is lit until one is pointed at;
//  · rows are 40 px or more (56 with a second line, 44 under a finger);
//  · it hangs from its chip (8 below, right edges on one line) and never
//    runs off the foot of a short window: you and the way out stay in view,
//    the lines between them scroll.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite({
  setup: async (srv) => {
    // an account that can sign out (the menu's last line)
    const p = await srv.api.createProfile("Mira");
    await srv.api.post("/api/auth/claim", { profileId: p.id, username: "mira" }, await srv.api.as(p));
    srv.profiles.mira = { ...p, username: "mira" };
  },
});
const WIDE = { width: 1440, height: 900 };

// a browser signed in to an account: its session cookie, then its profile
const as = async ({ api, context, srv, signIn }, p) => {
  const login = await api.post("/api/auth/login", { username: p.username, password: p.password });
  await context.addCookies([{ name: "aurora_session", value: login.session, url: srv.url }]);
  await signIn(p);
  return p;
};
const asMira = (h) => as(h, h.profiles.mira);

// The open menu, at rest (it drops in: measured once that is over).
const settle = (page) => page.evaluate(() => Promise.all(document.querySelector(".nav-menu-wrap").getAnimations({ subtree: true })
  .filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
const openWithKeys = async (page) => {
  // (the pointer somewhere the menu will not open under it: a row under a
  // resting pointer takes the focus, as everywhere on the site)
  await page.mouse.move(200, 400);
  await page.focus("#nav-profile");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".nav-menu");
  await settle(page);
};
const focused = (page) => page.evaluate(() => (document.activeElement && (document.activeElement.dataset.menu || document.activeElement.id)) || "");

const ORDER = ["switch", "children", "settings", "downloads", "saved", "calendar", "new", "group", "party", "apps", "report", "signout"];

ui.test("the keyboard: Enter opens it on its first line, the arrows walk it in order and stay inside, Escape closes it and gives the chip the focus back", { viewport: WIDE }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  assert.equal(await page.getAttribute("#nav-profile", "aria-haspopup"), "menu");
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  await openWithKeys(page);
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "true");
  const walked = [await focused(page)];
  for (let i = 1; i < ORDER.length; i++) { await page.keyboard.press("ArrowDown"); walked.push(await focused(page)); }
  assert.deepEqual(walked, ORDER, "down the menu, line by line");
  // the keyboard's line is drawn: turned over white, as More's is
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).backgroundColor), "rgb(255, 255, 255)");
  // the last line is the end: the arrows do not leave the menu, whichever way
  for (const key of ["ArrowDown", "ArrowRight", "ArrowLeft"]) { await page.keyboard.press(key); assert.equal(await focused(page), "signout", key); }
  const back = [];
  for (let i = 1; i < ORDER.length; i++) { await page.keyboard.press("ArrowUp"); back.push(await focused(page)); }
  assert.deepEqual(back, ORDER.slice(0, -1).reverse(), "and back up");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(page), "switch", "the first line is the top");
  await page.keyboard.press("End");
  assert.equal(await focused(page), "signout");
  await page.keyboard.press("Home");
  assert.equal(await focused(page), "switch");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".nav-menu-wrap", { state: "detached" });
  assert.equal(await focused(page), "nav-profile", "the chip has the focus again");
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  // and the arrows are the page's again
  await page.keyboard.press("ArrowLeft");
  assert.notEqual(await focused(page), "nav-profile");

  // Enter on a line goes there, and the menu is gone
  await openWithKeys(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(page), "settings");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash === "#/preferences");
  assert.equal(await page.locator(".nav-menu-wrap").count(), 0);
});

ui.run({ concurrency: 2 });
