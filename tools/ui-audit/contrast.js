// Contrast of the words that stand straight on the moving sky (WCAG 1.4.3).
//
// Signs in as Claude QA on the house server (read-only), opens each screen and,
// for every selector, measures the text colour against the brightest backdrop
// under its letters over several frames (the sky moves, so the worst frame is
// what counts).
//
// How a backdrop is read without the words in the way:
//   1. a mask frame: everything blacked out except the target's own letters,
//      drawn white — that gives the pixels the letters cover;
//   2. N sky frames, `gap` ms apart, with ONLY the target's letters made
//      transparent: its text-shadow still paints (Chrome paints the shadow of
//      a transparent glyph), so the backdrop includes whatever shadow the
//      design gives the words — which is the point of a shadow;
//   3. for each frame the 99th-percentile luminance of the backdrop under the
//      letters (the brightest backdrop under them; the 99th, not the max: a
//      single star crossing one glyph is not what a reader sees).
//      The text colour (its alpha and the opacity of its ancestors folded in)
//      is laid over that pixel and the WCAG ratio printed.
//
// usage (from the worktree, with the worktree's own CSS/JS served over the
// live site — nothing on the server changes):
//   AUDIT_WT=C:/elia/aurora-ui-states AUDIT_JS=1 AUDIT_OVERRIDE=$(pwd -W)/tools/ui-audit/override-wt.js \
//     node tools/ui-audit/contrast.js desktop [route…] [--frames 5] [--gap 700] [--json out.json]
const fs = require("fs");
const path = require("path");
let chromium;
try { ({ chromium } = require(path.join(__dirname, "../../node_modules/playwright-core"))); }
catch { ({ chromium } = require("C:/elia/aurora/node_modules/playwright-core")); }

const BASE = process.env.AUDIT_BASE || "http://127.0.0.1:4000";
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const pw = () => /username claudeqa, password (\S+?)\)/.exec(fs.readFileSync("C:/elia/aurora/docs/agent-briefs/COMMON-RULES.md", "utf8"))[1];

// what stands directly on the sky, per screen ("large" = WCAG large text: the 3:1 bar)
const SUITES = [
  { route: "downloads", sel: [".browse-head h1", ".browse-head .count", ".dl-summary", ".dl-section > .row-title"] },
  { route: "saved", sel: [".browse-head h1", ".browse-head .count", ".saved-section > .row-title, .saved-head .row-title", ".empty-title, .dev-empty-title", ".empty-text, .dev-empty-text", ".dev-empty-room, .empty-hint"] },
  { route: "movies", sel: [".browse-head h1", ".browse-head .count"] },
  { route: "shows", sel: [".browse-head h1", ".browse-head .count"] },
  { route: "list", sel: [".browse-head h1", ".empty-title", ".empty-text, .empty"] },
  { route: "calendar", sel: [".browse-head h1", ".calg-month", ".calg-line"] },
  { route: "household", sel: [".browse-head h1", ".browse-head .count", ".empty-title", ".empty-text, .empty"] },
  { route: "", name: "home", scroll: 760, sel: [".greet-sub", ".row-title", ".row-title .row-sub"] },
  { route: "discover/movie/tt2543164", name: "movie", scroll: 520, sel: [".detail-cast .cast-label", ".detail-cast .cast-name"] },
];

const args = process.argv.slice(2);
const vp = VIEWPORTS[args[0]] ? args.shift() : "desktop";
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const FRAMES = +opt("--frames", 5);
const GAP = +opt("--gap", 700);
const JSON_OUT = opt("--json", null);
const RUNS = +opt("--runs", 1); // each run reloads the page: a new sky (its curtains are placed at random)
const DUMP = opt("--dump", null); // a folder: the mask and every frame of each screen, for a look by eye
const only = args.length ? new Set(args) : null;

const MASK_CSS = `
html.cx-mask, html.cx-mask body { background: #000 !important; }
html.cx-mask *, html.cx-mask *::before, html.cx-mask *::after {
  color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important;
  background: none !important; box-shadow: none !important; border-color: transparent !important;
  outline: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; filter: none !important;
  animation: none !important; transition: none !important; }
html.cx-mask canvas, html.cx-mask img, html.cx-mask svg, html.cx-mask video, html.cx-mask picture, html.cx-mask iframe { visibility: hidden !important; }
html.cx-mask [data-cx] { color: #fff !important; -webkit-text-fill-color: #fff !important; opacity: 1 !important; }
html.cx-mask [data-cx] * { color: transparent !important; -webkit-text-fill-color: transparent !important; }
html.cx-sky [data-cx] { color: transparent !important; -webkit-text-fill-color: transparent !important; transition: none !important; }
html.cx-sky [data-cx] { background-image: none !important; }
`;

