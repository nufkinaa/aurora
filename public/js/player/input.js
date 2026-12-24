// Fingers, the mouse, the keyboard and remotes.
//   a tap on the picture: shows the controls, or hides them (a film that stands still too, for
//   its picture); it never pauses on a phone
//   two taps on a side: 10 seconds; in the middle: full screen
//   the picture held down: double speed for as long as it is held
import { el } from "../ui.js";
import { track } from "../usage.js";

const HOLD_MS = 450;
const TAP_GAP_MS = 250;

export const addInput = (player) => {
  const { video, scrubber, overlay, showControls, hideControls, controlsHidden, togglePlay, skip, toggleFullscreen, toggleMute, volSlider, noteInput } = player;

  // ---------- the picture ----------
  const ripple = (side, x, y) => {
    const r = overlay.getBoundingClientRect();
    const node = el("div", { class: `tap-ripple ${side}`, style: { left: `${x - r.left}px`, top: `${y - r.top}px` } });
    overlay.append(node);
    setTimeout(() => node.remove(), 600);
    try { if (navigator.vibrate) navigator.vibrate(8); } catch {}
  };
  let down = null; // { x, y, touch, hidden } the finger that is on the picture
  let holdTimer = null;
  let speedWas = null; // the speed before it was held
  let held = false; // the click that ends a hold is not a tap
  const letGo = () => {
    clearTimeout(holdTimer);
    if (speedWas == null) return;
    video.playbackRate = speedWas;
    speedWas = null;
    player.note(null);
  };
  video.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    down = { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch", hidden: controlsHidden() };
    held = false;
    clearTimeout(holdTimer);
    if (video.paused || player.inParty()) return; // (a party keeps one speed)
    holdTimer = setTimeout(() => {
      held = true;
      speedWas = video.playbackRate;
      video.playbackRate = 2;
      player.note("Double speed while you hold", { ms: 0 });
      track("feat", { f: "hold_fast" });
      try { if (navigator.vibrate) navigator.vibrate(8); } catch {}
    }, HOLD_MS);
  });
  video.addEventListener("pointermove", (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12 && speedWas == null) clearTimeout(holdTimer);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) video.addEventListener(ev, letGo);
  video.addEventListener("contextmenu", (e) => { if (down && down.touch) e.preventDefault(); });

  let taps = null;
  let shown = false; // the controls were there when the first of two taps came
  let chain = { side: 0, until: 0 };
  const jump = (side, e) => {
    ripple(side < 0 ? "left" : "right", e.clientX, e.clientY);
    skip(side);
    chain = { side, until: Date.now() + 700 };
  };
  // Safari wanted a press: any will do, on the picture or on what stands there before it.
  const wanted = () => { const yes = player.playBlocked && video.paused; if (yes) togglePlay(); return yes; };
  const wait = overlay.querySelector(".player-wait");
  if (wait) wait.addEventListener("click", wanted);
  video.addEventListener("click", (e) => {
    if (held) { held = false; return; }
    if (player.panelOpen()) return player.closePanel(); // the picture closes what lies on it
    const touch = !!(down && down.touch);
    const hidden = down ? down.hidden : controlsHidden();
    const r = video.getBoundingClientRect();
    const at = r.width > 0 ? (e.clientX - r.left) / r.width : 0.5;
    const side = at < 0.35 ? -1 : at > 0.65 ? 1 : 0;
    // (after two taps, every further one on that side is another ten seconds)
    if (touch && side && side === chain.side && Date.now() < chain.until) return jump(side, e);
    if (taps) {
      clearTimeout(taps);
      taps = null;
      if (touch && side) { if (shown) showControls(); return jump(side, e); }
      return toggleFullscreen();
    }
    if (touch && wanted()) return;
    // (a finger is answered at once: a second tap costs the controls nothing)
    shown = !hidden;
    if (touch) { if (hidden) showControls(); else hideControls(true); }
    taps = setTimeout(() => {
      taps = null;
      if (!touch) togglePlay();
    }, TAP_GAP_MS);
  });

  // ---------- signs of life ----------
  // "Still watching?" counts from the last one. A pointermove counts only when the pointer moved:
  // browsers send one when the page moves under it.
  let last = null;
  overlay.addEventListener("pointermove", (e) => {
    const at = `${e.screenX},${e.screenY}`;
    if (at !== last && e.pointerType !== "touch") showControls();
    if (last !== null && at !== last) noteInput();
    last = at;
  }, { passive: true });
  const alive = player.onAnyInput = () => noteInput();
  for (const ev of ["pointerdown", "touchstart", "wheel"]) overlay.addEventListener(ev, alive, { passive: true });
  window.addEventListener("keydown", alive, true); // before anything can swallow it
  document.addEventListener("nav-move", alive);
  document.addEventListener("media-key", alive);
  // a press on a control keeps them there
  for (const part of [player.topBar, overlay.querySelector(".player-controls")]) part.addEventListener("pointerdown", () => showControls(), { passive: true });
  overlay.addEventListener("wheel", () => showControls(), { passive: true });

  // ---------- arrows, keys, media keys ----------
  const busyElsewhere = () =>
    !!document.querySelector(".modal-backdrop:not(.leaving), .menu-wrap:not(.leaving), .look-notice-wrap") || /INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || "");
  // Left and right move the film. On a button they walk the row instead, but only when the keys
  // brought the focus there: the film starts with it on Play, and a click leaves it behind.
  let walking = false;
  const onNavMove = player.onNavMove = (e) => {
    const at = document.activeElement;
    const dir = e.detail;
    // the volume: up and down change it, left and right go on to its neighbours
    if (at === volSlider && (dir === "up" || dir === "down")) {
      player.setVolume(video.volume + (dir === "up" ? 0.1 : -0.1));
      showControls();
      return e.preventDefault();
    }
    if (at !== volSlider && busyElsewhere()) return;
    if (player.panelOpen()) return showControls(); // the arrows walk the panel
    const side = dir === "left" ? -1 : dir === "right" ? 1 : 0;
    if (!side) walking = true;
    if (controlsHidden()) {
      e.preventDefault();
      if (side) { walking = false; return skip(side); }
      showControls();
      return scrubber.focus({ preventScroll: true });
    }
    showControls();
    const onButton = walking && at && at !== scrubber && overlay.contains(at) && at.closest("button, .vol-slider");
    if (side && !onButton) {
      skip(side);
      e.preventDefault();
    }
  };
  document.addEventListener("nav-move", onNavMove);

  const KEYS = {
    " ": togglePlay,
    k: togglePlay,
    m: () => { toggleMute(); showControls(); },
    f: toggleFullscreen,
    c: () => { showControls(); player.togglePanel("sound"); },
    s: () => player.skipIntro(),
    n: () => { if (player.nextKnown) player.goNext(player.nextKnown); },
  };
  const onKey = player.onKey = (e) => {
    if (e.key === "Tab") walking = true;
    if (e.ctrlKey || e.metaKey || e.altKey || (document.activeElement !== volSlider && busyElsewhere())) return;
    // (a Hebrew or Russian keyboard: the key by its place, not by the letter it types)
    const place = /^Key[A-Z]$/.test(e.code || "") && !/^[a-z]$/i.test(e.key) ? e.code.slice(3) : e.key;
    const key = e.key === " " || e.keyCode === 32 ? " " : String(place).toLowerCase();
    if (key === "enter" || e.keyCode === 13) {
      if (!controlsHidden() || player.panelOpen() || (document.activeElement && document.activeElement.matches(".player-card *, .skip-intro, .note-act, .player-end *"))) return;
      togglePlay();
      return e.preventDefault();
    }
    // (a space on a button of a panel presses that button; anywhere else it plays and pauses)
    if (!KEYS[key] || (key === " " && player.panelOpen() && document.activeElement && document.activeElement.closest(".player-panel"))) return;
    if (e.repeat && key !== " ") return;
    KEYS[key]();
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  const onMediaKey = player.onMediaKey = (e) => {
    const run = {
      playpause: togglePlay,
      play: () => { player.restWanted = false; video.play().catch(() => {}); player.partyUser(true); },
      pause: () => { player.restWanted = true; video.pause(); player.partyUser(false); },
      rewind: () => skip(-1),
      forward: () => skip(1),
      stop: () => player.exit(),
    }[e.detail];
    if (run) run();
  };
  document.addEventListener("media-key", onMediaKey);

  // Back and Escape: what lies on top goes first, then the player.
  player.closeTop = () => {
    if (player.closePanel()) return true;
    if (player.upNextEl) { player.dismissUpNext(); return true; }
    return false;
  };
  player.stopInput = () => { letGo(); clearTimeout(taps); };
};
