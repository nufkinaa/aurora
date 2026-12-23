#!/usr/bin/env node
// THE WEBSITE IN USE, on a phone and on a tablet: a finger's flicks (through the browser's own
// compositor), sheets, typing, standing still, and a long walk about. The household is dataset.js's
// (EFF_SIZE=3tb: 2500 films, so the lists are long).
//
//   node tools/backend-perf/inuse.js [--on iphone,ipad] [--runs 3] [--scenes home,shelf,movies,deep,list,sheet,under,typing,reading,still] [--cpu 1] [--minutes 5] [--label x] [--why]
//   node tools/backend-perf/inuse.js --walk 60 [--on iphone]      rounds through the site: what stays in memory
//   --vary "no-stars: .sky b { display: none } | no-drift: .sky > * { animation: none !important }"   the same with each of these styles,
//                      in turns within every run (a busy machine is as busy for the one as for the other)
//                      ("name: js …" runs a line of code in the page instead)
//                      two versions of the site: run it in both worktrees, one after the other and back again
//   -> <EFF_RESULTS>/inuse[-label].json, and a table
//
// cpu      ms the page's main thread worked (its own CPU time: true on a busy machine too)
// js, style, layout, paint, gc: what of; longest: the longest task; long: how many over 50 ms by the clock
// decode   ms of pictures decoded, on every thread; main: of those on the main thread
// raster   ms the tile workers worked; gpu: the graphics process and the compositors
// far      how many px the page went; shown / missed: frames
"use strict";
const fs = require("fs");
const http = require("http");
const { chromium } = require("playwright-core");
const { start } = require("./instance");
const { median, round, saveJson, arg, sleep, table } = require("./lib");
const { middle } = require("./visit");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ON = {
  iphone: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE },
  ipad: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desk: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};
const RUNS = Number(arg("runs", 3)), CPU = Number(arg("cpu", 1)), WHY = !!arg("why");
const on = String(arg("on", "iphone,ipad")).split(",");
const VARY = [["", ""], ...String(arg("vary", "")).split("|").filter((v) => v.includes(":")).map((v) => [v.slice(0, v.indexOf(":")).trim(), v.slice(v.indexOf(":") + 1).trim()])];
const scenes = String(arg("scenes", "home,shelf,movies,deep,list,sheet,under,typing,reading,still")).split(",");

const CATS = "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,toplevel,cc,benchmark,blink,v8,disabled-by-default-v8.gc";
const traced = async (cdp, act) => {
  await cdp.send("Tracing.start", { transferMode: "ReturnAsStream", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: CATS.split(",") } });
  let failed = null;
  try { await act(); } catch (e) { failed = e; }
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  const { stream } = await done;
  const parts = [];
  for (;;) { const r = await cdp.send("IO.read", { handle: stream, size: 4 << 20 }); parts.push(r.base64Encoded ? Buffer.from(r.data, "base64").toString("utf8") : r.data); if (r.eof) break; }
  await cdp.send("IO.close", { handle: stream });
  if (failed) throw failed;
  return JSON.parse(parts.join("")).traceEvents;
};

