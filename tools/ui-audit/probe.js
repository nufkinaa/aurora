// Signs in as Claude QA, opens a route and evaluates a snippet. usage: node probe.js desktop|phone "#/route" "js expression" [waitMs]
const fs = require("fs");
const { chromium } = require("C:/elia/aurora/node_modules/playwright-core");
const BASE = process.env.AUDIT_BASE || "http://127.0.0.1:4000";
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const [, , vp, hash, expr, wait] = process.argv;
const pw = () => /username claudeqa, password (\S+?)\)/.exec(fs.readFileSync("C:/elia/aurora/docs/agent-briefs/COMMON-RULES.md", "utf8"))[1];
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
  await page.goto(`${BASE}/#/${hash}`); await page.waitForTimeout(+wait || 3000);
  const out = await page.evaluate(expr);
  console.log(typeof out === "string" ? out : JSON.stringify(out, null, 1));
  if (process.env.PROBE_SHOT) await page.screenshot({ path: process.env.PROBE_SHOT, type: "jpeg", quality: 80 });
  await browser.close();
})().catch((e) => { console.error("probe failed:", e.message); process.exit(1); });
