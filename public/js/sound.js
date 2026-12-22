// The film's own channels. With `snd=mc` on a stream's URL the server keeps 5.1 as 5.1
// (src/media/sound.js) instead of folding it into stereo. The URL carries it when:
//  - the track that will play has more than two channels, and
//  - this browser decodes multichannel AAC (asked: MediaSource or native HLS,
//    and mediaCapabilities does not say no to six channels)
// A browser on two speakers downmixes it as ffmpeg did. localStorage aurora-surround=0 keeps a
// device on stereo.
import { ls } from "./store.js";
import { dataMode } from "./net.js";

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

// Apple's players: kept on stereo until a real iPhone has played a 5.1 stream
// (aurora-surround=1 turns it on there, for that check).
export const appleWebKit = (ua = (typeof navigator !== "undefined" && navigator.userAgent) || "") =>
  /iPhone|iPad|iPod/.test(ua) || (/AppleWebKit/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua));

/** Does this browser take more than two channels? */
export const surroundOk = () => {
  const pref = ls.get("aurora-surround");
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

// ...and only on a line with room for it. 5.1 is 288 kbit/s more than stereo, which tips a
// stream onto a lighter, encoded rung when the line is close to the film's own rate. So the
// line this device last measured must carry the film and the extra sound SURROUND_LINE_RATIO
// times over (2 was too little). No line measured yet, or a film so big that the extra is a
// twentieth of it: the film's own channels. And always where the person wants the best picture.
export const SURROUND_LINE_RATIO = 2.5;
export const SURROUND_EXTRA_KBPS = 288;
export const lineRoom = ({ lineKbps = 0, fileKbps = 0 } = {}) =>
  !(lineKbps > 0) || !(fileKbps > 0) || fileKbps >= 20 * SURROUND_EXTRA_KBPS || lineKbps >= SURROUND_LINE_RATIO * (fileKbps + SURROUND_EXTRA_KBPS);
const fileKbpsOf = (item) => (item && item.sizeBytes > 0 && item.duration > 0 ? (item.sizeBytes * 8) / item.duration / 1000 : 0);

/** "snd=mc" when the stream should carry the film's own channels, else "".
 *  `lineKbps`: what this device's line carried last time (0: not known). */
export const sndParam = (item, audioIdx = 0, lineKbps = 0) =>
  trackChannels(item, audioIdx) > 2 && surroundOk() && (dataMode() === "full" || lineRoom({ lineKbps, fileKbps: fileKbpsOf(item) })) ? "snd=mc" : "";

// How many channels this device's sound output has. A browser says so only once it may make
// sound, so it is asked when a film plays and kept for the report (avcaps.js).
const SPEAKERS = "aurora-speakers";
export const speakers = () => (surroundOk() ? Number(ls.get(SPEAKERS)) || 0 : 0);
/** Asks; true when it is another number than before. */
export const learnSpeakers = () => {
  const AC = window.AudioContext;
  if (!AC || !surroundOk()) return false;
  try {
    const ctx = new AC();
    const n = ctx.destination.maxChannelCount || 0;
    ctx.close().catch(() => {});
    const was = speakers();
    if (n > 0) ls.set(SPEAKERS, String(n));
    return n > 0 && n !== was;
  } catch {
    return false;
  }
};
