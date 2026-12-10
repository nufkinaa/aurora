// Layout that an audit of the real screens found out of place (2026-12-10),
// pinned so it stays put:
//  · the remote with no TV on: its one message in the middle of a wide window
//    (it sat in the left half, beside an empty one);
//  · the Calendar's Month / List switch: in the same place in both views (it
//    stood 460px further left in List, away from the pointer that pressed it);
//  · Settings: the genre chips start where the card's words start (the
//    page-wide filter bar's padding indented them 64px), and a row's switch
//    stops as far from the card's right edge as its icon is from the left.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();
const WIDE = { width: 1440, height: 900 };

ui.test("desktop: the remote with no TV on says so in the middle of the window", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/remote", { selector: "#app .remote-screen" });
  await page.waitForSelector('.remote-screen[data-state="empty"] .rm-empty .rm-title');
  const mid = await page.evaluate(() => {
    const r = document.querySelector(".rm-empty .rm-title").getBoundingClientRect();
    return (r.left + r.right) / 2 - innerWidth / 2;
  });
  assert.ok(Math.abs(mid) <= 2, `the message's middle is ${Math.round(mid)}px from the window's`);
});

ui.test("desktop: the Calendar's Month / List switch does not move when it is pressed", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/calendar");
  const sw = page.locator(".cal-views");
  await sw.waitFor();
  // (measured at rest: the screen's entrance slides its parts into place)
  const at = async () => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
    const b = await sw.boundingBox();
    return [Math.round(b.x), Math.round(b.y)];
  };
  const month = await at();
  await sw.locator(".chip", { hasText: "List" }).click();
  await page.waitForFunction(() => !document.querySelector(".screen.calendar").classList.contains("cal-month-view"));
  const list = await at();
  assert.deepEqual(list, month, "the switch moved between Month and List");
  await sw.locator(".chip", { hasText: "Month" }).click();
  await page.waitForFunction(() => document.querySelector(".screen.calendar").classList.contains("cal-month-view"));
  assert.deepEqual(await at(), month, "the switch moved on the way back");
});

ui.test("desktop: Settings — genre chips start with the card's words, switches end with its padding", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/preferences");
  await page.waitForFunction(() => document.querySelectorAll('#app button[role="switch"]').length >= 4);
  const m = await page.evaluate(() => {
    // the chips' bar is the page-wide filter bar reused in a card (it is only
    // filled when the library has genres: an empty one measures the same)
    let bar = document.querySelector("#app .pref-section .filter-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "filter-bar";
      document.querySelector("#app .pref-section").append(bar);
    }
    const s = document.querySelector('#app .pref-section button[role="switch"]');
    const sc = s.closest(".pref-section").getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    const row = s.closest(".pref-item").getBoundingClientRect();
    return { barPad: getComputedStyle(bar).paddingLeft, right: sc.right - sr.right, left: row.left - sc.left };
  });
  assert.equal(m.barPad, "0px", "the genre chips are indented inside their card");
  assert.ok(Math.abs(m.right - m.left) <= 3, `a row's switch stops ${Math.round(m.right)}px from the card's edge, the row starts ${Math.round(m.left)}px in`);
});

ui.test("glass: a pane that scrolls its own content carries no ring that would scroll with it", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  // (elia's photo, 2026-12-11: the player's settings scrolled down showed the
  // menu's lit foot riding up through the middle of the list — the ring is
  // placed against the pane, so it belongs to what scrolls)
  await signIn(await freshProfile());
  await goto("#/");
  const rings = await page.evaluate(() => {
    const out = {};
    for (const cls of ["menu", "dropdown", "calg-panel"]) {
      const e = document.createElement("div");
      e.className = cls;
      document.getElementById("app").append(e);
      const cs = getComputedStyle(e);
      out[cls] = { ring: getComputedStyle(e, "::before").content, scrolls: /auto|scroll/.test(cs.overflowY), edge: cs.boxShadow !== "none" };
      e.remove();
    }
    return out;
  });
  for (const [cls, r] of Object.entries(rings)) {
    if (r.scrolls) assert.equal(r.ring, "none", `.${cls} scrolls and still carries the ring`);
    assert.ok(r.edge, `.${cls} lost its edge`);
  }
});

ui.run({ concurrency: 1 });