// What the trace says.
const KIND = { Layout: "layout", UpdateLayoutTree: "style", Paint: "paint", PrePaint: "paint", Layerize: "paint", Commit: "paint", FunctionCall: "js", EvaluateScript: "js", "v8.compile": "js", FireAnimationFrame: "js", TimerFire: "js", EventDispatch: "js", RunMicrotasks: "js", "V8.GCScavenger": "gc", MinorGC: "gc", MajorGC: "gc", HitTest: "layout" };
const read = (ev) => {
  const names = new Map();
  for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
  const work = {};
  for (const e of ev) if (e.ph === "X" && e.name === "UpdateLayoutTree") work[`${e.pid}:${e.tid}`] = (work[`${e.pid}:${e.tid}`] || 0) + 1;
  const main = Object.entries(work).sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || [...names].find(([, n]) => n === "CrRendererMain")?.[0];
  const pid = main && main.split(":")[0];
  const out = { cpu: 0, js: 0, style: 0, layout: 0, paint: 0, gc: 0, longest: 0, long: 0, decode: 0, decodeMain: 0, raster: 0, gpu: 0, far: 0, cards: 0, shown: 0, missed: 0, layouts: 0, styles: 0 };
  const own = [], why = {};
  let big = null;
  for (const e of ev) {
    if (e.ph !== "X") continue;
    const at = `${e.pid}:${e.tid}`, thread = names.get(at) || "", ms = (e.tdur ?? e.dur ?? 0) / 1000;
    if (/^(Decode Image|ImageDecodeTask|Decode LazyPixelRef)$/.test(e.name)) { if (e.name !== "ImageDecodeTask") { out.decode += ms; if (at === main) out.decodeMain += ms; } }
    if (e.name === "ThreadControllerImpl::RunTask" || e.name === "RunTask") {
      if (at === main) { if (e.name === "ThreadControllerImpl::RunTask") { out.cpu += ms; const wall = (e.dur || 0) / 1000; if (ms > out.longest) { out.longest = ms; big = e; } if (wall > 50) out.long++; } }
      else if (/CrGpuMain|VizCompositor|^Compositor$/.test(thread) && e.name === "ThreadControllerImpl::RunTask") out.gpu += ms;
    }
    if (e.name === "RasterTask" || e.name === "RasterizerTaskImpl::RunOnWorkerThread") { if (e.pid === +pid && e.name === "RasterTask") out.raster += ms; }
    if (at === main && KIND[e.name]) own.push(e);
  }
  // self time by kind: what is inside another is taken off it
  own.sort((a, b) => a.ts - b.ts || (b.dur || 0) - (a.dur || 0));
  const stack = [];
  for (const e of own) {
    while (stack.length && stack[stack.length - 1].ts + (stack[stack.length - 1].dur || 0) <= e.ts) stack.pop();
    const ms = (e.tdur ?? e.dur ?? 0) / 1000;
    out[KIND[e.name]] += ms;
    if (stack.length) out[KIND[stack[stack.length - 1].name]] -= ms;
    stack.push(e);
    if (e.name === "Layout") out.layouts++;
    if (e.name === "UpdateLayoutTree") out.styles++;
    if (WHY) {
      const d = (e.args && (e.args.data || e.args.beginData)) || {}, f = (d.stackTrace && d.stackTrace[0]) || d;
      const forced = stack.length > 1 && /layout|style/.test(KIND[e.name]);
      const k = `${e.name}${forced ? " (asked by code)" : ""} ${d.type || ""} ${f.functionName || ""} ${String(f.url || "").split("/").pop().replace(/\?.*/, "")}:${f.lineNumber ?? ""}`;
      const w = (why[k] ||= { ms: 0, n: 0 }); w.ms += ms; w.n++;
    }
  }
  for (const e of ev) if (e.name === "PipelineReporter" && e.ph === "b") { const s = ((e.args && (e.args.frame_reporter || e.args.chrome_frame_reporter)) || {}).state; if (/PRESENTED/.test(s)) out.shown++; else if (/DROPPED/.test(s)) out.missed++; }
  if (WHY && big) out.big = own.filter((e) => e.ts >= big.ts && e.ts < big.ts + big.dur).map((e) => { const d = (e.args && (e.args.data || e.args.beginData)) || {}; return `${round((e.tdur || 0) / 1000, 1)} ${e.name} ${d.functionName || d.type || ""} ${String(d.url || "").split("/").pop().replace(/\?.*/, "")}:${d.lineNumber ?? ""}`; }).filter((l) => parseFloat(l) >= 1).slice(0, 14);
  if (WHY) out.why = Object.entries(why).sort((a, b) => b[1].ms - a[1].ms).slice(0, 25).map(([k, w]) => `${round(w.ms, 1)} ms ×${w.n}  ${k}`);
  return out;
};

