#!/usr/bin/env node
// THE WEBSITE AS A PERSON FEELS IT, in this machine's own Chrome against a
// private instance (instance.js) with the big made-up household.
//
//   node tools/backend-perf/pages.js [--mbit 12] [--delay 80] [--cpu 4] [--runs 3] [--desktop] [--label before]
//   EFF_SIZE=3tb node tools/backend-perf/pages.js      # with 10,000 files
//   -> <EFF_RESULTS>/pages[-label].json, and a table
//
// start   the address typed, signed in: first words, Home's first row, what
//         blocked the page. "cold": an empty browser; "again": the next visit
// pages   Movies, Shows, My List, Calendar from Home, first and second time:
//         how long until its cards stand there, the longest block
// scroll  Movies pushed up for six seconds: frames, and how many came late
// search  from the last key to the results
//
// Another version: run that version's own copy of this file, on the same quiet
// machine in the same hour. Single runs differ by 10-20 %.
"use strict";
const { chromium } = require("playwright-core");
const { start } = require("./instance");
const { median, round, saveJson, arg, sleep, table } = require("./lib");

const MBIT = Number(arg("mbit", 12)), DELAY = Number(arg("delay", 80)), CPU = Number(arg("cpu", 4)), RUNS = Number(arg("runs", 3));
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

// (these run in the page)
const started = () => new Promise((done) => {
  const out = {};
  const look = () => {
    if (!document.querySelector("#app .row .card")) return void setTimeout(look, 16);
    out.home = performance.now();
    setTimeout(() => {
      out.words = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime;
      out.blocked = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) out.blocked += e.duration; }).observe({ type: "longtask", buffered: true });
      setTimeout(() => done(out), 300);
    }, 3000);
  };
  look();
});
const opened = ([hash, sel]) => new Promise((done) => {
  const t = performance.now();
  let block = 0;
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) block = Math.max(block, e.duration); });
  po.observe({ type: "longtask" });
  location.hash = hash;
  const look = () => {
    const there = document.querySelectorAll(sel).length > 5;
    if (!there && performance.now() - t < 15000) return void requestAnimationFrame(look);
    const cards = there ? performance.now() - t : null;
    setTimeout(() => { po.disconnect(); done({ cards, block }); }, 1200);
  };
  requestAnimationFrame(look); // (the page being left has cards too)
});
const scrolled = () => new Promise((done) => {
  const gaps = [];
  const t0 = performance.now();
  let last = t0;
  const go = (now) => {
    gaps.push(now - last);
    scrollBy(0, Math.min(150, now - last));
    last = now;
    if (now - t0 < 6000) requestAnimationFrame(go); else done({ frames: gaps.length, late: gaps.filter((g) => g > 34).length, worst: Math.max(...gaps) });
  };
  requestAnimationFrame(go);
});

const main = async () => {
  const srv = await start({ loop: false, probe: "light", config: { scanIntervalMinutes: 1440 } });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const seen = {}; // what -> { number -> [values] }
  const note = (what, o) => { const at = (seen[what] ||= {}); for (const [k, v] of Object.entries(o)) (at[k] ||= []).push(v); };
  try {
    await srv.waitWarm();
    await sleep(15000); // (what the server still does after its start is not measured)
    const profile = srv.profile(0);
    const session = srv.session(0)["X-Session"];
    for (let run = 0; run < RUNS; run++) {
      const ctx = await browser.newContext({ serviceWorkers: "block", ...(arg("desktop") ? DESK : PHONE) });
      await ctx.addCookies([{ name: "aurora_session", value: session, url: srv.url }]);
      await ctx.addInitScript((id) => {
        if (localStorage.getItem("aurora-profile")) return;
        localStorage.setItem("aurora-profile", id);
        localStorage.setItem("aurora-keep", JSON.stringify({ [id]: true }));
      }, profile);
      const page = await ctx.newPage();
      page.on("pageerror", (e) => console.error("page error:", e.message));
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: DELAY, downloadThroughput: MBIT * 125000, uploadThroughput: MBIT * 31250 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
      for (const visit of ["cold", "again"]) {
        await page.goto(`${srv.url}/`, { waitUntil: "commit" });
        note(`start, ${visit}`, await page.evaluate(started));
      }
      for (const [name, hash, sel] of [["Movies", "#/movies", "#app .grid .card"], ["Shows", "#/shows", "#app .grid .card"], ["My List", "#/list", "#app .card"], ["Calendar", "#/calendar", "#app .cal *"]]) {
        for (const time of ["first", "again"]) {
          await page.evaluate(() => { location.hash = "#/"; });
          await page.waitForSelector("#app .row .card");
          await sleep(1500);
          note(`${name}, ${time}`, await page.evaluate(opened, [hash, sel]));
        }
        if (name === "Movies") note("Movies, scrolling", await page.evaluate(scrolled));
      }
      await page.evaluate(() => { location.hash = "#/search"; });
      await page.focus("#find");
      await page.keyboard.type("the ga", { delay: 120 });
      const t = Date.now();
      await page.waitForFunction(() => document.querySelectorAll("#app .card, #app .hit").length > 2);
      note("Search, after the last key", { cards: Date.now() - t });
      await cdp.send("Performance.enable");
      const heap = (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize").value;
      note("Memory", { heapMb: heap / 1e6 });
      await ctx.close();
      console.error(`[pages] run ${run + 1} of ${RUNS}`);
    }
  } finally { await browser.close(); await srv.stop(); }
  const rows = Object.entries(seen).map(([what, o]) => ({ what, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(median(v), 0)])) }));
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== "what");
  console.log(table(rows, [["", "what"], ...keys.map((k) => [k, k])]));
  console.log(saveJson(`pages${arg("label") ? `-${arg("label")}` : ""}.json`, { mbit: MBIT, delay: DELAY, cpu: CPU, runs: RUNS, rows }));
};
main().catch((e) => { console.error(e); process.exit(1); });
