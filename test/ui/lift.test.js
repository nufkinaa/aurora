// A picture that lifts under the mouse, or has the keyboard's ring, is whole: the row it stands in
// (which scrolls, so it cuts) leaves it room above, below and before the first one.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const madeUp = require("./support/made-up");

const ui = suite({ server: madeUp.server(), setup: madeUp.setup });

// How far each picture and its ring stick out of what cuts them. -> ["Picked for you: 1.1px off the top", …]
const cut = (page, how) => page.evaluate(async (how) => {
  const out = [];
  const ring = (n) => Math.max(0, ...getComputedStyle(n).boxShadow.split(/,(?![^(]*\))/).filter((s) => !/inset/.test(s)).map((s) => s.replace(/rgba?\([^)]*\)|#\w+/, "").trim().split(/\s+/).map(parseFloat)).filter(([x, y, blur]) => !x && !y && !blur).map((v) => v[3] || 0));
  const pic = document.querySelector(`[data-lift] :is(.card-pic, .actor-pic, .find-art, .ep-pic, .soon-pic, .cal-pic)`);
  if (!pic) return out;
  const r = pic.getBoundingClientRect(), more = ring(pic) * (pic.offsetWidth ? r.width / pic.offsetWidth : 1);
  const row = pic.closest(".row, section");
  const name = `${how}, ${((row && row.querySelector("h2")) || {}).innerText || document.title}`;
  for (let p = pic.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p), b = p.getBoundingClientRect();
    if (s.overflowX === "visible" && s.overflowY === "visible" && s.contentVisibility !== "auto" && !/paint|content|strict/.test(s.contain)) continue;
    if (p.id === "app" || p.parentElement.id === "app") break; // (the page itself)
    const top = b.top - (r.top - more), left = b.left - (r.left - more), under = r.bottom + more - b.bottom;
    if (top > 0.1) out.push(`${name}: ${top.toFixed(1)}px off the top (${p.className})`);
    if (under > 0.1) out.push(`${name}: ${under.toFixed(1)}px off the bottom (${p.className})`);
    if (left > 0.1) out.push(`${name}: ${left.toFixed(1)}px off the left (${p.className})`);
  }
  return out;
}, how);

const PAGES = ["#/", "#/movies", "#/list", "#/search/tide", "#/franchise/test-saga", "title"];
for (const [w, h] of [[1280, 720], [1440, 900], [2560, 1440]]) {
  ui.test(`${w} wide: a picture under the mouse, or with the keyboard on it, is not cut`, { viewport: { width: w, height: h }, allow: [/./] }, async ({ srv, page, signIn, goto }) => {
    await madeUp.outside(page, { jobs: () => [] });
    await signIn(await madeUp.livedIn(srv));
    const bad = [];
    let seen = 0;
    for (const to of PAGES) {
      const hash = to === "title" ? `#/movie/${srv.lib.film1.id}` : to;
      await goto(hash);
      await page.locator(":is(.card, .actor):visible").first().waitFor();
      await page.waitForTimeout(700);
      await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
      const n = await page.evaluate(() => {
        document.querySelectorAll("[data-first]").forEach((x) => x.removeAttribute("data-first"));
        const hosts = new Set([...document.querySelectorAll("#app :is(.card, .actor)")].filter((c) => c.checkVisibility() && c.querySelector("[class$=-pic]")).map((c) => c.parentElement));
        let i = 0;
        for (const host of hosts) host.querySelector(":scope > :is(.card, .actor)").setAttribute("data-first", i++);
        return i;
      });
      for (let i = 0; i < Math.min(n, 8); i++) {
        const at = await page.evaluate((k) => {
          const c = document.querySelector(`[data-first="${k}"]`);
          document.querySelectorAll("[data-lift]").forEach((x) => x.removeAttribute("data-lift"));
          if (!c) return null;
          c.setAttribute("data-lift", "");
          c.scrollIntoView({ block: "center", inline: "nearest" });
          const r = c.querySelector("[class$=-pic]").getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, i);
        if (!at) continue;
        await page.mouse.move(at.x, at.y);
        await page.waitForTimeout(80);
        bad.push(...await cut(page, "mouse"));
        await page.mouse.move(2, 2);
        await page.evaluate(() => { const c = document.querySelector("[data-lift]"); if (c) (c.matches("button, a, [tabindex]") ? c : c.querySelector("button, a, [tabindex]") || c).focus({ focusVisible: true, preventScroll: true }); });
        bad.push(...await cut(page, "keyboard"));
        seen++;
      }
    }
    assert.ok(seen >= 8, `rows and grids looked at: ${seen}`);
    assert.deepEqual([...new Set(bad)], []);
  });
}

ui.run({ concurrency: 1 });
