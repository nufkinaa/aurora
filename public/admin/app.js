// The admin's frame: the password, the five places, moving between screens,
// and the live line to the server. Each screen is its own small file, fetched
// when it is first opened (home.js comes with the page).
import { h, paint, subscribe, usePassword, signedIn, line, useClock, forget, shared, toast, icon, arc, waiting, btn, Fail } from "/admin/core.js";
import { PLACES, sideMenu, dock, fill } from "/admin/places.js";

// address → file, screen in it, and which place it belongs to
const SCREENS = [
  [/^$/, "home", "home", ""],
  [/^reports$/, "reports", "reports", ""], [/^reports\/(.+)$/, "reports", "report", ""],
  [/^people$/, "people", "people", "people"], [/^people\/signin$/, "people", "signin", "people"], [/^people\/blocked$/, "people", "blocked", "people"], [/^people\/(.+)$/, "person", "person", "people"],
  [/^library$/, "library", "library", "library"], [/^library\/title\/(.+)$/, "title", "title", "library"], [/^library\/downloads$/, "downloads", "downloads", "library"], [/^library\/rules$/, "downloads", "rules", "library"],
  [/^library\/room$/, "room", "room", "library"], [/^library\/drives$/, "drives", "drives", "library"], [/^library\/drives\/(.+)$/, "drives", "drive", "library"], [/^library\/add$/, "add", "add", "library"],
  [/^activity$/, "activity", "activity", "activity"], [/^activity\/time$/, "activity", "time", "activity"], [/^activity\/play$/, "activity", "playing", "activity"], [/^activity\/used$/, "activity", "used", "activity"],
  [/^server$/, "server", "server", "server"], [/^server\/checks$/, "server", "checks", "server"], [/^server\/repairs$/, "server", "repairs", "server"], [/^server\/backups$/, "backups", "backups", "server"],
  [/^server\/video$/, "machine", "video", "server"], [/^server\/network$/, "machine", "network", "server"], [/^server\/apps$/, "machine", "apps", "server"], [/^server\/clipwave$/, "machine", "clipwave", "server"], [/^server\/log$/, "machine", "log", "server"],
];
// the old page's addresses (a bookmark, an alert already on somebody's phone)
const OLD = { overview: "", moderation: "", downloads: "library/downloads", profiles: "people", analytics: "activity/time", history: "activity", actions: "server/repairs", logs: "server/log" };

const app = document.getElementById("app");
const seen = new Map(); // address → { data, ui, scroll }
let here = null;

const address = () => {
  const a = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  return a in OLD ? OLD[a] : a;
};
const find = (path) => {
  for (const [re, file, name, place] of SCREENS) { const m = path.match(re); if (m) return { file, name, place, args: m.slice(1) }; }
  return null;
};

const frame = () => h`
  <nav class="side" aria-label="Places"><a class="mark" href="#/"><img src="/icon-180.png" alt="" width="30" height="30">Aurora</a>
    <button type="button" class="find" data-do="search">${icon("find")}<span>Find anything</span><kbd>/</kbd></button>
    ${sideMenu()}</nav>
  <main id="main" tabindex="-1"></main>
  <nav class="dock" aria-label="Places"><i class="pool"></i>${dock()}</nav>
  <div id="quiet" role="status"></div>`;

