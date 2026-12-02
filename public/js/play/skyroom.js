// Aurora Play — the living sky: the room a story travels through (Wrapped's
// 2026 look). The plain room (room.js) is a still starfield and two soft
// lights; this one is a place:
//
//   - aurora CURTAINS, painted once on a small canvas — a band of vertical
//     rays along a wandering edge, the way the real thing hangs — and then
//     only swayed (transform) and cross-faded (opacity). Each chapter has a
//     MOOD (a set of three colours); two canvases take turns, so a change of
//     mood is one blit and a fade, never a repaint per frame.
//   - two layers of stars, wider than the screen: the story PANS across them
//     as it moves from chapter to chapter (the near stars further than the
//     far ones — depth), and a mouse leans them a little.
//   - a shooting star now and then, and the kit's twinkles.
//
//   const sky = skyRoom({ seed, mood })   -> { el, setMood(name), pan(t),
//                                              destroy() }
//       setMood(name)  one of MOODS (unknown: "green"); fades over 1.6 s
//       pan(t)         where the story is, 0 (first chapter) .. 1 (last)
//   paintCurtain(ctx, w, h, colors, { seed, bands, strength })   the painter,
//       pure drawing: the share card hangs the same curtain
//   MOODS            name -> three [r, g, b]
//
// Everything that moves is transform or opacity on its own layer; nothing is
// painted while it plays. Under reduced motion (.is-still) the sky is the
// same picture, held still, and a mood changes at once.
// CSS: .play-sky* in css/play.css (section 2).
import { paintStars } from "./sharecard.js";
import { reduced } from "./motion.js";

export const MOODS = {
  green: [[92, 245, 184], [58, 211, 230], [160, 131, 255]],
  gold: [[255, 205, 96], [92, 245, 184], [255, 150, 90]],
  rose: [[255, 134, 208], [160, 131, 255], [58, 211, 230]],
  violet: [[160, 131, 255], [96, 128, 255], [92, 245, 184]],
  teal: [[58, 211, 230], [92, 245, 184], [110, 130, 255]],
};

