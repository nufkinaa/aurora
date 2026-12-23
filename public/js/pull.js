// A sheet on a phone is pulled down to put it away: from its head, or from
// anywhere in it while what it holds stands at its top.
import { isPhone } from "./ui.js";

const FAR_PX = 110;
const FAST = 0.55; // px a millisecond
// A press is never quite still: an iPhone tells every pixel of it, and what is taken for a pull
// never becomes a press. (Under the 10 px at which the phone itself would begin to scroll.)
const SLOP_PX = 8;

export const pullAway = (sheet, close) => {
  let from = null; // { x, y, at, on }
  const down = (e) => (from ? Math.max(0, (e.touches[0] || e.changedTouches[0]).clientY - from.y) : 0);
  sheet.addEventListener("touchstart", (e) => {
    from = null;
    if (e.touches.length !== 1 || !isPhone() || e.target.closest("input, textarea, select, [role=slider]")) return;
    for (let n = e.target; n && n !== sheet.parentElement; n = n.parentElement) if (n.scrollTop > 0) return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now(), on: false };
  }, { passive: true });
  sheet.addEventListener("touchmove", (e) => {
    if (!from) return;
    const dx = e.touches[0].clientX - from.x;
    const dy = e.touches[0].clientY - from.y;
    if (!from.on) {
      if (Math.hypot(dx, dy) < SLOP_PX) return;
      if (dy <= Math.abs(dx) || !e.cancelable) { from = null; return; }
      from.on = true;
      Object.assign(sheet.style, { animation: "none", transition: "none" });
    }
    e.preventDefault();
    sheet.style.transform = `translateY(${down(e)}px)`;
  }, { passive: false });
  const end = (e) => {
    const was = from;
    const dy = down(e);
    from = null;
    if (!was || !was.on) return;
    const away = e.type === "touchend" && (dy > FAR_PX || (dy > 24 && dy / (performance.now() - was.at) > FAST));
    sheet.style.transition = away ? "" : "transform 220ms var(--ease)";
    sheet.style.transform = "";
    if (away) close();
  };
  sheet.addEventListener("touchend", end);
  sheet.addEventListener("touchcancel", end);
};