// A finger's stroke, touch by touch (Chrome's ready-made touch gesture does not scroll a headless page).
const stroke = async (cdp, x, y, dx, dy, ms = 170) => {
  const n = Math.max(6, Math.round(ms / 14)), at = (i) => [{ x: Math.round(x + (dx * i) / n), y: Math.round(y + (dy * i) / n) }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  const t0 = Date.now();
  for (let i = 1; i <= n; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) }); const due = t0 + (ms * i) / n - Date.now(); if (due > 1) await sleep(due); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};
const flick = (cdp, vp, dy) => stroke(cdp, vp.width * 0.45, vp.height * (dy < 0 ? 0.82 : 0.2), 0, dy);
const sideways = (cdp, x, y, dx) => stroke(cdp, x, y, dx, 0);

const go = async (page, hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForSelector(sel, { timeout: 30000 }); await sleep(1800); };
// (where the page stands is asked between the strokes: a listener that asks would have the page laid out)
const down = async (b, n) => {
  const h = b.vp.height;
  let was = await b.page.evaluate(() => scrollY);
  for (const dy of [...Array(n).fill(-0.62), ...Array(Math.ceil(n / 3)).fill(0.55)]) {
    await flick(b.cdp, b.vp, Math.round(h * dy));
    await sleep(120);
    const y = await b.page.evaluate(() => scrollY);
    b.far = (b.far || 0) + Math.abs(y - was); was = y;
  }
};

const SCENES = {
  home: async (b) => { const { page } = b; await go(page, "#/", "#app .row .card"); return () => down(b, 9); },
  shelf: async ({ page, cdp, vp }) => { await go(page, "#/", "#app .row .card"); const b = await page.locator('#app .row[data-kind="shelf"]').first().boundingBox(); await page.evaluate((y) => scrollBy(0, y), b.y - vp.height * 0.4); await sleep(600); return async () => { for (let i = 0; i < 6; i++) { await sideways(cdp, Math.round(vp.width * 0.8), Math.round(vp.height * 0.5), -Math.round(vp.width * 0.7)); await sleep(120); } }; },
  movies: async (b) => { const { page } = b; await go(page, "#/movies", "#app .grid .card:not([aria-hidden])"); return () => down(b, 12); },
  // far down a long list, stopping to look: four times a stroke and a rest
  deep: async (b) => {
    const { page } = b;
    await go(page, "#/movies", "#app .grid .card:not([aria-hidden])");
    for (let i = 0; i < 14; i++) { await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await sleep(350); }
    await sleep(1500);
    b.cards = await page.evaluate(() => document.querySelectorAll("#app .card").length);
    return async () => { for (let i = 0; i < 4; i++) { await flick(b.cdp, b.vp, Math.round(b.vp.height * 0.55)); await sleep(1300); } };
  },
  list: async (b) => { const { page } = b; await go(page, "#/list", "#app .card"); return () => down(b, 6); },
  // three times: a card held until its sheet stands, and away again
  sheet: async ({ page, cdp, vp }) => {
    await go(page, "#/movies", "#app .grid .card:not([aria-hidden])");
    await page.evaluate(() => scrollTo(0, 0)); await sleep(500); // (the page comes back where it was left)
    const b = await page.locator("#app .grid .card").nth(4).boundingBox();
    const p = [{ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }];
    return async () => {
      for (let i = 0; i < 3; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: p });
        await page.waitForSelector(".menu, .modal", { timeout: 5000 });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await sleep(700);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".menu, .modal", { state: "detached", timeout: 5000 }).catch(() => {});
        await sleep(400);
      }
    };
  },
  typing: async ({ page, name }) => {
    await go(page, "#/search", "#app .find-body");
    const f = page.locator(name === "desk" ? "#find" : "#find-own, #find").locator("visible=true").first();
    return async () => { await f.focus(); await f.pressSequentially("the golden", { delay: 110 }); await sleep(900); };
  },
  // a sheet open, and nobody moves
  under: async ({ page, cdp, vp, name }) => {
    await go(page, "#/movies", "#app .grid .card:not([aria-hidden])");
    await page.evaluate(() => scrollTo(0, 0)); await sleep(500);
    await page.locator("#app .tune").click(); await page.waitForSelector(".menu, .modal"); await sleep(1500);
    return async () => { await sleep(6000); };
  },
  // Home, a moment after the last touch, and put down
  reading: async ({ page }) => { await go(page, "#/", "#app .row .card"); await page.mouse.move(150, 300); await sleep(1500); return () => sleep(8000); },
  still: async ({ page }) => { await go(page, "#/", "#app .row .card"); await sleep(17000); return () => sleep(8000); },
};

