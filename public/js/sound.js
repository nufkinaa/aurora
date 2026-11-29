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

// …and only on a line with room for it. 5.1 at 192k per pair is 288 kbit/s
// more than the stereo the stream otherwise carries, and the rig measured
// what that costs where the line is close to the film's own rate (5 Mbit/s,
// a 3 Mbit/s MP4 with AAC 5.1, played as the stream: 10 encoder starts and
// 38 s of stops over two plays of four far seeks, against none and 28 s in
// stereo) — the extra rate tips the stream onto a lighter, encoded rung. So
// the film's own channels go out where the line this device last measured
// (lineKbps, what it carried the last time a film played here) carries the
// film and the extra sound SURROUND_LINE_RATIO times over; on a thinner line
// the stream stays as it was (stereo 192k) — docs/qa/streaming-round-3/web.md.
// A device that has measured no line yet: the film's own channels (the
// household's median line is 14 Mbit/s). (2.5, not 2: at twice over, the 5.1
// HEVC film on 8 Mbit/s got 5.1, and its copy, 311k heavier at its busiest,
// no longer fitted the start rule's 80 % — the server warmed a 720p encode
// instead of the copy and the first frame came at 0.88 s instead of 0.54.)
export const SURROUND_LINE_RATIO = 2.5;
export const SURROUND_EXTRA_KBPS = 288;
export const lineRoom = ({ lineKbps = 0, fileKbps = 0 } = {}) => !(lineKbps > 0) || !(fileKbps > 0) || lineKbps >= SURROUND_LINE_RATIO * (fileKbps + SURROUND_EXTRA_KBPS);
const fileKbpsOf = (item) => (item && item.sizeBytes > 0 && item.duration > 0 ? (item.sizeBytes * 8) / item.duration / 1000 : 0);

/** "snd=mc" when the stream should carry the film's own channels, else "".
 *  `lineKbps`: what this device's line carried last time (0: not known). */
export const sndParam = (item, audioIdx = 0, lineKbps = 0) =>
  trackChannels(item, audioIdx) > 2 && surroundOk() && lineRoom({ lineKbps, fileKbps: fileKbpsOf(item) }) ? "snd=mc" : "";
