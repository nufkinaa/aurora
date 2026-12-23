#!/usr/bin/env node
// OPENING THE WEBSITE, as a person's browser does it: HTTPS and HTTP/2 in front
// (tools/ttff/h2-front.js), a shaped line with real connects and slow start
// (tools/throttle-proxy.js), a browser started anew for every visit, its service
// worker and its caches on. The household is dataset.js's.
//
//   node tools/backend-perf/visit.js [--runs 5] [--only phone-good,desk-thin] [--visits cold,again,deploy] [--pages] [--label before] [--shots <folder>]
//   -> <EFF_RESULTS>/visit[-label].json, and a table
//
// cold     a browser that kept nothing but who is in (its caches were emptied)
// again    the next visit, a moment later
// deploy   the next visit after an update (a third of the modules and the styles changed)
//
// ms from the address being opened:
//   paint   anything at all           home   Home stands: its first screen's words and the first cards
//   hero    the big picture is in     pics   every picture on the screen is in
//   rest    the line went quiet (whatever was still loaded behind the screen)
// blocked: long tasks up to `pics`; kb / reqs: over the line up to `pics`, and in all
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright-core");
const { start } = require("./instance");
const { median, round, saveJson, arg, sleep, table, which, WORK } = require("./lib");
const front = require("../ttff/h2-front");
const throttle = require("../throttle-proxy");

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const GOOD = { down: 50000, up: 20000, latency: 15 }, THIN = { down: 3000, up: 1000, latency: 50 }, POOR = { down: 800, up: 400, latency: 100 }, FAR = { down: 50000, up: 20000, latency: 125 };
const CASES = {
  "phone-good": { screen: PHONE, cpu: 4, line: GOOD }, "phone-thin": { screen: PHONE, cpu: 4, line: THIN }, "phone-800k": { screen: PHONE, cpu: 4, line: POOR },
  "desk-good": { screen: DESK, cpu: 1, line: GOOD }, "desk-thin": { screen: DESK, cpu: 1, line: THIN },
  "phone-far": { screen: PHONE, cpu: 4, line: FAR }, "desk-far": { screen: DESK, cpu: 1, line: FAR }, // (another continent)
};
const RUNS = Number(arg("runs", 5));
const only = String(arg("only", Object.keys(CASES).join(","))).split(",");
const visits = String(arg("visits", "cold,again,deploy")).split(",");
const SHOTS = arg("shots", "");

