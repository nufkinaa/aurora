// How subtitles look: the person's own choice (subStyle.js), on the film and in Settings; and
// how a subtitle's text gets onto the film.
import { el } from "../ui.js";
import { playerPrefs } from "../store.js";
import { readStyle, cueCss, cueShadow, cueBackdrop, CUE_VW, CUE_MIN_PX, SUB_STYLE_KEYS, SUB_COLORS } from "../subStyle.js";

// state.js lays the profile's choices into this browser's player settings
// (subSize … subPos); these read them back as one style.
export const styleNow = () => {
  const o = {};
  for (const k of SUB_STYLE_KEYS) o[k] = playerPrefs.get(k, undefined);
  return readStyle(o);
};
// A share of the window's width per size (CUE_VW), and never smaller than
// CUE_MIN_PX: on a phone held upright 2.2vw is 8.6 px — unreadable (seen
// 2026-10-17 while fixing the cue position there).
export const cueFontPx = () => {
  const k = styleNow().subSize;
  return Math.max((CUE_VW[k] * window.innerWidth) / 100, CUE_MIN_PX[k]);
};
// The style on a sample line (the subtitle menu's and Settings' live preview):
// the same colour, background, shadow and weight as the real cues; `px` the
// size to draw it at (null: the real size).
export const paintCuePreview = (node, style = styleNow(), px = null) => {
  const s = readStyle(style);
  const k = s.subSize;
  node.style.fontSize = px != null ? `${px}px` : `max(${CUE_VW[k]}vw, ${CUE_MIN_PX[k]}px)`;
  node.style.color = SUB_COLORS[s.subColor];
  node.style.background = cueBackdrop(s);
  node.style.textShadow = cueShadow(s);
  node.style.fontWeight = s.subWeight === "bold" ? "700" : "400";
  node.dataset.bg = s.subBg;
  node.dataset.pos = s.subPos;
};
// The preview's sample: an English line and a Hebrew one (each its own
// direction — the Hebrew must read right to left, as on a real cue).
export const cuePreview = (cls = "sub-preview") => {
  const cue = el("span", { class: "sub-preview-cue" },
    el("span", { dir: "auto" }, "This is how subtitles look"),
    el("br"),
    el("span", { dir: "auto", lang: "he" }, "כך נראות הכתוביות"));
  return { box: el("div", { class: cls, "aria-hidden": "true" }, cue), cue };
};

// Subtitle appearance is styled globally via ::cue
export const applyCueStyle = () => {
  let styleEl = document.getElementById("cue-style");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "cue-style";
    document.head.append(styleEl);
  }
  // [player-options] the person's style (subStyle.js cueCss): size, colour,
  // background (none / shadow / outline / a box at its opacity), weight
  const s = styleNow();
  styleEl.textContent = cueCss(s, `max(${CUE_VW[s.subSize]}vw, ${CUE_MIN_PX[s.subSize]}px)`);
};

// Subtitle tracks are on the element WITHOUT their address (data-src) until one is switched on.
// hls.js flips every track to "hidden" on each (re)load, and a browser fetches a track with a
// src at once: for embedded tracks that is one read of the whole film each on the server.
//
// The player fetches the text itself and gives the element a blob: URL: a showing track that is
// still loading freezes the picture for as long as it takes (HTML's rule).
export const trackSrcOf = (trackEl) => (trackEl ? trackEl.getAttribute("data-src") || trackEl.getAttribute("src") || null : null);
export const armTrackSrc = (trackEl, signal = null) => {
  if (!trackEl || trackEl.hasAttribute("src") || trackEl._arming) return false;
  const url = trackEl.getAttribute("data-src");
  if (!url) return false;
  if (/^(blob|data):/i.test(url) || typeof fetch !== "function" || typeof URL.createObjectURL !== "function") {
    trackEl.setAttribute("src", url);
    return true;
  }
  trackEl._arming = true;
  fetch(url, { credentials: "same-origin", ...(signal ? { signal } : {}) })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .then((text) => {
      if (!trackEl.isConnected) return;
      trackEl.setAttribute("src", URL.createObjectURL(new Blob([text], { type: "text/vtt" })));
    })
    // (could not be read: the browser's own way, as before — an error state
    // the player's empty-track repair knows how to retry)
    .catch(() => { if (!(signal && signal.aborted) && trackEl.isConnected && !trackEl.hasAttribute("src")) trackEl.setAttribute("src", url); })
    .finally(() => { trackEl._arming = false; });
  return true;
};
