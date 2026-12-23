// The phone's shell, screen by screen, on the smallest phones: the bar at the
// foot and every place behind More, nothing under the status bar or the top
// controls (elia's photo of his iPhone, 2026-11-03: the Search box ran under
// them), and every control big enough for a finger. Nothing here knows how a
// screen is laid out: it asks the page what is where.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");
const { atRest, shortTargets, say } = require("./support/finger");

const ui = suite();

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
// (the notch: what the page gets as env(safe-area-inset-top))
const emulate = async (page, context, inset) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: inset, topMax: inset, bottom: inset ? 34 : 0, bottomMax: inset ? 34 : 0 } });
};

// ---------- the dock and You ----------
ui.test("320 px: the dock's five places fit and lead there, and every line of You goes somewhere", { viewport: { width: 320, height: 568 }, device: { screen: { width: 320, height: 568 }, deviceScaleFactor: 2, userAgent: IPHONE }, allow: [/Failed to load resource.*\/img\/still\//] }, async ({ page, context, signIn, freshProfile, goto }) => {
  await emulate(page, context, 20);
  await signIn(await freshProfile());
  await goto("#/");
  const fits = async (where) => {
    const m = await page.evaluate(() => {
      const words = (e) => { const r = document.createRange(); r.selectNodeContents(e); const at = [...r.getClientRects()].filter((b) => b.width); return { left: Math.min(...at.map((b) => b.left)), right: Math.max(...at.map((b) => b.right)) }; };
      return {
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        items: [...document.querySelectorAll("#dock [data-place]")].filter((e) => e.getClientRects().length).map((e) => {
          const b = e.getBoundingClientRect(), w = words(e.querySelector("span:last-child") || e);
          return { ui: e.dataset.ui, cut: w.left < b.left - 1 || w.right > b.right + 1, left: b.left, right: b.right, bottom: b.bottom };
        }),
      };
    });
    assert.ok(m.sideways <= 1, `${where} scrolls sideways`);
    assert.deepEqual(m.items.map((i) => i.ui), ["nav.home", "nav.search", "nav.mylist", "nav.downloads", "nav.you"], where);
    assert.deepEqual(m.items.filter((i) => i.cut || i.left < -0.5 || i.right > 320.5 || i.bottom > 568.5), [], `${where}: a place in the dock is cut off`);
  };
  await fits("Home");
  for (const [ui, hash] of [["nav.search", "#/search"], ["nav.mylist", "#/list"], ["nav.downloads", "#/downloads"], ["nav.you", "#/you"], ["nav.home", "#/"]]) {
    await page.locator(`#dock [data-ui="${ui}"]:visible`).click();
    await page.waitForFunction((h) => (location.hash || "#/") === h && document.querySelector("#dock [aria-current]")?.getAttribute("href") === h, hash);
    await fits(hash);
  }
  for (const [ui, to] of [["settings.taste", "#/taste"], ["settings.group", "#/preferences/account"], ["child.open", ".ui-overlay"]]) {
    await goto("#/you");
    await page.locator(`.you [data-ui="${ui}"]`).first().click();
    if (to.startsWith("#")) { await page.waitForFunction((h) => location.hash === h, to); await fits(to); }
    else { await page.waitForSelector(to); await page.keyboard.press("Escape"); await page.waitForSelector(to, { state: "detached" }); }
  }
});

// ---------- under the status bar and the top controls ----------
// The bottom of the top controls and the top of the first content on screen.
const measure = () => {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const visible = (el) => {
    const b = el.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return null;
    if (b.bottom <= 0 || b.top >= vh || b.right <= 0 || b.left >= vw) return null;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    return b;
  };
  let controls = 0;
  for (const sel of ["#bar .brand img", "#bar .face"]) {
    const el = document.querySelector(sel);
    const b = el && visible(el);
    if (b) controls = Math.max(controls, b.bottom);
  }
  const screen = document.querySelector("#app .screen") || document.getElementById("app");
  let first = null;
  const MEDIA = new Set(["IMG", "PICTURE", "VIDEO", "CANVAS", "svg"]);
  const INTERACTIVE = new Set(["INPUT", "BUTTON", "SELECT", "TEXTAREA"]);
  for (const el of screen.querySelectorAll("*")) {
    if (el.closest("[aria-hidden='true'], .sr")) continue;
    const pos = getComputedStyle(el).position;
    if (pos === "fixed") continue; // sheets, toasts: not the page's first content
    const tag = el.tagName;
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const isMedia = MEDIA.has(tag) || tag === "svg";
    // a painted box (the Search field's glass pill, a card): its edge is
    // what meets the controls, not the words inside it
    const cs = getComputedStyle(el);
    const painted = (cs.backgroundImage !== "none" || !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) ||
      (cs.backdropFilter && cs.backdropFilter !== "none")) && el !== screen;
    if (!ownText && !isMedia && !painted && !INTERACTIVE.has(tag)) continue;
    if (isMedia && el.closest("button, a, label")) continue; // the button counts, not its icon
    const b = visible(el);
    if (!b) continue;
    // a backdrop picture (the full-width art under a hero, a title's
    // cover) runs under the controls on purpose: it is not content
    if (isMedia && b.width >= vw * 0.9) continue;
    if (painted && !ownText && !isMedia && (b.height >= vh * 0.4 || b.width >= vw * 0.97)) continue;
    let top = b.top;
    if (ownText) {
      // the words themselves, not a tall box they sit at the bottom of
      const r = document.createRange();
      r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0);
      if (rects.length) top = Math.min(...rects.map((x) => x.top));
    }
    if (!first || top < first.top) {
      first = { top, what: `${tag.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""} "${(el.textContent || el.getAttribute("placeholder") || el.getAttribute("aria-label") || "").trim().slice(0, 30)}"` };
    }
  }
  return {
    controls: Math.round(controls * 10) / 10,
    first: first ? { top: Math.round(first.top * 10) / 10, what: first.what } : null,
    sw: document.documentElement.scrollWidth,
    vw,
  };
};

