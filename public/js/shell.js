// The frame round every screen: the bar (computers), the dock (phones, and
// tablets: on a wide one it is the rail at the left), the light that follows your pointer or finger, your face with the ring of what is on
// its way. The markup is in index.html, so it is there with the first paint;
// this file makes it answer.
import { $, $$, isTablet, hasRail } from "./ui.js";
import { cameFrom, navigate } from "./router.js";
import { fillAvatar } from "./avatar.js";
import { track } from "./usage.js";

const bar = $("#bar");
const dock = $("#dock");

// ---------- which place this is ----------
// The first word of the address, and the place it belongs to.
const PLACES = {
  "": "home", movies: "movies", movie: "movies", shows: "shows", show: "shows", list: "list", calendar: "list",
  search: "search", discover: "search", person: "search", downloads: "downloads", saved: "downloads",
  you: "you", preferences: "you", new: "you", wrapped: "you", taste: "you", household: "home", group: "you", choose: "search", franchise: "search",
};
const IN_DOCK = { movies: "browse", shows: "browse", search: "browse" }; // (a phone's; a tablet has them all)
const TOPS = new Set(["", "movies", "shows", "list", "search", "downloads"]); // what a place opens with; anything else is a page inside
let place = null;
const setPlace = (hash = location.hash) => {
  const word = hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  document.documentElement.classList.toggle("deep", !TOPS.has(word));
  // (a title or a person opened from somewhere keeps that place lit)
  if (word === "discover" || word === "movie" || word === "show" || word === "person") { if (place) return; }
  place = PLACES[word] ?? place ?? "home";
  for (const a of $$("[data-place]")) {
    const on = a.dataset.place === place || (a.closest("#dock") && a.dataset.place === (IN_DOCK[place] || place));
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (up) for (const home of homes) home();
};
let up = false; // (the light finds its place by itself the first time: the ResizeObserver below)
const homes = []; // the light of the bar and of the dock, sent back to the place you are in

// ---------- the bar leaves while you read down, and returns when you turn ----------
let last = 0;
let queued = false;
const onScroll = () => {
  queued = false;
  const y = Math.max(0, scrollY);
  bar.classList.toggle("moved", y > 40);
  if (Math.abs(y - last) < 8) return;
  bar.classList.toggle("away", y > last && y > 360);
  last = y;
};
addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(onScroll); } }, { passive: true });
const showBar = () => { bar.classList.remove("away"); last = Math.max(0, scrollY); };

// ---------- the light ----------
// It lies under the place you are in, slides to what you point at or press,
// and comes back when you leave.
const light = (box) => {
  const pool = document.createElement("i");
  pool.className = "pool";
  box.prepend(pool);
  let off = 0;
  let stood = false; // in the rail it lies beside a place, not under it
  const go = (a, near = true) => {
    clearTimeout(off);
    const stands = box === dock && hasRail();
    const fresh = !pool.classList.contains("lit") || stands !== stood;
    stood = stands;
    if (fresh) pool.style.transition = "opacity 200ms";
    pool.style.width = stands ? "" : `${a.offsetWidth}px`;
    pool.style.height = stands ? `${a.offsetHeight}px` : "";
    pool.style.transform = stands ? `translateY(${a.offsetTop}px)` : `translateX(${a.offsetLeft}px)`;
    if (fresh) { void pool.offsetWidth; pool.style.transition = ""; }
    pool.classList.add("lit");
    pool.classList.toggle("near", near);
  };
  const home = () => {
    const a = $$("[aria-current]", box).find((x) => x.offsetWidth);
    if (a) go(a, false); else pool.classList.remove("lit", "near");
  };
  const away = (ms) => { clearTimeout(off); off = setTimeout(home, ms); };
  homes.push(home);
  // (the letters arrive, the window changes: the words are elsewhere)
  new ResizeObserver(home).observe(box);
  const item = (e) => e.target.closest("a, button");
  box.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse" && item(e)) go(item(e)); });
  box.addEventListener("pointerdown", (e) => { if (item(e)) go(item(e)); });
  box.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") away(420); });
  box.addEventListener("pointercancel", () => away(0));
  box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") away(60); });
};

