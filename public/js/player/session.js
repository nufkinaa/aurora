// This player as the rest of the world sees it: the lock screen and media keys, a phone that
// controls it, and handing the film to a TV.
import { track } from "../usage.js";
import { pickOf, audioPick, langOf } from "../lang.js";
import { registerPlayerTarget, playerChanged, onDevices, getDevices, chooseDevice, playOn } from "../remote.js";
import { playerPrefs } from "../store.js";
import { rememberPick, audioTrackName } from "./picks.js";

export const addSession = (player) => {
  const { item, isTorrent, isEpisode, localEpisode, video, switchAudio, togglePlay, skip, paintVolume,
    toggleMute, selectTrack, offsetFor, setOffset, applyOffsetToTrack, nudgeSubs, totalDuration,
    effTime, seekTo, noteInput, goNext, exit } = player;
  // Media Session: lock screen, headset buttons, media keys, Dynamic Island. It is handed back
  // IN the route cleanup (msRelease), never on a timer: the next episode's player has written
  // its own by then.
  player.msRelease = null;
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const art = item.cover || item.poster || (item.showId ? `/img/cover/${item.showId}` : null);
    const abs = (u) => { try { return new URL(u, location.origin).href; } catch { return null; } };
    // (again when an episode's real name arrives: names.js)
    const paint = player.paintSession = () => { try {
      ms.metadata = new MediaMetadata({
        title: isEpisode ? `S${item.season} E${item.episode}${item.title && !/^Episode \d+$/.test(item.title) ? ` · ${item.title}` : ""}` : localEpisode ? `${item.epCode} · ${item.title}` : item.title || "Aurora",
        artist: isEpisode || localEpisode ? item.showTitle || "" : item.year ? String(item.year) : "",
        album: "Aurora",
        artwork: art && abs(art) ? [{ src: abs(art), sizes: "512x512" }] : [],
      });
    } catch {} };
    paint();
    const on = (name, fn) => { try { ms.setActionHandler(name, fn); } catch {} };
    on("play", () => { noteInput(); if (video.paused) togglePlay(); });
    on("pause", () => { noteInput(); if (!video.paused) togglePlay(); });
    on("seekbackward", () => { noteInput(); skip(-1); });
    on("seekforward", () => { noteInput(); skip(1); });
    on("seekto", (d) => { noteInput(); if (d && Number.isFinite(d.seekTime)) seekTo(d.seekTime); });
    on("stop", () => exit());
    // Chromium calls this when the tab is hidden while the film plays (auto
    // picture-in-picture); browsers that don't know the action refuse it in
    // `on` and nothing changes. Only a film that is really playing goes.
    on("enterpictureinpicture", () => {
      try {
        if (player.exited || video.paused || video.ended || video.readyState < 2) return;
        if (document.pictureInPictureElement || !video.requestPictureInPicture) return;
        video.requestPictureInPicture().then(() => track("feat", { f: "pip_auto" })).catch(() => {});
      } catch {}
    });
    const position = () => {
      if (player.exited) return void clearInterval(msTimer); // (the session itself: msRelease)
      try {
        ms.playbackState = video.paused ? "paused" : "playing";
        const duration = totalDuration();
        const pos = effTime();
        if (duration > 0 && pos >= 0 && pos <= duration && ms.setPositionState) {
          ms.setPositionState({ duration, position: pos, playbackRate: video.playbackRate || 1 });
        }
      } catch {}
    };
    const msTimer = setInterval(position, 1000);
    video.addEventListener("play", position);
    video.addEventListener("pause", position);
    player.msRelease = () => {
      clearInterval(msTimer);
      try { ms.metadata = null; ms.playbackState = "none"; } catch {}
      for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto", "stop", "enterpictureinpicture"]) on(a, null);
    };
  }

  // This player as a device a phone controls (js/remote.js), and the "Play on TV" button: this
  // title, at this second, with these subtitles and this sound.
  const remoteSubs = () => (item.subtitles || []).map((t, i) => ({ id: String(i), label: t.label || `Track ${i + 1}`, lang: langOf(t) || t.lang || null }));
  const remoteAudios = () => (item.audioTracks || []).map((t, i) => ({ id: String(t.index != null ? t.index : i), label: audioTrackName(t, i), lang: t.language || null }));
  player.unRemote = item._local ? () => {} : registerPlayerTarget({
    getState: () => ({
      id: item.id,
      title: item.title || "",
      showTitle: isEpisode ? item.showTitle || null : null,
      epTitle: isEpisode ? item.title || null : null,
      season: isEpisode ? item.season : null,
      episode: isEpisode ? item.episode : null,
      poster: item.cover || null,
      backdrop: item.backdrop || null,
      duration: totalDuration() || 0,
      position: player.pendingSeek != null ? player.pendingSeek : effTime(),
      paused: video.paused,
      buffering: !video.paused && (video.seeking || video.readyState < 3),
      canSeek: true,
      hasNext: !!player.nextKnown,
      nextLabel: player.nextKnown ? `S${player.nextKnown.season} E${player.nextKnown.episode}` : null,
      subs: remoteSubs(),
      sub: player.activeTrack >= 0 ? String(player.activeTrack) : null,
      audios: remoteAudios(),
      audio: String(player.audioIdx),
      subDelay: player.activeTrack >= 0 ? offsetFor(player.activeTrack) : 0,
    }),
    getVolume: () => ({ level: video.volume, muted: video.muted }),
    toggle: () => togglePlay(),
    play: () => { if (video.paused) togglePlay(); },
    pause: () => { if (!video.paused) togglePlay(); },
    seek: (to) => seekTo(to),
    skip: (by) => seekTo((player.pendingSeek != null ? player.pendingSeek : effTime()) + by),
    next: () => { if (!player.nextKnown) return false; goNext(player.nextKnown); return true; },
    sub: (id) => {
      const idx = id == null ? -1 : Number(id);
      if (!(idx >= -1 && idx < (item.subtitles || []).length)) return;
      player.autoSubsApplied = true;
      player.subsPickedByHand = true;
      selectTrack(idx);
      if (player.air) player.air.subtitle();
      const t = idx >= 0 ? (item.subtitles || [])[idx] : null;
      const pick = idx < 0 ? "off" : pickOf(t);
      if (pick) rememberPick("subPick", pick);
    },
    audio: (id) => { const n = Number(id); if (Number.isFinite(n)) switchAudio(n); },
    subDelay: ({ value, by }) => {
      if (player.activeTrack < 0) return false;
      if (by != null) return nudgeSubs(by);
      const v = Math.round(Number(value) * 10) / 10 || 0;
      setOffset(player.activeTrack, v);
      applyOffsetToTrack(video.textTracks[player.activeTrack]);
      player.note(player.delayWords(v));
    },
    volume: ({ level, step }) => {
      video.muted = false;
      video.volume = Math.max(0, Math.min(1, level != null ? level : video.volume + step * 0.1));
      playerPrefs.set("volume", video.volume);
      playerPrefs.set("muted", false);
      paintVolume();
    },
    mute: (on) => { if (!!on !== video.muted) toggleMute(); },
    stop: () => exit(),
  });
  for (const ev of ["play", "pause", "seeked", "waiting", "playing", "volumechange"]) video.addEventListener(ev, () => playerChanged());
  // (the whole of it is one press: which TV, then this title there at this second)
  player.playOnTv = async () => {
      const d = await chooseDevice("Play on…", { confirm: true, what: isEpisode && item.showTitle ? `${item.showTitle} · S${item.season} E${item.episode}` : item.title || "" });
      if (!d || player.exited) return;
      const t = player.activeTrack >= 0 ? (item.subtitles || [])[player.activeTrack] : null;
      const a = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === player.audioIdx);
      const at = player.pendingSeek != null ? player.pendingSeek : effTime();
      const r = await playOn(d, item, { position: at, subLang: player.activeTrack < 0 ? "off" : (langOf(t) || null), audioLang: (a && audioPick(a.language)) || null, open: false });
      if (r.ok && !player.exited) {
        try { video.pause(); } catch {}
        player.goPlay(`#/remote/${encodeURIComponent(d.deviceId)}`);
      }
  };
  if (!item._local && !isTorrent) {
    player.offTvBtn = onDevices((list) => player.paintCast({ tvs: list }));
    player.paintCast({ tvs: getDevices() });
  }
};
