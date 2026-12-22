// The player on a phone (390 x 844, 375 x 667, and on its side): every panel and every visible
// button inside the screen, and Back never covered.
const assert = require("node:assert/strict");
const { suite, player } = require("./helpers");

const ui = suite();
const measure = (page) => page.evaluate(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
  const shown = (el) => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const panel = document.querySelector(".player .player-panel:not(.leaving)");
  const back = document.querySelector(".player .player-back").getBoundingClientRect();
  const over = document.elementFromPoint(back.left + back.width / 2, back.top + back.height / 2);
  return {
    vw: innerWidth, vh: innerHeight,
    panel: panel ? r(panel) : null,
    wide: panel ? panel.scrollWidth - panel.clientWidth : 0,
    buttons: [...document.querySelectorAll(".player .player-controls .pbtn, .player .player-top .pbtn")].filter(shown).map((b) => ({ label: b.getAttribute("aria-label"), ...r(b) })),
    backFree: !!over && !!over.closest(".player-back"),
  };
});

for (const [name, viewport] of [["390", { width: 390, height: 844 }], ["375", { width: 375, height: 667 }], ["sideways", { width: 844, height: 390 }]]) {
  ui.test(`phone ${name}: the buttons and the panels fit the screen, and Back stays in reach`, { viewport, device: { hasTouch: true, isMobile: true } }, async ({ page, srv, signIn, freshProfile, lib }) => {
    await signIn(await freshProfile());
    await player.open(page, srv, lib.e1.id);
    await page.waitForSelector(`${player.ctrl("Next episode")}:not(.hidden)`);
    await player.wake(page);
    let m = await measure(page);
    assert.ok(m.buttons.length >= 8, `the buttons are there: ${JSON.stringify(m.buttons)}`);
    for (const b of m.buttons) assert.ok(b.left >= 0 && b.right <= m.vw && b.top >= 0 && b.bottom <= m.vh, `${b.label} is cut off: ${JSON.stringify(b)}`);
    for (const what of ["Subtitles", "Settings", "Episodes"]) {
      await player.menu(page, what);
      await page.evaluate(() => Promise.all(document.querySelector(".player-panel").getAnimations().map((a) => a.finished.catch(() => {}))));
      m = await measure(page);
      assert.ok(m.panel && m.panel.left >= 0 && m.panel.right <= m.vw && m.panel.top >= 0 && m.panel.bottom <= m.vh + 0.5, `${what}: ${JSON.stringify(m.panel)} on ${m.vw}x${m.vh}`);
      assert.ok(m.wide <= 0, `${what} is wider than its panel by ${m.wide}`);
      assert.ok(m.backFree, `${what} lies over Back`);
      await player.closePanel(page);
    }
  });
}

ui.run({ concurrency: 2 });
