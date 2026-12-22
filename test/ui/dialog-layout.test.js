// What a person would miss in any dialog of the site (ui.js openDialog): a long
// one scrolls inside and keeps its buttons in view, Escape closes it from
// inside a field too, a question about deleting never says yes by itself, a
// question over a dialog closes alone, and the ring is only for the keyboard.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");

const ui = suite();
const COMPUTER = { width: 1440, height: 900 };
const open = ".modal-backdrop:not(.leaving)";
const none = (page) => page.waitForSelector(".modal-backdrop", { state: "detached" });
const home = async ({ page, goto, signIn, freshProfile }) => { await signIn(await freshProfile()); await goto("#/"); return page; };

const longOne = (page) => page.evaluate(async () => {
  const { openDialog, el } = await import("/js/ui.js");
  const d = openDialog({
    title: "A long one", sub: "Its body scrolls, its buttons stay.", size: "m", cls: "test-long",
    body: [el("input", { class: "in focusable", type: "text", "aria-label": "Words" }), ...Array.from({ length: 60 }, (_, i) => el("p", { class: "modal-text" }, `Line ${i + 1}`))],
    actions: [el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Cancel"), el("button", { type: "button", class: "btn btn-primary focusable", onclick: () => d.close() }, "Go")],
  });
});

for (const [name, viewport] of [["computer", COMPUTER], ["phone", PHONE]]) {
  ui.test(`${name}: a long dialog scrolls inside; its X and its buttons stay in view; Escape closes it from inside a field`, { viewport }, async (h) => {
    const page = await home(h);
    await longOne(page);
    await page.waitForSelector(`${open} .modal`);
    await page.waitForTimeout(450);
    const m = await page.evaluate(() => {
      const card = document.querySelector(".modal.test-long");
      const body = card.querySelector(".modal-body");
      body.scrollTop = 1e6;
      const inView = (n) => { const r = n.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5; };
      return { scrolled: body.scrollTop, x: inView(card.querySelector(".modal-x")), buttons: [...card.querySelectorAll(".modal-foot .btn")].map(inView), focus: document.activeElement.tagName };
    });
    assert.ok(m.scrolled > 200, "the body scrolls");
    assert.equal(m.x, true, "the X is in view");
    assert.deepEqual(m.buttons, [true, true], "both buttons are in view");
    assert.equal(m.focus, "INPUT");
    await page.keyboard.press("Escape");
    await none(page);
  });
}

ui.test("a question about deleting: Enter, the X, Escape and a press outside all say no; only its own button says yes", { viewport: COMPUTER }, async (h) => {
  const page = await home(h);
  const answer = async (press) => {
    await page.evaluate(async () => {
      window.__answer = "pending";
      (await import("/js/ui.js")).confirmSheet({ title: "Delete it?", text: "There is no undo.", ok: "Delete", cancel: "Keep it", danger: true }).then((v) => { window.__answer = v; });
    });
    await page.waitForSelector(`${open} .confirm-sheet`);
    await page.waitForTimeout(250);
    await press();
    await page.waitForFunction(() => window.__answer !== "pending");
    await none(page);
    return page.evaluate(() => window.__answer);
  };
  assert.equal(await answer(() => page.keyboard.press("Enter")), false);
  assert.equal(await answer(() => page.locator(".confirm-sheet .modal-x").click()), false);
  assert.equal(await answer(() => page.keyboard.press("Escape")), false);
  assert.equal(await answer(() => page.mouse.click(30, 450)), false);
  assert.equal(await answer(() => page.locator(".confirm-sheet .btn.danger").click()), true);
});

ui.test("a question over a dialog: Escape closes only the question, and you are back in the field you were in", { viewport: COMPUTER }, async (h) => {
  const page = await home(h);
  await longOne(page);
  await page.locator(".test-long input").fill("half a sentence");
  await page.evaluate(async () => { (await import("/js/ui.js")).confirmSheet({ title: "Remove it?", text: "A question.", ok: "Remove", cancel: "Keep it" }); });
  await page.waitForSelector(".confirm-sheet");
  await page.waitForTimeout(250);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".confirm-sheet", { state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector(".test-long input")), true);
  assert.equal(await page.locator(".test-long input").inputValue(), "half a sentence");
  await page.keyboard.press("Escape");
  await none(page);
});

ui.test("the ring: a sheet opened with the mouse has none; opened with the keyboard it shows where you are", { viewport: COMPUTER }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  const more = page.locator('[data-ui="detail.more"]');
  const ring = () => page.evaluate(() => { const a = document.activeElement; return a !== document.body && a.matches(":focus-visible") && getComputedStyle(a).outlineStyle !== "none"; });
  await more.click();
  await page.locator(".menu").waitFor();
  assert.equal(await ring(), false, "a mouse: no ring");
  await page.mouse.click(20, 860);
  await page.locator(".menu").waitFor({ state: "detached" });
  assert.equal(await ring(), false, "nor on the button it came from");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.locator(".menu").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  assert.equal(await ring(), true, "the keyboard: the ring is back on More");
});

ui.run();
