// Small DOM + formatting helpers shared by every screen.
import { lite } from "./net.js";
import { trailToast } from "./trail.js"; // [report trail] the words of every toast shown
import { blurOf } from "./blur.js";
import { warmOffer, warmReset, warmGo } from "./warm.js";
import { navIcon } from "./navicons.js";

export const $ = (sel, root = document) => root.querySelector(sel);

// focus.js touches `document` at load, and this module is also imported by
// the test runner — so the focus scope is reached lazily (the app has it
// loaded already; the import resolves from cache).
const focusMod = () => import("./focus.js");
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Did this person ask their device for less motion? */
export const reducedMotion = () => {
  try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

// el("div", {class: "card", onclick: fn}, child1, child2...)
export const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2), v);
    } else if (k === "class") {
      node.className = v;
    } else if (k === "html") {
      node.innerHTML = v;
    } else if (k === "style" && typeof v === "object") {
      Object.assign(node.style, v);
    } else {
      node.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(child));
  }
  return node;
};

// A change of state on a page — X-Ray taking over a title, a list unfolding,
// another season's episodes — as one cross-fade instead of a cut: the browser
// photographs the page, `fn` changes it, and the two are dissolved (the View
// Transitions API). Where that does not exist, or motion is unwanted, `fn`
// simply runs.
export const smooth = (fn) => {
  if (typeof document === "undefined" || !document.startViewTransition || reducedMotion()) return void fn();
  try {
    // A second transition starting before this one finishes rejects its
    // promises ("Transition was skipped") — the DOM change still happens, so
    // that is not an error worth an unhandled rejection.
    const t = document.startViewTransition(fn);
    for (const k of ["ready", "finished", "updateCallbackDone"]) if (t && t[k] && t[k].catch) t[k].catch(() => {});
  } catch {
    fn();
  }
};

// A small tap you can feel, for the moments a press "lands" — a hold opening
// a card's peek, a sheet settling on a stop. Android has navigator.vibrate.
// iPhones do not, but Safari clicks its own haptic when a switch control is
// toggled, so one is toggled off-screen (the trick the ios-haptics library
// uses; iOS 17.4+). Where neither exists, nothing happens.
// On iPhones the switch only clicks while the page holds a "user activation"
// — the moments right after a finger lifts or a key goes down. A hold (the
// finger still down) has none, which is why peek's hold used to feel like
// nothing there: `hapticOnRelease()` is for that — it arms a tap that fires
// at the next pointer-up.
let hapticInput = null;
const iosTick = () => {
  if (!hapticInput) {
    const label = document.createElement("label");
    label.setAttribute("aria-hidden", "true");
    label.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
    hapticInput = document.createElement("input");
    hapticInput.type = "checkbox";
    hapticInput.setAttribute("switch", "");
    hapticInput.tabIndex = -1;
    label.append(hapticInput);
    document.body.append(label);
  }
  hapticInput.click();
};
const canVibrate = () => { try { return typeof navigator.vibrate === "function"; } catch { return false; } };
export const haptic = (ms = 12) => {
  try {
    if (canVibrate()) return void navigator.vibrate(ms);
  } catch {}
  try { iosTick(); } catch {}
};
let releaseArmed = false;
export const hapticOnRelease = (ms = 12) => {
  if (canVibrate()) return void haptic(ms); // Android can tap right now
  if (releaseArmed) return;
  releaseArmed = true;
  const fire = () => {
    releaseArmed = false;
    window.removeEventListener("pointerup", fire, true);
    window.removeEventListener("touchend", fire, true);
    try { iosTick(); } catch {}
  };
  window.addEventListener("pointerup", fire, true);
  window.addEventListener("touchend", fire, true);
  setTimeout(() => { if (releaseArmed) fire(); }, 2500);
};

// text into a piece of markup
export const escapeHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const svg = (paths, attrs = "") =>
  `<svg viewBox="0 0 24 24" fill="currentColor" ${attrs}>${paths}</svg>`;