const markPlace = (place, path) => {
  // (a film or a person has no line of its own: the place it belongs to is lit)
  const page = PLACES.some((p) => p.pages.some(([to]) => to === path));
  const mark = (a, on) => (on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  for (const a of app.querySelectorAll(".dock [data-place]")) mark(a, a.dataset.place === place);
  for (const a of app.querySelectorAll(".side [data-place]")) { mark(a, a.dataset.place === place && !page); a.parentNode.classList.toggle("in", a.dataset.place === place); }
  for (const a of app.querySelectorAll(".side [data-page]")) mark(a, a.dataset.page === path);
  const at = PLACES.findIndex((p) => p.to === place);
  app.querySelector(".pool").style.transform = `translateX(${at * 100}%)`;
};

// ---------- a screen ----------
class Screen {
  constructor(path, spot, def) {
    this.path = path; this.def = def; this.args = spot.args; this.place = spot.place;
    const k = seen.get(path) || { data: null, ui: {}, scroll: 0 };
    seen.set(path, k);
    this.kept = k;
    this.el = document.createElement("div");
    this.el.className = `screen t${PLACES.findIndex((p) => p.to === spot.place)}`;
    this.el.dataset.at = path;
    this.missed = [];
  }
  get data() { return this.kept.data; }
  get ui() { return this.kept.ui; }
  get live() { return here === this; }
  draw() {
    const d = this.def;
    const root = !d.up && d.up !== "";
    const title = typeof d.title === "function" ? d.title(this) : d.title;
    const top = d.bare ? h`<div class="top bare" data-k="top"><span class="grow"></span>${root ? h`<button type="button" class="round find-top" aria-label="Find anything" data-do="search">${icon("find")}</button>` : ""}</div>` : h`<div class="top" data-k="top">
      ${root ? "" : h`<a class="round" href="#/${d.up}" aria-label="Back" data-back>${icon("back")}</a>`}
      ${d.quiet ? h`<span class="grow"></span>` : h`<h1 class="grow">${title || ""}</h1>`}
      ${root ? h`<button type="button" class="round find-top" aria-label="Find anything" data-do="search">${icon("find")}</button>` : ""}</div>`;
    let body;
    if (this.data) body = d.view(this.data, this);
    else if (this.error) body = h`<div class="empty" data-k="error">${arc(this.error.status === 404 ? "" : "bad")}<p>${this.error.status === 404 ? this.error.message : this.error.status ? h`This did not open. ${this.error.message}` : "Aurora is not answering. This page keeps trying."}</p>${this.error.status === 404 ? "" : btn("again", "Try again", { cls: "glass" })}</div>`;
    else body = waiting(d.rows || 5);
    paint(this.el, h`${top}<div class="body ${this.data ? "" : "early"}" data-k="body">${body}</div>`);
    document.title = `${title || "…"} · Aurora admin`;
    if (d.after && this.data) d.after(this);
  }
  async load({ quiet = false } = {}) {
    if (this.busy) { this.more = true; return; }
    this.busy = true;
    try {
      const data = this.def.load ? await this.def.load(this) : {};
      this.kept.data = data;
      this.error = null;
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      this.error = e instanceof Fail ? e : new Fail("Something in this page broke.", 500);
      if (e.status === 403) return lock("Please sign in again.");
      if (this.data && !quiet && e.status) toast(e.message);
    } finally { this.busy = false; }
    for (const m of this.missed.splice(0)) this.hear(m);
    if (this.live) this.draw();
    if (this.more) { this.more = false; if (this.live) this.load({ quiet: true }); }
  }
  // What the server says by itself. The screen moves with it, or asks again shortly after
  // (many at once count as one). A word that comes while an answer is on its way is said
  // again over that answer: the answer may be the older of the two.
  hear(m) {
    if (this.busy) { this.missed.push(m); if (!this.data) return; }
    const d = this.def;
    if (d.heard && this.data && d.heard(m, this) === true) return;
    if (d.news && d.news.includes(m.type)) this.soon(/^client|history/.test(m.type) ? 2500 : 500);
  }
  again() { if (here) here.draw(); } // (whichever screen is open by now)
  back() { if (trail.length > 1) history.back(); else location.hash = `#/${this.def.up || ""}`; }
  // (the first reason sets the time: when something happens every second, waiting for quiet would be waiting for ever)
  soon(wait = 500) { this.t = this.t || setTimeout(() => { this.t = 0; if (this.live && !document.hidden) this.load({ quiet: true }); }, wait); }
}

// Home needs only the sheet that came with the page.
let sheets = null;
const styles = () => (sheets = sheets || new Promise((done) => {
  const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href: "/admin/more.css", onload: done, onerror: () => { sheets = null; done(); } });
  document.head.append(l);
}));

