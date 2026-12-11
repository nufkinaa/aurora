// One empty-state pattern and the same states on every button (UI round, 2026-12-11).
//  · every page with nothing on it says so the same way (ui.js emptyState): the
//    glass circle with the site's own icon, ONE title, ONE sentence, at most
//    one button (two where each opens a path the page has no other way to) —
//    and it stands in the middle of the window at 1440 px, not of a column;
//  · hover looks only where there is a pointer that hovers: a phone does not
//    keep the look of what it tapped;
//  · a disabled key is 40 % and cannot be pressed;
//  · every family of button has a pressed state (its transform while the
//    pointer is down), and the keyboard's ring is not the mouse's.
//
// UI_SHOTS=1 writes the pictures to docs/qa/ui-states/.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { suite, PHONE } = require("./helpers");

const ui = suite({
  server: {
    // a catalogue that answers (and finds nothing for nonsense): Search's real "No results"
    preload: [path.join(__dirname, "support", "slow-catalogue.js")],
    env: { UI_SLOW_CATALOGUE: "1" },
    config: { upstream: { hosts: { "v3-cinemeta.strem.io": { failThreshold: 1000 } } } },
  },
  setup: (srv) => fs.writeFileSync(path.join(srv.root, "slow-catalogue.json"), JSON.stringify({ mode: "ok" })),
});
const WIDE = { width: 1440, height: 900 };