// Pictures from outside (backdrops, drawn names): this machine asks nobody, so stand-ins of the usual weight.
const stand = (() => {
  const dir = path.join(WORK, "visit-pictures");
  const make = (file, args) => { const f = path.join(dir, file); if (!fs.existsSync(f)) { fs.mkdirSync(dir, { recursive: true }); execFileSync(which("ffmpeg"), ["-hide_banner", "-loglevel", "error", "-y", ...args, f]); } return fs.readFileSync(f); };
  const wide = (w) => make(`wide-${w}.webp`, ["-f", "lavfi", "-i", `mandelbrot=size=${w}x${Math.round((w * 9) / 16 / 2) * 2}:rate=1:start_scale=0.02:end_scale=0.01`, "-vf", "noise=alls=6:allf=t", "-frames:v", "1", "-c:v", "libwebp", "-quality", "70"]);
  const name = () => make("name.png", ["-f", "lavfi", "-i", "testsrc2=size=440x130:rate=1", "-vf", "format=rgba,colorkey=0x000000:0.4:0.2", "-frames:v", "1"]);
  return (url) => {
    const u = decodeURIComponent((/[?&]u=([^&]*)/.exec(url) || [])[1] || "");
    const w = Number((/[?&]w=(\d+)/.exec(url) || [])[1]) || 1280;
    if (/\/logo\//.test(u)) return { type: "image/png", body: name() };
    const step = [480, 960, 1280, 1600, 1920].find((s) => s >= w) || 1920;
    return { type: "image/webp", body: wide(step) };
  };
})();
for (const w of [100, 900, 1200, 1500, 1900]) stand(`/img/ext?u=x&w=${w}`);

// Between the TLS front and the server: counts, and hands out the stand-in pictures.
const middle = (to) => new Promise((resolve) => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push({ at: Date.now(), url: req.url });
    if (req.url.startsWith("/img/ext")) {
      const p = stand(req.url);
      res.writeHead(200, { "Content-Type": p.type, "Content-Length": p.body.length, "Cache-Control": "public, max-age=604800", Date: new Date().toUTCString() });
      return res.end(p.body);
    }
    const up = http.request({ host: "127.0.0.1", port: to, method: req.method, path: req.url, headers: req.headers, agent }, (ur) => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  srv.on("upgrade", (req, socket, head) => {
    const up = require("net").connect(to, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    const end = () => { up.destroy(); socket.destroy(); };
    up.on("error", end); socket.on("error", end);
  });
  srv.listen(0, "127.0.0.1", () => resolve({ port: srv.address().port, seen, close: () => { srv.closeAllConnections(); srv.close(); agent.destroy(); } }));
});

// (in the page, before its own code)
const PROBE = () => {
  if (window.__visit || window.top !== window) return;
  const v = (window.__visit = { cls: 0, blocked: 0, longest: 0, shifts: [] });
  // (when the server's answer to these words was there: what stands on the page before it is the letter before)
  const real = window.fetch;
  window.fetch = function (u, o) {
    const p = real.apply(this, arguments);
    try { const at = new URL(u && u.url || u, location.href); if (at.pathname === "/api/search") p.then(() => { (v.answered ||= {})[at.searchParams.get("q")] = performance.now(); }, () => {}); } catch {}
    return p;
  };
  try { performance.setResourceTimingBufferSize(3000); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { v.cls += e.value; v.shifts.push([Math.round(e.startTime), +e.value.toFixed(4), e.sources.slice(0, 3).map((s) => s.node && (s.node.className || s.node.nodeName)).join(" | ")]); } }).observe({ type: "layout-shift", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (!v.pics || e.startTime < v.pics) { v.blocked += e.duration; v.longest = Math.max(v.longest, e.duration); } } }).observe({ type: "longtask", buffered: true }); } catch {}
  // (what the browser has skipped is not in view, and asking where it is would have it laid out: the measuring would cost more than the page)
  const inView = (n) => { if (n.checkVisibility && !n.checkVisibility({ contentVisibilityAuto: true })) return false; const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; };
  const look = () => {
    const now = performance.now();
    const app = document.getElementById("app");
    if (app && !document.documentElement.classList.contains("door")) {
      if (!v.home && app.querySelector(".hero-do .btn") && app.querySelector(".row .card:not(.skeleton) .card-pic:not(.skeleton)")) v.home = now;
      if (!v.hero && app.querySelector(".hero-img.in")) v.hero = now;
      if (v.home && v.hero && !v.pics) {
        const imgs = [...document.images].filter(inView);
        if (imgs.length > 3 && imgs.every((i) => i.complete && i.naturalWidth > 0)) v.pics = now;
      }
    }
    if (!v.pics) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

const spki = () => {
  const { X509Certificate, createHash } = require("crypto");
  const crt = new X509Certificate(fs.readFileSync(path.join(__dirname, "..", "ttff", ".runs", "cert", "cert.pem")));
  return createHash("sha256").update(crt.publicKey.export({ type: "spki", format: "der" })).digest("base64");
};
const open = async (dir, c, port, session, profile) => {
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chrome", headless: true, ...c.screen,
    // (the key of the front's own certificate, named: with --ignore-certificate-errors Chrome keeps nothing in its cache)
    args: [`--ignore-certificate-errors-spki-list=${spki()}`, "--disable-features=Translate,MediaRouter", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  const url = `https://127.0.0.1:${port}/`;
  await ctx.addCookies([{ name: "aurora_session", value: session, url, httpOnly: true, secure: true, expires: Date.now() / 1000 + 86400 * 30 }]);
  await ctx.addInitScript((id) => {
    try { if (!localStorage.getItem("aurora-profile")) { localStorage.setItem("aurora-profile", id); localStorage.setItem("aurora-keep", JSON.stringify({ [id]: true })); localStorage.setItem("aurora-authmode", "closed"); localStorage.setItem("aurora-early", "open"); } } catch {} // (a browser that emptied its cache still knows whose it is)
  }, profile);
  await ctx.addInitScript(PROBE);
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("pageerror", (e) => console.error("page error:", e.message));
  const cdp = await ctx.newCDPSession(page);
  if (c.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: c.cpu });
  return { ctx, page, url, cdp };
};

const visit = async (b, mid, line, shot) => {
  const from = Date.now();
  const n0 = mid.seen.length, kb0 = line.stats().down;
  await b.page.goto(b.url, { waitUntil: "commit", timeout: 120000 });
  await b.page.waitForFunction(() => window.__visit && window.__visit.pics, null, { timeout: 120000, polling: 50 });
  const picsKb = line.stats().down - kb0, picsReqs = mid.seen.length - n0;
  if (shot) await b.page.screenshot({ path: shot });
  // the line goes quiet: three seconds without a request or a byte
  let last = Date.now(), n = mid.seen.length, bytes = line.stats().down;
  while (Date.now() - last < 3000 && Date.now() - from < 90000) {
    await sleep(100);
    const nn = mid.seen.length, nb = line.stats().down;
    if (nn !== n || nb - bytes > 2000) { last = Date.now(); n = nn; bytes = nb; }
  }
  const v = await b.page.evaluate(() => ({ ...window.__visit, origin: performance.timeOrigin, paint: (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime, usable: null }));
  return { paint: v.paint, home: v.home, hero: v.hero, pics: v.pics, rest: last - v.origin, blocked: v.blocked, longest: v.longest, cls: v.cls, kb: picsKb / 1024, reqs: picsReqs, kbAll: (line.stats().down - kb0) / 1024, reqsAll: mid.seen.length - n0, shifts: v.shifts, asked: mid.seen.slice(n0).map((s) => [Math.round(s.at - v.origin), s.url.slice(0, 120)]) };
};

// An update: every third module and one sheet say something new.
let deployed = 0;
const deploy = (root) => {
  deployed++;
  const js = path.join(root, "public", "js");
  const all = fs.readdirSync(js, { recursive: true }).map(String).filter((f) => /\.js$/.test(f) && !/vendor/.test(f)).sort();
  all.forEach((f, i) => { if (i % 3 === 0) fs.appendFileSync(path.join(js, f), `\nexport const _update${deployed}_${i} = ${deployed};\n`); });
  fs.appendFileSync(path.join(root, "public", "css", "n", "base.css"), `\n.update-${deployed} { color: red; }\n`);
};

// From page to page: the press to what it shows.
const pageTo = async (b, press, there) => {
  await b.page.evaluate((sel) => {
    const w = (window.__go = { block: 0 });
    const inView = (n) => { if (n.checkVisibility && !n.checkVisibility({ contentVisibilityAuto: true })) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) w.block = Math.max(w.block, e.duration); });
    po.observe({ type: "longtask" });
    const on = () => {
      if (w.t0) return;
      w.t0 = performance.now();
      const look = () => {
        const now = performance.now();
        const found = [...document.querySelectorAll(sel)].filter(inView);
        if (!w.there && found.length && !w.leaving) w.there = now - w.t0;
        if (w.there) {
          const imgs = [...document.images].filter((i) => inView(i) && !i.closest(".bar, .dock"));
          if (!w.pics && imgs.length && imgs.every((i) => i.complete)) w.pics = now - w.t0;
        }
        if (!w.pics && now - w.t0 < 30000) requestAnimationFrame(look); else po.disconnect();
      };
      requestAnimationFrame(() => requestAnimationFrame(look));
    };
    addEventListener("click", on, { capture: true, once: true });
    addEventListener("popstate", on, { capture: true, once: true });
  }, there);
  await press();
  await b.page.waitForFunction(() => window.__go && (window.__go.pics || performance.now() - window.__go.t0 > 29000), null, { timeout: 40000, polling: 30 });
  await sleep(600);
  const w = await b.page.evaluate(() => window.__go);
  return { there: w.there, pics: w.pics, block: w.block };
};
// The last letter typed to its answer.
const typed = async (b, field, words) => {
  await b.page.evaluate((words) => {
    const n = words.length, w = (window.__go = { block: 0 });
    const look = () => {
      if (!(window.__visit.answered || {})[words]) return void requestAnimationFrame(look);
      const now = performance.now(), body = document.querySelector(".find-body:not(.stale)");
      if (w.t0 && body && body.querySelector(".find-best .find-title, .grids .card, .find-person") && !w.there) w.there = now - w.t0;
      if (w.there) {
        const imgs = [...body?.querySelectorAll("img") || []].filter((i) => { if (!i.checkVisibility({ contentVisibilityAuto: true })) return false; const r = i.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; });
        if (imgs.length && imgs.every((i) => i.complete && i.src)) w.pics = now - w.t0;
      }
      if (!w.pics) requestAnimationFrame(look);
    };
    addEventListener("input", (e) => { if (e.target.value.length === n) { w.t0 = performance.now(); requestAnimationFrame(look); } }, { capture: true });
  }, words);
  await field.pressSequentially(words, { delay: 120 });
  await b.page.waitForFunction(() => window.__go.pics || performance.now() - window.__go.t0 > 15000, null, { timeout: 20000, polling: 30 });
  const w = await b.page.evaluate(() => window.__go);
  return { there: w.there, pics: w.pics };
};
const pages = async (b, note) => {
  const phone = b.page.viewportSize().width < 760;
  const nav = (place) => b.page.locator(phone ? `.dock [data-place="${place}"]` : `.tabs [data-place="${place}"]`);
  const tap = (loc) => (phone ? loc.tap() : loc.click());
  const settle = () => sleep(2500);
  // (a person sees a card before they press it)
  const seen = async (loc) => { await loc.scrollIntoViewIfNeeded(); await sleep(1500); };
  const first = b.page.locator('#app .row[data-kind="shelf"] .card').first(), other = b.page.locator("#app .screen .card").nth(1);
  await settle();
  const words = await first.evaluate((c) => c._item.title.slice(0, 7).trim());
  const steps = [
    ["Home -> title", () => tap(first), "#app .screen .hero-do .btn", first],
    ["title -> Back", () => b.page.goBack(), "#app .screen.home .row .card"],
    ["Home -> My List", () => tap(nav("list")), "#app .screen .grid .card:not([aria-hidden]), #app .screen .empty"],
    ["My List -> Home", () => tap(nav("home")), "#app .screen.home .row .card"],
    phone ? ["Home -> Browse", () => tap(nav("browse")), "#app .screen.finding .card"] : ["Home -> Movies", () => tap(nav("movies")), "#app .screen .grid .card:not([aria-hidden])"],
    [phone ? "Browse -> title" : "Movies -> title", () => tap(other), "#app .screen .hero-do .btn", other],
  ];
  for (const [name, press, there, card] of steps) {
    try { if (card) await seen(card); note(name, await pageTo(b, press, there)); } catch (e) { console.error(`[visit] ${name}: ${String(e.message).split("\n")[0]}`); }
    await settle();
  }
  try {
    await tap(phone ? nav("browse") : b.page.locator("#find"));
    await settle();
    note("letters -> answer", await typed(b, b.page.locator(phone ? "#find-own" : "#find"), words));
  } catch (e) { console.error(`[visit] search: ${String(e.message).split("\n")[0]}`); }
};

