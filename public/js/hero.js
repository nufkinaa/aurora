// The picture that carries a page, with its name, its one big fact, its one
// button, and the horizon where it ends. Home's first screen and a title's page.
import { el, icons, keysAt, artUrl, pictureWait } from "./ui.js";
import { horizon } from "./horizon.js";
import { ls } from "./store.js";
import { land } from "./land.js";
import { starsBeside } from "./sky.js";

const imdbOf = (item) => {
  const m = /tt\d+/.exec(String(item.imdbId || "")) || /tt\d+/.exec(String(item.seriesKey || ""));
  return m ? m[0] : null;
};
const HUB = "https://images.metahub.space";

// The pictures to try, best first: the catalogue's artwork, then what the
// title itself has (a frame of the file), then its poster.
const box = () => ({ clientWidth: innerWidth, clientHeight: innerHeight * 0.74 }); // (not on the page yet)
const picturesFor = (item, wide) => {
  const id = imdbOf(item);
  return [id && `${HUB}/background/${wide > 1280 ? "large" : "medium"}/${id}/img`, item.backdrop, item.cover || item.poster].filter(Boolean);
};

// How wide the picture has to be to fill its place, on this screen (css/n/hero.css: beside the words in a wide window).
const widthFor = (at) => {
  const w = (at.clientWidth || innerWidth) * (innerWidth >= 1000 ? 0.78 : 1);
  const h = at.clientHeight || innerHeight * 0.74;
  return Math.min(1920, Math.ceil(Math.max(w, (h * 16) / 9) / 80) * 80);
};

const sizesFor = (at) => {
  const w = widthFor(at);
  return { w, wide: w * Math.min(2, devicePixelRatio || 1) };
};
// The picture and the drawn name a title's page will show, fetched ahead (js/prefetch.js).
export const warmPicture = (item) => {
  const { w, wide } = sizesFor(box());
  const id = imdbOf(item);
  for (const src of [artUrl(picturesFor(item, wide)[0], w), id && !plain.has(id) && artUrl(`${HUB}/logo/medium/${id}/img`, 440)]) {
    if (src) Object.assign(new Image(), { fetchPriority: "low", src });
  }
};

// Titles known to have no drawn name: theirs is typed at once, no waiting.
const NO_LOGO = "aurora-nologo";
const plain = new Set(ls.json(NO_LOGO, []));
const forgetLogo = (id) => {
  plain.add(id);
  ls.setJson(NO_LOGO, [...plain].slice(-300));
};

const titleOf = (item) => item.showTitle || item.title || "";
const nameOf = (item, tag) => {
  const title = titleOf(item);
  const typed = () => el(tag, { class: `hero-name logo-words${title.length > 26 ? " long" : ""}`, dir: "auto" }, title);
  const id = imdbOf(item);
  if (!id || plain.has(id)) return typed();
  const h = el(tag, { class: "hero-name", "aria-label": title });
  const img = el("img", { class: "logo-art", alt: "", src: artUrl(`${HUB}/logo/medium/${id}/img`, 440), decoding: "async" });
  // (a slow line: the name is typed in the drawing's place until it comes)
  const slow = setTimeout(() => h.append(el("span", { class: `logo-words${title.length > 26 ? " long" : ""}`, dir: "auto" }, title)), 900);
  img.addEventListener("load", () => { clearTimeout(slow); h.querySelector(".logo-words")?.remove(); img.classList.add("in"); });
  img.addEventListener("error", () => { clearTimeout(slow); if (navigator.onLine !== false) forgetLogo(id); h.replaceWith(typed()); }, { once: true });
  h.append(img);
  return h;
};

