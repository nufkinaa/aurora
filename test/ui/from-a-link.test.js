// A page opened from a link (a message, a note, another site): what closes it stays in Aurora.
// Behind it in this tab lies somebody else's page, and history.back() would go there.
// And the two pages that had a control or nothing at all to say: a remote with one TV, a taste
// page without a poster.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { SimTV } = require("./support/sim-tv");

const ui = suite();
const linked = async ({ page, srv }, hash) => {
  await page.goto("about:blank");
  await page.goto(`${srv.url}/${hash}`, { waitUntil: "domcontentloaded" });
};
const inAurora = async (page, hash) => {
  await page.waitForFunction((h) => location.protocol !== "about:" && location.hash === h && document.querySelector("#app .screen"), hash, { timeout: 8000 })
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

ui.run();
