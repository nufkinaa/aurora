// What a page costs at rest (the sky never stands still, so every backdrop
// filter is worked out again each frame): processor time used by the
// browser's GPU process and the page's own process over some seconds, the
// live stylesheets against a working copy's, in turn, a browser of its own
// each time.
//   node cost.js <desktop|phone> <route-without-#/> [runs=3] [seconds=10] [scrollY=0]
// AUDIT_WT=C:/elia/<worktree> names the working copy (default aurora-btn).
const fs = require("fs"), path = require("path");
const { chromium } = require("C:/elia/aurora/node_modules/playwright-core");
const BASE = "http://127.0.0.1:4000";
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const [, , vp = "desktop", route = "movies", runsArg = "3", secsArg = "10", scrollArg = "0"] = process.argv;
const pw = () => /username claudeqa, password (\S+?)\)/.exec(fs.readFileSync("C:/elia/aurora/docs/agent-briefs/COMMON-RULES.md", "utf8"))[1];
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const one = async (side) => {
  // (headed-like GPU path where the machine has one; headless falls back to software)
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio", "--enable-gpu", "--use-angle=default"] });
  try {
    const ctx = await browser.newContext({ serviceWorkers: "block", viewport: VIEWPORTS[vp], deviceScaleFactor: vp === "phone" ? 2 : 1, isMobile: vp === "phone", hasTouch: vp === "phone" });
    await ctx.addInitScript(() => { try { localStorage.setItem("aurora-kbd-hint", "1"); localStorage.setItem("aurora-nav-hinted", "1"); } catch {} });
    const page = await ctx.newPage();
    if (side === "after") await require(path.join(__dirname, "override-wt.js"))(page);
    await page.goto(BASE + "/"); await page.waitForTimeout(2500);
    await page.getByRole("button", { name: "Claude QA" }).first().click(); await page.waitForTimeout(900);
    await page.locator("input[type=password]").first().fill(pw());
    await page.getByRole("button", { name: "Unlock" }).click(); await page.waitForTimeout(5000);
    await page.goto(`${BASE}/#/${route}`); await page.waitForTimeout(5000);
    if (+scrollArg) { await page.evaluate((y) => scrollTo(0, y), +scrollArg); await page.waitForTimeout(1200); }
    await page.mouse.move(3, 3);
    const blurred = await page.evaluate(() => [...document.querySelectorAll("#app *, #nav *, #nav")].filter((e) => { const c = getComputedStyle(e); const r = e.getBoundingClientRect(); return (c.backdropFilter && c.backdropFilter !== "none") && r.width > 0 && r.bottom > 0 && r.top < innerHeight; }).length);
    const cdp = await browser.newBrowserCDPSession();
    const cpu = async () => { const { processInfo } = await cdp.send("SystemInfo.getProcessInfo"); const t = { gpu: 0, renderer: 0 }; for (const p of processInfo) if (p.type in t) t[p.type] += p.cpuTime; return t; };
    const frames = () => page.evaluate((ms) => new Promise((res) => { let n = 0, long = 0, last = performance.now(); const t0 = last; const tick = (t) => { n++; if (t - last > 34) long++; last = t; if (t - t0 < ms) requestAnimationFrame(tick); else res({ n, long }); }; requestAnimationFrame(tick); }), +secsArg * 1000);
    const a = await cpu(); const f = await frames(); const b = await cpu();
    return { gpu: b.gpu - a.gpu, renderer: b.renderer - a.renderer, frames: f.n, long: f.long, blurred };
  } finally { await browser.close(); }
};

(async () => {
  const res = { before: [], after: [] };
  for (let r = 0; r < +runsArg; r++) for (const side of r % 2 ? ["after", "before"] : ["before", "after"]) res[side].push(await one(side));
  for (const side of ["before", "after"]) {
    const a = res[side];
    console.log(`${vp} #/${route}${+scrollArg ? " @" + scrollArg : ""} ${side.padEnd(6)} blurred in view ${a[0].blurred} · gpu ${med(a.map((x) => x.gpu)).toFixed(2)} s · page ${med(a.map((x) => x.renderer)).toFixed(2)} s · frames ${med(a.map((x) => x.frames))} (over 34 ms: ${med(a.map((x) => x.long))}) in ${secsArg} s   [gpu runs ${a.map((x) => x.gpu.toFixed(2)).join(" ")}]`);
  }
})().catch((e) => { console.error("cost failed:", e.message); process.exit(1); });