export const icons = {
  // X-Ray: a scan frame around a figure
  xray: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V5.500A1.500 1.500 0 015.500 4H8M16 4h2.500A1.500 1.500 0 0120 5.500V8M20 16v2.500a1.500 1.500 0 01-1.500 1.500H16M8 20H5.500A1.500 1.500 0 014 18.500V16"/><circle cx="12" cy="10" r="2.500"/><path d="M7.500 16.500c.800-2 2.400-3 4.500-3s3.700 1 4.500 3"/></svg>',
  // Play: a triangle with properly round corners — a filled shape plus a
  // round-joined outline of the same colour, which is what rounds it (elia:
  // "more rounded and friendly but not too much"). Trailer has its own icon
  // now (`clapper`), so the two no longer look like the same button twice.
  play: svg('<path d="M9.3 6.7v10.6L17.8 12z" stroke="currentColor" stroke-width="3.3" stroke-linejoin="round"/>'),
  // Trailer: the clapperboard — slate, striped arm lifted for "take one"
  clapper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.6 11h16.8v7.4a1.8 1.8 0 0 1-1.8 1.8H5.400a1.8 1.8 0 0 1-1.8-1.8z"/><path d="M3.6 11 2.800 7.300a1.200 1.200 0 0 1 .9-1.450l13.900-3.050a1.200 1.200 0 0 1 1.430.920l.570 2.600z"/><path d="m7.300 5.050 2.500 3.800M12 4l2.500 3.800"/></svg>',
  pause: svg('<rect x="6" y="4" width="4.4" height="16" rx="1.4"/><rect x="13.6" y="4" width="4.4" height="16" rx="1.4"/>'),
  back: svg('<path d="M15.5 4.5 8 12l7.5 7.5-1.8 1.8L4.4 12l9.3-9.3z"/>'),
  // Thinner than `back` on purpose: these sit on top of artwork in the row
  // scrollers, where the chunky arrow reads as a control you must press rather
  // than a hint that there is more to the side.
  chevronLeft: svg('<path d="M14.7 5.3 8 12l6.7 6.7 1.4-1.4L10.8 12l5.3-5.3z"/>'),
  chevronRight: svg('<path d="M9.3 5.3 7.9 6.7 13.2 12l-5.3 5.3 1.4 1.4L16 12z"/>'),
  plus: svg('<path d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z"/>'),
  // Recommend (to someone in the household): a paper plane
  recommend: svg('<path d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2 15 12 3.4 13.8z"/>'),
  check: svg('<path d="M9.6 16.4 5.2 12l-1.7 1.7 6.1 6.1L20.5 9l-1.7-1.7z"/>'),
  // Close / remove: two round-ended strokes (the story player's own ✕,
  // js/play/story.js). Sized in em so it takes the place of the typed ✕ it
  // replaced without its button changing; a press lands on the button itself.
  close: '<svg viewBox="0 0 24 24" width="1.35em" height="1.35em" fill="none" aria-hidden="true" focusable="false" pointer-events="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  cc: svg('<path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V6h16v12zM6 10h2v2H6v-2zm0 4h8v2H6v-2zm10 0h2v2h-2v-2zm-6-4h8v2h-8v-2z"/>'),
  forward10: svg('<path d="M12 3V1.8L16.2 5 12 8.2V6c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6h2c0 4.4-3.6 8-8 8s-8-3.6-8-8 3.6-8 8-8z"/><text x="8.2" y="15.5" font-size="7.5" font-weight="800" fill="currentColor">10</text>'),
  back10: svg('<path d="M12 3V1.8L7.8 5 12 8.2V6c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z"/><text x="8.2" y="15.5" font-size="7.5" font-weight="800" fill="currentColor">10</text>'),
  next: svg('<path d="M6 18l8.500-6L6 6v12zM16 6v12h2V6h-2z"/>'),
  pip: svg('<path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z"/>'),
  // AirPlay: a screen with the triangle rising into it
  airplay: svg('<path d="M6 22h12l-6-6-6 6zM21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h4v-2H3V5h18v12h-4v2h4c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"/>'),
  fullscreen: svg('<path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>'),
  speed: svg('<path d="M20.4 8.6a10 10 0 1 0 1.1 4.6h-2a8 8 0 1 1-.9-3.7l-3.4 3.4a2.5 2.5 0 1 0 1.4 1.4l5.6-5.6-1.8-.1z"/>'),
  download: svg('<path d="M12 3v10.6l-3.8-3.8-1.4 1.4L12 17.4l5.2-6.2-1.4-1.4-2.8 3.8V3h-2zM5 19h14v2H5z"/>'),
  // Onto YOUR machine, as opposed to onto the server — a screen with an arrow
  // landing in it, so the two downloads on a page can't be mistaken for one.
  downloadDevice: svg(
    '<path d="M21 2H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7v2H7v2h10v-2h-3v-2h7a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm0 14H3V4h18v12z"/>' +
      '<path d="M11 6h2v3.2h2.2L12 13 8.8 9.2H11V6z"/>',
  ),
  // Film vs series, for the card tags. Both have to survive at 11px on top of
  // artwork, so they are told apart by SILHOUETTE rather than by detail: a strip
  // with a notched top edge against a clean screen on a stand. Detail finer than
  // this (sprocket holes, a clapper hinge) turns to mush at that size.
  film: svg(
    '<path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4h-4z"/>',
  ),
  series: svg('<rect x="2" y="4" width="20" height="13" rx="2"/><rect x="8" y="19" width="8" height="2" rx="1"/>'),
  search: svg('<path d="M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5-5-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z"/>'),
  info: svg('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/>'),
  gear: svg('<path d="M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4l-.3 2.5a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1l.3 2.5h4l.3-2.5a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4-2-1.6zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1)"/>'),
  volume: svg('<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>'),
  volumeOff: svg('<path d="M3 9v6h4l5 5V4L7 9H3zm18.5 3-2.2-2.2-1.4 1.4 2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2 2.2 2.2 1.4-1.4-2.2-2.2 2.2-2.2-1.4-1.4-2.2 2.2z" transform="scale(0.92)"/>'),
};

// Route external artwork through the server's disk cache (/img/ext): repeat
// loads become LAN-instant and browsing survives a flaky internet. Local
// /img/... URLs and unknown hosts pass through untouched — the server
// enforces the same allow-list.
const PROXY_ART_HOSTS = new Set([
  "image.tmdb.org",
  "images.metahub.space",
  "live.metahub.space",
  // Episode stills (a series page's list). These were the one kind of picture
  // still fetched by the browser straight from the catalogue's own host: a
  // second connection to open on a thin line, nothing kept by the server, and
  // an outside party told which series this household is looking at. Same
  // bytes, now through the server's cache like every other picture.
  "episodes.metahub.space",
  "static.tvmaze.com",
  "commons.wikimedia.org",
  "upload.wikimedia.org",
]);
// `w` (optional): the widest the picture will be drawn, in CSS px. The server
// answers with a variant no wider than ~2× that (imgvariant.js) — a poster
// drawn 150px wide on a phone doesn't need a 200 KB scan. Local library
// covers (/img/<id>) and proxied catalogue art both take it; stills, frames
// and unknown hosts pass through untouched.
// `full` (artUpgrade.js): the address the picture deserves regardless of the
// line — the one the idle-time upgrade swaps in later.
const ART_MAX = 1920;
export const artUrl = (u, w, { full = false } = {}) => {
  if (!u || typeof u !== "string") return u;
  // On a slow line (net.js) the picture is asked for at the size it is drawn,
  // not at the screen's 2–3× density: about a third of the bytes, and on a
  // phone-sized poster the difference is hard to see.
  const density = lite() && !full ? 1 : Math.min(2, window.devicePixelRatio || 1);
  // 1920: as wide as the catalogue's backdrops come. (This stopped at 1280
  // until 1.6.81, and the billboard — drawn ~2100px wide on a 1080p monitor,
  // more on a scaled laptop — was that picture stretched: elia's "the hero
  // always has low res photos".)
  const wq = w ? `w=${Math.min(ART_MAX, Math.round(w * density))}` : "";
  if (u.startsWith("/img/")) {
    // library covers and the cached metadata posters; stills/frames untouched
    return wq && /^\/img\/(?:meta\/)?[A-Za-z0-9._-]+$/.test(u) ? `${u}?${wq}` : u;
  }
  if (!u.startsWith("https://")) return u;
  try {
    if (PROXY_ART_HOSTS.has(new URL(u).host))
      return "/img/ext?u=" + encodeURIComponent(u) + (wq ? `&${wq}` : "");
  } catch {}
  return u;
};