const go = async () => {
  if (!signedIn()) return;
  const path = address();
  const spot = find(path);
  if (!spot) { location.replace("#/"); return; }
  for (const d of document.querySelectorAll("dialog[open]")) d.close(); // (a phone's Back with a panel open)
  if (here) { here.kept.scroll = scrollY; if (here.def.leave) here.def.leave(here); }
  markPlace(spot.place, path);
  // (its file is usually here already; when not, the press still shows at once)
  // (gone elsewhere meanwhile: this one's waiting is over, and the other's page stays)
  const slow = setTimeout(() => { if (path !== address()) return; here = null; const m = document.getElementById("main"); if (m) { m.innerHTML = String(h`<div class="screen"><div class="top"></div>${waiting()}</div>`); scrollTo(0, 0); } }, 180);
  let def;
  try { [{ default: def }] = await Promise.all([import(`/admin/${spot.file}.js`), spot.file === "home" || styles()]); } catch (e) { console.error(e); toast("That screen could not be opened. Try again."); return; } finally { clearTimeout(slow); }
  if (path !== address()) return;
  def = def[spot.name];
  const back = trail.at(-2) === path;
  if (back) trail.pop(); else if (trail.at(-1) !== path) trail.push(path);
  const s = new Screen(path, spot, def);
  here = s;
  s.draw();
  const main = document.getElementById("main");
  main.replaceChildren(s.el);
  if (document.activeElement === document.body) main.focus({ preventScroll: true });
  scrollTo(0, back ? s.kept.scroll : 0);
  if (def.enter) def.enter(s);
  await s.load();
  if (back && s.live && Math.abs(scrollY - s.kept.scroll) > 40 && scrollY < 40) scrollTo(0, s.kept.scroll);
};
const trail = []; // the addresses that led here
history.scrollRestoration = "manual";
addEventListener("hashchange", go);

// Every button on every screen is a [data-do]; its screen's `on` does the work.
app.addEventListener("click", async (e) => {
  // (the arrow is the browser's Back when that leads there: the list is where it was left)
  if (here && e.target.closest("a[data-back]") && trail.at(-2) === here.def.up) { e.preventDefault(); return history.back(); }
  const el = e.target.closest("[data-do]");
  if (!el || el.hasAttribute("aria-busy")) return;
  const name = el.dataset.do;
  if (name === "search") return openSearch();
  if (name === "again") return here.load();
  const fn = here && here.def.on && here.def.on[name];
  if (!fn) return;
  e.preventDefault();
  const s = here;
  el.setAttribute("aria-busy", "true");
  try { await fn(el.dataset.id, s, el); } catch (err) { if (!(err instanceof Fail)) console.error(err); toast(err instanceof Fail ? err.message : "That did not work."); }
  el.removeAttribute("aria-busy");
});
for (const kind of ["input", "change"]) {
  app.addEventListener(kind, async (e) => {
    const el = e.target.closest(`[data-${kind}]`);
    const fn = el && here && here.def.on && here.def.on[el.dataset[kind]];
    if (!fn) return;
    try { await fn(el.type === "checkbox" ? el.checked : el.value, here, el); } catch (err) { toast(err.message); }
  });
}

const openSearch = async () => { await styles(); (await import("/admin/search.js")).open(); };
addEventListener("keydown", (e) => {
  if (!signedIn() || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.nodeName)) { e.preventDefault(); openSearch(); }
  else if (e.key === "Escape" && here && (here.def.up || here.def.up === "") && document.activeElement.nodeName !== "INPUT") location.hash = `#/${here.def.up}`;
});

