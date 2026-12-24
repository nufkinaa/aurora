// The night behind every page (css/n/sky.css): stars drawn once, small and
// quiet, and a handful that breathe. Nothing here runs per frame.
import { viewWidth } from "./ui.js";

const TINT = ["255,255,255", "255,255,255", "232,236,255", "206,200,255", "190,246,222"];

const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const draw = (canvas, w, h) => {
  const rnd = seeded(11);
  const phone = w < 760;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const g = canvas.getContext("2d");
  g.scale(dpr, dpr);
  const many = Math.min(900, Math.round((w * h) / 1900));
  for (let i = 0; i < many; i++) {
    // more of them along the faint band from the lower left to the upper right
    let x = rnd() * w;
    let y = rnd() * h;
    if (rnd() < 0.5) {
      const t = rnd();
      x = w * (-0.05 + 1.1 * t) + (rnd() + rnd() - 1) * w * 0.14;
      y = h * (0.96 - 0.86 * t) + (rnd() + rnd() - 1) * h * 0.24;
    }
    // (almost all are faint specks: words lie on top of them)
    // Bright ones keep to the edges of the picture, where nothing is written; on a phone none
    // stand behind the heading. (Every number is drawn from the seed, so the sky stays the same.)
    const bright = rnd() ** 7;
    const edge = !phone && (x < 56 || x > w - 56);
    const big = edge ? bright : Math.min(bright, 0.06);
    const shine = 0.1 + 0.42 * rnd() ** 2 + 0.3 * big;
    g.fillStyle = `rgba(${TINT[(rnd() * TINT.length) | 0]},${edge ? shine : Math.min(shine, phone ? 0.3 : 0.34)})`;
    if (phone && y < 130) continue;
    g.beginPath();
    g.arc(x, y, 0.35 + 0.75 * big, 0, 7);
    g.fill();
  }
};

// The stars beside a page's large picture (js/hero.js, css/n/hero.css: .hero-stars). They
// lie under it, so they come out where it fades; the stylesheet thins them behind the words.
export const starsBeside = () => {
  const node = document.createElement("div");
  node.className = "hero-stars";
  if (!matchMedia("(min-width: 1000px)").matches) return node; // (the picture fills the page there)
  const w = Math.min(1600, Math.round(innerWidth * 0.6));
  const h = 760;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const canvas = Object.assign(document.createElement("canvas"), { width: w * dpr, height: h * dpr });
  const g = canvas.getContext("2d");
  const rnd = seeded(29);
  g.scale(dpr, dpr);
  for (let i = Math.round((w * h) / 4600); i > 0; i--) {
    const bright = rnd() ** 4;
    g.fillStyle = `rgba(${TINT[(rnd() * TINT.length) | 0]},${(0.22 + 0.68 * bright).toFixed(2)})`;
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, 0.45 + 0.85 * bright, 0, 7);
    g.fill();
  }
  node.append(canvas);
  if (document.documentElement.dataset.fx !== "low") {
    for (let i = 0; i < 7; i++) {
      const b = document.createElement("b");
      b.style.cssText = `left:${(4 + rnd() * 46).toFixed(1)}%;top:${(14 + rnd() * 40).toFixed(1)}%;animation-delay:-${(rnd() * 12).toFixed(1)}s;animation-duration:${(5 + rnd() * 6).toFixed(1)}s`;
      node.append(b);
    }
  }
  return node;
};

// The ones that breathe stand still when nobody has touched anything for a while, and while a page is
// being scrolled, up to a moment after it. The screen draws a frame for every step of a breath: on a page
// at rest that was five sixths of all the work there was, and a quarter of the graphics work of going
// down Home, stroke by stroke (tools/backend-perf/inuse.js, "still" and "home").
const STILL_MS = 15000;
const SCROLLED_MS = 1500;
const breathing = () => {
  const root = document.documentElement;
  let last = performance.now();
  let scrolled = -SCROLLED_MS;
  let held = false;
  let t = 0;
  const look = () => {
    const now = performance.now();
    const scrolling = scrolled + SCROLLED_MS - now;
    const left = last + STILL_MS - now;
    const hold = scrolling > 0 || left <= 0;
    if (hold !== held) root.classList.toggle("at-rest", (held = hold));
    clearTimeout(t);
    t = left > 0 ? setTimeout(look, scrolling > 0 ? scrolling : left) : 0;
  };
  const moved = (e) => {
    last = performance.now();
    if (e.type === "scroll") scrolled = last;
    if (!t || held !== (last < scrolled + SCROLLED_MS)) look();
  };
  look();
  for (const ev of ["pointerdown", "pointermove", "touchmove", "wheel", "scroll", "keydown", "aurora-route"]) addEventListener(ev, moved, { capture: true, passive: true });
};

let sky = null;
let size = "";
const paint = () => {
  const w = viewWidth(); // (read here, with nothing on the page yet, the width costs no layout later)
  const h = Math.max(innerHeight, screen.height * 0.8) + 140;
  // (a phone's address bar coming and going is not a new size)
  const now = `${w}|${Math.round(h / 200)}`;
  if (now === size) return;
  size = now;
  draw(sky.querySelector("canvas"), w, h);
};

export const startSky = () => {
  if (sky) return;
  sky = document.createElement("div");
  sky.className = "sky";
  sky.setAttribute("aria-hidden", "true");
  const rnd = seeded(5);
  const few = document.documentElement.dataset.fx === "low" ? 0 : innerWidth < 760 ? 6 : 12;
  // the breathing ones keep to the sides, away from what is read
  sky.innerHTML = `<div class="sky-far"></div><canvas class="sky-stars"></canvas>${Array.from({ length: few }, (_, i) => {
    const x = i % 2 ? rnd() * 3.4 : 96.6 + rnd() * 3.4;
    const y = 16 + rnd() * 84;
    return `<b style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;animation-delay:-${(rnd() * 12).toFixed(1)}s;animation-duration:${(5 + rnd() * 6).toFixed(1)}s"></b>`;
  }).join("")}`;
  document.body.prepend(sky);
  paint();
  let t = 0;
  addEventListener("resize", () => { clearTimeout(t); t = setTimeout(paint, 200); }, { passive: true });
  if (few) breathing();
  document.addEventListener("visibilitychange", () => document.documentElement.classList.toggle("asleep", document.hidden));
};
