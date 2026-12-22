// Who walks with keys comes Back to the very card or button they left from.
// Each address keeps what had the focus when it was left, and where to; going
// back from there gives the focus back as soon as the page has drawn it.
import { land, withKeys } from "./land.js";

const left = new Map(); // address -> { to, name, nth }
const MOST = 60; // addresses
const WAIT_MS = 4000; // a slow line: the page may still be drawing itself

const nameOf = (n) => (n._item ? `item ${n._item.id || n._item.imdbId}` : `${n.dataset.ui || ""} ${n.getAttribute("aria-label") || n.textContent.trim().slice(0, 80)}`);
const like = (root, name) => [...root.querySelectorAll(".focusable")].filter((n) => nameOf(n) === name);

export const leavePlace = (root, from, to) => {
  const at = document.activeElement;
  left.delete(from);
  if (!withKeys() || !at || !root.contains(at)) return;
  const name = nameOf(at);
  left.set(from, { to, name, nth: like(root, name).indexOf(at) });
  if (left.size > MOST) left.delete(left.keys().next().value);
};

export const backToPlace = (root, here, from) => {
  const was = left.get(here);
  if (!was || was.to !== from || !withKeys()) return;
  const until = performance.now() + WAIT_MS;
  const look = () => {
    // (something has taken the focus meanwhile, or the page is another one already)
    if ((location.hash || "#/") !== here || (document.activeElement && document.activeElement !== document.body)) return;
    const found = like(root, was.name);
    if (found.length > was.nth && was.nth >= 0) return land(found[was.nth]);
    if (performance.now() < until) setTimeout(look, 120);
    else if (found.length) land(found[0]);
  };
  look();
};
