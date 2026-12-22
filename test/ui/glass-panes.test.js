// Every glass pane wears a rim, and the rim is its own surface's size at every
// width. (2026-11-19: a pane that was not placed handed its ::before ring to
// the whole top bar, a 999 px circle with lit ends at the screen's edges.)
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite();
const SCOPE = ".nav-items,.nav-logo,.nav-profile,.nav-gear,.nav-dl,.nav-remote,.hero-actions .btn:not(.btn-primary),.detail-actions .btn:not(.btn-primary),.player-bottom,.player-top > div,.player-top .pbtn,.upnext,.resume-card,.quality-pill,.party-pill";

// every surface with a ring: is the ring the surface's own size?
const rings = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetWidth > 0).map((e) => {
  const p = getComputedStyle(e, "::before");
  if (p.content === "none") return null;
  const pad = p.boxSizing === "border-box" ? 0 : 1;
  const w = parseFloat(p.width) + pad * (parseFloat(p.paddingLeft) + parseFloat(p.paddingRight)), h = parseFloat(p.height) + pad * (parseFloat(p.paddingTop) + parseFloat(p.paddingBottom));
  // (a clear border is a finger's extra room around what is drawn — Settings'
  // switches on a touch screen, tap-targets.test.js: the ring is the drawn part's)
  const cs = getComputedStyle(e);
  const clear = cs.borderTopColor === "rgba(0, 0, 0, 0)" && cs.borderTopStyle !== "none";
  const ow = e.offsetWidth - (clear ? parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) : 0);
  const oh = e.offsetHeight - (clear ? parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) : 0);
  return { name: `${e.tagName.toLowerCase()}.${String(e.className).split(" ").slice(0, 2).join(".")}`, placed: cs.position !== "static", own: Math.abs(w - ow) <= 2.5 && Math.abs(h - oh) <= 2.5, size: `${e.offsetWidth}x${e.offsetHeight}`, ring: `${Math.round(w)}x${Math.round(h)}` };
}).filter(Boolean);

for (const [name, viewport] of [["1440", { width: 1440, height: 900 }], ["1024", { width: 1024, height: 768 }], ["768", { width: 768, height: 1024 }], ["390", { width: 390, height: 844 }]]) {
  ui.test(`glass, ${name} px: every rim is its own surface's, on Home and on a film's page`, { viewport }, async ({ page, signIn, freshProfile, goto, lib }) => {
    const me = await freshProfile();
    await signIn(me);
    for (const route of ["#/", `#/movie/${lib.film1.id}`]) {
      await goto(route);
      await page.waitForTimeout(500);
      const r = await page.evaluate(rings, SCOPE);
      assert.ok(r.some((x) => x.name.includes("nav-items")), `${route}: the nav's ring is there`);
      for (const x of r) assert.ok(x.placed && x.own, `${route}: the ring of ${x.name} (${x.size}) is ${x.ring}${x.placed ? "" : ", and the surface is not placed"}`);
    }
  });
}

// Every glass pane in the page wears the nav's ring: a search field and its suggestions, Settings, a show's episodes, the
// Calendar, a sheet, the profile menu, the phone's side menu. Each ring is its
// own pane's (a pane that was not placed is given a place at no weight).
const PANES = ".menu,.nav-menu,.dropdown,.suggest-list,.toast,.peek,.look-notice,.modal,.party-panel,.trailer-box,.search-box,.claim-modal,.pref-section,.pair-card,.request-sent,.dl-callout,.detail-rate,.season-island,.calg-panel,.calg-next,.wn-card,.hero-unmute,.hero-pick,.episode,.source-row-wrap,.taste-tile,.party-strip-item,.profile-tile,.cal-entry,.chip,.cat-pill,.season-pill,.source-filter,.picker-btn,.hero-kicker,.calg-arrow,.episode-wrap > .ep-action,.btn:not(.btn-primary)";
for (const [name, viewport] of [["1440", { width: 1440, height: 900 }], ["390", { width: 390, height: 844 }]]) {
  ui.test(`glass, ${name} px: every pane in the page wears the nav's ring, its own size`, { viewport }, async ({ page, signIn, freshProfile, goto, lib }) => {
    const me = await freshProfile();
    await signIn(me);
    const show = lib.show;
    const seen = new Set();
    const check = async (where) => {
      await page.waitForTimeout(400);
      const r = await page.evaluate(rings, PANES);
      for (const x of r) { seen.add(x.name.split(".")[1]); assert.ok(x.placed && x.own, `${where}: the ring of ${x.name} (${x.size}) is ${x.ring}${x.placed ? "" : ", and the pane is not placed"}`); }
    };
    await goto("#/search");
    await page.locator(".search-box input").fill("te");
    await page.waitForSelector(".suggest-list", { timeout: 8000 });
    await check("search");
    for (const route of ["#/preferences", `#/show/${show.id}`, "#/calendar"]) { await goto(route); await check(route); }
    await goto("#/");
    await page.evaluate(async () => { (await import("/js/ui.js")).confirmSheet({ title: "Remove it?", text: "A sheet.", ok: "Remove", cancel: "Keep it" }); });
    await page.waitForSelector(".modal.confirm-sheet");
    await check("a sheet");
    for (const k of ["search-box", "suggest-list", "pref-section", "episode", "modal"]) assert.ok(seen.has(k), `a ring on .${k}`);
    // what the ring draws: the nav's rim and glint, no light along the top
    const ring = await page.evaluate(() => getComputedStyle(document.querySelector(".modal.confirm-sheet"), "::before").backgroundImage);
    assert.match(ring, /radial-gradient/, "the glint");
    assert.match(ring, /linear-gradient\(rgba\(255, 255, 255, 0\.05\)/, "the Fresnel rim starts dim at the top");
  });
}

for (const [mw, mh] of [[1024, 768], [768, 1024]]) ui.test(`glass, ${mw} px: the profile menu opens above the bar`, { viewport: { width: mw, height: mh } }, async ({ page, signIn, freshProfile, goto }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/");
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector(".nav-profile").click());
  await page.waitForSelector(".nav-menu", { timeout: 8000 });
  await page.waitForTimeout(400);
  // every corner region of the menu is the menu's own (nothing of the bar paints or catches clicks over it)
  const hits = await page.evaluate(() => {
    const m = document.querySelector(".nav-menu"), r = m.getBoundingClientRect();
    return [[0.1, 0.1], [0.9, 0.1], [0.5, 0.5], [0.1, 0.9], [0.9, 0.9]].map(([fx, fy]) => { const e = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy); return !!e && (m.contains(e) || e === m); });
  });
  assert.deepEqual(hits, [true, true, true, true, true], "the menu is on top everywhere");
});

ui.run({ concurrency: 2 });
