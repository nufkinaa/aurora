#!/usr/bin/env node
// Aurora Wrapped's rig: the story on a private instance with a seeded year
// (test/ui/support/wrapped-seed.js), driven in the Chrome on this machine.
// Pictures, frame strips, a recording, and the frame-rate measurement the
// design note quotes (docs/play/wrapped.md, Performance).
//
//   node tools/play-demo/wrapped-rig.js perf  [out.json]
//       the whole story playing by itself at 390×844 under CPU ×4: for every
//       chapter the frame intervals (p50 / p95 / worst) and the dropped
//       frames (an interval of n frames counts n−1), and the totals
//   node tools/play-demo/wrapped-rig.js shots <dir> <prefix>
//       every chapter near its end, phone (390×844) and desktop (1440×900),
//       plus All the numbers and the share card (JPEG: the sky is a heavy PNG)
//   node tools/play-demo/wrapped-rig.js strip <dir> <prefix> [chapter,chapter…]
//       each chapter as a strip of frames (every 450 ms), phone size
//   node tools/play-demo/wrapped-rig.js video <dir> <prefix>
//       the story playing by itself, recorded (webm), phone and desktop
//   WRAPPED_RIG_WHO=rich|kids|tiny|first  whose year (default rich: Maya,
//       third of the household; first: Omer, the top of it)
//
// Nothing of the owner's is touched: scripts/ui-test-server.js start().
"use strict";

const fs = require("fs");
const path = require("path");
const { start } = require("../../scripts/ui-test-server");
const { launchBrowser, makeApi, signIn } = require("../../test/ui/helpers");
const ws = require("../../test/ui/support/wrapped-seed");

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const [mode = "perf", a1, a2, a3] = process.argv.slice(2);
const WHO = process.env.WRAPPED_RIG_WHO || "rich";

// the household: hours per name (the rank's field) — only read by a seed that knows `field`
const FIELD = { Omer: 0, Dana: 150, Noor: 130, Avi: 90, Tal: 61, Shir: 33, Ben: 12, Gil: 4, Yael: 0.5 };

const svgToPng = async (browser, svgs) => {
  const page = await browser.newPage();
  const out = {};
  for (const [id, svg] of Object.entries(svgs)) {
    const b64 = await page.evaluate(async (text) => {
      const img = new Image();
      img.src = text.startsWith("data:") ? text : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 400; c.height = 600;
      c.getContext("2d").drawImage(img, 0, 0, 400, 600);
      return c.toDataURL("image/png").split(",")[1];
    }, svg);
    out[id] = Buffer.from(b64, "base64");
  }
  await page.close();
  return out;
};

const nowChapter = () => {
  const all = [...document.querySelectorAll(".play-story .play-chapter:not(.is-leaving)")];
  const c = all[all.length - 1];
  return c ? c.className.match(/play-chapter--(\w+)/)[1] : null;
};
const chapterMs = () => {
  const s = document.querySelector(".play-seg.is-now");
  return s ? { ms: parseFloat(s.style.getPropertyValue("--ms")) || 6000, hold: s.classList.contains("is-hold") } : null;
};