// in the page: mark the targets, read their colours and boxes
const mark = (sels) => {
  document.querySelectorAll("[data-cx]").forEach((n) => n.removeAttribute("data-cx"));
  const out = [];
  const vis = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
  sels.forEach((sel, si) => {
    const nodes = [...document.querySelectorAll(sel)].filter(vis).slice(0, 3);
    nodes.forEach((n) => {
      const texts = [...n.childNodes].filter((c) => c.nodeType === 3 && c.textContent.trim());
      if (!texts.length) return;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const t of texts) {
        const rg = document.createRange(); rg.selectNodeContents(t);
        for (const r of rg.getClientRects()) { x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); }
      }
      if (x1 <= x0 || y0 > innerHeight || y1 < 0) return;
      const cs = getComputedStyle(n);
      let op = 1; for (let a = n; a && a.nodeType === 1; a = a.parentElement) op *= +getComputedStyle(a).opacity;
      const fill = cs.webkitTextFillColor && !/rgba\(0, 0, 0, 0\)/.test(cs.webkitTextFillColor) ? cs.webkitTextFillColor : cs.color;
      const id = out.length;
      n.setAttribute("data-cx", id);
      const px = parseFloat(cs.fontSize), w = +cs.fontWeight;
      out.push({
        id, sel, text: texts.map((t) => t.textContent.trim()).join(" ").slice(0, 46), color: fill, opacity: op,
        large: px >= 24 || (px >= 18.66 && w >= 700), size: px, weight: w, shadow: cs.textShadow,
        box: [Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(innerWidth, x1 + 2), Math.min(innerHeight, y1 + 2)],
      });
    });
  });
  return out;
};