// A wide picture in a tall window shows a third of itself. Which third: the one
// with the faces (skin, and detail in the upper half), not simply the middle.
const aim = (img) => {
  const seen = (img.clientWidth / img.clientHeight) / (img.naturalWidth / img.naturalHeight);
  if (!(seen > 0 && seen < 0.72)) return;
  try {
    const W = 72, H = 40, g = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data;
    const cols = new Float32Array(W);
    for (let y = 1; y < H * 0.72; y++) for (let x = 1; x < W; x++) {
      const i = (y * W + x) * 4, r = px[i], gr = px[i + 1], b = px[i + 2];
      const light = 0.3 * r + 0.59 * gr + 0.11 * b;
      const near = (j) => Math.abs(light - (0.3 * px[j] + 0.59 * px[j + 1] + 0.11 * px[j + 2]));
      const cb = 128 - 0.169 * r - 0.331 * gr + 0.5 * b, cr = 128 + 0.5 * r - 0.419 * gr - 0.081 * b;
      const skin = light > 50 && cb > 80 && cb < 124 && cr > 136 && cr < 172;
      cols[x] += (skin ? 26 : 0) + Math.min(40, near(i - 4) + near(i - W * 4)) * 0.35;
    }
    const wide = Math.max(4, Math.round(seen * W));
    let best = -1, at = 0;
    for (let x = 0; x + wide <= W; x++) {
      let sum = 0;
      for (let k = 0; k < wide; k++) sum += cols[x + k] * (1 - 0.5 * Math.abs((2 * k + 1) / wide - 1)); // (what matters stands in the middle of the window)
      const off = Math.abs((x + wide / 2) / W - 0.5);
      sum *= 1 - 0.24 * off;
      if (sum > best) { best = sum; at = x; }
    }
    img.style.objectPosition = `${((100 * at) / Math.max(1, W - wide)).toFixed(1)}% 0`;
  } catch {}
};

// In a wide window the picture stands at the right, and its light goes on behind
// the words (elia, 2026-12-22): the colours of its left side, mirrored so that
// they meet where it ends. Four by eight of them, so that no shape is left; the
// stylesheet stretches and blurs them (.hero-flow), and the stars lie over it.
const W4 = 4, H8 = 8;
const luma = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
// How strongly it shines: a dark edge gives all its light, a bright one only as much as words can stand
// on; and how dark it is under the words. (Also while a trailer moves in the picture: js/quietTrailer.js.)
export const relight = (flow, shade) => {
  const px = flow.getContext("2d").getImageData(0, 0, W4, H8).data;
  let top = 0, low = 0, edge = 0;
  for (let y = 0; y < H8; y++) for (let x = 0; x < W4; x++) {
    const l = luma(px.subarray((y * W4 + x) * 4));
    top = Math.max(top, l);
    if (x > 1) edge += l / (2 * H8);
    if (y > 2 && x > 1) low = Math.max(low, l); // (what the words reach over)
  }
  flow.style.setProperty("--flow", Math.max(0.3, Math.min(0.8, 80 / (edge + 1), 175 / (top + 1))).toFixed(2));
  shade.style.opacity = Math.max(0, Math.min(0.75, (low - 125) / 110)).toFixed(2);
};
const flowOf = (img, shade) => {
  const W = 64, H = 32, w = W4, h = H8;
  const c = el("canvas", { class: "hero-flow", width: w, height: h, "aria-hidden": "true" });
  try {
    const small = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true });
    small.imageSmoothingQuality = "high";
    small.drawImage(img, 0, 0, img.naturalWidth * 0.6, img.naturalHeight, 0, 0, W, H);
    const px = small.getImageData(0, 0, W, H).data;
    const mean = (x0, x1, y0, y1) => {
      const sum = [0, 0, 0], n = (x1 - x0) * (y1 - y0);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) sum[k] += px[(y * W + x) * 4 + k] / n;
      return sum;
    };
    const g = c.getContext("2d"), out = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      out.data.set([...mean((w - 1 - x) * (W / w), (w - x) * (W / w), y * (H / h), (y + 1) * (H / h)), 255], (y * w + x) * 4);
    }
    g.putImageData(out, 0, 0);
    relight(c, shade);
  } catch {} // (a picture that may not be read: the plain night)
  return c;
};

