// The door: who is watching, the password of the one pressed, staying signed in, and somebody
// else over the running app.
const assert = require("node:assert/strict");
const { suite, waitForScreen } = require("./helpers");
const { at, face, answer, press, says, who, inside } = require("./support/door");

const ui = suite({
  setup: async (srv) => {
    srv.profiles.locked = await srv.api.createProfile("Locked");
    srv.profiles.keeps = await srv.api.createProfile("Keeps");
    srv.profiles.open = await srv.api.createProfile("Open", { open: true });
    srv.profiles.unsure = await srv.api.createProfile("Unsure", { open: true });
    srv.profiles.changed = await srv.api.createProfile("Changed", { open: true });
    srv.profiles.frozen = await srv.api.createProfile("Frozen", { open: true });
  },
});
const UNLOCK = /Failed to load resource.*\/unlock/;
const note = (page) => page.locator(`${at} .door-note`);
const nobodyIn = async (page) => {
  assert.equal(await page.locator("#app .screen").count(), 0, "nothing of the app is there");
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-profile")), null, "nobody is remembered");
};
const unlockAnswers = async (page, how) => {
  await page.unroute("**/api/profiles/*/unlock").catch(() => {});
  if (how) await page.route("**/api/profiles/*/unlock", typeof how === "function" ? how : (r) => r.fulfill({ status: how[0], contentType: "application/json", body: JSON.stringify({ error: how[1] }) }));
};

ui.test("everybody's face is there, and nothing of the app; a wrong password says so and empties the field, the right one lets you in", { allow: [UNLOCK] }, async ({ page, goto, profiles }) => {
  await goto("#/", { wait: false });
  for (const name of ["Watcher", "Locked", "Open"]) await face(page, name).waitFor();
  await nobodyIn(page);
  await face(page, "Locked").click();
  await answer(page, "password", "definitely-wrong");
  await says(page, /Try again/);
  assert.equal(await page.inputValue(`${at} input[name="password"]`), "");
  await nobodyIn(page);
  await answer(page, "password", profiles.locked.password);
  await inside(page, "Locked");
});