// ---------- live ----------
// What the server says goes to the open screen (Screen.hear): it names what concerns it
// in `news`, and what it can take in without asking in `heard`.
let sock = null;
let joined = false;
const listen = () => {
  let ws;
  try { ws = sock = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`); } catch { return; }
  ws.onopen = () => subscribe(ws);
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (/^(profile|password)/.test(m.type)) forget("people");
    if (m.type === "library_updated") forget("titles");
    if (m.type === "profile_request_new") toast(`${m.request && m.request.name ? m.request.name : "Somebody"} wants to join`);
    if (m.type === "report_new") toast("Somebody reported a problem");
    const s = here;
    if (!s || document.hidden) return;
    // (the line was gone for a while: what was said meanwhile was not heard)
    if (m.type === "admin_ok") { if (joined) s.load({ quiet: true }); joined = true; }
    s.hear(m);
    // (what waits, in the menus)
    if (WAITS.test(m.type) && s.path) { forget("/api/admin/home"); waits(); }
  };
  ws.onclose = () => {
    if (!signedIn() || ws !== sock) return;
    if (here) here.soon(300); // (is Aurora still there? the page says so if not)
    setTimeout(() => { if (signedIn() && ws === sock) listen(); }, 5000);
  };
};
const WAITS = /^(profile_request_new|password_reset_request|report_new|download_new|healer_update)$/;
const waits = () => shared("/api/admin/home", 20000).then(fill).catch(() => {});
setInterval(() => {
  const s = here;
  if (!s || document.hidden || !signedIn()) return;
  if (s.def.tick && s.data) s.def.tick(s);
  const every = line.down ? 4 : s.def.every;
  s.age = (s.age || 0) + 1;
  if (every && s.age % every === 0) s.load({ quiet: true });
  // what waits, in the menus: Home asks for itself
  if (++beat % 120 === 0 && s.path && !line.down) waits();
}, 1000);
let beat = 0;
// (a phone lets go of a page's socket while it lies in the pocket)
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !here) return;
  if (here.def.every || here.def.news) here.load({ quiet: true });
  if (sock && sock.readyState > 1) listen();
});
for (const kind of ["offline", "online"]) addEventListener(kind, () => { if (here) here.load({ quiet: true }); });
line.watch = () => {
  const q = document.getElementById("quiet");
  if (!q) return;
  q.textContent = !line.down ? "" : navigator.onLine ? "Aurora is not answering. Trying again…" : "This device is offline. Trying again…";
  q.classList.toggle("on", !!line.down);
  if (here && here.data) here.draw();
};

// ---------- the password ----------
const lock = (said = "") => {
  usePassword(null);
  seen.clear();
  forget();
  here = null;
  if (sock) { sock.close(); sock = null; }
  for (const d of document.querySelectorAll("dialog")) d.remove();
  app.className = "locked";
  app.innerHTML = String(h`<form class="gate">${arc()}<h1>Aurora admin</h1>
    <input type="text" name="username" value="Aurora admin" autocomplete="username" tabindex="-1" aria-hidden="true">
    <label class="field"><span class="sr">Password</span><input type="password" name="password" placeholder="Password" autocomplete="current-password" enterkeyhint="go" required></label>
    <button class="btn white">Open</button><p class="said" role="alert">${said}</p></form>`);
  const form = app.querySelector("form");
  // (the name beside it is for a phone's password list: Face ID fills in this page's own password)
  const [input, button, note] = [form.querySelector("[name=password]"), form.querySelector("button"), form.querySelector(".said")];
  input.focus();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = input.value;
    if (!pw) return;
    button.setAttribute("aria-busy", "true");
    note.textContent = "";
    usePassword(pw);
    try {
      // (typed with the keyboard still on Hebrew: a header cannot carry those letters, so the
      // browser sends nothing, and that is not the server failing to answer)
      if (/[^\x00-\xff]/.test(pw)) throw new Fail("", 403);
      const home = await shared("/api/admin/home", 5000);
      useClock(home.summary.clock);
      unlock();
      fill(home);
    } catch (err) {
      usePassword(null);
      input.value = "";
      input.focus();
      note.textContent = err.status === 403 ? "That is not the password." : err.status === 429 ? err.message : err.status ? "Aurora answered with an error. Try again." : "Aurora is not answering. Try again in a moment.";
      form.classList.remove("no");
      requestAnimationFrame(() => form.classList.add("no"));
    }
    button.removeAttribute("aria-busy");
  });
};
const unlock = () => {
  app.className = "";
  app.innerHTML = String(frame());
  listen();
  // once the first screen is up, the other places are fetched so a tap opens them at once
  go().then(styles).then(() => { for (const f of ["live", "people", "library", "activity", "server", "person", "title", "reports"]) import(`/admin/${f}.js`).catch(() => {}); });
};

lock();