const main = async () => {
  const browser = await launchBrowser();
  let pngs = {};
  try { pngs = await svgToPng(browser, ws.posterSvgs()); } catch (e) { console.warn("no posters:", e.message); }
  const names = { rich: "Maya", tiny: "Tom", kids: "Kiddo", huge: "Omer" };
  const srv = await start({ seed: ws.seed(names, { pngs, field: FIELD }) });
  srv.api = makeApi(srv);
  const profiles = {};
  profiles.rich = await srv.api.createProfile("Maya", { open: true });
  profiles.tiny = await srv.api.createProfile("Tom", { open: true });
  profiles.kids = await srv.api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  profiles.first = await srv.api.createProfile("Omer", { open: true });
  for (const n of Object.keys(FIELD)) if (n !== "Omer") await srv.api.createProfile(n, { open: true });
  const me = profiles[WHO] || profiles.rich;

  const open = async (viewport, { video = null, reduced = false } = {}) => {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 600 ? 2 : 1, hasTouch: viewport.width < 600, isMobile: viewport.width < 600, reducedMotion: reduced ? "reduce" : "no-preference", ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) });
    const page = await ctx.newPage();
    await signIn(page, srv, me);
    return { ctx, page };
  };
  const toStory = async (page) => {
    await page.goto(`${srv.url}/#/wrapped`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".play-story .play-chapter--opening", { timeout: 45000 });
  };
  const nextChapter = async (page, was) => {
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction((w) => {
      const all = [...document.querySelectorAll(".play-story .play-chapter:not(.is-leaving)")];
      return all.length && !all[all.length - 1].classList.contains(`play-chapter--${w}`);
    }, was, { timeout: 5000 }).catch(() => {});
  };

  try {
    if (mode === "perf") {
      const { ctx, page } = await open(PHONE);
      // warm: the module graph and the stylesheet, once
      await toStory(page);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await page.evaluate(() => {
        window.__f = [];
        let last = performance.now();
        const now = () => {
          const all = [...document.querySelectorAll(".play-story .play-chapter:not(.is-leaving)")];
          const c = all[all.length - 1];
          return c ? c.className.match(/play-chapter--(\w+)/)[1] : null;
        };
        const tick = (t) => { window.__f.push([now(), t - last, t]); last = t; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await page.click("[data-ui='wrapped.story']");
      await page.waitForSelector(".play-story .play-chapter--opening");
      await page.evaluate(() => { window.__f.length = 0; });
      await page.waitForSelector(".play-story .play-chapter--finale", { timeout: 240000 });
      await page.waitForTimeout(3500);
      const frames = await page.evaluate(() => window.__f);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const by = new Map();
      const t0 = new Map();
      const longs = [];
      for (const [id, dt, t] of frames) { if (!id) continue; if (!by.has(id)) { by.set(id, []); t0.set(id, t - dt); } by.get(id).push(dt); if (dt > 50) longs.push(`${id}@${Math.round(t - dt - t0.get(id))}ms:${Math.round(dt)}`); }
      console.log("long frames (chapter@when:how long):", longs.join("  "));
      const q = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
      const rows = [];
      let dropped = 0, total = 0, long50 = 0;
      for (const [id, arr] of by) {
        const d = arr.reduce((n, dt) => n + Math.max(0, Math.round(dt / 16.667) - 1), 0);
        const l = arr.filter((dt) => dt > 50).length;
        dropped += d; total += arr.length + d; long50 += l;
        rows.push({ chapter: id, frames: arr.length, p50: +q(arr, 0.5).toFixed(1), p95: +q(arr, 0.95).toFixed(1), worst: +Math.max(...arr).toFixed(1), dropped: d, over50ms: l, droppedPct: +((100 * d) / (arr.length + d)).toFixed(1) });
      }
      const result = { viewport: PHONE, cpu: 4, who: WHO, rows, longs, total: { frames: total - dropped, dropped, droppedPct: +((100 * dropped) / total).toFixed(1), over50ms: long50 } };
      console.table(rows);
      console.log(JSON.stringify(result.total));
      if (a1) fs.writeFileSync(a1, JSON.stringify(result, null, 1));
      await ctx.close();
    } else if (mode === "shots") {
      const dir = a1, prefix = a2 || "after";
      fs.mkdirSync(dir, { recursive: true });
      for (const vp of [PHONE, DESKTOP]) {
        const { ctx, page } = await open(vp);
        await toStory(page);
        for (let i = 0; i < 20; i++) {
          const id = await page.evaluate(nowChapter);
          const t = await page.evaluate(chapterMs);
          await page.waitForTimeout(t.hold ? 3500 : Math.max(1500, t.ms - 1100));
          if (!t.hold) { await page.keyboard.press(" "); await page.waitForTimeout(120); } // (held still for the picture; the next press plays on)
          await page.screenshot({ path: path.join(dir, `${prefix}-${vp.width}-${String(i).padStart(2, "0")}-${id}.jpg`), type: "jpeg", quality: 85 });
          if (id === "finale") break;
          await nextChapter(page, id);
        }
        await page.keyboard.press("Escape");
        await page.waitForSelector(".wr-page");
        await page.waitForTimeout(900);
        await page.screenshot({ path: path.join(dir, `${prefix}-${vp.width}-all-the-numbers.jpg`), type: "jpeg", quality: 85, fullPage: true });
        if (vp === DESKTOP) {
          const data = await page.evaluate(async () => {
            const btn = document.querySelector("[data-ui='wrapped.story']");
            btn.click();
            await new Promise((r) => setTimeout(r, 600));
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
            for (let k = 0; k < 100; k++) { const c = document.querySelector(".wr-share-canvas"); if (c) return c.toDataURL("image/jpeg", 0.88).split(",")[1]; await new Promise((r) => setTimeout(r, 200)); }
            return null;
          });
          if (data) fs.writeFileSync(path.join(dir, `${prefix}-share-card-${WHO}.jpg`), Buffer.from(data, "base64"));
        }
        await ctx.close();
      }
      // reduced motion: a still chapter
      const { ctx, page } = await open(PHONE, { reduced: true });
      await page.goto(`${srv.url}/#/wrapped`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".wr-page", { timeout: 45000 });
      await page.click("[data-ui='wrapped.story']");
      await page.waitForSelector(".play-story.is-still");
      for (let i = 0; i < 20; i++) {
        const id = await page.evaluate(nowChapter);
        await page.waitForTimeout(400);
        if (["opening", "hours", "rank", "awards", "card"].includes(id)) await page.screenshot({ path: path.join(dir, `${prefix}-390-still-${id}.jpg`), type: "jpeg", quality: 85 });
        if (id === "finale") break;
        await nextChapter(page, id);
      }
      await ctx.close();
    } else if (mode === "strip") {
      const dir = a1, prefix = a2 || "after";
      const want = a3 ? a3.split(",") : null;
      fs.mkdirSync(dir, { recursive: true });
      const { ctx, page } = await open(PHONE);
      await toStory(page);
      const sheet = await browser.newPage({ viewport: { width: 1600, height: 720 } });
      for (let i = 0; i < 20; i++) {
        const id = await page.evaluate(nowChapter);
        if (!want || want.includes(id)) {
          // from its start
          if (i > 0) { await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(500); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(60); }
          const t = await page.evaluate(chapterMs);
          const n = Math.min(10, Math.max(4, Math.floor(((t.hold ? 3000 : t.ms) - 300) / 450)));
          const step = Math.floor(((t.hold ? 3000 : t.ms) - 1300) / n);
          const shots = [];
          for (let k = 0; k < n; k++) {
            const t0 = Date.now();
            shots.push((await page.screenshot({ type: "jpeg", quality: 80 })).toString("base64"));
            await page.waitForTimeout(Math.max(0, step - (Date.now() - t0)));
          }
          await sheet.setContent(`<body style="margin:0;background:#05060f;display:flex;gap:6px;padding:6px">${shots.map((s) => `<img src="data:image/jpeg;base64,${s}" style="height:708px">`).join("")}</body>`);
          await sheet.setViewportSize({ width: Math.round(shots.length * (708 * 390 / 844 + 6) + 6), height: 720 });
          await sheet.screenshot({ path: path.join(dir, `${prefix}-strip-${String(i).padStart(2, "0")}-${id}.jpg`), type: "jpeg", quality: 82 });
        }
        if (id === "finale") break;
        if ((await page.evaluate(nowChapter)) === id) await nextChapter(page, id); // (it may have moved on by itself meanwhile)
      }
      await ctx.close();
    } else if (mode === "video") {
      const dir = a1, prefix = a2 || "after";
      fs.mkdirSync(dir, { recursive: true });
      for (const vp of [PHONE, DESKTOP]) {
        const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "wr-video-"));
        const { ctx, page } = await open(vp, { video: tmp });
        await toStory(page);
        await page.waitForSelector(".play-story .play-chapter--finale", { timeout: 240000 });
        await page.waitForTimeout(4000);
        const v = page.video();
        await ctx.close();
        fs.copyFileSync(await v.path(), path.join(dir, `${prefix}-${vp.width === 390 ? "phone-390" : "desktop-1440"}.webm`));
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    } else {
      console.error("perf | shots <dir> <prefix> | strip <dir> <prefix> [chapters] | video <dir> <prefix>");
    }
  } finally {
    await browser.close().catch(() => {});
    await srv.stop();
  }
};

main().catch((e) => { console.error(e); process.exit(1); });