const main = async () => {
  const srv = await start({ loop: false, probe: "light", config: { scanIntervalMinutes: 1440 } });
  const mid = await middle(srv.port);
  const ways = VARY;
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-features=Translate,MediaRouter", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", ...String(arg("args", "")).split(" ").filter((a) => /^--/.test(a))] });
  const whole = await browser.newBrowserCDPSession();
  const chromeCpu = async () => Object.fromEntries(Object.entries((await whole.send("SystemInfo.getProcessInfo")).processInfo.reduce((m, p) => { m[p.type] = (m[p.type] || 0) + p.cpuTime * 1000; return m; }, {})));
  const seen = {}, all = {};
  try {
    await srv.waitWarm();
    await sleep(8000);
    const end = Number(arg("minutes")) ? Date.now() + Number(arg("minutes")) * 60e3 : Infinity;
    for (let run = 0; run < (arg("walk") ? 1 : RUNS); run++) for (const name of on) {
      const make = async ([, css] = ways[0]) => {
        const ctx = await browser.newContext({ ...ON[name], serviceWorkers: "block" });
        const url = `http://127.0.0.1:${mid.port}/`;
        await ctx.addCookies([{ name: "aurora_session", value: srv.session(0)["X-Session"], url }]);
        await ctx.addInitScript(([id, css]) => {
          try { localStorage.setItem("aurora-profile", id); localStorage.setItem("aurora-keep", JSON.stringify({ [id]: true })); localStorage.setItem("aurora-authmode", "closed"); localStorage.setItem("aurora-early", "open"); } catch {}
          if (css.startsWith("js ")) addEventListener("DOMContentLoaded", () => new Function(css.slice(3))());
          else if (css) addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = css; document.head.append(s); });
        }, [srv.profile(0), css]);
        const page = await ctx.newPage();
        page.on("pageerror", (e) => console.error("page error:", e.message));
        const cdp = await ctx.newCDPSession(page);
        await page.goto(url, { waitUntil: "commit", timeout: 90000 });
        await page.waitForSelector("#app .row .card", { timeout: 60000 });
        await sleep(3000);
        return { ctx, page, cdp, vp: ON[name].viewport, name };
      };
      if (arg("walk")) { await walk(await make(), Number(arg("walk")), all, name); continue; }
      for (const way of run % 2 ? [...ways].reverse() : ways) {
        if (Date.now() > end) break;
        let b = null;
        try { b = await make(way); } catch (e) { console.error(`[inuse] ${name}${way[0]}: ${String(e.message).split("\n")[0]}`); continue; }
        if (CPU > 1) await b.cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
        for (const s of scenes) {
          if (Date.now() > end) break;
          try {
            const act = await SCENES[s](b);
            const c0 = await chromeCpu();
            b.far = 0;
            const r = read(await traced(b.cdp, act));
            r.far = b.far; r.cards = await b.page.evaluate(() => document.querySelectorAll("#app .card").length);
            const c1 = await chromeCpu();
            if (s === "under") { await b.page.keyboard.press("Escape"); await sleep(400); }
            r.browser = Object.keys(c1).reduce((n, k) => n + c1[k] - (c0[k] || 0), 0); // (with the tracing's own share)
            const k = `${name} ${s}${way[0] ? ` · ${way[0]}` : ""}`;
            (all[k] ||= []).push(r);
            console.error(`[inuse] ${k}: ${round(r.cpu, 0)} ms main, ${round(r.gpu, 0)} ms graphics, ${round(r.browser, 0)} ms all of Chrome`);
            for (const [m, v] of Object.entries(r)) if (typeof v === "number") ((seen[k] ||= {})[m] ||= []).push(v);
          } catch (e) { console.error(`[inuse] ${name} ${s}: ${String(e.message).split("\n")[0]}`); }
        }
        await b.ctx.close();
      }
    }
  } finally { await browser.close(); mid.close(); await srv.stop(); }
  const rows = Object.entries(seen).sort((a, b) => a[0].localeCompare(b[0])).map(([what, o]) => ({ what, ...Object.fromEntries(Object.entries(o).map(([k, l]) => [k, round(median(l), 0)])) }));
  if (rows.length) console.log(table(rows, [["", "what"], ...Object.keys(rows[0]).filter((k) => k !== "what").map((k) => [k, k])]));
  if (WHY) for (const [k, l] of Object.entries(all)) console.log(`\n${k}\n  ${l[0].why.join("\n  ")}\n  -- the longest task:\n  ${(l[0].big || []).join("\n  ")}`);
  console.log(saveJson(`inuse${arg("label") ? `-${arg("label")}` : ""}.json`, { cpu: CPU, runs: RUNS, rows, all }));
};