ui.test("why it failed is said as it is: too many tries, a locked profile, no server; the password stays in the field", { allow: [UNLOCK] }, async ({ page, goto, profiles }) => {
  await goto("#/", { wait: false });
  await face(page, "Locked").click();
  for (const [how, want] of [
    [[429, "too many attempts"], /Too many tries/i],
    [[403, "locked by admin"], /is locked/],
    [[503, ""], /Something went wrong on the server/],
    [(r) => r.abort("connectionrefused"), /Can't reach Aurora/],
  ]) {
    await unlockAnswers(page, how);
    await answer(page, "password", profiles.locked.password);
    await says(page, want);
    assert.equal(await page.inputValue(`${at} input[name="password"]`), profiles.locked.password);
  }
  await nobodyIn(page);
});

// Nobody without a password is let in on a failure of the check: only the server's yes opens it.
ui.test("no password: it opens only on the server's yes, and Try again opens the one asked for last", { allow: [UNLOCK] }, async ({ page, goto }) => {
  await goto("#/", { wait: false });
  await unlockAnswers(page, (r) => r.abort("connectionrefused"));
  await face(page, "Unsure").click();
  await note(page).filter({ hasText: "Can't reach Aurora" }).waitFor();
  await nobodyIn(page);
  await unlockAnswers(page, [429, "too many attempts"]);
  await face(page, "Unsure").click();
  await note(page).filter({ hasText: /Too many tries/i }).waitFor();
  await nobodyIn(page);
  await unlockAnswers(page, [503, ""]);
  await face(page, "Open").click();
  await note(page).filter({ hasText: "Something went wrong" }).waitFor();
  await nobodyIn(page);
  await unlockAnswers(page, null);
  await press(page, "Try again");
  await inside(page, "Open");
});

ui.test("a password set, or a lock put on, since the faces were drawn counts", { allow: [UNLOCK] }, async ({ page, goto, api, profiles }) => {
  await goto("#/", { wait: false });
  await face(page, "Changed").waitFor();
  await api.post(`/api/profiles/${profiles.changed.id}/password`, { newPassword: "now-private-1", currentPassword: "" });
  await api.adminPost(`/api/admin/profiles/${profiles.frozen.id}/lock`, { locked: true });
  await face(page, "Frozen").click();
  await note(page).filter({ hasText: "Frozen is locked" }).waitFor();
  assert.equal(await note(page).locator("button").count(), 0, "trying again cannot help");
  await nobodyIn(page);
  await face(page, "Changed").click();
  await answer(page, "password", "now-private-1");
  await inside(page, "Changed");
});

ui.test("a tab stays in through a reload; the next one asks, unless this device keeps you signed in", async ({ page, context, goto, srv, profiles }) => {
  const enter = async (p, keep) => {
    await face(p, "Keeps").click();
    const sw = p.locator('[data-ui="signin.keep"]');
    if ((await sw.getAttribute("aria-checked")) !== String(keep)) await sw.click();
    await answer(p, "password", profiles.keeps.password);
    await inside(p, "Keeps");
  };
  await goto("#/", { wait: false });
  await enter(page, false);
  await page.reload();
  await waitForScreen(page);
  assert.equal(await who(page), "Keeps");

  const second = await context.newPage();
  await second.goto(srv.url);
  await enter(second, true);
  const third = await context.newPage();
  await third.goto(srv.url);
  await waitForScreen(third);
  assert.equal(await who(third), "Keeps", "kept: no password in a new tab");
});

ui.test("the last person stands first, and can start typing the password at once", async ({ page, context, goto, srv, profiles }) => {
  await goto("#/", { wait: false });
  await face(page, "Locked").click();
  if ((await page.getAttribute('[data-ui="signin.keep"]', "aria-checked")) === "true") await page.click('[data-ui="signin.keep"]');
  await answer(page, "password", profiles.locked.password);
  await inside(page, "Locked");
  const next = await context.newPage();
  await next.goto(srv.url);
  assert.equal(await next.locator(`${at} .door-face.big .door-name`).textContent(), "Locked");
  await next.waitForFunction(() => document.activeElement.matches(".door-face.big"));
  await next.keyboard.type(profiles.locked.password, { delay: 40 });
  assert.equal(await next.inputValue(`${at} input[name="password"]`), profiles.locked.password);
  await next.keyboard.press("Enter");
  await inside(next, "Locked");
});

ui.test("somebody else, over the running app: Escape goes back to the page, a password hands the app over", async ({ page, goto, signIn, profiles }) => {
  await signIn(profiles.open);
  await goto("#/movies");
  const menu = async () => { await page.click("#face"); await page.click('[data-ui="you.switch"]'); };
  await menu();
  await face(page, "Locked").waitFor();
  await page.keyboard.press("Escape");
  await inside(page, "Open");
  assert.equal(await page.evaluate(() => location.hash), "#/movies");
  await menu();
  await face(page, "Locked").click();
  await answer(page, "password", profiles.locked.password);
  await inside(page, "Locked");
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-profile")), profiles.locked.id);
});

ui.test("a phone's own Back does what the page's Back does: from a password to the faces, from the faces to the page they were opened over; and once you are in, Back is the app's", { viewport: { width: 390, height: 844 } }, async ({ page, goto, api, profiles }) => {
  await goto("#/", { wait: false });
  await face(page, "Keeps").click();
  await page.locator(`${at} input[name="password"]`).waitFor();
  await page.goBack();
  await face(page, "Keeps").waitFor();
  await nobodyIn(page);
  await face(page, "Keeps").click();
  await answer(page, "password", profiles.keeps.password);
  await inside(page, "Keeps");
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => (history.state || {}).over || null), null, "nothing of the door is left in the history");

  await page.evaluate(() => { location.hash = "#/movies"; });
  await page.waitForFunction(() => /Movies/.test(document.querySelector("#app .screen")?.innerText || ""));
  await page.evaluate(() => import("/js/face.js").then((m) => m.switchProfile()));
  await face(page, "Locked").click();
  await page.locator(`${at} input[name="password"]`).waitFor();
  await page.goBack();
  await face(page, "Locked").waitFor();
  await page.goBack();
  await inside(page, "Keeps");
  assert.equal(await page.evaluate(() => location.hash), "#/movies");
  await page.waitForTimeout(400);
  await page.goBack();
  await page.waitForFunction(() => !location.hash || location.hash === "#/");
  await inside(page, "Keeps");
});

ui.run({ concurrency: 2 });