ui.test("an iPhone with an island, from the Home Screen: every screen starts clear of the top controls", { viewport: { width: 393, height: 852 }, device: { screen: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, userAgent: IPHONE } }, async ({ page, context, lib, signIn, freshProfile, goto }) => {
  await emulate(page, context, 59);
  await signIn(await freshProfile());
  const bad = [];
  for (const route of ["#/", "#/movies", "#/list", "#/search", "#/search/Test", `#/movie/${lib.film1.id}`, `#/show/${lib.show.id}`, "#/calendar", "#/preferences/subtitles", "#/new", "#/downloads", "#/you", "#/watched", "#/household", "#/group"]) {
    await goto(route);
    await page.evaluate(() => window.scrollTo(0, 0));
    let m = null;
    // (a screen still loading has nothing on it yet, or its placeholders)
    for (let i = 0; i < 25 && (!m || !m.first || /skeleton/.test(m.first.what)); i++) { if (i) await page.waitForTimeout(200); await atRest(page); m = await page.evaluate(measure); }
    if (!m.first) bad.push(`${route}: nothing on screen`);
    else if (m.first.top - m.controls < 8) bad.push(`${route}: ${m.first.what} at ${m.first.top}, the controls end at ${m.controls}`);
    if (m.sw > m.vw + 1) bad.push(`${route}: scrolls sideways`);
  }
  assert.deepEqual(bad, []);
});

// ---------- a finger ----------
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
  // something to go on with, and what was looked for
  await api.setProgress(me, lib.film1.id, 120, 600);
  await signIn(me);
  await stageFilm(page);
  const screens = [
    ["Home", "#/", ".hero .btn"],
    ["Search", "#/search", ".screen.finding"],
    ["a library film", `#/movie/${lib.film1.id}`, ".title-page .btn"],
    ["a catalogue film", `#/discover/movie/${FILM}`, ".title-page .btn"],
    ["a show", `#/show/${lib.show.id}`, ".episodes .ep"],
    ...["account", "watching", "subtitles", "downloads", "devices"].map((g) => [`Settings, ${g}`, `#/preferences/${g}`, ".set-main .line"]),
    ["Downloads", "#/downloads", ".screen"],
    ["You", "#/you", ".you-rest .line"],
    ["Choose together", "#/group", ".screen .lobby"],
  ];
  const bad = [];
  for (const [name, hash, sel] of screens) {
    await goto(hash);
    await page.locator(sel).first().waitFor({ state: "attached" });
    await atRest(page);
    const short = await shortTargets(page);
    if (short.length) bad.push(`${name}:\n  ${say(short)}`);
  }
  assert.deepEqual(bad, [], `controls a finger can miss:\n${bad.join("\n")}`);
});

ui.test("an iPhone, upright and on its side: no field is so small that Safari zooms the page into it", { viewport: { width: 852, height: 393 }, device: { screen: { width: 852, height: 393 }, userAgent: IPHONE, isMobile: true, hasTouch: true } }, async ({ page, signIn, freshProfile, goto }) => {
  await signIn(await freshProfile());
  const small = [];
  for (const size of [{ width: 852, height: 393 }, PHONE]) {
    await page.setViewportSize(size);
    for (const hash of ["#/search", "#/taste", "#/pair"]) {
      await goto(hash);
      const fields = page.locator("input:not([type=checkbox], [type=radio], [type=range], [type=file]), textarea, select").locator("visible=true");
      await fields.first().waitFor();
      small.push(...await fields.evaluateAll((all, where) => all.filter((n) => parseFloat(getComputedStyle(n).fontSize) < 16).map((n) => `${where}: ${n.placeholder || n.name} ${getComputedStyle(n).fontSize}`), `${hash} at ${size.width}`));
    }
  }
  assert.deepEqual(small, []);
});