// Round and round: Home, a title, back, Movies, a title, back, Search, My List. After every tenth
// round the rubbish is taken out and what is left is counted.
const walk = async (b, rounds, all, name) => {
  const { page, cdp, vp } = b;
  // (not waitForSelector: it hands back a handle, and a handle keeps the card, and so its whole screen, in memory)
  const seen = (sel) => page.waitForFunction((q) => !!document.querySelector(q), sel, { timeout: 30000 }).then((h) => h.dispose());
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");
  const count = async () => {
    await page.evaluate(() => { location.hash = "#/"; }); await seen("#app .row .card"); await sleep(400);
    await cdp.send("HeapProfiler.collectGarbage"); await sleep(300); await cdp.send("HeapProfiler.collectGarbage");
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    return { heapMb: round(m.JSHeapUsedSize / 1e6, 1), nodes: m.Nodes, listeners: m.JSEventListeners, docs: m.Documents, inPage: await page.evaluate(() => document.querySelectorAll("*").length) };
  };
  const rows = [{ round: 0, ...(await count()) }];
  for (let r = 1; r <= rounds; r++) {
    const quick = async (hash, sel, ms = 350) => { await page.evaluate((h) => { location.hash = h; }, hash); await seen(sel); await sleep(ms); };
    await quick("#/", "#app .row .card"); await flick(cdp, vp, -700); await flick(cdp, vp, -700);
    const cards = await page.evaluate(() => [...document.querySelectorAll("#app .row .card")].map((c) => c._item).filter((x) => x && x.type === "movie" && x.source !== "stream").map((x) => x.id));
    await quick(`#/movie/${cards[r % cards.length]}`, "#app .screen .hero-do .btn"); await flick(cdp, vp, -600);
    await page.goBack(); await seen("#app .row .card"); await sleep(250);
    await quick("#/movies", "#app .grid .card:not([aria-hidden])"); for (let i = 0; i < 4; i++) await flick(cdp, vp, -700);
    await quick("#/search", "#app .find-body"); await quick("#/list", "#app .card"); await quick("#/you", "#app .screen"); await quick("#/calendar", "#app .screen");
    if (r % 10 === 0) { rows.push({ round: r, ...(await count()) }); console.error(`[walk] ${name} ${JSON.stringify(rows.at(-1))}`); }
  }
  all[`${name} walk`] = rows;
  console.log(table(rows, Object.keys(rows[0]).map((k) => [k, k])));
  await b.ctx.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
