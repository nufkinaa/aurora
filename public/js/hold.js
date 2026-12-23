// Press and hold, or right-click: the second thing a card can do.
import { hapticOnRelease } from "./ui.js";

const HOLD_MS = 480;
const MOVE_PX = 10;

// The finger that held lifts, and what comes of that is no press: not on the
// card, and not on the sheet that has come up under it (a phone gives the click
// to whatever lies there by then; an iPhone often sends none at all, so nothing
// is kept waiting for one).
const liftIsNoPress = () => {
  const no = (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); e.preventDefault(); } }; // (hapticOnRelease presses a switch of its own)
  const off = () => { for (const [t, fn] of all) window.removeEventListener(t, fn, true); };
  const lifted = () => setTimeout(off, 400);
  const all = [["click", no], ["pointerdown", off], ["pointerup", lifted], ["pointercancel", lifted]];
  for (const [t, fn] of all) window.addEventListener(t, fn, true);
};

// Hold (touch and mouse alike) or right-click to do `onHold`. `onHold({ x, y })`:
// where it happened, or null from the keyboard (the menu key).
export const attachHold = (node, onHold) => {
  let timer = null;
  let sx = 0, sy = 0;
  let firedAt = -1e4;
  const cancel = () => { clearTimeout(timer); timer = null; };
  node.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    sx = e.clientX; sy = e.clientY;
    cancel();
    timer = setTimeout(() => {
      timer = null;
      firedAt = performance.now();
      liftIsNoPress();
      hapticOnRelease(); // the hold "lands", like Haptic Touch (an iPhone taps as the finger lifts)
      onHold({ x: sx, y: sy });
    }, HOLD_MS);
  });
  node.addEventListener("pointermove", (e) => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > MOVE_PX) cancel();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) node.addEventListener(ev, cancel);
<<<<<<< HEAD
  // (an iPhone sends no click after a hold: the next one is a press of its own)
  node.addEventListener("pointerup", () => { if (fired) setTimeout(() => { fired = false; }, 400); });
  node.addEventListener("click", (e) => {
    if (!fired) return;
    fired = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
=======
>>>>>>> big-round
  node.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    cancel();
    if (performance.now() - firedAt < 900) return; // (a phone's own long press, a moment after ours)
    onHold(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
  });
};
