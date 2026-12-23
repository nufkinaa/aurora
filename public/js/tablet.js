// What a tablet needs that styles cannot do (shell.js loads this only there).
import { isPhone } from "./ui.js";
import { cameFrom } from "./router.js";

// ---------- turned round, you are still where you were ----------
// The page is longer upright than on its side. What stood near the top of the
// screen is remembered while the page rests, and put back at that height.
let mark = null; // { node, y }
const HOLDS = "#app :is(.card, .ep, .line, .actor, .cal-row, .dl-line, h2)";
const remember = () => {
  mark = null;
  if (scrollY < 60) return; // (at the top it stays at the top)
  for (const down of [0.3, 0.42, 0.54, 0.66]) for (const along of [0.5, 0.4, 0.2]) {
    const node = document.elementFromPoint(innerWidth * along, innerHeight * down)?.closest(HOLDS);
    if (node) { mark = { node, y: node.getBoundingClientRect().top / innerHeight }; return; }
  }
};
let rest = 0;
let held = null; // turning now
let over = 0;
const put = () => { if (held?.node.isConnected && held.node.offsetHeight) scrollBy({ top: held.node.getBoundingClientRect().top - held.y * innerHeight, behavior: "instant" }); };
const later = () => { if (held) return; clearTimeout(rest); rest = setTimeout(remember, 160); };
addEventListener("scroll", later, { passive: true });
addEventListener("aurora-route", later);
addEventListener("pointerdown", () => { held = null; }, { passive: true, capture: true }); // (a hand on the page has the say)

let width = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === width) return; // (a keyboard, a bar of Safari's: nothing was laid out anew)
  width = innerWidth;
  clearTimeout(rest);
  held = mark;
  put();
  // (a long grid lays its sheets again a moment later, and what is only drawn when it is seen has its height then)
  for (const ms of [0, 60, 240, 420]) setTimeout(put, ms);
  clearTimeout(over);
  over = setTimeout(() => { held = null; again(); later(); }, 440);
});

// ---------- a split view, made narrower than a tablet or wider than a phone ----------
// These pages are built one way for a phone and another for everybody else: they are built anew.
let phone = isPhone();
export const again = (was = phone) => {
  phone = isPhone();
  if (phone === was) return;
  if (!/^#\/(you|preferences|calendar)\b/.test(location.hash) || document.querySelector(".ui-overlay, .modal-backdrop")) return;
  dispatchEvent(new HashChangeEvent("hashchange", { oldURL: new URL(cameFrom() || "#/", location.href).href }));
};

// ---------- a trackpad on the case ----------
// The screen stays a finger's; what lights up under a pointer does so while one is used.
const pad = (e) => document.documentElement.classList.toggle("pad", e.pointerType === "mouse");
addEventListener("pointermove", pad, { passive: true });
addEventListener("pointerdown", pad, { passive: true });