// (the second is the same iPhone with its display set to larger text and buttons)
for (const [width, height] of [[852, 393], [693, 320]]) ui.test(`an iPhone on its side, ${width} wide: nothing to read or press lies under the island, and the bar's words keep to one line`, { viewport: { width, height }, device: { screen: { width, height }, deviceScaleFactor: 2, hasTouch: true, userAgent: IPHONE } }, async ({ page, context, goto, signIn, freshProfile, lib }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, right: 59, bottom: 21, left: 59 } });
  await signIn(await freshProfile());
  const bad = [];
  for (const route of ["#/", "#/movies", "#/list", "#/search", `#/movie/${lib.film1.id}`, `#/show/${lib.show.id}`, "#/calendar", "#/preferences/subtitles", "#/new", "#/downloads", "#/you", "#/watched", "#/taste", "#/group", "#/choose", "#/household/sent", "#/pair"]) {
    await goto(route);
    await page.waitForTimeout(400);
    bad.push(...await page.evaluate((route) => {
      const out = [];
      const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = words.nextNode());) {
        const el = n.parentElement;
        // (a row runs on to the screen's edge, and is moved with a finger)
        if (!n.data.trim() || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest(".sr, script, style, .row-scroller, .words, .genres, #toasts")) continue;
        const r = document.createRange(); r.selectNodeContents(n);
        const b = r.getBoundingClientRect();
        if (b.width > 1 && b.height > 1 && (b.left < 59 || b.right > innerWidth - 59)) out.push(`${route}: "${n.data.trim().slice(0, 30)}" from ${Math.round(b.left)} to ${Math.round(b.right)}`);
      }
      const high = [...document.querySelectorAll(".tabs a")].map((a) => a.getBoundingClientRect().height);
      if (Math.max(...high) > Math.min(...high) + 2) out.push(`${route}: the bar's words are ${high.map(Math.round)} high`);
      const mark = document.querySelector("#bar .brand img, #bar .brand svg").getBoundingClientRect();
      if (Math.abs(mark.width - mark.height) > 1) out.push(`${route}: the mark is ${Math.round(mark.width)}x${Math.round(mark.height)}`);
      const bar = document.getElementById("bar"), over = document.getElementById("face").getBoundingClientRect().right - (innerWidth - parseFloat(getComputedStyle(bar).paddingRight));
      if (over > 1) out.push(`${route}: the bar runs ${Math.round(over)} px past the page's edge`);
      return out;
    }, route));
  }
  assert.deepEqual([...new Set(bad)], []);
});

ui.test("a small iPhone on its side: the name of a show under way stands clear of the mark", { viewport: { width: 667, height: 375 }, device: { screen: { width: 667, height: 375 }, deviceScaleFactor: 2, hasTouch: true, userAgent: IPHONE } }, async ({ page, api, goto, signIn, freshProfile, lib }) => {
  const p = await freshProfile();
  await api.setProgress(p, lib.e1.id, 30, 45);
  await signIn(p);
  await goto(`#/show/${lib.show.id}`);
  await page.locator(".title-page .btn", { hasText: "Resume" }).waitFor();
  await page.waitForTimeout(400);
  const [say, mark] = await page.evaluate(() => [".hero-say", "#bar .brand"].map((s) => document.querySelector(s).firstElementChild.getBoundingClientRect()));
  assert.ok(say.top >= mark.bottom, `the name begins at ${Math.round(say.top)}, the mark ends at ${Math.round(mark.bottom)}`);
});

ui.test("the facts of a title: where they take two lines, no line begins or ends with the dot between them", { viewport: { width: 393, height: 852 }, device: { screen: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, userAgent: IPHONE } }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await page.locator(".title-page .btn").first().waitFor();
  for (const align of ["start", "center"]) {
    // each line's words, from the first letter to the last: nothing drawn stands beside them
    const lines = await page.evaluate((align) => {
      const box = document.createElement("div");
      box.className = "facts"; box.style.cssText = `width: 200px; text-align: ${align}`;
      for (const w of ["2022", "2 seasons", "Mystery", "Drama", "Crime"]) box.append(Object.assign(document.createElement("span"), { textContent: w }));
      document.querySelector(".title-page").append(box);
      const at = box.getBoundingClientRect(), rows = new Map();
      for (const n of box.children) { const r = document.createRange(); r.selectNodeContents(n); const b = r.getClientRects()[0]; if (!b) continue; const k = Math.round(b.top / 8), o = rows.get(k) || { left: 1e9, right: 0 }; rows.set(k, { left: Math.min(o.left, b.left - at.left), right: Math.max(o.right, b.right - at.left) }); }
      box.remove();
      return [...rows.values()];
    }, align);
    assert.ok(lines.length > 1, "one line only: nothing was asked");
    for (const l of lines) assert.ok(align === "start" ? Math.abs(l.left) <= 1 : Math.abs(l.left - (200 - l.right)) <= 1, `${align}: a line's words stand from ${l.left.toFixed(1)} to ${l.right.toFixed(1)} of 200, with a dot beside them`);
  }
});

ui.run({ concurrency: 3 });
