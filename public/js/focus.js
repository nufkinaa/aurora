// Spatial navigation for TV remotes and keyboards.
//
// Any element with the .focusable class participates. Arrow keys (or D-pad)
// move focus geometrically; Enter activates; Back (Escape / LG 461 /
// Tizen 10009 / Android TV) emits a "ui-back" event; media keys emit
// "media-key" events the player listens for. Pointer remotes (LG magic
// remote) focus on hover, so both input styles stay in sync.

import { land } from "./land.js";
import { trail } from "./trail.js"; // [report trail] a sheet opened / closed

const BACK_KEYS = new Set(["Escape", "GoBack", "XF86Back", "BrowserBack"]);
const BACK_CODES = new Set([27, 461, 10009, 166]);

// scope stack: navigation is trapped inside the top scope (player, modal...)
const scopes = [document.body];

// what a sheet is called in a report's trail: its own name, else its class
const scopeName = (el) => {
  try {
    const d = el.matches && el.matches("[role=dialog]") ? el : el.querySelector && el.querySelector("[role=dialog]");
    return (d && d.getAttribute("aria-label")) || el.getAttribute("aria-label") || String(el.className || el.tagName || "").split(" ")[0];
  } catch { return "sheet"; }
};

export const pushScope = (element) => {
  scopes.push(element);
  trail("sheet", { s: scopeName(element), on: true });
  const first = firstFocusable(element);
  land(first);
};

export const popScope = (element) => {
  const i = scopes.lastIndexOf(element);
  if (i > 0) { scopes.splice(i, 1); trail("sheet", { s: scopeName(element), on: false }); }
};

export const currentScope = () => scopes[scopes.length - 1];

// Collect focusables with their rects in a SINGLE batched read per call.
// (Reading getBoundingClientRect once each — no getComputedStyle, no
// offsetParent — is the difference between snappy and laggy D-pad on a TV.)
const collect = (scope = currentScope()) => {
  const out = [];
  const nodes = scope.querySelectorAll(".focusable");
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    // Zero-area = display:none / detached; skip. A visible rect is proof
    // enough of focusability, cheaper than offsetParent/getComputedStyle.
    if (rect.width > 0 && rect.height > 0) out.push({ node, rect });
  }
  return out;
};

const firstFocusable = (scope) => {
  const list = collect(scope);
  return list.length ? list[0].node : null;
};

// Where the arrows begin when nothing has the focus: the page's own button,
// then whatever comes first in it; the bar only when the page has nothing.
const firstIn = (scope) => {
  const page = scope === document.body && document.getElementById("app");
  if (!page) return firstFocusable(scope);
  const main = page.querySelector(".btn-primary.focusable");
  return isVisible(main) && main.getBoundingClientRect().top < innerHeight ? main : firstFocusable(page) || firstFocusable(scope);
};

