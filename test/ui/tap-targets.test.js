// What a finger can press, and a few small things an audit of the real
// screens found (2026-12-10), pinned so they stay put:
//  · phone: every button, link and role=button on the main screens answers
//    in at least 40×40 CSS px, measured where it counts — by asking the page
//    what is under each point (document.elementFromPoint), so an invisible
//    ::after area counts and a neighbour lying over it does not — and no
//    control's area reaches over another control. The one exception: the
//    billboard's slide dots, which keep their 25px pitch (the row does not
//    move) and are 40px tall; the billboard also swipes (WCAG 2.5.8's
//    "equivalent" exception).
//  · Pick together's "How it works": the pager dots and the buttons apart,
//    and Next's focus ring clear of Skip, on every step, phone and desktop.
//  · a film's other versions: every Save wears the same save mark (no typed ⬇).
//  · the New page: the "New" badge follows the title's last word on every card.
//  · a phone's title page: "Play on <a long device name>" stays one line.
const assert = require("node:assert/strict");
const { suite, DESKTOP, PHONE } = require("./helpers");

const ui = suite();

// The page's own answer to "what does a finger hit here?" for every small
// control in view. -> [{ cls, text, w, h, over }] for the ones that fall short.
const shortTargets = (page) => page.evaluate(async () => {
  const SEL = "button, a[href], [role=button], [role=link], input[type=checkbox], input[type=radio], select, summary";
  const all = [...document.querySelectorAll(SEL)];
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
    if (r0.width >= 40 && r0.height >= 40) continue;
    // a box inside a label: the label is what a finger presses
    const target = el.matches("input") && el.closest("label") ? el.closest("label") : el;
    target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    await new Promise((res) => setTimeout(res, 120));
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
    if (w >= 40 && h >= 40 && !over.length) continue;
    out.push({ ...name, w, h, over: over.join(" | ") });
  }
  window.scrollTo(0, 0);
  return out;
});
// the billboard's dots: 40 tall, as wide as their pitch (documented exception)
const notDots = (list) => list.filter((t) => !(/\bhero-dot\b/.test(t.cls) && t.h >= 40 && t.w >= 24 && !t.over));
const say = (list) => list.map((t) => `${t.cls} "${t.text}" ${t.w}×${t.h}${t.over ? ` over ${t.over}` : ""}`).join("\n  ");

// a film whose metadata and sources are answered here (the instance has no network)
const FILM = "tt7700042";
const H = (c) => String(c).repeat(40);
const src = (c, o = {}) => ({
  infoHash: H(c), fileIdx: 0, filename: `Tap.Film.2024.1080p.mkv`, release: `Tap.Film.2024.WEB-DL`,
  provider: "test", quality: "1080p", qualityLabel: "1080p", tags: [], cam: false, prerelease: null, hardsub: false, badge: null, warning: null,
  dubbed: false, seeders: 40, sizeString: "2.0 GB", sizeBytes: 2e9, languages: ["EN"], pack: false, ...o,
});
const stageFilm = async (page) => {
  await page.route(`**/api/discover/meta/movie/${FILM}`, (route) => route.fulfill({ json: {
    imdbId: FILM, type: "movie", title: "Tap Film", year: 2024, genres: ["Drama", "Sci-Fi"], trailers: [],
    synopsis: "A long synopsis that runs to more than three lines on a phone, so that the page folds it and offers More under it. ".repeat(4),
    cast: ["Amy Adams", "Jeremy Renner", "Forest Whitaker"], director: ["Denis Villeneuve"],
  } }));
  await page.route(/\/api\/torrents\/sources\?/, (route) => route.fulfill({ json: { imdbId: FILM, streams: [src("a", { recommended: true }), src("b", { seeders: 12 })] } }));
  await page.route(/\/api\/downloads(\?|$)/, (route) => route.fulfill({ json: [] }));
};

