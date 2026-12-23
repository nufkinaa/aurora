// An iPhone lets a film start only inside a press, and only the element that was pressed for
// (support/webkit.js is that rule). One press on Play is enough all the same, the next episode
// starts though nobody pressed, and the phone's own full screen goes along with it.
"use strict";
const assert = require("node:assert/strict");
const { suite, player, goto } = require("./helpers");
const { asWebKit } = require("./support/webkit");

const ui = suite();
const IPHONE = { width: 393, height: 852 };
const jumpTo = (page, s) => page.evaluate((at) => { document.querySelector(".player video").currentTime = at; }, s);
const wk = (page) => page.evaluate(() => ({ refused: window.__wk.refused, fs: window.__wk.fs.join(" ") }));

ui.test("one tap on Play is enough on an iPhone: the film plays, with sound, and is refused nothing", { viewport: IPHONE, device: { hasTouch: true, isMobile: true } }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator("#app .btn-primary:visible").first().tap();
  await player.playing(page, { id: lib.film1.id });
  assert.equal(await page.evaluate(() => document.querySelector(".player video").muted), false);
  assert.equal((await wk(page)).refused, 0);
  // (in the small window it stays there when it ends)
  await page.evaluate(() => { window.__wk.small = document.querySelector(".player video"); });
  await jumpTo(page, 58);
  await page.waitForSelector(".player-end", { timeout: 20000 });
  assert.equal((await wk(page)).fs, "");
});

ui.test("a film Safari did not start asks for a press, and a press anywhere starts it", { viewport: IPHONE, device: { hasTouch: true, isMobile: true }, timeout: 60000 }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/play/${lib.film1.id}`, { selector: "#app .player video" });
  await page.waitForSelector(".player.blocked .player-note:has-text('Press play to start')", { timeout: 20000 });
  await page.touchscreen.tap(196, 160);
  await player.playing(page, { id: lib.film1.id });
  assert.equal(await page.evaluate(() => document.querySelector(".player").matches(".blocked") || document.querySelector(".player-note").textContent), "");
});

ui.test("an iPhone goes on to the next episode by itself, and back into its own full screen", { viewport: IPHONE, device: { hasTouch: true, isMobile: true }, timeout: 120000, allow: [/\/img\/still\//] }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator(".dock a, .dock button").first().tap(); // (one press, long before)
  await goto(page, srv, `#/play/${lib.e1.id}`, { selector: "#app .player video" });
  await player.playing(page, { id: lib.e1.id });
  await page.evaluate(() => document.querySelector(".player video").webkitEnterFullscreen());
  await jumpTo(page, 43);
  await player.playing(page, { id: lib.e2.id, timeout: 40000 });
  await page.waitForFunction(() => window.__wk.fs.length === 3);
  assert.deepEqual(await wk(page), { refused: 0, fs: "in gone in" });
});

ui.test("a film that ends in the iPhone's own full screen closes it: what comes now is on our page", { viewport: IPHONE, device: { hasTouch: true, isMobile: true }, timeout: 60000 }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await asWebKit(page);
  await signIn(await freshProfile());
  await goto(page, srv, `#/movie/${lib.film1.id}`);
  await page.locator("#app .btn-primary:visible").first().tap();
  await player.playing(page, { id: lib.film1.id });
  await page.evaluate(() => document.querySelector(".player video").webkitEnterFullscreen());
  await jumpTo(page, 58);
  await page.waitForSelector(".player-end", { timeout: 20000 });
  assert.equal((await wk(page)).fs, "in out");
});

// ---------- under a finger ----------
const FINGER = { hasTouch: true, isMobile: true };
const open = async (page, srv, id) => { await player.open(page, srv, id); await player.advancing(page); };
const awake = async (page) => {
  await page.evaluate(() => { if (document.querySelector(".player").classList.contains("quiet")) document.querySelector(".player video").dispatchEvent(new Event("pause")); }); // (its controls come)
  await page.waitForFunction(() => !document.querySelector(".player").classList.contains("quiet"));
};
const box = (page, css) => page.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; const { left, top, right, bottom } = e.getBoundingClientRect(); return { left, top, right, bottom }; }, css);
// They stay (a wheel over the player is a sign of life): a slow machine is not what is looked at here.
const staysAwake = (page) => page.evaluate(() => { setInterval(() => { const o = document.querySelector(".player"); if (o) o.dispatchEvent(new Event("wheel")); }, 500); });
// Where the words of now may stand, from the cue itself: its line, and its right edge in pixels.
const words = (page) => page.waitForFunction(() => {
  const v = document.querySelector(".player video");
  const cue = [...v.textTracks].filter((t) => t.mode === "showing").flatMap((t) => [...(t.activeCues || [])])[0];
  return cue ? { line: cue.line, right: ((cue.position === "auto" ? 50 : cue.position) + cue.size / 2) / 100 * v.offsetWidth } : null;
}, null, { timeout: 20000 }).then((h) => h.jsonValue());
const PANELS = ["Subtitles and sound", "Episodes", "Settings"];