const center = (rect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

// Pick the best candidate in `dir` from `from` using distance + alignment.
// Works off one batched rect read (no per-node reflow).
const findNext = (from, dir) => {
  const entries = collect();
  const fromRect = from.getBoundingClientRect();
  const fromC = center(fromRect);
  // (the bar stays on screen while the page scrolls under it: for the arrows it
  // lies above the page's top, so Up goes through what is hidden above first)
  const bar = document.querySelector(".bar");
  const above = bar && !bar.contains(from) ? window.scrollY || 0 : 0;
  // (what a list inside a sheet has scrolled away lies behind its neighbours: the arrows reach it from in the list only)
  const lists = [...currentScope().querySelectorAll("[data-scrolls]")].filter((l) => !l.contains(from)).map((l) => [l, l.getBoundingClientRect()]);

  let best = null;
  let bestScore = Infinity;

  for (const { node, rect } of entries) {
    if (node === from) continue;
    const c = center(rect);
    if (lists.some(([l, box]) => (c.y < box.top || c.y > box.bottom) && l.contains(node))) continue;
    const over = dir === "up" && bar && !bar.contains(from) && bar.contains(node);
    if (above && bar.contains(node)) c.y -= above;
    const dx = c.x - fromC.x;
    const dy = c.y - fromC.y;

    let main, cross;
    if (dir === "left") { main = -dx; cross = Math.abs(dy); }
    else if (dir === "right") { main = dx; cross = Math.abs(dy); }
    else if (dir === "up") { main = -dy; cross = Math.abs(dx); }
    else { main = dy; cross = Math.abs(dx); }

    if (main <= 1) continue; // not in that direction

    // Strongly prefer aligned elements (same row/column)
    const overlap =
      dir === "left" || dir === "right"
        ? Math.min(fromRect.bottom, rect.bottom) - Math.max(fromRect.top, rect.top)
        : Math.min(fromRect.right, rect.right) - Math.max(fromRect.left, rect.left);
    const aligned = overlap > 0;

    // (the bar is where Up ends, after everything of the page)
    const score = main + cross * (aligned ? 1.2 : 4) + (aligned ? 0 : 800) + (over ? 1e5 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
};

// Is the node a live, on-screen focusable? (one rect read, no getComputedStyle)
const isVisible = (node) => {
  if (!node || !node.isConnected || !node.classList || !node.classList.contains("focusable")) {
    return false;
  }
  const r = node.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

const moveFocus = (dir) => {
  const active = document.activeElement;
  const from = isVisible(active) ? active : null;

  const target = from ? findNext(from, dir) : firstIn(currentScope());
  if (target) {
    target.focus({ preventScroll: true });
    // Centering the hero's or nav's controls would leave the page half-way
    // into the billboard - snap fully to the top instead. Detail pages'
    // action buttons (Play / Stream / My List) live inside .detail-hero and
    // need the same treatment, or the hero creeps up leaving a gap.
    if (target.closest(".hero, .bar, .detail-hero")) {
      // body is the real scroll container (body{overflow:auto} in standards
      // mode) — window.scrollTo alone is a silent no-op here.
      window.scrollTo({ top: 0, behavior: "smooth" });
      document.body.scrollTo({ top: 0, behavior: "smooth" });
      target.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    } else {
      target.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    }
    return true;
  }
  return false;
};

const MEDIA_KEYS = {
  MediaPlayPause: "playpause", 179: "playpause",
  MediaPlay: "play", 415: "play",
  MediaPause: "pause", 19: "pause",
  MediaStop: "stop", 413: "stop",
  MediaRewind: "rewind", 412: "rewind",
  MediaFastForward: "forward", 417: "forward",
  MediaTrackNext: "next", 418: "next",
  MediaTrackPrevious: "prev", 419: "prev",
};

const emit = (name, detail) =>
  document.dispatchEvent(new CustomEvent(name, { detail, cancelable: true }));

// Only real text-entry fields should capture Left/Right (caret movement).
// Range/checkbox/button/etc. inputs must NOT — otherwise a focused volume
// slider traps the D-pad and you can't reach controls to its right.
const TEXT_INPUT_TYPES = new Set([
  "text", "search", "email", "url", "tel", "password", "number", "",
]);
const inTextInput = (node) => {
  if (!node) return false;
  if (node.isContentEditable || node.tagName === "TEXTAREA") return true;
  if (node.tagName === "INPUT") return TEXT_INPUT_TYPES.has((node.type || "text").toLowerCase());
  return false;
};

document.addEventListener(
  "keydown",
  (e) => {
    const key = e.key;
    const code = e.keyCode;
    const typing = inTextInput(document.activeElement);

    // Back
    if (BACK_KEYS.has(key) || BACK_CODES.has(code)) {
      if (typing) {
        document.activeElement.blur();
        e.preventDefault();
        return;
      }
      if (emit("ui-back")) e.preventDefault();
      return;
    }
    if (key === "Backspace" && !typing) {
      emit("ui-back");
      e.preventDefault();
      return;
    }

    // Media keys
    const media = MEDIA_KEYS[key] ?? MEDIA_KEYS[code];
    if (media) {
      emit("media-key", media);
      e.preventDefault();
      return;
    }

    // Arrows
    const dir =
      key === "ArrowLeft" || code === 37 ? "left" :
      key === "ArrowUp" || code === 38 ? "up" :
      key === "ArrowRight" || code === 39 ? "right" :
      key === "ArrowDown" || code === 40 ? "down" : null;

    if (dir) {
      // Let inputs keep left/right for the caret
      if (typing && (dir === "left" || dir === "right")) return;
      if (emit("nav-move", dir) === false) return; // a screen consumed it
      if (moveFocus(dir)) e.preventDefault();
      return;
    }

    // Enter -> click for non-native controls
    if ((key === "Enter" || code === 13) && !typing) {
      const active = document.activeElement;
      if (
        active &&
        active.classList.contains("focusable") &&
        active.tagName !== "BUTTON" &&
        active.tagName !== "A" &&
        active.tagName !== "INPUT"
      ) {
        active.click();
        e.preventDefault();
      }
    }
  },
  true
);

// Pointer remotes / mouse: hovering focuses, keeping D-pad position in sync.
// Not on a touch screen: the "mouseover" a tap synthesizes would focus the
// card on the way down, and focus styles (the lift, the ring) would then sit
// on it until the next tap somewhere else.
// The focus a pointer gives is not a keyboard's: `focusVisible: false` keeps
// the focus RING for the keyboard and the remote (an arrow key after this
// still draws it), while the pointer's own cue is the hover look
// (else a mouse leaves a white ring on every button it passes over and on
// the one it presses). A browser that does not know the option ignores it.
// And only a pointer that MOVED: a browser also says "mouseover" when the page
// changes under a mouse that lies still (a sheet closes, the arrows scroll),
// and the keyboard's place was lost to whatever came to lie there.
const touchOnly = () => matchMedia("(hover: none)").matches;
let mouseAt = "";
const placeOf = (e) => `${e.screenX},${e.screenY}`;
document.addEventListener("mousemove", (e) => { mouseAt = placeOf(e); }, { passive: true, capture: true });
document.addEventListener("mouseover", (e) => {
  if (touchOnly() || placeOf(e) === mouseAt) return;
  const target = e.target.closest && e.target.closest(".focusable");
  // (a field is pressed, not pointed at; and who is typing keeps the field)
  if (inTextInput(target) || inTextInput(document.activeElement)) return;
  if (target && currentScope().contains(target) && document.activeElement !== target) {
    target.focus({ preventScroll: true, focusVisible: false });
  }
});

// A finger tap leaves the tapped button FOCUSED (Android Chrome), and every
// control here draws its focus state for the remote — so a chip, a pill or a
// card kept its ring after the tap, as if it were still selected. Once the
// tap's click has run, let the focus go. Text fields keep theirs (that's the
// keyboard), and a keyboard/remote never comes through here.
document.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "touch") return;
  const target = e.target && e.target.closest && e.target.closest(".focusable");
  if (!target || inTextInput(target)) return;
  // setTimeout, not rAF: the tap's click runs synchronously after pointerup,
  // and a timer fires even in a tab that has no frames (a hidden pane).
  setTimeout(() => {
    if (document.activeElement === target && !inTextInput(document.activeElement)) target.blur();
  }, 0);
}, { passive: true });
