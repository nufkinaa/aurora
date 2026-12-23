// Where subtitle lines sit on the picture: above the controls while those are shown.
import { RAISED_PCT } from "../subStyle.js";
import { styleNow, cueFontPx } from "./cuelook.js";

export const addCues = (player) => {
  const { video, overlay, dockEl } = player;
  // Subtitles step above the controls: while the dock is up, every default-placed cue sits just
  // above its real top. Cues the file positioned itself are never touched, nor iOS's own
  // fullscreen captions.
  //
  // Chrome has no lineAlign (it is silently ignored), so there the cue's TOP is aimed, from its
  // line count and the height Chrome gives a line (max(1.53 x font, 6 % of the video's
  // height)). Safari and Firefox take lineAlign "end".
  let cuesLifted = false;
  // (where the film stands by itself: a panel moves it up, and for a moment it is on its way)
  const filmBox = () => { const { offsetTop: top, offsetWidth: width, offsetHeight: height } = video; return { left: 0, top, width, height, bottom: top + height }; };
  const liftedCues = new WeakMap(); // cue -> the line it was given
  const LINE_ALIGN = typeof VTTCue !== "undefined" && "lineAlign" in VTTCue.prototype;
  const liftLine = () => {
    const v = filmBox();
    const d = dockEl && dockEl.getBoundingClientRect();
    if (!v.height || !d || !d.height) return null;
    // (a phone upright: news, the skip button and the next card take the width above the controls. On its
    // side they stand in the corners, and higher up are the big buttons)
    const over = v.width > 760 || v.height <= 500 ? [] : [...overlay.querySelectorAll(".player-note, .player-skipspot, .player-card")].map((n) => n.getBoundingClientRect()).filter((r) => r.height && r.top > v.height / 2);
    const { sheet } = player; // (a panel over all of that, and the picture moved up: panels.js)
    const bottom = sheet ? sheet.top - 12 + sheet.up : Math.min(v.bottom, d.top - 12, ...over.map((r) => r.top - 12), (cardTop() ?? Infinity) - 12) - v.top;
    return { pct: Math.max(8, Math.min(96, (bottom / v.height) * 100)), w: v.width, h: v.height };
  };
  // The top of the next card where it takes the width of a phone or a tablet held upright, or null.
  const cardTop = () => {
    const v = filmBox();
    const card = v.height > v.width && overlay.querySelector(".player-card:not(.big)");
    return card ? card.offsetTop : null;
  };
  // A phone or a tablet held upright has black under the picture: there the words stand right under it,
  // where the eyes are, and nothing on the screen moves them but the next card, which would lie on them.
  let native = false; // (iPhone's own fullscreen: it draws them itself)
  const underPicture = () => {
    const v = filmBox();
    if (native || !video.videoWidth || !v.height || styleNow().subPos === "raised") return null;
    const bottom = (v.height + (v.width * video.videoHeight) / video.videoWidth) / 2;
    const lines = cueFontPx() * 1.53 * 2.5; // (two)
    const { sheet } = player;
    const card = sheet ? null : cardTop();
    if (card !== null && card < bottom + 10 + lines) return null;
    return (sheet ? sheet.top + sheet.up - bottom < lines : v.height - bottom < 140 + lines) ? null : { top: ((bottom + 10) / v.height) * 100 };
  };
  // Where a cue's top goes so its bottom sits on `at.pct` (no lineAlign).
  const cueTopFor = (cue, at) => {
    const fontPx = cueFontPx();
    const linePx = Math.max(1.53 * fontPx, 0.06 * at.h);
    const perLine = Math.max(8, Math.floor((at.w * 0.9) / (fontPx * 0.55))); // characters before a wrap
    const lines = String(cue.text || "")
      .replace(/<[^>]*>/g, "")
      .split("\n")
      .reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    return Math.max(0, at.pct - ((lines * linePx) / at.h) * 100);
  };
  // Beside "Subtitles and sound" on a wide screen, and beside every panel on a phone or a tablet: what
  // is chosen there is read at once, not under it. Held on its side also beside the next card.
  const atTheSide = () => {
    const v = filmBox();
    const touch = matchMedia("(pointer: coarse)").matches;
    const card = touch && v.width > v.height ? ", .player-card:not(.big)" : "";
    return overlay.querySelector(`.player-panel${touch ? "" : ".at-sound"}:not(.leaving)${card}`);
  };
  const asideCues = new WeakMap(); // cue -> where its middle was put
  const besidePanel = () => {
    const v = filmBox();
    const touch = matchMedia("(pointer: coarse)").matches;
    const panel = atTheSide();
    const free = panel ? panel.offsetLeft - v.left : 0;
    return free > (touch ? 240 : 480) && !native ? { position: (free / 2 / v.width) * 100, size: ((free - 40) / v.width) * 100, w: free } : null;
  };
  const putAside = (cue, side) => {
    if (side ? asideCues.get(cue) === side.position || (!asideCues.has(cue) && cue.position !== "auto") : !asideCues.has(cue)) return false;
    cue.position = side ? side.position : "auto";
    cue.size = side ? side.size : 100;
    if (side) asideCues.set(cue, side.position);
    else asideCues.delete(cue);
    return true;
  };
  // true when the cue actually moved
  const placeCue = (cue, at) => {
    if (at != null) {
      if (!liftedCues.has(cue) && cue.line !== "auto") return false; // the file placed it — leave it
      const line = at.top != null ? at.top : LINE_ALIGN ? at.pct : cueTopFor(cue, at);
      if (liftedCues.has(cue) && cue.line === line) return false;
      cue.snapToLines = false;
      if (LINE_ALIGN) cue.lineAlign = at.top != null ? "start" : "end";
      cue.line = line;
      liftedCues.set(cue, line);
      return true;
    }
    if (!liftedCues.has(cue)) return false;
    cue.snapToLines = true;
    if (LINE_ALIGN) cue.lineAlign = "start";
    cue.line = "auto";
    liftedCues.delete(cue);
    return true;
  };
  // Chrome leaves a cue that is ON SCREEN where it first drew it: out and straight back in
  // makes it lay the cue out again.
  const redrawActive = (tt, moved) => {
    if (!moved.length || !tt.activeCues) return;
    const onScreen = new Set(Array.from(tt.activeCues));
    for (const cue of moved) {
      if (!onScreen.has(cue)) continue;
      try { tt.removeCue(cue); tt.addCue(cue); } catch {}
    }
  };
  // Position "raised": default-placed cues rest at RAISED_PCT of the picture; with the dock up,
  // the higher of the two.
  const restLine = () => {
    if (styleNow().subPos !== "raised") return null;
    const v = filmBox();
    return v.height ? { pct: RAISED_PCT, w: v.width, h: v.height } : null;
  };
  const aimNow = () => {
    const at = lineNow();
    const side = besidePanel();
    if (side && at) at.w = side.w;
    return (cue) => { const moved = putAside(cue, side); return placeCue(cue, at) || moved; };
  };
  const lineNow = () => {
    const under = underPicture();
    if (under) return under;
    if (!cuesLifted && !player.sheet && cardTop() === null) return restLine();
    const l = liftLine();
    if (l && styleNow().subPos === "raised") l.pct = Math.min(l.pct, RAISED_PCT);
    return l;
  };
  const placeAllCues = player.placeAllCues = () => {
    const place = aimNow();
    for (const tt of video.textTracks) {
      if (tt.mode !== "showing" || !tt.cues) continue;
      const moved = Array.from(tt.cues).filter(place);
      redrawActive(tt, moved);
    }
  };
  player.liftCues = (on) => {
    if (on && video.webkitDisplayingFullscreen) on = false;
    if (on === cuesLifted) return; // showControls runs on every mouse move — act on transitions only
    cuesLifted = on;
    placeAllCues();
  };
  // Cues that arrive later (a track switched on, auto-subtitles landing, a
  // track rebuilt by the sync nudge) pick up the current placement as they
  // become active — cheap: only the active cues are touched.
  const onCueChange = (e) => {
    const tt = e.target;
    if (tt.mode !== "showing" || !tt.activeCues) return;
    redrawActive(tt, Array.from(tt.activeCues).filter(aimNow()));
  };
  for (const tt of video.textTracks) tt.addEventListener("cuechange", onCueChange);
  video.textTracks.addEventListener("addtrack", (e) => e.track && e.track.addEventListener("cuechange", onCueChange));
  // iPhone native fullscreen: the system player draws the captions around its
  // own controls and cannot be styled — a cue still aimed at OUR dock would
  // float mid-picture there, so everything goes back to its own placement.
  video.addEventListener("webkitbeginfullscreen", () => { native = true; cuesLifted = false; placeAllCues(); });
  video.addEventListener("webkitendfullscreen", () => { native = false; placeAllCues(); });
  // (the picture's shape is known, or another one came)
  // a resize / fullscreen flip moves the dock and the picture — aimed again
  const onLiftResize = player.onLiftResize = () => { player.giveWay(); player.settle(); };
  video.addEventListener("resize", onLiftResize);
  window.addEventListener("resize", onLiftResize);
};
