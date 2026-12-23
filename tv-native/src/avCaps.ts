// WHAT THIS TV CAN PLAY, said to the server — and what the server decided
// from it (TV round 2026-10-19: direct play, passthrough, refresh-rate
// matching). PURE: no imports, so the logic tests run it as it is; av.ts does
// the native calls, the storage and the sending around it.
//
// The native side (AvModule.kt getCapabilities) reads the box: its hardware
// video decoders and their profiles / sizes / frame rates (MediaCodecList),
// what the screen shows as HDR (Display.HdrCapabilities), the audio it can
// decode and the bitstreams the TV / soundbar takes as they are (the audio
// HAL's direct-playback answer — exactly what ExoPlayer itself asks before it
// passes anything through), and the screen's modes. buildReport turns that
// into the report the server reads (src/media/avcaps.js), minus whatever this
// box has been caught lying about (Lies, below).
//
// The server answers each title with `play` (src/media/playpath.js):
//   direct     the file as it is — no ffmpeg; the sound passed through or
//              decoded here
//   remux      the picture copied, the sound made one this box takes
//   transcode  the picture re-encoded to H.264
// armPlan / streamPlan read that answer for the player.

/** What AvModule.kt answers (every field optional: an older build, a box that
 *  could not say). */
export type NativeAv = {
  model?: string;
  sdk?: number;
  video?: Record<string, {profiles?: string[]; maxW?: number; maxH?: number; maxFps?: number; maxLevel?: number}>;
  dv?: number[];
  hdr?: string[];
  hdrConverts?: boolean; // Android 14's own conversion: HDR shown right on any screen
  audioDecode?: string[];
  passthrough?: string[];
  maxChannels?: number;
  display?: {w?: number; h?: number; hz?: number; modes?: number[][]};
};

/** What this box was caught lying about (kept on the box, av.ts): a codec it
 *  said it decodes / passes through, and then could not. `video` entries are
 *  "codec" or "codec:profile" ("hevc:main10", "dv:5"). */
export type Lies = {passthrough?: string[]; decode?: string[]; video?: string[]};

type CapsReport = {
  client: 'tv' | 'phone';
  model?: string;
  sdk?: number;
  video: Record<string, {profiles?: string[]; maxW?: number; maxH?: number; maxFps?: number; maxLevel?: number}>;
  hdr: string[];
  hdrConverts?: true;
  dv: number[];
  audio: {decode: string[]; passthrough: string[]; refused?: string[]; maxChannels?: number};
  containers: Record<string, true>;
  display?: {w: number; h: number; hz: number; modes: number[][]};
};

// ExoPlayer opens all of these itself (media3's extractors), whatever is inside.
const CONTAINERS = ['mp4', 'mkv', 'webm', 'ts', 'avi', 'mov'];

const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter(v => typeof v === 'string') : []);

// A codec's profiles, plainest first: a decoder that fails one cannot be
// trusted with any above it (a box whose HEVC Main10 failed plays no Main12
// either).
const PROFILE_ORDER: Record<string, string[]> = {
  h264: ['baseline', 'main', 'high', 'high10', 'high422', 'high444'],
  hevc: ['main', 'main10', 'main12'],
  vp9: ['0', '2', '3'],
  av1: ['main', 'high', 'professional'],
};
// The names a file's picture has (ffprobe) where the report has another (the server's playpath.js knows both).
const IN_REPORT: Record<string, string> = {mpeg2video: 'mpeg2', msmpeg4v3: 'mpeg4', wmv3: 'vc1', h265: 'hevc'};
/** The profile the decision leaned on, for a file of this codec and depth
 *  (what a decoder failure on it is pinned to). */
export const profileFor = (codec: string | null | undefined, bitDepth: number | null | undefined): string | null => {
  const deep = (bitDepth || 8) > 8;
  switch (codec) {
    case 'h264':
      return deep ? 'high10' : 'high';
    case 'hevc':
      return deep ? 'main10' : 'main';
    case 'vp9':
      return deep ? '2' : '0';
    case 'av1':
      return 'main';
    default:
      return null;
  }
};

// What the server makes for a box that does not play a film is H.264 with AAC. One of these that did not start
// (a media service just restarting, a 4K film in H.264) is no reason to make all the others anew, into the same.
const PLAIN = ['h264:high', 'aac'];