// The catalogue hands out covers as its SMALL poster (300×450): right for a
// card, and what a portrait phone's whole hero was painted with — stretched
// over 1,200 device pixels (elia 2026-10-11: "the hero photos look really low
// res especially on mobile", on a gigabit line). The same poster exists at
// 780×1170; a hero asks for that one. Any other address is returned as it is.
export const heroCover = (u) =>
  typeof u === "string" && /^https:\/\/[a-z0-9.-]*metahub\.space\/poster\/(small|medium)\//.test(u)
    ? u.replace(/\/poster\/(small|medium)\//, "/poster/large/")
    : u;
// Is the poster what this screen's hero shows (the portrait rule in CSS)?
export const heroShowsPoster = () => {
  try { return matchMedia("(max-width: 900px) and (orientation: portrait)").matches; } catch { return false; }
};

// How wide a full-bleed hero backdrop is worth fetching for this screen.
// (CSS pixels — artUrl multiplies by the screen's density and stops at the
// source's own 1920.)
export const heroArtWidth = ({ full = false } = {}) => Math.min(lite() && !full ? 780 : ART_MAX, window.innerWidth);

// A poster <img> that can never strand a grey tile. Browsers never retry a
// failed image on their own, so one transient CDN hiccup used to leave a
// blank card until the next full render (elia's grey-poster report). One
// cache-busted retry covers the transient case; a second failure swaps in
// the same titled fallback tile the no-artwork path uses.
// `eager`: the card sits in the first screenful of its row, so the browser
// may fetch it at once instead of waiting for the lazy-load margin (which on
// a phone is what let the third card of every row arrive late).
// The backup-poster URL for a title we know the IMDb id of (the server
// resolves it through its chain of other sources — media/posterfallback.js).
export const backupPosterUrl = (item) =>
  item && /^tt\d+$/.test(String(item.imdbId || ""))
    ? `/img/poster/${item.imdbId}?type=${item.type === "show" ? "show" : "movie"}` +
      (item.title || item.showTitle ? `&t=${encodeURIComponent(String(item.showTitle || item.title).slice(0, 80))}` : "") +
      (item.year ? `&y=${encodeURIComponent(item.year)}` : "")
    : null;

// ---------- the pictures on screen first ----------
// A screen that has just been opened asks for its pictures all at once: the
// billboard, the few cards in view, and — because the browser's lazy-load
// reaches 1250–2500 px past the screen on a phone line — every card of the
// next eight or so shelves, plus the shelves' first cards marked eager for a
// screen taller than a phone's. On a slow line they all share it, and the
// pictures the person is looking at arrive last among equals (a phone on
// 3G: ~33 posters, ~0.8 MB, in flight before the first shelf was in).
//
// So while a screen's first pictures are on their way, the others wait:
// a poster that is not yet known to this page is created without its
// address. The moment it is known to be in view it gets it, at high
// priority, and the screen waits for it — known three ways: the screen says
// so as soon as its first part is placed (home.js `releaseInView`, in the
// same task, as an eager card was always asked for at once); a
// ResizeObserver, inside the first frame that lays it out (where the
// browser's own lazy-load would have decided); an IntersectionObserver, for
// one that comes into view later. Once every picture in view — and the
// billboard's, home.js `pictureWait` — has arrived (or failed), everything
// that waited is given its address, exactly as it would have had it before:
// a lazy one then loads by the browser's own rule, an eager one at once.
// Nothing is drawn differently, only asked for later: a waiting poster shows
// what a poster on its way always showed (its placeholder). The person
// touching anything (a scroll, a tap, a key) lets everything go at once, so
// scrolling meets the same lazy-load as ever; and a screen whose pictures
// stall lets go after 15 s without progress. Work that fetches
// pictures nobody is looking at yet (the title prefetch's art, the idle hero
// upgrade, the nav tint's probe) waits for the same moment (`afterPictures`).
// (a desktop billboard on a slow 3G line is ~200 KB: 5–10 s on its own, so
// "stalled" is measured generously)
const PIC_STALL_MS = 15000; // nothing arrived for this long: let everything go
const PIC_EMPTY_MS = 12000; // a screen that has shown no picture yet (its data on the way)
const PIC_MAX_MS = 30000; // and never hold longer than this
const pic = {
  open: true,
  held: new Map(), // img -> its start()
  unseen: new Set(), // observed, no answer from the observer yet
  pending: new Set(), // in view and on its way
  waits: 0, // other first-screen pictures (the billboard's)
  after: [],
  known: new Set(), // addresses this page has shown: the memory cache has them
  io: null,
  ro: null,
  raf: 0,
  stall: 0,
  max: 0,
};
const picOpen = () => {
  if (pic.open) return;
  pic.open = true;
  clearTimeout(pic.stall);
  clearTimeout(pic.max);
  pic.max = 0;
  if (pic.raf) cancelAnimationFrame(pic.raf);
  pic.raf = 0;
  if (pic.io) pic.io.disconnect();
  if (pic.ro) pic.ro.disconnect();
  const go = [...pic.held.values()];
  pic.held.clear();
  pic.unseen.clear();
  pic.pending.clear();
  pic.waits = 0;
  for (const start of go) start();
  const after = pic.after.splice(0);
  for (const fn of after) { try { fn(); } catch {} }
  // (and now the pictures further down the page, a few at a time — warm.js)
  warmGo();
};
const picProgress = () => {
  clearTimeout(pic.stall);
  if (pic.open) return;
  const busy = pic.held.size || pic.pending.size || pic.waits;
  pic.stall = setTimeout(picOpen, busy ? PIC_STALL_MS : PIC_EMPTY_MS);
  // (the longest hold counts from the first picture held)
  if (busy && !pic.max) pic.max = setTimeout(picOpen, PIC_MAX_MS);
};
const picCheck = () => {
  if (!pic.open && !pic.unseen.size && !pic.pending.size && !pic.waits) picOpen();
};
// A screen is being opened: hold what it does not show (router.js
// "aurora-route-start", and the first screen at load).
const picClose = () => {
  warmReset(); // (what the last screen still wanted ahead is dropped)
  if (typeof IntersectionObserver === "undefined") return warmGo();
  if (!pic.open) return picProgress();
  pic.open = false;
  clearTimeout(pic.max);
  pic.max = 0;
  picProgress();
  if (!pic.io) pic.io = new IntersectionObserver(picSeen);
  if (!pic.ro && typeof ResizeObserver !== "undefined") pic.ro = new ResizeObserver(picLaidOut);
};
// The first layout of a held poster: is it in view? A ResizeObserver's
// callback runs inside the frame, right after its layout — the moment the
// browser's own lazy-load would decide — so the answer costs no layout of
// its own (the observer's answer only comes a task later).
const picLaidOut = (entries) => {
  if (pic.open) return;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  for (const e of entries) {
    const img = e.target;
    pic.ro.unobserve(img);
    if (!pic.held.has(img)) continue;
    const b = img.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < vh && b.right > 0 && b.left < vw)) continue;
    // (a shelf clips the cards past its own edges)
    const clip = img.closest(".row-scroller");
    const c = clip ? clip.getBoundingClientRect() : null;
    if (c && (b.right <= c.left || b.left >= c.right)) continue;
    picRelease(img);
  }
  picCheck();
};
// The IntersectionObserver's answers: a held poster that has come into view
// (a scroll put back by the screen, a shelf that grew above it). Its own
// callback is an ordinary task, which on a busy phone waits behind the rest
// of the screen being built (Home's shelves, one task each), so its records
// are also taken on each animation frame while anything is held (picSweep).
const picSeen = (entries) => {
  for (const e of entries) {
    const img = e.target;
    pic.unseen.delete(img);
    if (!e.isIntersecting) continue;
    picRelease(img);
  }
  picCheck();
};
// A held poster that is in view: its address now, at high priority, and the
// screen waits for it.
const picRelease = (img) => {
  const start = pic.held.get(img);
  if (!start) return;
  pic.held.delete(img);
  pic.unseen.delete(img);
  pic.io.unobserve(img);
  if (pic.ro) pic.ro.unobserve(img);
  pic.pending.add(img);
  const done = () => {
    img.removeEventListener("load", done);
    img.removeEventListener("error", done);
    if (pic.pending.delete(img)) { picProgress(); picCheck(); }
  };
  img.addEventListener("load", done);
  img.addEventListener("error", done);
  img.fetchPriority = "high";
  start();
};
const picSweep = () => {
  pic.raf = 0;
  if (pic.open || !pic.io) return;
  picSeen(pic.io.takeRecords());
  // (while anything still waits: a held poster can come into view later — a
  // scroll put back by the screen, a shelf that grew above it)
  if (!pic.open && (pic.held.size || pic.waits)) pic.raf = requestAnimationFrame(picSweep);
};
// A screen that knows its first pictures are placed (home.js, right after its
// first shelves): the held ones in view get their address now, in the same
// task — the observer's answer comes with the next frame, which on a busy
// phone is a few hundred ms away, and a card marked eager was always asked
// for at once. One layout, which the next frame would have done anyway; none
// at all when nothing in `root` is held (a revisit: the pictures are known).
export const releaseInView = (root) => {
  if (pic.open || !root || !pic.held.size) return;
  const imgs = [...root.querySelectorAll("img")].filter((im) => pic.held.has(im));
  if (!imgs.length) return;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  for (const im of imgs) {
    const b = im.getBoundingClientRect();
    if (b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < vh && b.right > 0 && b.left < vw) picRelease(im);
  }
};
// Another first-screen picture to wait for (an Image, or a promise).
export const pictureWait = (what) => {
  if (pic.open || !what) return;
  pic.waits++;
  if (pic.waits === 1) picProgress();
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    if (pic.open) return;
    pic.waits = Math.max(0, pic.waits - 1);
    picProgress();
    picCheck();
  };
  if (typeof what.then === "function") what.then(done, done);
  else if (what.complete) done();
  else { what.addEventListener("load", done, { once: true }); what.addEventListener("error", done, { once: true }); }
};
// Are the pictures on screen in (nothing is being held)?
export const picturesIn = () => pic.open;
// Run `fn` once the pictures on screen are in (at once if they are).
export const afterPictures = (fn) => {
  if (pic.open) fn();
  else pic.after.push(fn);
};
// Can the person see this poster right now? (A shelf further down the page,
// a card past its shelf's edge, a shelf the browser is not drawing yet: no.)
const inSight = (img) => {
  try {
    if (!img.isConnected) return false;
    // (a shelf far from the screen is not laid out at all — content-visibility)
    if (img.checkVisibility && !img.checkVisibility({ contentVisibilityAuto: true })) return false;
    const b = img.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0)) return false;
    if (b.bottom <= 0 || b.top >= window.innerHeight || b.right <= 0 || b.left >= window.innerWidth) return false;
    const clip = img.closest(".row-scroller");
    const c = clip ? clip.getBoundingClientRect() : null;
    return !(c && (b.right <= c.left || b.left >= c.right));
  } catch { return true; }
};

