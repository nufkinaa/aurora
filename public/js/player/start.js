// How a title starts on this device: what the browser can play, which way in is taken (the file
// itself, its own picture as a stream, an encode), and everything that can be asked for before
// the player needs it.
//
// The start, ahead of time: the master playlist, hls.js and the rendition's playlist are asked
// together, as soon as the title is known, and kept for when the player and hls.js want them.
// One after the other they cost six round trips before the first frame.
import { api } from "../api.js";
import { linkAhead } from "../airplay.js";
import { state, progressFor, titleProgressFor } from "../state.js";
import { playCap, measured, dataMode } from "../net.js";
import { sameAudio } from "../lang.js";
import { sndParam, surroundOk } from "../sound.js";
import { masterVariants as variantsOf, startRung, segmentAt, easyStart, streamSaves, STREAM_WORTH_SEC, fileNeedsBuffer, rungNeeds } from "../playstart.js";
import { ls } from "../store.js";
import { absUrl, loadHlsScript, preflight, progressiveOn } from "./hls.js";
import { profilePick } from "./picks.js";

// What this device can play. Prefetch's warm-up and the player decide from this ONE set of
// rules.
const MIME = {
  // Good codecs need their full strings too: a bare "aac" gets "" from canPlayType and playable
  // sound would be converted for nothing.
  audio: {
    ac3: "ac-3", eac3: "ec-3", dts: "dtsc", truehd: "mlpa",
    aac: "mp4a.40.2", mp3: "mp4a.6B", opus: "opus", flac: "flac", vorbis: "vorbis",
  },
  video: {
    h264: "avc1.640029",
    hevc: "hvc1.1.6.L123.B0",
    av1: "av01.0.08M.08",
    vp9: "vp09.00.40.08",
    vp8: "vp8",
    mpeg4: "mp4v.20.9",
  },
  // The CONTAINER matters as much as the codec: an iPhone hardware-decodes
  // HEVC but can't demux MKV at all.
  container: {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    mkv: "video/x-matroska",
    webm: "video/webm",
    avi: "video/x-msvideo",
  },
};
// The server's own decision for this browser (src/media/playpath.js), when the item was read
// after avcaps.js reported what the browser plays. Without it the two rules below ask the
// browser.
const serverPlay = (item) => (item && item.play && /^(direct|remux|transcode)$/.test(item.play.mode) ? item.play : null);
// A copy the server made overnight that this browser plays as it is (src/media/overnight.js),
// where the title's own file would be converted live. It holds one audio track, so only when
// that is the one this start plays. Same rule: tv-native/src/avCaps.ts preparedFor.
export const preparedFor = (item, audioIdx = 0) => {
  const p = item && !item._offline && !item._local && !item._isTorrent ? item.prepared : null;
  if (!p || typeof p.url !== "string" || !/^\/stream\/prepared\/[^/?]+\?k=(copy|h264)$/.test(p.url)) return null;
  if (p.kind !== "copy" && p.kind !== "h264") return null;
  return (Number(p.audioIndex) || 0) === (Number(audioIdx) || 0) ? p : null;
};
// iPhone: HLS through Safari's NATIVE pipeline, never MSE (see startHls).
export const nativeHlsFor = (video) =>
  /iPhone|iPod/.test(navigator.userAgent) && !!video.canPlayType("application/vnd.apple.mpegurl");
