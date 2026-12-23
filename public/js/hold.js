// Press and hold, or right-click: the second thing a card can do.
import { hapticOnRelease } from "./ui.js";

const HOLD_MS = 480;
const MOVE_PX = 10;

// Hold (touch and mouse alike) or right-click to do `onHold`. A hold that
// fires swallows the click that would follow it, so the element's own press
// never happens as well. `onHold({ x, y })`: where
// it happened, or null from the keyboard (the menu key).
export const attachHold = (node, onHold) => {
  let timer = null;
  let sx = 0, sy = 0;
  let fired = false;
  let firedAt = -1e4;
  const cancel = () => { clearTimeout(timer); timer = null; };
  node.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    fired = false;
    sx = e.clientX; sy = e.clientY;
    cancel();
    timer = setTimeout(() => {
      timer = null;
      fired = true;
      firedAt = performance.now();
      hapticOnRelease(); // the hold "lands", like Haptic Touch (an iPhone taps as the finger lifts)
      onHold({ x: sx, y: sy });
    }, HOLD_MS);
  });
  node.addEventListener("pointermove", (e) => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > MOVE_PX) cancel();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) node.addEventListener(ev, cancel);
  // (an iPhone sends no click after a hold: the next one is a press of its own)
  node.addEventListener("pointerup", () => { if (fired) setTimeout(() => { fired = false; }, 400); });
  node.addEventListener("click", (e) => {
    if (!fired) return;
    fired = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
  node.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    cancel();
    if (performance.now() - firedAt < 900) return; // (a phone's own long press, a moment after ours)
    onHold(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
  });
};
