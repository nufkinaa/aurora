// The browser's Back closes what lies over the page and leaves the page alone
// (public/js/back.js): a dialog, a menu, a dialog opened from a menu's line,
// and a page opened from inside a sheet comes back to where the sheet was.
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");
const ui = suite();

const settle = (page) => page.waitForTimeout(260);
const open = (page) => page.evaluate(() => document.querySelectorAll(".ui-overlay:not(.leaving)").length);
const dialog = (page, title) => page.evaluate(async (t) => {
  const { openDialog } = await import("/js/ui.js");
  window._d = openDialog({ title: t, body: [] });
}, title);
const menu = (page) => page.evaluate(async () => {
  const { openMenu } = await import("/js/menu.js");
  const { openDialog } = await import("/js/ui.js");
  const b = document.createElement("button");
  b.style.cssText = "position: fixed; left: 40px; top: 120px"; // (on the screen, however long the page is)
  document.querySelector("#app .screen").append(b);
  openMenu(b, [{ label: "Ask", do: () => { window._d = openDialog({ title: "Asked", body: [] }); } }, { label: "Go", to: "#/movies" }]);
});

ui.test("Back closes a dialog, a menu, and one over the other, and the page stays", { viewport: DESKTOP }, async ({ page, lib, freshProfile, signIn, goto }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  const here = page.url();
  const stays = async (left) => { await settle(page); assert.equal(await open(page), left); assert.equal(page.url(), here); };

  await dialog(page, "One");
  await page.goBack();
  await stays(0);

  // a dialog over a dialog: the top one first
  await dialog(page, "One");
  await dialog(page, "Two");
  await page.goBack();
  await stays(1);
  assert.equal(await page.locator(".modal-backdrop:not(.leaving) .modal-title").textContent(), "One");
  await page.goBack();
  await stays(0);

  await menu(page);
  await page.goBack();
  await stays(0);

  // closed by hand, it leaves nothing for Back to trip over
  await dialog(page, "One");
  await page.keyboard.press("Escape");
  await stays(0);

  // a dialog from a menu's line
  await menu(page);
  await page.getByRole("menuitem", { name: "Ask" }).click();
  await settle(page);
  assert.equal(await open(page), 1);
  await page.goBack();
  await stays(0);

  // to another page from a menu, and Back again: one press
  await menu(page);
  await page.getByRole("menuitem", { name: "Go" }).click();
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.goBack();
  await page.waitForFunction((h) => location.href === h, here);
  await stays(0);

  // ...and the next Back leaves the title for where it was opened from
  await page.goBack();
  await page.waitForFunction((h) => location.href !== h, here);
});

ui.test("a dialog with steps goes one step back, then closes", { viewport: DESKTOP }, async ({ page, lib, freshProfile, signIn, goto }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await page.evaluate(async () => {
    const { openDialog } = await import("/js/ui.js");
    window._step = 2;
    const d = openDialog({ title: "Steps", body: [], back: () => { if (window._step > 1) window._step -= 1; else d.close("esc"); } });
  });
  await page.goBack();
  await settle(page);
  assert.deepEqual([await page.evaluate(() => window._step), await open(page)], [1, 1]);
  await page.goBack();
  await settle(page);
  assert.equal(await open(page), 0);
  assert.match(page.url(), /#\/movie\//);
});

ui.test("a page opened the moment a sheet closes stays open, and Back from it leads to where the sheet was", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/new");
  for (const wait of [-1, 0, 0, 1, 1, 2, 4, 12]) {
    await page.evaluate(async (ms) => {
      const { openDialog } = await import("/js/ui.js");
      const d = openDialog({ title: "A sheet", body: [] });
      await new Promise((r) => setTimeout(r, 150));
      d.close();
      if (ms >= 0) await new Promise((r) => setTimeout(r, ms));
      location.hash = "#/list";
    }, wait);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => location.hash), "#/list", `${wait} ms after the sheet`);
    await page.goBack();
    await page.waitForFunction(() => location.hash === "#/new");
    await page.waitForTimeout(150);
  }
});

ui.test("phone: a sheet is pulled down to put it away; a small pull lets it go back", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await dialog(page, "Pull me");
  await settle(page);
  const cdp = await page.context().newCDPSession(page);
  const pull = async (far) => {
    const b = await page.locator(".modal").boundingBox();
    const x = b.x + b.width / 3, y = b.y + 24;
    const at = (dy) => [{ x, y: y + dy }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let dy = 0; dy <= far; dy += 10) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(dy) }); await page.waitForTimeout(24); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await pull(50);
  await page.waitForTimeout(400);
  assert.equal(await open(page), 1);
  assert.equal(await page.evaluate(() => document.querySelector(".modal").style.transform), "");
  await pull(160);
  await page.waitForFunction(() => !document.querySelector(".ui-overlay"));
  assert.equal(await page.evaluate(() => location.hash || "#/"), "#/");
});

ui.run({ concurrency: 2 });
