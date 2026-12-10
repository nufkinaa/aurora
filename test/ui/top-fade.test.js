// The glass look's top fade (glass.css, ".nav::after"): once a page is
// scrolled, what scrolls up fades out softly before it reaches the floating
// islands of the top bar; at the top of a page there is none. Pinned here:
//  · absent at scrollTop 0, present after a scroll (and gone again at the top);
//  · it paints OVER the page (a white block under it turns dark) and UNDER
//    the islands (they are the topmost thing where they stand);
//  · it never takes a click: what is under it is what a click there hits;
//  · not in the player (the bar is hidden there, the fade with it), not over
//    the profile wall; no transition with reduced motion;
//  · phones: the same at the top, and the short fade under the tab bar.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");

const ui = suite();
const WIDE = { width: 1440, height: 900 };

const fade = (page, which = "::after") => page.evaluate((w) => {
  const cs = getComputedStyle(document.getElementById("nav"), w);
  return { content: cs.content, position: cs.position, opacity: +cs.opacity, z: cs.zIndex, events: cs.pointerEvents, height: parseFloat(cs.height), top: cs.top, bottom: cs.bottom, visibility: cs.visibility, transition: cs.transitionDuration, bg: cs.backgroundImage };
}, which);
// (the fade eases in over ~180 ms: wait it out instead of sampling mid-way)
const settled = (page, want) => page.waitForFunction((w) => +getComputedStyle(document.getElementById("nav"), "::after").opacity === w, want);
// A page long enough to scroll on the small test library, and a white block in
// the page under the bar's left stretch (no island there) to read the fade by.
const longPage = (page) => page.evaluate(() => {
  // (on <body>, beside #app: a screen re-renders, and its entrance transform
  // would make a fixed child scroll with it)
  const s = document.body;
  const pad = document.createElement("div");
  pad.id = "fade-pad";
  pad.style.cssText = "height: 3000px";
  s.append(pad);
  const probe = document.createElement("div");
  probe.id = "fade-probe";
  probe.addEventListener("click", () => { window.__fadeProbeClicked = true; });
  probe.style.cssText = "position: fixed; left: 0; right: 0; top: 0; height: 220px; background: #fff; z-index: 50; display: block";
  s.append(probe);
  // and one under the tab bar's gap, for the bottom fade
  const low = document.createElement("div");
  low.id = "fade-pad-low";
  low.style.cssText = "position: fixed; left: 0; right: 0; bottom: 0; height: 40px; z-index: 50";
  s.append(low);
});
const pixel = async (page, x, y) => {
  const buf = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, type: "png" });
  // a 1×1 PNG: decode it in the page (no image library here)
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const [r, gg, b] = g.getImageData(0, 0, 1, 1).data;
    return (r + gg + b) / 3;
  }, buf.toString("base64"));
};

ui.test("desktop: no fade at the top of a page, a fade over the page and under the islands once scrolled, never taking a click", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.look), "glass");
  await longPage(page);

  // at the top: there, but fully clear
  let f = await fade(page);
  assert.equal(f.position, "fixed");
  assert.equal(f.events, "none");
  assert.equal(f.z, "-1", "the fade is under the islands inside the bar's stacking context");
  assert.match(f.bg, /linear-gradient/);
  await settled(page, 0);
  const atTop = await pixel(page, 300, 8);
  assert.ok(atTop > 240, `the page at the top is untouched (brightness ${atTop})`);

  // scrolled: present, darkest at the very top, clear by its lower edge
  await page.evaluate(() => scrollTo(0, 300));
  await settled(page, 1);
  f = await fade(page);
  assert.ok(f.height > 100 && f.height < 220, `fade height ${f.height}`);
  const top = await pixel(page, 300, 4);
  const below = await pixel(page, 300, Math.ceil(f.height) + 6);
  assert.ok(top < 60, `the very top is dark over a white page (brightness ${top})`);
  assert.ok(below > 240, `clear under the fade (brightness ${below})`);

  // the islands stay on top of it; under it, the page takes the clicks
  const hits = await page.evaluate((h) => {
    const at = (x, y) => document.elementFromPoint(x, y);
    const logo = document.querySelector(".nav-logo").getBoundingClientRect();
    const island = document.querySelector(".nav-items").getBoundingClientRect();
    const navBox = document.getElementById("nav").getBoundingClientRect();
    return {
      logo: !!at(logo.left + logo.width / 2, logo.top + logo.height / 2)?.closest(".nav-logo"),
      island: !!at(island.left + island.width / 2, island.top + island.height / 2)?.closest(".nav-items"),
      // between the bar's box and the fade's lower edge: only the fade is there
      under: at(300, Math.round((navBox.bottom + h) / 2))?.id || "",
    };
  }, f.height);
  assert.ok(hits.logo, "the logo is the topmost thing where it stands");
  assert.ok(hits.island, "the centre nav is the topmost thing where it stands");
  assert.equal(hits.under, "fade-probe", "the fade took the hit meant for the page under it");
  const nav = await page.evaluate(() => { const cs = getComputedStyle(document.getElementById("nav")); return { z: cs.zIndex, pos: cs.position, transform: cs.transform, filter: cs.filter }; });
  assert.deepEqual(nav, { z: "100", pos: "fixed", transform: "none", filter: "none" }, "the bar is the fade's stacking context and not its containing block");
  // a real click lands on the page
  const navH = await page.evaluate(() => document.getElementById("nav").getBoundingClientRect().bottom);
  await page.mouse.click(300, Math.round(navH + 10));
  assert.equal(await page.evaluate(() => window.__fadeProbeClicked === true), true, "a click under the fade reached the page");

  // back at the top: gone again
  await page.evaluate(() => scrollTo(0, 0));
  await settled(page, 0);
});

