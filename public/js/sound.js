// THE FILM'S OWN CHANNELS (streaming round 3, 2026-11-29 — elia: "we should
// never sacrifice sound quality").
//
// A stream the server makes (the jit copy, the quality ladder's encodes, the
// offset copy) folded every film's sound into stereo. With `snd=mc` on its URL
// the server keeps the film's own channels instead — 5.1 as 5.1, 192k per
// pair (src/media/sound.js). This module says when the URL carries it:
//   • the track that will play has more than two channels (the library's
//     probe: item.audio / item.audioTracks), and
//   • this browser decodes multichannel AAC — asked of the browser itself:
//     MediaSource (hls.js) or the native HLS player takes AAC-LC, and
//     mediaCapabilities.decodingInfo does not say no to six channels of it.
// A browser on two speakers downmixes the 5.1 itself, with the same matrix
// ffmpeg's stereo used: the same loudness as before (measured, sound.js).
// localStorage aurora-surround=0 keeps a device on stereo (an off switch).
const AAC = 'audio/mp4; codecs="mp4a.40.2"';

let refused = false; // decodingInfo said no to six channels
const ask = () => {
  try {
    const mc = navigator.mediaCapabilities;
    if (!mc || typeof mc.decodingInfo !== "function") return;
    const type = typeof window.MediaSource !== "undefined" || typeof window.ManagedMediaSource !== "undefined" ? "media-source" : "file";
    mc.decodingInfo({ type, audio: { contentType: AAC, channels: "6", bitrate: 480000, samplerate: 48000 } })
      .then((r) => { if (r && r.supported === false) refused = true; })
      .catch(() => {});
  } catch {}
};
ask();

const aacDecodes = () => {
  try {
    const MS = window.ManagedMediaSource || window.MediaSource;
    if (MS && typeof MS.isTypeSupported === "function" && MS.isTypeSupported(AAC)) return true;
  } catch {}
  try {
    const v = document.createElement("video");
    return !!(v.canPlayType("application/vnd.apple.mpegurl") && v.canPlayType(AAC));
  } catch {
    return false;
  }
};

// Apple's players (an iPhone's native HLS, Safari, an AirPlay receiver):
// AVPlayer's own decoder, which nothing on the test rig can run — kept on
// stereo until a real iPhone has played a 5.1 stream (aurora-surround=1
// turns it on there, for that check). Measured: Chrome (desktop and Android
// emulation), whose MSE plays the server's 5.1 AAC.
export const appleWebKit = (ua = (typeof navigator !== "undefined" && navigator.userAgent) || "") =>
  /iPhone|iPad|iPod/.test(ua) || (/AppleWebKit/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua));

/** Does this browser take more than two channels? */
export const surroundOk = () => {
  let pref = null;
  try { pref = localStorage.getItem("aurora-surround"); } catch {}
  if (pref === "0") return false;
  if (appleWebKit() && pref !== "1") return false;
  return !refused && aacDecodes();
};

/** The channels of the track that will play (0 / unknown → 2). */
export const trackChannels = (item, audioIdx = 0) => {
  const tracks = (item && item.audioTracks) || [];
  const t = tracks.find((x) => (x.index != null ? x.index : tracks.indexOf(x)) === audioIdx) || (audioIdx > 0 ? tracks[audioIdx] : null);
  if (t && t.channels > 0) return t.channels;
  const a = item && item.audio;
  return a && a.channels > 0 && !(audioIdx > 0) ? a.channels : 2;
};

/** "snd=mc" when the stream should carry the film's own channels, else "". */
export const sndParam = (item, audioIdx = 0) => (trackChannels(item, audioIdx) > 2 && surroundOk() ? "snd=mc" : "");
