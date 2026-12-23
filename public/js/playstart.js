// The start of a film, as arithmetic: which rendition to begin on, when to give a slow first
// segment up, which segment holds the start. All pure: the player decides with these,
// test/playstart.test.js holds them to their numbers.

// The rendition playlists a master names, in its order (the top one first):
// [{ uri (absolute), bandwidth, v }].
export const masterVariants = (text, masterUrl) => {
  const out = [];
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^#EXT-X-STREAM-INF:(.*)$/.exec(lines[i]);
    if (!m) continue;
    const uri = (lines[i + 1] || "").trim();
    if (!uri || uri.startsWith("#")) continue;
    const bw = /(?:^|,)BANDWIDTH=(\d+)/.exec(m[1]);
    out.push({ uri: new URL(uri, masterUrl).href, bandwidth: bw ? +bw[1] : 0, v: (/[?&]v=([^&]+)/.exec(uri) || [])[1] || "copy" });
  }
  return out;
};

// The rung to start on. `rungs` top first ([{ bandwidth }], bit/s), `kbps` what the line is
// known to carry (0 = unknown). The highest that fits in 80% of the line, the lowest when none
// does, the top when nothing is known.
export const START_HEADROOM = 0.8;
export const startRung = (rungs, kbps) => {
  if (!rungs || !rungs.length) return -1;
  if (!(kbps > 0)) return 0;
  const fits = rungs.findIndex((r) => r.bandwidth > 0 && r.bandwidth <= kbps * 1000 * START_HEADROOM);
  return fits >= 0 ? fits : rungs.length - 1;
};
// Has a first segment of an ENCODED rung been waited for long enough to take the file's own
// copied video instead? `waited`: ms since it was asked for. `thin`: the line is known not to
// carry that copy, so the encoder is waited for four times as long.
export const START_ENCODE_PATIENCE_MS = 3000;
export const START_ENCODE_PATIENCE_THIN_MS = 12000;
export const startStepUp = ({ waited, encoded, copyTop, thin = false }) =>
  !!encoded && !!copyTop && waited >= (thin ? START_ENCODE_PATIENCE_THIN_MS : START_ENCODE_PATIENCE_MS);

// Should a slow first segment be given up for a lighter rung? `eta` seconds until it is here at
// `rate` (bit/s), `dur` its length, `lower` the rungs below, best first. A lighter rung must be
// MADE first, so it is charged a start-up allowance and has to win clearly; of those that win,
// the best the rate can carry, else the lightest. -> an index into `lower`, or -1 to stay.
export const START_MAKE_SEC = 1.5;
export const startStepDown = ({ eta, rate, dur, lower }) => {
  if (!(eta > 3) || !(rate > 0) || !(dur > 0) || !lower) return -1;
  const quicker = (r) => r.bandwidth > 0 && (r.bandwidth * dur) / rate + START_MAKE_SEC < eta * 0.6;
  const carried = lower.findIndex((r) => quicker(r) && r.bandwidth <= rate * START_HEADROOM);
  if (carried >= 0) return carried;
  const last = lower.length - 1;
  return last >= 0 && quicker(lower[last]) ? last : -1;
};

// Is a file better played as a stream? An MP4 shows nothing until its whole index
// (`indexBytes`, megabytes) is here. -> the seconds a stream would save on this line, 0 when
// nothing is known.
//   fileKbps     the file's bitrate (0 = unknown)
//   progressive  segments reach the decoder as they arrive (else a whole
//                first segment is needed)
export const STREAM_WORTH_SEC = 1.5;
const FIRST_FRAME_BYTES = 400 * 1024; // what a first picture needs past the index, either way
const SEGMENT_SEC = 6; // a first segment's length for a player that needs it whole, give or take (2–10 s: media/jit.js, "a finer cut")
const STREAM_SETUP_SEC = 0.6; // a stream's own overhead: its playlists, the server making the segment
// 
// Only on a line with STREAM_HEADROOM to spare: a stream weighs a little more than the file,
// and where the film only just fits, the stream falls behind.
export const STREAM_HEADROOM = 1.3;
export const streamSaves = ({ indexBytes = 0, kbps = 0, fileKbps = 0, progressive = false } = {}) => {
  if (!(indexBytes > 0) || !(kbps > 0)) return 0;
  if (!(fileKbps > 0) || kbps < fileKbps * STREAM_HEADROOM) return 0;
  const line = kbps * 125; // bytes a second
  const asFile = (indexBytes + FIRST_FRAME_BYTES) / line;
  const first = progressive ? FIRST_FRAME_BYTES : fileKbps * 125 * SEGMENT_SEC;
  const asStream = first / line + STREAM_SETUP_SEC;
  return Math.max(0, asFile - asStream);
};

