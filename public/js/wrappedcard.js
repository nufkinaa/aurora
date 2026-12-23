// What Wrapped draws with a brush: the light of a year (paintLight) and the picture to share.
// Both are painted once, never per frame. The picture carries this person's own name and numbers
// only: nobody else, no device, no address.
import { artUrl, el } from "./ui.js";
import * as R from "./wrappedrules.js";

const TRACK = [[0, [70, 240, 166]], [0.35, [67, 211, 196]], [0.62, [111, 141, 255]], [1, [165, 107, 255]]];
const colourAt = (t) => {
  const i = Math.max(1, TRACK.findIndex(([o]) => o >= t));
  const [a, x] = TRACK[i - 1];
  const [b, y] = TRACK[i];
  return x.map((v, n) => Math.round(v + (y[n] - v) * ((t - a) / (b - a))));
};
const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// The light is the day itself: noon at both ends, midnight in the middle, and every hour as high
// as it was watched. (Without the hours of an old server: a quiet evening.)
const EVENING = [6, 3, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 3, 4, 6, 8, 10, 10, 9, 8];
const paintLight = (g, w, h, byHour) => {
  const hours = (byHour || []).some(Boolean) ? byHour : EVENING;
  const max = Math.max(...hours);
  const from = (n) => Math.sqrt((hours[((n % 24) + 24) % 24] || 0) / max);
  const amount = (t) => {
    const at = t * 24 + 11.5;
    const k = at - Math.floor(at);
    const s = (1 - Math.cos(k * Math.PI)) / 2;
    return from(Math.floor(at)) * (1 - s) + from(Math.floor(at) + 1) * s;
  };
  g.save();
  g.globalCompositeOperation = "lighter";
  for (let x = 0; x < w; x++) {
    const t = x / w;
    const a = 0.1 + 0.9 * amount(t);
    // the folds of a curtain, broad ones and fine ones
    const fold = 0.5 + 0.5 * Math.sin(t * 58 + 2.4 * Math.sin(t * 17 + 1));
    const ray = 0.6 * fold + 0.4 * (0.5 + 0.5 * Math.sin(t * 211 + 3 * Math.sin(t * 41)));
    const tall = h * (0.2 + 0.78 * a) * (0.7 + 0.3 * ray);
    const c = colourAt(t);
    const top = colourAt(Math.min(1, t + 0.3));
    const light = (0.16 + 0.62 * a) * (0.3 + 0.7 * ray);
    const paint = g.createLinearGradient(0, h, 0, h - tall);
    paint.addColorStop(0, `rgba(${c},${light.toFixed(3)})`);
    paint.addColorStop(0.35, `rgba(${c},${(light * 0.62).toFixed(3)})`);
    paint.addColorStop(0.7, `rgba(${top},${(light * 0.22).toFixed(3)})`);
    paint.addColorStop(1, `rgba(${top},0)`);
    g.fillStyle = paint;
    g.fillRect(x, h - tall, 1, tall);
  }
  g.restore();
};
// its canvas, small on purpose: spread over the sky it is soft for nothing
export const lightCanvas = (byHour) => {
  const c = el("canvas", { width: "720", height: "300", "aria-hidden": "true" });
  const g = c.getContext("2d");
  if (g) paintLight(g, 720, 300, byHour);
  return c;
};

const picture = (url, ms = 3500) => new Promise((done) => {
  if (!url) return done(null);
  const img = new Image();
  const late = setTimeout(() => done(null), ms);
  img.onload = () => { clearTimeout(late); done(img); };
  img.onerror = () => { clearTimeout(late); done(null); };
  img.src = url;
});

// The words of `text` in lines no wider than `wide`; what does not fit ends in "…".
const wrapLines = (measure, text, wide, most = 2) => {
  const cut = (s) => { let t = s; while (t.length > 1 && measure(`${t}…`) > wide) t = t.slice(0, -1).trimEnd(); return `${t}…`; };
  const lines = [];
  const words = String(text || "").split(/\s+/).filter(Boolean);
  while (words.length && lines.length < most) {
    let line = words.shift();
    if (measure(line) > wide) line = cut(line);
    else while (words.length && measure(`${line} ${words[0]}`) <= wide) line += ` ${words.shift()}`;
    lines.push(line);
  }
  if (words.length && lines.length) lines.push(cut(`${lines.pop()} ${words[0]}`));
  return lines;
};