// AC-3 / E-AC-3 / DTS audio is silent in most desktop browsers (fine on TVs).
export const audioRemuxFor = (item, video) => {
  const codec = item.audio && item.audio.codec;
  if (!codec || item.audio.compatible) return false;
  const sp = serverPlay(item);
  if (sp && sp.audio) return sp.audio === "convert"; // (the server's decision — see serverPlay)
  const mime = MIME.audio[codec] || codec;
  return !(
    video.canPlayType(`audio/mp4; codecs="${mime}"`) ||
    video.canPlayType(`video/mp4; codecs="${mime}"`) ||
    // opus/vorbis are webm-family answers in Blink; mkv rides the same demuxer
    video.canPlayType(`audio/webm; codecs="${mime}"`)
  );
};
// HEVC/AV1/10-bit video decodes fine on TVs but not on most phones/desktops.
export const videoTranscodeFor = (item, video) => {
  const v = item.video;
  if (!v || !v.codec || !item.transcodeBase) return false;
  // (the server's decision — see serverPlay: the picture plays as it is when
  // this browser decodes its codec AND profile, in the file's container)
  const sp = serverPlay(item);
  if (sp && typeof sp.decodes === "boolean" && typeof sp.container === "boolean") return !(sp.decodes && sp.container);
  if (v.dvProfile === 5) return true;
  // 10-bit H.264 (Hi10P) has no hardware decoding anywhere and canPlayType
  // can't see bit depth — always transcode it.
  if (v.codec === "h264" && (v.bitDepth || 8) > 8) return true;
  const mime = MIME.video[v.codec];
  if (!mime) return true; // mpeg2, vc1, wmv… nothing browsers decode
  // Ask about the file's actual container when we know it; otherwise fall
  // back to the generic containers.
  const containers = MIME.container[item.container]
    ? [MIME.container[item.container]]
    : ["video/mp4", "video/webm"];
  return !containers.some((c) => video.canPlayType(`${c}; codecs="${mime}"`));
};
// Can this device decode the codec once it is repackaged? 8-bit h264: always. HEVC: iOS says ""
// to hvc1 although every iPhone decodes it, so native-HLS devices count as yes. (Dolby Vision 5 in
// a copy is read as plain HEVC, in green and purple.)
export const copyableFor = (v, video, nativeHls) =>
  !!v &&
  v.dvProfile !== 5 &&
  ((v.codec === "h264" && (v.bitDepth || 8) <= 8) ||
    (v.codec === "hevc" && (nativeHls || !!video.canPlayType('video/mp4; codecs="hvc1.2.4.L123.B0"'))));

// The rendition playlists a master names (playstart.js), with their
// addresses made absolute against this page.
const masterVariants = (text, masterUrl) => variantsOf(text, absUrl(masterUrl));

// What this line carried the last time a film played here (kbit/s, hls.js's estimate), so the
// next start does not begin blind. net.js's measurement cannot be used: it times small bursts
// and reads far too high.
const LINE_KEY = "aurora-line-kbps";
const LINE_TTL_MS = 14 * 24 * 3600 * 1000;
export const lineKbps = () => {
  const j = ls.json(LINE_KEY);
  return j && j.kbps > 0 && Date.now() - j.at < LINE_TTL_MS ? j.kbps : 0;
};
export const rememberLine = (kbps) => {
  if (!(kbps > 0) || !Number.isFinite(kbps)) return;
  // (a segment read back from the browser's own cache "arrives" at gigabits)
  ls.setJson(LINE_KEY, { kbps: Math.round(Math.min(kbps, 500000)), at: Date.now() });
};
// Four seconds early: you come back mid-sentence otherwise, and the last thing you saw is the
// first thing you see. Left more than a day ago, twenty: a scene to find the way in.
export const stepBack = (row, now = Date.now()) =>
  Math.max(0, Math.floor(row.position) - (row.updatedAt && now - row.updatedAt > 24 * 3600 * 1000 ? 20 : 4));
// Where a title picks up: this exact file first, else the title's shared
// history (the same episode watched from another source resumes where it
// stopped). 0 = from the top.
export const resumePoint = (item, restart = false) => {
  const p = progressFor(item.id) || titleProgressFor(item);
  return !restart && p && !p.finished && p.position > 10 && (!item.duration || p.position < item.duration - 20)
    ? stepBack(p)
    : 0;
};