if (typeof window !== "undefined" && window.addEventListener && typeof document !== "undefined") {
  picClose(); // the first screen
  window.addEventListener("aurora-route-start", picClose);
  for (const ev of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    window.addEventListener(ev, picOpen, { capture: true, passive: true });
  }
}

// `backup`: a second address to try (the backup poster) once the first has
// failed twice — only then does the titled tile take over.
export const posterImg = (src, title, cls = "card-poster", fallbackCls = "card-fallback", { w = null, eager = false, backup = null } = {}) => {
  // Blur-up (2026-10-07): when the server sent this picture's 16px
  // placeholder, the slot shows it at once — stretched, it is the poster's
  // colours and rough shape — and the real picture sharpens over it. No
  // placeholder: the fade-in this always had.
  const blur = blurOf(src);
  src = artUrl(src, w);
  // (held: see "the pictures on screen first" above — its address comes later)
  const hold = !pic.open && !!src && !pic.known.has(src);
  const img = el("img", { class: cls + (blur ? " img-blurup" : " img-fade"), src: hold ? null : src, loading: eager ? "eager" : "lazy", decoding: "async", alt: "" });
  if (blur) img.style.backgroundImage = `url("${blur}")`;
  // Fade in on decode instead of popping — but ONLY when the picture took a
  // moment to arrive. One that lands within a few frames came from the
  // cache, and fading THAT in made every revisit of Home look like the rows
  // were loading again (elia: "the list takes time to look ok"). Cached
  // images can even be complete before this handler attaches.
  // The same goes for a picture that arrives while its card is out of sight
  // (further down the page, past its shelf's edge): there is nothing to
  // sharpen in front of anyone, and a card that scrolls into view half-way
  // through its fade is what made a brisk scroll look like the page was
  // still loading (2026-11-10). Only a picture that lands in front of the
  // person comes into focus.
  let t0 = performance.now();
  const reveal = () => {
    // (`img-late`: it did take a moment — glass.css keeps such a poster's
    // place in its card's stacking order as it always was)
    const late = performance.now() - t0 >= 120;
    if (late) img.classList.add("img-late");
    if (!late || !inSight(img)) img.classList.add("img-now");
    img.classList.add("img-in");
    if (pic.known.size > 3000) pic.known.clear();
    pic.known.add(src);
    // the placeholder has done its job; a see-through PNG must not show it
    if (blur) setTimeout(() => { img.style.backgroundImage = ""; }, 500);
  };
  img.onload = reveal;
  // (a lazy one may be asked for before the scroll reaches it — warm.js;
  // offered once it has its address)
  const ahead = () => { if (!eager && src && !img.classList.contains("img-in")) warmOffer(img); };
  if (hold) {
    pic.held.set(img, () => {
      t0 = performance.now();
      img.src = src;
      if (img.complete && img.naturalWidth > 0) reveal();
      ahead();
    });
    pic.unseen.add(img);
    if (pic.held.size === 1) picProgress(); // (the stall clock: from now)
    pic.io.observe(img);
    if (pic.ro) pic.ro.observe(img);
    if (!pic.raf) pic.raf = requestAnimationFrame(picSweep);
  } else {
    if (img.complete && img.naturalWidth > 0) reveal();
    ahead();
  }
  let retried = false;
  img.onerror = () => {
    if (!retried) {
      retried = true;
      setTimeout(() => {
        if (img.isConnected)
          img.src = src + (src.includes("?") ? "&" : "?") + "r=" + Date.now();
      }, 1500);
      return;
    }
    if (backup && backup !== src && !img.dataset.backup) {
      img.dataset.backup = "1";
      img.src = backup;
      return;
    }
    // (the words in a span of their own: a tile can clamp them — personSheet)
    img.replaceWith(el("div", { class: fallbackCls }, el("span", {}, title || "")));
  };
  return img;
};

