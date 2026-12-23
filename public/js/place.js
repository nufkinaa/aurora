// Back, Forward and a reload land where you were: as far down the page, and,
// for who walks with keys, on the very card or button they left from.
// Each entry of the history has a number (history.state.at) and a spot here.
import { restoreScrollY } from "./ui.js";
import { land, withKeys } from "./land.js";
import { sess } from "./store.js";

const KEY = "aurora-spots"; // this tab: the places, for a reload
const MOST = 60;
const WAIT_MS = 4000; // a slow line: the page may still be drawing itself
const spots = new Map(); // number -> { hash, y, name, nth }
let here = null; // the entry on screen

// What lay over the page when another one was opened out of it: Back brings that back too.
let over = null;
export const openAgain = (fn) => { over = fn; };

const nameOf = (n) => (n._item ? `item ${n._item.id || n._item.imdbId}` : `${n.dataset.ui || ""} ${n.getAttribute("aria-label") || n.textContent.trim().slice(0, 80)}`);
const like = (root, name) => [...root.querySelectorAll(".focusable")].filter((n) => nameOf(n) === name);
const scrolled = () => Math.round(window.scrollY || document.body.scrollTop || 0);

// `from`: the address that is being left (null: the same page is drawn again)
export const leavePlace = (root, from) => {
  spots.delete(here);
  if (!from) return;
  const spot = { hash: from, y: scrolled(), over };
  over = null;
  const at = document.activeElement;
  if (withKeys() && at && root.contains(at)) {
    spot.name = nameOf(at);
    spot.nth = like(root, spot.name).indexOf(at);
  }
  spots.set(here, spot);
  if (spots.size > MOST) spots.delete(spots.keys().next().value);
};

const focusAgain = (root, hash, spot) => {
  const until = performance.now() + WAIT_MS;
  const look = () => {
    // (something has taken the focus meanwhile, or the page is another one already)
    if (!root.isConnected || (location.hash || "#/") !== hash || (document.activeElement && document.activeElement !== document.body)) return;
    const found = like(root, spot.name);
    if (spot.nth >= 0 && found.length > spot.nth) return land(found[spot.nth]);
    if (performance.now() < until) setTimeout(look, 120);
    else if (found.length) land(found[0]);
  };
  look();
};

// The page at `hash` is being drawn into `root` -> stops the scrolling back
export const backToPlace = (root, hash) => {
  const been = (history.state && history.state.at) || null;
  const spot = been && spots.get(been);
  here = been || Date.now() + Math.random();
  if (!been) history.replaceState({ ...(history.state || {}), at: here }, "");
  if (!spot || spot.hash !== hash) return () => {};
  if (spot.over) setTimeout(() => { if (root.isConnected) spot.over(); }, 0);
  else if (spot.name && withKeys()) focusAgain(root, hash, spot);
  return restoreScrollY(spot.y, WAIT_MS);
};

// (the browser's own scrolling back comes before the page is told it is leaving:
// the place noted for the page left would be the other one's)
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const kept = sess.json(KEY);
if (Array.isArray(kept)) for (const [at, spot] of kept) spots.set(at, spot);
const keep = () => { if (here) sess.setJson(KEY, [...spots, [here, { hash: location.hash || "#/", y: scrolled() }]]); };
addEventListener("pagehide", keep);
document.addEventListener("visibilitychange", () => { if (document.hidden) keep(); });
