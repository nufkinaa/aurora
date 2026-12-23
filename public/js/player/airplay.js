// AirPlay: the film leaves this screen for the TV and comes back at the second the TV reached.
import { api } from "../api.js";
import { state } from "../state.js";
import { track } from "../usage.js";
import { createAirplay, tokenOf } from "../airplay.js";

export const addAirplay = (player) => {
  const { item, mark, video, onAir, airSrc, stall, tryPlay, ladderNow, startHls, startTranscodeAt } = player;
  // AirPlay (Safari): the why and the how are in js/airplay.js. This takes what was playing
  // here off the element while the TV plays.
  const airLeave = () => {
    const snap = {
      hls: !!player.hls,
      url: stall.url,
      lad: stall.lad ? (player.hls ? ladderNow() : stall.lad) : null,
      usingTranscode: player.usingTranscode, jitMode: player.jitMode, currentV: player.currentV,
      src: player.hls ? null : video.getAttribute("src"),
    };
    ++player.hlsGen; // every callback of the stream being left stands down
    clearTimeout(player.hlsRecoverTimer);
    if (player.hls) {
      try { player.hls.destroy(); } catch {}
      player.hls = null;
    }
    player.usingTranscode = false;
    player.jitMode = false;
    player.ladderAsked = false;
    player.ladderOn = false;
    player.streamOffset = 0;
    player.clockBase = 0;
    player.windowStart = 0;
    stall.url = null;
    stall.lad = null;
    stall.hold = null;
    try { player.busy(false); player.stopTorrentOverlay(); } catch {}
    return snap;
  };
  // …and put back, at the position the TV reached.
  const airBack = (snap, pos, playing) => {
    if (player.exited) return;
    player.excuseUntil = Date.now() + 15000;
    player.watchFrom = Date.now() + 6000;
    // the film comes back where the TV got to: not the saved resume point,
    // and no resume card (the loadedmetadata handler, see quietLoad)
    player.quietLoad = true;
    video.addEventListener("loadedmetadata", () => { player.quietLoad = false; }, { once: true });
    // a paused TV comes back paused
    // (the stream's own start plays it: that first play only — a press on
    // Play a little later is the viewer's)
    if (!playing) {
      const stop = () => { try { video.pause(); } catch {} };
      video.addEventListener("playing", stop, { once: true });
      setTimeout(() => video.removeEventListener("playing", stop), 8000);
    }
    if (snap && snap.url && snap.jitMode) {
      player.usingTranscode = true;
      player.jitMode = true;
      player.currentV = snap.currentV;
      startHls(snap.url, pos, snap.lad);
    } else if (snap && snap.usingTranscode) {
      // an offset job: a new one at this position
      startTranscodeAt(pos, snap.currentV, { fallbackToZero: true });
    } else if (snap && snap.url) {
      startHls(snap.url, pos); // the compat remux: one playlist from the start
    } else {
      const src = (snap && snap.src) || item.videoUrl;
      video.addEventListener("loadedmetadata", () => {
        try { video.currentTime = pos; } catch {}
        if (playing) tryPlay();
      }, { once: true });
      video.src = airSrc(src);
    }
  };
  // The same stream at another address (js/airplay.js): the element is re-pointed where it is,
  // playing or paused as it was. Clock, subtitles and stream state stay.
  const repoint = player.repoint = (url, { mediaPos = null, play = false } = {}) => {
    if (player.exited || player.hls || !url) return false;
    const pos = mediaPos != null ? mediaPos : video.currentTime || 0;
    const playing = play || !video.paused;
    // this stream's timeline was there already: a reload, not its start
    // (before that, the start's own resume seek is still to come, and stays)
    const known = video.readyState >= 1;
    player.excuseUntil = Math.max(player.excuseUntil, Date.now() + 15000);
    player.watchFrom = Math.max(player.watchFrom, Date.now() + 6000);
    if (known) player.quietLoad = true;
    video.addEventListener("loadedmetadata", () => {
      player.quietLoad = false;
      try { if (pos > 0.5 && Math.abs((video.currentTime || 0) - pos) > 0.5) video.currentTime = pos; } catch {}
    }, { once: true });
    video.src = url;
    if (playing || (!known && !player.playBlocked)) tryPlay();
    return true;
  };
  const airRetarget = (url) => {
    if (onAir()) return false;
    const ok = repoint(url);
    if (ok) mark("airplay", { did: /\/air\//.test(url) ? "twin" : "plain" });
    return ok;
  };

  // The link this screen plays through (its twin), for the goodbye: the server knows it by that.
  player.airLink = () => tokenOf(video.getAttribute("src"));

  player.air = item._local ? null : createAirplay({
    video,
    item,
    link: (p) => api.airplayLink(p, state.profile && state.profile.id),
    hooks: {
      pos: () => player.effTime(),
      audioIdx: () => player.audioIdx,
      // (declared with the subtitle menu further down)
      subIdx: () => { try { return player.activeTrack; } catch { return -1; } },
      // the plain address on the element (hls.js's MediaSource is none)
      src: () => {
        if (player.hls) return null;
        const s = video.getAttribute("src");
        return s && !/^blob:/i.test(s) ? s : null;
      },
      retarget: airRetarget,
      leave: airLeave,
      back: airBack,
      // (longer with a way out: one looks at the TV first)
      toast: (text, _icon, action) => player.note(text, action ? { label: action.label, run: action.onClick, ms: 10000 } : {}),
      track: (f) => track("feat", { f }),
      onAvailable: (on) => player.paintCast({ air: !!on }),
      onActive: (on) => player.paintCast({ onAir: !!on }),
    },
  });
};