// The track a title starts on: the one the server marked `original`, unless this viewer chose a
// dub last time (the language follows the profile), never the makers talking over it. And of that
// language the one with the film's channels, where this device has the speakers (playpath.js `best`).
export const startAudioIdx = (item) => {
  const tracks = (item && item.audioTracks) || [];
  const orig = tracks.find((t) => t.original && !t.side) || tracks.find((t) => !t.side);
  const liked = profilePick("audioLang");
  const mine = liked ? tracks.find((t) => !t.side && sameAudio(t.language, liked)) : null;
  const pick = mine || orig;
  const at = pick ? (pick.index != null ? pick.index : tracks.indexOf(pick)) : 0;
  const said = item && item.play && surroundOk() ? (item.play.tracks || []).find((t) => t.index === at) : null;
  const oi = said && said.best != null ? said.best : at;
  return oi > 0 ? oi : 0;
};

// The URL of a title's jit stream — the master playlist of its quality
// ladder, or the single playlist. ONE place: the player (tryJitSwitch) and
// the early asks (prestart) must name the same thing or nothing is shared.
export const jitUrlFor = (item, { isTorrent = false, nativeHls = false, isHevc = false, top = "copy", useLadder = false, audioIdx = 0 } = {}) => {
  const base = isTorrent ? item.transcodeBase : `/stream/transcode/${item.id}`;
  const q = [
    nativeHls && "seg=fmp4",
    nativeHls && isHevc && top === "copy" && "vtag=hvc1",
    useLadder && top === "h264" && "top=h264",
    useLadder && audioIdx > 0 && `a=${audioIdx}`,
    // the film's own channels where this browser plays them (sound.js; the
    // single playlist carries the first track)
    !isTorrent && sndParam(item, useLadder ? audioIdx : 0, lineKbps()),
  ].filter(Boolean).join("&");
  return `${base}/jit/${useLadder ? "master" : "index"}.m3u8${q ? `?${q}` : ""}`;
};
// An iPhone's encode: the whole film's playlist, at a height or the full picture (begin.js
// wholeAt). One place, for the same reason.
export const wholeUrlFor = (item, { capH = 0, audioIdx = 0 } = {}) =>
  `/stream/transcode/${item.id}/jit/index.m3u8?v=h264${capH ? `-${capH}` : ""}&seg=fmp4${audioIdx > 0 ? `&a=${audioIdx}` : ""}${sndParam(item, audioIdx, lineKbps()) ? "&snd=mc" : ""}`;
// The height a slow line opens a library film at, 0 for the film as it is. A line that carries
// the file comfortably is never capped, however it was classed. (Data saver is a choice about
// data, not about speed: it caps regardless.)
export const slowHeight = (item) => {
  const fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : null;
  const kbps = measured().kbps;
  const carried = fileKbps != null && kbps != null && kbps >= fileKbps * 1.3;
  return dataMode() === "saver" || !carried ? playCap() : 0;
};
// Can this browser move between an HEVC level and an H.264 one in one
// stream? (MediaSource with changeType — hls.js uses it for exactly this.)
export const ladderMixedOk = () => {
  try {
    const MS = window.ManagedMediaSource || window.MediaSource;
    const SB = window.ManagedSourceBuffer || window.SourceBuffer;
    return !!(MS && SB && SB.prototype && typeof SB.prototype.changeType === "function");
  } catch {
    return false;
  }
};

// An MP4 played as the file shows nothing until its whole index (moov, 2-9 MB) is here. When
// the line is known to be slow and a stream would save more than 1.5 s (playstart.js
// streamSaves), the film opens as the jit stream instead: same picture, copied.
export const streamBeatsFile = (item, nativeHls) => {
  if (!item || !item.index || !item.transcodeBase || !item.id) return false;
  // (H.264 only: the one codec every browser's stream pipeline takes as surely as its file pipeline)
  if (!item.video || item.video.codec !== "h264" || (item.video.bitDepth || 8) > 8) return false;
  const fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : 0;
  return streamSaves({ indexBytes: item.index.bytes, kbps: lineKbps(), fileKbps, progressive: !nativeHls && progressiveOn() }) > STREAM_WORTH_SEC;
};