// Should a file be opened as its own picture copied into a stream? The browser keeps a few
// seconds of a file ahead, hls.js ~100 s of a stream, and a film's busiest 30 s carry about
// 2.2x its average: only a line known to carry that keeps the file.
//   fileKbps  the average bitrate, kbps the line's last (0 = unknown)
export const FILM_PEAK_RATIO = 2.2;
export const fileNeedsBuffer = ({ fileKbps = 0, kbps = 0 } = {}) => fileKbps > 0 && (!(kbps > 0) || kbps < fileKbps * FILM_PEAK_RATIO);

// What a rung asks of the line, bit/s. Its busiest segment x1.4; with a buffer deep enough to
// ride that segment out (30 s, and three times its fetch), the average x1.25.
//   peak, avg  BANDWIDTH and AVERAGE-BANDWIDTH (avg 0: unknown)
//   ahead      seconds buffered; est the line, bit/s; segSec segment length
export const RUNG_AVG_BUFFER_SEC = 30;
export const rungNeeds = ({ peak = 0, avg = 0, ahead = 0, est = 0, segSec = 10 } = {}) => {
  if (!(avg > 0)) return peak * 1.4;
  const fetchSec = est > 0 ? (peak * segSec) / est : Infinity;
  return ahead >= Math.max(RUNG_AVG_BUFFER_SEC, 3 * fetchSec) ? avg * 1.25 : peak * 1.4;
};

// A seek on a ladder whose lower rungs are ENCODES. After a seek hls.js wants a WHOLE segment
// within 4 s and picks a lighter rung, which here starts an encoder for a line that carries the
// film. So during a seek such a step down is not taken while the line carries the current rung
// on AVERAGE with SEEK_HOLD_HEADROOM to spare and brings its segment in 4 s. One-codec ladders
// only; a really thin line still steps down.
//   levels: [{ avg, peak, encoded, codec }] in hls.js's order; cur the level
//   loading; pick hls.js's choice; est bits/s; cap autoLevelCapping (-1 none);
//   fragSec the segment length
export const SEEK_HOLD_HEADROOM = 1.25;
export const SEEK_HOLD_FETCH_S = 4;
// `mixed`: two-codec ladders too (experiment, off: localStorage aurora-seek-hold-mixed).
// 
// A seek is held only while the picture AT ITS TARGET comes soon: the target is `offset`
// seconds into its segment and everything before it must arrive first, within
// SEEK_HOLD_PICTURE_S. offset < 0: a refill, no bound (measured).
export const SEEK_HOLD_PICTURE_S = 1.5;
export const seekHold = ({ seeking = false, cur = -1, pick = -1, levels = [], est = 0, cap = -1, fragSec = 0, mixed = false, offset = -1 } = {}) => {
  if (!seeking || !(cur >= 0) || !(pick >= 0) || pick >= cur) return pick;
  if (cap >= 0 && cur > cap) return pick;
  const lc = levels[cur];
  const lp = levels[pick];
  if (!lc || !lp || !lp.encoded) return pick;
  if (!mixed && lc.codec && lp.codec && lc.codec !== lp.codec) return pick;
  const rate = lc.avg > 0 ? lc.avg : lc.peak;
  const need = rate * SEEK_HOLD_HEADROOM;
  if (!(need > 0) || est < need) return pick;
  if (fragSec > 0 && (rate * fragSec) / est > SEEK_HOLD_FETCH_S) return pick;
  if (offset > 0 && (rate * offset) / est > SEEK_HOLD_PICTURE_S) return pick;
  // A seek landing on an ENCODED rung is not held: both have to be made from the new spot, so
  // the lighter one is quicker.
  if (offset >= 0 && lc.encoded) return pick;
  return cur;
};

