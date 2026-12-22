// The horizon: the planet's edge under a title's picture, lit as far as you
// are through it, a small sun where you stopped (css/n/sky.css). Its colours
// belong to the whole track, so the same place always has the same colour.
import { el } from "./ui.js";

const TRACK = [[0, "#46f0a6"], [0.35, "#43d3c4"], [0.62, "#6f8dff"], [1, "#a56bff"]];
const EDGE = '<path class="KIND" d="M0 100Q500 -100 1000 100"/>';
let seq = 0;

const colourAt = (t) => {
  const i = TRACK.findIndex(([o]) => o >= t);
  if (i <= 0) return TRACK[0][1];
  const [a, ca] = TRACK[i - 1];
  const [b, cb] = TRACK[i];
  const rgb = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const k = (t - a) / (b - a);
  const [x, y] = [rgb(ca), rgb(cb)];
  return `rgb(${x.map((v, n) => Math.round(v + (y[n] - v) * k)).join(",")})`;
};
// The track's gradient: full light up to p, a breath of its colours after it.
const stops = (p, full, rest) => {
  const at = [...TRACK.map(([o]) => o), p, Math.min(1, p + 0.05)].sort((a, b) => a - b);
  return at.map((t, i) => `<stop offset="${t}" stop-color="${colourAt(t)}" stop-opacity="${t < p || (t === p && at.indexOf(p) === i) ? full : rest}"/>`).join("");
};

// p: 0..1, how far through. sun: false for something not started or finished.
export const horizon = (p = 0, { sun = p > 0 && p < 1, dim = false } = {}) => {
  const id = `hz${++seq}`;
  const at = Math.max(0, Math.min(1, p));
  const grad = (kind, full, rest) => `<linearGradient id="${id}${kind}" gradientUnits="userSpaceOnUse" x1="0" x2="1000" y1="0" y2="0">${stops(at, full, rest)}</linearGradient>`;
  const line = (cls, kind) => EDGE.replace("KIND", cls).replace("/>", ` stroke="url(#${id}${kind})"/>`);
  const k = dim ? 0.4 : 1;
  const box = el("div", {
    class: "horizon", "aria-hidden": "true", style: `--p:${at}`,
    html: `<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><defs>${grad("a", k, 0.14)}${grad("b", k, 0)}</defs></svg>
<div class="glow"><svg class="air" viewBox="0 0 1000 100" preserveAspectRatio="none">${line("", "a")}</svg><svg class="near" viewBox="0 0 1000 100" preserveAspectRatio="none">${line("", "b")}</svg></div>
<svg viewBox="0 0 1000 100" preserveAspectRatio="none">${EDGE.replace("KIND", "edge")}${line("lit", "b")}</svg>${sun ? '<i class="sun"></i>' : ""}`,
  });
  return box;
};

// The sky that moves while something gets ready.
export const rise = () => el("div", { class: "rise", "aria-hidden": "true", html: "<i></i><i></i><i></i><i></i><i></i>" });