ui.test("one tap answers at once: the controls are gone when the tap is over, also of a film that stands still", { viewport: IPHONE, device: FINGER }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await open(page, srv, lib.film1.id);
  await page.evaluate(() => { window.after = []; addEventListener("click", () => window.after.push(document.querySelector(".player").classList.contains("quiet"))); });
  for (const still of [false, true]) {
    if (still) await page.evaluate(() => document.querySelector(".player video").pause());
    await awake(page);
    await page.waitForTimeout(400); // (sooner, it would be two taps)
    await page.touchscreen.tap(196, 250);
    await page.waitForFunction((n) => window.after.length === n, still ? 2 : 1);
  }
  assert.deepEqual(await page.evaluate(() => window.after), [true, true]);
  // two taps at the right with the controls up: ten seconds on, and the time line is there to see it
  await awake(page);
  await page.waitForTimeout(400);
  const before = await player.clock(page);
  await Promise.all([page.touchscreen.tap(360, 250), page.touchscreen.tap(360, 250)]); // (one after the other, without a slow machine's pause between)
  await player.waitClock(page, before + 9, before + 12);
  assert.equal(await page.evaluate(() => document.querySelector(".player").classList.contains("quiet")), false);
});

ui.test("on a phone held upright the film stands above every panel, and the words go back to their place after it", { viewport: IPHONE, device: FINGER }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await open(page, srv, lib.e1.id);
  await staysAwake(page);
  for (const name of PANELS) {
    await awake(page);
    await page.evaluate(() => { window.__rest = null; });
    await page.locator(`.player button[aria-label="${name}"]`).tap();
    // (where they come to rest: a sheet on its way up from below covers nothing yet)
    const at = await page.waitForFunction(() => {
      const v = document.querySelector(".player video");
      const panel = document.querySelector(".player-panel");
      if (!panel) return false;
      const r = v.getBoundingClientRect();
      const film = (r.width * v.videoHeight) / v.videoWidth;
      const now = { top: r.top + (r.height - film) / 2, bottom: r.top + (r.height + film) / 2, sheet: panel.getBoundingClientRect().top };
      const was = window.__rest;
      const same = was && Object.keys(now).every((k) => Math.abs(now[k] - was.now[k]) < 0.5);
      if (!same) window.__rest = { now, since: performance.now() };
      return same && performance.now() - was.since > 500 && now;
    }, null, { timeout: 10000, polling: 50 }).then((h) => h.jsonValue());
    assert.ok(at.top >= 0 && at.sheet >= at.bottom, `${name} covers the film: ${JSON.stringify(at)}`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".player-panel"));
  }
  // a short screen: the words stand above the controls again, not where the picture was for a moment
  await page.setViewportSize({ width: 375, height: 540 });
  await page.waitForTimeout(600);
  const { line } = await words(page);
  await page.locator('.player button[aria-label="Settings"]').tap();
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  assert.ok(Math.abs((await words(page)).line - line) < 1.5, "the words did not go back to their place");
});

ui.test("on a phone on its side a panel stands beside the film's words, Back stays free, and so do the buttons beside the next card", { viewport: { width: 667, height: 375 }, device: FINGER, timeout: 60000 }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await open(page, srv, lib.e1.id);
  await staysAwake(page);
  for (const name of PANELS) {
    await awake(page);
    await page.locator(`.player button[aria-label="${name}"]`).tap();
    await page.waitForTimeout(400);
    const panel = await box(page, ".player-panel");
    const back = await box(page, '.player-top button[aria-label="Back"]');
    assert.ok(panel.top >= 0 && panel.right <= 667 && panel.bottom <= 375, `${name} runs off the screen: ${JSON.stringify(panel)}`);
    assert.ok(back.right <= panel.left, `${name} covers Back`);
    const said = await words(page);
    assert.ok(said.right <= panel.left, `${name}: the words reach ${said.right}, the panel begins at ${panel.left}`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".player-panel"));
  }
  await jumpTo(page, 35);
  await page.waitForSelector(".player-card", { timeout: 20000 });
  await awake(page);
  await page.waitForTimeout(400);
  const card = await box(page, ".player-card");
  const keys = await box(page, ".player-keys");
  assert.ok(keys.left >= 0 && keys.right <= card.left, `the buttons end at ${keys.right}, the card begins at ${card.left}`);
  assert.ok((await words(page)).right <= card.left, "the card stands on the words");
  // and it does not count while somebody is in a panel
  await page.locator('.player button[aria-label="Settings"]').tap();
  const count = () => page.evaluate(() => document.querySelector(".card-count").textContent);
  const was = await count();
  await page.waitForTimeout(2200);
  assert.equal(await count(), was);
});

ui.test("the place is kept the moment the page is hidden, once: a phone may never bring it back", { viewport: IPHONE, device: FINGER }, async ({ page, srv, api, lib, signIn, freshProfile }) => {
  const me = await freshProfile();
  await signIn(me);
  await open(page, srv, lib.film1.id);
  await jumpTo(page, 30);
  await player.waitClock(page, 32.5, 45);
  // (its own save comes every five seconds: none of those from here on)
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.pause(); });
  const sent = [];
  page.on("request", (r) => { if (r.method() === "POST" && /\/progress$/.test(new URL(r.url()).pathname)) sent.push(r.postDataJSON().position); });
  const hide = () => page.evaluate(() => { Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await jumpTo(page, 40);
  await player.waitClock(page, 39, 41);
  await hide();
  await page.waitForTimeout(500);
  assert.equal(sent.length, 1);
  assert.ok(Math.abs(sent[0] - 40) < 1.5, `kept at ${sent[0]}`);
  // (it stood still since: somebody may have watched on, on the TV)
  await hide();
  await page.waitForTimeout(500);
  assert.equal(sent.length, 1);
});

ui.run();