// A file played as itself has only a few seconds ahead in Chrome, so a busy stretch stops the
// picture on a line not known to be fast. Then the film opens as its jit stream (same picture,
// ~100 s ahead, nothing encoded unless it has to step down). Off with
// localStorage["aurora-ladder-first"] = "0".
const copyFirstOn = () => ls.get("aurora-ladder-first") !== "0";
export const copyBeatsFile = (item, nativeHls) => {
  if (nativeHls || !copyFirstOn()) return false;
  if (!item || !item.transcodeBase || !item.id || item._offline) return false;
  if (!item.video || !["h264", "hevc"].includes(item.video.codec)) return false;
  const fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : 0;
  return fileNeedsBuffer({ fileKbps, kbps: lineKbps() });
};

// What a rung of a two-codec ladder asks of the line: its average once the buffer is deep, its
// busiest segment x1.4 otherwise (playstart.js rungNeeds). Peak only kept fast enough lines on
// a 720p encode for good. Off with localStorage["aurora-ladder-avg"] = "0".
export const ladderAvgOn = () => ls.get("aurora-ladder-avg") !== "0";
export const rungNeedsOf = (level, ahead, est = 0) =>
  rungNeeds({
    peak: (level && level.bitrate) || 0,
    avg: ladderAvgOn() ? (level && level.averageBitrate) || 0 : 0,
    ahead,
    est,
    segSec: (level && level.details && level.details.targetduration) || 10,
  });

// How a library title will most likely start on this device, by the player's own rules:
//   { kind: "direct" }               the file itself
//   { kind: "jit", url, ladder }     the full-timeline stream
//   { kind: "offset", url }          the h264 offset job (no ladder)
let probeEl = null;
export const startPlan = (item) => {
  if (!item || item._isTorrent || item.magnet || String(item.id || "").startsWith("torrent|") || item._offline) return null;
  if (!item.transcodeBase || !item.id) return null;
  // made overnight: the file itself, nothing to warm on the server
  if (preparedFor(item, startAudioIdx(item))) return { kind: "direct", prepared: true };
  const video = probeEl || (probeEl = document.createElement("video"));
  const nativeHls = nativeHlsFor(video);
  const needV = videoTranscodeFor(item, video);
  const needA = audioRemuxFor(item, video);
  const copyable = copyableFor(item.video || {}, video, nativeHls);
  const isHevc = !!(item.video && item.video.codec === "hevc") || item.videoCodecHint === "hevc";
  const hevcMkv = !nativeHls && isHevc && /mkv|matroska/i.test(item.container || "") && copyable;
  const audioIdx = startAudioIdx(item);
  const ladderNative = ls.get("aurora-ladder-native") === "1";
  const undecodable = needV && !copyable;
  const top = undecodable ? "h264" : "copy";
  let useLadder = !nativeHls || ladderNative;
  if (useLadder && nativeHls && (top !== "copy" || isHevc || dataMode() === "full")) useLadder = false;
  if (useLadder && top === "copy" && isHevc && !ladderMixedOk()) useLadder = false;
  // (as begin.js decides it: a lighter picture for a slow line, or one this phone cannot decode)
  const capH = nativeHls && !ladderNative ? slowHeight(item) : 0;
  const lighter = capH > 0 && !(item.height > 0 && item.height <= capH);
  if (nativeHls && !ladderNative && (lighter || undecodable)) return { kind: "jit", ladder: false, url: wholeUrlFor(item, { capH: lighter ? capH : 0, audioIdx }), nativeHls };
  if (!(hevcMkv || needV || needA)) {
    // the file itself — unless its index is the wait (streamBeatsFile)
    if (audioIdx === 0 && streamBeatsFile(item, nativeHls)) {
      return { kind: "jit", ladder: false, url: jitUrlFor(item, { nativeHls, isHevc, top: "copy", useLadder: false }), nativeHls };
    }
    // …or a line not known to carry the film's busy stretches (copyBeatsFile):
    // the same stream, its own picture only
    if (audioIdx === 0 && copyBeatsFile(item, nativeHls)) {
      return { kind: "jit", ladder: false, url: jitUrlFor(item, { nativeHls, isHevc, top: "copy", useLadder: false }), nativeHls };
    }
    return { kind: "direct" };
  }
  if (!useLadder) {
    if (undecodable) return { kind: "offset", url: `${item.transcodeBase}/0/index.m3u8?v=h264` };
    if (audioIdx > 0) return null; // the single playlist carries the first track only
  }
  return { kind: "jit", ladder: useLadder, url: jitUrlFor(item, { nativeHls, isHevc, top, useLadder, audioIdx }), nativeHls };
};
// The rendition a ladder's player will begin on, out of a master's variants:
// the one a slow line was capped to (`capH`), else by what the line carried
// last time (startRung).
const startVariant = (variants, capH = 0) => {
  if (!variants.length) return null;
  const capped = capH ? variants.find((v) => v.v === `h264-${capH}`) : null;
  return capped || variants[Math.max(0, startRung(variants, lineKbps()))];
};

