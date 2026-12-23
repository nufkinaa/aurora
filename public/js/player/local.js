// A file from this very device: nothing converts it, so what the browser refuses is said.
import { sniffLocal } from "../localplay.js";
import { failureSentence } from "../localsubs.js";

export const addLocal = (player) => {
  const { item, video } = player;
  video.addEventListener("playing", () => { if (!localRefusedShown) player.hideErrorCard(); });

  // A file from this device that this browser will not play. No server can convert it, so the
  // player says WHICH part was refused (sniffed from the file by localplay.js) and what would
  // play.
  let localRefusedShown = false;
  const localRefused = player.localRefused = async (what) => {
    if (localRefusedShown || player.exited) return;
    localRefusedShown = true;
    const info = await sniffLocal(item.id);
    if (player.exited) return;
    try { video.pause(); } catch {}
    player.showErrorCard(failureSentence(what, info), null, { title: "This file can't play here", back: "Choose another file" });
  };
  let localNoSoundSaid = false;
  if (item._local) {
    // the sound plays but there is no picture: the video codec was refused
    // (an audio-only file names no video codec and is left alone)
    video.addEventListener("loadedmetadata", async () => {
      if (video.videoWidth || video.videoHeight) return;
      const info = await sniffLocal(item.id);
      if (info.video && !player.exited) localRefused("video");
    });
    // The picture plays in silence: Chromium counts decoded audio bytes, and none after a few
    // seconds means the audio codec was refused. Said once; the film goes on.
    video.addEventListener("playing", () => {
      setTimeout(async () => {
        if (player.exited || localNoSoundSaid || localRefusedShown || video.paused) return;
        if (video.webkitAudioDecodedByteCount !== 0 || !(video.webkitVideoDecodedByteCount > 0)) return; // (rescue.js)
        const info = await sniffLocal(item.id);
        if (!info.audio || player.exited) return;
        localNoSoundSaid = true;
        player.note(failureSentence("audio", info), { ms: 8000 });
      }, 2500);
    });
    // the browser's own audio tracks (Safari; Chrome behind a flag), for the
    // sound list
    video.addEventListener("loadedmetadata", () => {
      try {
        const at = video.audioTracks;
        if (!at || at.length < 2) return;
        item.audioTracks = [...at].map((t, i) => ({ index: i, language: t.language || "", title: t.label || "" }));
        const on = [...at].findIndex((t) => t.enabled);
        player.audioIdx = on >= 0 ? on : 0;
      } catch {}
    });
    // Subtitle tracks INSIDE the file, where the browser exposes them (Safari for MP4; Chromium
    // does not): they join the menu after the files picked with it.
    video.addEventListener("loadedmetadata", () => {
      try {
        // (the menu's entries are the text tracks in order: the <track>
        // elements first, then the file's own — kept in step, index by index)
        const own = video.querySelectorAll("track").length;
        const tt = video.textTracks;
        let added = 0;
        for (let i = own; i < tt.length; i++) {
          if ((item.subtitles || []).some((s) => s.inband === tt[i])) continue;
          if (item.subtitles.length !== i || !/^(subtitles|captions)$/.test(tt[i].kind)) break;
          item.subtitles.push({ label: tt[i].label || `${tt[i].language ? tt[i].language.toUpperCase() : "Track"} (in the file)`, lang: tt[i].language || "", embedded: true, inband: tt[i] });
          added++;
        }
        if (added) player.paintPanel();
      } catch {}
    });
  }
};
