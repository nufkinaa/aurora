// The robot that presses everything (press-*.test.js). It opens a page as a person would, finds
// every control a finger could press, presses it with real touches, and writes down what came of
// it: a page, a sheet, words, a change, or nothing. In a sheet it goes on, line by line. After
// each press Back has to lead back.
//
//   const robot = await press(h, { which: phone, person });  h: what ui.test gives
//   await robot.walk({ name: "My List", hash: "#/list" });   -> notes, one line for each press
//   robot.bad                                                what no person should meet
//
// Without `all` it presses one of a kind: one card of a row, and what is the same everywhere
// (the dock, a card's menu, the sheet to share from) once over all pages, kept in `seen`.
"use strict";
const { wear } = require("./apple");
const { shortTargets } = require("./finger");

// ---------- in the page ----------
const inPage = () => {
  // who listens for a click or a held finger (a card, a line that is no button)
  const heard = new WeakMap();
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if ((type === "click" || type === "contextmenu") && this instanceof Element) heard.set(this, (heard.get(this) || new Set()).add(type));
    return add.call(this, type, ...rest);
  };
  const hears = (n, type) => !!heard.get(n)?.has(type);

  const CONTROL = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=switch], [role=tab], [role=slider], [role=option]";
  const seen = (n) => {
    const b = n.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !n.closest("[inert]") && !n.matches("[aria-hidden=true][tabindex='-1']");
  };
  const words = (n) => (n.getAttribute("aria-label") || document.getElementById(n.getAttribute("aria-labelledby"))?.innerText || n.labels?.[0]?.innerText || n.innerText || n.getAttribute("placeholder") || n.getAttribute("title") || n.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
  // what lies over the page, the top one last
  const over = () => [...document.querySelectorAll(".ui-overlay:not(.leaving), .player-panel:not(.leaving)")].filter(seen);
  const nameOf = (o) => { const n = o.matches("[role=dialog], [role=menu]") ? o : o.querySelector("[role=dialog], [role=menu]") || o; const by = n.getAttribute("aria-labelledby"); return (n.getAttribute("aria-label") || (by && document.getElementById(by)?.innerText) || n.querySelector("h1, h2, .menu-title")?.innerText || n.className).replace(/\s+/g, " ").trim().slice(0, 50); };
  const scope = () => over().pop() || document.querySelector(".player") || document.body;
  const part = (n) => {
    for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.id === "dock" || p.id === "bar" || p.id === "toasts") return p.id;
      if (!p.matches("section, nav, header, footer, .row, .shelf, .modal-body, .grids, .grid, ul, [role=group], [role=radiogroup], [role=menu]")) continue;
      const t = p.getAttribute("aria-label") || p.querySelector(":scope > :is(h1, h2, h3), :scope > * > :is(h1, h2, h3)")?.innerText;
      if (t) return t.trim().slice(0, 30);
    }
    return "";
  };
  // every control in what is on top. `all`: also the ones that repeat (the third card of a row)
  const controls = (all = false) => {
    const root = scope();
    const nodes = [...root.querySelectorAll("*")].filter((n) => (n.matches(CONTROL) || (hears(n, "click") && !n.matches(".ui-overlay, #bar, #dock") && !n.querySelector(CONTROL))) && seen(n));
    const times = new Map();
    const out = [];
    for (const n of nodes) {
      if (n.matches("label *") && n.matches("input[type=file]")) continue;
      const ui = n.dataset.ui || "", cls = String(n.className.baseVal ?? n.className).split(" ")[0];
      const said = words(n), where = part(n);
      const many = n.matches(".card, .ep, .actor, .cal-day, .card-more") || (!ui && cls && !n.matches(".line, .menu-line, .btn") && n.parentElement.querySelectorAll(`:scope > .${CSS.escape(cls)}`).length > 3) || (ui && root.querySelectorAll(`[data-ui="${CSS.escape(ui)}"]`).length > 3 && !n.matches(".line, .menu-line"));
      const now = n === document.activeElement && n.matches("input, textarea") || (n.tagName === "A" && n.href === location.href.split("#")[0] + (location.hash || "#/")) || ["aria-current", "aria-checked", "aria-selected", "aria-pressed"].some((a) => n.hasAttribute(a) && n.getAttribute(a) !== "false");
      const key = [where, ui || cls || n.tagName, many ? (now ? "(on)" : "") : said].join("|");
      const nth = times.get(key) || 0;
      times.set(key, nth + 1);
      n.__press = { key, nth };
      if (nth && !all) continue;
      out.push({
        key, nth, said, ui, where, tag: n.tagName.toLowerCase(), type: n.type || "", role: n.getAttribute("role") || "", hold: hears(n, "contextmenu"),
        off: n.disabled || n.getAttribute("aria-disabled") === "true" || n.getAttribute("aria-busy") === "true",
        now,
        away: n.tagName === "A" && n.origin === location.origin && n.pathname !== location.pathname ? n.pathname : n.tagName === "A" && /^http/.test(n.protocol) && n.origin !== location.origin ? n.origin : "",
      });
    }
    return out;
  };
  const find = ({ key, nth }) => {
    controls(true);
    const all = [...scope().querySelectorAll("*")].filter((n) => n.__press && seen(n));
    const [where, kind, said] = key.split("|"); // (or under another heading: a row of another day; but "You" in a list is not "You" in the dock)
    const bar = (w) => w === "dock" || w === "bar";
    return all.find((n) => n.__press.key === key && n.__press.nth === nth) || all.find((n) => { const k = n.__press.key.split("|"); return k[1] === kind && k[2] === said && bar(k[0]) === bar(where); }) || null;
  };
  // Brought into view, and where a finger would land on it. -> { x, y } | { covered } | null
  const place = async (c) => {
    let n = find(c);
    if (!n) return null;
    // (a box that hides what is wider than it can be moved from here, by no finger: it stays)
    const still = [];
    for (let p = n.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.overflowX === "hidden" || cs.overflowY === "hidden") still.push([p, p.scrollLeft, p.scrollTop, cs.overflowX === "hidden", cs.overflowY === "hidden"]); }
    n.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    for (const [p, left, top, x, y] of still) { if (x) p.scrollLeft = left; if (y) p.scrollTop = top; }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (!n.isConnected) n = find(c) || n; // (the same one: the same film may stand in two rows)
    // (a bar that went away as the page went down is back as soon as one goes up)
    if (n.closest(".bar") && n.getBoundingClientRect().bottom <= 0) { scrollTo({ top: 0, behavior: "instant" }); for (let i = 0; i < 20 && n.getBoundingClientRect().top < 0; i++) await new Promise((r) => setTimeout(r, 50)); }
    const label = n.matches("input") && (n.closest("label") || (n.id && document.querySelector(`label[for="${CSS.escape(n.id)}"]`)));
    const b = n.getBoundingClientRect();
    let by = null;
    for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.75], [0.15, 0.5]]) {
      const x = b.left + b.width * fx, y = b.top + b.height * fy;
      const hit = document.elementFromPoint(x, y);
      if (hit && (n.contains(hit) || (label && label.contains(hit)))) return { x, y, keys: y > visualViewport.height, on: words(n) };
      by = by || hit;
    }
    return { covered: by ? `${by.tagName.toLowerCase()}.${String(by.className.baseVal ?? by.className).split(" ")[0]} "${words(by).slice(0, 24)}"` : `it is off the screen (${Math.round(b.left)}, ${Math.round(b.top)})` };
  };

  // ---------- what the page is like ----------
  const PASSING = ".ends, .track-time, .cal-now, #toasts, .sr, time"; // (goes on by itself)
  const text = (n) => {
    if (!n) return "";
    const skip = [...n.querySelectorAll(PASSING)].map((x) => x.innerText).filter(Boolean);
    let t = n.innerText;
    for (const s of skip) t = t.replace(s, "");
    return t.replace(/\s+/g, " ").trim();
  };
  const doc = Math.random(); // (this page, until it is loaded anew)
  const look = () => {
    const app = document.getElementById("app"), hero = app.querySelector(".hero"), v = document.querySelector(".player video, video.trailer, .trailer video");
    const inHero = hero ? text(hero) : "";
    const field = document.activeElement?.matches("input:not([type=checkbox], [type=radio], [type=range]), textarea, select") ? document.activeElement : null;
    const player = document.querySelector(".player");
    return {
      at: location.pathname + (location.hash || "#/"), doc,
      over: over().map(nameOf),
      said: [...document.querySelectorAll("#toasts .toast:not(.hide) .toast-words")].map((n) => n.innerText), undo: !!document.querySelector("#toasts .toast:not(.hide) button"),
      title: app.querySelector("h1")?.innerText || "?",
      words: text(app).replace(inHero, ""), hero: inHero, sheet: over().map(text).join("¦"),
      state: [...document.querySelectorAll(CONTROL)].filter((n) => !n.closest("label[aria-hidden=true]")).map((n) => ["aria-checked", "aria-pressed", "aria-expanded", "aria-selected", "aria-current", "aria-busy", "aria-disabled", "aria-label"].map((a) => (n.getAttribute(a) || "").replace("false", "")).join(",") + (n.disabled ? "off" : "") + (n.matches("input, select, textarea") ? n.type === "checkbox" || n.type === "radio" ? n.checked : n.value : "") + String(n.className.baseVal ?? n.className).replace(/\b(near|lit|focusable|pressed)\b/g, "")).join("¦"),
      page: document.documentElement.className.replace(/\b(typing|keys-up)\b/g, ""),
      scroll: [Math.round(scrollY / 10), ...[...document.querySelectorAll(".row-scroller, .modal-body, [data-scrolls]")].map((n) => Math.round((n.scrollLeft + n.scrollTop) / 10))].join(","),
      field: field ? words(field) || field.name || field.type : "", typed: !!field?.value,
      film: v ? [v.paused ? "stopped" : "playing", v.muted ? "muted" : "", v.playbackRate, Math.round(v.volume * 10), document.fullscreenElement || v.webkitDisplayingFullscreen ? "full" : "", document.pictureInPictureElement ? "small window" : ""].join(" ") : "",
      face: player ? player.className.replace(/\b(quiet|waiting)\b/g, "").trim() : "",
      line: v && Number.isFinite(v.currentTime) ? v.currentTime : 0,
    };
  };
  // A name for whoever cannot see it, and for us: "the button" says nothing.
  const nameless = () => controls().filter((c) => !c.said && c.type !== "file" && c.tag !== "video").map((c) => `a control without a name: ${c.key}`);
  // …and one that the site itself has moved stays that way: nobody can bring it back.
  const slipped = () => [...document.querySelectorAll("body, #app, .player, .player-panel, .ui-overlay, .panel, .modal")].filter((n) => n.scrollLeft && getComputedStyle(n).overflowX === "hidden").map((n) => `.${String(n.className || n.id || n.tagName).split(" ")[0]} has slid ${Math.round(n.scrollLeft)} px to the side`);
  const sideways = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

  // Letters cut off by their own box, and words that run off the screen.
  const cut = () => {
    const out = [], all = [];
    const dock = document.querySelector(".dock")?.getBoundingClientRect(), rail = dock && dock.height > innerHeight / 2 ? dock.right : 0;
    // (a phone on its side: the camera has a strip of the page, left or right)
    const strip = parseFloat(getComputedStyle(document.body.appendChild(Object.assign(document.createElement("i"), { id: "strip", style: "position:fixed;visibility:hidden;padding-left:env(safe-area-inset-left, 0px)" }))).paddingLeft); document.getElementById("strip").remove();
    const walk = document.createTreeWalker(scope(), NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const n = t.parentElement;
      if (!t.data.trim() || !n || n.closest("[aria-hidden=true], .sr, script, style, .player .cue, #toasts") || !seen(n)) continue;
      const r = document.createRange(); r.selectNodeContents(t);
      const rects = [...r.getClientRects()].filter((b) => b.width > 1);
      if (!rects.length) continue;
      const left = Math.min(...rects.map((b) => b.left)), right = Math.max(...rects.map((b) => b.right)), bottom = Math.max(...rects.map((b) => b.bottom));
      const said = `"${t.data.trim().slice(0, 40)}"`;
      let fine = false, dots = false, layer = null;
      const air = rects[0].height * 0.2; // (over and under the letters of a line)
      const box = { l: left, r: right, t: Math.min(...rects.map((b) => b.top)) + air, b: bottom - air };
      for (let p = n; p && p !== document.body && !fine; p = p.parentElement) {
        const cs = getComputedStyle(p), b = p.getBoundingClientRect();
        if (cs.textOverflow === "ellipsis" || cs.webkitLineClamp !== "none") dots = true; // (it says so itself: …)
        if (/auto|scroll/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) fine = true; // a row one swipes
        else if (/auto|scroll/.test(cs.overflowY)) break;
        else if (!dots && cs.overflowX !== "visible" && (left < b.left - 1.5 || right > b.right + 1.5)) { out.push(`${said} is cut off at the side by .${String(p.className).split(" ")[0]}`); fine = true; }
        else if (!dots && cs.overflowY !== "visible" && b.height > 0 && bottom > b.bottom + rects[0].height * 0.22) { out.push(`${said} is cut off below by .${String(p.className).split(" ")[0]}`); fine = true; }
        if (dots && cs.overflowX !== "visible") fine = true;
      }
      if (!fine && (right > innerWidth + 1 || left < -1)) out.push(`${said} runs off the screen`);
      else if (!fine && !over().length && left < rail - 4 && !n.closest(".dock, .bar")) out.push(`${said} begins under the rail`);
      else if (!fine && (left < strip - 1 || right > innerWidth - strip + 1)) out.push(`${said} lies in the camera's strip`);
      for (let p = n; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p), b = p.getBoundingClientRect();
        if (cs.overflowX !== "visible") { box.l = Math.max(box.l, b.left); box.r = Math.min(box.r, b.right); }
        if (cs.overflowY !== "visible") { box.t = Math.max(box.t, b.top); box.b = Math.min(box.b, b.bottom); }
        if (!layer && /fixed|sticky/.test(cs.position)) layer = p;
      }
      for (const o of all) if (o.layer === layer && o.n !== n && Math.min(o.box.r, box.r) - Math.max(o.box.l, box.l) > 2 && Math.min(o.box.b, box.b) - Math.max(o.box.t, box.t) > 3) out.push(`${o.said} and ${said} lie on each other`);
      all.push({ n, layer, box, said });
    }
    return [...new Set(out)];
  };
  // A field smaller than 16 px makes an iPhone zoom the page in when it is pressed.
  // …and in a sheet it has to stand clear of the keyboard.
  // (less than 260 px left over it, a phone on its side: the iPhone itself goes to the field, js/keyboard.js)
  const under = () => { if (visualViewport.height < 260) return []; const f = document.activeElement; const b = f && scope().contains(f) && over().length && f.matches("input, textarea") ? f.getBoundingClientRect() : null; return b && b.bottom > visualViewport.height + 1 ? [`the field "${words(f)}" lies ${Math.round(b.bottom - visualViewport.height)} px under the keyboard`] : []; };
  const fields = () => [...scope().querySelectorAll("input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=hidden]), textarea, select")].filter(seen).filter((n) => parseFloat(getComputedStyle(n).fontSize) < 16).map((n) => `the field "${words(n)}" has letters of ${getComputedStyle(n).fontSize}: an iPhone zooms in on it`);
  // The end of the page stands clear of the dock.
  const foot = async () => {
    if (over().length || document.querySelector(".player")) return [];
    const long = document.documentElement.scrollHeight;
    scrollTo({ top: long, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 200));
    if (document.documentElement.scrollHeight > long + 40) { scrollTo({ top: 0, behavior: "instant" }); return []; } // (it goes on: more comes as one scrolls)
    const dock = document.getElementById("dock").getBoundingClientRect();
    const beside = dock.height > dock.width;
    const last = [...document.querySelectorAll("#app *")].filter((n) => (n.matches(CONTROL) || [...n.childNodes].some((t) => t.nodeType === 3 && t.data.trim())) && seen(n) && getComputedStyle(n).position !== "fixed" && !n.closest("[aria-hidden=true]")).map((n) => [n, n.getBoundingClientRect()]).filter(([, b]) => b.bottom > 0 && b.top < innerHeight).sort((a, b) => b[1].bottom - a[1].bottom)[0];
    scrollTo({ top: 0, behavior: "instant" });
    return last && dock.height && !beside && last[1].bottom > dock.top + 1 ? [`the last thing on the page, "${words(last[0])}", stays ${Math.round(last[1].bottom - dock.top)} px under the dock`] : [];
  };
  const rest = async (ms = 1500) => {
    const until = performance.now() + ms;
    const running = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity && !a.effect.target?.closest?.(".hero, #dock, #bar, .sky, [class^=sky-]"));
    while (running().length && performance.now() < until) await new Promise((r) => setTimeout(r, 40));
    return running().map((a) => `${a.animationName || a.transitionProperty} ${a.effect.target?.className}`).slice(0, 5);
  };
  // the rows one swipes, and the top of the sheet one pulls away
  const rows = () => [...scope().querySelectorAll("*")].filter((n) => n.scrollWidth > n.clientWidth + 40 && /auto|scroll/.test(getComputedStyle(n).overflowX) && seen(n)).map((n, i) => { n.dataset.press = i; return { i, name: part(n) || String(n.className).split(" ")[0] }; });
  const row = async (i) => {
    const n = document.querySelector(`[data-press="${i}"]`);
    n.scrollIntoView({ block: "center", behavior: "instant" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = n.getBoundingClientRect();
    return { x: b.left + b.width * 0.8, y: b.top + b.height / 2, at: n.scrollLeft };
  };
  const slid = (i) => document.querySelector(`[data-press="${i}"]`)?.scrollLeft ?? -1;
  const grip = () => { const o = over(), n = o.length && [...o[o.length - 1].querySelectorAll(".panel, .modal")].filter(seen).pop(); if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 14, low: b.bottom >= innerHeight - 1 }; };
  const trips = [];
  addEventListener("hashchange", () => trips.push(location.hash || "#/"));
  if (navigator.share) navigator.share = async () => { dispatchEvent(new Event("press-shares")); };
  // (the address whose page is drawn, not only asked for)
  let shown = "";
  addEventListener("aurora-route-start", () => { shown = location.hash || "#/"; });
  window.__press = { shown: () => shown, trips: () => trips, controls, place, look, scope, sideways, slipped, nameless, cut, fields, under, foot, rest, over: () => over().map(nameOf), rows, row, slid, grip };
};