ui.test("desktop: the fade eases in, and does not with reduced motion", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  const ms = parseFloat((await fade(page)).transition) * 1000;
  assert.ok(ms >= 120 && ms <= 250, `fade transition ${ms} ms`);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.ok(parseFloat((await fade(page)).transition) * 1000 <= 0.01, "reduced motion: no transition");
});

ui.test("desktop: no fade in the player", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await longPage(page);
  await page.evaluate(() => scrollTo(0, 400));
  await settled(page, 1);
  await goto(`#/play/${lib.film1.id}`, { wait: false });
  await page.waitForSelector("#app .player");
  const f = await fade(page);
  assert.equal(f.visibility, "hidden", "the fade shows over the player");
  assert.ok(await page.evaluate(() => { const r = document.querySelector(".player").getBoundingClientRect(); return r.top <= 0 && getComputedStyle(document.querySelector(".player")).zIndex > 100; }), "the player is above the bar");
});

ui.test("desktop: the profile wall covers the fade", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await longPage(page);
  await page.evaluate(() => scrollTo(0, 400));
  await settled(page, 1);
  await page.click("#nav-profile");
  await page.click('.nav-menu-item:has-text("Switch profile")');
  await page.waitForSelector(".profiles-gate");
  const m = await page.evaluate(() => ({
    top: !!document.elementFromPoint(300, 20)?.closest(".ui-overlay"),
    z: +getComputedStyle(document.querySelector(".profiles-gate").closest(".ui-overlay")).zIndex,
  }));
  assert.ok(m.top, "the profile wall is the topmost thing at the top of the screen");
  // (the fade lives inside the bar's stacking context, 100: the wall is over
  // the bar and everything in it)
  assert.ok(m.z > 100, `the wall's z-index ${m.z} is over the bar's`);
});

ui.test("phone: the top fade only once scrolled, under the logo and the round buttons; the short fade under the tab bar", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await longPage(page);
  await settled(page, 0);
  const b = await fade(page, "::before");
  assert.equal(b.position, "fixed");
  assert.equal(b.bottom, "0px");
  assert.equal(b.events, "none");
  assert.equal(b.z, "-1");
  assert.ok(b.height >= 40 && b.height <= 80, `bottom fade height ${b.height}`);

  await page.evaluate(() => scrollTo(0, 300));
  await settled(page, 1);
  const f = await fade(page);
  const m = await page.evaluate((h) => {
    const vw = innerWidth;
    const logo = document.querySelector(".nav-logo").getBoundingClientRect();
    const bar = document.querySelector(".nav-items").getBoundingClientRect();
    const at = (x, y) => document.elementFromPoint(x, y);
    return {
      wide: vw,
      logoTop: !!at(logo.left + logo.width / 2, logo.top + logo.height / 2)?.closest(".nav-logo"),
      barTop: !!at(bar.left + bar.width / 2, bar.top + bar.height / 2)?.closest(".nav-items"),
      under: at(vw / 2, Math.round(h) - 4)?.id || "",
      // the gap under the tab bar: the bottom fade is there, the page takes the touch
      gap: at(6, innerHeight - 4)?.id || "",
    };
  }, f.height);
  assert.ok(f.height > 60 && f.height < 160, `top fade height ${f.height}`);
  assert.ok(m.logoTop, "the logo is above the fade");
  assert.ok(m.barTop, "the tab bar is above the bottom fade");
  assert.equal(m.under, "fade-probe", "the top fade took a touch");
  assert.equal(m.gap, "fade-pad-low", "the bottom fade took a touch");
  const top = await pixel(page, 195, 2);
  assert.ok(top < 60, `the top is dark over a white page (brightness ${top})`);
});

ui.test("phone: no fade on a play screen (Pick together's room), back on the next page", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/group", { selector: "#app .play-surface" });
  await longPage(page);
  await page.evaluate(() => scrollTo(0, 300));
  await page.waitForFunction(() => document.getElementById("nav").classList.contains("solid"));
  for (const w of ["::after", "::before"]) assert.equal((await fade(page, w)).content, "none", `play screen ${w}`);
  await goto("#/");
  await page.waitForFunction(() => !document.querySelector("#app .play-surface"));
  for (const w of ["::after", "::before"]) assert.equal((await fade(page, w)).content, '""', `Home ${w}`);
});

ui.test("desktop: the legacy look keeps its own solid bar, no fade", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile, api }) => {
  const profile = await freshProfile();
  await api.call("PUT", `/api/profiles/${profile.id}`, { look: "legacy" });
  await signIn(profile);
  await goto("#/");
  await page.waitForFunction(() => document.documentElement.dataset.look !== "glass");
  await longPage(page);
  await page.evaluate(() => scrollTo(0, 300));
  await page.waitForFunction(() => document.getElementById("nav").classList.contains("solid"));
  for (const w of ["::after", "::before"]) assert.equal((await fade(page, w)).content, "none", `legacy ${w}`);
});

ui.run({ concurrency: 1 });