// The window's width (innerWidth), for code that runs while a screen is being
// built. On a phone, reading innerWidth lays the page out first (Chrome sizes
// a phone's viewport from its content), so a question asked once per shelf
// laid Home out again after every shelf it added. The answer only changes
// when the window does: it is read once, and again after each resize.
let widthNow = 0;
export const viewWidth = () => widthNow || (widthNow = window.innerWidth);
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("resize", () => { widthNow = 0; }, { capture: true, passive: true });
}

// A CSS animation that runs for ever (the greeting's shine on Home) is a
// frame of main-thread work 60 times a second for as long as it exists —
// also while it is scrolled far out of sight. It is held while its element
// is more than a screen away, and let go at the very point it would have
// reached had it never stopped (its start time is kept and given back), so
// whatever is on screen is the same frame for frame. The margin is a whole
// screen so that it is running again before it can come into view.
// -> stop(): no more holding (anything held plays on, at its own phase).
export const holdWhileOffscreen = (node) => {
  if (typeof IntersectionObserver === "undefined" || !node || !node.getAnimations) return () => {};
  const held = new Map(); // animation -> the start time it had
  let shown = true;
  const apply = () => {
    for (const a of node.getAnimations()) {
      // (between play and pause there is a frame; decide once it has settled)
      if (a.pending) { a.ready.then(apply, () => {}); continue; }
      if (!shown && a.playState === "running" && a.startTime != null && a.playbackRate === 1) {
        held.set(a, a.startTime);
        a.pause();
      } else if (shown && held.has(a)) {
        const start = held.get(a);
        held.delete(a);
        if (a.playState === "paused") a.startTime = start; // plays again, where it would be
      }
    }
  };
  const io = new IntersectionObserver((entries) => {
    shown = entries[entries.length - 1].isIntersecting;
    apply();
  }, { rootMargin: "100% 0px" });
  io.observe(node);
  return () => {
    io.disconnect();
    shown = true;
    apply();
  };
};

// Re-apply a saved scroll offset until the page is tall enough to hold it
// (grids and rows fill in over several frames). Any real scroll input wins
// immediately. Returns a stop() for the route's cleanup. (Same pattern the
// browse grids proved out — hoisted here so Home/Search/My List share it.)
export const restoreScrollY = (y) => {
  if (!y) return () => {};
  const ABORT_ON = ["wheel", "touchstart", "keydown"];
  let stop = false;
  let tries = 0;
  const give = () => {
    stop = true;
    for (const ev of ABORT_ON) window.removeEventListener(ev, give, true);
  };
  for (const ev of ABORT_ON) window.addEventListener(ev, give, true);
  const tick = () => {
    if (stop) return;
    window.scrollTo(0, y);
    // On TV-class engines body is the real scroll container and
    // window.scrollTo alone is a silent no-op (see focus.js) — write both.
    document.body.scrollTop = y;
    const at = window.scrollY || document.body.scrollTop || 0;
    if (Math.abs(at - y) > 4 && tries++ < 40) setTimeout(tick, 50);
    else give();
  };
  setTimeout(tick, 0);
  return give;
};

// Re-render the current screen in place — a setting changed, a title was
// marked watched — and land back at the same scroll offset. The router
// scrolls to the top on every render, which is right for a new page and
// wrong for the page you're already on. Screens that re-render this way
// call keptScrollFor(hash) once they've painted and restore what it returns.
let keptScroll = null;
export const rerenderInPlace = () => {
  keptScroll = { hash: location.hash, y: window.scrollY || document.body.scrollTop || 0 };
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};
export const keptScrollFor = (hash) => {
  const y = keptScroll && keptScroll.hash === hash ? keptScroll.y : 0;
  keptScroll = null;
  return y;
};

export const fmtDuration = (seconds) => {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

export const fmtClock = (seconds) => {
  seconds = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
};

export const fmtBytes = (bytes) => {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
};

// Air dates arrive as ISO strings from the catalogue, but callers that have
// already compared dates hold a timestamp. Both read the same here so neither
// side has to convert (and `Date.parse(1785200000000)` is NaN, which is a silently
// blank date rather than an error).
const airTime = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return Date.parse(value);
};

// An episode's air date, short enough to sit on one line next to a runtime.
// Same-year dates drop the year, because "12 Mar" reads faster than
// "12 Mar 2026" when every other episode on the page says 2026 too.
export const fmtAirDate = (released) => {
  const t = airTime(released);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
};

// Which of the three states is this episode in?
//
// Cinemeta lists episodes as soon as they are ANNOUNCED, which is why this needs
// three answers rather than two. A show mid-season carries next month's episodes
// with a date attached, and a season announced but not scheduled carries episode
// titles with no date at all. Treating a missing date as "aired" (which is what
// `Date.parse(undefined) > now` being false quietly gets you) makes an episode
// nobody can watch look ready to play.
export const airStatus = (released, now = Date.now()) => {
  const t = airTime(released);
  if (!Number.isFinite(t)) return "unknown";
  return t > now ? "upcoming" : "aired";
};

// Resolve one season's episodes to "aired" | "upcoming" | "tba".
//
// A missing date is the ambiguous case and it needs the rest of the season to
// read it. Plenty of older shows have no dates on ANY episode, and calling those
// all "Date TBA" would make a finished show from 2004 unplayable. So a date-less
// episode only counts as announced-but-unscheduled when it sits past the last
// episode this season that does have a date — which is exactly the shape of a
// real announcement, and not the shape of missing data.
export const resolveAirStates = (episodes, now = Date.now()) => {
  let lastDated = null;
  for (const ep of episodes || []) {
    if (airStatus(ep.released, now) !== "unknown") {
      lastDated = Math.max(lastDated === null ? -Infinity : lastDated, Number(ep.episode) || 0);
    }
  }
  return (episodes || []).map((ep) => {
    // A file on disk aired, whatever the catalogue forgot to say about it.
    if (ep.local) return "aired";
    const status = airStatus(ep.released, now);
    if (status !== "unknown") return status;
    // No date anywhere in the season means the catalogue simply doesn't carry
    // them, which says nothing about whether these episodes exist. Only a date
    // we can compare against makes "past the schedule" a meaningful claim.
    if (lastDated === null) return "aired";
    return (Number(ep.episode) || 0) > lastDated ? "tba" : "aired";
  });
};