// Asks now for what the start will need. `low`: only a hint (pointer over Play), behind
// everything the screen itself waits for. Never for torrents: that would join a swarm. -> the
// URL asked, or null.
const warmed = new Map(); // segment warm-ups asked: url -> when
// `restart`: the viewer asked to begin from the top (no resume point).
// `soft`: the title's page was opened, no more — nothing that takes one of
// the server's two encoders for certain is started on that alone.
export const prestart = (item, { low = false, restart = false, soft = false } = {}) => {
  try {
    const plan = startPlan(item);
    if (!plan || plan.kind === "direct") return null;
    if (plan.kind === "offset") {
      // the offset job itself is the wait: starting it is the whole warm-up
      // (a full encode, held for minutes: only when Play is being reached for)
      if (low && !soft) fetch(plan.url, { cache: "no-store", priority: "low" }).catch(() => {});
      return plan.url;
    }
    // (an iPhone's conversion is an encode for certain too)
    if (soft && /[?&]v=h264/.test(plan.url)) return null;
    if (!plan.nativeHls) loadHlsScript().catch(() => {});
    // The first playlist request carries the start hint (where the film begins, which rung):
    // the server starts making that segment while the playlists travel (routes/stream.js
    // warmStart).
    const at = resumePoint(item, restart);
    const cap = slowHeight(item);
    const kbps = lineKbps();
    const hint = `at=${at}${kbps ? `; kbps=${kbps}` : ""}${cap ? `; v=h264-${cap}` : ""}`;
    const master = preflight(plan.url, { low, hint });
    // …and the playlist of the rendition it will start on, as soon as the
    // master has named it (an iPhone's own player asks for itself)
    if (plan.ladder && !plan.nativeHls) {
      master.then((r) => {
        if (!r.ok) return;
        const v = startVariant(masterVariants(r.text, plan.url), cap);
        if (!v) return;
        // ...and once that playlist names the first segment, the server is told to make it
        // (&warm=1, nothing comes back; bounded by jit.warmSegment).
        preflight(v.uri, { low }).then((pl) => {
          if (!pl.ok) return;
          const seg = segmentAt(pl.text, easyStart(r.text, at));
          if (!seg) return;
          const u = new URL(seg, v.uri);
          u.searchParams.set("warm", "1");
          // (once: the hint on Play and the player's own opening both come through here)
          if (Date.now() - (warmed.get(u.href) || 0) < 10000) return;
          if (warmed.size > 40) warmed.clear();
          warmed.set(u.href, Date.now());
          fetch(u.href, { cache: "no-store", ...(low ? { priority: "low" } : {}) }).catch(() => {});
        });
      });
    }
    return plan.url;
  } catch {
    return null;
  }
};
// The Play button's warm-up (prefetch.js): the same asks, quietly.
export const warmPlayback = (item, { soft = false } = {}) => {
  nearLink(item);
  return prestart(item, { low: true, soft });
};
// The AirPlay link a film may start on (js/airplay.js).
const me = () => (state.profile && state.profile.id) || "";
export const askLink = (path) => api.airplayLink(path, me());
export const nearLink = (item) => linkAhead(item, askLink, me());
