// The website's dialogs (ui.js openDialog, confirmSheet): a question that
// deletes something is never answered yes by accident, a dialog over a dialog
// closes alone, however long a dialog is its buttons are on the screen, and
// the ring round what is focused is for the keyboard only.
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");

const ui = suite();

ui.test("a question that deletes: Enter, the X and a press outside all say no; only the red button says yes", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  const ask = async () => {
    await page.evaluate(async () => {
      window.__answer = "pending";
      const { confirmSheet } = await import("/js/ui.js");
      confirmSheet({ title: "Delete “Test”?", text: "There is no undo.", ok: "Delete profile", cancel: "Keep it", danger: true }).then((v) => { window.__answer = v; });
    });
    await page.getByRole("button", { name: "Delete profile" }).waitFor();
  };
  const answer = async () => {
    await page.waitForFunction(() => window.__answer !== "pending");
    await page.waitForSelector(".modal-backdrop", { state: "detached" });
    return page.evaluate(() => window.__answer);
  };
  await ask();
  await page.waitForFunction(() => document.activeElement && document.activeElement.textContent.trim() === "Keep it");
  await page.keyboard.press("Enter");
  assert.equal(await answer(), false, "Enter keeps it");
  await ask();
  await page.locator(".modal .modal-x").click();
  assert.equal(await answer(), false, "the X keeps it");
  await ask();
  await page.mouse.click(10, 300);
  assert.equal(await answer(), false, "a press outside keeps it");
  await ask();
  await page.getByRole("button", { name: "Delete profile" }).click();
  assert.equal(await answer(), true);
});

ui.test("a question over a dialog: Escape closes only the question, and the typing goes on where it was", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await page.evaluate(async () => { (await import("/js/report.js")).showReportSheet(); });
  const field = page.locator(".report-doing");
  await field.fill("It stopped");
  await page.evaluate(async () => { (await import("/js/ui.js")).confirmSheet({ title: "Remove it?", text: "A question.", ok: "Remove", cancel: "Keep it", danger: true }); });
  await page.waitForFunction(() => document.activeElement && document.activeElement.textContent.trim() === "Keep it");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains("report-doing"));
  assert.equal(await field.inputValue(), "It stopped");
  await page.keyboard.press("Escape");
  await field.waitFor({ state: "detached" });
});

ui.test("a long dialog scrolls inside; its buttons stay on the screen, on a phone and on a computer", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await page.evaluate(async () => {
    const { openDialog, el } = await import("/js/ui.js");
    const d = openDialog({
      title: "A long one", body: Array.from({ length: 60 }, (_, i) => el("p", {}, `Line ${i + 1} of a long dialog.`)),
      actions: [el("button", { type: "button", class: "btn focusable", onclick: () => d.close() }, "Cancel"), el("button", { type: "button", class: "btn btn-primary focusable", onclick: () => d.close() }, "Go")],
    });
  });
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size);
    for (const name of ["Cancel", "Go"]) {
      await page.waitForFunction((n) => { // (once the card has risen in)
        const b = [...document.querySelectorAll(".modal button")].find((x) => x.textContent.trim() === n).getBoundingClientRect();
        return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth;
      }, name);
    }
    await page.getByText("Line 60 of a long dialog.").scrollIntoViewIfNeeded();
    assert.ok(await page.getByRole("button", { name: "Go", exact: true }).isVisible());
  }
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await page.waitForSelector(".modal-backdrop", { state: "detached" });
});

ui.test("the ring: a sheet opened with the mouse has none; opened with the keyboard it shows where you are", { viewport: DESKTOP }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  const more = page.locator('[data-ui="detail.more"]');
  const ring = () => page.evaluate(() => { const a = document.activeElement; return a !== document.body && a.matches(":focus-visible") && getComputedStyle(a).outlineStyle !== "none"; });
  await more.click();
  await page.locator(".menu").waitFor();
  assert.equal(await ring(), false, "a mouse: no ring");
  await page.mouse.click(20, 700);
  await page.locator(".menu").waitFor({ state: "detached" });
  assert.equal(await ring(), false, "nor on the button it came from");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.locator(".menu").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  assert.equal(await ring(), true, "the keyboard: the ring is back on More");
});


ui.run({ concurrency: 3 });
