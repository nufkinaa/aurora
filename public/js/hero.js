// The picture that carries a page, with its name, its one big fact, its one
// button, and the horizon where it ends. Home's first screen and a title's page.
import { el, icons, keysAt, artUrl, pictureWait } from "./ui.js";
import { horizon } from "./horizon.js";
import { ls } from "./store.js";
import { land } from "./land.js";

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
  const w = (at.clientWidth || innerWidth) * (innerWidth >= 1000 ? 0.74 : 1);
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

// Drawn names come with an empty margin of their own, so they would stand to the
// right of the words under them. Read once, small; the picture is moved by it.
const evenEdge = (img) => {
  try {
    const w = 96, h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
    const g = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    let x0 = w, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; y1 = y; }
    if (x1 < x0) return;
    img.style.setProperty("--l", (x0 / w).toFixed(3));
    img.style.setProperty("--mid", ((x0 + x1 + 1) / 2 / w - 0.5).toFixed(3));
    img.style.setProperty("--b", (1 - (y1 + 1) / h).toFixed(3));
  } catch {}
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
  img.addEventListener("load", () => { clearTimeout(slow); h.querySelector(".logo-words")?.remove(); evenEdge(img); img.classList.add("in"); });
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

// spec: { item, small, big, facts: [nodes], story, actions: [nodes], p, sun, dim }
export const hero = (first, { tag = "h1", cls = "" } = {}) => {
  const art = el("div", { class: "hero-art over-horizon" });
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
    const alone = () => { for (const old of [...art.children]) if (old !== img) { old.classList.remove("in"); setTimeout(() => old.remove(), 700); } };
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
      img.classList.add("in");
      alone();
    });
    art.append(img);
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