// Resolution from EITHER dimension. Widescreen films are 1920×800 (2.40:1):
// judged by height alone they read as 720p — which is how "we are saying
// 720p for almost every download" happened (elia). Width is the honest
// tell for a letterboxed 1080p file; height still catches 4:3 and portrait.
const resTier = (w, h) => {
  if (w >= 3200 || h >= 2000) return "4K";
  if (w >= 1600 || h >= 1000) return "1080p";
  if (w >= 1100 || h >= 700) return "720p";
  if (w > 0 || h > 0) return "SD";
  return null;
};
export const resBadge = (item) => {
  const tier = resTier(item.width || 0, item.height || 0);
  return tier === "1080p" ? "HD" : tier;
};

// What the file actually is, as short badges: resolution, HDR flavour, video
// codec, audio format (Dolby Atmos, TrueHD, DTS:X, DTS-HD, DD+, DD, AAC) and
// channel count. Reads the probe on library items and the release tags on
// torrent sources; text only, never a logo. Returns strings, most important
// first, so callers can cap the count.
export const formatBadges = (item, { max = 5, codec: withCodec = true, subs: withSubs = true } = {}) => {
  if (!item) return [];
  const out = [];
  const push = (t) => { if (t && !out.includes(t)) out.push(t); };
  const tags = (item.tags || []).map((t) => String(t));
  const h = item.height || (item.video && item.video.height) || 0;
  const w = item.width || (item.video && item.video.width) || 0;
  const tier = resTier(w, h);
  if (tier) push(tier);
  else if (item.quality && item.quality !== "SD") push(item.quality);
  const hdr = item.video && item.video.hdr;
  if (hdr === "dolby-vision" || tags.includes("DV")) push("Dolby Vision");
  else if (hdr === "hdr10" || tags.includes("HDR")) push("HDR10");
  else if (hdr === "hlg") push("HLG");
  const a = item.audio || null;
  const codec = a && a.codec;
  if ((a && a.atmos) || tags.includes("Atmos")) push("Dolby Atmos");
  else if ((a && a.dtsx)) push("DTS:X");
  else if (codec === "truehd" || tags.includes("TrueHD")) push("TrueHD");
  else if (codec === "dts" && /hd|ma/i.test((a && a.profile) || "") || tags.includes("DTS-HD")) push("DTS-HD");
  else if (codec === "dts" || tags.includes("DTS")) push("DTS");
  else if (codec === "eac3" || tags.includes("DD+")) push("DD+");
  else if (codec === "ac3") push("Dolby Digital");
  if (a && a.channels >= 8) push("7.1");
  else if (a && a.channels >= 6) push("5.1");
  const vc = item.video && item.video.codec;
  if (withCodec) {
    if (vc === "hevc" || tags.includes("H.265")) push("HEVC");
    else if (vc === "av1" || tags.includes("AV1")) push("AV1");
  }
  if (withSubs && (item.subtitles || []).length) push("CC");
  return out.slice(0, max);
};
// A source's picture and sound formats as badges — "Dolby Vision", "HDR10+",
// "Dolby Atmos", "DTS:X"… — read off the release name by the server
// (src/media/formats.js, `stream.formats`). Picture badges are warm, sound
// badges cool; the top formats are filled. Text only, never a logo.
const PICTURE_FMTS = ["Dolby Vision", "HDR10+", "HDR10", "HLG"];
const TOP_FMTS = ["Dolby Vision", "HDR10+", "Dolby Atmos", "DTS:X"];
export const formatPills = (list) => {
  const fm = (list || []).filter(Boolean);
  if (!fm.length) return null;
  return el(
    "div",
    { class: "src-fmts", "aria-label": "Formats: " + fm.join(", ") },
    fm.map((f) =>
      el("span", { class: `fp ${PICTURE_FMTS.includes(f) ? "pic" : "snd"}${TOP_FMTS.includes(f) ? " top" : ""}${f === "Dolby Vision" ? " dv" : ""}` }, f),
    ),
  );
};
// The badges as a row node, or null when there is nothing to say.
export const formatRow = (item, opts) => {
  const list = formatBadges(item, opts);
  if (!list.length) return null;
  return el("span", { class: "fmt", "aria-label": "Formats: " + list.join(", ") }, list.map((t) => el("span", {}, t)));
};

// What the My List button says — the TV app's words, to the letter
// (tv-native/src/api.ts LIST_ADDED, Overlays.tsx): one wording on every
// screen of both clients. An add only adds to the list — it never starts a
// download (elia 2026-10-26; the old My List downloads are gone).
export const LIST_ADDED = "Added to My List";
export const LIST_REMOVED = "Removed from My List";
// The add or the removal did not reach the server: the button has gone back
// to what is true, and this says so.
export const listFailedLine = (adding) =>
  adding ? "Couldn't add to My List — try again" : "Couldn't remove from My List — try again";

let toastRoot;
// `action` ({label, onClick}) renders a tappable button on the toast — the
// undo pattern. Action toasts accept pointer events; plain ones stay inert.
// `quiet`: a small, dim line that is gone in two seconds — for things the
// app did by itself that nobody needs to act on.
// ---------- Empty state: one pattern for every page with nothing on it ----------
// A 64 px glass circle with the site's own icon, a title, ONE plain sentence
// and at most one button (two only where each opens a path the page has no
// other way to), centred in the page under its header (2026-12-11, the UI
// round: My List, Household, Calendar, Downloads, Search, On this device …
// each had its own — an emoji here, a bare line there).
//   icon     a navicons.js name ("list", "calendar", "search" …) or an SVG string
//   title    what is empty, in a few words
//   text     one sentence: what will appear here and how (a string or nodes)
//   action   { label, onclick | href, ui } — or an array of up to two
//   hint     an optional quiet line under the sentence (a number, a state)
//   compact  a smaller version for inside a section of a page (48 px circle)
//   cls      extra classes for the page's own needs
export const emptyState = ({ icon = "info", title = "", text = null, action = null, hint = null, compact = false, cls = "", role = null } = {}) => {
  const svgIcon = /^\s*</.test(icon) ? icon : navIcon(icon) || icons[icon] || icons.info;
  const acts = (Array.isArray(action) ? action : action ? [action] : []).slice(0, 2).map((a) => {
    if (a && a.nodeType) return a;
    const attrs = { class: `btn small focusable${a.primary ? " btn-primary" : ""}`, "data-ui": a.ui || null, onclick: a.onclick || null };
    return a.href ? el("a", { ...attrs, href: a.href }, a.label) : el("button", { ...attrs, type: "button" }, a.label);
  });
  return el("div", { class: `empty empty-state${compact ? " empty-compact" : ""}${cls ? ` ${cls}` : ""}`, role },
    el("div", { class: "empty-art", "aria-hidden": "true", html: svgIcon }),
    title ? el("h2", { class: "empty-title" }, title) : null,
    text ? el("p", { class: "empty-text" }, text) : null,
    hint ? el("p", { class: "empty-hint" }, hint) : null,
    acts.length ? el("div", { class: "empty-actions" }, ...acts) : null);
};