// ---------- your face, and what is on its way ----------
export const paintFace = (profile) => {
  dock.classList.toggle("kids", !!profile?.kids); // (Children mode has no downloads)
  for (const a of $$(".face .avatar")) {
    if (profile) fillAvatar(a, profile);
    else a.replaceChildren();
  }
};
// share: 0..1 of everything on its way, or null; news: something landed or is new
export const paintBusy = ({ share = null, news = false, label = "" } = {}) => {
  for (const f of $$(".face")) {
    f.classList.toggle("busy", share !== null);
    if (share !== null) f.querySelector(".ring").style.setProperty("--done", Math.max(0.03, share));
    f.classList.toggle("news", !!news);
  }
  for (const n of $$("[data-busy-label]")) n.textContent = label;
};

// ---------- the search field in the bar ----------
// The search screen listens to it (`aurora-find` {q} while typing,
// `aurora-find-go` {q} on Enter) and writes into it; phones have the screen's
// own field instead.
const find = $("#find");
const send = (name, q) => dispatchEvent(new CustomEvent(name, { detail: { q } }));
const onSearch = () => /^#\/search/.test(location.hash);
export const wideField = () => (find && find.offsetParent !== null ? find : null);
const ownField = () => $("#find-own")?.focus({ preventScroll: true });

export const initShell = ({ onFace }) => {
  light($("#tabs"));
  light(dock);
  $("#face").addEventListener("click", (e) => onFace(e.currentTarget, e.isTrusted && e.detail === 0));
  for (const box of [bar, dock]) box.addEventListener("click", (e) => {
    const a = e.target.closest("[data-place]");
    if (!a) return;
    // (a tablet's You is the menu a computer has behind your face)
    if (a.dataset.place === "you" && isTablet()) { e.preventDefault(); return onFace(a, e.isTrusted && e.detail === 0); }
    track("nav", { to: a.getAttribute("href") });
    // The place you are already in: back to its top, as every phone app does.
    if (a.getAttribute("href") !== (location.hash || "#/")) return;
    e.preventDefault();
    scrollTo({ top: 0, behavior: "smooth" });
    if (a.dataset.place === "search") ownField(); // (Search once more is the keyboard)
  });
  $("#back").addEventListener("click", () => (cameFrom() ? history.back() : navigate("#/")));
  // What only a tablet needs comes when it is one.
  let tablet = false;
  const forTablet = (e) => { if (!tablet && isTablet()) { tablet = true; import("./tablet.js").then((m) => { if (e) m.again(true); }).catch(() => { tablet = false; }); } }; // (e: it has just become one)
  addEventListener("resize", forTablet);
  forTablet();
  addEventListener("hashchange", () => { setPlace(); showBar(); });
  addEventListener("aurora-route-start", () => setPlace()); // (an address put in the place of another tells nobody)
  // "/" is the search, from anywhere that is not a field
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "") || document.querySelector(".ui-overlay, .player")) return;
    e.preventDefault();
    if (wideField()) { find.focus(); find.select(); }
    else if (onSearch()) ownField();
    else { location.hash = "#/search"; addEventListener("aurora-route", ownField, { once: true }); }
  });
  // Typing in the bar opens the search with the first letter; a press on the
  // field opens it at once (what others look for is worth seeing). Reaching
  // it with Tab alone goes nowhere.
  const word = () => find.value;
  const toSearch = () => { if (!onSearch()) location.hash = "#/search"; };
  find.addEventListener("input", () => { toSearch(); send("aurora-find", word()); });
  find.addEventListener("pointerup", toSearch);
  find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); toSearch(); send("aurora-find-go", word()); }
    else if (e.key === "Escape" && find.value) { e.preventDefault(); e.stopPropagation(); find.value = ""; send("aurora-find", ""); }
    else if (e.key === "Escape") find.blur();
  });
  addEventListener("hashchange", () => { if (!onSearch()) { find.value = ""; if (document.activeElement === find) find.blur(); } });
  // a phone's keyboard is up: the dock steps aside
  const typing = (on) => document.documentElement.classList.toggle("typing", on);
  document.addEventListener("focusin", (e) => { if (e.target.matches("input:not([type=checkbox]):not([type=range]), textarea")) typing(true); });
  document.addEventListener("focusout", () => typing(false));
  setPlace();
  up = true;
  onScroll();
};
