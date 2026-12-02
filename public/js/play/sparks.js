// Aurora Play — sparks: a light burst for the moments inside a story (a
// number landing, a rank revealed, a stamp), cheap enough to run beside
// other motion on a slow phone. burst.js is the big reward (a gradient per
// meteor per frame); this one draws every spark from a small picture made
// once per colour — a blit and a plain line each — so forty of them cost a
// fraction of a millisecond a frame.
//
//   sparkBurst(host, { x, y, count, colors, ms, reach, gravity, cone, angle,
//                      size, seed }) -> Promise (when the last one is out)
//       x / y     0..1 of the host (default: the middle)
//       reach     how far they fly, in host-diagonals (default 0.32)
//       gravity   how much they fall as they go (0: a ring; 1: a fountain)
//       cone      the spread in radians (default: all round), about `angle`
//       (-PI/2 is straight up)
//   warmSparks(colors)   make the colours' pictures ahead of the moment
//   sparks(count, seed, cone, angle)   pure: the set — the same for the same
//       seed (tested)
//
// Under reduced motion, or with the page hidden, nothing is drawn.
import { reduced } from "./motion.js";

const rand = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const sparks = (count = 32, seed = 1, cone = Math.PI * 2, angle = -Math.PI / 2) => {
  const r = rand(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({
      angle: angle + ((i + 0.5) / count - 0.5) * cone + (r() - 0.5) * (cone / count) * 1.6,
      speed: 0.45 + r() * 0.55, // of the reach
      size: 0.6 + r() * 0.9,
      color: Math.floor(r() * 4),
      delay: r() * 0.1, // s
      life: 0.65 + r() * 0.5, // of the whole time
      star: r() > 0.72, // a four-point glint instead of a streak
    });
  }
  return out;
};

const SPRITE = 48;
const sprites = new Map();
const spriteOf = (color) => {
  if (sprites.has(color)) return sprites.get(color);
  const c = document.createElement("canvas");
  c.width = c.height = SPRITE;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(SPRITE / 2, SPRITE / 2, 0, SPRITE / 2, SPRITE / 2, SPRITE / 2);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.16, "#fff");
    g.addColorStop(0.3, color);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SPRITE, SPRITE);
    // (the gradient's own colour, thinned towards the rim)
    ctx.globalCompositeOperation = "destination-in";
    const m = ctx.createRadialGradient(SPRITE / 2, SPRITE / 2, 0, SPRITE / 2, SPRITE / 2, SPRITE / 2);
    m.addColorStop(0, "rgba(0,0,0,1)");
    m.addColorStop(0.3, "rgba(0,0,0,0.7)");
    m.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = m;
    ctx.fillRect(0, 0, SPRITE, SPRITE);
  }
  sprites.set(color, c);
  return c;
};

export const warmSparks = (colors = ["#ffe08a", "#ffd166", "#fff2c2", "#7ef7c9"]) => { try { colors.forEach(spriteOf); } catch {} };

export const sparkBurst = (host, { x = 0.5, y = 0.5, count = 32, colors = ["#ffe08a", "#ffd166", "#fff2c2", "#7ef7c9"], ms = 1300, reach = 0.32, gravity = 0.3, cone = Math.PI * 2, angle = -Math.PI / 2, size = 1, seed = (Date.now() % 9973) + 1 } = {}) =>
  new Promise((resolve) => {
    if (!host || reduced() || document.hidden) return resolve();
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return resolve();
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const diag = Math.hypot(box.width, box.height);
    // the canvas is only as big as the burst can reach (a whole-stage canvas
    // is a large thing to make and to clear on a phone)
    const R = diag * reach * 1.05 + 30 * size;
    const cx = box.width * x, cy = box.height * y;
    const x0 = Math.max(0, Math.floor(cx - R)), y0 = Math.max(0, Math.floor(cy - R));
    const x1 = Math.min(box.width, Math.ceil(cx + R)), y1 = Math.min(box.height, Math.ceil(cy + R + diag * reach * gravity));
    if (x1 - x0 < 2 || y1 - y0 < 2) return resolve();
    const canvas = document.createElement("canvas");
    canvas.className = "play-burst";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = `inset:auto;left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
    canvas.width = Math.round((x1 - x0) * dpr);
    canvas.height = Math.round((y1 - y0) * dpr);
    host.append(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) { canvas.remove(); return resolve(); }
    ctx.scale(dpr, dpr);
    const ox = cx - x0, oy = cy - y0;
    const set = sparks(count, seed, cone, angle);
    const pics = colors.map(spriteOf);
    const T = ms / 1000;
    const t0 = performance.now();
    let raf = 0;
    const frame = (nowT) => {
      const t = (nowT - t0) / 1000;
      ctx.clearRect(0, 0, x1 - x0, y1 - y0);
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      for (const p of set) {
        const life = p.life * T;
        const lt = t - p.delay;
        if (lt <= 0 || lt > life) continue;
        const k = lt / life;
        const e = 1 - Math.pow(1 - k, 2.6); // fast out, slowing
        const d = diag * reach * p.speed * e;
        const fall = diag * reach * gravity * k * k * 0.9;
        const hx = ox + Math.cos(p.angle) * d;
        const hy = oy + Math.sin(p.angle) * d + fall;
        const a = k < 0.12 ? k / 0.12 : 1 - Math.pow((k - 0.12) / 0.88, 1.8);
        const s = 9 * p.size * size * (1 - k * 0.45);
        const pic = pics[p.color % pics.length];
        if (p.star) {
          const tw = 0.6 + 0.4 * Math.sin(lt * 26 + p.angle * 5);
          ctx.globalAlpha = Math.max(0, a) * tw;
          ctx.drawImage(pic, hx - s, hy - s, s * 2, s * 2);
          ctx.fillStyle = "#fff";
          ctx.fillRect(hx - s * 1.5, hy - 0.5, s * 3, 1);
          ctx.fillRect(hx - 0.5, hy - s * 1.5, 1, s * 3);
        } else {
          // the tail: where it was a moment ago
          const k0 = Math.max(0, k - 0.09);
          const e0 = 1 - Math.pow(1 - k0, 2.6);
          const d0 = diag * reach * p.speed * e0;
          const tx = ox + Math.cos(p.angle) * d0;
          const ty = oy + Math.sin(p.angle) * d0 + diag * reach * gravity * k0 * k0 * 0.9;
          ctx.globalAlpha = Math.max(0, a) * 0.45;
          ctx.strokeStyle = colors[p.color % colors.length];
          ctx.lineWidth = 1.6 * p.size * size;
          ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
          ctx.globalAlpha = Math.max(0, a);
          ctx.drawImage(pic, hx - s, hy - s, s * 2, s * 2);
        }
      }
      ctx.globalAlpha = 1;
      if (t < T + 0.12 && document.body.contains(canvas) && !document.hidden) raf = requestAnimationFrame(frame);
      else { cancelAnimationFrame(raf); canvas.remove(); resolve(); }
    };
    raf = requestAnimationFrame(frame);
  });
