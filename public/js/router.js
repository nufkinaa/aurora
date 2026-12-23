// Hash router. Routes render into #app; overlays (player) stack on top so
// Back works naturally on TVs.
import { $$, emptyState } from "./ui.js";
import { goTo } from "./back.js";
import { leavePlace, backToPlace } from "./place.js";

const routes = []; // {pattern: RegExp, render: fn(params)}
let appRoot;

export const route = (pattern, render) => {
  const names = [];
  const regex = new RegExp(
    "^" +
      pattern.replace(/:[a-zA-Z]+/g, (m) => {
        names.push(m.slice(1));
        return "([^/]+)";
      }) +
      "$"
  );
  routes.push({ pattern, regex, names, render });
};

// The page this one was reached from (null on a cold load), so a screen that
// "goes back" to a known place can use the browser's Back instead of pushing
// a second copy of that page onto the history.
let cameFromHash = null;
export const cameFrom = () => cameFromHash;

let coming = null; // set a moment ago: its page is drawn when the browser says it changed
export const navigate = (hash) => {
  navAt = performance.now();
  if (location.hash !== hash) goTo(coming = hash);
  else if (coming !== hash) render(); // (a second press on the same thing draws nothing twice)
};
// A film started from outside the page (a TV remote, a line that says it is ready): in place of
// the film that is on, so that Back does not start that one again.
export const playNext = (hash) => {
  if (!location.hash.startsWith("#/play/") || location.hash === hash) return navigate(hash);
  navAt = performance.now();
  // (what lies open over the film has an entry of its own: closed first, or that one would be replaced)
  const clear = (left) => {
    if (!left || !(history.state && history.state.over)) return location.replace(hash);
    let gone = false;
    const once = () => { if (!gone) { gone = true; clear(left - 1); } };
    addEventListener("popstate", () => setTimeout(once, 0), { once: true });
    setTimeout(once, 400);
    history.back();
  };
  clear(4);
};
// When the screen now being drawn was asked for (performance.now()): a press
// on Play is the moment the player's start-up is counted from (startline.js).
let navAt = 0;
export const navStartedAt = () => navAt;

const markNav = (hash) => {
  $$("[data-route]").forEach((a) => {
    const target = a.getAttribute("data-route");
    a.classList.toggle("active", target === hash || (target !== "#/" && hash.startsWith(target)));
  });
};

let current = { cleanup: null };
// Renders that overlap (a hashchange while a screen is still loading — Back
// from a title page that is still asking for its data, a re-render in
// place): each one cleared #app and then awaited its screen, so the older
// one, finishing later, appended a second live screen next to the newer
// (seen: two Search boxes after Back). Now each render draws into a host of
// its own (display: contents — no box of its own, so layout and the
// "#app .screen" selectors are unchanged); a newer render takes the old host
// out of #app, so whatever the older one still draws lands in a detached
// host, and when it finishes it is let go (its cleanup), never shown.
let renderSeq = 0;

// What a screen hung on something that OUTLIVES it — a listener on window or
// document, a subscription to the live socket — is let go when the screen is
// left. These used to be written to remove themselves "the next time the
// event arrives and finds the screen gone", and an event that never arrives
// (no download running; a phone, which sends no remote-control moves; a page
// nobody scrolls again) kept the listener for good — and through what it
// closes over, the whole screen: every title page, grid and Search ever
// opened stayed in memory. A
// screen's own `return () => …` is still the place for what its render
// function can reach; this is for code deep inside a screen, or shared by
// several, that has no way to hand a cleanup up to the router.
//   untilLeave(() => window.removeEventListener("scroll", onScroll));
//   const unsub = untilLeave(onMessage("download_update", …));
// -> the function it was given (so it can still be called earlier).
const leaving = new Set();
export const untilLeave = (undo) => {
  if (typeof undo === "function") leaving.add(undo);
  return undo;
};
// Timeouts that never outlive the screen: later(fn, ms) -> t, never(t) drops
// one, none() drops them all.
export const screenTimers = () => {
  const live = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { live.delete(t); fn(); }, ms); live.add(t); return t; };
  const never = (t) => { clearTimeout(t); live.delete(t); };
  const none = () => { for (const t of live) clearTimeout(t); live.clear(); };
  untilLeave(none);
  return { later, never, none };
};
const leave = () => {
  for (const undo of [...leaving]) {
    leaving.delete(undo);
    try { undo(); } catch {}
  }
};
export const _leaving = leaving; // (read-only, for tests)

// The code of a page did not come (a bad line): asked for once more, and if that
// was not enough the page says so.
const LOST = /dynamically imported module|Importing a module script failed/i;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (r, host, params) => {
  try { return await r.render(host, params); } catch (err) { if (!LOST.test(err && err.message)) throw err; }
  await pause(900);
  if (!host.isConnected) return null;
  try { return await r.render(host, params); } catch (err) {
    if (LOST.test(err && err.message) && host.isConnected) {
      host.replaceChildren(emptyState({ title: "This page didn't open", text: "The connection dropped on the way.", action: { label: "Try again", onclick: () => location.reload() } }));
    }
    throw err;
  }
};

const render = async () => {
  const hash = location.hash || "#/";
  const path = hash.replace(/^#/, "");

  for (const r of routes) {
    const m = path.match(r.regex);
    if (!m) continue;

    // Decode params BEFORE tearing down the current screen: a malformed
    // %-escape (e.g. "#/search/%") throws, and throwing after cleanup() left
    // the old screen visible but dead (listeners/timers already removed).
    const params = {};
    try {
      r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
    } catch {
      return navigate("#/");
    }

    if (typeof current.cleanup === "function") current.cleanup();
    current.cleanup = null;
    leave();

    appRoot.innerHTML = "";
    markNav(hash);
    window.scrollTo(0, 0);
    const t0 = performance.now();
    window.dispatchEvent(new CustomEvent("aurora-route-start", { detail: { pattern: r.pattern } })); // [analytics] which screen is being opened (the pattern, never an id)
    const my = ++renderSeq;
    const host = document.createElement("div");
    host.className = "route-host";
    host.style.display = "contents";
    appRoot.append(host);
    const drawn = open(r, host, params);
    untilLeave(backToPlace(host, hash));
    const cleanup = await drawn;
    if (my !== renderSeq) {
      // a newer render took #app while this one loaded: this screen is surplus
      host.remove();
      if (typeof cleanup === "function") { try { cleanup(); } catch {} }
      return;
    }
    if (typeof cleanup === "function") current.cleanup = cleanup;
    // Which screen painted and how long it took (the pattern, never an id) —
    // the usage stats listen for this. Measured to the next frame, so the
    // paint is in.
    requestAnimationFrame(() =>
      window.dispatchEvent(new CustomEvent("aurora-route", { detail: { pattern: r.pattern, ms: performance.now() - t0 } })));
    return;
  }

  // Unknown -> home
  navigate("#/");
};

export const startRouter = (root) => {
  appRoot = root;
  window.addEventListener("hashchange", (e) => {
    coming = null;
    // (a navigate() of a moment ago set it already, at the press itself)
    if (performance.now() - navAt > 1000) navAt = performance.now();
    try {
      cameFromHash = new URL(e.oldURL).hash || "#/";
    } catch {
      cameFromHash = null;
    }
    leavePlace(appRoot, cameFromHash);
    render();
  });
  render();
};