/** The report for the server: what the box said, minus what it lied about. */
export const buildReport = (n: NativeAv | null | undefined, lies: Lies = {}, client: 'tv' | 'phone' = 'tv'): CapsReport => {
  const src = n || {};
  const video: CapsReport['video'] = {};
  const lieVideo = list(lies.video).filter(x => !PLAIN.includes(x));
  for (const [codec, c] of Object.entries(src.video || {})) {
    if (!c || lieVideo.includes(codec)) continue;
    const order = PROFILE_ORDER[codec] || [];
    // the first lied profile in the codec's order: it and everything above it go
    const cut = order.findIndex(p => lieVideo.includes(`${codec}:${p}`));
    const profiles = list(c.profiles).filter(p => !lieVideo.includes(`${codec}:${p}`) && (cut < 0 || order.indexOf(p) < cut || order.indexOf(p) < 0));
    // a codec whose every listed profile lied is not offered at all
    if (list(c.profiles).length && !profiles.length) continue;
    video[codec] = {...c, profiles};
  }
  const saidDv = Array.isArray(src.dv) ? src.dv.filter(x => typeof x === 'number') : [];
  const dv = saidDv.filter(x => !lieVideo.includes(`dv:${x}`));
  const lieDec = list(lies.decode).filter(x => !PLAIN.includes(x));
  const liePass = list(lies.passthrough);
  // E-AC-3 that cannot be passed through cannot carry Atmos (JOC) through either, nor DTS its DTS-HD
  const pass = list(src.passthrough).filter(x => !liePass.includes(x) && !(x === 'eac3-joc' && liePass.includes('eac3')) && !(x === 'dtshd' && liePass.includes('dts')));
  const out: CapsReport = {
    client,
    video,
    // (a screen's Dolby Vision is none without a decoder for it; a build that does not say which it has keeps it)
    hdr: list(src.hdr).filter(x => x !== 'dv' || dv.length || !Array.isArray(src.dv)),
    dv,
    audio: {decode: list(src.audioDecode).filter(x => !lieDec.includes(x)), passthrough: pass},
    containers: Object.fromEntries(CONTAINERS.map(c => [c, true as const])),
  };
  // (ExoPlayer sends the richer form for as long as the box claims it: no use trying the plain one in its place)
  const refused = ['eac3-joc', 'dtshd'].filter(x => list(src.passthrough).includes(x) && liePass.includes(x));
  if (refused.length) out.audio.refused = refused;
  if (src.hdrConverts) out.hdrConverts = true;
  if (src.maxChannels) out.audio.maxChannels = src.maxChannels;
  if (src.model) out.model = src.model;
  if (src.sdk) out.sdk = src.sdk;
  const d = src.display;
  if (d && d.w && d.h && d.hz) out.display = {w: d.w, h: d.h, hz: d.hz, modes: Array.isArray(d.modes) ? d.modes.slice(0, 64) : []};
  return out;
};

// ------------------------------------------------------------ the sound's channels
// Streaming round 3: does this box put out more than two channels? Then the
// server's copy and encodes may keep the film's own 5.1 (`&snd=mc`; the
// server's media/sound.js). Read from the same report the server gets: the
// output takes more than two PCM channels (AudioCapabilities' maxChannelCount
// — the TV's own Dolby / DTS stage, a receiver, a soundbar), or it takes a
// surround bitstream as it is. A box whose output is plain stereo answers no
// and keeps the stereo it always had.
const SURROUND_BITSTREAMS = ['ac3', 'eac3', 'eac3-joc', 'dts', 'dtshd', 'truehd'];
export const takesMultichannel = (a: {passthrough?: string[]; maxChannels?: number} | null | undefined): boolean =>
  !!a && ((typeof a.maxChannels === 'number' && a.maxChannels > 2) || (a.passthrough || []).some(x => SURROUND_BITSTREAMS.includes(x)));

/** Does the TV or the soundbar take Dolby Digital as it is? Then a sound the server has to make anew
 *  comes as that (`&snd=dd`): many of them play decoded 5.1 as stereo. */
export const takesDolby = (a: {passthrough?: string[]} | null | undefined): boolean => !!a && (a.passthrough || []).includes('ac3');

/** What a report says about playing: the screen's present rate, which every film changes, is left out. */
export const saysOf = (r: CapsReport): string => JSON.stringify([r.video, r.hdr, r.hdrConverts, r.dv, r.audio, r.display?.modes || []]);
/** Something this box could do a moment ago is missing: a screen or a soundbar that is just coming up
 *  says less than it can. */
export const saysLess = (was: CapsReport, now: CapsReport): boolean =>
  was.hdr.some(x => !now.hdr.includes(x)) || was.audio.passthrough.some(x => !now.audio.passthrough.includes(x));

// ------------------------------------------------------------ the decision
export type Play = {
  v?: number;
  mode: 'direct' | 'remux' | 'transcode';
  video?: 'direct' | 'copy' | 'encode';
  audio?: 'passthrough' | 'decode' | 'convert';
  form?: string;
  decodes?: boolean;
  container?: boolean;
  fps?: number;
  why?: string[];
  /** every sound track; `best`: the one to play in its place here (same language, better sound) */
  tracks?: {index: number; audio: string; form?: string; best?: number}[];
  guessed?: boolean;
};

