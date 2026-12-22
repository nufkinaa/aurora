// The night behind every page (css/n/sky.css): stars drawn once, small and
// quiet, and a handful that breathe. Nothing here runs per frame.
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

let sky = null;
let size = "";
const paint = () => {
  const w = innerWidth;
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
  document.addEventListener("visibilitychange", () => document.documentElement.classList.toggle("asleep", document.hidden));
};
