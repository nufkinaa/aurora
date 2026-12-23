// What a tablet needs that styles cannot do (shell.js loads this only there).

// ---------- turned round, you are still where you were ----------
// The page is longer upright than on its side. What stood near the top of the
// screen is remembered while the page rests, and put back at that height.
let mark = null; // { node, y }
const HOLDS = ".card, .row, .ep, .set-part, .cal-row, .dl, section, h2";
const remember = () => {
  mark = null;
  if (scrollY < 60) return; // (at the top it stays at the top)
  const x = innerWidth / 2;
  for (const share of [0.3, 0.45, 0.6]) {
    const node = document.elementFromPoint(x, innerHeight * share)?.closest(`#app :is(${HOLDS})`);
    if (node) { mark = { node, y: node.getBoundingClientRect().top / innerHeight }; return; }
  }
};
let rest = 0;
const later = () => { clearTimeout(rest); rest = setTimeout(remember, 160); };
addEventListener("scroll", later, { passive: true });
addEventListener("aurora-route", later);

let width = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === width) return; // (a keyboard, a bar of Safari's: nothing was laid out anew)
  width = innerWidth;
  clearTimeout(rest);
  const m = mark;
  const put = () => { if (m && m.node.isConnected && m.node.offsetHeight) scrollBy({ top: m.node.getBoundingClientRect().top - m.y * innerHeight, behavior: "instant" }); };
  put();
  requestAnimationFrame(() => { put(); later(); }); // (what is only drawn when it is seen has its height now)
});

// ---------- a trackpad on the case ----------
// The screen stays a finger's; what lights up under a pointer does so while one is used.
const pad = (e) => document.documentElement.classList.toggle("pad", e.pointerType === "mouse");
addEventListener("pointermove", pad, { passive: true });
addEventListener("pointerdown", pad, { passive: true });