// ---------- Busy: a button that is working on what it was pressed for ----------
// The label stays and the width does not move: a 16 px spinner takes the
// place of the leading icon (or, with none, sits before the words while the
// sides give up the room), and the button cannot be pressed again until it
// is done. setBusy(btn, false) puts it back as it was.
export const setBusy = (btn, on) => {
  if (!btn) return;
  const spin = btn.querySelector(":scope > .btn-spin");
  if (on) {
    if (spin) return;
    const w = btn.getBoundingClientRect().width;
    if (w) btn.style.width = `${w}px`;
    btn.classList.add("busy");
    btn.setAttribute("aria-busy", "true");
    const lead = btn.firstElementChild;
    btn.prepend(el("span", { class: "mini-spinner btn-spin", "aria-hidden": "true" }));
    if (!(lead && lead.matches("svg, .btn-ic, .dev-ic, .src-ic"))) btn.classList.add("busy-bare");
  } else {
    if (spin) spin.remove();
    btn.classList.remove("busy", "busy-bare");
    btn.removeAttribute("aria-busy");
    btn.style.width = "";
  }
};

export const toast = (message, icon = "ℹ️", action = null, { quiet = false } = {}) => {
  if (!toastRoot) toastRoot = document.getElementById("toasts");
  trailToast(message);
  const node = el(
    "div",
    { class: "toast" + (action ? " has-action" : "") + (quiet ? " quiet" : "") },
    el("span", {}, icon),
    el("span", {}, message),
    action &&
      el("button", {
        class: "toast-act focusable",
        onclick: () => {
          node.remove();
          action.onClick();
        },
      }, action.label),
  );
  toastRoot.append(node);
  // A WebSocket burst (several downloads finishing, OCR ticks) used to stack
  // a whole column; three is plenty — drop the oldest, but never sacrifice a
  // live Undo toast for a status blurb.
  while (toastRoot.childElementCount > 3) {
    const victim =
      [...toastRoot.children].find((n) => !n.classList.contains("has-action")) ||
      toastRoot.firstElementChild;
    victim.remove();
  }
  setTimeout(() => node.classList.add("hide"), quiet ? 2200 : 5200);
  setTimeout(() => node.remove(), quiet ? 2800 : 5800);
};

// ---------- one dialog layout (ui-dialogs, 2026-12-11) ----------
// Every dialog and sheet on the website is the same three parts in a .modal
// card: a head (title, an optional one-line note, a 40 px X), a body that is
// the ONLY part that scrolls, and a foot that stays in view with the buttons
// on the right — Cancel, then the one primary on the far right. On a phone
// (720 px and under) the card is a bottom sheet with a grabber and the foot's
// buttons stack full width, the primary on top (components.css, "Dialogs").
//
//   openDialog({ title, sub, icon, body, actions, size, ... })
//     title    words (or nodes) for the head; also names the dialog
//     sub      optional one-line note under the title
//     icon     optional glyph before the title
//     body     nodes for the scrolling middle
//     actions  the foot's buttons in reading order: Cancel first, the primary
//              last (it lands on the right, and on top of a phone's stack)
//     size     "s" 400 (a question), "m" 560 (a form), "l" 720 (a picker)
//     dismissible  false: no X, Esc / Back and a press outside do nothing
//     back     what Esc / Back do instead of closing (a step back in a dialog
//              that walks through several); the X and a press outside close
//     focus    the node to focus on open (default: the first field in the
//              body, else the primary, else the X)
//     onClose(reason)  once, when it closes ("x", "esc", "outside" or what
//              close(reason) was given)
//   → { wrap, card, head, body, foot, close(reason), set(spec) }
//     set({ title, sub, icon, body, actions, focus }) repaints a step of a
//     dialog that walks through several (Children mode) in the same card
const X_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
let dialogSeq = 0;
// the dialogs that are open, the newest last: only the top one answers Esc /
// Back (a question over a dialog used to close both on one press)
const dialogStack = [];
const dialogButton = (label, onclick, { primary = false, danger = false, ui = null, act = null, attrs = {} } = {}) =>
  el("button", { type: "button", class: `btn${primary ? " btn-primary" : ""}${danger ? " danger" : ""} focusable`, "data-ui": ui, "data-act": act, onclick, ...attrs }, label);
