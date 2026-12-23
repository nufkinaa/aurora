// What the robot found (press-*.test.js) and was put right, where the robot itself does not come
// by: a page opened from a link, and the smallest iPhone.
// Behind a page from a link (a message, a note, another site) lies somebody else's page in this
// tab: what closes it may not go there with history.back().
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { SimTV } = require("./support/sim-tv");
const { phoneSide, small, tabletSide, wear } = require("./support/apple");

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

const withTv = (fn) => async (h) => {
  const profile = await h.freshProfile();
  const tv = new SimTV({ url: h.srv.url, profile, name: "Living room TV" });
  await tv.start();
  try {
    await h.signIn(profile);
    await linked(h, "#/remote");
    const name = h.page.locator(".rm button", { hasText: "Living room TV" }).first();
    await name.waitFor();
    await fn({ ...h, name });
  } finally { await tv.stop(); }
};

ui.test("the remote on the smallest iPhone, on its side: Back and Home stand under the pad, not off the screen", { viewport: { width: 568, height: 320 } }, withTv(async ({ page }) => {
  const right = (n) => page.locator(n).evaluate((e) => Math.round(e.getBoundingClientRect().right));
  assert.ok(await right(".rm-row .btn:last-child") <= await right(".rm-pad") + 1, `Home ends at ${await right(".rm-row .btn:last-child")} px, the pad at ${await right(".rm-pad")}`);
}));

ui.test("the remote from a link: Close leads to Home", { viewport: PHONE }, withTv(async ({ page }) => {
  await press(page, "Close the remote");
  await inAurora(page, "#/");
}));

ui.test("the remote with one TV: its name is no button", { viewport: PHONE }, withTv(async ({ name }) => {
  assert.equal(await name.isDisabled(), true, "there is no other TV to change to");
}));

const noDeck = async (h) => {
  await h.signIn(await h.freshProfile());
  await h.page.route(/\/taste\/deck/, (r) => r.fulfill({ json: { cards: [] } }));
  await linked(h, "#/taste");
};

ui.test("Pick a few you loved, from a link: Done leads to You", { viewport: PHONE }, async (h) => {
  await noDeck(h);
  await press(h.page, "Done");
  await inAurora(h.page, "#/you");
});

ui.test("Pick a few you loved: says so when there is nothing to pick", { viewport: PHONE }, async (h) => {
  await noDeck(h);
  await h.page.getByText("Aurora has nothing to show you right now. Look for one by its name.").waitFor();
});

ui.test("Pick a few you loved, on an iPad on its side: its words stand beside the rail", { viewport: tabletSide.viewport, device: tabletSide.device }, async (h) => {
  await noDeck(h);
  const [words, title] = await Promise.all([h.page.getByText("Aurora has nothing to show you"), h.page.locator(".loved h1")].map(async (n) => { await n.waitFor(); return n.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().left); }); }));
  assert.ok(Math.abs(words - title) <= 3, `the words begin at ${words} px, the title above them at ${title} px`);
});

ui.test("an iPhone on its side: the words of every page keep clear of the camera, and on Search the bar has room for all it holds", { viewport: phoneSide.viewport, device: phoneSide.device }, async (h) => {
  const { page, goto, signIn } = h;
  await wear(page, phoneSide);
  await signIn(await h.api.createProfile(`Side ${Date.now().toString(36).slice(-4)}`, { open: true }));
  const left = phoneSide.inset.sides, right = phoneSide.viewport.width - left;
  for (const [hash, words] of [["#/downloads", "h1"], ["#/you", ".set-side a"], ["#/preferences/account", ".set-main .line"], ["#/new", "h1"], ["#/taste", ".loved h1"]]) {
    await goto(hash);
    await page.locator(`#app ${words}`).first().waitFor();
    const at = await page.locator(`#app ${words}`).first().evaluate((n) => { const b = n.getBoundingClientRect(); return [b.left, b.right]; });
    assert.ok(at[0] >= left && at[1] <= right, `${hash}: ${words} reaches from ${Math.round(at[0])} to ${Math.round(at[1])} px, the camera leaves ${left} to ${right}`);
  }
  await goto("#/search");
  await page.waitForTimeout(500); // (the field grows)
  const bar = await page.evaluate(() => ({ logo: document.querySelector(".bar .brand img, .bar .brand svg").getBoundingClientRect().width, high: Math.max(...[...document.querySelectorAll(".tabs a")].map((n) => n.getBoundingClientRect().height)), face: document.querySelector(".bar .face").getBoundingClientRect().right, letters: parseFloat(getComputedStyle(document.querySelector(".find input")).fontSize) }));
  assert.ok(bar.logo >= 28 && bar.high < 60 && bar.face <= right && bar.letters >= 16, JSON.stringify(bar));
});

const SMALL = { viewport: small.viewport, device: small.device };

ui.test("switching profile leads Home, also when the browser's own step back comes late", SMALL, async ({ page, goto, signIn, api }) => {
  const [one, two] = [await api.createProfile(`One ${Date.now().toString(36).slice(-4)}`, { open: true }), await api.createProfile(`Two ${Date.now().toString(36).slice(-4)}`, { open: true })];
  await signIn(one);
  await goto("#/preferences/devices");
  await page.evaluate(() => { const back = history.back.bind(history); history.back = () => setTimeout(back, 1200); });
  await page.evaluate(async () => (await import("/js/face.js")).switchProfile());
  await page.locator(".door-face", { hasText: two.name }).tap();
  await page.waitForFunction((id) => localStorage.getItem("aurora-profile") === id, two.id);
  await page.waitForTimeout(3500);
  assert.equal(await page.evaluate(() => location.hash), "#/");
});

ui.test("the smallest iPhone, a full house: the last face at the door stands clear of the ground", SMALL, async ({ page, api, srv }) => {
  for (let i = 0; i < 12; i++) await api.createProfile(`House ${i} ${Date.now().toString(36).slice(-3)}`, { open: true });
  await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.locator(".door-face").nth(11).waitFor();
  const [last, ground] = await page.evaluate(() => {
    const door = document.querySelector("body .door");
    door.scrollTop = 1e6;
    return [[...door.querySelectorAll(".door-name")].pop().getBoundingClientRect().bottom, door.querySelector(".door-ground").getBoundingClientRect().top].map(Math.round);
  });
  assert.ok(last <= ground, `the last name ends at ${last} px, the ground begins at ${ground} px`);
});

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

ui.run();