ui.test("phone: every control on the main screens answers a finger in at least 40×40, none over another", { viewport: PHONE, wrappedPromo: true, allow: [/\/img\/frame\//] }, async ({ page, context, api, lib, goto, signIn, freshProfile }) => {
  const me = await freshProfile();
  // something in Continue Watching (its ✕), and a few recent searches (their ✕ and Clear)
  await api.setProgress(me, lib.film1.id, 120, 600);
  await context.addInitScript((id) => { try { localStorage.setItem(`aurora-recent-searches:${id}`, JSON.stringify(["arrival", "dune", "the bear"])); } catch {} }, me.id);
  await signIn(me);
  await stageFilm(page);
  const screens = [
    ["Home", "#/", ".card-remove"],
    ["Search", "#/search", ".recent-x"],
    ["a library film", `#/movie/${lib.film1.id}`, ".star"],
    ["a catalogue film", `#/discover/movie/${FILM}`, ".cast-name"],
    ["a show", `#/show/${lib.show.id}`, ".star"],
    ["Settings", "#/preferences", ".pref-switch"],
    ["On this device", "#/saved", null],
    ["Pick together", "#/group", ".gp-link"],
  ];
  const bad = [];
  for (const [name, hash, sel] of screens) {
    await goto(hash);
    // (a fresh profile is shown Pick together's explanation first: its buttons are measured, then it goes)
    if (hash === "#/group") {
      await page.waitForSelector(".gp-tutorial, .gp-link");
      if (await page.locator(".gp-tutorial").count()) {
        const short = await shortTargets(page);
        if (short.length) bad.push(`How it works:
  ${say(short)}`);
        await page.locator('[data-ui="group.tutorial.skip"]').click();
      }
    }
    if (sel) await page.locator(sel).first().waitFor({ state: "attached" });
    await page.waitForTimeout(400);
    const short = notDots(await shortTargets(page));
    if (short.length) bad.push(`${name}:\n  ${say(short)}`);
  }
  assert.deepEqual(bad, [], `controls a finger can miss:\n${bad.join("\n")}`);
});

ui.test("phone: the search box's ✕ answers in 40×40 next to the microphone", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/search");
  await page.locator(".search-box input").first().fill("tes");
  await page.locator(".search-clear:not(.hidden)").waitFor();
  const short = (await shortTargets(page)).filter((t) => /search-clear/.test(t.cls));
  assert.deepEqual(short, [], say(short));
});

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${name}: Pick together's "How it works" — dots clear of the buttons, Next's ring clear of Skip, on every step`, { viewport }, async ({ page, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    await goto("#/group");
    // (a fresh profile is shown the explanation by itself; "How it works" opens it again)
    const sheet = page.locator(".gp-tutorial");
    await page.waitForSelector('.gp-tutorial, [data-ui="group.howto"]');
    if (!(await sheet.count())) await page.locator('[data-ui="group.howto"]').first().click();
    await sheet.waitFor();
    for (let step = 0; step < 4; step++) {
      const next = sheet.locator('[data-ui="group.tutorial.next"]');
      await next.focus();
      const m = await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect();
        const n = box('.gp-tutorial [data-ui="group.tutorial.next"]');
        const skipEl = document.querySelector('.gp-tutorial [data-ui="group.tutorial.skip"]');
        const s = skipEl && skipEl.offsetParent ? skipEl.getBoundingClientRect() : null;
        const d = box(".gp-tutorial .gp-tut-dots");
        return { dotsToButtons: n.top - d.bottom, gap: s ? n.left - s.right : null, sameRow: s ? Math.abs(s.top - n.top) < 4 : null };
      });
      // the focus ring reaches 7px out (--focus-ring-light)
      assert.ok(m.dotsToButtons >= 14, `step ${step + 1}: the dots stand ${m.dotsToButtons}px above the buttons`);
      if (m.gap !== null && m.sameRow) assert.ok(m.gap >= 14, `step ${step + 1}: Next is ${m.gap}px from Skip (its ring reaches 7px out)`);
      if (step < 3) await next.click();
      await page.waitForTimeout(150);
    }
  });
}

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${name}: every Save in a film's other versions wears the save mark, never a typed ⬇`, { viewport }, async ({ page, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    await stageFilm(page);
    await goto(`#/discover/movie/${FILM}`, { selector: "#app .screen .detail-title" });
    await page.locator(".sources-section .src-card .src-save").first().waitFor();
    const faces = await page.$$eval(".sources-section .src-card .src-save .dl-face", (fs) => fs.map((f) => ({ text: f.textContent.trim(), mark: !!f.querySelector(".dev-mark svg"), w: f.getBoundingClientRect().width })));
    assert.ok(faces.length >= 2);
    for (const f of faces) {
      assert.equal(f.text, "", "a typed glyph in Save");
      assert.ok(f.mark, "Save without the save mark");
      assert.ok(f.w >= 15 && f.w <= 24, `the mark is ${f.w}px wide`);
    }
  });
}

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${name}: the New page — the "New" badge follows its title's last word on every card`, { viewport }, async ({ page, goto, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    await goto("#/new");
    await page.locator(".wn-card .wn-ribbon").first().waitFor();
    const off = await page.evaluate(() => [...document.querySelectorAll(".wn-card")].map((c) => {
      const badge = c.querySelector(".wn-ribbon");
      if (!badge || !badge.getBoundingClientRect().width) return null; // (a folded part of the page)
      const title = c.querySelector(".wn-title");
      const range = document.createRange();
      range.selectNodeContents(title);
      const lines = [...range.getClientRects()];
      const last = lines[lines.length - 1];
      const b = badge.getBoundingClientRect();
      const head = c.querySelector(".wn-head").getBoundingClientRect();
      const besideLast = Math.abs((b.top + b.bottom) / 2 - (last.top + last.bottom) / 2) <= 8 && b.left - last.right >= 0 && b.left - last.right <= 16;
      const nextLineStart = b.top >= last.bottom - 2 && Math.abs(b.left - head.left) <= 1;
      return besideLast || nextLineStart ? null : `"${title.textContent}": badge at ${Math.round(b.left - last.right)}px after the last word`;
    }).filter(Boolean));
    assert.deepEqual(off, []);
  });
}

