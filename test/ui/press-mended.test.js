// What the robot found (press-*.test.js) and was put right, where the robot itself does not come
// by: a page opened from a link, and the smallest iPhone.
// Behind a page from a link (a message, a note, another site) lies somebody else's page in this
// tab: what closes it may not go there with history.back().
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { SimTV } = require("./support/sim-tv");
const { small, wear } = require("./support/apple");

const ui = suite({ setup: (srv) => fetch(srv.url).then((r) => r.text()) }); // (a server that has just started writes its first page once, on a full machine for long)
const linked = async ({ page, srv }, hash) => {
  await page.goto("about:blank");
  await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded", timeout: 45000 });
};
const inAurora = async (page, hash) => {
  await page.waitForFunction((h) => location.protocol !== "about:" && location.hash === h && document.querySelector("#app .screen"), hash, { timeout: 20000 })
    .catch(() => assert.fail(`left for ${page.url()}, not for ${hash}`));
};
const press = (page, name) => page.getByRole("button", { name, exact: true }).click();

ui.test("the remote: Close leads to Home, and the one TV's name is no button", { viewport: PHONE }, async (h) => {
  const { page, freshProfile, signIn, srv } = h;
  const profile = await freshProfile();
  const tv = new SimTV({ url: srv.url, profile, name: "Living room TV" });
  await tv.start();
  try {
    await signIn(profile);
    await linked(h, "#/remote");
    const name = page.locator(".rm button", { hasText: "Living room TV" }).first();
    await name.waitFor();
    assert.equal(await name.isDisabled(), true, "there is no other TV to change to");
    await press(page, "Close the remote");
    await inAurora(page, "#/");
  } finally { await tv.stop(); }
});

ui.test("Pick a few you loved: says so when there is nothing to pick, and Done leads to You", { viewport: PHONE }, async (h) => {
  const { page, freshProfile, signIn } = h;
  await signIn(await freshProfile());
  await page.route(/\/taste\/deck/, (r) => r.fulfill({ json: { cards: [] } }));
  await linked(h, "#/taste");
  await page.getByText("Aurora has nothing to show you right now. Look for one by its name.").waitFor();
  await press(page, "Done");
  await inAurora(page, "#/preferences");
});

const SMALL = { viewport: small.viewport, device: small.device };

ui.test("the smallest iPhone: the password's field at the door stands clear of the keyboard", SMALL, async (h) => {
  const { page, api, srv } = h;
  const locked = await api.createProfile(`Lock ${Date.now().toString(36)}`);
  await wear(page, small);
  await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.getByRole("button", { name: locked.name }).tap();
  const field = page.locator(".door input[type=password]");
  await field.waitFor();
  await field.tap();
  await page.waitForFunction(() => document.documentElement.classList.contains("keys-up"));
  const room = () => field.evaluate((n) => Math.round(visualViewport.height - n.getBoundingClientRect().bottom));
  await page.waitForTimeout(300);
  assert.ok((await room()) >= 8, `${await room()} px between the field and the keyboard`);
});

ui.test("the smallest iPhone: no month lies under \"Today\"", SMALL, async ({ page, freshProfile, signIn, goto }) => {
  await signIn(await freshProfile());
  await goto("#/calendar", { selector: ".cal-nav" });
  const gap = await page.evaluate(() => {
    const h = document.querySelector(".cal .browse-head h1"), nav = document.querySelector(".cal-nav");
    for (const n of nav.children) n.hidden = false;
    h.firstChild.textContent = "September";
    const r = document.createRange(); r.selectNodeContents(h.firstChild);
    return Math.round(nav.getBoundingClientRect().left - r.getBoundingClientRect().right);
  });
  assert.ok(gap >= 2, `${gap} px between September and Today`);
});

ui.run();