// ---------- outside it ----------
// Nothing of a person's: what the site tells its own statistics, what it asks ahead.
const NO_LOGO = /^404 \/img\/ext.*%2Flogo%2F/; // (a film whose name nobody drew)
const QUIET = /\/api\/(usage|tel|telemetry|play-mark|client|trail|me\b|presence|heartbeat|.*\/seen|watch-time)|\/seen$/;
// What only puts away what is open says so.
const CLOSES = /^(close|cancel|done|not now|back|ok|got it|keep|no\b)/i;
const ANEW = /^(delete|sign out)/i; // (the site starts again after it)
const BEFORE = "#/new"; // a light page
const plain = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const press = async (h, { which, person, all = false, deep = 3, allow = [], eyes = false, passing = null, seen = new Set(), log = null, shots = "", slow = 0 }) => {
  const { page, srv } = h;
  const cdp = await wear(page, which);
  await page.addInitScript(inPage);
  // the person of this load, in an otherwise empty browser
  await page.addInitScript(() => {
    const q = new URLSearchParams(location.search), n = q.get("n");
    if (!n || sessionStorage.getItem("press-n") === n) return;
    localStorage.clear(); sessionStorage.clear();
    sessionStorage.setItem("press-n", n);
    if (q.get("as")) localStorage.setItem("aurora-profile", q.get("as"));
    localStorage.setItem("aurora-kbd-hint", "1");
    localStorage.setItem("aurora-line-kbps", JSON.stringify({ kbps: 1e5, at: Date.now() }));
  });

  // A server far away: every answer takes `slow` ms. A press has to show at once that it was heard.
  let far = false;
  if (slow) await page.route(/\/api\//, async (r) => { if (far) await sleep(slow); await r.fallback().catch(() => {}); });

  // ---------- what goes on meanwhile ----------
  let wrong = [];
  let told = [];
  let went = [];
  const passes = (t) => [NO_LOGO, ...allow].some((a) => a.test(t));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text()) && !passes(m.text())) wrong.push(`error in the console: ${m.text().slice(0, 200)}`); });
  page.on("pageerror", (e) => { if (!passes(`${e} ${(e && e.stack) || ""}`)) wrong.push(`error: ${String((e && e.stack) || e).slice(0, 300)}`); });
  page.on("response", (r) => { const u = new URL(r.url()); if (r.status() >= 400 && u.origin === srv.url && !passes(`${r.status()} ${u.pathname}${u.search}`)) wrong.push(`${r.status()} ${r.request().method()} ${u.pathname}${u.search.slice(0, 60)}`); });
  page.on("request", (r) => { const u = new URL(r.url()); if (r.method() !== "GET" && u.origin === srv.url && !QUIET.test(u.pathname)) told.push(`${r.method()} ${u.pathname.replace(/[0-9a-f]{10,}/g, "…")}`); });
  page.on("filechooser", () => went.push("asks for a file"));
  page.on("popup", async (p) => { went.push(`opens ${p.url()}`); await p.close().catch(() => {}); });
  page.on("dialog", (d) => { went.push(`the browser asks: ${d.message().slice(0, 60)}`); d.dismiss().catch(() => {}); });

  const on = (fn, arg) => page.evaluate(([f, a]) => window.__press[f](a), [fn, arg]);
  const look = async () => { for (let i = 0; ; i++) { try { return await on("look"); } catch (e) { if (i > 40) throw e; await sleep(100); } } };

  // ---------- a finger ----------
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  // (on a full machine the finger may lift so late that the page took it for a hold: no fault of the page)
  let late = false;
  const tap = async (x, y) => { const t = Date.now(); await touch("touchStart", [[x, y]]); await sleep(40); await touch("touchEnd", []); late = Date.now() - t > 350; };
  // (held until something has come up, as one does: a slow phone counts its half second later)
  const hold = async (x, y) => {
    const n = (await on("over")).length;
    await touch("touchStart", [[x, y]]);
    await sleep(640);
    await page.waitForFunction((n) => window.__press.over().length > n, n, { timeout: 1500 }).catch(() => {});
    await touch("touchEnd", []);
  };
  // (the first move goes out with the touch: on a full machine it came half a second later, and that is a hold)
  const swipe = async (x, y, dx, dy, ms = 120) => {
    const move = (i) => touch("touchMove", [[x + (dx * i) / 8, y + (dy * i) / 8]]);
    await Promise.all([touch("touchStart", [[x, y]]), move(1)]);
    for (let i = 2; i <= 8; i++) { await sleep(ms / 8); await move(i); }
    await touch("touchEnd", []);
  };

  // ---------- opening ----------
  let who = null; // the person; null: a new one is wanted
  let spent = false; // …and also when something with an Undo was done: it is told as one leaves
  let loads = 0, from = "";
  let base = null; // what it looked like then
  let here = null; // the presses since the page was opened, null: it is not as it was
  const open = async (def) => {
    const hash = typeof def.hash === "function" ? def.hash(srv.lib) : def.hash;
    if (person && !def.nobody && (!who || told.length || spent)) { const was = who; who = await person(def); if (was) await was.gone(); }
    told = []; spent = false;
    const t = Date.now();
    const mark = (w) => { if (process.env.PRESS_TIMES && log) log(`          ${w} ${Date.now() - t}`); };
    mark("person");
    from = def.nobody ? hash : hash === BEFORE ? "#/you" : BEFORE; // (a person comes from somewhere: Back leads there)
    const url = `${srv.url}/?n=${++loads}${who && !def.nobody ? `&as=${who.id}` : ""}${from}`;
    const go = () => page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await go().catch((e) => { if (!/ERR_ABORTED/.test(e.message)) throw e; return go(); }); // (the page was just on its way elsewhere)
    const drawn = (sel) => page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(".route-skel") && document.fonts.status === "loaded", sel, { timeout: 30000 });
    if (from !== hash) { await drawn("#app .screen"); from = await on("shown"); await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForFunction((was) => window.__press.shown() !== was, from); } // (an address may send one on to another)
    await drawn(def.ready || "#app .screen");
    mark("ready");
    if (def.then) await def.then({ page, tap, swipe, on, look, who, srv, lib: srv.lib });
    // what waits for the server has come: the same words twice, a while apart
    for (let was = "", i = 0; i < 24; i++) { const still = await on("rest", 600); if (still.length) mark(still.join(";")); const b = await look(); const now = b.words + b.state; if (now === was) break; was = now; await sleep(220); }
    base = await look();
    mark(`rest ${told.join(" ")}`);
    told = []; // (what a page tells by being opened)
    here = [];
  };
  const asBase = (now) => ["words", "hero", "state", "page", "face"].every((k) => now[k] === base[k]);
  // The page as it was before anything was pressed: what lies over it put away, and the same words.
  const asNew = async () => {
    if (told.length || spent || !base) return false;
    for (let i = 0; i < 4; i++) {
      const now = await look();
      if (now.at !== base.at) return false;
      if (process.env.PRESS_TIMES && log) for (const k of ["words", "hero", "state", "page", "face"]) if (now[k] !== base[k]) { let i = 0; while (now[k][i] === base[k][i]) i++; log(`          differs ${k} at ${i}: ${base[k].slice(Math.max(0, i - 30), i + 60)} >> ${now[k].slice(Math.max(0, i - 30), i + 60)}`); }
      if (now.over.length <= base.over.length) return now.doc === base.doc && asBase(now);
      await page.evaluate(() => history.back());
      await page.waitForFunction((n) => window.__press.over().length < n, now.over.length, { timeout: 1500 }).catch(() => {});
      await on("rest", 500);
    }
    return false;
  };

  // ---------- one press ----------
  const SAME = ["at", "doc", "over", "said", "words", "sheet", "state", "page", "field", "film", "face", "scroll"];
  const changes = (a, b, inHero) => [...SAME, ...(inHero ? ["hero"] : [])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).concat(Math.abs(b.line - a.line) > 4 ? ["line"] : []);
  const says = (a, b, d) => {
    const out = [];
    if (d.includes("at")) out.push(`page ${b.at.replace(/[0-9a-f]{12,}/g, "…")}`);
    if (d.includes("doc")) out.push("the whole site loads anew");
    if (d.includes("over")) out.push(b.over.length > a.over.length || (b.over.length === a.over.length && b.over.length) ? `sheet "${b.over[b.over.length - 1]}"` : "it closes");
    const fresh = b.said.filter((s) => !a.said.includes(s));
    if (fresh.length) out.push(`says "${fresh.join(" / ")}"`);
    if (d.includes("field") && b.field) out.push(`the keyboard for "${b.field}"`);
    if (d.includes("film")) out.push(`film: ${b.film.replace(/\s+/g, " ")}`);
    if (d.includes("line")) out.push(`the film at ${Math.round(b.line)} s`);
    if (!out.length) out.push(d.includes("state") ? "a control changes" : d.includes("scroll") ? "it scrolls" : `the page changes (${d.join(", ")})`);
    return out.join(", ");
  };
  // (a press that only sends the keyboard away has done nothing)
  const answered = (d, b) => d.some((k) => k !== "field" || b.field);
  const t0 = Date.now();
  const act = async (c, how, { patience = slow ? slow * 0.7 : 1600 } = {}) => {
    far = true;
    late = false;
    try { const r = await acted(c, how, patience); return { ...r, late: late && how === "tap", on: r.on }; } finally { far = false; }
  };
  const acted = async (c, how, patience) => {
    let p = await on("place", c);
    if (p && p.keys) { await page.evaluate(() => document.activeElement.blur()); await sleep(200); p = await on("place", c); } // (put away first, as one does)
    for (let i = 0; i < 5 && (!p || p.covered); i++) { await sleep(300); p = await on("place", c); } // (a page that is still coming in)
    if (!p) return { gone: true };
    if (p.covered) return { covered: p.covered };
    await sleep(30);
    const a = await look();
    const n = [wrong.length, told.length, went.length];
    const trips = (await on("trips")).length;
    if (how === "hold") await hold(p.x, p.y); else await tap(p.x, p.y);
    let b = a, d = [];
    for (const until = Date.now() + patience; Date.now() < until; await sleep(50)) {
      b = await look();
      d = changes(a, b, !!c.said && a.hero.includes(c.said));
      if (answered(d, b) || went.length > n[2]) break;
    }
    if (d.length && !answered(d, b)) d = [];
    if (d.length) {
      // the page it led to, or the sheet, has come to rest
      if (d.includes("at")) await page.waitForFunction(() => document.querySelector("#app .screen, #app .player") && !document.querySelector(".route-skel"), null, { timeout: 8000 }).catch(() => {});
      await sleep(140);
      await on("rest", 700).catch(() => {});
      b = await look();
      d = changes(a, b, true);
      if (b.at === a.at && !d.length) d = ["scroll"];
      // a press on a film plays it: that one press is enough
      if (d.includes("at") && b.at.startsWith("/#/play/") && !b.film.startsWith("playing")) {
        await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && !v.paused && v.readyState >= 3; }, null, { timeout: 8000 }).catch(() => {});
        b = await look();
      }
    }
    // (a page it opened and left again by itself)
    let been = b.at === a.at ? (await on("trips").catch(() => [])).slice(trips) : [];
    if (been.length) { // (or it was only just leaving: looked at again)
      await sleep(400);
      const now = await look();
      if (now.at !== a.at) { b = now; d = changes(a, b, true); been = []; }
    }
    if (b.undo && b.said.length) spent = true;
    return { a, b, d, been, on: p.on, what: [d.length ? says(a, b, d) : "", ...told.slice(n[1]).map((t) => `tells the server (${t})`), ...went.slice(n[2])].filter(Boolean).join(", "), wrong: wrong.slice(n[0]), told: told.length > n[1], went: went.length > n[2] };
  };

  // Back, and what it led to
  const back = async (to, overs) => {
    await page.evaluate(() => history.back());
    const ok = await page.waitForFunction(([to, overs]) => location.pathname + (location.hash || "#/") === to && window.__press && window.__press.over().length <= overs && (document.querySelector("#app .screen, #app .player") || !to.includes("#/")) && !document.querySelector(".route-skel"), [to, overs], { timeout: 5000 }).then(() => true, () => false);
    if (ok) { await sleep(60); const now = await look().catch(() => null); if (now && now.at === to) return null; return `Back led on to ${now && now.at}`; }
    const now = await look().catch(() => null);
    if (now && now.at === to && now.over.length <= overs) return null; // (late, but there)
    return now ? `Back led to ${now.at}${now.over.length ? ` with "${now.over.join('" and "')}" open` : ""}, not to ${to}` : "Back led nowhere";
  };

  const notes = [];
  const bad = [];
  const say = (def, path, what, isBad = false) => {
    const line = `${def.name}${path.length ? ` › ${path.join(" › ")}` : ""}: ${what}`;
    notes.push(line);
    if (isBad) bad.push(line);
    if (log) log(`${String(((Date.now() - t0) / 1000).toFixed(1)).padStart(6)} ${isBad ? "!! " : "   "}${line}`);
  };
  const called = ({ c, how }) => `${how === "hold" ? "held " : ""}"${c.said || c.ui || c.key}"${c.where && !c.said.includes(c.where) ? ` (${c.where})` : ""}`;

  // The page with these presses done, whatever it is like now
  let lost = "";
  // (a menu opened before the page has heard that a TV is on has no line for it: the last try is on the same page, a moment later)
  const arrive = async (def, path) => (await arrived(def, path)) || (here = null, base = null, await arrived(def, path)) || (await sleep(3000), here = null, arrived(def, path));
  // (a made-up film is short: at its end the next one begins by itself, whatever is pressed)
  const ending = () => page.evaluate(() => { const v = document.querySelector(".player video"); return !!v && v.duration - v.currentTime < 14; }).catch(() => false);
  const arrived = async (def, path) => {
    if (here && (await ending())) { here = null; base = null; }
    const same = here && here.length <= path.length && here.every((s, i) => s === path[i]);
    if (!same && (await asNew().catch(() => false))) here = [];
    else if (!same || told.length) await open(def);
    while (here.length < path.length) {
      const s = path[here.length];
      const r = await act(s.c, s.how);
      let up = !!r.d && r.d.includes("over");
      for (let i = 0; i < 8 && !up && r.d && r.d.length && r.b.at === r.a.at; i++) { await sleep(200); up = (await on("over")).length > r.a.over.length; } // (the line has answered, its sheet is still coming)
      if (!up) { lost = `${called(s)} ${r.gone ? "is not there" : r.covered ? `lies under ${r.covered}` : `does: ${r.what || "nothing"}`}`; return false; }
      here = [...here, s];
    }
    return true;
  };

  // What a sheet offers, not whose it is: the same sheet of another title is not walked again.
  const madeOf = async () => {
    const list = await on("controls");
    return `${[...new Set(list.map((c) => c.ui || (c.key.endsWith("|") ? c.key.split("|")[1] : c.said)))].sort().join("|")}`;
  };

  const looks = async (def, path) => {
    const at = path.map(called);
    if (shots) await page.screenshot({ path: `${shots}/${[def.name, ...at].join(" - ").replace(/[^\w .-]+/g, "").slice(0, 120)}.png` });
    const wide = await on("sideways");
    if (wide > 1) say(def, at, `scrolls sideways by ${wide} px`, true);
    const least = page.viewportSize().width < 340 ? 36 : 44; // (seven days beside each other)
    for (const t of await shortTargets(page, least, "() => window.__press.scope()")) {
      if (!all && seen.has(`short ${t.cls}`)) continue;
      seen.add(`short ${t.cls}`);
      if (t.w && Math.min(t.w, t.h) < least) say(def, at, `"${t.text}" (${t.cls.split(" ").slice(0, 3).join(".")}) is ${t.w} x ${t.h} for a finger`, true);
      else if (t.over) say(def, at, `"${t.text}" lies on top of ${t.over}`, true);
    }
    for (const w of [...(await on("slipped")), ...(await on("nameless")), ...(await on("cut")), ...(await on("fields")), ...(await on("under")), ...(await on("foot"))]) say(def, at, w, true);
  };

  const explore = async (def, path, done) => {
    if (!(await arrive(def, path))) return;
    await looks(def, path);
    const here0 = await look();
    for (const { i, name } of (await on("rows")).slice(0, all ? 99 : 3)) {
      let slid = false;
      for (let n = 0; n < 3; n++) {
        if (!path.length) await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
        const at = await on("row", i);
        await swipe(at.x, at.y, -Math.min(260, at.x - 10), 0);
        await sleep(260);
        slid = (await on("slid", i)) > at.at;
        // (a finger that was late held a card, and its menu is open: that is not the page to go on with)
        if (slid) break;
        here = null; base = null;
        if (!(await arrive(def, path)) || !(await on("rows"))[i]) return say(def, [...path.map(called), `the row "${name}"`], "NOTHING when it is swiped, and it is not there when the page is opened again", true);
      }
      if (!slid) say(def, [...path.map(called), `the row "${name}"`], "NOTHING when it is swiped", true);
    }
    const list = (await on("controls", all)).filter((c) => !def.skip || !def.skip.test(c.key))
      .filter((c) => !passing || !passing.test(c.said) || (who && c.said.startsWith(who.name))); // (somebody of the test beside this one: gone any moment)
    const steps = list.flatMap((c) => [{ c, how: "tap" }, ...(c.hold ? [{ c, how: "hold" }] : [])]);
    for (const step of steps) {
      const { c } = step;
      const bars = c.where === "dock" || c.where === "bar"; // (the same on every page)
      const id = bars ? `${step.how}|${c.key}` : `${path.length ? here0.over.join("/") : ""}|${step.how}|${c.key}|${c.nth}`;
      const was = bars && !all ? seen : done;
      if (was.has(id)) continue;
      was.add(id);
      const at = [...path, step].map(called);
      if (c.off) { say(def, at, "(off)"); continue; }
      if (c.away) { say(def, at, `leads to ${c.away}`); continue; }
      if (!(await arrive(def, path))) { say(def, at, `the way there did not open again: ${lost}`, true); here = null; continue; }
      let r = await act(c, step.how), old = false;
      if (r.late || r.gone || r.covered || (!r.what && !c.now) || (r.wrong && r.wrong.length)) {
        // once more, on a page fresh from the server and with more patience: is it so?
        here = null; base = null;
        if (await arrive(def, path)) { const again = await act(c, step.how, { patience: slow ? undefined : 3500 }); if (!again.gone || r.gone) r = again; else old = true; }
      }
      if (r.gone) { say(def, at, "(not there any more)"); here = null; continue; }
      if (r.covered) { say(def, at, `cannot be pressed: ${r.covered} lies over it`, true); here = null; continue; }
      for (const w of r.wrong) say(def, at, w, true);
      if (!r.what) { say(def, at, c.now ? "nothing (it is the one that is on)" : `NOTHING${r.a.field && !r.b.field ? " but the keyboard goes" : ""}`, !c.now); here = null; continue; }
      const moved = r.d.includes("at"), opened = r.b.over.length && r.d.includes("over") && r.b.over.length >= r.a.over.length;
      const anew = r.d.includes("doc");
      let end = anew && !ANEW.test(c.said) ? "a page of before this one was opened" : r.been.length ? `it opened ${r.been[0]} and went back by itself` : "";
      if (!end && r.what === "it closes" && !c.now && !CLOSES.test(c.said) && !(r.a.typed && /^save/i.test(c.said)) && !c.said.startsWith(base.title)) {
        // (what was chosen in it shows on the page under it, now or in a moment)
        let done = false;
        for (let i = 0; i < (slow ? 1 : 8) && !done; i++) { if (i) await sleep(200); done = !asBase(await look()); }
        if (!done) end = "NOTHING else";
      }
      // (the menu of what was held, not of its neighbour)
      const menu = step.how === "hold" && opened && !moved ? plain(r.b.over[r.b.over.length - 1]) : "";
      if (!end && menu && c.where !== "dock" && r.on && !plain(r.on).includes(menu)) end = `on the screen it was "${r.on}"`;
      if (!end && moved && r.b.at.startsWith("/#/play/") && !r.b.film.startsWith("playing")) end = "the film does not start";
      if (old) { say(def, at, r.what + (end ? `; ${end}` : ""), !!end); here = null; continue; } // (it did that once; the page is a fresh one now, and there is nothing to go back from)
      if (moved && !anew) {
        const left = r.b.at === `/${from}` && CLOSES.test(c.said); // (that was the way back)
        // (one page beside another, as Settings has them on an iPad, is no step: Back leaves both)
        const beside = def.beside && !bars && def.beside.test(c.said);
        // (a page opened together with a sheet of its own: Back closes that first)
        const to = [beside ? `/${from}` : base.at, beside ? 0 : base.over.length];
        let b = left || !r.b.at.startsWith("/#") ? null : await back(...to);
        if (b && (r.b.over.length || (await look()).at === r.b.at)) b = await back(...to); // (its sheet may have come a moment later)
        if (b) end = [end, b].filter(Boolean).join("; ");
        here = b || beside || left || r.told || r.went || !r.b.at.startsWith("/#") ? null : [];
        if (here && def.then && !asBase(await look())) here = null; // (what was pressed to get there is over: Edit ends when one leaves)
      }
      say(def, at, r.what + (end ? `; ${end}` : ""), !!end);
      if (opened && !moved) {
        const now = [...path, step];
        here = now;
        const inside = await madeOf();
        const known = all ? done : seen;
        if (now.length < deep && !known.has(inside)) {
          known.add(inside);
          await explore(def, now, done);
          // …and it can be put away: by Back, and pulled down
          if (r.b.over.length > r.a.over.length && (await arrive(def, now))) {
            const b = await back(base.at, r.b.over.length - 1);
            if (b) say(def, at, b, true);
          }
          const grip = r.b.over.length > r.a.over.length && (await arrive(def, now)) && (await on("grip"));
          if (grip && grip.low) {
            await swipe(grip.x, grip.y, 0, 320, 160);
            const gone = await page.waitForFunction((n) => window.__press.over().length < n, r.b.over.length, { timeout: 1500 }).then(() => true, () => false);
            if (!gone) say(def, at, "pulled down, it does not go away", true);
          }
        }
        here = null;
      } else if (!moved) here = r.d.length === 1 && r.d[0] === "scroll" ? path.slice() : null;
    }
  };

  const walk = async (def) => {
    who = null; here = null;
    await open(def); // (the server has now asked the catalogue for what this page shows)
    wrong = [];
    await open(def);
    const start = [...wrong];
    for (const w of start) say(def, [], w, true);
    wrong = [];
    if (!eyes) await explore(def, [], new Set());
    else if (await arrive(def, [])) await looks(def, []);
    return notes;
  };
  const close = async () => { if (who) await who.gone(); };
  return { walk, open, act, back, on, look, tap, hold, swipe, touch, notes, bad, close, get who() { return who; } };
};

module.exports = { press };