// in a blank page: decode the frames and measure
const analyse = async ({ mask, frames, targets, dpr }) => {
  const load = (b64) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = "data:image/png;base64," + b64; });
  const pix = async (b64) => { const im = await load(b64); const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d"); g.drawImage(im, 0, 0); return { w: im.width, d: g.getImageData(0, 0, im.width, im.height).data }; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const parse = (s) => { const m = s.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const M = await pix(mask);
  const F = await Promise.all(frames.map(pix));
  return targets.map((t) => {
    const [x0, y0, x1, y1] = t.box.map((v) => Math.round(v * dpr));
    // the pixels the letters cover (their solid part: the anti-aliased rim
    // is half sky, half letter)
    const on = new Set();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (x >= M.w || (y * M.w + x) * 4 >= M.d.length) continue;
      if (M.d[(y * M.w + x) * 4] > 128) on.add(y * M.w + x);
    }
    const fg = parse(t.color); fg.a *= t.opacity;
    if (!on.size) return { ...t, worst: null, note: "no letters found" };
    let worst = Infinity, worstBg = null;
    const perFrame = F.map((f) => {
      const ls = [];
      for (const p of on) { const i = p * 4; ls.push([L(f.d[i], f.d[i + 1], f.d[i + 2]), p]); }
      ls.sort((a, b) => a[0] - b[0]);
      const [, p] = ls[Math.min(ls.length - 1, Math.floor(ls.length * 0.99))];
      const i = p * 4, br = f.d[i], bg = f.d[i + 1], bb = f.d[i + 2];
      const tr = fg.r * fg.a + br * (1 - fg.a), tg = fg.g * fg.a + bg * (1 - fg.a), tb = fg.b * fg.a + bb * (1 - fg.a);
      const c = ratio(L(tr, tg, tb), L(br, bg, bb));
      if (c < worst) { worst = c; worstBg = `rgb(${br},${bg},${bb})`; }
      return Math.round(c * 100) / 100;
    });
    return { ...t, perFrame, worst: Math.round(worst * 100) / 100, worstBg, px: on.size };
  });
};

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio"] });
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: VIEWPORTS[vp], deviceScaleFactor: vp === "phone" ? 2 : 1, isMobile: vp === "phone", hasTouch: vp === "phone" });
  await ctx.addInitScript(() => { try { localStorage.setItem("aurora-kbd-hint", "1"); localStorage.setItem("aurora-nav-hinted", "1"); } catch {} });
  const page = await ctx.newPage();
  if (process.env.AUDIT_OVERRIDE) await require(process.env.AUDIT_OVERRIDE)(page);
  await page.goto(BASE + "/"); await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Claude QA" }).first().click(); await page.waitForTimeout(900);
  await page.locator("input[type=password]").first().fill(pw());
  await page.getByRole("button", { name: "Unlock" }).click(); await page.waitForTimeout(5500);
  const lab = await ctx.newPage();
  await lab.goto("about:blank");
  const rows = [];
  for (let run = 0; run < RUNS; run++) {
  if (run) { await page.reload(); await page.waitForTimeout(4000); }
  for (const s of SUITES) {
    const name = s.name || s.route;
    if (only && !only.has(name)) continue;
    await page.goto(`${BASE}/#/${s.route}`); await page.waitForTimeout(4000);
    if (s.scroll) { await page.evaluate((y) => scrollTo(0, y), s.scroll); await page.waitForTimeout(900); }
    await page.mouse.move(2, VIEWPORTS[vp].height - 2);
    await page.addStyleTag({ content: MASK_CSS });
    const targets = await page.evaluate(mark, s.sel);
    if (!targets.length) { rows.push({ screen: name, sel: "(nothing matched)", worst: null }); continue; }
    // the sky first (only the targets' letters turn clear, at once), the mask
    // last: the mask switches half the page's paint off, and what it switched
    // off would ease back in under the next frames
    await page.evaluate(() => document.documentElement.classList.add("cx-sky"));
    const frames = [];
    for (let i = 0; i < FRAMES; i++) { await page.waitForTimeout(i ? GAP : 150); frames.push((await page.screenshot({ type: "png" })).toString("base64")); }
    await page.evaluate(() => { document.documentElement.classList.remove("cx-sky"); document.documentElement.classList.add("cx-mask"); });
    await page.waitForTimeout(120);
    const mask = (await page.screenshot({ type: "png" })).toString("base64");
    await page.evaluate(() => document.documentElement.classList.remove("cx-mask"));
    if (DUMP) {
      fs.mkdirSync(DUMP, { recursive: true });
      fs.writeFileSync(path.join(DUMP, `${name.replace(/\W+/g, "_")}-r${run}-mask.png`), Buffer.from(mask, "base64"));
      frames.forEach((f, i) => fs.writeFileSync(path.join(DUMP, `${name.replace(/\W+/g, "_")}-r${run}-f${i}.png`), Buffer.from(f, "base64")));
    }
    const res = await lab.evaluate(analyse, { mask, frames, targets, dpr: vp === "phone" ? 2 : 1 });
    for (const r of res) {
      const prev = rows.find((x) => x.screen === name && x.sel === r.sel && x.text === r.text);
      if (!prev) rows.push({ screen: name, ...r });
      else if (r.worst != null && (prev.worst == null || r.worst < prev.worst)) Object.assign(prev, r, { perFrame: [...prev.perFrame, ...r.perFrame] });
      else if (r.perFrame) prev.perFrame.push(...r.perFrame);
    }
  }
  }
  await browser.close();
  const median = (a) => { if (!a || !a.length) return "-"; const b = [...a].sort((x, y) => x - y); return b[b.length >> 1].toFixed(2); };
  const pad = (s, n) => String(s).padEnd(n).slice(0, n);
  console.log(`${pad("screen", 10)} ${pad("selector", 34)} ${pad("text", 30)} ${pad("size", 9)} ${pad("need", 5)} worst  `);
  for (const r of rows) {
    const need = r.large ? 3 : 4.5;
    const flag = r.worst == null ? "" : r.worst >= need ? "ok" : "LOW";
    console.log(`${pad(r.screen, 10)} ${pad(r.sel, 34)} ${pad(r.text || "", 30)} ${pad(r.size ? `${Math.round(r.size)}/${r.weight}` : "", 9)} ${pad(need, 5)} ${pad(r.worst == null ? "-" : r.worst.toFixed(2), 6)} ${pad(flag, 4)} (${(r.perFrame || []).length} frames, median ${median(r.perFrame)})`);
  }
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(rows, null, 1));
})().catch((e) => { console.error("contrast failed:", e.message); process.exit(1); });
