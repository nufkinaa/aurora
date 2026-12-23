// The picture that carries a page, with its name, its one big fact, its one
// button, and the horizon where it ends. Home's first screen and a title's page.
import { el, icons, keysAt, artUrl, pictureWait } from "./ui.js";
import { horizon } from "./horizon.js";
import { ls } from "./store.js";
import { land } from "./land.js";
import { AIM_W, AIM_H, aimAt } from "./aim.js";
import { starsBeside } from "./sky.js";

const imdbOf = (item) => {
  const m = /tt\d+/.exec(String(item.imdbId || "")) || /tt\d+/.exec(String(item.seriesKey || ""));
  return m ? m[0] : null;
};
const HUB = "https://images.metahub.space";

// The pictures to try, best first: the catalogue's artwork, then what the
// title itself has (a frame of the file), then its poster.
const box = () => ({ clientWidth: innerWidth, clientHeight: innerHeight * 0.74 }); // (not on the page yet)
const picturesFor = (item) => {
  const id = imdbOf(item);
  return [id && `${HUB}/background/medium/${id}/img`, item.backdrop, item.cover || item.poster].filter(Boolean);
};

// How wide the picture has to be to fill its place, on this screen (css/n/hero.css: beside the words in a wide window).
const widthFor = (at) => {
  const w = (at.clientWidth || innerWidth) * (innerWidth >= 1000 ? 0.78 : 1);
  const h = at.clientHeight || innerHeight * 0.74;
  return Math.min(1920, Math.ceil(Math.max(w, (h * 16) / 9) / 80) * 80);
};

// The picture and the drawn name a title's page will show, fetched ahead (js/prefetch.js). `then`: the picture is here.
export const warmPicture = (item, fetchPriority = "low", then = null) => {
  const id = imdbOf(item);
  const src = artUrl(picturesFor(item)[0], widthFor(box()));
  if (src) {
    const img = Object.assign(new Image(), { fetchPriority, src });
    // (and read, for the places a picture filled here before: it can show the moment its page is there. One that
    // is only likely to be wanted is read when the page has nothing else to do.)
    const read = () => { if (shapes.length && !looks[src] && !reading.has(src)) reading.set(src, readLook(img, shapes).finally(() => reading.delete(src))); };
    img.onload = () => { if (fetchPriority === "high") read(); else (window.requestIdleCallback || setTimeout)(read); if (then) then(); };
  }
  if (id && !plain.has(id)) Object.assign(new Image(), { fetchPriority, src: artUrl(`${HUB}/logo/medium/${id}/img`, 440) });
};

// Titles known to have no drawn name: theirs is typed at once, no waiting.
const NO_LOGO = "aurora-nologo";
const plain = new Set(ls.json(NO_LOGO, []));
const forgetLogo = (id) => {
  plain.add(id);
  ls.setJson(NO_LOGO, [...plain].slice(-300));
};

const titleOf = (item) => item.showTitle || item.title || "";
const nameOf = (item, tag, patience = 900) => {
  const title = titleOf(item);
  const typed = () => el(tag, { class: `hero-name logo-words${title.length > 26 ? " long" : ""}`, dir: "auto" }, title);
  const id = imdbOf(item);
  if (!id || plain.has(id)) return typed();
  const h = el(tag, { class: "hero-name", "aria-label": title });
  const img = el("img", { class: "logo-art", alt: "", src: artUrl(`${HUB}/logo/medium/${id}/img`, 440), decoding: "async" });
  // (a slow line: the name is typed in the drawing's place until it comes)
  const slow = setTimeout(() => h.append(el("span", { class: `logo-words${title.length > 26 ? " long" : ""}`, dir: "auto" }, title)), patience);
  img.addEventListener("load", () => { clearTimeout(slow); h.querySelector(".logo-words")?.remove(); img.classList.add("in"); });
  img.addEventListener("error", () => { clearTimeout(slow); if (navigator.onLine !== false) forgetLogo(id); h.replaceWith(typed()); }, { once: true });
  h.append(img);
  return h;
};