ui.test("phone: a title page's \"Play on <device>\" tile stays one line with a long device name", { viewport: PHONE }, async ({ page, lib, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`, { selector: "#app .screen .detail-title" });
  const tile = page.locator(".detail-actions-more .rm-playon");
  await tile.waitFor({ state: "attached" });
  // a device named the way a computer names itself (the page paints it as the list of devices changes)
  await tile.evaluate((b) => b._rmPaint([{ name: "Chrome on a Windows PC" }]));
  const m = await page.evaluate(() => {
    const b = document.querySelector(".detail-actions-more .rm-playon");
    const others = [...document.querySelectorAll(".detail-actions-more .btn")].filter((x) => x !== b && x.offsetParent);
    return { text: b.innerText.trim(), aria: b.getAttribute("aria-label"), title: b.title, h: b.getBoundingClientRect().height, others: others.map((x) => x.getBoundingClientRect().height) };
  });
  assert.equal(m.text, "Play on TV");
  assert.equal(m.aria, "Play on Chrome on a Windows PC");
  assert.equal(m.title, "Play on Chrome on a Windows PC");
  for (const h of m.others) assert.ok(Math.abs(h - m.h) <= 1, `the tile is ${m.h}px tall, its neighbour ${h}px`);
});

ui.test("desktop: \"Play on <device>\" names the device on the button itself", { viewport: DESKTOP }, async ({ page, lib, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`, { selector: "#app .screen .detail-title" });
  const b = page.locator(".detail-actions .rm-playon").first();
  await b.waitFor({ state: "attached" });
  await b.evaluate((x) => x._rmPaint([{ name: "Living room TV" }]));
  assert.equal((await b.innerText()).trim(), "Play on Living room TV");
});

ui.run({ concurrency: 1 });