const rand = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// A curtain: for every column a ray, brightest at the curtain's lower edge
// (which wanders across the picture) and fading upwards into the next colour;
// how bright and how tall each ray is ripples along the edge — that ripple is
// what makes it read as a curtain and not a glow.
export const paintCurtain = (ctx, w, h, colors, { seed = 1, bands = 2, strength = 1 } = {}) => {
  const r = rand(seed);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const step = Math.max(1, Math.round(w / 260));
  for (let b = 0; b < bands; b++) {
    const [cr, cg, cb] = colors[b % colors.length];
    const [tr, tg, tb] = colors[(b + 1) % colors.length];
    const base = h * (0.6 + b * 0.17 + (r() - 0.5) * 0.06);
    const f1 = ((1.1 + r() * 1.2) * Math.PI * 2) / w, p1 = r() * 6.28;
    const f2 = ((2.6 + r() * 2.4) * Math.PI * 2) / w, p2 = r() * 6.28;
    const f3 = ((8 + r() * 9) * Math.PI * 2) / w, p3 = r() * 6.28;
    const gain = strength * (b === 0 ? 1 : 0.7);
    for (let x = 0; x < w; x += step) {
      const y = base + h * 0.1 * Math.sin(x * f1 + p1) + h * 0.04 * Math.sin(x * f2 + p2);
      const ray = 0.5 + 0.5 * Math.sin(x * f3 + p3 + 2.2 * Math.sin(x * f2 * 0.7 + p1));
      const env = Math.pow(Math.sin((Math.PI * (x + 0.5)) / w), 0.7); // (nothing at the sides: the layer is wider than the screen)
      const a = gain * (0.045 + 0.24 * ray * ray) * env;
      const len = h * (0.3 + 0.24 * ray + 0.08 * Math.sin(x * f1 * 1.7 + p2));
      const g = ctx.createLinearGradient(0, y, 0, y - len);
      g.addColorStop(0, `rgba(${cr},${cg},${cb},${a.toFixed(3)})`);
      g.addColorStop(0.4, `rgba(${(cr + tr) >> 1},${(cg + tg) >> 1},${(cb + tb) >> 1},${(a * 0.5).toFixed(3)})`);
      g.addColorStop(1, `rgba(${tr},${tg},${tb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x, y - len, step, len);
      const foot = h * 0.06;
      const f = ctx.createLinearGradient(0, y, 0, y + foot);
      f.addColorStop(0, `rgba(${cr},${cg},${cb},${a.toFixed(3)})`);
      f.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      ctx.fillStyle = f;
      ctx.fillRect(x, y, step, foot);
    }
  }
  ctx.restore();
};

const CW = 420, CH = 260; // a curtain's own pixels: small on purpose — stretched over the sky it is soft for free

export const skyRoom = ({ seed = 5, mood = "green" } = {}) => {
  const el = document.createElement("div");
  el.className = "play-room play-sky";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML =
    '<div class="play-sky-pan play-sky-pan--far"><canvas class="play-sky-stars"></canvas></div>' +
    '<div class="play-sky-pan play-sky-pan--mid"><canvas class="play-sky-curtain is-on"></canvas><canvas class="play-sky-curtain play-sky-curtain--b"></canvas></div>' +
    '<div class="play-sky-pan play-sky-pan--near"><canvas class="play-sky-stars"></canvas>' +
    Array.from({ length: 7 }, (_, i) => `<i class="play-twinkle" style="--i:${i}"></i>`).join("") + "</div>" +
    '<i class="play-sky-meteor"></i>';
  const [farC, nearC] = el.querySelectorAll(".play-sky-stars");
  const curtains = [...el.querySelectorAll(".play-sky-curtain")];
  for (const c of curtains) { c.width = CW; c.height = CH; }
  const still = reduced();
  if (still) el.classList.add("is-still");

  // the curtains, one painted picture per mood (made when first wanted)
  const painted = new Map();
  const pictureOf = (name) => {
    if (painted.has(name)) return painted.get(name);
    const c = document.createElement("canvas");
    c.width = CW; c.height = CH;
    const ctx = c.getContext("2d");
    if (ctx) paintCurtain(ctx, CW, CH, MOODS[name], { seed: seed * 31 + Object.keys(MOODS).indexOf(name) * 7 + 3 });
    painted.set(name, c);
    return c;
  };
  let on = 0;
  let now = null;
  const show = (canvas, name) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, CW, CH);
    ctx.drawImage(pictureOf(name), 0, 0);
  };
  const setMood = (name) => {
    if (!MOODS[name]) name = "green";
    if (name === now) return;
    const first = now == null;
    now = name;
    if (first) return show(curtains[on], name);
    on = 1 - on;
    show(curtains[on], name);
    curtains[on].classList.add("is-on");
    curtains[1 - on].classList.remove("is-on");
  };
  setMood(mood);
  // the other moods are painted between frames, long before they are wanted
  const names = Object.keys(MOODS);
  let warm = 0;
  let warmT = setTimeout(function next() {
    if (warm >= names.length) return;
    pictureOf(names[warm++]);
    warmT = setTimeout(next, 350);
  }, 900);

  // the stars: wider than the screen (the pan), painted once per size
  let w = 0, h = 0;
  const paint = () => {
    const nw = window.innerWidth, nh = window.innerHeight;
    if (nw === w && Math.abs(nh - h) < 120) return; // (a phone's toolbar coming and going is not a new sky)
    w = nw; h = nh;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const layer = (canvas, over, opts, glints) => {
      const cw = w * over;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      paintStars(ctx, cw, h, opts);
      if (!glints) return;
      // a few of the near stars have a glint: a soft halo and a thin cross
      const r = rand(opts.seed + 99);
      for (let i = 0; i < glints; i++) {
        const x = r() * cw, y = r() * h * 0.92, s = 5 + r() * 7;
        const g = ctx.createRadialGradient(x, y, 0, x, y, s);
        g.addColorStop(0, "rgba(255,255,255,0.85)");
        g.addColorStop(0.25, "rgba(210,225,255,0.3)");
        g.addColorStop(1, "rgba(210,225,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.fillRect(x - s * 1.3, y - 0.4, s * 2.6, 0.8);
        ctx.fillRect(x - 0.4, y - s * 1.3, 0.8, s * 2.6);
      }
    };
    layer(farC, 1.2, { seed, count: Math.round(Math.min(300, (w * h) / 4200)) });
    layer(nearC, 1.5, { seed: seed + 17, count: Math.round(Math.min(70, (w * h) / 22000)) }, Math.round(Math.min(12, 4 + w / 220)));
  };
  let t = 0;
  const onResize = () => { clearTimeout(t); t = setTimeout(paint, 150); };
  requestAnimationFrame(paint);
  window.addEventListener("resize", onResize);

  // a mouse leans the sky (never a finger: a phone's story is swiped)
  let raf = 0, px = 0, py = 0;
  const onPointer = (e) => {
    if (e.pointerType !== "mouse") return;
    px = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    py = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      el.style.setProperty("--px", px.toFixed(3));
      el.style.setProperty("--py", py.toFixed(3));
    });
  };
  if (!still) window.addEventListener("pointermove", onPointer, { passive: true });

  return {
    el,
    setMood,
    pan: (v) => el.style.setProperty("--pan", String(Math.max(0, Math.min(1, v || 0)).toFixed(4))),
    get mood() { return now; },
    destroy: () => {
      clearTimeout(t);
      clearTimeout(warmT);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      el.remove();
    },
  };
};
