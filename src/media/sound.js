// THE SOUND A STREAM CARRIES (streaming round 3, 2026-11-29).
//
// elia: "we should never sacrifice sound quality." Until this round every
// stream the server made — the jit copy, the ladder's encodes, the offset
// copy, the offline and overnight files — folded the film's sound into
// stereo (`-ac 2`), some of them below 192k. This module is the one rule
// for all of them:
//
//   • a device that says it takes more than two channels (`snd=mc` on a
//     stream URL, or a device report that does not cap the channels) gets
//     the FILM'S OWN CHANNELS: 5.1 stays 5.1; 7.1 becomes 5.1 (AAC's
//     channel configuration 6 is what every decoder in the house is required
//     to play — Android's CDD for the TV and the phone app, every browser's
//     MSE AAC decoder; 7.1 AAC is not promised by any of them);
//   • at 192 kbit/s for every pair of full-range channels — the quality
//     stereo has today, per pair (5.1: five full-range channels and the LFE
//     → 480k; 7.1 → 5.1, 480k). Never below 192k;
//   • stereo (2 channels, 192k — what every stream always had) when the film
//     has two channels or fewer, or when nothing says the device takes more.
//
// The sound is still RE-ENCODED to AAC (never copied as it is), for two
// reasons that are measured, not guessed: (1) the house's level, a +4 dB
// gain with a limiter (remux.js AUDIO_GAIN) that every stream carries —
// a copied track would play 3.8 dB quieter than today's (Rig Hevc, 120 s:
// -25.9 LUFS as the file vs -22.1 today); (2) the browsers' own downmix of
// 5.1 to a laptop's two speakers is the same matrix ffmpeg's `-ac 2` uses:
// the same film as 5.1 + the gain, downmixed the way Chrome does, measured
// -22.1 LUFS, peak -2.7 dBFS — identical to today's stereo. So a viewer on
// two speakers hears exactly what they heard before; one on a 5.1 system
// hears the film's own channels.
//
// PURE: no requires at the top, no clock. The tests read every rule.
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
 * `tag` names the stream's cache folder: "" for stereo (the folders every
 * stream always had — a stereo film shares them with everyone), "-s<ch>"
 * for the film's own channels.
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
 *  More than two channels: ffmpeg's "fast" AAC coder. Measured (Rig Hevc,
 *  E-AC-3 5.1): 60 s of 5.1 at 480k took 4.4 s with the default coder
 *  (twoloop) and 2.0 s with "fast" — what stereo 192k takes with twoloop —
 *  and the default's cost showed on the rig as the first frame of a 5.1 film
 *  0.9 s later (its first segment waits on that encode). Fidelity to the film
 *  (decoded against the source, per channel, 30 s): fast 36–44 dB, twoloop
 *  32–36 dB, today's stereo 192k 33 dB against its own downmix. Stereo keeps
 *  the coder it always had (its streams stay byte for byte what they were). */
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

/** A folder tag back to its plan's channel count (the routes pass tags through URLs' answers). */
const TAG_RE = /^-s([3-6])$/;

module.exports = { plan, args, wantFromQuery, trackOf, fullRange, TAG_RE, STEREO_KBPS, PAIR_KBPS, MAX_CHANNELS };
