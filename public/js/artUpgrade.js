// Hero artwork upgrade. The billboard and the title pages first ask for a picture that suits
// the moment (780px on a slow line). When the viewer has been still for a few seconds, the tab
// is visible, nothing plays and the line allows it, the full-size version is fetched and
// brought in: the same picture, sharper, nothing moves. A job is dropped when its element is
// gone or shows another picture, and does nothing when the painted address already is the full
// one.
// 
// Giving the element its new address at once blinks: it is EMPTY for a few frames until the new
// picture is decoded. So:
//   1. a layer (`.art-up`) gets the same background with the new address, unseen
//      for a moment, so the browser has drawn it before the fade starts;
//   2. it fades in over ~0.4 s;
//   3. under the full layer the element takes the new address, and the layer is
//      removed in one step. Not faded out: under a layer Chrome draws the
//      element a little softer, and that would show.
// The layer must be drawn exactly like the element: its unseen one-pixel shadow in the CSS and
// settle() see to that. No fade under reduced motion or on the light graphics tier; where
// nobody would see it, the address is simply replaced.
import { artUrl, pictureWait, picturesIn, reducedMotion } from "./ui.js";
import { lite, onNet } from "./net.js";

const IDLE_MS = 2500; // no input for this long = the viewer is reading/watching
const TICK_MS = 1000;

let lastInput = performance.now();
const touched = () => { lastInput = performance.now(); };
for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"]) {
  addEventListener(ev, touched, { passive: true, capture: true });
}
const idle = () => performance.now() - lastInput > IDLE_MS;
// never behind a film (the player owns the bandwidth), never on a slow line
// or data saver, never in a hidden tab
const clear = () => {
  if (document.hidden || !navigator.onLine) return false;
  if (document.querySelector(".player")) return false;
  if (lite()) return false;
  const c = navigator.connection;
  if (c && c.saveData) return false;
  return true;
};

const jobs = new Set();
let timer = 0;
let running = false;

// `node`: the element whose custom property carries the picture; `prop`: "--hero-art" /
// "--hero-poster"; `src`: the picture's address before sizing; `width()`: how wide it deserves
// to be on THIS screen. `now`: do not wait for the viewer to be still (the picture is plainly
// too small).
export const upgradeArt = (node, prop, src, width, { now = false } = {}) => {
  if (!node || !src || typeof src !== "string") return;
  const painted = node.style.getPropertyValue(prop);
  if (!painted) return;
  const job = { node, prop, src, width, painted };
  // (the sharp hero is a picture on screen: what is out of view waits for it
  // — for its arrival, not for the fade that follows)
  if (now && clear()) { pictureWait(run(job, { wait: false }).catch(() => {})); return; }
  jobs.add(job);
  arm();
};

const arm = () => {
  if (timer || !jobs.size) return;
  timer = setTimeout(tick, TICK_MS);
};

const tick = () => {
  timer = 0;
  // drop what no longer applies
  for (const j of jobs) {
    if (!j.node.isConnected || j.node.style.getPropertyValue(j.prop) !== j.painted) jobs.delete(j);
  }
  if (!jobs.size) return;
  // (and not while the pictures on screen are still coming: ui.js)
  if (running || !clear() || !idle() || !picturesIn()) return arm();
  // one at a time, the oldest first, in an idle slot
  const job = jobs.values().next().value;
  running = true;
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 200)))(() => run(job).finally(() => { running = false; arm(); }), { timeout: 4000 });
};

// ---------- the swap ----------
const PRE_MS = 120;  // the layer is there this long, unseen, before it comes in
const FADE_MS = 420; // (the same figure is in the CSS: glass.css ".art-up")
const HOLD_MS = 260; // the layer stays this long over the element's own new picture
const plain = () => document.documentElement.dataset.fx === "lite" || reducedMotion();
const absolute = (css) => {
  const m = /^url\("?(.*?)"?\)$/.exec(String(css).trim());
  if (!m) return null;
  try { return new URL(m[1], document.baseURI).href; } catch { return null; }
};
const inView = (el, cs) => {
  if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
  const b = el.getBoundingClientRect();
  return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth;
};
// What draws the picture right now: the element itself (the billboard's slide), a backdrop
// inside it (a title page), or the cover a phone's title page paints (`.detail-head::before`).
// Found by the computed background that has the old address in it.
const drawnBy = (node, from) => {
  const out = [];
  const tryOne = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo);
    if (pseudo && (!cs.content || cs.content === "none")) return;
    const bg = cs.backgroundImage;
    if (!bg || !bg.includes(from)) return;
    if (!inView(el, getComputedStyle(el)) || Number(cs.opacity) === 0) return;
    out.push({ el, bg });
  };
  tryOne(node, null);
  for (const el of node.querySelectorAll(".hero-backdrop")) tryOne(el, null);
  for (const el of node.querySelectorAll(".detail-head")) tryOne(el, "::before");
  return out;
};