// spec: { item, small, big, facts: [nodes], story, actions: [nodes], p, sun, dim }
export const hero = (first, { tag = "h1", cls = "" } = {}) => {
  const stars = starsBeside();
  const shade = el("div", { class: "hero-shade" });
  const art = el("div", { class: "hero-art over-horizon" }, stars, shade);
  const say = el("div", { class: "hero-say" });
  const node = el("section", { class: `hero ${cls}`.trim() }, art, say);
  let line = null;
  let shown = null;
  let newest = null; // the picture asked for last: only that one may take the others away

  const paintArt = (item, swap) => {
    const { w, wide } = sizesFor(node.isConnected ? node : box());
    const tries = picturesFor(item, wide);
    const img = el("img", { class: "hero-img", alt: "", decoding: "async" });
    img.fetchPriority = "high";
    newest = img;
    let flow = null;
    const alone = () => { for (const old of [...art.children]) if (old !== img && old !== stars && old !== shade && old !== flow) { old.classList.remove("in"); setTimeout(() => old.remove(), 700); } };
    const next = () => {
      const src = tries.shift();
      if (!src) { if (img === newest) alone(); return img.remove(); } // (no picture is better than another title's)
      img.classList.toggle("soft", !tries.length && src === (item.cover || item.poster));
      img.src = artUrl(src, w);
    };
    img.addEventListener("error", next);
    img.addEventListener("load", () => {
      if (img !== newest) return img.remove();
      aim(img);
      flow = flowOf(img, shade);
      stars.before(flow);
      void flow.offsetWidth; // (so that it comes up with the picture)
      img.classList.add("in");
      flow.classList.add("in");
      alone();
    });
    shade.before(img);
    next();
    if (!swap) pictureWait(img);
  };

  const set = (spec) => {
    const same = shown && imdbOf(shown.item) === imdbOf(spec.item) && (shown.item.showId || shown.item.id) === (spec.item.showId || spec.item.id);
    if (!same) paintArt(spec.item, !!shown);
    // (a drawn name that is on the page stays; one that was typed before the title was known is typed again)
    const had = same && say.querySelector(".hero-name");
    const drawn = had && had.querySelector(".logo-art.in");
    if (drawn) had.setAttribute("aria-label", titleOf(spec.item));
    const name = had && (drawn || titleOf(shown.item) === titleOf(spec.item)) ? had : nameOf(spec.item, tag);
    // (a button in the keyboard's focus keeps it when the words round it change)
    const at = say.contains(document.activeElement) && keysAt() ? [...say.querySelectorAll(".hero-do > *")].indexOf(document.activeElement) : -1;
    say.replaceChildren(...[
      name,
      spec.facts && spec.facts.length ? el("div", { class: "facts" }, spec.facts) : null,
      spec.small ? el("div", { class: "hero-small", dir: "auto" }, spec.small) : null,
      spec.big ? el("div", { class: "hero-big" }, spec.big) : null,
      spec.story ? el("p", { class: "hero-story", dir: "auto" }, spec.story) : null,
      el("div", { class: "hero-do" }, spec.actions),
      spec.after || null,
    ].filter(Boolean));
    if (at >= 0) land(say.querySelectorAll(".hero-do > *")[at]);
    const now = horizon(spec.p || 0, { sun: spec.sun, dim: spec.dim });
    if (line) line.replaceWith(now); else node.append(now);
    line = now;
    if (shown && !same) { say.classList.remove("fresh"); void say.offsetWidth; say.classList.add("fresh"); }
    shown = spec;
  };
  set(first);
  return { node, set, get item() { return shown.item; } };
};

export const playButton = (label, onclick, attrs = {}) =>
  el("button", { type: "button", class: "btn btn-primary focusable", onclick, html: `${icons.play}<span>${label}</span>`, ...attrs });
export const moreButton = (onclick, attrs = {}) =>
  el("button", { type: "button", class: "btn btn-icon focusable", "aria-label": "More", "aria-haspopup": "menu", html: icons.more, onclick, ...attrs });
