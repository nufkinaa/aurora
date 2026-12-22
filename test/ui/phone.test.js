// The phone's shell, screen by screen, on the smallest phones: the bar at the
// foot and every place behind More, nothing under the status bar or the top
// controls (elia's photo of his iPhone, 2026-11-03: the Search box ran under
// them), and every control big enough for a finger. Nothing here knows how a
// screen is laid out: it asks the page what is where.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");

const ui = suite();

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
// (the notch: what the page gets as env(safe-area-inset-top))
const emulate = async (page, context, inset) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: inset, topMax: inset, bottom: inset ? 34 : 0, bottomMax: inset ? 34 : 0 } });
};
// every entrance over, every picture's fade done
const atRest = (page) => page.evaluate(async () => {
  const running = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
  for (let i = 0; i < 20 && running().length; i++) await Promise.race([Promise.all(running().map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 200))]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});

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
    await page.locator(`#dock [data-ui="${ui}"]`).click();
    await page.waitForFunction((h) => (location.hash || "#/") === h && document.querySelector("#dock [aria-current]")?.getAttribute("href") === h, hash);
    await fits(hash);
  }
  for (const [ui, to] of [["you.settings", "#/preferences"], ["child.open", ".ui-overlay"]]) {
    await goto("#/you");
    await page.locator(`.you-lines [data-ui="${ui}"]`).click();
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

ui.test("an iPhone with an island, from the Home Screen: every screen starts clear of the top controls", { viewport: { width: 393, height: 852 }, device: { screen: { width: 393, height: 852 }, deviceScaleFactor: 2, userAgent: IPHONE } }, async ({ page, context, lib, signIn, freshProfile, goto }) => {
  await emulate(page, context, 59);
  await signIn(await freshProfile());
  const bad = [];
  for (const route of ["#/", "#/movies", "#/list", "#/search", "#/search/Test", `#/movie/${lib.film1.id}`, `#/show/${lib.show.id}`, "#/calendar", "#/preferences", "#/new", "#/downloads", "#/you", "#/watched", "#/household", "#/group"]) {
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
    if (w >= 40 && h >= 40 && !over.length) continue;
    out.push({ ...name, w, h, over: over.join(" | ") });
  }
  window.scrollTo(0, 0);
  return out;
});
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
    ["Settings", "#/preferences", ".screen"],
    ["Downloads", "#/downloads", ".screen"],
    ["You", "#/you", ".you-lines .line"],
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

ui.run({ concurrency: 3 });