const SHOTS = path.join(__dirname, "..", "..", "docs", "qa", "ui-states");
const shot = async (page, name) => {
  if (process.env.UI_SHOTS !== "1") return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

// the empty state on screen, measured
const readEmpty = (page) => page.evaluate(() => {
  const all = [...document.querySelectorAll("#app .empty-state")].filter((n) => n.getBoundingClientRect().height > 0);
  if (all.length !== 1) return { count: all.length };
  const e = all[0];
  const art = e.querySelector(":scope > .empty-art");
  const ar = art && art.getBoundingClientRect();
  const title = e.querySelectorAll(":scope > .empty-title");
  const text = e.querySelectorAll(":scope > .empty-text");
  const t = title[0] && title[0].getBoundingClientRect();
  const words = text[0] ? text[0].textContent.trim() : "";
  return {
    count: 1,
    art: !!art && !!art.querySelector("svg") && !/\p{Extended_Pictographic}/u.test(art.textContent),
    artSize: ar ? [Math.round(ar.width), Math.round(ar.height)] : null,
    artRound: art ? getComputedStyle(art).borderRadius : null,
    titles: title.length,
    titleSize: title[0] ? [getComputedStyle(title[0]).fontSize, getComputedStyle(title[0]).fontWeight] : null,
    texts: text.length,
    // one sentence: a full stop, a question or an exclamation only at the end
    sentences: words ? words.replace(/[.!?…]+["”’)]*\s*$/, "").split(/[.!?]\s+(?=[A-Z])/).length : 0,
    buttons: e.querySelectorAll(".empty-actions .btn").length,
    emoji: /\p{Extended_Pictographic}/u.test(e.textContent),
    mid: t ? (t.left + t.right) / 2 - innerWidth / 2 : null,
    artMid: ar ? (ar.left + ar.right) / 2 - innerWidth / 2 : null,
    text: e.innerText,
  };
});
const checkEmpty = (m, where, { buttons = 1 } = {}) => {
  assert.equal(m.count, 1, `${where}: one empty state on screen`);
  assert.ok(m.art, `${where}: the circle carries an SVG icon (no emoji)`);
  assert.deepEqual(m.artSize, [64, 64], `${where}: the circle is 64 px`);
  assert.equal(m.artRound, "50%", `${where}: the circle is round`);
  assert.equal(m.titles, 1, `${where}: one title`);
  assert.deepEqual(m.titleSize, ["20px", "700"], `${where}: the title is 20 px / 700`);
  assert.equal(m.texts, 1, `${where}: one sentence under it`);
  assert.equal(m.sentences, 1, `${where}: it is ONE sentence — ${m.text}`);
  assert.ok(m.buttons <= buttons, `${where}: ${m.buttons} buttons`);
  assert.ok(!m.emoji, `${where}: no emoji`);
  assert.ok(Math.abs(m.mid) <= 2, `${where}: the title's middle is ${Math.round(m.mid)} px from the window's`);
  assert.ok(Math.abs(m.artMid) <= 2, `${where}: the circle's middle is ${Math.round(m.artMid)} px from the window's`);
};

ui.test("desktop: My List, Household (both tabs), Calendar's list (both tabs), Downloads and Search say 'nothing here' the same way, in the middle of the window", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());

  await goto("#/list");
  await page.waitForSelector("#app .empty-state");
  const list = await readEmpty(page);
  checkEmpty(list, "My List");
  assert.match(list.text, /My List is empty[\s\S]*Hit \+ on anything that catches your eye\./);
  await shot(page, "desktop-list");

  await goto("#/household");
  await page.waitForSelector("#app .screen.household .empty-state");
  checkEmpty(await readEmpty(page), "Household · For you", { buttons: 0 });
  await shot(page, "desktop-household");
  await page.locator(".hh-tabs .chip", { hasText: "You sent" }).click();
  await page.waitForFunction(() => /You haven't recommended anything yet/.test(document.querySelector("#app .empty-state")?.innerText || ""));
  checkEmpty(await readEmpty(page), "Household · You sent", { buttons: 0 });

  await page.evaluate(() => localStorage.setItem("aurora-cal-view", "list"));
  await goto("#/calendar");
  await page.waitForSelector("#app .cal-body .empty-state");
  checkEmpty(await readEmpty(page), "Calendar · Coming up", { buttons: 0 });
  await shot(page, "desktop-calendar-list");
  const tabs = page.locator(".cal-tabs .chip");
  if (await tabs.count() > 1) {
    await tabs.nth(1).click();
    await page.waitForTimeout(300);
    checkEmpty(await readEmpty(page), "Calendar · Recently out", { buttons: 0 });
  }

  await goto("#/downloads");
  await page.waitForSelector("#app .dl-empty.empty-state");
  checkEmpty(await readEmpty(page), "Downloads");
  await shot(page, "desktop-downloads");

  await goto("#/search");
  const box = page.locator('.screen input[type="search"]');
  await box.fill("zzqqxxyy");
  await box.press("Enter");
  await page.waitForFunction(() => /No results for “zzqqxxyy”/.test(document.querySelector("#app .search-status:not(.hidden) .empty-state")?.innerText || ""), null, { timeout: 15000 });
  checkEmpty(await readEmpty(page), "Search · no results");
  await shot(page, "desktop-search-none");
});

ui.test("desktop: On this device with nothing saved: the same pattern, the room on the device under it, and what is worth having below", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/saved");
  await page.waitForSelector("#app .saved-empty.empty-state");
  const m = await readEmpty(page);
  checkEmpty(m, "On this device", { buttons: 0 });
  assert.match(m.text, /Nothing saved for offline yet[\s\S]*Save to this device[\s\S]*lands here/);
  await shot(page, "desktop-saved");
});

ui.test("phone: the empty page's circle is 48 px and it still stands in the middle", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/list");
  await page.waitForSelector("#app .empty-state");
  const m = await readEmpty(page);
  assert.deepEqual(m.artSize, [48, 48]);
  assert.ok(Math.abs(m.mid) <= 2, `the title's middle is ${Math.round(m.mid)} px from the window's`);
  await shot(page, "phone-list");
});

