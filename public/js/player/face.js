// The controls over the film: play and the jumps, the volume, the five buttons on the right, the
// one TV icon at the top; when they show and when they leave; full screen and the small window.
import { el, icons } from "../ui.js";
import { track } from "../usage.js";
import { playerPrefs } from "../store.js";
import { button } from "./stage.js";

const IDLE_MS = 3000; // this long without a sign of life and the controls leave
let fsFor = null; // the episode that a film in an iPhone's own full screen gave way to

export const addFace = (player) => {
  const { item, isTorrent, isEpisode, video, overlay } = player;

  const playBtn = player.playBtn = button("Play", icons.play, null, () => player.togglePlay(), "big");
  const keys = el("div", { class: "player-keys" },
    button("Back 10 seconds", icons.back10, null, () => player.skip(-1)),
    playBtn,
    button("Forward 10 seconds", icons.forward10, null, () => player.skip(1)));

  const muteBtn = button("Mute", icons.volume, "player.mute", () => toggleMute()); // data-ui
  const volume = player.volSlider = el("input", { type: "range", class: "vol-slider focusable", min: "0", max: "100", "aria-label": "Volume" });

  const soundBtn = button("Subtitles and sound", icons.cc, "player.subtitles.open", () => player.togglePanel("sound")); // data-ui
  // (the season is the server's to list: an episode of the library, watched with it in reach)
  const episodesBtn = isEpisode ? button("Episodes", icons.episodes, "player.episodes.open", () => player.togglePanel("episodes")) : null; // data-ui
  const nextBtn = player.nextBtn = button("Next episode", icons.next, "player.next", () => { if (player.nextKnown) player.goNext(player.nextKnown); }, "next-btn hidden"); // data-ui
  const gearBtn = button("Settings", icons.gear, "player.settings.open", () => player.togglePanel("gear")); // data-ui
  const fullBtn = button("Full screen", icons.fullscreen, "player.fullscreen", () => toggleFullscreen()); // data-ui
  player.panelButtons = { sound: soundBtn, episodes: episodesBtn, gear: gearBtn };
  player.nextKnown = null;

  const who = el("button", { type: "button", "data-ui": "player.xray", class: "player-who focusable", "aria-label": "Who is this?", onclick: () => player.togglePanel("who") }, "Who", el("span", {}, " is this"), "?");
  const canAskWho = item._offline ? !!item.xray : !item._local;

  const controls = el("div", { class: "player-controls" },
    keys,
    canAskWho ? who : null,
    player.trackRow,
    el("div", { class: "player-volume" }, muteBtn, volume),
    el("div", { class: "player-tools" }, soundBtn, episodesBtn, nextBtn, gearBtn, fullBtn));
  overlay.append(controls);
  player.dockEl = player.trackRow; // (what subtitles stay above: cues.js)

  // ---------- one icon at the top, when there is something to play on ----------
  // A TV of yours that is on comes first; then AirPlay is a line in the gear.
  const cast = { tvs: [], air: false, onAir: false };
  const castBtn = button("Play on a TV", icons.tv, "player.playontv", () => player.playOnTv(), "player-cast hidden"); // data-ui
  const airBtn = button("AirPlay", icons.airplay, "player.airplay", () => { if (player.air) player.air.pick(); }, "player-cast hidden");
  player.topBar.append(castBtn, airBtn);
  player.paintCast = (now) => {
    Object.assign(cast, now);
    castBtn.classList.toggle("hidden", !cast.tvs.length || cast.onAir);
    const words = cast.tvs.length === 1 ? `Play on ${cast.tvs[0].name || "the TV"}` : "Play on a TV";
    castBtn.title = words;
    castBtn.setAttribute("aria-label", words);
    airBtn.classList.toggle("hidden", !cast.onAir && (!cast.air || !!cast.tvs.length));
    airBtn.classList.toggle("on", cast.onAir);
    airBtn.setAttribute("aria-pressed", String(cast.onAir));
  };
  player.airInGear = () => cast.air && !!cast.tvs.length && !cast.onAir;

  // ---------- showing and leaving ----------
  const quiet = () => overlay.classList.contains("quiet");
  player.controlsHidden = quiet;
  player.controlsTimer = null;
  player.liftCues = () => {}; // (the film may play before cues.js is there)
  const showControls = player.showControls = () => {
    // (the player has been closed: its last `pause` arrives after the clean-up, and a new timer
    // would hold the closed player and its <video>)
    if (player.exited) return;
    overlay.classList.remove("quiet");
    clearTimeout(player.controlsTimer);
    player.controlsTimer = setTimeout(() => hideControls(), IDLE_MS);
    player.liftCues(true);
  };
  const hideControls = player.hideControls = (asked = false) => {
    if ((video.paused && !asked) || player.waiting() || player.panelOpen() || player.scrubDragging) return;
    overlay.classList.add("quiet");
    const at = document.activeElement;
    if (at && controls.contains(at)) at.blur();
    player.liftCues(false);
  };

  const paintPlay = player.paintPlay = () => {
    playBtn.innerHTML = video.paused ? icons.play : icons.pause;
    playBtn.setAttribute("aria-label", video.paused ? "Play" : "Pause");
    playBtn.title = video.paused ? "Play" : "Pause";
    overlay.classList.toggle("paused", video.paused);
    overlay.classList.toggle("blocked", player.playBlocked);
  };

  // ---------- volume (a computer's; a phone has its own keys) ----------
  // The volume and the mute stay as they were left, into the next film.
  video.volume = playerPrefs.get("volume", 1);
  if (playerPrefs.get("muted", false)) video.muted = true;
  const paintVolume = player.paintVolume = () => {
    const off = video.muted || video.volume === 0;
    muteBtn.innerHTML = off ? icons.volumeOff : icons.volume;
    muteBtn.setAttribute("aria-label", off ? "Sound on" : "Mute");
    muteBtn.title = off ? "Sound on" : "Mute";
    const v = Math.round((video.muted ? 0 : video.volume) * 100);
    volume.value = String(v);
    volume.style.setProperty("--v", `${v}%`);
  };
  const toggleMute = player.toggleMute = () => {
    video.muted = !video.muted;
    playerPrefs.set("muted", video.muted);
    paintVolume();
  };
  const setVolume = player.setVolume = (v) => {
    video.muted = false;
    video.volume = Math.max(0, Math.min(1, v));
    playerPrefs.set("muted", false);
    playerPrefs.set("volume", video.volume);
    paintVolume();
  };
  volume.addEventListener("input", () => setVolume(volume.value / 100));

  // ---------- the small window ----------
  // The standard way on computers and Android, Safari's own on a Mac, an iPhone and an iPad.
  player.pipOk = () => {
    try {
      return (document.pictureInPictureEnabled && !video.disablePictureInPicture && video.readyState >= 1) ||
        (typeof video.webkitSupportsPresentationMode === "function" && video.webkitSupportsPresentationMode("picture-in-picture"));
    } catch { return false; }
  };
  player.togglePip = async () => {
    try {
      if (document.pictureInPictureElement) return await document.exitPictureInPicture();
      if (video.webkitPresentationMode === "picture-in-picture") return video.webkitSetPresentationMode("inline");
      if (video.requestPictureInPicture) await video.requestPictureInPicture();
      else if (video.webkitSetPresentationMode) video.webkitSetPresentationMode("picture-in-picture");
      track("feat", { f: "pip" });
    } catch {
      player.note("The small window isn't available right now");
    }
  };
  // Leaving the tab or the app moves the film into the small window where the browser offers
  // that: this property, and Chromium's "enterpictureinpicture" action in session.js.
  try { if ("autoPictureInPicture" in video) video.autoPictureInPicture = true; } catch {}

  // ---------- full screen ----------
  // Rotating into landscape is what full screen means on a phone: locked meanwhile where the
  // browser can (Android).
  const lockLandscape = () => {
    try { screen.orientation?.lock?.("landscape").catch(() => {}); } catch {}
  };
  // iPhones have no element fullscreen, only the native video player. requestFullscreen EXISTS
  // there and rejects, so the test is fullscreenEnabled.
  const enterNativeVideoFs = () => {
    try { video.webkitEnterFullscreen(); } catch {}
    // iOS either throws or does nothing: looked at shortly after, and said
    setTimeout(() => {
      if (player.exited) return;
      if (!(document.fullscreenElement || document.webkitFullscreenElement || video.webkitDisplayingFullscreen)) player.note("Full screen didn't open. Try again in a moment");
    }, 400);
  };
  const toggleFullscreen = player.toggleFullscreen = () => {
    track("feat", { f: "fullscreen" });
    if (video.webkitDisplayingFullscreen) {
      try { video.webkitExitFullscreen(); } catch {}
      return;
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try { screen.orientation?.unlock?.(); } catch {}
      const leave = document.exitFullscreen || document.webkitExitFullscreen;
      try { leave.call(document)?.catch?.(() => {}); } catch {}
      return;
    }
    // iPhone: element fullscreen NEVER works (any browser: all are WebKit), and trying it first
    // uses up the tap, which then blocks the native way too. Native at once.
    if (/iPhone|iPod/.test(navigator.userAgent) && video.webkitEnterFullscreen) {
      // ...but never hand the native player a stream that is still switching source: it wedges.
      // The call cannot wait either (it must stay in this tap), so decline and say why.
      if (player.probing || video.readyState < 3) return player.note("Still loading that part. Try full screen again in a moment");
      enterNativeVideoFs();
      return;
    }
    const ok = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (ok && overlay.requestFullscreen) {
      overlay.requestFullscreen().then(lockLandscape).catch(enterNativeVideoFs);
    } else if (ok && overlay.webkitRequestFullscreen) {
      // the prefixed call returns no promise: looked at, still within the tap's own moment
      overlay.webkitRequestFullscreen();
      setTimeout(() => {
        if (document.fullscreenElement || document.webkitFullscreenElement) lockLandscape();
        else enterNativeVideoFs();
      }, 300);
    } else if (video.webkitEnterFullscreen) {
      enterNativeVideoFs();
    }
  };
  const onFull = player.onFull = () => {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fullBtn.innerHTML = on ? icons.fullscreenOff : icons.fullscreen;
    fullBtn.setAttribute("aria-label", on ? "Leave full screen" : "Full screen");
    fullBtn.title = on ? "Leave full screen" : "Full screen";
  };
  for (const ev of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(ev, onFull);
  // An iPhone's own full screen shows the film and nothing of ours, and it closes with its film.
  // The next episode opens it again with its first picture; what waits for an answer closes it.
  // (WebKit says "displaying full screen" of the small window too)
  const nativeFs = () => !!video.webkitDisplayingFullscreen && (video.webkitPresentationMode || "fullscreen") === "fullscreen";
  player.leaveNativeFs = () => { try { if (nativeFs()) video.webkitExitFullscreen(); } catch {} };
  player.keepNativeFs = (id) => { fsFor = nativeFs() ? String(id) : null; };
  if (fsFor && location.hash.startsWith(`#/play/${encodeURIComponent(fsFor)}`)) video.addEventListener("playing", enterNativeVideoFs, { once: true });
  fsFor = null;

  // ---------- what the film does ----------
  video.addEventListener("timeupdate", () => {
    player.updateScrubber();
    player.maybeUpNext();
    player.maybeSkipIntro();
  });
  video.addEventListener("play", () => { paintPlay(); showControls(); });
  video.addEventListener("pause", () => { paintPlay(); showControls(); });
  player.rebufferTimer = null;
  video.addEventListener("waiting", () => {
    player.busy(true);
    // a stream from a torrent that runs dry says how it is doing, unless it is only a hiccup
    if (isTorrent && item.infoHash) {
      clearTimeout(player.rebufferTimer);
      player.rebufferTimer = setTimeout(() => {
        if (!player.exited && !video.paused && video.readyState < 3) player.startTorrentOverlay();
      }, 600);
    }
  });
  video.addEventListener("playing", () => clearTimeout(player.rebufferTimer));
};