/** A `play` the server sent, read; null when there is none (or it is not one). */
export const readPlay = (x: unknown): Play | null => {
  if (!x || typeof x !== 'object') return null;
  const p = x as Play;
  return p.mode === 'direct' || p.mode === 'remux' || p.mode === 'transcode' ? p : null;
};

/** The decision for one of the file's sound tracks (the server's word is about the first), or null when
 *  it says nothing about that track. */
export const playOf = (play: Play | null, audioIdx: number): Play | null => {
  if (!play) return null;
  const t = (play.tracks || []).find(x => x.index === audioIdx);
  if (!t) return audioIdx > 0 ? null : play;
  const asItIs = !!play.decodes && !!play.container && t.audio !== 'convert';
  return {...play, mode: asItIs ? 'direct' : play.mode === 'transcode' ? 'transcode' : 'remux', audio: t.audio as Play['audio'], form: t.form};
};
/** The track to start on where `audioIdx` is the person's: the best sound of the same language. */
export const bestTrack = (play: Play | null, audioIdx: number): number => play?.tracks?.find(t => t.index === audioIdx)?.best ?? audioIdx;

/** How a library title starts, by the server's decision: the file itself, the copy (`copy`), or the
 *  encode (`h264`). null = no decision to go by: the player's own rule stands (playback/way.ts). */
export const armPlan = (
  play: Play | null,
  o: {audioIdx: number; hasVideoUrl: boolean; hasBase: boolean},
): 'direct' | 'copy' | 'h264' | null => {
  if (!play || !o.hasBase) return null;
  if (!o.hasVideoUrl) return 'h264';
  const own = playOf(play, o.audioIdx);
  if (!own) return play.mode === 'transcode' ? 'h264' : 'copy';
  return own.mode === 'direct' ? 'direct' : own.mode === 'transcode' ? 'h264' : 'copy';
};

// ------------------------------------------------------------ made overnight
/** A file the server made at night for a box like this one (src/media/
 *  prepared.js, src/media/overnight.js): one it plays as it is where the
 *  file itself would be converted live — a copy with the sound made AAC, or
 *  a 1080p H.264. The website's rule, to the letter (public/js/screens/
 *  player.js preparedFor). */
export type Prepared = {url: string; kind: 'copy' | 'h264'; audioIndex?: number; height?: number; sizeBytes?: number; play?: unknown; why?: string};

/** The prepared file to open in place of the title's own, or null: only one
 *  the server sent (a /stream/prepared/ address of a known kind), and only
 *  when it carries the audio track this start plays (a prepared file has the
 *  one track the person starts on; another dub goes the way it always did). */
export const preparedFor = (x: unknown, audioIdx: number): Prepared | null => {
  if (!x || typeof x !== 'object') return null;
  const p = x as Prepared;
  if (typeof p.url !== 'string' || !/^\/stream\/prepared\/[^/?]+\?k=(copy|h264)$/.test(p.url)) return null;
  if (p.kind !== 'copy' && p.kind !== 'h264') return null;
  return (Number(p.audioIndex) || 0) === (Number(audioIdx) || 0) ? p : null;
};

/** A torrent source's start, by the server's decision (its release name read
 *  by the same table): what streamPlayItem hands the player. null = the
 *  release-tag rule (playBest.ts) stands. */
export const streamPlan = (play: Play | null): {needsTranscode: boolean; transcodeV: 'copy' | 'h264'} | null => {
  if (!play) return null;
  return {needsTranscode: play.mode !== 'direct', transcodeV: play.mode === 'transcode' ? 'h264' : 'copy'};
};

// ------------------------------------------------------------ the lies
// ExoPlayer's error names (react-native-video sends "ExoPlaybackException:
// ERROR_CODE_…" and the code as "2" + the number).
// (only failures that say "this box cannot", never "these bytes were bad":
// DECODING_FAILED — a damaged file can cause it — is not counted as a lie)
const AUDIO_SINK = /AUDIO_TRACK_(INIT|WRITE)_FAILED|AudioSink\$InitializationException/i;
const DECODER = /DECODER_INIT_FAILED|DECODING_FORMAT_EXCEEDS_CAPABILITIES|DECODING_FORMAT_UNSUPPORTED/i;
const SINK_CODES = ['25001', '25002'];
const DECODER_CODES = ['24001', '24004', '24005'];

/** What a failure BEFORE THE FIRST FRAME of a direct start says this box lied
 *  about, or null (not a codec failure, or one that cannot be pinned down).
 *  `play`: the decision the start was made on; `codec`: the file's video
 *  codec and the profile the decision needed ("hevc", "main10"); `audioCodec`:
 *  the track's codec. */