// every family, at rest, in one place (the play room's keys with its own sheet)
const FAMILIES = [
  ["button", "btn"], ["button", "btn btn-primary"], ["button", "btn small"], ["button", "btn btn-icon"],
  ["button", "chip"], ["button", "cat-pill"], ["button", "picker-btn"], ["button", "season-pill"],
  ["button", "src-filter"], ["button", "src-act"], ["button", "src-more"], ["button", "calg-arrow"],
  ["button", "nav-profile"], ["a", "nav-dl idle"],
  ["button", "play-btn"], ["button", "pg-chip"], ["button", "pg-tool"], ["button", "play-chip"], ["button", "play-icon-btn"],
];
const mountFamilies = (page) => page.evaluate((fams) => {
  const tpl = document.getElementById("play-css");
  if (tpl && !document.querySelector('link[href*="play.css"]')) document.head.append(tpl.content.cloneNode(true));
  const host = document.createElement("div");
  host.id = "state-lab";
  host.className = "pg";
  host.style.cssText = "position:fixed;inset:120px 40px auto 40px;z-index:99;display:flex;flex-wrap:wrap;gap:14px;align-items:center";
  for (const [tag, cls] of fams) {
    const b = document.createElement(tag);
    b.className = `${cls} focusable`;
    // (a round key gets an icon: a long word would spill over its neighbours)
    if (/icon|calg-arrow|nav-dl/.test(cls)) b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="12" cy="12" r="6"/></svg>';
    else b.textContent = cls.split(" ").pop();
    if (tag === "a") b.href = "#/movies";
    host.append(b);
  }
  document.body.append(host);
  return new Promise((r) => {
    const l = document.querySelector('link[href*="play.css"]');
    if (!l || l.sheet) return r();
    l.addEventListener("load", () => r(), { once: true });
    setTimeout(r, 3000);
  });
}, FAMILIES);