// PURE. Where a start at `at` begins: a film that is dear to convert (4K) names a spot a few
// seconds before it that is ready sooner (src/media/jit.js easyStart).
export const easyStart = (masterText, at) => {
  const m = /^#EXT-X-AURORA-START:([\d.]+)/m.exec(String(masterText || ""));
  const s = m ? parseFloat(m[1]) : NaN;
  return s > 0 && s < at && at - s <= 8 ? s : at;
};

// PURE. The segment of a media playlist that holds second `sec`: its URI as
// written, or null. (hls.js starts on that one for startPosition = sec.)
export const segmentAt = (playlistText, sec) => {
  let t = 0;
  let dur = null;
  let last = null;
  for (const raw of String(playlistText || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^#EXTINF:([\d.]+)/.exec(line);
    if (m) { dur = parseFloat(m[1]); continue; }
    if (line.startsWith("#") || dur == null) continue;
    if (sec < t + dur) return line;
    t += dur;
    dur = null;
    last = line;
  }
  return last;
};

// Is the picture frozen with film in hand (this device cannot decode it)? Read once a second.
// Only with more than 3 s buffered in the range that HOLDS the playhead and readyState 3+, not
// while seeking.
//   ranges: [[start, end], …] (video.buffered)
export const decodeStalled = ({ ranges = [], ct = 0, lastCT = -1, paused = false, seeking = false, readyState = 0 } = {}) => {
  if (paused || seeking || readyState < 3 || ct !== lastCT) return false;
  for (const [a, b] of ranges) if (a <= ct + 0.3 && b > ct) return b - ct > 3;
  return false;
};

// Makes a segment's load stats say what the LINE did. hls.js counts the seconds the SERVER
// spent making the segment as a slow line, and steps down onto yet another encode. The
// first-byte wait beyond `floor` ms is taken off by moving the load's start.
//   stats: hls.js LoadStats (mutated) -> the ms taken off
export const SERVER_WAIT_FLOOR_MS = 250;
export const lineTimeOnly = (stats, floor = SERVER_WAIT_FLOOR_MS) => {
  const l = stats && stats.loading;
  if (!l || !(l.first > 0) || !(l.start > 0)) return 0;
  const wait = l.first - l.start;
  if (wait <= floor) return 0;
  l.start = l.first - floor;
  return Math.round(wait - floor);
};

// A torrent start that goes nowhere: nobody at all after 25 s, or nothing arrived after 45 s,
// and the next source is tried (the TV's rule: tv-native/src/playerRules.ts deadSource).
const DEAD_SOURCE_PEERLESS_MS = 25000;
const DEAD_SOURCE_EMPTY_MS = 45000;
export const deadSource = ({ elapsedMs = 0, peers = 0, progress = 0, everPlayed = false } = {}) =>
  !everPlayed && !(progress > 0) && ((elapsedMs >= DEAD_SOURCE_PEERLESS_MS && !(peers > 0)) || elapsedMs >= DEAD_SOURCE_EMPTY_MS);

// PURE. The sources to fall back to, best first: the live ones a person could
// pick (not a cam, a pre-release, a dub, a release reported bad here), most
// seeders first, the chosen one left out.
export const fallbackSources = (streams = [], chosen = null, n = 3) =>
  (streams || [])
    .filter((x) => x && x !== chosen && !(chosen && x.infoHash === chosen.infoHash && x.fileIdx === chosen.fileIdx))
    .filter((x) => !x.cam && !x.prerelease && !x.dubbed && !x.badHere && x.seeders > 0)
    .sort((a, b) => (b.seeders || 0) - (a.seeders || 0))
    .slice(0, n);

// A jit playlist for a NATIVE player that begins at `at` seconds: ?start= makes the playlist
// answer EXT-X-START, so the phone begins there. `until`: a few minutes from now, so an address
// handed on later no longer carries it.
const NATIVE_START_FOR_S = 5 * 60;
export const nativeStartUrl = (url, at, nowMs = Date.now()) => {
  if (!(at > 0.5) || typeof url !== "string" || !/\/jit\/index\.m3u8(\?|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}start=${Math.floor(at)}&until=${Math.floor(nowMs / 1000) + NATIVE_START_FOR_S}`;
};