const main = async () => {
  const srv = await start({ loop: false, probe: "light", config: { scanIntervalMinutes: 1440 } });
  const mid = await middle(srv.port);
  const tls = await front.start({ listen: 0, to: mid.port });
  const seen = {}, all = {};
  const noteFor = (name) => (what, o) => { const k = `${name}|${what}`; const at = (seen[k] ||= {}); for (const [m, v] of Object.entries(o)) if (typeof v === "number" || v == null) (at[m] ||= []).push(v); (all[k] ||= []).push(o); };
  try {
    await srv.waitWarm();
    await sleep(12000); // (what the server still does after its start is not measured)
    const profile = srv.profile(0), session = srv.session(0)["X-Session"];
    // once around, uncounted: the server has made every size of every picture
    const rounds = [[-1], ...Array.from({ length: RUNS }, (_, r) => [r])];
    for (const [run] of rounds) for (const name of only) {
      const c = CASES[name];
      const line = await throttle.start({ listen: 0, to: tls.port, host: "127.0.0.1", ...(run < 0 ? GOOD : c.line), handshake: 1, slowstart: 1, quiet: 1 });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-visit-"));
      const note = run < 0 ? () => {} : noteFor(name);
      try {
        for (const v of run < 0 ? ["cold"] : visits) {
          if (v === "deploy") { deploy(srv.root); await sleep(2600); await fetch(`http://127.0.0.1:${mid.port}/`).then((r) => r.text()); await sleep(6000); }
          const b = await open(dir, c, line.port, session, profile);
          try {
            note(v, await visit(b, mid, line, SHOTS && run === 0 ? path.join(SHOTS, `${name}-${v}.png`) : ""));
            if (arg("pages") && v === "again") await pages(b, note);
          } finally { await b.ctx.close(); }
        }
      } finally { await line.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
      console.error(`[visit] ${run < 0 ? "warm-up" : `run ${run + 1} of ${RUNS}`}: ${name}`);
    }
  } finally { await tls.close(); mid.close(); await srv.stop(); }
  const p90 = (l) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)]; };
  const rows = Object.entries(seen).map(([what, o]) => ({ what, ...Object.fromEntries(Object.entries(o).map(([k, l]) => { const v = l.filter((x) => typeof x === "number"); return [k, v.length ? (["paint", "home", "hero", "pics", "there", "rest"].includes(k) ? `${round(median(v), 0)} / ${round(p90(v), 0)}` : round(median(v), k === "cls" ? 3 : 0)) : "-"]; })) }));
  const starts = rows.filter((r) => "home" in r), goes = rows.filter((r) => "there" in r);
  if (starts.length) console.log(table(starts, [["", "what"], ...["paint", "home", "hero", "pics", "rest", "blocked", "longest", "cls", "kb", "reqs", "kbAll", "reqsAll"].map((k) => [k, k])]));
  if (goes.length) console.log(table(goes, [["", "what"], ["there", "there"], ["pics", "pics"], ["block", "block"]]));
  console.log(saveJson(`visit${arg("label") ? `-${arg("label")}` : ""}.json`, { runs: RUNS, rows, all }));
};
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { CASES, GOOD, middle, open, visit, pages, deploy };
