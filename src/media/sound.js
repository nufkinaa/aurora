// THE SOUND A STREAM CARRIES: one rule for every stream the server makes (the jit
// copy, the ladder's encodes, the offset copy, the offline and overnight files).
// Sound quality is never sacrificed.
//
//   • a device that says it takes more than two channels (`snd=mc` on a stream
//     URL, or its report) gets the FILM'S OWN CHANNELS: 5.1 stays 5.1; 7.1
//     becomes 5.1, the most every decoder is required to play in AAC;
//   • at 192 kbit/s for every pair of full-range channels (5.1: 480k). Never
//     below 192k;
//   • else stereo, 192k.
//
// The sound is RE-ENCODED to AAC, never copied: every stream carries a +4 dB gain
// with a limiter (remux.js AUDIO_GAIN), and a copied track would play 3.8 dB quieter
// than the rest. The browsers' own downmix of 5.1 to two speakers measures the same
// as ffmpeg's `-ac 2`, so a viewer on a laptop loses nothing.
//
// PURE: no requires at the top, no clock.
"use strict";

const STEREO_KBPS = 192; // today's stereo — the floor of every stream
const PAIR_KBPS = 192; // per pair of full-range channels
const MAX_CHANNELS = 6; // 5.1

/** What a stream URL asks for: "mc" (the device takes the film's own channels) or null (stereo, as always). */
const wantFromQuery = (v) => (String(v == null ? "" : v) === "mc" ? "mc" : null);

// Full-range channels of a layout (the LFE is not one). ffprobe's layout
// names: "5.1", "5.1(side)", "7.1", "2.1", "4.1", "6.1", "7.1(wide)", "downmix"…
const fullRange = (channels, layout) => {
  const l = String(layout || "").toLowerCase();
  if (/\.1\b|lfe/.test(l)) return Math.max(1, channels - 1);
  if (!l && (channels === 6 || channels === 8)) return channels - 1; // 5.1 / 7.1 when the layout is not stated
  return channels;
};

/**
 * The sound of one stream: { ch, kbps, tag, why }.
 *   channels / layout   the chosen track (the library probe, media/metadata.js)
 *   want                "mc" when the device takes more than two channels
 *   maxChannels         what a device report says it outputs (0 = not said)
 * `tag` names the stream's cache folder: "" for stereo, "-s<ch>" for the
 * film's own channels.
 */
const plan = ({ channels = 2, layout = null, want = null, maxChannels = 0 } = {}) => {
  const src = Math.max(0, Math.round(Number(channels) || 0));
  if (want !== "mc") return { ch: 2, kbps: STEREO_KBPS, tag: "", why: "stereo (the device did not ask for more)" };
  if (!(src > 2)) return { ch: 2, kbps: STEREO_KBPS, tag: "", why: `the film has ${src || 2} channel${src === 1 ? "" : "s"}` };
  if (maxChannels > 0 && maxChannels < 3) return { ch: 2, kbps: STEREO_KBPS, tag: "", why: `the device outputs ${maxChannels} channels` };
  const ch = Math.min(src, MAX_CHANNELS);
  const full = src >= MAX_CHANNELS ? MAX_CHANNELS - 1 : fullRange(src, layout);
  const kbps = Math.max(STEREO_KBPS, Math.ceil((full * PAIR_KBPS) / 2));
  const why = src > MAX_CHANNELS ? `${src} channels → 5.1 (AAC's widely decoded maximum), ${kbps}k` : `the film's own ${ch} channels, ${kbps}k`;
  return { ch, kbps, tag: `-s${ch}`, why };
};

/** ffmpeg's sound encoder arguments for a plan (AAC).
 *  More than two channels: the "fast" coder. For 60 s of 5.1 at 480k it takes
 *  2.0 s against twoloop's 4.4 s, which showed as a first frame 0.9 s later,
 *  and it is closer to the film (36-44 dB against 32-36). Stereo stays on the
 *  default coder: its streams are byte for byte what is in the caches. */
const args = (p) => {
  const ch = p && p.ch > 0 ? p.ch : 2;
  return ["-c:a", "aac", ...(ch > 2 ? ["-aac_coder", "fast"] : []), "-ac", String(ch), "-b:a", `${p && p.kbps > 0 ? p.kbps : STEREO_KBPS}k`];
};

/** The track's facts from a probe result (metadata.js): { channels, layout } — 2 / null when unknown. */
const trackOf = (meta, audio = 0) => {
  const list = (meta && meta.audioStreams) || [];
  const t = list[audio] || list[0] || null;
  return { channels: t && t.channels > 0 ? t.channels : 2, layout: (t && t.layout) || null };
};

module.exports = { plan, args, wantFromQuery, trackOf };