ui.test("desktop: every family of button has a pressed state, and the mouse leaves no ring where the keyboard draws one", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await mountFamilies(page);
  const scaleOf = (sel) => page.evaluate((s) => {
    const t = getComputedStyle(document.querySelector(s)).transform;
    if (!t || t === "none") return 1;
    const m = t.match(/matrix\(([^,]+),/);
    return m ? +(+m[1]).toFixed(3) : 1;
  }, sel);
  const missing = [];
  for (let i = 0; i < FAMILIES.length; i++) {
    const sel = `#state-lab > :nth-child(${i + 1})`;
    const box = await page.locator(sel).boundingBox();
    const at = [box.x + box.width / 2, box.y + box.height / 2];
    assert.ok(await page.evaluate(([q, x, y]) => document.querySelector(q).contains(document.elementFromPoint(x, y)), [sel, ...at]), `${FAMILIES[i][1]} is under the pointer`);
    await page.mouse.move(...at);
    await page.mouse.down();
    // (the press eases in over 90 ms of the page's OWN clock, which only moves
    // with its frames: on GitHub's machines a plain 220 ms wait sometimes read
    // the first frame of the ease — active, 0.09 s, and still matrix(1,0,0,1,0,0).
    // Asking frame by frame keeps the frames coming.)
    await page.waitForFunction((q) => {
      const t = getComputedStyle(document.querySelector(q)).transform;
      const m = t && t.match(/matrix\(([^,]+),/);
      return !!m && +m[1] < 0.99;
    }, sel, { timeout: 2000, polling: "raf" }).catch(() => {});
    const s = await scaleOf(sel);
    // (what the press reached, said in the failure: on GitHub's machines ten
    // families once read 1 here and the reason could not be seen from outside)
    const why = s < 0.99 ? "" : await page.evaluate(([q, x, y]) => {
      const e = document.querySelector(q), hit = document.elementFromPoint(x, y), c = getComputedStyle(e);
      return ` active=${e.matches(":active")} hit=${hit === e ? "itself" : (hit && (hit.className || hit.tagName))} dur=${c.transitionDuration} anim=${c.animationName} reduce=${matchMedia("(prefers-reduced-motion: reduce)").matches} t=${c.transform}`;
    }, [sel, ...at]);
    await page.mouse.up();
    if (!(s < 0.99)) missing.push(`${FAMILIES[i][1]} (${s})${why}`);
    // the pointer's focus is not the keyboard's: no ring
    const ring = await page.evaluate((q) => document.querySelector(q).matches(":focus-visible"), sel);
    assert.equal(ring, false, `${FAMILIES[i][1]}: the mouse left a keyboard ring`);
  }
  assert.deepEqual(missing, [], "these have no pressed state");
  // …and the keyboard's arrow does draw it (the remote's way round the page)
  await page.locator("#state-lab > :nth-child(1)").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(350); // (the ring eases in)
  const kb = await page.evaluate(() => {
    const a = document.activeElement;
    return { lab: !!a.closest("#state-lab"), ring: a.matches(":focus-visible"), shadow: getComputedStyle(a).boxShadow };
  });
  assert.ok(kb.ring, "an arrow key's focus is drawn");
  assert.match(kb.shadow, /0px 0px 0px 3px/, "with the one ring");
});

ui.test("desktop: a disabled white key is 40 % and cannot be pressed", { viewport: WIDE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  const r = await page.evaluate(() => {
    const b = document.createElement("button");
    b.className = "btn btn-primary focusable";
    b.textContent = "Play";
    b.disabled = true;
    b.style.cssText = "position:fixed;left:200px;top:300px;z-index:99";
    window.__pressed = 0;
    b.addEventListener("click", () => window.__pressed++);
    document.body.append(b);
    const r = b.getBoundingClientRect();
    const c = getComputedStyle(b);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, opacity: c.opacity, bg: `${c.backgroundImage} ${c.backgroundColor}`, ink: c.color };
  });
  // (glass: an unlit key — the bar's glass with quiet words, not white at 40 %,
  // which is a grey block on a dark sheet)
  assert.equal(r.opacity, "1");
  assert.doesNotMatch(r.bg, /rgb\(255, 255, 255\)/, `a disabled main key is still lit (${r.bg})`);
  assert.match(r.ink, /rgba\(255, 255, 255, 0\.45\)/, r.ink);
  await page.mouse.move(r.x, r.y);
  await page.mouse.down();
  await page.waitForTimeout(200);
  const t = await page.evaluate(() => getComputedStyle(document.querySelector("#app ~ .btn-primary, body > .btn-primary")).transform);
  await page.mouse.up();
  assert.ok(t === "none" || /^matrix\(1, 0, 0, 1,/.test(t), `pressed while disabled: ${t}`);
  assert.equal(await page.evaluate(() => window.__pressed), 0, "a click went through");
});

ui.test("phone: no hover look on a touch screen — a tapped chip keeps its rest look, and every family's hover rule waits for a pointer that hovers", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  assert.equal(await page.evaluate(() => matchMedia("(hover: hover)").matches), false, "the phone is a touch screen");
  await mountFamilies(page);
  const looks = () => page.evaluate(() => [...document.querySelectorAll("#state-lab > *")].map((n) => { const c = getComputedStyle(n); return [c.backgroundImage, c.backgroundColor, c.color, c.transform].join(" | "); }));
  const before = await looks();
  for (let i = 0; i < 4; i++) {
    const b = await page.locator(`#state-lab > :nth-child(${i + 5})`).boundingBox(); // chip, cat-pill, picker, season-pill
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  }
  await page.waitForTimeout(250);
  assert.deepEqual(await looks(), before, "a hover look came on on a touch screen");
  // and in the sheets: no hover rule of a button family outside (hover: hover)
  const loose = await page.evaluate(() => {
    const FAM = /\.(btn|chip|cat-pill|picker-btn|season-pill|src-filter|src-act|src-save|src-more|calg-arrow|nav-profile|nav-gear|nav-dl|play-btn|pg-chip|pg-tool|play-chip|play-icon-btn|source-filter|load-more|copy-problem)\b[^,]*:hover/;
    const out = [];
    const walk = (rules, guarded, sheet) => {
      for (const r of rules) {
        if (r.cssRules && r.media) walk(r.cssRules, guarded || /hover:\s*hover/.test(r.media.mediaText), sheet);
        else if (r.cssRules && !r.selectorText) walk(r.cssRules, guarded, sheet);
        else if (r.selectorText && !guarded) {
          // a rule that only says "the same as at rest" is harmless
          const sels = r.selectorText.split(/,(?![^(]*\))/);
          if (sels.some((s) => FAM.test(s)) && sels.every((s) => /:hover/.test(s))) out.push(`${sheet}: ${r.selectorText}`);
        }
      }
    };
    for (const s of document.styleSheets) {
      let rules = null;
      try { rules = s.cssRules; } catch { continue; }
      walk(rules, false, (s.href || "inline").split("/").pop());
    }
    return out;
  });
  assert.deepEqual(loose, [], "hover rules that a phone would keep after a tap");
});

ui.run({ concurrency: 1 });
