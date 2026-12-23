"use strict";
// What a finger meets on a page (phone.test.js, tablet.test.js).

// every entrance over, every picture's fade done
const atRest = (page) => page.evaluate(async () => {
  const running = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
  for (let i = 0; i < 20 && running().length; i++) await Promise.race([Promise.all(running().map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 200))]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});

// The page's own answer to "what does a finger hit here?" for every small
// control in view. -> [{ cls, text, w, h, over }] for the ones that fall short.
// `within`: in this element of the page only (a function that finds it there).
const shortTargets = (page, least = 40, within = "() => document") => page.evaluate(async ([least, within]) => {
  const SEL = "button, a[href], [role=button], [role=link], input[type=checkbox], input[type=radio], select, summary";
  const all = [...(0, eval)(within)().querySelectorAll(SEL)];
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && +cs.opacity !== 0 && !el.closest("[hidden],[aria-hidden=true]");
  };
  const out = [];
  for (const el of all) {
    if (!seen(el)) continue;
    const r0 = el.getBoundingClientRect();
    if (r0.width >= least && r0.height >= least) continue;
    // a box inside a label: the label is what a finger presses
    const target = (el.matches("input") && el.closest("label")) || (el.matches("[role=switch]") && el.closest(".door-keep")) || el;
    target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hits = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && target.contains(h); };
    const name = { cls: String(el.className), text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40) };
    if (!hits(cx, cy)) { out.push({ ...name, w: 0, h: 0, over: "covered" }); continue; }
    let L = 0, R = 0, T = 0, B = 0;
    while (L < 40 && hits(cx - L - 1, cy)) L++;
    while (R < 40 && hits(cx + R + 1, cy)) R++;
    while (T < 40 && hits(cx, cy - T - 1)) T++;
    while (B < 40 && hits(cx, cy + B + 1)) B++;
    const w = L + R + 1, h = T + B + 1;
    const over = [];
    for (const o of all) {
      if (o === el || o.contains(el) || target.contains(o) || !seen(o)) continue;
      const q = o.getBoundingClientRect();
      if (q.left <= r.left && q.right >= r.right && q.top <= r.top && q.bottom >= r.bottom) continue; // the surface it sits on
      const inH = cy > q.top && cy < q.bottom && ((cx - L < q.right - 1 && cx - L > q.left) || (cx + R > q.left + 1 && cx + R < q.right));
      const inV = cx > q.left && cx < q.right && ((cy - T < q.bottom - 1 && cy - T > q.top) || (cy + B > q.top + 1 && cy + B < q.bottom));
      if (inH || inV) over.push(String(o.className) || o.tagName);
    }
    if (w >= least && h >= least && !over.length) continue;
    out.push({ ...name, w, h, over: over.join(" | ") });
  }
  window.scrollTo(0, 0);
  return out;
}, [least, within]);
const say = (list) => list.map((t) => `${t.cls} "${t.text}" ${t.w}×${t.h}${t.over ? ` over ${t.over}` : ""}`).join("\n  ");

module.exports = { atRest, shortTargets, say };