const W = 1080;
const H = 1920;
const X = 92;
export const paintCard = async ({ w, type, name, kids, year }) => {
  const canvas = el("canvas", { width: String(W), height: String(H) });
  const g = canvas.getContext("2d");
  if (!g) return null;
  await Promise.all([400, 600, 760].map((n) => document.fonts?.load?.(`${n} 40px "Aurora Text"`))).catch(() => {});
  const top = w.topTitles && w.topTitles[0];
  const poster = top ? await picture(artUrl(top.poster, 400)) : null;
  const font = (px, weight = 600) => { g.font = `${weight} ${px}px "Aurora Text", "Aurora Text Ext", "Segoe UI Variable Display", system-ui, sans-serif`; };
  const wide = (s) => g.measureText(s).width;
  const say = (text, x, y, px, weight, colour, most = W - 2 * X) => {
    font(px, weight);
    while (px > 24 && wide(text) > most) font(--px, weight);
    g.letterSpacing = `${(-0.03 * px).toFixed(1)}px`;
    g.fillStyle = colour;
    g.fillText(text, x, y);
    g.letterSpacing = "0px";
  };
  const INK = "#f4f3fa", INK2 = "#bdbbcf";
  // the night, its stars, and the light of this year
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#0d0a1f"); sky.addColorStop(0.6, "#07070d"); sky.addColorStop(1, "#060b0c");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const rnd = seeded(11);
  for (let i = 0; i < 420; i++) {
    g.fillStyle = `rgba(255,255,255,${(0.1 + 0.5 * rnd() ** 2).toFixed(2)})`;
    g.beginPath(); g.arc(rnd() * W, rnd() * 1200, 0.7 + 1.6 * rnd() ** 6, 0, 7); g.fill();
  }
  const EDGE = 1190; // where the planet begins at the sides; its middle stands 96 higher
  const light = lightCanvas(w.byHour);
  g.imageSmoothingQuality = "high";
  g.drawImage(light, 0, EDGE - 760, W, 760);
  const edge = () => { g.beginPath(); g.moveTo(-20, EDGE + 4); g.quadraticCurveTo(W / 2, EDGE - 192, W + 20, EDGE + 4); };
  edge(); g.lineTo(W + 20, H); g.lineTo(-20, H); g.closePath();
  const ground = g.createLinearGradient(0, EDGE - 100, 0, H);
  ground.addColorStop(0, "#08080f"); ground.addColorStop(1, "#050509");
  g.fillStyle = ground; g.fill();
  const rim = g.createLinearGradient(0, 0, W, 0);
  for (const [at, c] of TRACK) rim.addColorStop(at, `rgb(${c})`);
  g.strokeStyle = rim; g.lineWidth = 5; g.shadowColor = "rgba(140,220,255,.9)"; g.shadowBlur = 34;
  edge(); g.stroke(); g.shadowBlur = 0;
  // who, and how much
  const f = R.hoursFelt(w.totalSec);
  g.textAlign = "center";
  say(`${name}’s ${year}`, W / 2, 190, 62, 600, INK);
  say(f.value, W / 2, 480, 300, 760, "#fff");
  say(`${f.unit} watched`, W / 2, 586, 56, 600, INK);
  // what kind of viewer
  say(type.name, W / 2, 1326, 88, 740, "#fff");
  font(36, 500);
  wrapLines(wide, type.verdict, W - 2 * X - 40, 2).forEach((l, i) => say(l, W / 2, 1394 + i * 50, 36, 500, INK2));
  // the one they watched most, and the place on the board when it flatters
  const place = R.rankFor(w, { kids });
  g.textAlign = "left";
  if (top) {
    const pw = 176, ph = 264, y = 1526, x = X;
    if (poster) {
      const k = Math.max(pw / poster.naturalWidth, ph / poster.naturalHeight);
      g.save();
      g.beginPath(); g.roundRect ? g.roundRect(x, y, pw, ph, 24) : g.rect(x, y, pw, ph); g.clip();
      g.drawImage(poster, x + (pw - poster.naturalWidth * k) / 2, y, poster.naturalWidth * k, poster.naturalHeight * k);
      g.restore();
    }
    const tx = poster ? x + pw + 40 : x;
    font(54, 700);
    const lines = wrapLines(wide, top.name, W - X - tx, 2);
    const y0 = y + (lines.length > 1 ? 58 : 88);
    say("Watched the most", tx, y0, 32, 500, INK2);
    lines.forEach((l, i) => say(l, tx, y0 + 64 + i * 62, 54, 700, INK, W - X - tx));
    say(R.fmtH(top.sec) + (place && place.flattering ? ` · ${R.ordinal(place.rank)} of ${place.of} on this Aurora` : ""), tx, y0 + 64 + lines.length * 62 - 6, 32, 500, INK2, W - X - tx);
  }
  g.textAlign = "center";
  say("Aurora Wrapped", W / 2, 1866, 30, 600, "#9492a8");
  return canvas;
};

export const canShare = () => {
  try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.png", { type: "image/png" })] })); } catch { return false; }
};
// The browser's own share sheet where it takes a picture, else a download. -> "shared" | "saved" | "no" | null (they changed their mind)
export const shareCard = async (canvas, { filename, text }) => {
  const blob = canvas && await new Promise((done) => { try { canvas.toBlob(done, "image/png"); } catch { done(null); } });
  if (!blob) return "no";
  if (canShare()) {
    try { await navigator.share({ files: [new File([blob], filename, { type: "image/png" })], title: "Aurora Wrapped", text }); return "shared"; }
    catch (e) { if (e && e.name === "AbortError") return null; } // (some refuse files after all: save it)
  }
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return "saved";
};