export const openDialog = ({
  title, sub = null, icon = null, label = null, body = [], actions = [], size = "m",
  cls = "", wrapCls = "", attrs = {}, closeUi = null, dismissible = true,
  focus = null, onClose = null, root = null, removeDelay = 200, back = null,
} = {}) => {
  let closed = false;
  const me = {};
  dialogStack.push(me);
  const returnTo = document.activeElement;
  const titleId = `dlg-t-${++dialogSeq}`;
  const close = (reason = "close") => {
    if (closed) return;
    closed = true;
    const at = dialogStack.lastIndexOf(me);
    if (at >= 0) dialogStack.splice(at, 1);
    document.removeEventListener("ui-back", onBack, true);
    window.removeEventListener("keydown", onKey, true);
    focusMod().then((m) => m.popScope(wrap)).catch(() => {});
    wrap.classList.add("leaving");
    if (removeDelay) setTimeout(() => wrap.remove(), removeDelay);
    else wrap.remove();
    if (returnTo && returnTo.isConnected && (!document.activeElement || document.activeElement === document.body || wrap.contains(document.activeElement))) {
      returnTo.focus({ preventScroll: true });
    }
    if (onClose) onClose(reason);
  };
  // (captured, and kept from what is under the dialog — the page, a sheet,
  // the player: Back closes the dialog only)
  const onBack = (e) => {
    if (dialogStack[dialogStack.length - 1] !== me) return;
    e.preventDefault();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    if (!dismissible) return;
    if (back) back();
    else close("esc");
  };
  const xBtn = dismissible
    ? el("button", { type: "button", class: "btn btn-icon focusable modal-x", "aria-label": "Close", "data-ui": closeUi, html: X_ICON, onclick: () => close("x") })
    : null;
  const titles = el("div", { class: "modal-titles" });
  const paintTitles = (t, s, i) => titles.replaceChildren(...[
    el("h2", { class: "modal-title", id: titleId }, i && el("span", { class: "modal-icon", "aria-hidden": "true" }, i), el("span", { class: "modal-title-text" }, t)),
    s && el("p", { class: "modal-sub" }, s),
  ].filter(Boolean));
  paintTitles(title, sub, icon);
  const head = el("header", { class: "modal-head" }, titles, xBtn);
  const bodyEl = el("div", { class: "modal-body" }, body);
  const acts = (actions || []).filter(Boolean);
  const foot = el("footer", { class: "modal-foot" }, acts);
  if (!acts.length) foot.hidden = true;
  const card = el("div", {
    class: `modal modal-${size}${cls ? ` ${cls}` : ""}`,
    role: "dialog", "aria-modal": "true",
    ...(label ? { "aria-label": label } : { "aria-labelledby": titleId }),
    ...attrs,
  }, el("div", { class: "modal-grab", "aria-hidden": "true" }), head, bodyEl, foot);
  // Esc closes from inside a field too: the app's own Back (focus.js, a
  // captured listener on the document) first blurs a field — in a dialog that
  // took two presses. This one is captured on the window, so it runs first.
  const onKey = (e) => {
    if (e.key !== "Escape" || dialogStack[dialogStack.length - 1] !== me) return;
    const a = document.activeElement;
    if (a && a !== document.body && !wrap.contains(a)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!dismissible) return;
    if (back) back();
    else close("esc");
  };
  window.addEventListener("keydown", onKey, true);
  const wrap = el("div", {
    class: `modal-backdrop ui-overlay${wrapCls ? ` ${wrapCls}` : ""}`,
    onclick: (e) => { if (e.target === wrap && dismissible) close("outside"); },
  }, card);
  document.addEventListener("ui-back", onBack, true);
  (root || document.fullscreenElement || document.body).append(wrap);
  const pick = () => {
    if (typeof focus === "function") return focus();
    if (focus && focus.nodeType) return focus;
    return bodyEl.querySelector("input:not([type=hidden]):not([disabled]), textarea, select")
      || [...foot.querySelectorAll(".btn-primary:not(.danger)")].pop()
      || foot.querySelector(".btn")
      || xBtn;
  };
  focusMod().then((m) => {
    if (closed) return;
    m.pushScope(wrap);
    const t = pick();
    if (t) t.focus({ preventScroll: true });
    // (what opened it may still be settling its own focus — the wall lands on
    // a tile a moment later: the dialog keeps the focus it chose, unless another
    // one has opened over it)
    setTimeout(() => {
      if (closed || dialogStack[dialogStack.length - 1] !== me || wrap.contains(document.activeElement)) return;
      const again = pick();
      if (again) again.focus({ preventScroll: true });
    }, 80);
  }).catch(() => {});
  const set = (spec = {}) => {
    paintTitles(spec.title ?? title, spec.sub ?? null, spec.icon ?? null);
    bodyEl.replaceChildren(...[spec.body || []].flat(3).filter(Boolean));
    const a = (spec.actions || []).filter(Boolean);
    foot.replaceChildren(...a);
    foot.hidden = !a.length;
    bodyEl.scrollTop = 0;
    focus = spec.focus ?? null;
    setTimeout(() => { if (!closed) { const t = pick(); if (t) t.focus({ preventScroll: true }); } }, 40);
  };
  return { wrap, card, head, body: bodyEl, foot, close, set };
};

// A yes/no question in the one dialog layout — resolves true on the primary
// button, false on Cancel, the X, Esc / Back or a press outside. The one place
// native confirm() would otherwise creep in. `danger`: the primary is the red
// one and Cancel is what has focus (a destructive answer is never the Enter
// default).
export const confirmSheet = ({ title, text, ok = "OK", cancel = "Cancel", icon = null, danger = false }) =>
  new Promise((resolve) => {
    let answer = false;
    const d = openDialog({
      title, icon, size: "s", cls: "confirm-sheet",
      body: text ? [el("p", { class: "modal-text" }, text)] : [],
      actions: [
        dialogButton(cancel, () => d.close("cancel"), { act: "cancel" }),
        dialogButton(ok, () => { answer = true; d.close("ok"); }, { primary: !danger, danger, act: "ok" }),
      ],
      focus: () => danger ? d.foot.querySelector("[data-act=cancel]") : d.foot.querySelector("[data-act=ok]"),
      onClose: () => resolve(answer),
    });
  });

// A one-line text prompt in the same layout — resolves the trimmed value, or
// null on Cancel / X / Esc / a press outside. (Preferences asked for an email
// through the browser's own prompt(), the one native dialog left.)
export const promptSheet = ({ title, text, placeholder = "", value = "", type = "text", ok = "Save", cancel = "Cancel", icon = null }) =>
  new Promise((resolve) => {
    let answer = null;
    const input = el("input", { class: "focusable sheet-input", type, placeholder, value, autocomplete: "off", spellcheck: "false", autocapitalize: "off", "aria-label": title });
    const submit = () => { answer = input.value.trim() || null; d.close("ok"); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    const d = openDialog({
      title, icon, sub: text || null, size: "s", cls: "prompt-sheet",
      body: [input],
      actions: [
        dialogButton(cancel, () => d.close("cancel"), { act: "cancel" }),
        dialogButton(ok, submit, { primary: true, act: "ok" }),
      ],
      focus: input,
      onClose: () => resolve(answer),
    });
  });

// Append many nodes without a long synchronous layout hitch: the first
// `eager` land now (fills the viewport), the rest fill in over the next few
// frames. Returns a cancel() to abort pending work (e.g. on re-render).
export const appendProgressive = (parent, nodes, eager = 24, chunk = 12) => {
  for (let i = 0; i < Math.min(eager, nodes.length); i++) parent.append(nodes[i]);
  let i = eager;
  let timer = 0;
  // setTimeout(0) (not rAF) so the eager content paints first, and so it
  // still completes if the frame loop is throttled (backgrounded WebView).
  const pump = () => {
    const end = Math.min(i + chunk, nodes.length);
    const frag = document.createDocumentFragment();
    for (; i < end; i++) frag.append(nodes[i]);
    parent.append(frag);
    if (i < nodes.length) timer = setTimeout(pump, 0);
  };
  if (nodes.length > eager) timer = setTimeout(pump, 0);
  return () => timer && clearTimeout(timer);
};

// The returned function also carries `.flush()` (run a pending call NOW —
// pressing Search on the keyboard shouldn't wait out the typing pause) and
// `.cancel()`.
export const debounce = (fn, ms) => {
  let t;
  let pending = null;
  const run = (...args) => {
    clearTimeout(t);
    pending = args;
    t = setTimeout(() => {
      pending = null;
      fn(...args);
    }, ms);
  };
  run.flush = (...args) => {
    const use = args.length ? args : pending || [];
    clearTimeout(t);
    pending = null;
    fn(...use);
  };
  run.cancel = () => {
    clearTimeout(t);
    pending = null;
  };
  return run;
};