// The pictures of a background, top first, as its computed value lists them
// (a comma inside brackets or quotes is not a separator).
const stack = (bg) => {
  const out = [];
  let cur = "", depth = 0, quote = "";
  for (let i = 0; i < bg.length; i++) {
    const ch = bg[i];
    if (quote) {
      if (ch === "\\") { cur += ch + (bg[++i] || ""); continue; }
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && !depth) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
// What the layer draws: the background down to the picture that changes, with its new address,
// and nothing under it. Size and place are per picture, top first, so the ones kept keep
// theirs.
const upTo = (bg, from, next) => {
  const all = stack(bg);
  const i = all.findIndex((one) => one.includes(from));
  return (i < 0 ? all : all.slice(0, i + 1)).join(", ").split(from).join(next);
};

const fading = new WeakMap(); // element -> its running swap (one at a time on an element)

const cover = (job, to, where, from, next) => new Promise((resolve) => {
  const { node, prop, painted } = job;
  const soft = !plain();
  const layers = where.map(({ el, bg }) => {
    const l = document.createElement("div");
    l.className = "art-up";
    l.setAttribute("aria-hidden", "true");
    // the very same background, the one address changed (so its size and its
    // place are whatever this screen draws)
    l.style.backgroundImage = upTo(bg, from, next);
    l.style.opacity = "0.01"; // (not 0: a layer at 0 is not drawn at all, so nothing would be made ready)
    el.append(l);
    return l;
  });
  let stage = 0; // 0 the layer is coming in · 1 the element has the picture · 2 over
  const timers = [];
  const end = () => {
    if (stage === 2) return;
    stage = 2;
    watch.disconnect();
    removeEventListener("visibilitychange", away);
    for (const t of timers) clearTimeout(t);
    for (const l of layers) l.remove();
    resolve();
  };
  const settle = () => {
    if (stage) return;
    if (!node.isConnected) return end();
    stage = 1;
    node.style.setProperty(prop, to);
    // Inside an element drawn enlarged (scale), a layer kept ready for a fade is drawn a little
    // softer than the element: it stops being kept ready the moment the fade is over, so its
    // going does not show.
    for (const l of layers) {
      if (l.parentElement && getComputedStyle(l.parentElement).transform !== "none") l.style.willChange = "auto";
    }
    timers.push(setTimeout(end, HOLD_MS));
  };
  // the element was given another picture (the billboard reused the slide):
  // the layer goes, nothing is swapped
  const watch = new MutationObserver(() => {
    if (node.style.getPropertyValue(prop) !== (stage ? to : painted)) end();
  });
  watch.observe(node, { attributes: true, attributeFilter: ["style"] });
  // nobody is looking any more: finish at once
  const away = () => { if (document.hidden) { settle(); end(); } };
  addEventListener("visibilitychange", away);
  const come = () => {
    if (stage) return;
    for (const l of layers) {
      if (soft) l.classList.add("in");
      l.style.opacity = "1";
    }
    // The element takes the picture only under a layer at full strength: the fade's own end
    // says when (a timer alone could be early on a busy machine).
    if (soft) layers[0].addEventListener("transitionend", (e) => { if (e.propertyName === "opacity") ready(); });
    timers.push(setTimeout(ready, soft ? FADE_MS + 30 : 90));
  };
  let tries = 0;
  const ready = () => {
    if (stage) return;
    const o = Number(getComputedStyle(layers[0]).opacity);
    if (o >= 0.99 || ++tries > 25) settle();
    else timers.push(setTimeout(ready, 60));
  };
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!stage) timers.push(setTimeout(come, PRE_MS)); }));
  // (whatever happens to frames and timers, the layer does not stay)
  timers.push(setTimeout(() => { settle(); end(); }, PRE_MS + FADE_MS + HOLD_MS + 2500));
});

const show = async (job, full) => {
  const { node, prop, painted } = job;
  const to = `url("${full}")`;
  // the picture may have moved on while we fetched (a slide turned, a page left)
  const live = () => node.isConnected && node.style.getPropertyValue(prop) === painted;
  while (fading.has(node)) await fading.get(node);
  if (!live()) return;
  const from = absolute(painted);
  const next = absolute(to);
  const seen = !document.hidden && !document.querySelector(".player");
  const where = seen && from && next ? drawnBy(node, from) : [];
  if (!where.length) { node.style.setProperty(prop, to); return; }
  const done = cover(job, to, where, from, next);
  fading.set(node, done);
  try { await done; } finally { fading.delete(node); }
};

// `painted` (url("…")) shows the same address as `full` but for its ?w=,
// at a width no smaller (no ?w= at all: the original, as wide as it comes)
const widthOf = (u) => { const m = /[?&]w=(\d+)/.exec(u); return m ? Number(m[1]) : Infinity; };
const alreadyWide = (painted, full) => {
  const m = /^url\("(.*)"\)$/.exec(painted || "");
  if (!m) return false;
  const bare = (u) => u.replace(/([?&])w=\d+&?/, "$1").replace(/[?&]$/, "");
  return bare(m[1]) === bare(full) && widthOf(m[1]) >= widthOf(full);
};

const run = async (job, { wait = true } = {}) => {
  jobs.delete(job);
  const full = artUrl(job.src, job.width(), { full: true });
  if (!full || `url("${full}")` === job.painted) return; // already the best there is
  // the same picture already painted at least as wide (a local cover drawn at
  // ?w=800 whose "full" size here is ?w=780): a second, smaller download of
  // what is on screen — nothing to do
  if (alreadyWide(job.painted, full)) return;
  try {
    const im = new Image();
    im.decoding = "async";
    im.fetchPriority = "low";
    im.src = full;
    await im.decode();
  } catch {
    return; // not available bigger — the small one stays
  }
  // (one at a time: the next job waits for this one's fade, except the
  // picture that was asked for at once — it does not hold the others back)
  const done = show(job, full);
  if (wait) await done;
  else done.catch(() => {});
};

// a line that recovers, a tab that comes back, a window made wider: try again
onNet(() => arm());
addEventListener("visibilitychange", arm);
addEventListener("resize", () => {
  // a wider window deserves a wider picture: re-arm every job (the target
  // width is read at run time)
  arm();
});