export const lieFrom = (
  err: {detail?: string; code?: string},
  play: Play | null,
  facts: {videoCodec?: string | null; videoProfile?: string | null; audioCodec?: string | null},
): Lies | null => {
  if (!play || play.mode !== 'direct') return null;
  const detail = String(err.detail || '');
  const code = String(err.code || '');
  const sink = AUDIO_SINK.test(detail) || SINK_CODES.includes(code);
  const dec = !sink && (DECODER.test(detail) || DECODER_CODES.includes(code));
  if (sink) {
    if (play.audio === 'passthrough' && play.form) return {passthrough: [play.form]};
    if (play.audio === 'decode' && facts.audioCodec) return {decode: [facts.audioCodec]};
    return null;
  }
  // (a film over the decoder's size or rate says nothing of the others of its kind)
  if (dec && !/format_supported=NO_EXCEEDS_CAPABILITIES/.test(detail)) {
    // (who failed says it: the text names the file's container as well, which is "video/…" for its sound too)
    const videoSide = /MediaCodecVideoRenderer/i.test(detail) || (/video\//i.test(detail) && !/MediaCodecAudioRenderer/i.test(detail));
    const audioSide = !videoSide && /audio\/|MediaCodecAudioRenderer/i.test(detail);
    if (audioSide) return play.audio === 'decode' && facts.audioCodec ? {decode: [facts.audioCodec]} : null;
    const dv = /video\/dolby-vision, d\w+\.(\d+)/i.exec(detail);
    if (dv) return {video: [`dv:${Number(dv[1])}`]};
    const codec = facts.videoCodec && (IN_REPORT[facts.videoCodec] || facts.videoCodec);
    if (videoSide && codec) return {video: [facts.videoProfile ? `${codec}:${facts.videoProfile}` : codec]};
  }
  return null;
};

/** The Dolby Digital the server made for this box (`snd=dd`) was not taken. */
export const dolbyRefused = (err: {detail?: string; code?: string}): boolean => AUDIO_SINK.test(String(err.detail || '')) || SINK_CODES.includes(String(err.code || ''));

/** A direct start whose sound NO renderer took: ExoPlayer does not fail on a
 *  track it cannot play — it plays the picture without it (the track is left
 *  unselected). When the server's decision said this box passes the track
 *  through or decodes it, that was a lie: what it was, or null when the sound
 *  is fine (some track selected, no tracks at all, or no decision). `wanted`: the track that was asked
 *  for by its place; another one in its stead is no better than none. */
export const silentLie = (
  tracks: {selected?: boolean}[] | null | undefined,
  play: Play | null,
  audioCodec: string | null | undefined,
  wanted: number | null = null,
): Lies | null => {
  if (!play || play.mode !== 'direct' || !Array.isArray(tracks) || !tracks.length) return null;
  if (wanted != null && tracks[wanted] ? tracks[wanted].selected : tracks.some(t => t && t.selected)) return null;
  if (play.audio === 'passthrough' && play.form) return {passthrough: [play.form]};
  if (play.audio === 'decode' && audioCodec) return {decode: [audioCodec]};
  return null;
};

/** Two lie lists as one (each entry once). */
export const mergeLies = (a: Lies | null | undefined, b: Lies | null | undefined): Lies => {
  const out: Lies = {};
  for (const k of ['passthrough', 'decode', 'video'] as const) {
    const all = [...new Set([...list(a?.[k]), ...list(b?.[k])])];
    if (all.length) out[k] = all.slice(0, 20);
  }
  return out;
};

// A sound the output stands still with is tried again at the next launch: the amplifier may have been off.
// After three launches in which it never once came through it counts as a lie.
export const HUNG_LAUNCHES = 3;
export type Hung = Record<string, number>;
export const hungAgain = (kept: Hung, form: string): {kept: Hung; lie: Lies | null} => {
  const {[form]: before = 0, ...rest} = kept;
  return before + 1 >= HUNG_LAUNCHES ? {kept: rest, lie: {passthrough: [form]}} : {kept: {...rest, [form]: before + 1}, lie: null};
};

// ------------------------------------------------------------ the frame rate
/** Whether this start asks the screen for the film's frame rate: the person
 *  said Auto (the default), the film's rate is known and is a real film rate.
 *  The native side then picks the mode (AvModule.kt / ModePick.kt) — or none,
 *  when the screen has nothing that fits better than what it shows now. */
export const wantsFrameRate = (pref: 'auto' | 'off' | undefined, fps: number | null | undefined): boolean =>
  pref !== 'off' && typeof fps === 'number' && fps >= 10 && fps <= 121;

/** How long the start waits, at most, for a mode switch to settle (the HDMI
 *  blink is 1–3 s; a screen that never says it switched does not hold the
 *  film for longer than this). */
export const FRAME_RATE_WAIT_MS = 5000;