// Two things are read off a picture's own pixels before it shows: which part of it, and the light it throws
// beside itself (below). For that it is taken apart away from the page (a quarter of a second on a slow
// phone's one thread), and what came out is kept on this device: the next time it shows at once.
const LOOKS = "aurora-looks"; // address -> { at: { how much of it shows: its place }, flow: colours }
const looks = ls.json(LOOKS, {});
const reading = new Map(); // address -> its look, on its way
const SHAPES = "aurora-shapes"; // [width, height] of the places pictures filled on this device, the last three
const shapes = ls.json(SHAPES, []);
const pixelsOf = async (img) => {
  try { return await createImageBitmap(await (await fetch(img.src, { cache: "force-cache" })).blob()); } catch { return img; }
};
const small = (pixels, w, h, ...from) => {
  const g = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  g.drawImage(pixels, ...from, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
};
// How much of its width shows in a place much narrower than it (js/aim.js says which part); null: next to all.
const seenIn = (img, [w, h]) => {
  const seen = (w / h) / (img.naturalWidth / img.naturalHeight);
  return seen > 0 && seen < 0.72 ? seen : null;
};
const readLook = async (img, places) => {
  const src = img.getAttribute("src");
  const look = { at: {}, ...looks[src] };
  try {
    const pixels = await pixelsOf(img);
    const cuts = places.map((p) => seenIn(img, p)).filter((seen) => seen && !look.at[seen.toFixed(3)]);
    const px = cuts.length ? small(pixels, AIM_W, AIM_H) : null;
    for (const seen of cuts) {
      const at = aimAt(px, AIM_W, AIM_H, seen);
      look.at[seen.toFixed(3)] = `${(Math.min(1, Math.max(0, (at - seen / 2) / (1 - seen))) * 100).toFixed(1)}% 0`;
    }
    look.flow ||= flowOf(small(pixels, FLOW_W, FLOW_H, 0, 0, img.naturalWidth * 0.6, img.naturalHeight));
    pixels.close?.();
    delete looks[src];
    looks[src] = look;
    for (const old of Object.keys(looks).slice(0, -40)) delete looks[old];
    ls.setJson(LOOKS, looks);
  } catch {} // (a picture that may not be read: its middle, and the plain night)
  return look;
};
const lookOf = async (img) => {
  const src = img.getAttribute("src"), place = [img.clientWidth, img.clientHeight];
  if (place[1] && String(shapes[0]) !== String(place)) {
    shapes.unshift(place, ...shapes.splice(0).filter((p) => String(p) !== String(place)).slice(0, 2));
    ls.setJson(SHAPES, shapes);
  }
  const seen = seenIn(img, place), cut = seen && seen.toFixed(3);
  await reading.get(src);
  const look = looks[src] && (!cut || looks[src].at[cut]) ? looks[src] : await readLook(img, [place]);
  return { place: look.at[cut], flow: look.flow };
};

// In a wide window the picture stands at the right, and its light goes on behind
// the words (elia, 2026-12-22): the colours of its left side, mirrored so that
// they meet where it ends. Four by eight of them, so that no shape is left; the
// stylesheet stretches and blurs them (.hero-flow), and the stars lie over it.
const wide = matchMedia("(min-width: 1000px)"); // (only there: css/n/hero.css)
// (a window that becomes wide: one listener for all pictures. One a picture stayed for good, and with it
// the whole page the picture had been on: an hour of walking about was sixty Homes in memory.)
wide.addEventListener?.("change", () => { for (const img of document.querySelectorAll(".hero-img")) { img._light?.(); img._light = null; } });
const W4 = 4, H8 = 8, FLOW_W = 64, FLOW_H = 32;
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
// px: the left of the picture, FLOW_W by FLOW_H -> the colours, four numbers each
const flowOf = (px) => {
  const w = W4, h = H8, bw = FLOW_W / w, bh = FLOW_H / h, out = new Uint8ClampedArray(w * h * 4);
  const mean = (x0, y0) => {
    const sum = [0, 0, 0];
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) for (let k = 0; k < 3; k++) sum[k] += px[(y * FLOW_W + x) * 4 + k] / (bw * bh);
    return sum;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set([...mean((w - 1 - x) * bw, y * bh), 255], (y * w + x) * 4);
  return [...out];
};
const flowNode = (colours, shade) => {
  const c = el("canvas", { class: "hero-flow", width: W4, height: H8, "aria-hidden": "true" });
  if (colours) {
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(colours), W4, H8), 0, 0);
    relight(c, shade);
  }
  return c;
};

// spec: { item, why, small, big, facts: [nodes], story, actions: [nodes], p, sun, dim }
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
    const w = widthFor(node.isConnected ? node : box());
    const tries = picturesFor(item);
    const img = el("img", { class: "hero-img", alt: "", decoding: "async" });
    img.fetchPriority = "high";
    newest = img;
    let flow = null;
    // (only pictures and their light: a trailer may stand here already, waiting for its turn, when a slow picture comes)
    const alone = () => { for (const old of art.querySelectorAll(".hero-img, .hero-flow")) if (old !== img && old !== flow) { old.classList.remove("in"); setTimeout(() => old.remove(), 700); } };
    const next = () => {
      const src = tries.shift();
      if (!src) { if (img === newest) alone(); return img.remove(); } // (no picture is better than another title's)
      img.classList.toggle("soft", !tries.length && src === (item.cover || item.poster));
      img.src = artUrl(src, w);
    };
    img.addEventListener("error", next);
    // (the words are the new title's already: a picture that is not here yet does not leave the other title's behind them)
    const slow = swap && setTimeout(() => { for (const old of art.querySelectorAll(".hero-img.in")) if (old !== img) old.classList.remove("in"); }, 250);
    img.addEventListener("load", async () => {
      clearTimeout(slow);
      const look = img === newest && (await lookOf(img));
      if (img !== newest) return img.remove();
      if (look.place) img.style.objectPosition = look.place;
      const light = () => {
        flow = flowNode(look.flow, shade);
        stars.before(flow);
        void flow.offsetWidth; // (so that it comes up with the picture)
        flow.classList.add("in");
      };
      if (wide.matches) light(); else img._light = () => { if (img === newest) light(); };
      img.classList.add("in");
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
    const name = had && (drawn || titleOf(shown.item) === titleOf(spec.item)) ? had : nameOf(spec.item, tag, shown ? 250 : 900);
    // (a button in the keyboard's focus keeps it when the words round it change)
    const at = say.contains(document.activeElement) && keysAt() ? [...say.querySelectorAll(".hero-do > *")].indexOf(document.activeElement) : -1;
    say.replaceChildren(...[
      name,
      spec.why ? el("div", { class: "hero-why", dir: "auto" }, spec.why) : null,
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
