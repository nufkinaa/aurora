// Full-screen player with Apple TV-style controls: auto-hiding UI, scrubber,
// ±10s, subtitle + speed menus, Up Next auto-advance, server-side resume.
import { el, icons, fmtClock, toast, formatRow, escapeHtml } from "../ui.js";
import { api, forgetWarm } from "../api.js";
import { state, progressFor, titleProgressFor, refreshProgress, progressAge, readyDownloads, setPersonPref, viewer } from "../state.js";
import { navigate, cameFrom, navStartedAt } from "../router.js";
import { startupOf, stepsText, serverSide, firstMedia, SLOW_START_MS } from "../startline.js";
import { pushScope, popScope } from "../focus.js";
import { reportActivity, onMessage } from "../ws.js";
import { createWatchClock } from "../watchclock.js";
import { party, createParty, joinParty, leaveParty, sendPartyState, setPartyItem, onPartyState, onPartyUpdate, onPartyEnded, onPartyItem, onPartyReact, serverNow, sendPartyBuffering, sendPartyReaction, partyInviteUrl, REACTIONS } from "../party.js";
import { SYNC, targetOf, startsIn, decide, landTolerance, aheadOf, readyToGo, waitingWords } from "../partySync.js";
import { showReportSheet, setPlayingContext } from "../report.js";
import { openReplaceSheet, canOfferReplace, COPY_PROBLEM, GET_ANOTHER } from "../replaceCopy.js";
import * as offline from "../offline.js";
import { saveButton } from "../offlineButtons.js"; // "Save to this device" in the settings menu
import { mark as deviceMark } from "../offlineUi.js"; // (the one mark of "on this device")
import { localItem, localNext, localPosition, saveLocalPosition, sniffLocal } from "../localplay.js";
import { failureSentence } from "../localsubs.js";
import { track } from "../usage.js";
import { uiHit, reportError, playMounted, playFirstFrame, playGone } from "../telemetry.js"; // [analytics]
import { trail, playerWaiting } from "../trail.js"; // [report trail] the player's steps and state, for a report
import { trailPath } from "../trail-core.js";
import { playCap, capFor, netTier, measured, probe, dataMode, slowNoteDue, slowNoteShown, slowNoteDismissed } from "../net.js";
import { followVideo } from "../glassTone.js";
import { normPick, pickOf, bestTrackIndex, audioPick, sameAudio, langOf } from "../lang.js";
import { savedDelay, saveDelay } from "../subdelay.js";
import { createAirplay } from "../airplay.js";
import { sndParam } from "../sound.js";
import { registerPlayerTarget, takeRemoteStart, playerChanged, onDevices, getDevices, chooseDevice, playOn, ICONS as REMOTE_ICONS } from "../remote.js"; // [phone-remote]
import { masterVariants as variantsOf, startRung, startStepDown, startStepUp, segmentAt, streamSaves, STREAM_WORTH_SEC, START_HEADROOM, decodeStalled, lineTimeOnly, deadSource, nativeStartUrl, fileNeedsBuffer, FILM_PEAK_RATIO, rungNeeds, seekHold } from "../playstart.js";
// [player-options] night mode, dialogue boost, the look of subtitles (2026-10-19)
import { readStyle, nextChoice, styleLabel, cueCss, cueShadow, cueBackdrop, CUE_VW, CUE_MIN_PX, RAISED_PCT, SUB_STYLE_KEYS, SUB_STYLE_NAMES, SUB_COLORS } from "../subStyle.js";
import { audioFxFor, AUDIO_FX_KEYS, AUDIO_FX_NAMES, AUDIO_FX_NOTES } from "../audiofx.js";
import { recommendButton, canRecommend } from "../recommend.js";
import { entryAction } from "../franchise.js";
import { readScrubIndex, thumbCss, thumbLeft } from "../scrubPreview.js";
import { ls, sess, playerPrefs } from "../store.js";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

// What an audio track is called in the menu: its language in words (the
// ISO code ffprobe reports), its title when the release named it ("Director's
// commentary"), else "Track N".
const AUDIO_LANG_NAMES = {
  eng: "English", en: "English", heb: "Hebrew", he: "Hebrew", iw: "Hebrew", rus: "Russian", ru: "Russian",
  ukr: "Ukrainian", uk: "Ukrainian", fra: "French", fre: "French", fr: "French", deu: "German", ger: "German", de: "German",
  spa: "Spanish", es: "Spanish", ita: "Italian", it: "Italian", por: "Portuguese", pt: "Portuguese",
  jpn: "Japanese", ja: "Japanese", kor: "Korean", ko: "Korean", zho: "Chinese", chi: "Chinese", zh: "Chinese",
  ara: "Arabic", ar: "Arabic", tur: "Turkish", tr: "Turkish", pol: "Polish", pl: "Polish", hin: "Hindi", hi: "Hindi",
  nld: "Dutch", dut: "Dutch", nl: "Dutch", swe: "Swedish", sv: "Swedish", tam: "Tamil", tel: "Telugu",
};
// What this profile picked last in the player (sound language, subtitle track): kept on the
// profile, so the next title starts that way on every device.
const profilePick = (key) => {
  const p = (state.profile && state.profile.prefs) || {};
  return p[key] != null ? p[key] : playerPrefs.get(key, null);
};
const rememberPick = (key, value) => {
  playerPrefs.set(key, value);
  if (!state.profile) return;
  state.profile.prefs = { ...(state.profile.prefs || {}), [key]: value };
  api.updateProfile(state.profile.id, { prefs: { [key]: value } }).catch(() => {});
};

const menuTitle = (icon, text, gap) =>
  el("div", { class: "menu-title", style: gap ? { marginTop: "6px" } : null, html: `${icons[icon] || ""}<span>${text}</span>` });

const audioTrackName = (t, i) => {
  // the server names tracks now (src/media/subnames.js audioName — the same
  // name on the TV); the rules below are for an older server's answer
  if (t && t.label) return t.label;
  const code = String(t.language || "").toLowerCase();
  const lang = code && code !== "und" ? AUDIO_LANG_NAMES[code] || code.toUpperCase() : "";
  const title = t.title && !/^(stereo|surround|\d\.\d)$/i.test(t.title) ? t.title : "";
  if (lang && title && !new RegExp(lang, "i").test(title)) return `${lang} · ${title}`;
  return lang || title || `Track ${i + 1}`;
};

// Consecutive fast presses skip in bigger and bigger jumps, capped at 3m —
// a 5m top step overshot too easily on remotes that auto-repeat.
const SKIP_STEPS = [10, 10, 10, 30, 60, 60, 120, 180];
const SKIP_CHAIN_MS = 900;

// ---- [player-options] the look of subtitles: the PERSON's (subStyle.js) ----
// state.js lays the profile's choices into this browser's player settings
// (subSize … subPos); these read them back as one style.
const styleNow = () => {
  const o = {};
  for (const k of SUB_STYLE_KEYS) o[k] = playerPrefs.get(k, undefined);
  return readStyle(o);
};
// A share of the window's width per size (CUE_VW), and never smaller than
// CUE_MIN_PX: on a phone held upright 2.2vw is 8.6 px — unreadable (seen
// 2026-10-17 while fixing the cue position there).
const cueFontPx = () => {
  const k = styleNow().subSize;
  return Math.max((CUE_VW[k] * window.innerWidth) / 100, CUE_MIN_PX[k]);
};
// The style on a sample line (the subtitle menu's and Settings' live preview):
// the same colour, background, shadow and weight as the real cues; `px` the
// size to draw it at (null: the real size).
export const paintCuePreview = (node, style = styleNow(), px = null) => {
  const s = readStyle(style);
  const k = s.subSize;
  node.style.fontSize = px != null ? `${px}px` : `max(${CUE_VW[k]}vw, ${CUE_MIN_PX[k]}px)`;
  node.style.color = SUB_COLORS[s.subColor];
  node.style.background = cueBackdrop(s);
  node.style.textShadow = cueShadow(s);
  node.style.fontWeight = s.subWeight === "bold" ? "700" : "400";
  node.dataset.bg = s.subBg;
  node.dataset.pos = s.subPos;
};
// The preview's sample: an English line and a Hebrew one (each its own
// direction — the Hebrew must read right to left, as on a real cue).
export const cuePreview = (cls = "sub-preview") => {
  const cue = el("span", { class: "sub-preview-cue" },
    el("span", { dir: "auto" }, "This is how subtitles look"),
    el("br"),
    el("span", { dir: "auto", lang: "he" }, "כך נראות הכתוביות"));
  return { box: el("div", { class: cls, "aria-hidden": "true" }, cue), cue };
};

// "Still watching?": how many episodes in a row started by themselves, and which episode the
// run ended on (a title opened by hand must not inherit a stale run). In sessionStorage,
// because the player is rendered afresh for every episode.
const AUTO_RUN_KEY = "aurora-auto-run";
const STILL_WATCHING_AFTER = 3;
// The Next episode card's countdown (tv-native/src/playerRules.ts the same).
const UPNEXT_COUNTDOWN_SEC = 15;
const autoRun = {
  read: (id) => {
    const r = sess.json(AUTO_RUN_KEY);
    return r && String(r.to) === String(id) && r.n > 0 ? Math.floor(r.n) : 0;
  },
  write: (n, to) => {
    if (n > 0) sess.setJson(AUTO_RUN_KEY, { n, to: String(to), at: Date.now() });
    else sess.drop(AUTO_RUN_KEY);
  },
};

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
const preparedFor = (item, audioIdx = 0) => {
  const p = item && !item._offline && !item._local && !item._isTorrent ? item.prepared : null;
  if (!p || typeof p.url !== "string" || !/^\/stream\/prepared\/[^/?]+\?k=(copy|h264)$/.test(p.url)) return null;
  if (p.kind !== "copy" && p.kind !== "h264") return null;
  return (Number(p.audioIndex) || 0) === (Number(audioIdx) || 0) ? p : null;
};
// iPhone: HLS through Safari's NATIVE pipeline, never MSE (see startHls).
const nativeHlsFor = (video) =>
  /iPhone|iPod/.test(navigator.userAgent) && !!video.canPlayType("application/vnd.apple.mpegurl");
// AC-3 / E-AC-3 / DTS audio is silent in most desktop browsers (fine on TVs).
const audioRemuxFor = (item, video) => {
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
const videoTranscodeFor = (item, video) => {
  const v = item.video;
  if (!v || !v.codec || !item.transcodeBase) return false;
  // (the server's decision — see serverPlay: the picture plays as it is when
  // this browser decodes its codec AND profile, in the file's container)
  const sp = serverPlay(item);
  if (sp && typeof sp.decodes === "boolean" && typeof sp.container === "boolean") return !(sp.decodes && sp.container);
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
// to hvc1 although every iPhone decodes it, so native-HLS devices count as yes.
export const copyableFor = (v, video, nativeHls) =>
  !!v &&
  ((v.codec === "h264" && (v.bitDepth || 8) <= 8) ||
    (v.codec === "hevc" && (nativeHls || !!video.canPlayType('video/mp4; codecs="hvc1.2.4.L123.B0"'))));

// The start, ahead of time: the master playlist, hls.js and the rendition's playlist are asked
// together, as soon as the title is known, and kept for when the player and hls.js want them.
// One after the other they cost six round trips before the first frame.

// hls.js, once (two calls while it is on its way used to add two <script>s).
let hlsScript = null;
const loadHlsScript = () => {
  if (window.Hls) return Promise.resolve();
  if (!hlsScript) {
    hlsScript = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/js/vendor/hls.min.js";
      s.onload = resolve;
      s.onerror = () => { hlsScript = null; s.remove(); reject(new Error("hls.js did not load")); };
      document.head.append(s);
    });
  }
  return hlsScript;
};

// Playlists asked for ahead of their moment: absolute URL -> { at, p }, where
// p resolves to { ok, status, text }. An answer is used for PRE_TTL_MS and no
// longer — a master names the renditions the server could make THEN.
const PRE_TTL_MS = 30000;
const pre = new Map();
const absUrl = (u) => {
  try { return new URL(u, location.href).href; } catch { return u; }
};
// `fresh`: do not use a kept answer (the renditions may have changed). `hint`: the start hint
// for the server (X-Aurora-Start, see prestart).
const preflight = (url, { low = false, fresh = false, hint = null } = {}) => {
  const key = absUrl(url);
  const hit = pre.get(key);
  if (!fresh && hit && Date.now() - hit.at < PRE_TTL_MS) return hit.p;
  const p = fetch(url, { cache: "no-store", ...(low ? { priority: "low" } : {}), ...(hint ? { headers: { "X-Aurora-Start": hint } } : {}) })
    // (`retryAfter`: seconds — the server's "busy, ask again" on a 503)
    .then(async (r) => ({ ok: r.ok, status: r.status, text: r.ok ? await r.text() : "", retryAfter: r.ok ? 0 : parseFloat(r.headers.get("Retry-After")) || 0 }))
    .catch(() => ({ ok: false, status: 0, text: "", retryAfter: 0 }));
  if (pre.size > 40) pre.clear();
  pre.set(key, { at: Date.now(), p });
  // a refusal is never kept: the next ask goes to the server again
  p.then((r) => { if (!r.ok && pre.get(key) && pre.get(key).p === p) pre.delete(key); });
  return p;
};
// What was asked ahead for this URL, if it is still good (else null) — handed
// over ONCE: it is for the start it was asked for. A stream that is rebuilt
// later (a recovery, a retry) asks the server, whose answer may have changed.
const takePreflight = (url) => {
  const key = absUrl(url);
  const hit = pre.get(key);
  if (!hit) return null;
  pre.delete(key);
  return Date.now() - hit.at < PRE_TTL_MS ? hit.p : null;
};
// The rendition playlists a master names (playstart.js), with their
// addresses made absolute against this page.
const masterVariants = (text, masterUrl) => variantsOf(text, absUrl(masterUrl));

// Segments played as they arrive (hls.js "progressive"): our segments are 6-10 s long, and
// without it a slow line downloads a whole one before the first frame (8 s instead of 1.5 s at
// 3 Mbit/s). Off with localStorage["aurora-hls-progressive"] = "0".
const progressiveOn = () => {
  if (ls.get("aurora-hls-progressive") === "0") return false;
  try { return !!(self.fetch && self.AbortController && self.ReadableStream && self.Request); } catch { return false; }
};

// What this line carried the last time a film played here (kbit/s, hls.js's estimate), so the
// next start does not begin blind. net.js's measurement cannot be used: it times small bursts
// and reads far too high.
const LINE_KEY = "aurora-line-kbps";
const LINE_TTL_MS = 14 * 24 * 3600 * 1000;
export const lineKbps = () => {
  const j = ls.json(LINE_KEY);
  return j && j.kbps > 0 && Date.now() - j.at < LINE_TTL_MS ? j.kbps : 0;
};
const rememberLine = (kbps) => {
  if (!(kbps > 0) || !Number.isFinite(kbps)) return;
  // (a segment read back from the browser's own cache "arrives" at gigabits)
  ls.setJson(LINE_KEY, { kbps: Math.round(Math.min(kbps, 500000)), at: Date.now() });
};
// Where a title picks up: this exact file first, else the title's shared
// history (the same episode watched from another source resumes where it
// stopped). 0 = from the top.
const resumePoint = (item, restart = false) => {
  const p = progressFor(item.id) || titleProgressFor(item);
  return !restart && p && !p.finished && p.position > 10 && (!item.duration || p.position < item.duration - 20)
    // four seconds early: you come back mid-sentence otherwise, and the
    // last thing you saw is the first thing you see (2026-10-07)
    ? Math.max(0, Math.floor(p.position) - 4)
    : 0;
};
// Subtitle tracks are on the element WITHOUT their address (data-src) until one is switched on.
// hls.js flips every track to "hidden" on each (re)load, and a browser fetches a track with a
// src at once: for embedded tracks that is one read of the whole film each on the server.
// 
// The player fetches the text itself and gives the element a blob: URL: a showing track that is
// still loading freezes the picture for as long as it takes (HTML's rule).
const trackSrcOf = (trackEl) => (trackEl ? trackEl.getAttribute("data-src") || trackEl.getAttribute("src") || null : null);
const armTrackSrc = (trackEl, signal = null) => {
  if (!trackEl || trackEl.hasAttribute("src") || trackEl._arming) return false;
  const url = trackEl.getAttribute("data-src");
  if (!url) return false;
  if (/^(blob|data):/i.test(url) || typeof fetch !== "function" || typeof URL.createObjectURL !== "function") {
    trackEl.setAttribute("src", url);
    return true;
  }
  trackEl._arming = true;
  fetch(url, { credentials: "same-origin", ...(signal ? { signal } : {}) })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .then((text) => {
      if (!trackEl.isConnected) return;
      trackEl.setAttribute("src", URL.createObjectURL(new Blob([text], { type: "text/vtt" })));
    })
    // (could not be read: the browser's own way, as before — an error state
    // the player's empty-track repair knows how to retry)
    .catch(() => { if (!(signal && signal.aborted) && trackEl.isConnected && !trackEl.hasAttribute("src")) trackEl.setAttribute("src", url); })
    .finally(() => { trackEl._arming = false; });
  return true;
};

// The track a title starts on: the one the server marked `original`, unless
// this viewer chose a dub last time (the language follows the profile).
const startAudioIdx = (item) => {
  const tracks = (item && item.audioTracks) || [];
  const orig = tracks.find((t) => t.original);
  const liked = profilePick("audioLang");
  const mine = liked ? tracks.find((t) => sameAudio(t.language, liked)) : null;
  const pick = mine || orig;
  const oi = pick ? (pick.index != null ? pick.index : tracks.indexOf(pick)) : 0;
  return oi > 0 ? oi : 0;
};

// The URL of a title's jit stream — the master playlist of its quality
// ladder, or the single playlist. ONE place: the player (tryJitSwitch) and
// the early asks (prestart) must name the same thing or nothing is shared.
const jitUrlFor = (item, { isTorrent = false, nativeHls = false, isHevc = false, top = "copy", useLadder = false, audioIdx = 0 } = {}) => {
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
// Can this browser move between an HEVC level and an H.264 one in one
// stream? (MediaSource with changeType — hls.js uses it for exactly this.)
const ladderMixedOk = () => {
  try {
    const MS = window.ManagedMediaSource || window.MediaSource;
    const SB = window.ManagedSourceBuffer || window.SourceBuffer;
    return !!(MS && SB && SB.prototype && typeof SB.prototype.changeType === "function");
  } catch {
    return false;
  }
};

// hls.js's playlist loader, which first takes a playlist asked ahead (preflight). Only
// manifests and rendition playlists pass through here.
let PreLoader = null;
const preLoaderFor = (Hls) => {
  if (PreLoader) return PreLoader;
  const Base = Hls.DefaultConfig.loader;
  PreLoader = class extends Base {
    load(context, config, callbacks) {
      const ahead = context && context.url ? takePreflight(context.url) : null;
      if (!ahead) return super.load(context, config, callbacks);
      this.preGone = false;
      ahead.then((r) => {
        if (this.preGone) return;
        if (!r || !r.ok || !r.text) return super.load(context, config, callbacks);
        const now = performance.now();
        const stats = this.stats;
        stats.loading.start = stats.loading.first = stats.loading.end = now;
        stats.loaded = stats.total = r.text.length;
        callbacks.onSuccess({ url: context.url, data: r.text, code: 200 }, stats, context, null);
      });
    }
    abort() {
      this.preGone = true;
      super.abort();
    }
    destroy() {
      this.preGone = true;
      super.destroy();
    }
  };
  return PreLoader;
};

// A fragment loader that measures the line, not the server's work: the load's start moves up to
// its first byte (lineTimeOnly).
// 
// It also gives up a load that went silent (Wi-Fi changed, router restarted): such a connection
// never errors, and hls.js would wait 60 s and then take the line for slow. No bytes for
// LOAD_SILENT_BODY_MS, or none at all after LOAD_SILENT_NONE_MS, is a timeout: hls.js asks
// again, and the dead wait is kept out of its estimate.
const LOAD_SILENT_BODY_MS = 6000;
const LOAD_GONE_QUIET_MS = 2000; // (no bytes this long: hls.js's emergency switch stands aside — see PatientAbr)
const LOAD_SILENT_NONE_MS = 8000;
// an encoded rung's first byte waits on the encoder; asked again, the server carries on with
// the same segment
const LOAD_SILENT_NONE_ENC_MS = 15000;
const lineLoaders = new WeakMap();
const lineFirstLoader = (Base) => {
  if (lineLoaders.has(Base)) return lineLoaders.get(Base);
  const L = class extends Base {
    load(context, config, callbacks) {
      const shift = () => { try { lineTimeOnly(this.stats); } catch {} };
      const wrapped = { ...callbacks };
      let over = false; // given up as silent: whatever the base loader says later is not heard
      const quiet = (f) => (f ? (...a) => { if (!over) return f(...a); } : f);
      for (const k of ["onError", "onTimeout", "onAbort"]) if (callbacks && callbacks[k]) wrapped[k] = quiet((...a) => { stopWatch(); return callbacks[k](...a); });
      if (callbacks && callbacks.onProgress) wrapped.onProgress = quiet((...a) => { shift(); return callbacks.onProgress(...a); });
      if (callbacks && callbacks.onSuccess) wrapped.onSuccess = quiet((...a) => { stopWatch(); shift(); return callbacks.onSuccess(...a); });
      // the watch: only the film's own segments (an encoded rung's first byte is its encoder's business)
      let watch = null;
      const stopWatch = () => { if (watch) { clearInterval(watch); watch = null; } };
      const url = String((context && context.url) || "");
      const jit = /\/jit\//.test(url);
      const copy = jit && !/[?&]v=h264-/.test(url);
      // (an encoded rung's segment leaves the server whole once it is made, so a
      // silence inside its body is the line's too; its first byte may wait on
      // its encoder: LOAD_SILENT_NONE_ENC_MS)
      if (jit && callbacks && callbacks.onTimeout) {
        let seen = 0;
        let since = performance.now();
        watch = setInterval(() => {
          const st = this.stats;
          if (over || !st || st.aborted || (st.loading && st.loading.end)) return stopWatch();
          const now = performance.now();
          const got = st.loaded || 0;
          if (got !== seen) { seen = got; since = now; return; }
          if (now - since < (got > 0 ? LOAD_SILENT_BODY_MS : copy ? LOAD_SILENT_NONE_MS : LOAD_SILENT_NONE_ENC_MS)) return;
          over = true;
          stopWatch();
          try { this.abortInternal(); } catch {}
          // nothing learnt from a dead wait: no bytes, a first byte of a moment
          try { st.loaded = 0; st.loading.first = 0; st.loading.start = now - 50; } catch {}
          try { callbacks.onTimeout(st, context, null); } catch {}
        }, 1000);
      }
      return super.load(context, config, wrapped);
    }
  };
  lineLoaders.set(Base, L);
  return L;
};

// hls.js's emergency switch must not give up a fragment before its first byte: then it is
// waiting on the server making the segment, not on the line, and the lighter rung would only
// start a second encode.
const SEEK_SNAP_MAX_S = 8; // (the seek-snap prototype, off)
const SEEK_EDGE_S = 0.3; // (a seek this close to its segment's end: the next one — see seekSnapped)
// a file played as itself whose fetch went silent (see fileKick)
const FILE_SILENT_MS = 4000;
const FILE_KICK_EVERY_MS = 15000;
const FILE_KICK_HOLD_MS = 30000;
// Off unless localStorage["aurora-seek-hold"] = "1": no encoder and the film's own picture
// after a far seek, but the seek itself takes longer. Not decided yet.
const seekHoldOn = () => ls.get("aurora-seek-hold") === "1";
// the two-codec ladder held too: an experiment, OFF (aurora-seek-hold-mixed=1; playstart.js seekHold)
const seekHoldMixed = () => ls.get("aurora-seek-hold-mixed") === "1";
// the segment of level `li` that holds media time `t`: { dur, at } — its length and
// how far into it `t` is (0 / -1: not known)
const fragAt = (h, li, t) => {
  try {
    const frags = h.levels[li].details.fragments;
    const f = frags.find((x) => x.start <= t && x.start + x.duration > t) || frags[frags.length - 1];
    return f ? { dur: f.duration || 0, at: Math.max(0, t - f.start) } : { dur: 0, at: -1 };
  } catch { return { dur: 0, at: -1 }; }
};
const fragSecAt = (h, li, t) => fragAt(h, li, t).dur;
let PatientAbr = null;
const patientAbrFor = (Hls) => {
  if (PatientAbr) return PatientAbr;
  const Base = Hls.DefaultConfig && Hls.DefaultConfig.abrController;
  if (!Base) return null;
  PatientAbr = class extends Base {
    constructor(hls) {
      super(hls);
      const rule = this._abandonRulesCheck;
      if (typeof rule !== "function") return;
      this._abandonRulesCheck = (...a) => {
        const f = this.fragCurrent;
        const l = f && f.stats && f.stats.loading;
        if (l && !(l.first > 0)) return undefined; // nothing has come yet: the server is still making it
        // Bytes that STOPPED are an outage, not a slow line: the loader's own watch asks again.
        // Judged here it would switch to a lighter rung for nothing.
        try {
          const st = f.stats;
          const t = performance.now();
          if (st.__seen !== st.loaded) { st.__seen = st.loaded; st.__at = t; }
          else if (t - (st.__at || t) >= LOAD_GONE_QUIET_MS) return undefined;
        } catch {}
        // (the first byte has just come: the wait before it was the server's, so move the
        // load's start before judging)
        try { lineTimeOnly(f.stats); } catch {}
        return rule.apply(this, a);
      };
    }
    // a buffer emptied by a seek or an outage does not step down onto an encode when the line,
    // as measured, carries this rung (playstart.js seekHold)
    get nextAutoLevel() {
      const pick = super.nextAutoLevel;
      try {
        const h = this.hls;
        const m = h && h.media;
        if (!m || !h.levels || !seekHoldOn()) return pick;
        const cur = h.loadLevel;
        return seekHold({
          seeking: true,
          cur,
          pick,
          est: h.bandwidthEstimate || 0,
          cap: h.autoLevelCapping,
          fragSec: fragSecAt(h, cur, m.currentTime),
          mixed: seekHoldMixed(),
          // a seek's landing: how far into its segment the target is (a refill: no bound)
          offset: m.seeking ? fragAt(h, cur, m.currentTime).at : -1,
          levels: h.levels.map((l) => ({ avg: l.averageBitrate || 0, peak: l.bitrate || 0, encoded: /[?&]v=h264-/.test(String(l.uri || l.url || "")), codec: String(l.videoCodec || "").slice(0, 4) })),
        });
      } catch {
        return pick;
      }
    }
    set nextAutoLevel(v) {
      super.nextAutoLevel = v;
    }
  };
  return PatientAbr;
};

// An MP4 played as the file shows nothing until its whole index (moov, 2-9 MB) is here. When
// the line is known to be slow and a stream would save more than 1.5 s (playstart.js
// streamSaves), the film opens as the jit stream instead: same picture, copied.
const streamBeatsFile = (item, nativeHls) => {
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
const copyBeatsFile = (item, nativeHls) => {
  if (nativeHls || !copyFirstOn()) return false;
  if (!item || !item.transcodeBase || !item.id || item._offline) return false;
  if (!item.video || !["h264", "hevc"].includes(item.video.codec)) return false;
  const fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : 0;
  return fileNeedsBuffer({ fileKbps, kbps: lineKbps() });
};

// What a rung of a two-codec ladder asks of the line: its average once the buffer is deep, its
// busiest segment x1.4 otherwise (playstart.js rungNeeds). Peak only kept fast enough lines on
// a 720p encode for good. Off with localStorage["aurora-ladder-avg"] = "0".
const ladderAvgOn = () => ls.get("aurora-ladder-avg") !== "0";
const rungNeedsOf = (level, ahead, est = 0) =>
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
    if (!plan.nativeHls) loadHlsScript().catch(() => {});
    // The first playlist request carries the start hint (where the film begins, which rung):
    // the server starts making that segment while the playlists travel (routes/stream.js
    // warmStart).
    const at = resumePoint(item, restart);
    const cap = playCap();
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
          const seg = segmentAt(pl.text, at);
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
export const warmPlayback = (item, { soft = false } = {}) => prestart(item, { low: true, soft });

// Subtitle appearance is styled globally via ::cue
export const applyCueStyle = () => {
  let styleEl = document.getElementById("cue-style");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "cue-style";
    document.head.append(styleEl);
  }
  // [player-options] the person's style (subStyle.js cueCss): size, colour,
  // background (none / shadow / outline / a box at its opacity), weight
  const s = styleNow();
  styleEl.textContent = cueCss(s, `max(${CUE_VW[s.subSize]}vw, ${CUE_MIN_PX[s.subSize]}px)`);
};

// A start the server answers "busy, ask again" (503 + Retry-After): how many
// times it is asked again, and the longest one wait may be (see tryJitSwitch).
const BUSY_RETRIES = 3;
const BUSY_WAIT_MAX_S = 5;
let playerOrigin = null; // the page the current run of players was opened from
const PROGRESS_FRESH_MS = 30000; // see renderPlayer: progress read this recently is not read again

// How long the player waits before asking again about an episode whose
// intro the server is still working out (`pending`) — the TV's
// playerRules.ts AUTO_ASK_MS is the same list.
const AUTO_ASK_MS = [2000, 2000, 3000, 3000, 5000, 5000, 5000, 10000, 10000, 10000, 15000, 15000, 30000, 30000, 30000];

export const renderPlayer = async (root, { id }) => {
  // Where Back goes after the player. An episode that started from the one before it replaces
  // that player in the history and keeps its place.
  {
    const from = cameFrom();
    if (!(from && from.startsWith("#/play/"))) playerOrigin = from;
  }
  const enteredFrom = playerOrigin;
  // One player entry in the history however many episodes go by: Back from
  // the show page used to walk through every episode's player, each one
  // starting a stream and saving its place (QA, 2026-10-08).
  const goPlay = (hash) => {
    try {
      location.replace(hash);
    } catch {
      navigate(hash);
    }
  };
  const restart = location.hash.includes("restart=1");
  const itemId = id.split("?")[0];
  const entryHash = location.hash;
  // The start-up, step by step from the press (startline.js): when Play was
  // pressed (the navigation to this player), and each step as it happens.
  const startSteps = { open: performance.now() };
  // Subtitles wait for the picture: an embedded track's first fetch reads the whole film on the
  // server's disk, so it starts once the first frame is up and 15 s are buffered (or 3 s
  // later). See armSubs, firstFrame.
  const subsHeld = [];
  // (a subtitle still being fetched when the player goes is let go of: the
  // fetch held its track, and the track the player)
  const subsAbort = typeof AbortController === "function" ? new AbortController() : null;
  // (only what is still switched on by then: a track picked and left again meanwhile is not fetched)
  const releaseSubs = () => { while (subsHeld.length) { const t = subsHeld.shift(); if (t.track && t.track.mode !== "disabled") armTrackSrc(t, subsAbort && subsAbort.signal); } };
  const armSubs = (trackEl) => {
    if (!trackEl) return;
    if (startSteps.subsFree) return void armTrackSrc(trackEl, subsAbort && subsAbort.signal);
    if (!subsHeld.includes(trackEl)) subsHeld.push(trackEl);
  };
  const subsLater = () => {
    const t0s = performance.now();
    const check = () => {
      if (exited) return;
      let ahead = 0;
      try { for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime + 0.3 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime; } catch {}
      if (ahead >= 15 || performance.now() - t0s >= 3000) { startSteps.subsFree = true; return releaseSubs(); }
      startSteps.subsCheck = setTimeout(check, 500);
    };
    check();
  };
  // (a start that never shows a frame still gets its subtitles in the end)
  // (cleared when the player goes: a pending timer that holds the tracks held
  // the whole player in memory — test/ui/leaks.test.js)
  startSteps.subsTimer = setTimeout(() => { startSteps.subsFree = true; releaseSubs(); }, 20000);
  const pressAt = (() => { const n = navStartedAt(); return n > 0 && startSteps.open - n < 60000 ? n : startSteps.open; })();

  let item;
  // Offline mode (#/play/<id>?offline=1, from the Saved screen): the item
  // comes from this device's store and the bytes from the service worker's
  // media cache — no server involved, no probe, no transcode decisions.
  const offlineMode = location.hash.includes("offline=1");
  // A file from this device (?local=1, js/localplay.js): object URLs in this tab, nothing is
  // sent anywhere. It counts as `_offline` too, so the rules for a saved copy hold; `_local`
  // also hides what needs the server.
  const localMode = location.hash.includes("local=1");
  // [offline-look] No connection: the copy on this device plays in its place
  // (or one calm line says it is not here) — never a player opened on an
  // answer the worker kept, waiting for a server that is not there.
  if (!localMode && !offlineMode && (navigator.onLine === false || document.documentElement.classList.contains("net-off"))) {
    const rest = await import("../offlineRest.js").catch(() => null);
    if (rest && (await rest.away())) {
      if (location.hash !== entryHash) return;
      return rest.restPlay(itemId);
    }
  }
  // Torrent sources are handed over directly by the Discover page (no server
  // round-trip); fall back to the API for library items or a page refresh.
  if (localMode) {
    item = await localItem(itemId);
    if (location.hash !== entryHash) return;
    if (!item) {
      toast("That file is no longer open here — pick it again", "📂");
      return navigate("#/saved");
    }
  } else if (offlineMode) {
    let saved = await offline.getSaved(itemId).catch(() => null);
    // a kids profile plays only what it saved itself (offline.js listSavedFor)
    const who = viewer();
    if (saved && who && who.kids && saved.profileId !== who.id) saved = null;
    if (saved && saved.pending) saved = null; // its parts are still landing
    if (!saved) {
      toast("That title isn't saved on this device", deviceMark("none"));
      return navigate("#/saved");
    }
    item = {
      ...saved,
      videoUrl: `/offline/media/${saved.id}`,
      downloadUrl: null,
      hlsUrl: null,
      transcodeBase: null,
      video: null,
      audio: null,
      subtitles: (saved.subtitles || []).map((t) => ({ ...t })),
      _offline: true,
    };
  } else if (state.pendingItems[itemId]) {
    item = state.pendingItems[itemId];
    delete state.pendingItems[itemId];
  } else {
    try {
      item = await api.item(itemId);
    } catch (e) {
      // a kids profile refused it: say so in the server's words
      if (e && (e.kids || /kids profile|Children mode/i.test(e.message || ""))) toast(e.message, "🧸");
      else {
        // [offline-look] Aurora is out of reach: the copy on this device plays
        // in its place; with none, one calm line and back where you were
        const rest = await import("../offlineRest.js").catch(() => null);
        if (rest && rest.unreachable(e)) return rest.restPlay(itemId);
      }
      return navigate("#/");
    }
  }
  // Its file is on a storage drive that is not answering (lib/drives): the
  // server's sentence at once, and back — never a spinner that waits for a
  // drive that does not answer.
  if (item && item.unavailable && item.unavailable.message) {
    toast(item.unavailable.message, "⚠️");
    return history.length > 1 ? history.back() : navigate("#/");
  }
  startSteps.item = performance.now();
  // Detect torrent playback
  const isTorrent =
    item._isTorrent || item.magnet || item.id?.startsWith("torrent|");

  // A stream item for something we now own plays the file instead: the last check for every way
  // a torrent id can still get here (Continue Watching, a deep link), before anything touches
  // the swarm. Not for a source picked by hand (`_chosen`). location.replace, so Back does not
  // bounce here.
  const ownedP =
    isTorrent && !item._chosen && (item.imdbId || item.title)
      ? api
          .libraryFor({
            imdbId: item.imdbId,
            type: item.season != null && item.episode != null ? "series" : item.type,
            title: item.title,
            year: item.year,
            season: item.season,
            episode: item.episode,
          })
          .catch(() => null)
      : Promise.resolve(null);
  // The stream's first asks go out NOW, beside the progress read — they do
  // not depend on it (see prestart).
  if (!isTorrent && !offlineMode && !localMode) prestart(item, { restart });
  // The title page read the profile's progress moments ago: that successful read counts as this
  // start's (state.js progressAge). Anything older is read again.
  const historyFresh = progressAge() < PROGRESS_FRESH_MS;
  const [owned, historyRead0] = await Promise.all([ownedP, historyFresh || localMode ? true : refreshProgress()]);
  startSteps.history = performance.now();
  if (location.hash !== entryHash) return;
  // A file from this device resumes where it was left ON this device (by
  // its name and size — localplay.js); nothing about it is on the server.
  if (localMode) {
    const p = localPosition(item.localKey);
    if (p) state.progress[item.id] = { position: p.position, duration: p.duration, finished: !!p.finished, updatedAt: p.at };
    else delete state.progress[item.id];
  }
  // The save loop WRITES over the saved position, so it must have been read first: a failed
  // read would start at 0:00 and then replace the real resume point. Try once more after a
  // second; if the history still cannot be read, save nothing in this playback and say so. A
  // saved copy is the exception: its progress is kept on the device (offline.js).
  const historyKnown = () => !!state.profile && state.historyOf === state.profile.id;
  let progressReadFailed = false;
  if (state.profile && !item._offline && !historyRead0 && !historyKnown()) {
    await new Promise((r) => setTimeout(r, 1000));
    if (location.hash !== entryHash) return;
    await refreshProgress();
    if (location.hash !== entryHash) return;
    progressReadFailed = !historyKnown();
    if (progressReadFailed) toast("Couldn't read your watch history — resume and progress saving are off", "⚠️");
  }
  if (owned && owned.id) {
    location.replace(`#/play/${owned.id}${restart ? "?restart=1" : ""}`);
    return;
  }
  // A stream item on a server with "torrents": false (a Continue Watching
  // card from before the switch, a deep link): say so and go back, rather
  // than open a player whose every request the server will refuse.
  if (isTorrent && state.torrents === false) {
    toast("Streaming from sources is switched off on this server", "🚫");
    if (history.length > 1) return history.back();
    return navigate("#/");
  }

  // Torrents: ask what the file's first bytes say (streamprobe.js), release tags are a guess. A
  // cold swarm misses this window; the late subscription below corrects the path then.
  let probeP = null;
  let probeResult = null;
  if (item.infoHash) {
    const probeIdx = parseInt(String(item.id || "").split("|")[2], 10) || 0;
    probeP =
      item._probePromise ||
      fetch(`/api/torrents/probe/${item.infoHash}/${probeIdx}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    const first = await Promise.race([
      probeP,
      new Promise((r) => setTimeout(() => r("__timeout"), 1500)),
    ]);
    if (first && first !== "__timeout") {
      probeResult = first;
      probeP = null; // consumed pre-play; no late correction needed
    }
    startSteps.probe = performance.now();
  }

  // The viewer may have left during the awaits above: an overlay built now would sit on top of
  // the next screen and leak every listener.
  if (location.hash !== entryHash) return;

  // Playing a file you asked the server to download is "opening" it: the
  // nav's "✓ ready" nudge for that job goes away, on every device of yours.
  if (state.profile && !isTorrent) {
    for (const job of readyDownloads()) {
      if (job.libraryId === item.id) api.downloadSeen(job.id, state.profile.id).catch(() => {});
    }
  }

  const isEpisode = !!item.showId;
  // an episode among the files from this device (js/localplay.js): no show
  // on the server, but a show, a season and an episode all the same — its
  // title, Up next and the Next episode button go to the next file of it
  const localEpisode = !!item._localEpisode;
  const title = isEpisode || localEpisode ? item.showTitle : item.title;
  const subtitleText = isEpisode
    ? `S${item.season} E${item.episode} · ${item.title}`
    : localEpisode
      ? `${item.epCode} · ${item.title}`
      : item.year || "";

  // Path switches and far-seek outcomes go to the server's per-torrent record (perf-mark).
  // Torrents only.
  const reportMark = (name, extra) => {
    if (!isTorrent || !item.infoHash) return;
    try {
      fetch(`/api/torrents/perf-mark/${item.infoHash}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, ms: 0, ...extra }),
      }).catch(() => {});
    } catch {}
  };

  // Start-up forensics for library files (torrents have perf-mark): every
  // step from mount to first frame, with the milliseconds, in the server log
  // under [play] — so "it takes too long" comes with the step that took it.
  const t0 = performance.now();
  const playMarks = [];
  // (`at`: the moment it happened, when that is not now — a frame's own stamp)
  startSteps.mount = t0;
  const mark = (name, extra = {}, at = null) => {
    const ms = Math.round((at == null ? performance.now() : at) - t0);
    if ((name === "path" || name === "decision") && startSteps.decide == null) startSteps.decide = at == null ? performance.now() : at;
    playMarks.push({ name, ms, ...extra });
    trail("play", { e: "mark", mk: name, path: extra.path, why: extra.why, v: extra.v, to: extra.to, stage: extra.stage, did: extra.did, details: extra.details, from: extra.from, at: extra.at }); // [report trail]
    if (isTorrent || item._offline) return;
    try {
      fetch(`/api/play-mark/${encodeURIComponent(item.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, ms, ...extra }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  };
  mark("mount", { container: item.container || null, video: item.video && item.video.codec, audio: item.audio && item.audio.codec });
  playMounted(); // [analytics] a play is starting: nothing is sent until its first frame
  // (a file from this device: its name stays here — not in a report either)
  let startup = null; // this play's start-up, once its first frame is in (startline.js)
  if (!item._local) setPlayingContext({ id: item.id, title: isEpisode ? `${item.showTitle} S${item.season}E${item.episode}` : item.title, marks: () => playMarks.slice(), startup: () => startup, state: () => playerState() });

  // ---------- element tree ----------
  const video = el("video", {
    autoplay: true,
    preload: "auto",
    playsinline: true,
    // lets Safari hand the film to an Apple TV / AirPlay speaker (see airBtn)
    "x-webkit-airplay": "allow",
  });

  // Sound the browser cannot decode (AC-3, E-AC-3, DTS) plays through the server's remux: video
  // copied, audio to AAC.
  const audioNeedsRemux = () => audioRemuxFor(item, video);

  // HEVC, AV1 and 10-bit video: each device decides by canPlayType and takes the transcode when
  // it cannot decode the file.

  // The container counts as much as the codec: an iPhone decodes HEVC but cannot open an MKV.
  // Asking about the real container starts on the right path at once.
  const videoNeedsTranscode = () => videoTranscodeFor(item, video);

  // iPhone: Safari's native HLS, never hls.js. Hls.isSupported() is true there since iOS 17.1,
  // but webkitEnterFullscreen (the only fullscreen an iPhone has) breaks on MSE elements.
  // iPhone only: desktop Safari keeps hls.js.
  const nativeHlsOnly = nativeHlsFor(video);

  // Can this device decode the codec once repackaged? Then a cheap copy does it and no h264
  // encode is needed.
  const codecCopyable = (v) => copyableFor(v, video, nativeHlsOnly);

  let hls = null;
  // AirPlay (js/airplay.js), made with the controls below. While the film plays on a TV,
  // nothing here may put another stream on the element: every (re)start asks onAir() first; the
  // controller puts the local stream back (airBack).
  let air = null;
  const onAir = () => !!air && air.active();
  // The address a local stream goes on the element at: its AirPlay twin where iOS may hand the
  // address to a TV (js/airplay.js, "THE IPHONE"), else itself.
  const airSrc = (u) => {
    try { return (air && air.twin(u)) || u; } catch { return u; }
  };
  // Set while the element is re-pointed at the same stream (the twin, a
  // retry): the timeline that comes back is the one it had, so the
  // loadedmetadata handler below must not apply the saved resume point.
  let quietLoad = false;
  // Rebuilds after a FATAL hls.js error, counted per burst: four quick tries, then a message; a
  // failure more than a window later starts a new count, so an outage that ends is picked up.
  const HLS_MAX_RECOVERIES = 4;
  const HLS_RECOVERY_WINDOW_MS = 30000;
  let hlsRecoveries = 0;
  let lastRecoveryAt = 0;
  // (hls.js's own mend of a media error: at most this often — see mseAgain)
  const MEDIA_MEND_EVERY_MS = 20000;
  let lastMediaMendAt = 0;
  // (assigned further down, with the stall watcher's state it reads; a media
  // error before that is mended by hls.js alone)
  let mseAgain = () => false;
  // when the element last paused ITSELF on an error (0: it did not, it has
  // played since, or the viewer has pressed since): such a pause is a stall
  // to the stall watcher, not the viewer's pause
  let errorPausedAt = 0;
  // hls.js's appends refused on one stream: that many and the media under it
  // is gone bad (it can go on refusing for ever without a fatal error —
  // measured with every append refused: 267 refusals in 30 s, nothing fatal)
  const APPEND_FAILS_MAX = 6;
  let appendFails = 0;
  let appendFailsGen = -1;
  let hlsRecoverTimer = null;
  // Shared with the stall recovery far below; declared here because startHls can run before the
  // rest of this function has. Nothing else may live in it.
  //  url      what the current hls stream was built from (a rebuild asks it again)
  //  inFlight hls.js has a segment request out
  //  netAt    when hls.js last did anything on the network
  //  hold     {gen, pos, at, carded}: a rebuild is coming back to media time `pos`
  //  userAt   when the viewer (or the party) last asked for a seek
  const stall = { url: null, lad: null, inFlight: false, netAt: 0, hold: null, userAt: 0 };
  // Where a stream just put on the element is heading, on its own clock, until the element gets
  // there. Meanwhile the element reads 0, and a restart "from here" would open the film at
  // 0:00.
  let landing = null;
  // Start playback and cope with the browser refusing: audible video may only start inside the
  // tap that asked, and that tap is long gone by now. NotAllowedError means blocked (show the
  // button); AbortError only means a newer source replaced this one.
  let playBlocked = false;
  const tryPlay = () => {
    const p = video.play();
    if (!p || !p.catch) return;
    // These handlers run as microtasks — i.e. after the whole synchronous body
    // of renderPlayer has run — so the controls they touch are initialized by
    // then even though startDirect/startTranscode are called further up.
    p.then(() => {
      playBlocked = false;
    }).catch((err) => {
      if (exited || !err || err.name !== "NotAllowedError") return;
      // The `autoplay` attribute can still have started playback even though
      // our explicit play() was refused (measured in Chrome) — don't tell
      // someone to press play while the film is already running.
      if (!video.paused) return;
      playBlocked = true;
      spinner.classList.add("hidden");
      playBtn.innerHTML = icons.play;
      showControls();
      // in a watch party: the big "Tap to join in", which lands where the party is
      // (tapJoin is made further down; a refusal that comes before it is a toast)
      if (party.current || /[?&]party=/.test(location.hash)) {
        try { tapJoin.classList.remove("hidden"); return; } catch {}
      }
      toast("Tap play to start — your browser blocks autoplay", "▶️");
    });
  };

  const startDirect = () => {
    if (onAir()) return;
    mark("path", { path: "direct" });
    // An MP4's index has the line to itself: when it took two seconds or more, its rate is what
    // this line carries (lineKbps), and the next start may be a stream instead.
    if (!isTorrent && !item._offline && item.index && item.index.bytes >= 500000) {
      const t0d = performance.now();
      video.addEventListener("loadedmetadata", () => {
        const ms = performance.now() - t0d;
        if (ms >= 2000 && video.currentSrc && video.currentSrc.includes(item.videoUrl)) rememberLine((item.index.bytes * 8) / ms);
      }, { once: true });
    }
    if (startSteps.ask == null) startSteps.ask = performance.now();
    video.src = airSrc(item.videoUrl);
    tryPlay();
  };
  // The quality ladder: hls.js's levels, each named by the height its playlist asks for (0 =
  // the top rung: the copy or the full encode). hls.js sorts them by bitrate, lowest first.
  const ladderLevels = () => {
    if (!hls || !hls.levels) return [];
    return hls.levels.map((l, i) => {
      const u = l.uri || (Array.isArray(l.url) ? l.url[0] : l.url) || "";
      const v = (/[?&]v=([^&]+)/.exec(u) || [])[1] || "copy";
      const m = /^h264-(\d+)$/.exec(v);
      return { i, v, h: m ? +m[1] : 0 };
    });
  };
  const ladderIdx = (h) => {
    const l = ladderLevels().find((x) => x.h === h);
    return l ? l.i : -1;
  };
  // What a rebuild of the ladder stream should come back as: the same pick,
  // starting on the level it was playing.
  const ladderNow = () => {
    const cur = hls ? ladderLevels().find((l) => l.i === (hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel)) : null;
    return { pick: ladderPick, startH: cur ? cur.h : 0 };
  };
  // Data saver (Preferences → Data use) holds Auto under a height: 720p, or
  // 480p on a line measured as very thin. -1 = no ceiling.
  const ladderCapIdx = () => {
    if (dataMode() !== "saver") return -1;
    const top = playCap() || 720;
    const fits = ladderLevels().filter((l) => l.h && l.h <= top).sort((a, b) => b.h - a.h)[0];
    return fits ? fits.i : -1;
  };
  // HEVC on top and H.264 below are two codec families, and hls.js's automatic choice never
  // crosses them (it stuck on 720p on a 100 Mbit line). There Auto is done here: the highest
  // level the line carries with room to spare.
  const ladderMixed = () => !!hls && new Set((hls.levels || []).map((l) => l.codecSet || "")).size > 1;
  const ladderBest = () => {
    const est = (hls && hls.bandwidthEstimate) || 0;
    const cap = ladderCapIdx();
    let best = 0;
    let ahead = 0;
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
      }
    } catch {}
    (hls.levels || []).forEach((l, i) => {
      if (cap >= 0 && i > cap) return;
      if (rungNeedsOf(l, ahead, est) <= est) best = Math.max(best, i);
    });
    return best;
  };
  // Applies a pick to the playing stream: "auto" gives hls.js the choice back, a height pins
  // that level (the buffer past it is dropped, so it shows within seconds). `first`: before
  // anything has loaded. false when this ladder has no such level.
  const ladderApply = (pick, { first = false, startH = 0 } = {}) => {
    if (!hls || !ladderOn) return false;
    const cap = ladderCapIdx();
    if (pick === "auto") {
      hls.autoLevelCapping = cap;
      if (first) {
        // start where the line can carry it (a slow line was measured before
        // the film was opened), never above the data-saver ceiling
        let i = startH ? ladderIdx(startH) : -1;
        if (i < 0) {
          // …or where it carried a film the last time one played on this
          // device (startRung): the levels top first, as the master lists them
          const top = ladderIdx(0);
          const order = ladderLevels().sort((a, b) => (a.h === 0 ? -1 : b.h === 0 ? 1 : b.h - a.h));
          // (ladderAvgOn: a known line is asked for the rung's AVERAGE — the ~100 s buffer takes its peaks)
          const pickAt = startRung(order.map((l) => ({ bandwidth: (ladderAvgOn() ? (hls.levels[l.i] || {}).averageBitrate : 0) || (hls.levels[l.i] || {}).bitrate || 0 })), lineKbps());
          i = pickAt >= 0 ? order[pickAt].i : top;
          if (i !== top) mark("start-rung", { v: order[pickAt].v, kbps: lineKbps() });
        }
        if (cap >= 0 && i > cap) i = cap;
        if (i >= 0) hls.startLevel = i;
      } else hls.nextLevel = ladderMixed() ? ladderBest() : -1; // (drops what is buffered ahead, so Auto shows within seconds)
      ladderPick = "auto";
      return true;
    }
    const i = ladderIdx(pick);
    if (i < 0) return false;
    hls.autoLevelCapping = -1; // the viewer's own choice is not capped
    if (first) {
      hls.startLevel = i;
      hls.loadLevel = i;
    } else hls.nextLevel = i;
    ladderPick = pick;
    return true;
  };
  const ladderLabel = (h) => (h ? `${h}p` : "original");
  // The ladder's side of a new hls.js instance.
  const ladderWire = (h, gen, lad) => {
    const E = window.Hls.Events;
    let shown = null; // the level the corner chip last named
    h.on(E.MANIFEST_PARSED, () => {
      if (gen !== hlsGen || h !== hls) return;
      if (!h.levels || h.levels.length < 2) {
        // one rendition only (a small file, or no encoder free): an ordinary
        // jit stream — the old quality logic applies to it again
        ladderAsked = false;
        return;
      }
      ladderOn = true;
      const want = lad.pick != null ? lad.pick : "auto";
      if (!ladderApply(want, { first: true, startH: lad.startH || 0 })) ladderApply("auto", { first: true });
      mark("ladder", { levels: ladderLevels().map((l) => l.v).join(","), pick: String(ladderPick) });
      // Auto on a two-codec ladder (see ladderMixed): look every few seconds.
      // Up only with a healthy buffer and not twice in a quarter minute; down
      // as soon as the line no longer carries the level it is on.
      if (!ladderMixed()) return;
      let movedAt = 0;
      // Not before a segment has arrived: until then hls.js's estimate is its default, not this
      // line, and stepping down on it takes the first segment away.
      let measuredOnce = false;
      if (E.FRAG_BUFFERED) h.on(E.FRAG_BUFFERED, (_e, d) => { if (d && d.frag && d.frag.sn !== "initSegment") measuredOnce = true; });
      const iv = setInterval(() => {
        if (gen !== hlsGen || h !== hls) return void clearInterval(iv);
        if (!measuredOnce) return;
        if (!ladderOn || ladderPick !== "auto" || video.paused || video.seeking) return;
        const cur = h.loadLevel >= 0 ? h.loadLevel : h.currentLevel;
        const lv = h.levels[cur];
        if (!lv) return;
        const est = h.bandwidthEstimate || 0;
        const best = ladderBest();
        let ahead = 0;
        for (let i = 0; i < video.buffered.length; i++) {
          if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
        }
        const now = Date.now();
        if (best > cur && ahead > 8 && now - movedAt > 15000) {
          movedAt = now;
          h.loadLevel = best;
        } else if (best < cur && est < (lv.bitrate || 0) * 1.1) {
          movedAt = now;
          h.loadLevel = best;
        }
      }, 3000);
    });
    // The start watch. hls.js never gives up the FIRST segment, however long it takes (10 MB at
    // 3 Mbit/s is half a minute). So 1.5 s after its first byte (earlier would mistake TCP's
    // slow start for a slow line) the rate of the last stretch decides: when a lighter rung
    // would be here well before it (startStepDown), the load is dropped for that rung, once.
    let firstSeen = false;
    if (E.FRAG_LOADING) h.on(E.FRAG_LOADING, (_e, d) => {
      const frag = d && d.frag;
      if (firstSeen || gen !== hlsGen || h !== hls || !frag || frag.sn === "initSegment" || (frag.type && frag.type !== "main")) return;
      firstSeen = true;
      if (!ladderOn || ladderPick !== "auto") return;
      const samples = [];
      const iv = setInterval(() => {
        const stop = () => clearInterval(iv);
        if (exited || gen !== hlsGen || h !== hls || !ladderOn || ladderPick !== "auto") return stop();
        const st = frag.stats;
        if (!st || st.aborted || (st.total && st.loaded >= st.total) || (st.loading && st.loading.end)) return stop();
        const first = st.loading && st.loading.first;
        const now = performance.now();
        if (!first) {
          // The server is still making it, which says nothing about the line. A lighter rung is
          // an ENCODE, and a busy server may take long over it: after three seconds of nothing
          // the film's own copied video is taken instead.
          const cur = ladderLevels().find((l) => l.i === frag.level);
          const top = ladderLevels().find((l) => l.h === 0);
          const waited = st.loading && st.loading.start ? now - st.loading.start : 0;
          // (a line known to be too thin for that copy waits far longer: see startStepUp)
          const known = lineKbps();
          const thin = !!(top && known > 0 && ((h.levels[top.i] || {}).bitrate || 0) > known * 1000 * START_HEADROOM);
          if (!startStepUp({ waited, encoded: !!(cur && cur.h), copyTop: !!(top && top.v === "copy" && cur && top.i !== cur.i), thin })) return;
          stop();
          mark("start-up", { from: cur.v, waited: Math.round(waited) });
          try {
            h.nextLoadLevel = top.i;
            frag.abortRequests();
            h.trigger(E.FRAG_LOAD_EMERGENCY_ABORTED, { frag, part: null, stats: st });
          } catch {}
          return;
        }
        samples.push({ t: now, n: st.loaded || 0 });
        while (samples.length > 2 && now - samples[0].t > 900) samples.shift();
        if (now - first < 1500 || now - samples[0].t < 500) return;
        stop(); // one look
        const rate = ((samples[samples.length - 1].n - samples[0].n) * 8000) / (now - samples[0].t);
        const lv = h.levels[frag.level];
        const total = st.total || ((lv && lv.bitrate) || 0) * frag.duration / 8;
        if (!(rate > 0) || !(total > 0)) return;
        const eta = ((total - st.loaded) * 8) / rate;
        const cap = ladderCapIdx();
        const lower = ladderLevels()
          .filter((l) => l.h && (cap < 0 || l.i <= cap) && ((h.levels[l.i] || {}).bitrate || 0) < ((lv && lv.bitrate) || Infinity))
          .sort((a, b) => b.h - a.h);
        // (ladderAvgOn: a line KNOWN to carry this rung's average is not judged by the first
        // seconds of its first segment — TCP's slow start and a busy scene's segment read as a thin line,
        // and the step down to an encode nobody had started cost a stall: measured, busy window + drop)
        if (ladderAvgOn() && lineKbps() * 1000 * START_HEADROOM >= ((lv && lv.averageBitrate) || Infinity)) return;
        const k = startStepDown({ eta, rate, dur: frag.duration, lower: lower.map((l) => ({ bandwidth: h.levels[l.i].bitrate })) });
        if (k < 0) return;
        mark("start-down", { from: (ladderLevels().find((l) => l.i === frag.level) || {}).v || "", to: lower[k].v, kbps: Math.round(rate / 1000), eta: Math.round(eta) });
        try {
          h.nextLoadLevel = lower[k].i;
          frag.abortRequests();
          h.trigger(E.FRAG_LOAD_EMERGENCY_ABORTED, { frag, part: null, stats: st });
        } catch {}
      }, 200);
    });
    // What the line carried, kept for the next start (lineKbps): hls.js's own
    // estimate, from the first segment that came down a line on.
    {
      let buffered = 0;
      let savedAt = 0;
      if (E.FRAG_BUFFERED) h.on(E.FRAG_BUFFERED, (_e, d) => {
        if (gen !== hlsGen || h !== hls || !d || !d.frag || d.frag.sn === "initSegment") return;
        // Only segments that visibly came down a line count: one handed back
        // by the browser's own cache (a film replayed) arrives in no time at
        // all, and would be remembered as a line that carries anything.
        const st = d.stats || d.frag.stats;
        const took = st && st.loading ? st.loading.end - st.loading.first : 0;
        if (!(took >= 50)) return;
        buffered++;
        if (Date.now() - savedAt < 10000) return;
        savedAt = Date.now();
        rememberLine((h.bandwidthEstimate || 0) / 1000);
      });
    }
    h.on(E.LEVEL_SWITCHED, (_e, d) => {
      if (gen !== hlsGen || !ladderOn) return;
      const lv = ladderLevels().find((l) => l.i === d.level);
      if (!lv) return;
      const was = shown;
      shown = lv.h;
      if (was === null || was === lv.h) return; // the first level is not a change
      lastChangeAt = Date.now();
      // Auto moved: a small chip names where it went, as the step-down did
      if (ladderPick === "auto") {
        showQualityNote(`Auto ${ladderLabel(lv.h)}`);
        mark("abr", { to: lv.v, at: Math.round(effTime()) });
      }
    });
    // A lower rung the server cannot make now (503) or at all (404) leaves the ladder; the
    // others play on. The top rung is the film itself and keeps the ordinary recovery.
    h.on(E.ERROR, (_e, d) => {
      if (gen !== hlsGen || !ladderOn || !d) return;
      const code = d.response && d.response.code;
      if (code !== 503 && code !== 404) return;
      let at = d.frag ? d.frag.level : d.context && d.context.level != null ? d.context.level : d.level;
      // ...found by the failed request's own rendition (?v=): dropping a rung shifts every
      // index after it, and the wrong one would be blamed
      {
        const failed = String(d.url || (d.context && d.context.url) || (d.frag && d.frag.url) || "");
        const v = (/[?&]v=([^&]+)/.exec(failed) || [])[1];
        if (v) {
          const idx = (h.levels || []).findIndex((l) => new RegExp(`[?&]v=${v.replace(/[^\w-]/g, "")}(&|$)`).test(String(l.uri || (l.url && l.url[0]) || "")));
          if (idx >= 0) at = idx;
        }
      }
      const lv = ladderLevels().find((l) => l.i === at);
      if (!lv || !lv.h || h.levels.length < 2) return;
      // A rung offered IN PLACE of the full encode (&need=1) is this device's only way to play:
      // busy for a moment is waited for (hls.js asks again by itself). Only a 404 drops it.
      if (code === 503 && /[?&]need=1(&|$)/.test(String((h.levels[at] && (h.levels[at].uri || (h.levels[at].url && h.levels[at].url[0]))) || ""))) return;
      mark("ladder-drop", { v: lv.v, code });
      if (ladderPick === lv.h) {
        ladderPick = "auto";
        toast("The server can't make that stream right now — back to automatic", "⚠️");
      }
      try {
        h.removeLevel(at);
        h.autoLevelCapping = ladderCapIdx();
        if (ladderPick === "auto") h.loadLevel = -1;
        else ladderApply(ladderPick);
      } catch {}
      // one rendition left: an ordinary jit stream again, and the stall rule's step-down
      // applies to it
      if (h.levels.length < 2) { ladderOn = false; ladderAsked = false; }
    });
  };

  // Every startHls call is a generation: the error handler schedules a rebuild of ITS url, and
  // one from a stream already left would reload the old offset over the new. A superseded
  // generation must not touch the player.
  let hlsGen = 0;
  // `startAt` is a position within THIS playlist (0 = its first segment, content time
  // streamOffset).
  // 
  // A quality change without the black gap: the old stream's last frame is copied onto a canvas
  // over the picture and lifted when the new stream shows its first one.
  let holdNext = false; // the next startHls is a quality change: hold the frame
  let holdEl = null;
  const releaseHold = () => {
    if (!holdEl) return;
    const c = holdEl;
    holdEl = null;
    overlay.classList.remove("q-hold", "q-hold-slow");
    c.classList.add("out");
    setTimeout(() => c.remove(), 260);
  };
  const holdFrame = () => {
    if (holdEl || !video.videoWidth || video.readyState < 2) return;
    let c;
    try {
      const k = Math.min(1, 1920 / video.videoWidth);
      c = document.createElement("canvas");
      c.className = "player-hold";
      c.width = Math.round(video.videoWidth * k);
      c.height = Math.round(video.videoHeight * k);
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      c.style.objectFit = getComputedStyle(video).objectFit || "contain";
    } catch {
      return; // a frame that can't be read is simply not held
    }
    video.after(c);
    holdEl = c;
    overlay.classList.add("q-hold");
    const done = () => {
      if (holdEl === c) releaseHold();
    };
    // the spinner stays out of it unless the new stream is really slow to come
    setTimeout(() => holdEl === c && overlay.classList.add("q-hold-slow"), 1500);
    // `loadeddata` is the NEW stream's (the old one fired its own long ago):
    // there is a frame to show; wait for it to actually reach the screen.
    video.addEventListener("loadeddata", () => {
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(done);
      setTimeout(done, 400);
    }, { once: true });
    setTimeout(done, 15000); // never left over a film that is playing
  };

  // `lad`: this url is a ladder's master playlist — { pick, startH } (see
  // tryJitSwitch). Anything else is a single stream and the ladder is off.
  const startHls = (url, startAt = 0, lad = null) => {
    if (onAir()) return;
    landing = startAt > 0.5 ? startAt : null;
    if (startSteps.ask == null) startSteps.ask = performance.now();
    if (holdNext) {
      holdNext = false;
      holdFrame();
    }
    const gen = ++hlsGen;
    ladderAsked = !!lad;
    ladderOn = false;
    if (!lad) ladderPick = "auto";
    stall.lad = lad; // a rebuild of this stream is a ladder again (see ladderNow)
    stall.url = url; // (stall recovery) what a rebuild of this stream asks for
    stall.inFlight = false;
    stall.netAt = Date.now();
    excuseUntil = Date.now() + 15000; // a new stream buffers before it plays
    watchFrom = Date.now() + 6000; // ...and the line watcher lets it settle
    clearTimeout(hlsRecoverTimer);
    if (nativeHlsOnly) {
      // Skips the 530 KB hls.js bundle on iPhones. Legacy jobs bake the offset into the
      // playlist (startAt 0); a jit stream is the whole film, so its position becomes a native
      // seek once the timeline exists.
      if (hls) {
        try {
          hls.destroy();
        } catch {}
        hls = null;
      }
      // ...and the jit playlist says where that is (?start=: EXT-X-START), so the phone does
      // not fetch the top of the film first. The seek below is for a player that ignores the
      // tag.
      video.src = airSrc(nativeStartUrl(url, startAt));
      if (startAt > 0) {
        const once = () => {
          video.removeEventListener("loadedmetadata", once);
          try {
            if (Math.abs((video.currentTime || 0) - startAt) > 0.5) video.currentTime = startAt;
          } catch {}
        };
        video.addEventListener("loadedmetadata", once);
      }
      tryPlay();
      return;
    }
    loadHlsScript()
      .then(() => {
        if (exited || gen !== hlsGen) return;
        if (window.Hls && window.Hls.isSupported()) {
          if (hls) {
            try {
              hls.destroy();
            } catch {}
            hls = null;
            // Reset the element between instances: attaching a fresh MediaSource right after
            // detaching a well-fed one wedges Chrome for ~20 s. load() ends the teardown at
            // once.
            try {
              video.removeAttribute("src");
              video.load();
            } catch {}
          }
          // Patient manifest and fragment loading: a torrent-backed playlist can take 15-30 s
          // to answer, and hls.js's defaults give up at ~10 s.
          hls = new window.Hls({
            maxBufferLength: 45,
            // Start at the beginning of the playlist, never -1: while ffmpeg runs there is no
            // ENDLIST, so hls.js takes the playlist for live and would start at its edge,
            // minutes into the film.
            startPosition: startAt,
            // The manifest and the first rendition playlist were asked for
            // while hls.js itself was loading (prestart): take those answers.
            pLoader: preLoaderFor(window.Hls),
            ...(patientAbrFor(window.Hls) ? { abrController: patientAbrFor(window.Hls) } : {}),
            // …and hls.js's idea of the line starts from what it carried
            // last time (lineKbps), not from its stock half megabit.
            ...(lad && lineKbps() ? { abrEwmaDefaultEstimate: lineKbps() * 1000 } : {}),
            // segments played as they arrive: see progressiveOn
            ...(progressiveOn() ? { progressive: true } : {}),
            // We manage subtitle <track>s ourselves; stop hls.js from also
            // auto-enabling one (which showed two subtitle tracks at once).
            subtitleDisplay: false,
            manifestLoadingTimeOut: 60000,
            manifestLoadingMaxRetry: 8,
            manifestLoadingRetryDelay: 2000,
            manifestLoadingMaxRetryTimeout: 60000,
            levelLoadingTimeOut: 60000,
            levelLoadingMaxRetry: 8,
            levelLoadingRetryDelay: 2000,
            // (the old keys as a policy: they wait 2 s after a TIMEOUT too, and a load that
            // went silent should be asked again at once)
            fragLoadPolicy: {
              default: {
                maxTimeToFirstByteMs: 60000,
                maxLoadTimeMs: 60000,
                timeoutRetry: { maxNumRetry: 8, retryDelayMs: 0, maxRetryDelayMs: 0 },
                errorRetry: { maxNumRetry: 8, retryDelayMs: 2000, maxRetryDelayMs: 8000 },
              },
            },
          });
          // The wait for a segment's first byte is the server making it, not a slow line. It is
          // taken off before hls.js samples it, and again at the first byte, where hls.js's
          // emergency rule would drop a finished segment for a lighter rung.
          try { if (hls.config && hls.config.loader) hls.config.fLoader = lineFirstLoader(hls.config.loader); } catch {}
          if (window.Hls.Events.FRAG_LOADED) hls.on(window.Hls.Events.FRAG_LOADED, (_e, d) => {
            try { lineTimeOnly(d && (d.part && d.part.stats && d.part.stats.loaded ? d.part.stats : d.frag && d.frag.stats)); } catch {}
          });
          hls.on(window.Hls.Events.ERROR, (_evt, data) => {
            if (!data.fatal && data.details === "bufferAppendError" && !exited && gen === hlsGen) {
              if (appendFailsGen !== gen) { appendFailsGen = gen; appendFails = 0; }
              if (++appendFails === APPEND_FAILS_MAX && !probing) mseAgain("append");
              return;
            }
            // A jit stream the server refuses (404 on its own picture, see jitFallback) is left
            // once, never retried. An encoded rung's 404 is the ladder's business, below.
            if (!exited && gen === hlsGen && data.response && data.response.code === 404 && jitFallback && jitFallback.url === url) {
              // (judged by the failed request's own address: dropped rungs shift the level
              // indexes)
              const failed = String(data.url || (data.context && data.context.url) || (data.frag && (data.frag.url || data.frag.relurl)) || "");
              // (an offset encode's own address names its height too: only a jit
              // address is a ladder rung)
              const rung = /\/jit\//.test(failed) && /[?&]v=h264-/.test(failed);
              if (failed ? !rung : !ladderOn) {
                const f = jitFallback;
                jitFallback = null;
                const at = effTime() > 0.5 ? effTime() : startAt || 0;
                mark("jit-refused", { at: Math.round(at), details: data.details });
                holdNext = true;
                f.run(at);
                return;
              }
            }
            // Recover from transient network/media errors instead of dying
            if (!data.fatal) return;
            if (exited || gen !== hlsGen) return; // we already moved on (see hlsGen)
            reportError("media", `hls ${data.type} ${data.details}`, { ctx: { code: (data.response && data.response.code) || 0, fatal: 1 } }); // [analytics]
            // A seek is in flight, so this is the stream being left: rebuilding it would
            // restart the OLD offset and take bandwidth from the seek. If the seek fails, it is
            // restored there.
            if (probing) {
              // Note that it died, so a failed seek knows to rebuild it (at the
              // frame the seek paused on) rather than leaving a dead player.
              abandonedFatal = true;
              spinner.classList.remove("hidden");
              if (isTorrent && item.infoHash) startTorrentOverlay(false);
              return;
            }
            if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              // hls.js's own mend first (a fresh MediaSource). When a second one comes straight
              // after, the stream is built again here, a bounded number of times, then the card
              // (mseAgain): otherwise it mends for ever with the picture still.
              const nowM = Date.now();
              if (nowM - lastMediaMendAt > MEDIA_MEND_EVERY_MS) {
                lastMediaMendAt = nowM;
                mark("media-error", { did: "mend", details: data.details, at: Math.round(effTime()) });
                hls.recoverMediaError();
                return;
              }
              if (!mseAgain(data.details || "media")) hls.recoverMediaError();
              return;
            }
            // Anything else fatal is mostly the playlist itself failing, and startLoad() does
            // not ask for that again: rebuild the stream, a bounded number of times, then say
            // so.
            // 
            // Where to: the playhead (read when the rebuild happens), or where an unfinished
            // rebuild was heading, or where this stream was asked to start. A jit stream
            // rebuilt without a position would open the film at 0:00. Offset jobs keep 0, the
            // start of their own playlist.
            const held = stall.hold && stall.hold.gen === gen ? stall.hold.pos : 0;
            const ct = video.currentTime || 0;
            const wasAt = ct > 0.5 ? ct : held || startAt || 0;
            const rebuild = () => {
              // still this stream on the element? then its playhead is the truth
              const now = gen === hlsGen ? video.currentTime || 0 : 0;
              const backAt = !jitMode ? 0 : now > 0.5 ? now : wasAt;
              startHls(url, backAt, lad && ladderNow());
              // until the picture is back there, saveProgress must not write the 0 the reset
              // element reports over the resume point (carded: this handler has its own card)
              if (backAt > 2) stall.hold = { gen: hlsGen, pos: backAt, at: Date.now(), carded: true };
            };
            // A failure well after the last one starts a fresh burst.
            const now = Date.now();
            if (now - lastRecoveryAt > HLS_RECOVERY_WINDOW_MS)
              hlsRecoveries = 0;
            lastRecoveryAt = now;
            if (hlsRecoveries >= HLS_MAX_RECOVERIES) {
              spinner.classList.add("hidden");
              stopTorrentOverlay();
              showErrorCard(
                isTorrent
                  ? "This source stopped answering. Aurora keeps trying in the background — or try again now."
                  : "The stream stopped answering. Aurora keeps trying in the background — or try again now.",
                () => {
                  hlsRecoveries = 0;
                  clearTimeout(hlsRecoverTimer);
                  rebuild();
                },
              );
              // Slow heartbeat: without it nothing would ever load again, so no
              // further error could fire and the window above could never
              // refresh — the screen would stay dead until the viewer acted.
              clearTimeout(hlsRecoverTimer);
              hlsRecoverTimer = setTimeout(() => {
                if (!exited) rebuild();
              }, HLS_RECOVERY_WINDOW_MS);
              return;
            }
            hlsRecoveries++;
            // Rebuilding resets the media element, so without this the viewer
            // stares at a blank player with no spinner and no explanation.
            spinner.classList.remove("hidden");
            if (isTorrent && item.infoHash) startTorrentOverlay(false);
            clearTimeout(hlsRecoverTimer);
            hlsRecoverTimer = setTimeout(() => {
              if (!exited) rebuild();
            }, 2000);
          });
          // (stall recovery) What the loader is doing, read off hls.js's own
          // events: a nudge or a rebuild must never interrupt a request that
          // is still in flight — on a slow line that request IS the progress.
          {
            const E = window.Hls.Events;
            const seen = (busy) => () => {
              if (gen !== hlsGen) return;
              stall.netAt = Date.now();
              if (busy !== null) stall.inFlight = busy;
            };
            if (E.FRAG_LOADING) hls.on(E.FRAG_LOADING, seen(true));
            for (const n of ["FRAG_LOADED", "FRAG_LOAD_EMERGENCY_ABORTED"]) if (E[n]) hls.on(E[n], seen(false));
            for (const n of ["MANIFEST_LOADING", "LEVEL_LOADING", "LEVEL_LOADED", "FRAG_BUFFERED"]) if (E[n]) hls.on(E[n], seen(null));
            // an error is activity too (hls.js is retrying); one that names a
            // segment means that request is over — the retry announces itself
            hls.on(E.ERROR, (_e, d) => {
              if (gen !== hlsGen) return;
              stall.netAt = Date.now();
              if (d && d.frag) stall.inFlight = false;
            });
          }
          if (lad) ladderWire(hls, gen, lad);
          // AirPlay: hls.js's MediaSource is on the element (again, after a
          // media-error recovery too) — the TV's address goes in beside it
          hls.on(window.Hls.Events.MEDIA_ATTACHED, () => { if (gen === hlsGen && air) air.attached(); });
          hls.loadSource(url);
          hls.attachMedia(video);
          // hls.js moves the playhead to the start position only once the first segment is
          // WHOLE. With segments played as they arrive that throws the gain away on a resume,
          // so the playhead is put there as soon as that point is buffered.
          if (startAt > 0 && hls.config && hls.config.progressive) {
            const h = hls;
            const t0s = Date.now();
            const iv = setInterval(() => {
              if (exited || gen !== hlsGen || h !== hls || Date.now() - t0s > 90000) return void clearInterval(iv);
              if (video.currentTime >= startAt - 0.25) return void clearInterval(iv); // hls.js (or a seek) got there
              if (video.seeking) return;
              const b = video.buffered;
              for (let i = 0; i < b.length; i++) {
                if (b.start(i) <= startAt + 0.05 && b.end(i) >= startAt + 0.4) {
                  clearInterval(iv);
                  try { video.currentTime = startAt; } catch {}
                  tryPlay();
                  return;
                }
              }
            }, 100);
          }
          // A rare attach race leaves the loader idle with an empty buffer for ~20 s: nudge it
          // once. Only an IDLE loader: on a slow line the first segment is still arriving, and
          // a kick would throw it away.
          const kick = (left) => {
            if (exited || gen !== hlsGen || !hls) return;
            if (video.buffered.length !== 0) return;
            if (stall.inFlight || Date.now() - stall.netAt < 3000) {
              if (left > 0) setTimeout(() => kick(left - 1), 5000);
              return;
            }
            try {
              hls.stopLoad();
              hls.startLoad(startAt || -1);
            } catch {}
          };
          setTimeout(() => kick(5), 5000);
        } else {
          video.src = airSrc(url); // Safari plays HLS natively
        }
        tryPlay();
      })
      .catch(() => startDirect());
  };

  // Three numbers that must not be confused:
  //   streamOffset  the job's requested offset; names the transcode URL
  //   clockBase     content time at media position 0: streamOffset for h264
  //                 jobs (new 0-based timeline), 0 for copy jobs (-copyts)
  //   windowStart   content time where the playlist's data begins; the
  //                 far-seek boundary uses it
  let streamOffset = 0;
  let clockBase = 0;
  let windowStart = 0;
  let usingTranscode = false;
  // Set by the exit cleanup; declared with the stream state because the
  // startup chain (tryJitSwitch) consults it before the UI wiring below.
  let exited = false;
  // "Still watching?": the run of self-started episodes that led to this one
  // (0 when a person started it). Any real input puts it back to 0.
  let autoRunN = autoRun.read(item.id);
  // This device failed to play a copy stream: nothing may steer back to copy, or it goes back
  // and forth with the h264 encode forever.
  let copyRefused = false;
  // S7: a JIT stream has ONE full-length playlist — no offset jobs exist, so
  // anything that speaks offset-URLs (keepAlive pings) must stand down.
  let jitMode = false;
  // Where a jit stream goes when the server refuses its segments AFTER it started (404, no
  // usable index): { url, run(at) }, set by tryJitSwitch and by the step-down. Rebuilding it
  // would only ask for the same 404s.
  let jitFallback = null;
  // The quality ladder. A library title played through hls.js opens the jit stream by its
  // master playlist: the film's own video (or the full encode where this device cannot decode
  // it) with 720p and 480p encodes under it, cut on the same boundaries. hls.js moves between
  // them, and a Quality pick is a level change, not a rebuild.
  //   ladderAsked  the stream was opened by its master
  //   ladderOn     it really has more than one level (after the manifest)
  //   ladderPick   "auto", or what was pinned: 0 (original), 720, 480
  // An iPhone's native player cannot pin a level, so it keeps the single playlists, unless
  // localStorage["aurora-ladder-native"] = "1" (never tried on a real phone).
  let ladderAsked = false;
  // The jit stream a copy-first start opened (copyBeatsFile) stands for the FILE: only the
  // stall rule or a line known to be slow steps it down, not a short buffer alone.
  let copyFirstUrl = null;
  let ladderOn = false;
  let ladderPick = "auto";
  const ladderNative = ls.get("aurora-ladder-native") === "1";
  // True while a seek is probing a new offset. Nothing may request the OLD
  // playlist during that window — the server would recreate that job and
  // supersede the one the seek is waiting for (see startTranscodeAt).
  let probing = false;
  // What a seek is waiting for, and since when — the buffering overlay reports
  // this so a slow skip reads as "working on it", not as a dead player.
  let seekWait = null; // {at, target}
  // Set when the stream we are LEAVING died fatally while a seek was in flight.
  // We don't rebuild it then (see the ERROR handler); if the seek ends up
  // failing, that flag is what brings it back.
  let abandonedFatal = false; // true once the held stream has died mid-seek
  let currentV = item.transcodeV || "h264";
  // Which of the file's audio streams plays (0 = the first). Rides every transcode URL as &a=;
  // a change restarts the stream here, since a browser cannot switch tracks inside one.
  let audioIdx = 0;
  // The track the server marked `original` first, not whichever the release lists first; unless
  // this viewer picked a dub before, which then follows the profile. Compared as a language
  // (lang.js): "he" is the next file's "heb".
  audioIdx = startAudioIdx(item);
  // [phone-remote] opened by a remote ("Play on this computer"): its position
  // and its subtitle / audio choice (js/remote.js takeRemoteStart)
  const remoteStart = item && !item._local && !item._offline ? takeRemoteStart(item.id) : null;
  if (remoteStart && remoteStart.audioLang) {
    const t = (item.audioTracks || []).find((x) => sameAudio(x.language, remoteStart.audioLang));
    if (t) audioIdx = t.index != null ? t.index : (item.audioTracks || []).indexOf(t);
  }
  // The height the stream is capped at: 720 or 480, 0 for the file as it is. A slow line starts
  // on a capped encode (?v=h264-720). Library files only: a torrent is limited by its swarm.
  const canCap = !isTorrent && !item._offline && !!item.transcodeBase;
  // The file's own bitrate. A line that carries the file comfortably is never
  // capped, however it was classed: the picture is not given up, and the
  // server not asked to encode, for nothing.
  const fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : null;
  const lineCarriesFile = () => {
    const kbps = measured().kbps;
    return fileKbps != null && kbps != null && kbps >= fileKbps * 1.3;
  };
  // (Data saver is a choice about data, not about speed: it caps regardless.)
  let capH = canCap && (dataMode() === "saver" || !lineCarriesFile()) ? playCap() : 0;
  // Buffering right after a start, a seek or a stream change is by design;
  // stalls only count once this time has passed (see the step-down below).
  let excuseUntil = Date.now() + 15000;
  // The line watcher (further down) reads nothing into the first seconds of a
  // stream, or the seconds after a seek.
  let watchFrom = Date.now() + 6000;
  // Automatic quality (the start above, the mid-film step-down below) stops
  // the moment the viewer picks one themselves, or reverts.
  let autoQuality = canCap && dataMode() !== "full";
  let bootCapped = false; // the "lighter stream" pill is shown once the overlay exists
  const transcodeUrl = (ss, v) => {
    const vv = capH ? "h264" : v || currentV;
    // iPhones get fMP4 segments for copy jobs (Apple requires them for HEVC), and HEVC there
    // must be tagged hvc1: iOS refuses ffmpeg's default hev1.
    const seg = nativeHlsOnly && vv === "copy" ? "&seg=fmp4" : "";
    const isHevc =
      (item.video && item.video.codec === "hevc") || item.videoCodecHint === "hevc";
    const vtag = seg && isHevc ? "&vtag=hvc1" : "";
    const a = audioIdx > 0 ? `&a=${audioIdx}` : "";
    const cap = capH && vv === "h264" ? `-${capH}` : "";
    // the film's own channels where this browser plays them (sound.js)
    const snd = !isTorrent && sndParam(item, audioIdx, lineKbps()) ? "&snd=mc" : "";
    return `${item.transcodeBase}/${Math.max(0, Math.floor(ss || 0))}/index.m3u8?v=${vv}${cap}${seg}${vtag}${a}${snd}`;
  };
  const startTranscode = (offset, v, { claimed = false, clock = null, startAt = 0 } = {}) => {
    if (onAir()) return;
    streamOffset = Math.max(0, Math.floor(offset || 0));
    usingTranscode = true;
    // Any offset job means we've LEFT the jit world (e.g. the media-error
    // self-heal) — keepAlive must ping the new job again.
    jitMode = false;
    if (capH) v = "h264"; // a capped stream is always the encode
    if (v) currentV = v;
    const url = transcodeUrl(streamOffset, currentV);
    const isCopySeek = currentV === "copy" && streamOffset > 0;
    // A copy job needs the playlist's published clock (streamprobe.segmentStart) before the
    // scrubber can be trusted; without it, the exact 0-based h264 encode.
    const beginH264Fallback = () => {
      currentV = "h264";
      const u2 = transcodeUrl(streamOffset, currentV);
      fetch(`${u2}&seek=1`, { cache: "no-store" }).catch(() => {});
      clockBase = streamOffset;
      windowStart = streamOffset;
      startHls(u2);
    };
    const begin = (c) => {
      // Two copy clocks. hls.js/TS: -copyts keeps the real timestamps, the published headers
      // anchor an exact clock; no headers, no copy. Native/fMP4 (iPhone): Apple wants a
      // zero-based timeline, so those jobs run without copyts and the clock is anchored at the
      // requested offset.
      if (isCopySeek && !nativeHlsOnly && !(c && isFinite(c.base))) return beginH264Fallback();
      if (isCopySeek && !nativeHlsOnly) {
        clockBase = c.base;
        windowStart = c.base;
        startHls(url, c.offset || 0);
      } else if (isCopySeek && nativeHlsOnly && c && isFinite(c.base) && c.base <= streamOffset + 1 && c.base >= streamOffset - 60) {
        // The iPhone's fMP4 copy starts at its keyframe, up to a GOP before the asked second:
        // the server says what content time its zero is (routes/stream.js). Otherwise cues and
        // scrubber run ahead by that much. (Not verified on a real iPhone.)
        clockBase = c.base;
        windowStart = c.base;
        startHls(url, 0);
      } else {
        clockBase = streamOffset;
        windowStart = streamOffset;
        // startAt: how far into this job to begin (a quality change that was
        // prepared a few seconds ahead and took over late) — 0 everywhere else
        startHls(url, startAt > 0 ? startAt : 0);
      }
    };
    // Claims this offset as a seek does (startTranscodeAt): only &seek=1 says the VIEWER chose
    // it, and only that retires an older job for this file. hls.js gets the url without the
    // flag, so its playlist refreshes retire nothing. A far seek's probe already was this
    // request (`claimed`).
    if (claimed) return begin(clock);
    if (!isCopySeek) {
      fetch(`${url}&seek=1`, { cache: "no-store" }).catch(() => {});
      return begin(null);
    }
    // A resume at boot has not claimed it yet: the claim's answer carries the clock headers.
    // Bounded, or a claim that never answers would hold the "Playback stopped" card back
    // forever.
    fetch(`${url}&seek=1`, { cache: "no-store", signal: AbortSignal.timeout(20000) })
      .then((res) => begin(res.ok ? clockFromHeaders(res) : null))
      .catch(() => beginH264Fallback());
  };

  // Another of the file's audio tracks: restart here through the transcode path with &a=N, as a
  // copy unless this device cannot decode the video.
  const switchAudio = (idx) => {
    if (idx === audioIdx) return closeMenu();
    if (seekLocked()) return;
    audioIdx = idx;
    {
      const t = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === idx);
      trail("play", { e: "audio", v: audioTrackName(t || {}, idx) }); // [report trail]
      if (t && audioPick(t.language)) rememberPick("audioLang", audioPick(t.language));
    }
    closeMenu();
    showControls();
    // A file from this device: the browser's own audio tracks (where it
    // offers them — Safari; Chrome behind a flag) — one on, the rest off.
    if (item._local) {
      try {
        const at = video.audioTracks;
        for (let i = 0; i < at.length; i++) at[i].enabled = i === idx;
      } catch {}
      const t = (item.audioTracks || [])[idx];
      toast(`Audio: ${audioTrackName(t || {}, idx)}`, "🔈");
      return;
    }
    // on a TV: the TV is sent the same film with the other track (js/airplay.js)
    if (onAir()) {
      const t = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === idx);
      toast(`Audio: ${audioTrackName(t || {}, idx)}`, "🔈");
      track("feat", { f: "audio_track" });
      air.reload();
      return;
    }
    if (!item.transcodeBase) item.transcodeBase = isTorrent ? item.transcodeBase : `/stream/transcode/${item.id}`;
    const at = effTime();
    let v = usingTranscode && !jitMode ? currentV : "copy";
    if (v === "copy" && item.video && videoNeedsTranscode() && !codecCopyable(item.video)) v = "h264";
    const t = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === idx);
    toast(`Audio: ${audioTrackName(t || {}, idx)}`, "🔈");
    track("feat", { f: "audio_track" });
    // On the ladder it is the same stream with &a=, pick and quality unchanged. Without a
    // ladder, the offset job.
    if (ladderEligible() && !capH) {
      const keep = ladderOn ? ladderNow() : null;
      tryJitSwitch(at, keep).then((ok) => {
        if (!ok) startTranscodeAt(at, v, { fallbackToZero: true });
      });
      return;
    }
    startTranscodeAt(at, v, { fallbackToZero: true });
  };

  // Change the stream's quality mid-film: a capped 720p / 480p encode for a
  // slow line, or back to the file as it is. Same restart-at-this-spot as an
  // audio switch.
  let showQualityNote = () => {}; // the corner chip — bound further down, with the pill
  let lastChangeAt = Date.now(); // when the quality last changed, by anyone
  const switchQuality = (h) => {
    if (h === (ladderOn ? ladderPick : capH)) return closeMenu();
    if (seekLocked()) return;
    // the viewer chose — nothing changes it behind them now (choosing Auto
    // on a ladder gives the choice back)
    autoQuality = h === "auto" ? canCap && dataMode() !== "full" : false;
    closeMenu();
    showControls();
    track("feat", { f: h === "auto" ? "quality_auto" : h ? `quality_${h}` : "quality_original" });
    applyQuality(h);
  };
  // The change itself, the viewer's or the line watcher's step back up (`auto`). A small chip
  // names the quality for a moment. First: a file this device plays as it is.
  const fileDirectOk = () => !!item.videoUrl && audioIdx === 0 && !videoNeedsTranscode() && !audioNeedsRemux();
  // ...back to the file, at `at`; the picture holds meanwhile. `fresh`: under a new address
  // (the browser keeps one loader per address, and the old one may be waiting on a dead
  // connection)
  let fileKicks = 0;
  const backToFile = (at, { fresh = false } = {}) => {
    ++hlsGen;
    clearTimeout(hlsRecoverTimer);
    if (hls) {
      try { hls.destroy(); } catch {}
      hls = null;
    }
    usingTranscode = false;
    jitMode = false;
    jitFallback = null;
    ladderAsked = false;
    ladderOn = false;
    ladderPick = "auto";
    streamOffset = 0;
    clockBase = 0;
    windowStart = 0;
    excuseUntil = Date.now() + 15000;
    watchFrom = Date.now() + 6000;
    mark("path", { path: "direct", from: at });
    holdNext = false;
    holdFrame();
    landing = at > 0.5 ? at : null;
    video.addEventListener("loadedmetadata", () => {
      try { video.currentTime = at; } catch {}
      tryPlay();
    }, { once: true });
    const u = item.videoUrl;
    video.src = airSrc(fresh ? `${u}${u.includes("?") ? "&" : "?"}k=${++fileKicks}` : u);
  };
  const applyQuality = (h, { auto = false } = {}) => {
    trail("play", { e: "quality", v: h === "auto" ? "auto" : h ? `${h}p` : "original", auto: auto || undefined }); // [report trail]
    // on a TV the picture is the TV's stream: the file's own (or the full encode)
    if (onAir()) {
      if (!auto) toast("On AirPlay the TV gets the full picture — quality is back here when AirPlay ends", "📺");
      return;
    }
    // On the ladder a quality is a level of the playing stream: no rebuild, no gap. Original
    // too, even where the file would direct-play: leaving the ladder would take Auto out of the
    // menu. What cannot be a level goes on below.
    if (ladderOn && hls) {
      if (ladderApply(h)) {
        lastChangeAt = Date.now();
        return void showQualityNote(h === "auto" ? "Auto" : h ? `${h}p` : "Original");
      }
    }
    if (h === "auto") return; // only a ladder has an Auto
    const was = capH;
    lastChangeAt = Date.now();
    const at = effTime();
    const note = `${auto ? "Auto " : ""}${h ? `${h}p` : auto ? "original" : "Original"}`;
    // the rebuild onto a capped offset job — the path before the ladder, and
    // still the one for an iPhone, a file with no index, a busy server
    const viaRebuild = () => {
      capH = h;
      startTranscodeAt(at, "h264", { quiet: true, live: true }).then((ok) => {
        if (ok) return void showQualityNote(note);
        capH = was;
        if (!auto) toast("The server can't make that stream right now — staying as it is", "⚠️");
      });
    };
    if (h) {
      if (!ladderEligible()) return void viaRebuild();
      // not on a ladder yet (direct play, a single stream): open the ladder
      // with this quality pinned; from then on every change is a level change
      capH = 0;
      holdNext = true;
      tryJitSwitch(at, { pick: h }).then((ok) => {
        if (ok) return void showQualityNote(note);
        holdNext = false;
        capH = was;
        viaRebuild();
      });
      return;
    }
    capH = 0;
    showQualityNote(note);
    holdNext = true; // whichever path below rebuilds the stream holds the frame
    // A file this device plays as it is goes back to plain direct play — the
    // server does nothing at all for it.
    if (fileDirectOk()) return void backToFile(at);
    // back to the untouched picture: the copy path when this device decodes
    // the file's video (jit first — every seek native), the full encode when not
    const copyOk = !copyRefused && (!item.video || !videoNeedsTranscode() || codecCopyable(item.video));
    // (the viewer asked for Original: on a ladder that is its top rung, pinned)
    const pin = auto ? null : { pick: 0 };
    if (!copyOk) {
      // the full encode: as the top of a ladder when there can be one
      if (!ladderEligible()) return void startTranscodeAt(at, "h264", { fallbackToZero: true, quiet: true, live: true });
      tryJitSwitch(at, pin).then((ok) => {
        if (!ok) {
          holdNext = false;
          startTranscodeAt(at, "h264", { fallbackToZero: true, quiet: true, live: true });
        }
      });
      return;
    }
    tryJitSwitch(at, pin).then((ok) => {
      if (!ok) {
        holdNext = true;
        startTranscodeAt(at, "copy", { fallbackToZero: true, quiet: true });
      }
    });
  };

  // The PTS-honest clock published by copy-at-offset playlist responses.
  const clockFromHeaders = (res) => {
    const base = parseFloat(res.headers.get("X-Aurora-Base"));
    const offset = parseFloat(res.headers.get("X-Aurora-Offset"));
    return isFinite(base) ? { base, offset: isFinite(offset) ? offset : 0 } : null;
  };

  // An encode on an iPhone comes as the whole film's playlist (jit: each piece made when it is
  // asked for, at any height). The offset job's list has no end while ffmpeg runs, and Apple's
  // player takes that for a live stream: once it stops growing (the encoder sleeps when it is
  // well ahead) the player stops asking, plays out what it holds and stands still for good. A
  // complete list cannot run dry, gives the phone the whole film to seek in, and survives a
  // restart and a locked phone. The offset job stays for a file with no usable index, and for a
  // server that refuses.
  const wholeRefused = new Set(); // the heights this file has no such playlist for (0: the full encode)
  const noSuchHeight = () => capH > 0 && !!item.video && item.video.height > 0 && item.video.height <= capH; // (no 480p of a film 360 lines high)
  const nativeWhole = (v) => nativeHlsOnly && !isTorrent && !!item.id && !item._local && !item._offline && !noSuchHeight() && !wholeRefused.has(capH || 0) && (v === "h264" || capH > 0);
  const wholeUrl = () => `/stream/transcode/${item.id}/jit/index.m3u8?v=h264${capH ? `-${capH}` : ""}&seg=fmp4${audioIdx > 0 ? `&a=${audioIdx}` : ""}${sndParam(item, audioIdx, lineKbps()) ? "&snd=mc" : ""}`;
  // The piece of that playlist that holds `sec`, once the server has made it
  // (HEAD: nothing is downloaded twice on what may be a thin line).
  const wholePiece = async (text, url, sec, ms) => {
    let t = 0;
    let dur = 0;
    for (const line of text.split("\n")) {
      const m = /^#EXTINF:([\d.]+)/.exec(line);
      if (m) { dur = parseFloat(m[1]) || 0; continue; }
      if (!line || line[0] === "#") continue;
      if (t + dur > sec) {
        try { await fetch(new URL(line, new URL(url, location.href)), { method: "HEAD", signal: AbortSignal.timeout(ms) }); } catch {}
        return;
      }
      t += dur;
    }
  };
  // true: the encode is on its way from `target` (or the player moved on
  // meanwhile); false: not to be had this way, nothing was changed.
  // `live`: the film plays on while the first piece of the new stream is made.
  const wholeAt = async (target, { live = false } = {}) => {
    const token = ++probeToken;
    probing = true;
    seekWait = { at: Date.now(), target };
    try {
      const url = wholeUrl();
      const r = await preflight(url, { fresh: true, hint: `at=${Math.max(0, Math.round(target))}` });
      if (exited || token !== probeToken) return true;
      if (!r.ok) {
        if (r.status === 404) wholeRefused.add(capH || 0); // (not asked again)
        return false;
      }
      const moving = live && !video.paused && !video.seeking && video.readyState >= 3;
      if (moving) {
        await wholePiece(r.text, url, target + 1, 8000);
        if (exited || token !== probeToken) return true;
      }
      const at = moving ? effTime() : target;
      if (live) holdNext = true;
      mark("path", { path: "jit", v: `h264${capH ? `-${capH}` : ""}`, from: Math.round(at) });
      usingTranscode = true;
      jitMode = true;
      jitFallback = null;
      currentV = "h264";
      streamOffset = 0;
      clockBase = 0;
      windowStart = 0;
      startHls(url, Math.max(0, at));
      return true;
    } finally {
      if (token === probeToken) {
        probing = false;
        seekWait = null;
      }
    }
  };

  // Restarts the transcode at a content time, but probes the playlist first: a point the server
  // cannot serve yet leaves the current playback alone. -> true when it switched.
  let probeToken = 0;
  const startTranscodeAt = async (
    target,
    v,
    { fallbackToZero = false, quiet = false, live = false } = {},
  ) => {
    if (onAir()) return false; // the TV plays its own stream (see `air`)
    if (nativeWhole(v || currentV)) {
      if (!quiet) spinner.classList.remove("hidden");
      if (await wholeAt(target, { live })) return true;
    }
    // `live`: a quality change onto an encode. The film plays on; the new stream begins three
    // seconds AHEAD and takes over when the playhead gets there. A paused or stalled film
    // changes on the spot.
    const liveMode = live && v === "h264";
    const moving = liveMode && !video.paused && !video.seeking && video.readyState >= 3;
    const ss = liveMode
      ? Math.max(0, moving ? Math.ceil(target + 3) : Math.floor(target))
      : Math.max(0, Math.floor(target) - 2);
    const token = ++probeToken;
    if (!quiet) spinner.classList.remove("hidden");
    // The CURRENT stream keeps loading while we probe: pausing it drained the buffer on a slow
    // seek. The server refuses to kill a job that was only just made, which covers the race.
    probing = true;
    seekWait = { at: Date.now(), target };
    try {
      // &seek=1: the viewer moved, so the server may re-create an offset it just retired.
      // hls.js loads the URL without it.
      // 
      // A library file has every offset on disk, so a refusal is the server for a moment
      // (restart, encoders busy): asked again a few times before the fall-back below would open
      // the film at 0:00. A torrent's refusal means the spot is not downloaded: asked once.
      const tries = isTorrent || !fallbackToZero ? [0] : [0, 2000, 4000, 8000];
      let res = null;
      for (const wait of tries) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        if (exited || token !== probeToken) return true;
        try { res = await fetch(`${transcodeUrl(ss, v || currentV)}&seek=1`); } catch { res = null; }
        if (exited || token !== probeToken) return true;
        if (res && (res.ok || res.status === 404)) break; // (404: this file cannot be served that way — no point asking again)
      }
      if (!res || !res.ok) throw new Error("not ready");
      // The probe above was the claim; a PTS-honest copy playlist's clock
      // rides its response headers.
      const clock = clockFromHeaders(res);
      let startAt = 0;
      if (liveMode) {
        // The claim has retired the old job on the server: stop the old
        // stream asking for more (it would only collect errors) and let it
        // play out what it already holds until the hand-over point.
        try { if (hls) hls.stopLoad(); } catch {}
        const t0 = Date.now();
        while (
          !exited && token === probeToken && !video.paused && !video.seeking &&
          video.readyState >= 3 && effTime() < ss - 0.05 && Date.now() - t0 < 6000
        ) await new Promise((r) => setTimeout(r, 50));
        if (exited || token !== probeToken) return true;
        // late to the hand-over (a slow probe): begin that far into the new stream
        startAt = effTime() - ss;
        if (!(startAt > 0 && startAt < 30)) startAt = 0;
        holdNext = true;
      }
      startTranscode(ss, v, { claimed: true, clock, startAt });
      return true;
    } catch {
      if (exited || token !== probeToken) return true;
      if (fallbackToZero) {
        // (a library film well into it is not sent back to 0:00 because the
        // server did not answer: the viewer is told, and Try again is there)
        if (!isTorrent && target > 30) {
          spinner.classList.add("hidden");
          holdNext = false;
          showErrorCard("The server didn't answer. Try again from the same spot, or go back.", () => { startTranscodeAt(target, v, { fallbackToZero: true }); });
          return true;
        }
        startTranscode(0, v);
        return true;
      }
      holdNext = false;
      spinner.classList.add("hidden");
      return false;
    } finally {
      if (token === probeToken) {
        probing = false;
        seekWait = null;
      }
    }
  };

  // Puts playback on the jit full-timeline stream at a content time: one complete playlist,
  // segments on demand, every later seek native. The video is copied, so only codecs this
  // device decodes qualify. false when jit cannot serve it and the caller keeps the offset
  // flow.
  // 
  // A library title on hls.js asks for the MASTER playlist (see ladderOn), which can also carry
  // the full encode as top rung and the other audio tracks. `lad` says how it starts:
  //   { startH }  automatic, beginning on that height (a slow line)
  //   { pick }    pinned by the viewer: 0 = original, 720, 480
  //   { plain }   the single playlist, no ladder
  const ladderEligible = () => canCap && !!item.id && (!nativeHlsOnly || ladderNative);
  let jitAsked = false; // the start has been through tryJitSwitch once
  const tryJitSwitch = async (fromSec, lad = null) => {
    if (onAir()) return true; // nothing to switch while the TV plays (and nothing to fall back to)
    // What was asked ahead (prestart) is for the start. Any later switch — a
    // step down, a quality pick, another audio track — asks the server anew.
    const atStart = !jitAsked;
    jitAsked = true;
    const isHevc =
      (item.video && item.video.codec === "hevc") || item.videoCodecHint === "hevc";
    const undecodable = !isTorrent && !!item.video && videoNeedsTranscode() && !codecCopyable(item.video);
    // the top rung: the file's video, or the encode when that cannot play here
    const top = undecodable || copyRefused ? "h264" : "copy";
    let useLadder = ladderEligible() && !(lad && lad.plain);
    // a height the viewer pinned (0 = original), or null for automatic
    const pinned = lad && typeof lad.pick === "number" ? lad.pick : null;
    const startH = (lad && lad.startH) || 0;
    // native HLS does not adapt across codec families, and cannot be pinned
    if (useLadder && nativeHlsOnly && (top !== "copy" || isHevc || pinned != null || !autoQuality)) useLadder = false;
    // A copied HEVC top over H.264 rungs is a ladder of two codecs. hls.js
    // changes codec between levels where the browser's MediaSource can
    // (SourceBuffer.changeType); without it, the single stream as before.
    if (useLadder && top === "copy" && isHevc && !ladderMixedOk()) useLadder = false;
    if (!useLadder) {
      // the single jit playlist, exactly as before the ladder
      if (copyRefused) return false; // jit IS a copy stream — escalations are one-way
      if (audioIdx > 0) return false; // the single playlist carries the first audio track only
      if (capH) return false; // jit copies the file's own video — a capped stream can't be one
      if (pinned || startH) return false; // a lower quality needs the ladder (or the rebuild)
    }
    if (isTorrent) {
      // The probe normalizes ffprobe's "matroska,webm" to "mkv"; accept both.
      if (!/matroska|mkv/i.test(item.container || "")) return false;
      if (!codecCopyable(item.video || {})) return false;
    } else if (undecodable && !useLadder) {
      return false; // truly undecodable here — needs the real h264 encode
    }
    const jitUrl = jitUrlFor(item, { isTorrent, nativeHls: nativeHlsOnly, isHevc, top, useLadder, audioIdx });
    {
      // (asked ahead by prestart when this is the start; asked here otherwise.
      // A torrent's playlist is never kept: its answer depends on the swarm.)
      let r = isTorrent
        ? await fetch(jitUrl, { cache: "no-store" }).then(async (x) => ({ ok: x.ok, text: x.ok ? await x.text() : "" })).catch(() => ({ ok: false, text: "" }))
        : await preflight(jitUrl, { fresh: !atStart });
      // The server is busy (503 with Retry-After: no encoder free). At a start that is a wait,
      // not a reason to try the other ways in, which need the same encoder: ask again when told
      // to, a few times. A 503 without Retry-After is a file with no index: nothing to wait
      // for.
      for (let i = 0; atStart && !(lad && lad.noWait) && !isTorrent && !r.ok && r.status === 503 && r.retryAfter > 0 && i < BUSY_RETRIES; i++) {
        const wait = Math.min(BUSY_WAIT_MAX_S, Math.max(1, r.retryAfter));
        mark("busy-wait", { n: i + 1, s: wait });
        await new Promise((res) => setTimeout(res, wait * 1000));
        if (exited) return true;
        r = await preflight(jitUrl, { fresh: true });
      }
      if (!r.ok) {
        // no ladder for this file right now (no encoder free, no index): the
        // single playlist is still worth asking where it could play
        if (useLadder && !pinned && !startH) return tryJitSwitch(fromSec, { plain: true });
        return false;
      }
      // the pinned quality has to be one of the rungs offered
      if (useLadder && pinned && !r.text.includes(`v=h264-${pinned}`)) return false;
      // ...and the lighter rung a slow line asked for must be in it. A master without one
      // (encoders busy) is the same single stream again: the caller keeps what it has, instead
      // of restarting it every ten seconds.
      if (useLadder && startH && !r.text.includes(`v=h264-${startH}`)) return false;
    }
    if (exited) return true; // switched-to-nothing: just don't start legacy
    mark("path", { path: useLadder ? "ladder" : "jit", from: fromSec || 0 });
    usingTranscode = true;
    jitMode = true;
    currentV = top === "h264" && useLadder ? "h264" : "copy";
    if (useLadder) capH = 0; // the ladder's levels are the quality now
    streamOffset = 0;
    clockBase = 0;
    windowStart = 0;
    // (refused later — see jitFallback: the file itself where it plays as it is,
    // else the offset stream this title took before the jit existed)
    jitFallback = {
      url: jitUrl,
      run: (at) => (fileDirectOk() ? backToFile(at) : startTranscodeAt(at, top === "h264" ? "h264" : "copy", { fallbackToZero: true, quiet: true, live: true })),
    };
    startHls(jitUrl, Math.max(0, fromSec || 0), useLadder ? { pick: pinned != null ? pinned : "auto", startH } : null);
    return true;
  };
  // Resume point: this exact file first, else the title's shared history. Baked into the
  // transcode's start for streams, a native seek for direct playback.
  const resumeAt = remoteStart && remoteStart.position > 0 ? Math.floor(remoteStart.position) : resumePoint(item, restart); // [phone-remote] a remote's position wins

  // What the probe found replaces the tag guess through the same fields library items carry, so
  // one set of rules decides for both. For torrents it is folded into
  // needsTranscode/transcodeV, which the torrent start below goes by.
  const applyProbe = (p) => {
    if (!p) return false;
    if (p.container) item.container = p.container;
    if (p.video) item.video = p.video;
    const a = (p.audioStreams || [])[0];
    if (a) item.audio = { codec: a.codec };
    // a choice of dubs: the settings menu lists them (one track = nothing to pick)
    if ((p.audioStreams || []).length > 1) item.audioTracks = p.audioStreams;
    return !!(p.video || a);
  };
  if (probeResult && isTorrent && applyProbe(probeResult)) {
    const needV = videoNeedsTranscode();
    const needA = audioNeedsRemux();
    item.needsTranscode = needV || needA;
    // Container-only problem with a decodable codec → COPY (repackage at
    // stream speed); the full encode only when the device truly can't decode.
    item.transcodeV = needV
      ? codecCopyable(item.video) ? "copy" : "h264"
      : needA ? "copy" : item.transcodeV;
  }

  // The one time the viewer hears about the line: it changed what they
  // watch. Automatic only (Data saver is their own choice), once a session,
  // and not for a day after OK (net.js slowNoteDue).
  const tellSlowLine = (h) => {
    if (dataMode() !== "auto" || !slowNoteDue()) return;
    slowNoteShown();
    toast(`Slow connection — playing at ${h}p so it doesn't stop. Settings → More settings → Internet changes that.`, "📶",
      { label: "OK", onClick: slowNoteDismissed });
  };
  // A slow line: try the capped stream first. The request below is the same
  // claim a seek makes; if the server can't do it (no ffmpeg, both encode
  // slots taken) the cap is dropped and the title plays the way it always did.
  let cappedStart = false;
  if (capH && ladderEligible() && !item._offline) {
    // The ladder first: the same stream, begun on the lighter level, and
    // free to climb when the line turns out better than it measured.
    const want = capH;
    const waiting = el("div", { class: "player" }, el("div", { class: "spinner" }));
    root.append(waiting);
    let ok = false;
    try { ok = await tryJitSwitch(resumeAt, { startH: want }); } catch {}
    waiting.remove();
    if (location.hash !== entryHash) return; // left while waiting
    if (ok && !exited) {
      mark("decision", { why: `slow line (${netTier()}) → ladder from ${want}p` });
      cappedStart = true;
      track("feat", { f: `quality_auto_${want}` });
      tellSlowLine(want);
    } else if (!ok) capH = want;
  }
  if (capH && !cappedStart) {
    const ss = Math.max(0, resumeAt - 2);
    // The overlay isn't built yet, and the server may take a few seconds to
    // produce the first segment: show a spinner meanwhile, and give up after
    // 25 s (the server itself abandons a job that hasn't started in 20).
    const waiting = el("div", { class: "player" }, el("div", { class: "spinner" }));
    root.append(waiting);
    const ctl = new AbortController();
    const giveUp = setTimeout(() => ctl.abort(), 25000);
    const capped = () => {
      mark("decision", { why: `slow line (${netTier()}) → ${capH}p` });
      cappedStart = true;
      bootCapped = true;
      track("feat", { f: `quality_auto_${capH}` });
      tellSlowLine(capH);
    };
    // an iPhone: the whole film's playlist at that height (wholeAt)
    try { if (nativeWhole("h264") && await wholeAt(resumeAt) && !exited && location.hash === entryHash) capped(); } catch {}
    if (!cappedStart && !exited && location.hash === entryHash) try {
      const res = await fetch(`${transcodeUrl(ss, "h264")}&seek=1`, { cache: "no-store", signal: ctl.signal });
      if (location.hash !== entryHash) { clearTimeout(giveUp); waiting.remove(); return; }
      if (res.ok && !exited) {
        startTranscode(ss, "h264", { claimed: true });
        capped();
      }
    } catch {}
    clearTimeout(giveUp);
    waiting.remove();
    if (location.hash !== entryHash) return; // left while waiting
    if (!cappedStart) capH = 0;
  }

  // The player's own screen comes after the start's decisions, and one of them may wait on the
  // server: a spinner after a moment, not a black page.
  let startWait = null;
  const startWaitTimer = setTimeout(() => {
    if (exited || location.hash !== entryHash || cappedStart) return;
    startWait = el("div", { class: "player player-starting" }, el("div", { class: "spinner" }));
    root.append(startWait);
  }, 600);
  const startWaitDone = () => {
    clearTimeout(startWaitTimer);
    if (startWait) { startWait.remove(); startWait = null; }
  };
  const usingRemux = audioNeedsRemux(); // library file with undecodable audio
  // The !isTorrent guards: torrents ALWAYS take their own branch below, also now that probe
  // data fills item.video/audio.
  if (cappedStart || exited) {
    // already playing the capped stream (or the player closed while asking)
  } else if (item._offline) {
    // The saved copy was made playable for this device (offline.js); play it.
    startDirect();
  } else if (!isTorrent && preparedFor(item, audioIdx)) {
    // Made overnight for a device like this one (preparedFor above): played as
    // the file — the decode-stall watchdog below still falls back to the live
    // conversion of the title's own file if this browser cannot after all.
    mark("decision", { why: `prepared overnight (${item.prepared.kind})` });
    item.videoUrl = item.prepared.url;
    startDirect();
  } else if (
    !isTorrent &&
    !nativeHlsOnly &&
    item.video && item.video.codec === "hevc" &&
    /mkv|matroska/i.test(item.container || "") &&
    codecCopyable(item.video)
  ) {
    mark("decision", { why: "hevc-in-mkv → copy first" });
    const jitOk = await tryJitSwitch(resumeAt);
    if (!jitOk) startTranscode(resumeAt, "copy");
  } else if (!isTorrent && videoNeedsTranscode()) {
    // A library file this device cannot play directly. When only the CONTAINER is the problem,
    // jit copies it onto the full timeline (fMP4 on an iPhone); the offset copy is the
    // fallback; what cannot be decoded gets the h264 encode.
    const copyOk = codecCopyable(item.video || {});
    const jitOk = copyOk ? await tryJitSwitch(resumeAt) : false;
    // About to encode live: is there a play-ready copy made at download time
    // (media/preconvert.js)? It starts at once and costs nothing. Anything but "ready" changes
    // nothing.
    let prepared = false;
    if (!jitOk && !copyOk) {
      try {
        const st = await api.offlineStatus(item.id, "1080", false);
        if (st && st.state === "ready" && st.url && !st.direct && !exited) {
          mark("decision", { why: "play-ready copy on the server" });
          item.videoUrl = st.url;
          prepared = true;
          startDirect();
        }
      } catch {}
    }
    // Still to be encoded live: as the top rung of a ladder when there can be
    // one (the whole film on one timeline, lighter rungs under it), else the
    // offset job as always.
    const ladOk = !jitOk && !prepared && !copyOk && ladderEligible() ? await tryJitSwitch(resumeAt) : false;
    const wholeOk = !jitOk && !prepared && !ladOk && !copyOk && nativeWhole("h264") ? await wholeAt(resumeAt) : false;
    if (!jitOk && !prepared && !ladOk && !wholeOk && !exited) startTranscode(resumeAt, copyOk ? "copy" : "h264");
  } else if (!isTorrent && usingRemux) {
    // Only the AUDIO cannot be decoded. Jit first (every seek native); a file without a usable
    // index (503) takes the offset copy, which also fixes the sound.
    const jitOk = await tryJitSwitch(resumeAt);
    if (!jitOk) {
      if (item.transcodeBase) startTranscode(resumeAt, "copy");
      else startHls(item.hlsUrl);
    }
  } else if (isTorrent && item.needsTranscode && item.transcodeBase) {
    // A torrent codec known not to decode here: resume at the saved position (prefetchRegion
    // warms the bytes), at 0 when the swarm cannot deliver in time. Jit first, for
    // probe-confirmed copy-safe MKVs only. A tick later, because it touches bindings made
    // further down.
    const jitOk = await tryJitSwitch(resumeAt);
    if (jitOk && resumeAt > 0)
      // Deferred a tick: prefetchRegion is declared further down this
      // function (same reason the legacy branch defers).
      setTimeout(() => {
        if (!exited) prefetchRegion(resumeAt); // fire-and-forget warmup
      }, 0);
    if (!jitOk) {
      if (resumeAt > 0) {
        setTimeout(() => {
          if (exited) return;
          prefetchRegion(resumeAt); // fire-and-forget warmup
          startTranscodeAt(resumeAt, item.transcodeV, { fallbackToZero: true });
        }, 0);
      } else {
        startTranscode(0, item.transcodeV);
      }
    }
  } else if (!isTorrent && audioIdx === 0 && streamBeatsFile(item, nativeHlsOnly)) {
    // A long index on a thin line (streamBeatsFile): the stream, its video
    // untouched; the file itself if the stream cannot be had.
    mark("decision", { why: `index ${Math.round(item.index.bytes / 1e5) / 10} MB on ${lineKbps()} kbit/s → stream` });
    const jitOk = await tryJitSwitch(resumeAt, { plain: true });
    if (!jitOk) startDirect();
  } else if (!isTorrent && audioIdx === 0 && !capH && copyBeatsFile(item, nativeHlsOnly)) {
    // The film's own picture as the jit stream (copyBeatsFile): a deep buffer,
    // nothing encoded. The file itself when the server would rather not (no
    // index, busy): no waiting for it.
    mark("decision", { why: `line ${lineKbps() || "unknown"} kbit/s vs the film's busy stretches (~${Math.round((fileKbps || 0) * FILM_PEAK_RATIO)}) → its own picture as a stream` });
    const jitOk = await tryJitSwitch(resumeAt, { plain: true, noWait: true });
    if (jitOk) copyFirstUrl = stall.url;
    else startDirect();
  } else {
    startDirect();
  }
  startWaitDone();

  // Falls back to the server's transcode when direct playback cannot be decoded: a hard error,
  // or data ahead with the clock frozen. Resumes from here. (needsTranscode torrents start on
  // the transcode a tick later, so they are excluded by name.)
  const canFallback =
    !usingTranscode &&
    !!item.transcodeBase &&
    !(isTorrent && item.needsTranscode);
  let stallTimer = null;
  let switchedToTranscode = false;
  const fallbackToTranscode = () => {
    if (switchedToTranscode || !canFallback || onAir()) return;
    switchedToTranscode = true;
    if (stallTimer) {
      clearInterval(stallTimer);
      stallTimer = null;
    }
    // A direct-play stall is mostly the container or the audio track, not the video: the copy
    // remux fixes those, and if it was the video after all, the media-error rule goes from copy
    // to h264.
    const wantV = !copyRefused && item.video && codecCopyable(item.video) ? "copy" : "h264";
    toast(
      wantV === "copy"
        ? "Repackaging this stream for your device…"
        : "This encode won't decode here — switching to transcode…",
      "⚙️",
    );
    reportMark("client_switch", { reason: "decode-stall", to: wantV, position: effTime() });
    // Resume from where the direct stream died (those bytes are downloaded —
    // we were just playing them); fall back to 0 only if the seek-job fails.
    const at = effTime();
    if (wantV === "copy") {
      tryJitSwitch(at).then((ok) => {
        if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
      });
    } else {
      startTranscodeAt(at, "h264", { fallbackToZero: true });
    }
  };

  if (canFallback) {
    let lastCT = -1,
      stalls = 0;
    stallTimer = setInterval(() => {
      // (the TV's clock is not this device's decoder; after an error the clock stands still
      // until the retry, with what was loaded still there)
      if (exited || switchedToTranscode || onAir() || errorPausedAt) return;
      const ct = video.currentTime;
      const ranges = [];
      for (let i = 0; i < video.buffered.length; i++) ranges.push([video.buffered.start(i), video.buffered.end(i)]);
      // frozen clock WITH data waiting at the playhead = decode stall (not a
      // peer stall, not a seek still fetching its spot) — playstart.js
      if (decodeStalled({ ranges, ct, lastCT, paused: video.paused, seeking: video.seeking, readyState: video.readyState })) {
        if (++stalls >= 3) { mark("stall-switch", { at: ct }); fallbackToTranscode(); } // ~3s
      } else {
        stalls = 0;
      }
      lastCT = ct;
    }, 1000);
  }

  // Keeps the server's half alive while the player is open, also PAUSED, when nothing else asks
  // for anything: a torrent is evicted after 30 min untouched, and ffmpeg stops 2.5 min after
  // its last segment request. Asking for the playlist marks the job in use and revives a reaped
  // one.
  const keepAlive = setInterval(() => {
    if (exited) return;
    if (isTorrent && item.infoHash)
      fetch(`/api/torrents/status/${item.infoHash}`).catch(() => {});
    // Never ping the old offset mid-seek — that request would supersede the
    // job the seek is waiting on.
    if (usingTranscode && !probing && !jitMode)
      fetch(transcodeUrl(streamOffset, currentV), { cache: "no-store" }).catch(
        () => {},
      );
  }, 60000);

  // Silent-audio watchdog: AC-3/DTS nobody advertised plays without sound. No decoded audio
  // bytes after ~6 s of playing: switch to the audio-only transcode, same position.
  let audioProbe = null;
  if (canFallback) {
    audioProbe = setInterval(() => {
      if (exited || usingTranscode || switchedToTranscode) {
        clearInterval(audioProbe);
        return;
      }
      // 3s of REAL playback is plenty for the audio pipeline to have decoded
      // its first bytes if it ever will — the old 6s threshold just meant 6
      // silent seconds before the inevitable switch (S0 measured 6.8s).
      if (video.paused || video.currentTime < 3) return;
      // on a TV nothing is decoded here: zero bytes says nothing (asked again after)
      if (onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
      clearInterval(audioProbe); // one-shot: decide once real playback ran
      const dec = video.webkitAudioDecodedByteCount;
      if (typeof dec === "number" && dec === 0) {
        switchedToTranscode = true;
        if (stallTimer) {
          clearInterval(stallTimer);
          stallTimer = null;
        }
        toast("This encode's audio can't play here — switching sound…", "🔇");
        reportMark("client_switch", { reason: "silent-audio", to: "copy", position: effTime() });
        startTranscodeAt(effTime(), "copy", { fallbackToZero: true });
      }
    }, 1000);
  }

  // A late probe answer (cold swarm): once the real codecs are known, the path is corrected now
  // instead of waiting for the watchdog.
  if (probeP) {
    probeP.then((p) => {
      if (exited) return;
      if (!applyProbe(p)) return;
      // usingTranscode is checked BEFORE switchedToTranscode: a transcode
      // the audio watchdog already switched to still deserves its upgrade
      // (h264→copy, copy→jit) now that the real codecs are known.
      if (usingTranscode) {
        // Started on the tag guess, before the truth arrived. Two corrections: a full h264
        // encode of a codec this device decodes becomes the copy; an offset copy whose file jit
        // can serve becomes the jit stream (same picture, native seeks). Never after this
        // device refused a copy (copyRefused).
        if (currentV === "h264" && !capH && !copyRefused && codecCopyable(item.video)) {
          toast("This device can play this video — switching to the fast path…", "⚡");
          reportMark("client_switch", { reason: "probe-upgrade", to: "copy", position: effTime() });
          const at = effTime();
          tryJitSwitch(at).then((ok) => {
            if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
          });
        } else if (currentV === "copy" && !jitMode) {
          const at = effTime();
          tryJitSwitch(at).then((ok) => {
            if (ok) reportMark("client_switch", { reason: "probe-jit", to: "jit", position: at });
          });
        }
        return;
      }
      if (switchedToTranscode) return; // a direct→transcode switch is in flight
      if (videoNeedsTranscode()) {
        const wantV = codecCopyable(item.video) ? "copy" : "h264";
        switchedToTranscode = true;
        if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
        toast(
          wantV === "copy"
            ? "Repackaging this stream for your device…"
            : "This encode won't decode here — switching to transcode…",
          "⚙️",
        );
        reportMark("client_switch", { reason: "probe-video", to: wantV, position: effTime() });
        const at = effTime();
        if (wantV === "copy") {
          tryJitSwitch(at).then((ok) => {
            if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
          });
        } else {
          startTranscodeAt(at, wantV, { fallbackToZero: true });
        }
      } else if (audioNeedsRemux()) {
        switchedToTranscode = true;
        if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
        toast("This encode's audio can't play here — switching sound…", "🔇");
        reportMark("client_switch", { reason: "probe-audio", to: "copy", position: effTime() });
        const at = effTime();
        tryJitSwitch(at).then((ok) => {
          if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
        });
      }
    });
  }

  for (const [i, t] of (item.subtitles || []).entries()) {
    const track = el("track", {
      kind: "subtitles",
      label: t.label || `Track ${i + 1}`,
      "data-src": t.url,
    });
    armTrackOffset(track);
    video.append(track);
  }

  const flash = el("div", { class: "player-flash" });
  const spinner = el("div", { class: "spinner hidden" });
  const skipIndicator = el("div", { class: "skip-indicator" });

  // Torrent buffering overlay (connecting to peers -> buffering)
  const torrentStatus = el(
    "div",
    { class: "torrent-status hidden" },
    el("div", {
      class: "spinner",
      style: { position: "static", margin: "0 auto 16px" },
    }),
    el("div", { class: "torrent-status-title" }, "Connecting to peers…"),
    el("div", { class: "torrent-status-sub" }, ""),
    el("button", {
      class: "btn focusable",
      style: { marginTop: "22px" },
      html: icons.back + "<span>Back</span>",
      onclick: () => exit(),
    }),
  );

  const scrubFill = el("div", {
    class: "scrubber-fill",
    style: { width: "0%" },
  });
  const scrubBuffer = el("div", {
    class: "scrubber-buffer",
    style: { width: "0%" },
  });
  // The time under the pointer, and — once the server has made them
  // (media/scrubsprites.js) — the picture at that second above it.
  const scrubThumb = el("div", { class: "scrub-thumb", "aria-hidden": "true" });
  const scrubTipTime = el("span", { class: "scrub-tip-time" });
  const scrubTip = el("div", { class: "scrub-tip hidden" }, scrubThumb, scrubTipTime);
  let scrubIdx = null;
  // (its timers are cleared when the player goes: a timer holds the player)
  const scrubTimers = [];
  // (library files only: a stream, a saved copy and a file of this device have none)
  if (item.id && !isTorrent && !item._offline && !item._local) {
    const askScrub = () => api.scrubIndex(item.id).then((r) => {
      if (exited) return null;
      scrubIdx = readScrubIndex(r);
      // the first sheet now, the rest a moment later: the first drag has a picture
      if (scrubIdx) {
        const warm = (u) => { const img = new Image(); img.decoding = "async"; img.src = u; };
        scrubIdx.sheets.forEach((u, n) => { if (n) scrubTimers.push(setTimeout(() => { if (!exited) warm(u); }, 1500 + n * 300)); else warm(u); });
      }
      return scrubIdx;
    }).catch(() => null);
    // once at the start, and once more a minute in (a title that just landed
    // may get its pictures while it plays)
    askScrub().then((x) => { if (!x && !exited) scrubTimers.push(setTimeout(() => { if (!exited && !scrubIdx) askScrub(); }, 60 * 1000)); });
  }
  const THUMB_W = () => (window.innerWidth <= 560 ? 144 : 192);
  // Show the tip at fraction `frac` of the bar (t seconds).
  const showScrubTip = (frac, t) => {
    scrubTipTime.textContent = fmtClock(t);
    const css = scrubIdx ? thumbCss(scrubIdx, t, THUMB_W()) : null;
    if (css) {
      scrubThumb.style.width = `${css.width}px`;
      scrubThumb.style.height = `${css.height}px`;
      scrubThumb.style.backgroundImage = `url("${css.url}")`;
      scrubThumb.style.backgroundSize = css.size;
      scrubThumb.style.backgroundPosition = css.position;
      scrubTip.classList.add("has-thumb");
      const w = scrubber.getBoundingClientRect().width || 0;
      scrubTip.style.left = w ? `${thumbLeft(frac, w, css.width + 8)}px` : `${frac * 100}%`;
    } else {
      scrubTip.classList.remove("has-thumb");
      scrubTip.style.left = `${frac * 100}%`;
    }
    scrubTip.classList.remove("hidden");
  };
  // Landmarks on the track — where the intro ends, where the credits start —
  // drawn as ticks, and felt as a tap on a phone when a drag crosses one.
  const scrubMarks = el("div", { class: "scrubber-marks", "aria-hidden": "true" });
  const scrubber = el(
    "div",
    { "data-ui": "player.scrub", class: "scrubber focusable", tabindex: "0", "aria-label": "Seek" },
    el("div", { class: "scrubber-track" }, scrubBuffer, scrubFill, scrubMarks),
    scrubTip,
  );
  const timeNow = el("span", {}, "0:00");
  const timeLeft = el("span", {}, "");
  // How much of the video is buffered ahead — most useful while a torrent
  // fills in. Hidden once fully buffered.
  const bufferPct = el("span", { class: "buffer-pct" }, "");

  // [analytics] which control each bar button is (docs/analytics.md); play/pause and the ±10 s buttons are counted where they act
  const PLAYER_UI = { Subtitles: "player.subtitles.open", Speed: "player.speed.open", Settings: "player.settings.open", "Watch together": "player.party", "X-Ray": "player.xray" }; // data-ui
  Object.assign(PLAYER_UI, { "Next episode": "player.next", Fullscreen: "player.fullscreen", "Picture in picture": "player.pip", AirPlay: "player.airplay", Mute: "player.mute" }); // data-ui
  const btn = (name, html, onclick, cls = "") =>
    el("button", {
      "data-ui": PLAYER_UI[name] || null,
      class: `pbtn focusable ${cls}`,
      html,
      "aria-label": name,
      onclick,
    });

  const playBtn = btn("Play/Pause", icons.pause, () => togglePlay(), "big");
  const ccBtn = btn("Subtitles", icons.cc, () => toggleMenu("cc"));
  const speedBtn = btn("Speed", icons.speed, () => toggleMenu("speed"));
  const gearBtn = btn("Settings", icons.gear, () => toggleMenu("settings"));
  // (a drawn icon like its neighbours — the 👥 emoji was a purple, smaller glyph in a row of white ones)
  const partyBtn = btn("Watch together", '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>', () => togglePartyPanel());
  // X-Ray over the film: the picture pauses, a sheet rises with who is in
  // this episode / film, who made it and how it is rated (js/xray.js — the
  // same panel as the title page's), and closing it picks the film back up.
  let xraySheet = null;
  let xrayResume = false;
  let xrayImdb = item.imdbId || null;
  const closeXray = () => {
    if (!xraySheet) return;
    const sheet = xraySheet;
    xraySheet = null;
    popScope(sheet);
    sheet.classList.remove("in");
    setTimeout(() => sheet.remove(), 280);
    if (xrayResume && !exited) video.play().catch(() => {});
    xrayResume = false;
  };
  const openXray = async () => {
    if (xraySheet) return closeXray();
    const show = !!item.showId || (item.season && item.episode);
    // a saved copy carries its own X-Ray (offline.js extrasFor)
    if (!xrayImdb && item._offline && item.xray) xrayImdb = item.xray.imdbId;
    if (!xrayImdb) {
      try {
        const r = await api.imdbFor(show ? "show" : "movie", show ? item.showTitle || item.title : item.title, item.year);
        xrayImdb = (r && r.imdbId) || null;
      } catch {}
    }
    if (!xrayImdb) return toast("No X-Ray for this one — it isn't matched to a known title", "🔍");
    const { xrayPanel } = await import("../xray.js");
    if (exited || xraySheet) return;
    // in a watch party a pause is everyone's pause — leave the film running there
    xrayResume = !video.paused && !party.current;
    if (xrayResume) video.pause();
    track("feat", { f: "xray_player" });
    const sheet = (xraySheet = el("div", { class: "xray-sheet", onclick: (e) => { if (e.target === sheet) closeXray(); } },
      xrayPanel({
        type: show ? "series" : "movie",
        imdbId: xrayImdb,
        season: item.season,
        episode: item.episode,
        keys: [item.id, item.showId].filter(Boolean),
        onClose: closeXray,
        closeLabel: "Back to watching",
        link: false,
        fallback: item._offline && item.xray ? item.xray.data : null,
      })));
    // (Back / Escape is handled by the player's own Back handler — see onBack —
    // so a remote's Back button closes the sheet too.)
    overlay.append(sheet);
    pushScope(sheet);
    requestAnimationFrame(() => sheet.classList.add("in"));
    setTimeout(() => sheet.classList.add("in"), 60); // (a hidden tab runs no animation frames)
  };
  const xrayBtn = btn("X-Ray", icons.xray, () => openXray());
  // Next episode (elia, 2026-10-07): there from the start of an episode that
  // has one, not only as the Up next card at the credits — which can be
  // dismissed, and which is no help to someone who wants the next one now.
  let nextKnown = null;
  const nextBtn = btn("Next episode", icons.next, () => { if (nextKnown) goNext(nextKnown); }, "next-btn hidden");
  const fsBtn = btn("Fullscreen", icons.fullscreen, () => toggleFullscreen());
  // Picture in picture: the film in a floating window over other apps and
  // tabs. The standard API on desktop and Android; Safari's own on iPhone and
  // iPad (where it also keeps playing when you leave the app).
  const pipOk = () =>
    (document.pictureInPictureEnabled && !video.disablePictureInPicture) ||
    (typeof video.webkitSupportsPresentationMode === "function" && video.webkitSupportsPresentationMode("picture-in-picture"));
  const togglePip = async () => {
    try {
      if (document.pictureInPictureElement) return await document.exitPictureInPicture();
      if (video.webkitPresentationMode === "picture-in-picture") return video.webkitSetPresentationMode("inline");
      if (video.requestPictureInPicture) await video.requestPictureInPicture();
      else if (video.webkitSetPresentationMode) video.webkitSetPresentationMode("picture-in-picture");
      track("feat", { f: "pip" });
    } catch {
      toast("Picture in picture isn't available right now", "⚠️");
    }
  };
  const pipBtn = btn("Picture in picture", icons.pip, () => togglePip(), "pip-btn hidden");
  // offered once the video can actually do it (metadata has to be in)
  const offerPip = () => { try { pipBtn.classList.toggle("hidden", !pipOk()); } catch {} };
  video.addEventListener("loadedmetadata", offerPip);
  video.addEventListener("webkitpresentationmodechanged", offerPip);
  // Leaving the tab or the app moves the film into the floating window, where the browser
  // offers that: this property, and Chromium's "enterpictureinpicture" action with the Media
  // Session handlers below.
  try {
    if ("autoPictureInPicture" in video) video.autoPictureInPicture = true;
  } catch {}
  // AirPlay (Safari): the why and the how are in js/airplay.js. This takes what was playing
  // here off the element while the TV plays.
  const airLeave = () => {
    const snap = {
      hls: !!hls,
      url: stall.url,
      lad: stall.lad ? (hls ? ladderNow() : stall.lad) : null,
      usingTranscode, jitMode, currentV,
      src: hls ? null : video.getAttribute("src"),
    };
    ++hlsGen; // every callback of the stream being left stands down
    clearTimeout(hlsRecoverTimer);
    if (hls) {
      try { hls.destroy(); } catch {}
      hls = null;
    }
    usingTranscode = false;
    jitMode = false;
    ladderAsked = false;
    ladderOn = false;
    streamOffset = 0;
    clockBase = 0;
    windowStart = 0;
    stall.url = null;
    stall.lad = null;
    stall.hold = null;
    try { spinner.classList.add("hidden"); stopTorrentOverlay(); } catch {}
    return snap;
  };
  // …and put back, at the position the TV reached.
  const airBack = (snap, pos, playing) => {
    if (exited) return;
    excuseUntil = Date.now() + 15000;
    watchFrom = Date.now() + 6000;
    // the film comes back where the TV got to: not the saved resume point,
    // and no resume card (the loadedmetadata handler, see quietLoad)
    quietLoad = true;
    video.addEventListener("loadedmetadata", () => { quietLoad = false; }, { once: true });
    // a paused TV comes back paused
    // (the stream's own start plays it: that first play only — a press on
    // Play a little later is the viewer's)
    if (!playing) {
      const stop = () => { try { video.pause(); } catch {} };
      video.addEventListener("playing", stop, { once: true });
      setTimeout(() => video.removeEventListener("playing", stop), 8000);
    }
    if (snap && snap.url && snap.jitMode) {
      usingTranscode = true;
      jitMode = true;
      currentV = snap.currentV;
      startHls(snap.url, pos, snap.lad);
    } else if (snap && snap.usingTranscode) {
      // an offset job: a new one at this position
      startTranscodeAt(pos, snap.currentV, { fallbackToZero: true });
    } else if (snap && snap.url) {
      startHls(snap.url, pos); // the compat remux: one playlist from the start
    } else {
      const src = (snap && snap.src) || item.videoUrl;
      video.addEventListener("loadedmetadata", () => {
        try { video.currentTime = pos; } catch {}
        if (playing) tryPlay();
      }, { once: true });
      video.src = airSrc(src);
    }
  };
  // The same stream at another address (js/airplay.js): the element is re-pointed where it is,
  // playing or paused as it was. Clock, subtitles and stream state stay.
  const repoint = (url, { mediaPos = null, play = false } = {}) => {
    if (exited || hls || !url) return false;
    const pos = mediaPos != null ? mediaPos : video.currentTime || 0;
    const playing = play || !video.paused;
    // this stream's timeline was there already: a reload, not its start
    // (before that, the start's own resume seek is still to come, and stays)
    const known = video.readyState >= 1;
    excuseUntil = Math.max(excuseUntil, Date.now() + 15000);
    watchFrom = Math.max(watchFrom, Date.now() + 6000);
    if (known) quietLoad = true;
    video.addEventListener("loadedmetadata", () => {
      quietLoad = false;
      try { if (pos > 0.5 && Math.abs((video.currentTime || 0) - pos) > 0.5) video.currentTime = pos; } catch {}
    }, { once: true });
    video.src = url;
    if (playing || (!known && !playBlocked)) tryPlay();
    return true;
  };
  const airRetarget = (url) => {
    if (onAir()) return false;
    const ok = repoint(url);
    if (ok) mark("airplay", { did: /\/air\//.test(url) ? "twin" : "plain" });
    return ok;
  };
  const airBtn = btn("AirPlay", icons.airplay, () => { if (air) air.pick(); }, "airplay-btn hidden");
  air = item._local ? null : createAirplay({
    video,
    item,
    link: (p) => api.airplayLink(p, state.profile && state.profile.id),
    hooks: {
      pos: () => effTime(),
      audioIdx: () => audioIdx,
      // (declared with the subtitle menu further down)
      subIdx: () => { try { return activeTrack; } catch { return -1; } },
      // the plain address on the element (hls.js's MediaSource is none)
      src: () => {
        if (hls) return null;
        const s = video.getAttribute("src");
        return s && !/^blob:/i.test(s) ? s : null;
      },
      retarget: airRetarget,
      leave: airLeave,
      back: airBack,
      toast: (text, icon, action) => toast(text, icon, action || null),
      track: (f) => track("feat", { f }),
      onAvailable: (on) => { try { airBtn.classList.toggle("hidden", !on); } catch {} },
      onActive: (on) => { try { airBtn.classList.toggle("active", on); } catch {} },
    },
  });
  if ((item.subtitles || []).length === 0) ccBtn.classList.add("hidden");

  const muteBtn = btn("Mute", icons.volume, () => toggleMute());
  const volSlider = el("input", {
    type: "range",
    class: "vol-slider focusable",
    min: "0",
    max: "100",
    value: String(Math.round(playerPrefs.get("volume", 1) * 100)),
    "aria-label": "Volume",
  });
  video.volume = playerPrefs.get("volume", 1);
  // muted stays muted into the next episode and the next film (it used to be
  // forgotten on every new playback while the volume was kept)
  if (playerPrefs.get("muted", false)) video.muted = true;

  const menuHost = el("div");
  // what the subtitle Resync is doing, and what it found (resyncSubs below)
  const resyncPill = el("div", { class: "sub-resync hidden", role: "status", "aria-live": "polite" });

  // Watch party: the pill (you're in one, how many) and the panel (code, people, Leave). Driven
  // by the party section further down.
  const partyPill = el("button", { "data-ui": "player.party", class: "party-pill focusable hidden", onclick: () => togglePartyPanel() });
  const partyPanel = el("div", { class: "party-panel hidden" });
  // "Waiting for Dana…", the faces people send, and the big "Tap to join in"
  // for a browser that would not start the film by itself (bound below)
  const waitPill = el("div", { class: "party-wait hidden", role: "status" });
  const reactLayer = el("div", { class: "party-reactions", "aria-live": "polite" });
  let tapJoinPress = () => {};
  const tapJoin = el("button", { "data-ui": "player.party.tapjoin", class: "party-tapjoin focusable hidden", onclick: () => tapJoinPress() }, el("span", { class: "party-tapjoin-icon" }, "▶"), el("span", {}, "Tap to join in"));
  let togglePartyPanel = () => {}; // bound below, once the video exists

  const overlay = el(
    "div",
    // (data-here: this plays from the device itself — the "No connection" line has nothing to say over it)
    { class: "player", "data-here": item._offline || item._local ? "1" : null },
    video,
    spinner,
    torrentStatus,
    flash,
    skipIndicator,
    el(
      "div",
      { class: "player-top" },
      btn("Back", icons.back, () => exit()),
      el(
        "div",
        {},
        el("div", { class: "player-title" }, title),
        subtitleText && el("div", { class: "player-subtitle" }, subtitleText),
        isTorrent && el("span", { class: "torrent-badge" }, "TORRENT"),
        item._local && el("span", { class: "torrent-badge local-badge", title: "Playing from this device — nothing is uploaded" }, "ON THIS DEVICE"),
        // the pill up top says what matters while watching: resolution,
        // HDR flavour, sound — not the codec or that there are subtitles
        formatRow(item, { max: 3, codec: false, subs: false }),
      ),
      partyPill,
    ),
    el(
      "div",
      { class: "player-bottom" },
      // One row: time, timeline, time left.
      el("div", { class: "scrub-row" }, timeNow, scrubber, timeLeft),
      el(
        "div",
        { class: "player-controls" },
        // three groups: transport, volume, tools — the classic look lays
        // them out left-to-right, the glass dock puts the transport in the
        // middle with volume left and tools right
        el("div", { class: "pc-transport" },
          btn("Back 10 seconds", icons.back10, () => skip(-1)),
          playBtn,
          btn("Forward 10 seconds", icons.forward10, () => skip(1)),
          nextBtn),
        el("div", { class: "vol-group" }, muteBtn, volSlider),
        el("div", { class: "player-spacer" }),
        // (a file from this device: no Watch together, X-Ray or AirPlay — each
        // needs the server to have the film)
        el("div", { class: "pc-tools" }, ccBtn, speedBtn, item._offline && !item.xray ? null : xrayBtn, item._local ? null : partyBtn, gearBtn, pipBtn, item._local ? null : airBtn, fsBtn),
      ),
    ),
    menuHost,
    partyPanel,
    waitPill,
    reactLayer,
    tapJoin,
    resyncPill,
  );

  root.append(overlay);
  // The controls are glass over a moving picture: each one takes the tint
  // the frame behind it calls for (glassTone.js), a couple of times a second
  // while they are showing.
  followVideo(
    video,
    overlay,
    ".player-top > div, .player-top .pbtn, .player-bottom, .party-panel:not(.hidden), .party-pill, .upnext, .resume-card, .quality-pill",
    { active: () => !exited && (!overlay.classList.contains("controls-hidden") || !partyPanel.classList.contains("hidden")) },
  );
  pushScope(overlay);
  // The dock's real height as --dock-h: it is one row or two, and what floats above it (menus,
  // Up next, Skip intro, the resume card) positions against this in CSS.
  const dockEl = overlay.querySelector(".player-bottom");
  const paintDockH = () => overlay.style.setProperty("--dock-h", `${dockEl.offsetHeight || 0}px`);
  const dockRO = window.ResizeObserver ? new ResizeObserver(paintDockH) : null;
  if (dockRO) dockRO.observe(dockEl);
  else window.addEventListener("resize", paintDockH);
  paintDockH();
  const activityLabel = isEpisode
    ? `${item.showTitle} S${item.season}E${item.episode}`
    : item.title;
  // (a file from this device is nobody's business on the server's live view)
  if (!item._local) reportActivity("Watching", activityLabel);

  // ---------- playback state ----------
  let activeTrack = -1;
  // Whether the automatic "subtitles on by default" pick has already happened.
  // It must run once per title, not on every media (re)load, or a viewer who
  // turned subtitles off would have them switched back on by the next seek.
  let autoSubsApplied = false;
  // A track chosen in the menu in this session: from then on nothing switches
  // tracks by itself (not even to a newly ★ one — subtitle_sync below).
  let subsPickedByHand = false;
  let controlsTimer = null;
  let saveTimer = null;
  let upNextShown = false;
  let torrentPoll = null;
  // Fraction of the FILE the server has (1 for library files on disk; for
  // torrents, the swarm download progress) — drives the "% loaded" label.
  let serverLoaded = isTorrent ? null : 1;
  let statusPoll = null;
  // Torrent buffering overlay controls — reused for the initial buffer AND any
  // mid-playback re-buffer, so peers/speed are always shown while waiting.
  let startTorrentOverlay = () => {};
  let stopTorrentOverlay = () => {};
  let rebufferTimer = null;

  // ---------- torrent buffering feedback ----------
  const fmtSpeed = (bytesPerSec) => {
    if (!bytesPerSec) return "";
    const mb = bytesPerSec / 1024 / 1024;
    return mb >= 1
      ? `${mb.toFixed(1)} MB/s`
      : `${Math.round(bytesPerSec / 1024)} KB/s`;
  };

  if (isTorrent && item.infoHash) {
    const sub = torrentStatus.querySelector(".torrent-status-sub");
    const titleEl = torrentStatus.querySelector(".torrent-status-title");
    let everPlayed = false;
    let lastPolledTime = 0; // to detect real progress between polls
    // mini-pill ETA accounting (see the mini block below)
    let seekEtaAnchor = 0;
    let seekBytesSince = 0;
    let seekLastTick = 0;
    let readySecLast = 0;

    const refresh = async () => {
      if (exited) return;
      // Enough is decoded to play: this overlay must go, also when the film waits for the
      // VIEWER (autoplay blocked), or it covers the play button. But while a far seek holds the
      // picture it is the only thing telling the viewer anything, so then it stays.
      if (!seekWait) {
        if (video.readyState >= 3) {
          stopTorrentOverlay();
          return;
        }
        // …and if the picture is demonstrably MOVING, believe that over
        // readyState: it can under-report mid-rebuffer, which left this overlay
        // covering a film that was actually playing.
        if (!video.paused && video.currentTime > lastPolledTime + 0.2) {
          lastPolledTime = video.currentTime;
          stopTorrentOverlay();
          return;
        }
      }
      lastPolledTime = video.currentTime;
      torrentStatus.classList.remove("hidden");
      try {
        const st = await api.torrentStatus(item.infoHash);
        serverLoaded = st.progress || 0;
        // Nobody is sharing this source: the next one from the sources list,
        // by itself (playstart.js deadSource) — instead of a minute and a half
        // of "Connecting to peers…" for a source that was never going to play.
        if (!everPlayed && !seekWait && Array.isArray(item._alts) && item._alts.length && deadSource({ elapsedMs: performance.now() - t0, peers: st.peers, progress: st.progress, everPlayed })) {
          const [next, ...rest] = item._alts;
          if (next && next.id && next.id !== item.id) {
            next._alts = rest;
            mark("source-fallback", { from: String(item.infoHash || "").slice(0, 8), peers: st.peers || 0 });
            try { fetch(`/api/torrents/perf-mark/${item.infoHash}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "source_fallback", ms: Math.round(performance.now() - t0), to: next.infoHash }) }).catch(() => {}); } catch {}
            toast(`Nobody is sharing that copy right now — trying ${next.quality ? `another ${next.quality}` : "another one"}`, "🔁");
            state.pendingItems[next.id] = next;
            goPlay(`#/play/${next.id}`);
            return;
          }
        }
        // What the current path really is, in words: usingTranscode is the live state,
        // item.needsTranscode only the guess before the start.
        const onTranscode = usingTranscode || switchedToTranscode;
        const pathWords = onTranscode
          ? currentV === "copy"
            ? "converting sound only"
            : "re-encoding for this device"
          : "direct stream";
        // Seconds of video actually ready to play — what the user cares about,
        // not the scattered whole-torrent download %.
        const readySec = video.buffered.length
          ? Math.max(
              0,
              Math.round(
                video.buffered.end(video.buffered.length - 1) -
                  video.currentTime,
              ),
            )
          : 0;
        // A far seek on a cold source can take a minute or more: say so, and for how long
        // already.
        const waiting = seekWait
          ? ` · skipping to ${fmtClock(seekWait.target)} (${fmtClock(Math.round((Date.now() - seekWait.at) / 1000))})`
          : "";
        if (st.peers > 0) {
          titleEl.textContent = seekWait
            ? "Fetching that part of the stream…"
            : everPlayed
              ? "Re-buffering…"
              : onTranscode
                ? "Preparing stream…"
                : "Buffering…";
          const parts = [`${st.peers} peer${st.peers === 1 ? "" : "s"}`];
          // Show download speed only while actually downloading. When the file
          // is (near) complete the speed is 0 by nature — showing "0 MB/s"
          // looks broken; the real wait is the transcode, so say "downloaded".
          const downloaded = (st.progress || 0) >= 0.99;
          if (st.downloadSpeed > 30000) parts.push(fmtSpeed(st.downloadSpeed));
          else if (downloaded) parts.push("downloaded");
          parts.push(pathWords);
          parts.push(
            readySec > 0
              ? `${readySec}s of video ready`
              : "getting the first frames…",
          );
          readySecLast = readySec;
          sub.textContent = parts.join(" · ") + waiting;
        } else {
          titleEl.textContent = seekWait
            ? "Fetching that part of the stream…"
            : "Connecting to peers…";
          sub.textContent =
            (seekWait ? "waiting on the swarm" : "This can take a moment") +
            waiting;
        }
        // Once the picture has shown, a small pill above the controls instead of the full
        // overlay: destination, speed, and a rough countdown (the download rate against ~24 MB
        // for the target region).
        torrentStatus.classList.toggle("mini", everPlayed);
        if (everPlayed) {
          const speed = st.downloadSpeed || 0;
          const now = Date.now();
          if (seekWait) {
            if (seekEtaAnchor !== seekWait.at) {
              seekEtaAnchor = seekWait.at;
              seekBytesSince = 0;
              seekLastTick = now;
            }
            seekBytesSince += speed * Math.max(0, (now - seekLastTick) / 1000);
            seekLastTick = now;
            const NEED = 24 * 1024 * 1024;
            const remaining = NEED - seekBytesSince;
            const eta =
              remaining <= 0 || !speed
                ? null
                : Math.min(120, Math.max(2, Math.round(remaining / speed)));
            const elapsed = Math.round((now - seekWait.at) / 1000);
            // The budget is spent and nothing landed (the bytes may be the wrong pieces): show
            // the elapsed wait instead of "starting…".
            const tail =
              eta ? ` · ~${eta}s`
              : elapsed <= 8 ? " · starting…"
              : ` · still fetching that part… (${elapsed}s)`;
            sub.textContent =
              `→ ${fmtClock(seekWait.target)} · ${speed > 30000 ? fmtSpeed(speed) : "…"}` + tail;
          } else {
            sub.textContent =
              (speed > 30000 ? `${fmtSpeed(speed)} · ` : "") +
              (readySecLast > 0 ? `${readySecLast}s ready` : "buffering…");
          }
        }
      } catch {}
    };

    startTorrentOverlay = (focusBack) => {
      if (exited || torrentPoll) return;
      torrentStatus.classList.remove("hidden");
      if (focusBack)
        torrentStatus.querySelector(".btn")?.focus({ preventScroll: true });
      refresh();
      torrentPoll = setInterval(refresh, 1000);
    };
    stopTorrentOverlay = () => {
      everPlayed = true;
      torrentStatus.classList.add("hidden");
      if (torrentPoll) {
        clearInterval(torrentPoll);
        torrentPoll = null;
      }
    };

    startTorrentOverlay(true); // initial buffer

    // Keep the "% loaded" label fresh the whole session, not only while the
    // buffering overlay happens to be polling. Doubles as a torrent touch.
    statusPoll = setInterval(async () => {
      if (exited || document.hidden) return;
      try {
        const st = await api.torrentStatus(item.infoHash);
        serverLoaded = st.progress || 0;
      } catch {}
    }, 5000);

    // Give up gracefully if nothing ever plays within 60s — but never blame the
    // swarm when the browser is the one refusing to start playback.
    setTimeout(() => {
      if (!exited && !everPlayed && !playBlocked && video.currentTime === 0) {
        titleEl.textContent = "Still trying…";
        sub.textContent = "Few or no seeders — try another source";
      }
    }, 60000);
  }

  const showFlash = (iconHtml) => {
    flash.innerHTML = iconHtml;
    flash.classList.remove("go");
    void flash.offsetWidth;
    flash.classList.add("go");
  };

  // 2.4s of nothing moving and the chrome steps aside; any motion — mouse,
  // finger, wheel, key, remote — brings it straight back.
  const CONTROLS_IDLE_MS = 2400;
  const showControls = () => {
    // (the player has been closed: its last `pause` arrives after the clean-up —
    // new timers here would hold the closed player and its <video> for ten seconds)
    if (exited) return;
    overlay.classList.remove("controls-hidden", "hide-cursor");
    clearTimeout(controlsTimer);
    controlsTimer = setTimeout(hideControls, CONTROLS_IDLE_MS);
    liftCues(true);
  };
  const hideControls = () => {
    if (menuHost.childElementCount > 0) return; // keep visible while a menu is open
    if (video.paused) return;
    overlay.classList.add("controls-hidden", "hide-cursor");
    document.activeElement?.blur?.();
    liftCues(false);
  };
  const controlsHidden = () => overlay.classList.contains("controls-hidden");

  // Subtitles step above the controls: while the dock is up, every default-placed cue sits just
  // above its real top. Cues the file positioned itself are never touched, nor iOS's own
  // fullscreen captions.
  // 
  // Chrome has no lineAlign (it is silently ignored), so there the cue's TOP is aimed, from its
  // line count and the height Chrome gives a line (max(1.53 x font, 6 % of the video's
  // height)). Safari and Firefox take lineAlign "end".
  let cuesLifted = false;
  const liftedCues = new WeakMap(); // cue -> the line it was given
  const LINE_ALIGN = typeof VTTCue !== "undefined" && "lineAlign" in VTTCue.prototype;
  const liftLine = () => {
    const v = video.getBoundingClientRect();
    const d = dockEl && dockEl.getBoundingClientRect();
    if (!v.height || !d || !d.height) return null;
    const bottom = Math.min(v.bottom, d.top - 12);
    return { pct: Math.max(8, Math.min(96, ((bottom - v.top) / v.height) * 100)), w: v.width, h: v.height };
  };
  // Where a cue's top goes so its bottom sits on `at.pct` (no lineAlign).
  const cueTopFor = (cue, at) => {
    const fontPx = cueFontPx();
    const linePx = Math.max(1.53 * fontPx, 0.06 * at.h);
    const perLine = Math.max(8, Math.floor((at.w * 0.9) / (fontPx * 0.55))); // characters before a wrap
    const lines = String(cue.text || "")
      .replace(/<[^>]*>/g, "")
      .split("\n")
      .reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    return Math.max(0, at.pct - ((lines * linePx) / at.h) * 100);
  };
  // true when the cue actually moved
  const placeCue = (cue, at) => {
    if (at != null) {
      if (!liftedCues.has(cue) && cue.line !== "auto") return false; // the file placed it — leave it
      const line = LINE_ALIGN ? at.pct : cueTopFor(cue, at);
      if (liftedCues.has(cue) && cue.line === line) return false;
      cue.snapToLines = false;
      if (LINE_ALIGN) cue.lineAlign = "end";
      cue.line = line;
      liftedCues.set(cue, line);
      return true;
    }
    if (!liftedCues.has(cue)) return false;
    cue.snapToLines = true;
    if (LINE_ALIGN) cue.lineAlign = "start";
    cue.line = "auto";
    liftedCues.delete(cue);
    return true;
  };
  // Chrome leaves a cue that is ON SCREEN where it first drew it: out and straight back in
  // makes it lay the cue out again.
  const redrawActive = (tt, moved) => {
    if (!moved.length || !tt.activeCues) return;
    const onScreen = new Set(Array.from(tt.activeCues));
    for (const cue of moved) {
      if (!onScreen.has(cue)) continue;
      try { tt.removeCue(cue); tt.addCue(cue); } catch {}
    }
  };
  // Position "raised": default-placed cues rest at RAISED_PCT of the picture; with the dock up,
  // the higher of the two.
  const restLine = () => {
    if (styleNow().subPos !== "raised") return null;
    const v = video.getBoundingClientRect();
    return v.height ? { pct: RAISED_PCT, w: v.width, h: v.height } : null;
  };
  const aimNow = () => {
    if (!cuesLifted) return restLine();
    const l = liftLine();
    if (l && styleNow().subPos === "raised") l.pct = Math.min(l.pct, RAISED_PCT);
    return l;
  };
  const placeAllCues = () => {
    const line = aimNow();
    for (const tt of video.textTracks) {
      if (tt.mode !== "showing" || !tt.cues) continue;
      const moved = Array.from(tt.cues).filter((cue) => placeCue(cue, line));
      redrawActive(tt, moved);
    }
  };
  function liftCues(on) {
    if (on && video.webkitDisplayingFullscreen) on = false;
    if (on === cuesLifted) return; // showControls runs on every mouse move — act on transitions only
    cuesLifted = on;
    placeAllCues();
  }
  // Cues that arrive later (a track switched on, auto-subtitles landing, a
  // track rebuilt by the sync nudge) pick up the current placement as they
  // become active — cheap: only the active cues are touched.
  const onCueChange = (e) => {
    const tt = e.target;
    if ((!cuesLifted && styleNow().subPos !== "raised") || tt.mode !== "showing" || !tt.activeCues) return;
    const line = aimNow();
    redrawActive(tt, Array.from(tt.activeCues).filter((cue) => placeCue(cue, line)));
  };
  for (const tt of video.textTracks) tt.addEventListener("cuechange", onCueChange);
  video.textTracks.addEventListener("addtrack", (e) => e.track && e.track.addEventListener("cuechange", onCueChange));
  // iPhone native fullscreen: the system player draws the captions around its
  // own controls and cannot be styled — a cue still aimed at OUR dock would
  // float mid-picture there, so everything goes back to its own placement.
  video.addEventListener("webkitbeginfullscreen", () => liftCues(false));
  // a resize / fullscreen flip moves the dock — re-aim while lifted
  const onLiftResize = () => (cuesLifted || styleNow().subPos === "raised") && placeAllCues();
  window.addEventListener("resize", onLiftResize);

  // Night mode, dialogue boost and the look of subtitles. They belong to the PERSON (state.js
  // setPersonPref, synced to every device); audiofx.js has the sound, subStyle.js the look.
  const fx = audioFxFor(video);
  video.auroraFx = fx; // (for the browser tests: the graph and its live values)
  const fxNow = () => ({ nightMode: playerPrefs.get("nightMode", false) === true, dialogueBoost: playerPrefs.get("dialogueBoost", false) === true });
  fx.apply(fxNow());
  const setOption = (key, value) => {
    playerPrefs.set(key, value);
    setPersonPref(key, value); // the profile carries it to every device
    applyPlayerOptions();
  };
  // a change from here, from Settings, or from another device (state.js
  // sends "aurora:player-options" after laying a profile's choices down)
  const applyPlayerOptions = () => {
    fx.apply(fxNow());
    applyCueStyle();
    placeAllCues();
  };
  window.addEventListener("aurora:player-options", applyPlayerOptions);
  // The two sound switches, at the foot of the gear menu's Audio section.
  // Where they cannot work (iPhone, iPad, Safari — audiofx.js fxBlocked) they
  // are shown greyed with the one-line reason, and nothing is changed.
  const appendFxRows = (menu, rebuild) => {
    const why = fx.blocked();
    for (const k of AUDIO_FX_KEYS) {
      const on = playerPrefs.get(k, false) === true;
      menu.append(
        el(
          "button",
          {
            "data-ui": k === "nightMode" ? "player.audio.night" : "player.audio.dialogue",
            class: `menu-item focusable fx-row${why ? " disabled" : ""}`,
            "aria-disabled": why ? "true" : null,
            role: "switch",
            "aria-checked": on ? "true" : "false",
            "data-fx": k,
            onclick: () => {
              if (why) return toast(why, "🔈", null, { quiet: true });
              setOption(k, !on);
              rebuild();
            },
          },
          el("span", {}, AUDIO_FX_NAMES[k]),
          el("span", { class: "sub-note" }, why || AUDIO_FX_NOTES[k]),
          el("span", { class: "tag" }, why ? "Not here" : on ? "On" : "Off"),
        ),
      );
    }
  };
  // Subtitle style rows (in the Subtitles menu), with the live sample.
  const appendStyleRows = (menu) => {
    menu.append(menuTitle("cc", "Subtitle style", true));
    const sample = cuePreview("sub-preview in-menu");
    menu.append(sample.box);
    const rows = [];
    const paint = () => {
      const st = styleNow();
      paintCuePreview(sample.cue, st, { S: 13, M: 16, L: 20, XL: 24 }[st.subSize]);
      for (const r of rows) {
        r.tag.textContent = styleLabel(r.key, st);
        // the box's opacity only means something with the box
        if (r.key === "subOpacity") r.btn.hidden = st.subBg !== "box";
      }
    };
    for (const key of SUB_STYLE_KEYS) {
      const tag = el("span", { class: "tag" });
      const btn = el(
        "button",
        {
          "data-ui": "player.subtitles.style",
          class: "menu-item focusable",
          "data-style": key,
          onclick: () => {
            setOption(key, nextChoice(key, styleNow()[key]));
            paint();
          },
        },
        el("span", {}, SUB_STYLE_NAMES[key]),
        tag,
      );
      rows.push({ key, btn, tag });
      menu.append(btn);
    }
    paint();
  };
  // ================== [/player-options] ==================

  // While a far seek lands, play and further seeks are LOCKED: they resumed the held old
  // picture or churned the server's jobs. Back always works; a locked press gets one reminder.
  let seekLockToastAt = 0;
  const seekLocked = () => {
    if (!seekWait && !probing) return false;
    const now = Date.now();
    if (now - seekLockToastAt > 2500) {
      seekLockToastAt = now;
      toast("Hold on — landing your skip…", "⏳");
    }
    return true;
  };

  const togglePlay = () => {
    if (seekLocked()) return;
    uiHit("player.playpause"); // [analytics]
    errorPausedAt = 0; // (a press: from now on a pause is the viewer's)
    if (video.paused) {
      video.play().catch(() => {});
      showFlash(icons.play);
      partyUser(true);
    } else {
      video.pause();
      showFlash(icons.pause);
      partyUser(false);
    }
  };
  // Bound in the watch-party section below (declared here so togglePlay,
  // defined first, can call it).
  let partyUser = () => {};

  // Accelerating skip: 10s per press; chains of fast presses escalate to
  // 30s, 1m, 2m, 5m. The indicator shows the cumulative jump.
  let skipStreak = 0;
  let skipAccum = 0;
  let skipDir = 0;
  let lastSkipAt = 0;
  let skipHideTimer = null;

  const skip = (dir) => {
    if (seekLocked()) return;
    uiHit(dir < 0 ? "player.seek.back" : "player.seek.fwd"); // [analytics] a counter increment
    const now = Date.now();
    if (now - lastSkipAt > SKIP_CHAIN_MS || dir !== skipDir) {
      skipStreak = 0;
      skipAccum = 0;
    }
    lastSkipAt = now;
    skipDir = dir;
    const step = SKIP_STEPS[Math.min(skipStreak, SKIP_STEPS.length - 1)];
    skipStreak++;
    skipAccum += step;

    // Relative to the effective content time; chained skips go on from where the last one was
    // headed, also while a far seek loads.
    const base =
      pendingSeek != null
        ? pendingSeek
        : seekPreview != null
          ? seekPreview
          : effTime();
    // (landed at once — a skip inside the buffer: the picture shows where it went)
    const landed = seekTo(base + dir * step, { viewer: true }) === "now" ? effTime() : null;

    const amount =
      skipAccum >= 60
        ? `${Math.floor(skipAccum / 60)}m${skipAccum % 60 ? ` ${skipAccum % 60}s` : ""}`
        : `${skipAccum}s`;
    skipIndicator.textContent = dir > 0 ? `${amount} »` : `« ${amount}`;
    skipIndicator.classList.toggle("left", dir < 0);
    skipIndicator.classList.add("on");
    clearTimeout(skipHideTimer);
    skipHideTimer = setTimeout(() => {
      skipIndicator.classList.remove("on");
      if (!scrubDragging && !scrubHover) scrubTip.classList.add("hidden");
    }, 700);
    // the picture where the skips are headed (when there are pictures)
    const headed = pendingSeek != null ? pendingSeek : landed;
    if (scrubIdx && headed != null && !scrubDragging) {
      const d = totalDuration();
      if (d) showScrubTip(headed / d, headed);
    }

    updateScrubber();
  };

  // Rotating into landscape is what "fullscreen" means on a phone — lock it
  // while fullscreen where the API exists (Android; no-op elsewhere).
  const lockLandscape = () => {
    try {
      screen.orientation?.lock?.("landscape").catch(() => {});
    } catch {}
  };
  // iPhones have no element fullscreen, only the native video player. requestFullscreen EXISTS
  // there and rejects, so the test is fullscreenEnabled.
  const enterNativeVideoFs = () => {
    try {
      video.webkitEnterFullscreen();
    } catch {}
    // iOS failures here throw synchronously OR no-op silently — either way
    // the button just looked dead and nobody could tell why. Check shortly
    // after and say so.
    setTimeout(() => {
      if (exited) return;
      const opened =
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        video.webkitDisplayingFullscreen;
      if (!opened) toast("iOS wouldn't open fullscreen — try again in a moment", "⚠️");
    }, 400);
  };
  const toggleFullscreen = () => {
    track("feat", { f: "fullscreen" });
    if (video.webkitDisplayingFullscreen) {
      try {
        video.webkitExitFullscreen();
      } catch {}
      return;
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try {
        screen.orientation?.unlock?.();
      } catch {}
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        exit.call(document)?.catch?.(() => {});
      } catch {}
      return;
    }
    // iPhone: element fullscreen NEVER works (any browser — all are WebKit),
    // and attempting it first consumes the tap's transient activation, which
    // then blocks the native fallback too. Go native directly, synchronously.
    if (
      /iPhone|iPod/.test(navigator.userAgent) &&
      video.webkitEnterFullscreen
    ) {
      // ...but never hand the native player a stream that is still switching source: it wedges.
      // The call cannot wait either (it must stay in this tap), so decline and say why.
      if (probing || video.readyState < 3) {
        toast(
          "Still loading that part — tap fullscreen again in a moment",
          "⏳",
        );
        return;
      }
      enterNativeVideoFs();
      return;
    }
    const elementFsOk =
      document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (elementFsOk && overlay.requestFullscreen) {
      overlay.requestFullscreen().then(lockLandscape).catch(enterNativeVideoFs);
    } else if (elementFsOk && overlay.webkitRequestFullscreen) {
      // Prefixed call returns no promise — verify it actually took, and use
      // the native player if it silently didn't (still within the tap's
      // transient-activation window).
      overlay.webkitRequestFullscreen();
      setTimeout(() => {
        if (document.fullscreenElement || document.webkitFullscreenElement)
          lockLandscape();
        else enterNativeVideoFs();
      }, 300);
    } else if (video.webkitEnterFullscreen) {
      enterNativeVideoFs();
    }
  };

  const paintVolume = () => {
    muteBtn.innerHTML =
      video.muted || video.volume === 0 ? icons.volumeOff : icons.volume;
    volSlider.value = String(
      Math.round((video.muted ? 0 : video.volume) * 100),
    );
  };
  const toggleMute = () => {
    video.muted = !video.muted;
    playerPrefs.set("muted", video.muted);
    paintVolume();
  };
  volSlider.addEventListener("input", () => {
    video.muted = false;
    playerPrefs.set("muted", false);
    video.volume = volSlider.value / 100;
    playerPrefs.set("volume", video.volume);
    paintVolume();
  });

  // Which subtitle track to switch on by itself: the viewer's language if there is one, else
  // `from`; -1 leaves subtitles off.
  const SUB_LANG_TEST = {
    he: { code: /^(he|heb|iw)/i, label: /hebrew|עבר/i },
    en: { code: /^(en|eng)/i, label: /english/i },
    ru: { code: /^(ru|rus)/i, label: /russian|русск/i },
  };
  const SUB_LANG_NAME = { he: "Hebrew", en: "English", ru: "Russian" };
  const autoTrackIndex = (from = 0) => {
    // Precedence, the same on the TV (Player.tsx autoTrack):
    //  1. `subPick`, the last pick by hand in this menu on any device: "off",
    //     or a LANGUAGE (never a track's label), found again as the best track
    //     in it (lang.js bestTrackIndex: full before SDH before forced). A pick
    //     whose language cannot be told is not remembered.
    //  2. Nothing picked, or nothing here in it: Settings (subtitles on or off,
    //     then `subLang`, then `from`).
    // Older stored values are read as a language by normPick. A phone remote that opened this
    // film says which language itself:
    if (remoteStart && remoteStart.subLang) {
      if (remoteStart.subLang === "off") return -1;
      const i = bestTrackIndex(item.subtitles || [], remoteStart.subLang);
      if (i >= 0) return i;
    }
    // [/phone-remote]
    const last = normPick(profilePick("subPick"));
    // A file from this device whose subtitles were picked WITH it: they were
    // asked for just now, so one goes on — the remembered or the Settings
    // language when it is among them, else the first one picked.
    if (item._local && (item.subtitles || []).some((t) => t.local)) {
      const want = last && last !== "off" ? last : playerPrefs.get("subLang", "any");
      const i = bestTrackIndex(item.subtitles || [], want);
      return i >= 0 ? i : Math.max(0, (item.subtitles || []).findIndex((t) => t.local));
    }
    if (last === "off") return -1;
    if (last) {
      const i = bestTrackIndex(item.subtitles || [], last);
      if (i >= 0) return i;
    }
    if (!playerPrefs.get("subsDefault", true)) return -1;
    const want = playerPrefs.get("subLang", "any");
    if (SUB_LANG_TEST[want]) {
      // the same rule as a remembered pick: the best track in that language
      // (a full one before SDH before forced — the server now names and flags
      // embedded tracks, so a file's "Forced" track is no longer taken for it)
      const i = bestTrackIndex(item.subtitles || [], want);
      if (i >= 0) return i;
    }
    return from;
  };

  // A track that was fetched and came back empty (readyState 2 or 3, no cues): the repair below
  // fetches it again. Not one still waiting for its address (armSubs), which reads ERROR too.
  const settledEmpty = (trackEl) =>
    !!trackEl && !!trackEl.track && trackEl.hasAttribute("src") &&
    (trackEl.readyState === 2 || trackEl.readyState === 3) &&
    (!trackEl.track.cues || trackEl.track.cues.length === 0);

  const selectTrack = (idx) => {
    const tracks = video.textTracks;
    { const t = idx >= 0 ? (item.subtitles || [])[idx] : null; trail("play", { e: "subtitles", v: idx < 0 ? "off" : (t && !item._local && (t.label || t.lang)) || `track ${idx + 1}` }); } // [report trail]
    if (idx >= 0) armSubs([...video.querySelectorAll("track")][idx]);
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === idx ? "showing" : "disabled";
    }
    activeTrack = idx;
    // Cues load when a track is activated. One that settled empty is refetched: browsers never
    // retry. The delay is read now, not when the timer fires: a nudge made meanwhile is the
    // viewer's own change.
    const restoredDelay = idx >= 0 ? offsetFor(idx) : 0;
    if (idx >= 0)
      setTimeout(() => {
        const trackEl = [...video.querySelectorAll("track")][idx];
        if (settledEmpty(trackEl)) {
          reloadTrackEl(trackEl);
        } else {
          applyOffsetToTrack(tracks[idx]);
        }
        const o = restoredDelay;
        if (o && !delayAnnounced.has(idx)) {
          delayAnnounced.add(idx);
          toast(`Subtitle delay ${o > 0 ? "+" : ""}${o.toFixed(1)}s, as you left it — Subtitles › Reset to undo`, "💬", null, { quiet: true });
        }
      }, 250);
  };

  // Guarantee only one subtitle track is ever visible. hls.js / the browser can
  // enable a second native track behind our back (causing overlapping subs);
  // this collapses back to our chosen track whenever modes change.
  let enforcingTracks = false;
  const enforceSingleSub = () => {
    if (enforcingTracks) return;
    const tt = video.textTracks;
    const showing = [];
    for (let i = 0; i < tt.length; i++)
      if (tt[i].mode === "showing") showing.push(i);
    if (showing.length <= 1) return;
    const keep = showing.includes(activeTrack) ? activeTrack : showing[0];
    enforcingTracks = true;
    for (let i = 0; i < tt.length; i++)
      tt[i].mode = i === keep ? "showing" : "disabled";
    activeTrack = keep;
    enforcingTracks = false;
  };
  video.textTracks.addEventListener("change", enforceSingleSub);
  // A track switched on by something else (the browser's menu, AirPlay) gets its address then,
  // see armTrackSrc. hls.js flips every track for a moment while clearing cues; those read
  // "disabled" again by now.
  video.textTracks.addEventListener("change", () => {
    const els = [...video.querySelectorAll("track")];
    for (const t of els) if (t.track && t.track.mode !== "disabled") armSubs(t);
  });
  // AirPlay sends the subtitle that is on here (js/airplay.js): ask for it now
  video.textTracks.addEventListener("change", () => { if (air) air.changed(); });

  // Subtitle sync. Cue times are content-absolute, but a transcoded stream's clock starts at
  // streamOffset, so every cue is shifted by that, plus the viewer's own delay. Each cue keeps
  // its original times and is always placed from them: re-anchoring never adds up errors.
  // 
  // The delay is PER TRACK (files are timed for different releases) and remembered on this
  // device (subdelay.js).
  const trackOffsets = new Map(); // textTracks index -> seconds
  const trackUrlAt = (idx) => {
    const t = (item.subtitles || [])[idx];
    if (t && t.url) return t.url;
    const el = [...video.querySelectorAll("track")][idx];
    return el ? trackSrcOf(el) : null;
  };
  let delayStore = null;
  try { delayStore = window.localStorage; } catch {}
  const offsetFor = (idx) => {
    if (idx < 0) return 0;
    if (!trackOffsets.has(idx)) trackOffsets.set(idx, savedDelay(delayStore, item.id, trackUrlAt(idx)));
    return trackOffsets.get(idx) || 0;
  };
  const setOffset = (idx, seconds) => {
    trackOffsets.set(idx, seconds);
    saveDelay(delayStore, item.id, trackUrlAt(idx), seconds);
  };
  // said once per track, when one comes back with a remembered delay
  const delayAnnounced = new Set();
  const appliedOffset = new WeakMap();
  const applyOffsetToTrack = (tt) => {
    if (!tt || !tt.cues || !tt.cues.length) return;
    const idx = [...video.textTracks].indexOf(tt);
    const shift = (idx >= 0 ? offsetFor(idx) : 0) - clockBase;
    if (appliedOffset.get(tt) === shift) return;
    // Snapshot first: `tt.cues` is LIVE and sorted by start time, so writing startTime while
    // walking it re-orders it and skips cues.
    for (const cue of Array.from(tt.cues)) {
      if (cue._t0 === undefined) {
        cue._t0 = cue.startTime;
        cue._t1 = cue.endTime;
      }
      cue.startTime = Math.max(0, cue._t0 + shift);
      cue.endTime = Math.max(0, cue._t1 + shift);
    }
    appliedOffset.set(tt, shift);
    // Chrome quirk: editing cue times on a SHOWING track can leave its
    // active-cue tracking stale — no subtitle renders again until the mode
    // changes. Flip the mode to force the cue index to rebuild.
    if (tt.mode === "showing") {
      tt.mode = "disabled";
      tt.mode = "showing";
    }
  };
  const applyOffsetAll = () => {
    for (const tt of video.textTracks) applyOffsetToTrack(tt);
  };
  const nudgeSubs = (delta) => {
    if (activeTrack < 0) return toast("Turn a subtitle track on first", "💬");
    const next = Math.round((offsetFor(activeTrack) + delta) * 10) / 10;
    delayAnnounced.add(activeTrack); // (a delay set now is not "as you left it")
    setOffset(activeTrack, next);
    applyOffsetToTrack(video.textTracks[activeTrack]); // only this track moves
    // With the menu open its own row shows the value — a toast there landed
    // right on top of the timing buttons on a phone (seen 2026-10-17).
    if (menuKind !== "cc") toast(`Subtitle delay ${next >= 0 ? "+" : ""}${next.toFixed(1)}s`, "💬");
  };
  // Loaded with ZERO cues means a failed fetch, and browsers never retry one: build the <track>
  // again with a cache-buster.
  const reloadTrackEl = (trackEl) => {
    const src = trackSrcOf(trackEl) || "";
    // (an object URL takes no query — and is never stale: the same one again)
    const bust = /^(blob|data):/i.test(src) ? src : `${src}${src.includes("?") ? "&" : "?"}retry=${Date.now()}`;
    const fresh = el("track", {
      kind: "subtitles",
      label: trackEl.label || "",
      "data-src": bust,
      srclang: trackEl.getAttribute("srclang") || "",
    });
    const wasArmed = trackEl.hasAttribute("src");
    armTrackOffset(fresh);
    const wasShowing = trackEl.track && trackEl.track.mode === "showing";
    video.insertBefore(fresh, trackEl); // same position keeps textTracks order
    { const old = trackEl.getAttribute("src"); if (old && old.startsWith("blob:") && old !== bust) { try { URL.revokeObjectURL(old); } catch {} } }
    // (off BEFORE it is taken out: Chromium keeps a track that leaves while "showing" for good,
    // and its listener with the whole player: test/ui/leaks.test.js)
    try { if (trackEl.track) trackEl.track.mode = "disabled"; } catch {}
    trackEl.remove();
    if (wasShowing) fresh.track.mode = "showing";
    if (wasArmed) armTrackSrc(fresh, subsAbort && subsAbort.signal);
    return fresh;
  };

  // The OLD Resync, still what a torrent stream or an offline copy gets (the
  // server has no film to listen to there): refetch the showing track, drop
  // the manual nudge and re-anchor every track to the stream clock.
  const reloadSubs = () => {
    if (activeTrack < 0) return toast("Turn a subtitle track on first", "💬");
    const label =
      [...video.querySelectorAll("track")][activeTrack]?.label || "Subtitles";
    setOffset(activeTrack, 0); // back to the file's own timing (and forgotten)
    for (const tt of video.textTracks) appliedOffset.delete(tt);
    // Reload the ACTIVE track from scratch (cache-busted). Its 'load' event
    // re-applies the anchor via armTrackOffset.
    let reloaded = 0;
    for (const trackEl of [...video.querySelectorAll("track")]) {
      if (trackEl.track && trackEl.track.mode === "showing") {
        reloadTrackEl(trackEl);
        reloaded++;
      }
    }
    applyOffsetAll(); // re-anchor the non-reloaded (disabled) tracks' state
    toast(
      reloaded
        ? `“${label}” re-downloaded, delay reset to 0s and re-aligned to the video`
        : `“${label}” delay reset to 0s and re-aligned to the video`,
      "💬",
    );
  };

  // Resync: the server listens to the playing audio track, finds where people talk and lines
  // the subtitle up with it (src/media/subaudio.js, audiosync.js). It works in the background;
  // this polls about once a second and shows a pill. The corrected file is served at the same
  // address for every device, so the track is fetched again and its own delay goes back to 0.
  // No good match: nothing changes.
  let resyncHideTimer = null;
  const showResyncPill = (text, done = false) => {
    clearTimeout(resyncHideTimer);
    resyncPill.textContent = text;
    resyncPill.classList.remove("hidden");
    resyncPill.classList.toggle("done", done);
    if (done) resyncHideTimer = setTimeout(() => resyncPill.classList.add("hidden"), 4500);
  };
  const trackPath = (t) => String((t && t.url) || "").replace(/[?#].*$/, "");
  // only a library file's own subtitles: there is a film on the server to listen to
  const resyncable = (t) =>
    !isTorrent && !item._offline && !!item.id && /^\/stream\/(subtitle|embedded)\//.test(trackPath(t));
  let resyncing = null; // the track url being matched
  const resyncBody = (t) => ({ id: item.id, track: trackPath(t), audio: audioIdx });
  const trackElAt = (idx) => [...video.querySelectorAll("track")][idx];
  // A track's corrected cues: fetched again (cache-busted), the per-track
  // nudge back to 0.
  const refetchTrack = (idx) => {
    const trackEl = trackElAt(idx);
    if (!trackEl) return;
    setOffset(idx, 0);
    appliedOffset.delete(trackEl.track);
    reloadTrackEl(trackEl);
  };
  // what the server now knows about a track (its ★ and timing), by url
  const learnTiming = (url, timing) => {
    const t = (item.subtitles || []).find((x) => trackPath(x) === url);
    if (t && timing !== undefined) t.timing = timing || undefined;
  };
  const resyncSubs = async () => {
    if (activeTrack < 0) return toast("Turn a subtitle track on first", "💬");
    const idx = activeTrack;
    const t = (item.subtitles || [])[idx];
    if (!resyncable(t)) return reloadSubs();
    const url = trackPath(t);
    if (resyncing) return showResyncPill("Still listening to the film…");
    resyncing = url;
    const body = resyncBody(t);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let job = null;
    try {
      showResyncPill("Listening to the film…");
      job = await api.subtitleResync(body);
      const until = Date.now() + 5 * 60 * 1000;
      while (job && (job.state === "listening" || job.state === "matching") && !exited && Date.now() < until) {
        showResyncPill(
          job.state === "matching"
            ? "Matching the lines to what is said…"
            : `Listening to the film… ${Math.round((job.progress || 0) * 100)}%`,
        );
        await sleep(1000);
        job = await api.subtitleResyncStatus(body);
      }
    } catch (e) {
      resyncing = null;
      // an older server without the route: the old reload, said honestly
      // (Express's own 404 carries no `error`: the message is "404 <url>")
      if (e && e.status === 404 && /^404 \//.test(e.message || "")) {
        resyncPill.classList.add("hidden");
        return reloadSubs();
      }
      return showResyncPill("Couldn't reach the server — kept as it was", true);
    }
    resyncing = null;
    if (exited) return;
    if (!job || (job.state !== "done" && job.state !== "failed")) {
      return showResyncPill("Still working on it — try again in a minute", true);
    }
    if (job.timing !== undefined) learnTiming(url, job.timing);
    const words = job.words || "Couldn't match — kept as it was";
    const now = (item.subtitles || []).findIndex((x) => trackPath(x) === url);
    if (job.state === "done" && (job.applied || job.verdict === "in-time")) {
      // the server's correction replaces the nudge (fine tuning stays)
      justSynced.set(url, Date.now());
      if (now >= 0) refetchTrack(now);
    }
    showResyncPill(words, true);
    if (menuKind === "cc") closeMenu();
  };
  // Back to the file's own timing, for everyone (after a Fix timing, or the
  // server's own correction).
  const undoResync = async () => {
    const t = (item.subtitles || [])[activeTrack];
    if (!resyncable(t)) return;
    const url = trackPath(t);
    try {
      await api.subtitleResyncUndo(resyncBody(t));
      learnTiming(url, { verdict: "original", by: "audio", words: "The file's own timing" });
      justSynced.set(url, Date.now());
      refetchTrack(activeTrack);
      showResyncPill("Back to the file's own timing", true);
    } catch {
      showResyncPill("Couldn't reach the server — nothing changed", true);
    }
  };
  // tracks this player just re-fetched itself (the server's own "synced"
  // message that follows is not a reason to fetch them again)
  const justSynced = new Map();
  // Cues that load late get the current offset. A hoisted function on purpose: the
  // subtitle-track loop near the top of renderPlayer calls it before this line runs.
  function armTrackOffset(trackEl) {
    trackEl.addEventListener("load", () => applyOffsetToTrack(trackEl.track));
  }

  // Menus. PINNED (opened by a click or a key, stays until dismissed) or only hovered (the
  // ccBtn wiring below).
  let menuPinned = false;
  let menuKind = null;
  let saveRowStop = null; // the "Save to this device" row follows its save while the menu is up
  let hoverOut = null;
  const cancelHoverOut = () => {
    clearTimeout(hoverOut);
    hoverOut = null;
  };
  const closeMenu = () => {
    cancelHoverOut();
    menuPinned = false;
    menuKind = null;
    menuHost.innerHTML = "";
    if (saveRowStop) { saveRowStop(); saveRowStop = null; }
  };

  const toggleMenu = (kind, { pinned = true } = {}) => {
    if (menuHost.childElementCount > 0) {
      // Clicking the button whose menu hover already opened pins it, rather than
      // dismissing something the pointer only just revealed.
      if (kind === menuKind) {
        if (pinned && !menuPinned) {
          menuPinned = true;
          cancelHoverOut();
          return;
        }
        return closeMenu();
      }
      // A DIFFERENT menu is open — usually the subtitles panel the pointer
      // hover-opened on its way to this button. Switch to the requested menu;
      // a bare dismiss here is what ate the first click on speed/settings.
      closeMenu();
    }
    menuPinned = pinned;
    menuKind = kind;
    // positioned by CSS (.player .menu) — the glass look's phone dock moves it
    const menu = el("div", { class: "menu" });

    if (kind === "cc") {
      menu.append(menuTitle("cc", "Subtitles"));
      // Resync: the shown track lined up with what is said in the film, by
      // the server (resyncSubs above) — or, for a torrent stream, the old
      // refetch-and-re-anchor.
      const shown = activeTrack >= 0 ? (item.subtitles || [])[activeTrack] : null;
      // (a file from this device: there is no film on the server to listen
      // to — the timing buttons below are the way to line its subtitles up)
      if (!item._local) menu.append(
        el(
          "button",
          {
            "data-ui": "player.subtitles.resync",
            class: "menu-item focusable",
            onclick: () => {
              resyncSubs();
              closeMenu();
              showControls();
            },
          },
          // "Fix timing" (2026-11-09, the TV's and the phone's words too):
          // the server lines the track up with what is said; a stream or a
          // copy on this device has no film on the server, so it is reloaded
          resyncing ? "⟲ Listening to the film…" : shown && !resyncable(shown) ? "⟲ Reload subtitles" : "⟲ Fix timing",
        ),
      );
      // the track is served moved (a Fix timing, or the server's own check
      // that found it off and was sure): the file's own timing stays a choice
      if (resyncable(shown) && shown.timing && (shown.timing.verdict === "moved" || shown.timing.verdict === "parts")) {
        menu.append(
          el(
            "button",
            {
              "data-ui": "player.subtitles.undo",
              class: "menu-item focusable",
              onclick: () => {
                undoResync();
                closeMenu();
                showControls();
              },
            },
            "↺ Use the file's own timing",
          ),
        );
      }
      const entry = (label, idx, tag, t = null) =>
        el(
          "button",
          { "data-ui": "player.subtitles.pick",
            class: `menu-item focusable ${activeTrack === idx ? "active" : ""}${t && t.star ? " starred" : ""}`,
            ...(t && t.star ? { title: t.starWhy || "Matches this release" } : {}),
            // An explicit pick (including "Off") is final — never overridden by
            // the auto-pick on a later reload.
            onclick: () => {
              autoSubsApplied = true;
              subsPickedByHand = true;
              selectTrack(idx);
              {
                const t = idx >= 0 ? (item.subtitles || [])[idx] : null;
                // "off", or the track's language when it is Hebrew, English
                // or Russian. Anything else is a one-off: what was remembered
                // stays (see autoTrackIndex).
                const pick = idx < 0 ? "off" : pickOf(t);
                if (pick) rememberPick("subPick", pick);
              }
              closeMenu();
              showControls();
            },
          },
          // the ★: the one track of its language that matches this release
          // (the server's src/media/scanner.js starBest) — and what it means
          label,
          t && t.star && el("span", { class: "sub-star", "aria-hidden": "true" }, "★"),
          t && t.star && el("span", { class: "sub-note" }, t.starWhy || "Matches this release"),
          tag && el("span", { class: "tag" }, tag),
        );
      menu.append(entry("Off", -1));
      (item.subtitles || []).forEach((t, i) =>
        menu.append(
          entry(t.label || `Track ${i + 1}`, i, t.embedded ? "Embedded" : null, t),
        ),
      );
      // Subtitle timing nudge — fixes subs that drift ahead/behind the video.
      // The delay shown is the ACTIVE track's own (see trackOffsets).
      const fmtOffset = () => {
        const o = offsetFor(activeTrack);
        return `${o >= 0 ? "+" : ""}${o.toFixed(1)}s`;
      };
      const offsetLabel = el("span", { class: "tag" }, fmtOffset());
      const bump = (d) => {
        nudgeSubs(d);
        offsetLabel.textContent = fmtOffset();
      };
      menu.append(
        menuTitle("forward10", "Subtitle timing", true),
        el(
          "div",
          { class: "sub-sync" },
          el(
            "button",
            {
              class: "focusable",
              "aria-label": "Subtitles 5 seconds earlier",
              onclick: () => bump(-5),
            },
            "−5s",
          ),
          el(
            "button",
            {
              class: "focusable",
              "aria-label": "Subtitles earlier",
              onclick: () => bump(-0.5),
            },
            "−0.5s",
          ),
          offsetLabel,
          el(
            "button",
            {
              class: "focusable",
              "aria-label": "Subtitles later",
              onclick: () => bump(0.5),
            },
            "+0.5s",
          ),
          el(
            "button",
            {
              class: "focusable",
              "aria-label": "Subtitles 5 seconds later",
              onclick: () => bump(5),
            },
            "+5s",
          ),
          el(
            "button",
            {
              class: "focusable",
              "aria-label": "Reset subtitle timing",
              onclick: () => bump(-offsetFor(activeTrack)),
            },
            "Reset",
          ),
        ),
      );
      // [player-options] Subtitle style — the person's (follows them to every
      // device), with a live sample line; the cues on screen change too.
      appendStyleRows(menu);
    } else if (kind === "speed") {
      menu.append(menuTitle("speed", "Speed"));
      for (const s of SPEEDS) {
        menu.append(
          el(
            "button",
            { "data-ui": "player.speed.pick",
              class: `menu-item focusable ${video.playbackRate === s ? "active" : ""}`,
              onclick: () => {
                video.playbackRate = s;
                closeMenu();
                showControls();
              },
            },
            s === 1 ? "Normal" : `${s}×`,
          ),
        );
      }
    } else {
      const entry = (label, value, onclick) =>
        el(
          "button",
          { class: "menu-item focusable", onclick },
          label,
          el("span", { class: "tag" }, value),
        );

      const rebuild = () => {
        menu.innerHTML = "";
        if (saveRowStop) { saveRowStop(); saveRowStop = null; }
        // Audio — only when the file carries more than one track (a dub, a
        // commentary). Picking one restarts the stream at the current
        // position with that track mapped in.
        const tracks = item.audioTracks || [];
        // [player-options] the Audio section is always there now: the dub
        // list (only with more than one track) and the two sound switches
        menu.append(menuTitle("volume", "Audio"));
        if (tracks.length > 1) {
          tracks.forEach((t, i) => {
            const idx = t.index != null ? t.index : i;
            menu.append(
              el(
                "button",
                { "data-ui": "player.audio.pick",
                  class: `menu-item focusable ${audioIdx === idx ? "active" : ""}`,
                  onclick: () => switchAudio(idx),
                },
                el("span", {}, audioTrackName(t, i)),
                el("span", { class: "tag" }, [t.original && "Original", t.codec && String(t.codec).toUpperCase(), t.channels && `${t.channels}ch`].filter(Boolean).join(" · ")),
              ),
            );
          });
        }
        appendFxRows(menu, rebuild);
        // Quality — a library title can be played as a lighter stream when
        // the connection can't carry the file itself.
        if (canCap) {
          menu.append(menuTitle("film", "Quality"));
          // "Original" is the file's own video, except where this device cannot decode it and
          // gets a re-encode: then the menu says so. Asked of the FILE, not of what is playing.
          const origTag = videoNeedsTranscode() ? "re-encoded — this device can't play the file's codec" : "the file as it is";
          // On a ladder the entries are the stream's own levels, with Auto on
          // top; a pick is a level change, not a rebuild. Off it, the three
          // qualities as before.
          const rows = [[0, "Original", origTag], [720, "720p", "data saver"], [480, "480p", "slow connection"]];
          let active = capH;
          if (ladderOn) {
            const have = ladderLevels();
            const now = have.find((l) => l.i === (hls ? hls.currentLevel : -1));
            const list = rows.filter(([h]) => have.some((l) => l.h === h));
            rows.length = 0;
            rows.push(["auto", "Auto", now ? `now ${ladderLabel(now.h)}` : "follows your connection"], ...list);
            active = ladderPick;
          }
          for (const [h, label, tag] of rows) {
            menu.append(
              el(
                "button",
                { "data-ui": "player.quality.pick", class: `menu-item focusable ${active === h ? "active" : ""}`, onclick: () => switchQuality(h) },
                el("span", {}, label),
                el("span", { class: "tag" }, tag),
              ),
            );
          }
        }
        if (!item._local) menu.append(menuTitle("play", "Playback"));
        if (!item._local) menu.append(
          entry(
            "Autoplay next episode",
            playerPrefs.get("autoplayNext", true) ? "On" : "Off",
            () => {
              const on = !playerPrefs.get("autoplayNext", true);
              playerPrefs.set("autoplayNext", on);
              setPersonPref("autoplayNext", on); // the profile carries it to every device
              rebuild();
            },
          ),
        );
        // "Save to this device" (library titles only). Painted from the save itself, so an open
        // menu follows it.
        if (!isTorrent && !item._offline && !item._local && item.id && state.profile && offline.available()) {
          const row = saveButton(item, { variant: "menu", ui: "player.offline", onLeave: (stop) => { saveRowStop = stop; }, onPress: () => closeMenu() }); // (its data-ui)
          if (row) menu.append(row);
        }
        if (!item._local) {
          menu.append(menuTitle("info", "Help"));
          // A bad copy of a library title (burned-in subtitles, a wrong dub…):
          // another version swaps in once it has landed (js/replaceCopy.js).
          if (!isTorrent && !item._offline && item.id && canOfferReplace()) {
            menu.append(el("button", { "data-ui": "player.replace", class: "menu-item focusable", onclick: () => {
              closeMenu();
              openReplaceSheet({ libraryId: item.id, title: isEpisode ? `${item.showTitle} · S${item.season} E${item.episode}` : item.title });
            } }, COPY_PROBLEM, el("span", { class: "tag" }, GET_ANOTHER)));
          }
          menu.append(entry("Report a problem", "with this title", () => { closeMenu(); showReportSheet({ hint: "from the player" }); }));
        }
      };
      rebuild();
    }
    menuHost.append(menu);
    placeMenu(menu, kind === "cc" ? ccBtn : kind === "speed" ? speedBtn : gearBtn);
    menu.querySelector(".menu-item.active")?.focus({ preventScroll: true });
  };

  // The menu opens centred over the button that asked for it, just above the dock, clamped to
  // the screen. Phones keep the CSS layout (a sheet).
  const placeMenu = (menu, anchor) => {
    if (!menu || !anchor || matchMedia("(max-width: 720px)").matches) {
      if (menu) menu.style.cssText = "";
      return;
    }
    const pr = overlay.getBoundingClientRect();
    const br = anchor.getBoundingClientRect();
    const dr = dockEl.getBoundingClientRect();
    const w = menu.offsetWidth || 260;
    const margin = 12;
    let left = br.left + br.width / 2 - w / 2 - pr.left;
    left = Math.max(margin, Math.min(left, pr.width - w - margin));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
    menu.style.bottom = `${Math.round(pr.bottom - dr.top + 14)}px`;
    // the glass pop grows from where it was pressed
    menu.style.transformOrigin = `${Math.round(br.left + br.width / 2 - pr.left - left)}px 100%`;
  };
  const replaceMenu = () => {
    const m = menuHost.firstElementChild;
    if (!m) return;
    placeMenu(m, menuKind === "cc" ? ccBtn : menuKind === "speed" ? speedBtn : gearBtn);
  };
  window.addEventListener("resize", replaceMenu);

  // Subtitles open on hover too: reaching for a timing nudge mid-scene shouldn't
  // cost a click. The grace period covers the gap the pointer crosses between the
  // button and the panel, which is otherwise long enough to close it on the way.
  const HOVER_GRACE_MS = 250;
  const hoverAway = () => {
    if (menuPinned) return;
    cancelHoverOut();
    hoverOut = setTimeout(() => {
      if (!menuPinned) closeMenu();
    }, HOVER_GRACE_MS);
  };
  ccBtn.addEventListener("mouseenter", () => {
    if (menuHost.childElementCount === 0) toggleMenu("cc", { pinned: false });
    else cancelHoverOut();
  });
  ccBtn.addEventListener("mouseleave", hoverAway);
  // mouseenter/leave are delivered for descendants too, so this covers the panel
  // itself even though the host box is empty space.
  menuHost.addEventListener("mouseenter", cancelHoverOut);
  menuHost.addEventListener("mouseleave", hoverAway);

  // A pinned menu goes on the next click outside it. Not for the three buttons that own menus:
  // the click that OPENS one bubbles here afterwards.
  const onDocClick = (e) => {
    if (!menuPinned || menuHost.childElementCount === 0) return;
    // A target detached by now was a menu item that rebuilt the menu in place: an inside click.
    if (!e.target.isConnected) return;
    if (
      menuHost.contains(e.target) ||
      ccBtn.contains(e.target) ||
      speedBtn.contains(e.target) ||
      gearBtn.contains(e.target)
    )
      return;
    closeMenu();
  };
  document.addEventListener("click", onDocClick);

  // ---------- scrubber ----------
  const totalDuration = () => {
    // While the compat remux is still generating, video.duration only covers
    // what's transcoded so far - the probed duration is the real total.
    const vd = isFinite(video.duration) ? video.duration : 0;
    return Math.max(
      usingTranscode ? clockBase + vd : vd,
      item.duration || 0,
    );
  };

  // Effective content time: the element's clock plus clockBase (streamOffset for h264, 0 for
  // copy jobs). While a new stream lands (see `landing`), where it was asked to begin.
  const effTime = () => {
    const ct = video.currentTime || 0;
    return (usingTranscode ? clockBase : 0) + (landing != null && ct < 0.5 ? landing : ct);
  };
  video.addEventListener("timeupdate", () => { if (landing != null && (video.currentTime || 0) >= 0.5) landing = null; });
  // (the start-up's "first byte" where the browser keeps no timing of the request: a file it reads itself)
  video.addEventListener("progress", () => { if (startSteps.byteSeen == null && startSteps.ask != null && startSteps.frame == null) startSteps.byteSeen = performance.now(); });

  // Torrent far-seek prefetch: ffmpeg would read zero-holes from a region not downloaded yet. A
  // Range request at the target byte makes WebTorrent fetch those pieces and completes once
  // they are on disk; then the transcode restarts there.
  let torrentByteLength = 0;
  let prefetchCtrl = null;
  const prefetchRegion = async (targetSec) => {
    if (!isTorrent || !item.downloadUrl) return true;
    const d = totalDuration();
    if (!d) return true;
    try {
      if (prefetchCtrl) prefetchCtrl.abort(); // a newer seek supersedes the old wait
      prefetchCtrl = new AbortController();
      const ctrl = prefetchCtrl;
      const timer = setTimeout(() => ctrl.abort(), 60000);
      if (!torrentByteLength) {
        const head = await fetch(item.downloadUrl, {
          headers: { Range: "bytes=0-0" },
          signal: ctrl.signal,
        });
        const cr = head.headers.get("Content-Range") || "";
        torrentByteLength = parseInt(cr.split("/")[1], 10) || 0;
        try {
          head.body && head.body.cancel && head.body.cancel();
        } catch {}
      }
      if (!torrentByteLength) {
        clearTimeout(timer);
        return true;
      }
      // Linear time→byte estimate is plenty for a prefetch hint.
      const byte = Math.max(
        0,
        Math.min(
          torrentByteLength - 1,
          Math.floor((targetSec / d) * torrentByteLength),
        ),
      );
      const end = Math.min(torrentByteLength - 1, byte + 2 * 1024 * 1024);
      const res = await fetch(item.downloadUrl, {
        headers: { Range: `bytes=${byte}-${end}` },
        signal: ctrl.signal,
      });
      await res.arrayBuffer(); // resolves only once those bytes exist
      clearTimeout(timer);
      return true;
    } catch {
      return false; // aborted (superseded seek) or timed out (starved swarm)
    }
  };

  // Seek to an ABSOLUTE content time. Transcoded streams can't seek the live
  // playlist, so we restart the transcode at that offset (debounced so a burst
  // of skips only restarts once); everything else seeks natively.
  let pendingSeek = null;
  let seekDebounce = null;
  let farSeekSeq = 0;
  // Where a far seek is HEADED, kept on the scrubber for the whole restart (pendingSeek lives
  // only until the debounce commits).
  let seekPreview = null;
  // The last seek handed to the element itself ({ target, at }) — read by the
  // "stream ended early" recovery, which must go where the viewer asked.
  let lastNativeSeek = null;
  const commitSeek = (click = false) => {
    seekDebounce = null;
    if (pendingSeek == null) return;
    const target = pendingSeek;
    pendingSeek = null;
    if (party.current && Date.now() >= partyEcho) sendPartyState(!video.paused, target, "seek");
    if (usingTranscode) {
      // The live playlist spans only [windowStart, transcoded edge]: a seek outside it restarts
      // the transcode at the target, for torrents once the target's bytes are here
      // (prefetchRegion).
      const edge =
        clockBase + (isFinite(video.duration) ? video.duration : 0);
      if (target < windowStart || target >= edge + 4) {
        const seq = ++farSeekSeq;
        seekPreview = target; // hold the destination on screen while it loads
        updateScrubber();
        // HOLD the picture meanwhile: playing on from the old spot confused, and drained the
        // same swarm the seek needs. Pausing keeps the stream, so a refused seek resumes from
        // this frame.
        const resumeFrame = video.currentTime;
        const wasPlaying = !video.paused;
        if (wasPlaying) {
          try {
            video.pause();
          } catch {}
        }
        abandonedFatal = false; // a fresh seek: nothing has died yet
        let slow = null;
        if (isTorrent) {
          // Warm the swarm toward the estimated target region while the
          // server-side seek (ffmpeg reading through the blocking Range
          // route) fetches exactly what it needs. Fire-and-forget.
          prefetchRegion(target);
          spinner.classList.remove("hidden");
          slow = setTimeout(
            () => toast("Downloading that part of the movie…", "⏳"),
            1500,
          );
          // The picture is deliberately held now, so the overlay reports the
          // fetch (peers, speed, how long) for the whole wait rather than only
          // once the buffer happened to run dry.
          startTorrentOverlay(false);
        }
        // A refused seek is mostly transient (the previous job still dying, encoders at their
        // cap): retry here with the spinner up, and speak only when it really cannot be had.
        (async () => {
          const seekStarted = Date.now();
          const attempt = async () => {
            const t0 = Date.now();
            const ok = await startTranscodeAt(target, currentV);
            return { ok, ms: Date.now() - t0 };
          };
          try {
            let r = await attempt();
            // Only a QUICK refusal is retried: a slow failure means the source cannot deliver
            // that region.
            for (let i = 0; !r.ok && r.ms < 20000 && i < 3; i++) {
              if (exited || seq !== farSeekSeq) return; // a newer seek owns the player
              spinner.classList.remove("hidden");
              await new Promise((res) => setTimeout(res, 700));
              if (exited || seq !== farSeekSeq) return;
              r = await attempt();
            }
            if (r.ok) {
              reportMark("client_seek_outcome", {
                outcome: "landed", target: Math.round(target),
                wallMs: Date.now() - seekStarted,
              });
            }
            if (!r.ok && seq === farSeekSeq && !exited) {
              reportMark("client_seek_outcome", {
                outcome: "refused", target: Math.round(target),
                wallMs: Date.now() - seekStarted,
              });
              seekPreview = null; // give the bar back to reality
              toast(
                "That part can't be fetched right now — the source may be too slow",
                "⏳",
              );
              updateScrubber();
              // The seek is off, so the held stream is the stream again: rebuilt at this frame
              // if it died meanwhile (the ERROR handler left it alone), else it plays on.
              if (abandonedFatal) {
                abandonedFatal = false;
                startHls(transcodeUrl(streamOffset, currentV), resumeFrame);
              } else {
                stopTorrentOverlay();
                spinner.classList.add("hidden");
                if (wasPlaying) tryPlay();
              }
            }
          } finally {
            if (slow) clearTimeout(slow);
          }
        })();
        return;
      }
    }
    const at = seekSnapped(target, click);
    lastNativeSeek = { target: at, at: Date.now() };
    video.currentTime = Math.max(0, at - clockBase);
    updateScrubber();
  };
  // PROTOTYPE, OFF, not decided yet; on with
  // localStorage["aurora-seek-snap"] = "1". A click outside the buffer lands on the start of
  // the segment that holds the spot (at most SEEK_SNAP_MAX_S earlier), so the first frame needs
  // only its head.
  // 
  // Always on: hls.js takes a position within 0.25 s of a fragment's end for the NEXT fragment,
  // then goes back for the whole previous one. A target that close to the end lands at the
  // start of the next segment.
  const seekSnapped = (target, click) => {
    try {
      if (!hls || !jitMode || party.current || seekBuffered(target)) return target;
      const lv = hls.levels && hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel];
      const frags = lv && lv.details && lv.details.fragments;
      const t = target - clockBase;
      const k = frags ? frags.findIndex((x) => x.start <= t && x.start + x.duration > t) : -1;
      if (k < 0) return target;
      const f = frags[k];
      const next = frags[k + 1];
      if (next && f.start + f.duration - t < SEEK_EDGE_S) return next.start + clockBase + 0.02;
      if (click && ls.get("aurora-seek-snap") === "1" && t - f.start <= SEEK_SNAP_MAX_S) return f.start + clockBase + 0.05;
    } catch {}
    return target;
  };
  // A seek into what is already buffered costs no request: no debounce. A scrubber click or
  // release lands at once too. Not in a watch party (its seeks are timed against the others),
  // not on an offset transcode (its seeks restart a job).
  const seekBuffered = (target) => {
    try {
      const t = target - clockBase;
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && b.end(i) >= t + 0.5) return true;
    } catch {}
    return false;
  };
  const seekTo = (sec, { viewer = false, click = false } = {}) => {
    if (seekLocked()) return; // scrubber retargets wait for the landing too
    // (stall recovery) a seek is the viewer's own business: whatever was being
    // timed or held is void
    stall.userAt = Date.now();
    stall.hold = null;
    const total = totalDuration();
    const target = Math.max(0, Math.min(total ? total - 1 : sec, sec));
    // Debounced: a burst of skips moves the preview at once and touches the network once, after
    // the last press; every committed seek aborts the open stream.
    pendingSeek = target;
    clearTimeout(seekDebounce);
    if (viewer && (!usingTranscode || jitMode) && !party.current && (click || seekBuffered(target))) { commitSeek(click); return "now"; }
    updateScrubber();
    // 250ms: long enough to coalesce a remote's auto-repeat burst, short
    // enough that a single deliberate click feels immediate (was 450 — part
    // of the answer to "why does a skip take so long", 2026-08-26).
    seekDebounce = setTimeout(commitSeek, 250);
  };

  const updateScrubber = () => {
    const d = totalDuration();
    // Priority: the seek being typed > the far seek in flight > the real clock.
    const t =
      pendingSeek != null
        ? pendingSeek
        : seekPreview != null
          ? seekPreview
          : effTime();
    scrubFill.style.width = d ? `${(t / d) * 100}%` : "0%";
    if (video.buffered.length && d) {
      // the range the playhead is IN — after a seek back, the end of the last
      // range painted everything up to an island far ahead as loaded
      let end = video.currentTime;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) >= video.currentTime) end = Math.max(end, video.buffered.end(i));
      }
      const buffered = (usingTranscode ? clockBase : 0) + end;
      scrubBuffer.style.width = `${Math.min(100, (buffered / d) * 100)}%`;
    }
    // "% loaded" under the bar: how much of the FILE exists server-side —
    // 100% for library content on disk, live swarm progress for streams.
    // (The in-bar shading above still shows what THIS device has buffered.)
    bufferPct.textContent =
      serverLoaded == null
        ? ""
        : `${Math.min(100, Math.round(serverLoaded * 100))}% loaded`;
    timeNow.textContent = fmtClock(t);
    timeLeft.textContent = d ? "-" + fmtClock(d - t) : "";
  };

  const scrubFrac = (e) => {
    const rect = scrubber.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  };

  // Drag-to-seek: sliding a finger (or the mouse) along the timeline previews
  // the target live and commits on release — a tap still seeks via the click
  // handler below. Pointer events cover mouse + touch with one code path.
  let scrubDragging = false;
  let scrubHover = false;
  let scrubDragMoved = false; // a real slide suppresses the click that follows it
  scrubber.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (!totalDuration()) return;
    scrubDragging = true;
    scrubDragMoved = false;
    try {
      scrubber.setPointerCapture(e.pointerId);
    } catch {}
    showControls();
  });
  let lastHapticT = null;
  const landmarks = () => {
    const i = activeIntro();
    return [autoRecap && autoRecap.end, i && i.start, i && i.end, creditsStart].filter((t) => isFinite(t) && t > 0);
  };
  const paintScrubMarks = () => {
    const d = totalDuration();
    scrubMarks.innerHTML = "";
    if (!d) return;
    for (const t of landmarks()) if (t < d) scrubMarks.append(el("i", { style: { left: `${(t / d) * 100}%` } }));
  };
  const hapticAt = (t) => {
    if (lastHapticT != null && navigator.vibrate) {
      const lo = Math.min(lastHapticT, t);
      const hi = Math.max(lastHapticT, t);
      if (landmarks().some((m) => m > lo && m <= hi)) {
        try { navigator.vibrate(10); } catch {}
      }
    }
    lastHapticT = t;
  };
  scrubber.addEventListener("pointermove", (e) => {
    if (!scrubDragging) return;
    const d = totalDuration();
    if (!d) return;
    scrubDragMoved = true;
    const frac = scrubFrac(e);
    // Live preview only — pendingSeek moves the bar/clock via updateScrubber,
    // and nothing commits until the finger lifts.
    pendingSeek = frac * d;
    hapticAt(pendingSeek);
    clearTimeout(seekDebounce);
    updateScrubber();
    showScrubTip(frac, frac * d);
    showControls();
  });
  scrubber.addEventListener("pointerup", (e) => {
    if (!scrubDragging) return;
    scrubDragging = false;
    lastHapticT = null;
    scrubTip.classList.add("hidden");
    if (scrubDragMoved) seekTo(scrubFrac(e) * totalDuration(), { viewer: true, click: true });
  });
  scrubber.addEventListener("pointercancel", () => {
    if (!scrubDragging) return;
    scrubDragging = false;
    scrubDragMoved = false;
    pendingSeek = null; // abandon the preview, give the bar back to the clock
    scrubTip.classList.add("hidden");
    updateScrubber();
  });

  scrubber.addEventListener("click", (e) => {
    // OK/Enter on the focused scrubber arrives as a synthetic click with no
    // coordinates — seeking to clientX 0 would jump to 0:00. Toggle play instead.
    if (!e.isTrusted && !e.clientX && !e.clientY) {
      togglePlay();
      return;
    }
    // A slide already committed its seek on pointerup — the click that the
    // browser fires right after must not re-seek (or jitter the target).
    if (scrubDragMoved) {
      scrubDragMoved = false;
      return;
    }
    const d = totalDuration();
    if (d) seekTo(scrubFrac(e) * d, { viewer: true, click: true });
  });

  // Hover tooltip with the time under the cursor
  scrubber.addEventListener("mousemove", (e) => {
    const d = totalDuration();
    if (!d) return;
    const rect = scrubber.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    scrubHover = true;
    showScrubTip(frac, frac * d);
  });
  scrubber.addEventListener("mouseleave", () => {
    scrubHover = false;
    if (!scrubDragging) scrubTip.classList.add("hidden");
  });

  // ---------- watch party ----------
  // Shared remote: our play / pause / seek goes to the others; theirs lands
  // here. `partyEcho` mutes the video events our own remote-apply causes.
  const partyCode = (location.hash.match(/[?&]party=([A-Za-z0-9]{4,6})/) || [])[1] || null;
  let partyEcho = 0;
  let partySync = null;
  // Set when this player hands over to the next episode's player with the
  // party still running (host moved on, or guest following) — the route
  // cleanup then leaves the party alone instead of ending it.
  let keepParty = false;
  const inParty = () => !!party.current;
  const partySnapshotOf = (it) =>
    it._isTorrent || isTorrent && it.id === item.id
      ? { ...(streamMeta() || {}), cover: it.cover, backdrop: it.backdrop }
      : { id: it.id, title: it.title, showTitle: it.showTitle || item.showTitle, season: it.season, episode: it.episode, cover: it.cover || item.cover };
  // What the PERSON did goes to the party: play/pause from a button, the remote or a media key,
  // and committed seeks. Not the raw video events, which the player's own restarts fire all the
  // time. The echo mute does not apply: a press right after someone else's is still a press.
  partyUser = (playing) => {
    if (!inParty()) return;
    sendPartyState(playing, effTime(), playing ? "play" : "pause");
  };
  // Staying in step (rules in partySync.js). The party's state is a line: (playing, position,
  // at), `at` in SERVER time. A member lands on it when joining and follows each action;
  // between actions nobody is moved and the film's speed is never touched, except a member far
  // off. A member whose film stalls says so, the party waits for it, then everyone starts
  // together.
  const heavyStream = () => usingTranscode || isTorrent;
  const partyTarget = (st) => targetOf(st, serverNow());
  let partyStartTimer = null;
  // The browser may refuse a play no one pressed (iPhones, mostly): a big
  // "Tap to join in" that starts the film where the party is.
  tapJoinPress = () => {
    tapJoin.classList.add("hidden");
    video.play().then(() => {
      const st = party.current && party.current.state;
      if (st && st.playing && Math.abs(effTime() - partyTarget(st)) > 0.3) seekTo(partyTarget(st));
    }).catch(() => tapJoin.classList.remove("hidden"));
  };
  const partyPlay = () => {
    tapJoin.classList.add("hidden");
    const r = video.play();
    if (r && r.catch) r.catch((e) => { if (e && e.name === "NotAllowedError" && inParty()) tapJoin.classList.remove("hidden"); });
  };
  const showWaiting = (names) => {
    const words = waitingWords(names || []);
    waitPill.textContent = words;
    waitPill.classList.toggle("hidden", !words);
  };
  const applyPartyState = (st, announce) => {
    const heavy = heavyStream();
    // the host's periodic tick: nobody is moved by it unless far off (the
    // 20-minute look eases a smaller gap)
    if (st.kind === "sync" && !st.rejoined && st.playing === !video.paused) {
      if (Math.abs(effTime() - partyTarget(st)) <= (heavy ? SYNC.farOverHeavy : SYNC.farOver)) return;
    }
    clearTimeout(partyStartTimer);
    showWaiting(st.kind === "wait" ? st.waiting : null);
    const lead = startsIn(st, serverNow());
    if (st.playing && lead > 0) {
      // a start together: at the frame now, moving when the clock gets there
      partyEcho = Date.now() + lead + 1500;
      if (!video.paused) video.pause();
      if (Math.abs(effTime() - st.position) > (heavy ? 3 : 0.05)) seekTo(st.position);
      partyStartTimer = setTimeout(partyPlay, lead);
    } else {
      partyEcho = Date.now() + 1500;
      const target = partyTarget(st);
      // joining lands on the line; a pause (or a wait) lines everyone up on
      // the same frame (a seek on a paused direct file is cheap); a play
      // within a second is left alone (no visible jump for that)
      const tol = st.rejoined ? landTolerance(heavy)
        : st.kind === "sync" ? (heavy ? SYNC.farOverHeavy : SYNC.farOver)
        : heavy ? SYNC.alignOverHeavy : st.playing ? SYNC.alignOver : 0.05;
      // (a moving film lands a hair ahead: the seek itself takes a moment)
      if (Math.abs(effTime() - target) > tol) seekTo(target + (st.playing && !heavy ? SYNC.seekLead : 0));
      // joining is "sync once": one more look when the landing has settled,
      // which also learns how long this device's seeks take
      if (st.rejoined && st.playing) landCheck(1);
      if (st.playing && video.paused) partyPlay();
      else if (!st.playing && !video.paused) video.pause();
    }
    if (st.kind === "resume" && st.gaveUp && st.gaveUp.length) toast(`Going on without ${st.gaveUp.join(" and ")} — they'll catch up`, "👥");
    if (announce && st.by && !st.self && ["play", "pause", "seek"].includes(st.kind)) {
      const target = st.position || 0;
      toast(
        st.kind === "pause" ? `${st.by} paused` : st.kind === "play" ? `${st.by} pressed play` : `${st.by} jumped to ${fmtClock(target)}`,
        "👥",
      );
    }
  };
  // Reactions: a face rises over the picture, with who sent it.
  const showReaction = ({ emoji, by }) => {
    const n = el("div", { class: "party-react-float", style: `left:${12 + Math.random() * 70}%` }, el("span", { class: "party-react-emoji" }, emoji), el("span", { class: "party-react-by" }, by || ""));
    reactLayer.append(n);
    setTimeout(() => n.remove(), 2600);
  };
  const shareInvite = async () => {
    const p = party.current;
    if (!p) return;
    const url = partyInviteUrl(p.code);
    const text = `Watch ${item.showTitle ? `${item.showTitle} S${item.season} E${item.episode}` : item.title || "a film"} with me on Aurora — party code ${p.code}`;
    try {
      if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ title: "Watch together", text, url });
        return;
      }
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(`${text}: ${url}`);
      toast("Invite link copied — paste it to your friends", "🔗");
    } catch {
      toast(`Invite link: ${url}`, "🔗");
    }
  };
  const paintParty = () => {
    const p = party.current;
    partyPill.classList.toggle("hidden", !p);
    partyBtn.classList.toggle("active", !!p);
    if (!p) {
      partyPanel.classList.add("hidden");
      showWaiting(null);
      return;
    }
    const here = p.members.filter((m) => !m.away).length;
    partyPill.textContent = `👥 ${here} · ${p.code}`;
    showWaiting(p.waiting);
    partyPanel.innerHTML = "";
    const chip = (m) =>
      el(
        "span",
        { class: `party-member${m.away ? " away" : ""}`, title: m.away ? `${m.name} — reconnecting…` : m.name },
        m.avatarImage ? el("img", { src: m.avatarImage, alt: "" }) : el("span", { class: "party-avatar" }, m.avatar || "👤"),
        el("span", {}, m.name + (p.host && p.host.id === m.id ? " · host" : "") + (m.id === party.me ? " (you)" : "") + (m.away ? " · away" : "")),
      );
    const isHost = party.role === "host";
    const others = p.members.filter((m) => m.id !== party.me);
    const next = others.find((m) => !m.away) || others[0];
    partyPanel.append(
      el("div", { class: "party-head" }, el("span", {}, "Watch together"), el("button", { class: "btn btn-icon focusable", "aria-label": "Close", html: icons.close, onclick: () => partyPanel.classList.add("hidden") })),
      el("div", { class: "party-code", "aria-label": `Party code ${p.code}` }, ...p.code.split("").map((c) => el("span", {}, c))),
      el("button", { "data-ui": "player.party.share", class: "btn btn-primary focusable party-share", html: "<span>🔗 Share the invite</span>", onclick: shareInvite }),
      el(
        "div",
        { class: "party-hint" },
        `Friends open the link (or Home → Join, or profile menu → Join a watch party, code ${p.code}). Anyone can play, pause or jump — everyone follows, and waits for whoever is still loading.`,
      ),
      el("div", { class: "party-members" }, p.members.map(chip)),
      el("div", { class: "party-reacts" }, REACTIONS.map((e) => el("button", { "data-ui": "player.party.react", class: "party-react-btn focusable", "aria-label": `React ${e}`, onclick: () => sendPartyReaction(e) }, e))),
      el("div", { class: "party-actions" },
        isHost && next
          ? el("button", {
            "data-ui": "player.party.handover",
            class: "btn focusable",
            html: `<span>Leave — ${next.name} hosts</span>`,
            onclick: () => {
              leaveParty({ handover: true });
              paintParty();
              toast(`Left the party — ${next.name} is the host now`, "👥");
            },
          })
          : null,
        el("button", {
          class: "btn focusable",
          html: `<span>${isHost ? (others.length ? "End for everyone" : "End party") : "Leave party"}</span>`,
          onclick: () => {
            leaveParty();
            paintParty();
            toast(isHost ? "Party ended" : "Left the party", "👥");
          },
        }),
      ),
    );
  };
  const startParty = async () => {
    try {
      await createParty(partySnapshotOf(item));
      track("feat", { f: "party_start" });
      // the party starts from where we are, in our state
      sendPartyState(!video.paused, effTime(), "sync");
      paintParty();
      partyPanel.classList.remove("hidden");
      pushScope(partyPanel);
      toast("Party started — share the invite", "👥");
    } catch (e) {
      toast(`Couldn't start a party: ${e.message}`, "⚠️");
    }
  };
  // Not in a party yet: the first press explains what a party is (and that
  // it shows on everyone's Home) before anything is announced.
  const paintPartyInvite = () => {
    partyPanel.innerHTML = "";
    partyPanel.append(
      el("div", { class: "party-head" }, el("span", {}, "Watch together"), el("button", { class: "btn btn-icon focusable", "aria-label": "Close", html: icons.close, onclick: () => { partyPanel.classList.add("hidden"); popScope(partyPanel); } })),
      el(
        "div",
        { class: "party-hint" },
        "Start a party and Aurora hands you a link and a four-letter code. Friends who open it watch in step with you — play, pause and jumps are shared, and everyone waits for whoever is still loading. Everyone on Aurora sees the party on their Home and can join.",
      ),
      el("div", { class: "party-actions" },
        el("button", { "data-ui": "player.party.start", class: "btn btn-primary focusable", html: "<span>Start a party</span>", onclick: startParty }),
      ),
    );
  };
  togglePartyPanel = async () => {
    if (!inParty()) paintPartyInvite();
    const open = partyPanel.classList.toggle("hidden");
    if (!open) pushScope(partyPanel);
    else popScope(partyPanel);
  };
  const unsubParty = [
    onPartyState((st) => applyPartyState(st, true)),
    onPartyUpdate(() => paintParty()),
    onPartyReact(showReaction),
    onPartyEnded(() => {
      paintParty();
      popScope(partyPanel);
      clearTimeout(partyStartTimer);
      clearTimeout(partyLandTimer);
      tapJoin.classList.add("hidden");
      partyBuffering = false;
    }),
    // The host moved to another title (Up next, mostly): follow it, party intact.
    onPartyItem(({ item: next, party: p }) => {
      if (!next || party.role === "host" || String(next.id) === String(item.id)) return;
      if (String(next.id).startsWith("torrent|")) state.pendingItems[next.id] = next;
      keepParty = true;
      toast(`${p && p.host ? p.host.name : "The host"} moved on to ${next.showTitle ? `S${next.season} E${next.episode}` : next.title || "the next title"}`, "👥");
      goPlay(`#/play/${encodeURIComponent(next.id)}?party=${p ? p.code : partyCode}`);
    }),
  ];
  // Joining via #/play/<id>?party=CODE (the #/party/:code route lands here).
  if (partyCode && party.current && party.current.code === partyCode) {
    // already in it — the host rolled into the next episode, or a guest
    // followed; the role and the code carry over untouched
    paintParty();
  } else if (partyCode) {
    const tryJoin = async () => {
      try {
        const p = await joinParty(partyCode);
        paintParty();
        toast(`Joined ${p.host ? p.host.name + "'s" : "the"} party`, "👥");
        // land where they are — once the video can seek
        const land = () => applyPartyState({ ...p.state, now: p.now, kind: p.waiting && p.waiting.length ? "wait" : "sync", waiting: p.waiting, rejoined: true }, false);
        if (video.readyState >= 1) land();
        else video.addEventListener("loadedmetadata", land, { once: true });
      } catch (e) {
        toast(`Couldn't join: ${e.message}`, "⚠️");
      }
    };
    // the socket may still be connecting on a fresh page load
    if (state.ws && state.ws.readyState === WebSocket.OPEN) tryJoin();
    else setTimeout(tryJoin, 1200);
  }
  // The host's tick, every 3 s: where its film really is, the line late joiners land on. Only
  // from a picture that is really playing (a source being swapped reads 0:00 for a while), and
  // not while the party waits or a start together is pending.
  partySync = setInterval(() => {
    if (!inParty() || video.paused || party.role !== "host" || partyBuffering) return;
    if (video.seeking || video.readyState < 3 || pendingSeek != null) return;
    const st = party.current.state;
    if (!st || !st.playing || startsIn(st, serverNow()) > 0) return;
    sendPartyState(true, effTime(), "sync");
  }, 3000);
  let partyLastFix = 0;
  let partyNextAlign = Date.now() + SYNC.alignEveryMs;
  let partyLandTimer = null;
  function landCheck(round) {
    clearTimeout(partyLandTimer);
    partyLandTimer = setTimeout(() => {
      const st = inParty() && party.current.state;
      if (!st || !st.playing || video.paused || party.role === "host") return;
      if (video.seeking || video.readyState < 3) return round < 4 && landCheck(round + 1);
      const heavy = heavyStream();
      const drift = effTime() - partyTarget(st);
      if (Math.abs(drift) <= landTolerance(heavy) || round > 2) return;
      // behind by d after a seek that aimed a lead ahead: aim d further
      const lead = heavy ? 0 : Math.min(1.5, Math.max(0, SYNC.seekLead - drift));
      partyEcho = Date.now() + 1500;
      seekTo(partyTarget(st) + lead);
      landCheck(round + 1);
    }, 2500);
  }
  let partyBuffering = false; // we told the party we are loading
  let partyBufferSince = 0;
  let partyStall = 0;
  let partyLastT = -1;
  const bufferedList = () => {
    const out = [];
    try { for (let i = 0; i < video.buffered.length; i++) out.push([video.buffered.start(i), video.buffered.end(i)]); } catch {}
    return out;
  };
  const partyDrift = setInterval(() => {
    if (!inParty() || !party.current.state) {
      partyBuffering = false;
      return;
    }
    const st = party.current.state;
    const now = Date.now();
    const t = effTime();
    // loading: back on our feet once there is enough ahead to play on
    if (partyBuffering) {
      const ahead = aheadOf(bufferedList(), video.currentTime || 0);
      if (readyToGo({ readyState: video.readyState, ahead, heavy: heavyStream(), ended: video.ended, waitedMs: now - partyBufferSince })) {
        partyBuffering = false;
        sendPartyBuffering(false, t);
      }
      return;
    }
    const moving = st.playing && startsIn(st, serverNow()) === 0;
    if (!moving || video.paused || Date.now() < partyEcho) {
      partyStall = 0;
      partyLastT = t;
      return;
    }
    // a film that should move and does not: two ticks without progress while
    // it has nothing to play is a stall — the party waits for us
    const stuck = Math.abs(t - partyLastT) < 0.05 && (video.readyState < 3 || video.seeking);
    partyLastT = t;
    partyStall = stuck ? partyStall + 1 : 0;
    if (partyStall >= SYNC.stallTicks) {
      partyStall = 0;
      partyBuffering = true;
      partyBufferSince = now;
      sendPartyBuffering(true, t);
      return;
    }
    // the host is the line: it is never moved by this
    if (party.role === "host" || video.seeking || video.readyState < 3) return;
    const heavy = heavyStream();
    const due = now >= partyNextAlign;
    if (due) partyNextAlign = now + SYNC.alignEveryMs;
    const d = decide(t - partyTarget(st), { heavy, sinceFixMs: now - partyLastFix, due });
    if (d.act === "seek") {
      partyLastFix = now;
      partyEcho = now + 4000; // let the jump land before looking again
      seekTo(partyTarget(st) + (heavy ? 0 : SYNC.seekLead));
    }
  }, SYNC.tickMs);

  // Resume card: playback carries on underneath, "Start over" stays for a few seconds. Streams
  // keep the toast.
  let resumeCard = null;
  let resumeAnnounced = false; // once per visit — transcode restarts re-fire the load handler
  const showResumeCard = (at) => {
    if (resumeAnnounced) return;
    resumeAnnounced = true;
    if (isTorrent || !overlay) {
      return toast(`Resumed at ${fmtClock(at)}`, "▶️", { label: "Start over", onClick: () => seekTo(0) });
    }
    if (resumeCard) resumeCard.remove();
    // A small dim pill, no frame: a frame would cost the server an ffmpeg call at every resume.
    const startOver = el("button", { "data-ui": "player.startover",
      class: "focusable",
      onclick: () => {
        seekTo(0); // understands the transcode clock; currentTime = 0 would land on the resume point
        dismiss();
        toast("From the top", "⏮", null, { quiet: true });
      },
    }, "Start over");
    resumeCard = el("div", { class: "quality-pill resume-pill" }, el("span", {}, `Resumed at ${fmtClock(at)}`), startOver);
    let timer = null;
    const dismiss = () => {
      clearTimeout(timer);
      if (!resumeCard) return;
      resumeCard.classList.add("hide");
      const node = resumeCard;
      resumeCard = null;
      setTimeout(() => node.remove(), 550);
    };
    overlay.append(resumeCard);
    timer = setTimeout(dismiss, 6000); // (elia 2026-11-11: "just a bit longer" — was 4 s)
  };

  // ---------- progress persistence ----------
  // For torrent streams, send a trimmed play-item so Continue Watching can
  // render and resume it (torrent ids aren't in the server's library scanner).
  const streamMeta = () => {
    if (!isTorrent) return undefined;
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      year: item.year,
      cover: item.cover,
      backdrop: item.backdrop,
      imdbId: item.imdbId,
      infoHash: item.infoHash,
      season: item.season,
      episode: item.episode,
      videoUrl: item.videoUrl,
      downloadUrl: item.downloadUrl,
      transcodeBase: item.transcodeBase,
      transcodeV: item.transcodeV,
      needsTranscode: item.needsTranscode,
      quality: item.quality,
      duration: item.duration,
      _isTorrent: true,
      returnHash: item.returnHash,
    };
  };

  // Nothing is saved until playback has MOVED from where it landed: opening a title and leaving
  // at once would walk its resume point back every time.
  let landedPos = null;
  let movedSinceLanding = false;
  video.addEventListener("timeupdate", () => {
    if (movedSinceLanding || video.seeking || !(video.readyState >= 1)) return;
    const t = effTime();
    if (landedPos == null) landedPos = t;
    else if (Math.abs(t - landedPos) > 2) movedSinceLanding = true;
  });
  let progressRetry = null; // (a refused save's one retry, below)
  const saveProgress = () => {
    if (!movedSinceLanding) return;
    // A file from this device: where it was left, kept on this device only.
    if (item._local) {
      const d = totalDuration();
      if (!d) return;
      const pos = effTime();
      saveLocalPosition(item.localKey, pos, d);
      state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: pos / d > 0.95, updatedAt: Date.now() };
      return;
    }
    // Never write over a history we could not read (see where it is read).
    if (progressReadFailed) return;
    const d = totalDuration();
    // A saved copy played with no server from a cold start: the app may not
    // know the profile — the copy does (offline.js), and its minutes are
    // queued for that person instead of lost.
    if (!state.profile && item._offline && item.profileId && d) {
      const pos = effTime();
      state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: pos / d > 0.95, updatedAt: Date.now() };
      offline.queueProgress(item.profileId, item.id, pos, d);
      return;
    }
    if (!state.profile || !d) return;
    // While a rebuilt stream is coming back the clock reads 0: saving now would move the resume
    // point there. The last good save stands until the picture is back.
    if (stall.hold && stall.hold.gen === hlsGen && (video.currentTime || 0) < stall.hold.pos - 2) return;
    // Save the EFFECTIVE content time (transcode offset + clock) so resume lands
    // where the viewer actually stopped, not where the transcode session began. A stream being
    // opened again after an error has no clock yet: where the film was last seen moving.
    const pos = video.readyState < 1 && (errorPausedAt || !usingTranscode) ? backTo() : effTime();
    api
      .saveProgress(state.profile.id, item.id, pos, d, streamMeta())
      .then(() => {
        // a good save also refreshes the local view, so the Saved screen and
        // resume points don't lag while the server is reachable
        state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: d > 0 && pos / d > 0.95, updatedAt: Date.now() };
      })
      .catch(() => {
        // offline: keep it here, flushed when the server is back (main.js)
        state.progress[item.id] = { position: Math.floor(pos), duration: Math.floor(d), finished: d > 0 && pos / d > 0.95, updatedAt: Date.now() };
        const queued = offline.queueProgress(state.profile.id, item.id, pos, d);
        // ...and a save the SERVER refused while the line is up (a restart behind the proxy)
        // goes again a few seconds later, once. Its time rides with it, so a later save from
        // elsewhere still wins.
        if (navigator.onLine !== false && !progressRetry) {
          progressRetry = setTimeout(() => {
            progressRetry = null;
            Promise.resolve(queued).then(() => offline.flushProgress()).catch(() => {});
          }, 5000);
        }
      });
  };

  // ---------- Up Next ----------
  let upNextEl = null;
  let countdownTimer = null;

  // Streamed episodes know their show through the IMDb id — they have no
  // library showId, which is why Up Next used to never appear for them.
  const isStreamEpisode = !!(isTorrent && item.imdbId && item.season && item.episode);

  const findNextEpisode = async () => {
    // A file from this device: the next file of the same show, open here
    if (item._local) return localNext(item);
    // A saved copy: the next SAVED episode, played from this device like this
    // one — with or without a server. (None saved: fall through and ask the
    // server, which offers the next library episode when it is in reach.)
    if (item._offline) {
      const n = await offline.nextSaved(item).catch(() => null);
      if (n) return { ...n, _savedCopy: true };
    }
    // The server's answer first (src/media/nextep.js), so this player and the TV app agree on
    // what "next" is. The rest is the fallback when it cannot be reached (a saved copy with no
    // connection).
    if (isEpisode || isStreamEpisode) {
      try {
        const r = await api.nextEpisode(
          isEpisode ? { id: item.id } : { imdbId: item.imdbId, season: item.season, episode: item.episode, title: item.title, year: item.year },
        );
        if (r && typeof r === "object" && "next" in r) {
          const n = r.next;
          if (!n) return null;
          // on disk: plays at once and may start by itself; not on disk:
          // offered ("Choose episode"), never started by itself
          return n.kind === "library" ? n : { ...n, _stream: true };
        }
      } catch {}
    }
    if (isEpisode) {
      const show = await api.item(item.showId);
      const flat = show.seasons.flatMap((s) => s.episodes || []);
      const i = flat.findIndex((e) => e.id === item.id);
      if (i < 0) return null;
      const cur = flat[i];
      const lib = flat[i + 1] || null;
      // The library lists only the episodes ON DISK, so its next may skip some. The one right
      // after this is trusted; anything else is checked against the series' real list, and an
      // episode not downloaded is offered as a streamed one: pick a source, never auto-play.
      if (lib && lib.season === cur.season && lib.episode === cur.episode + 1) return lib;
      const imdbId = show.imdbId || item.imdbId;
      if (!imdbId || !cur.season || !cur.episode) return lib; // nothing to check against
      let all;
      try {
        const meta = await api.discoverMeta("series", imdbId);
        all = (meta.seasons || []).filter((s) => s.number > 0).flatMap((s) => s.episodes || []);
      } catch {
        return lib; // no catalogue right now: what the library has, as before
      }
      const j = all.findIndex((e) => e.season === cur.season && e.episode === cur.episode);
      if (j < 0) return lib; // the catalogue doesn't know this episode
      const real = all[j + 1];
      if (!real) return null; // the series ends here
      if (lib && lib.season === real.season && lib.episode === real.episode) return lib;
      if (real.released && new Date(real.released) > new Date()) return null; // not aired yet
      return { ...real, imdbId, _stream: true };
    }
    if (isStreamEpisode) {
      const meta = await api.discoverMeta("series", item.imdbId);
      const flat = (meta.seasons || [])
        .filter((s) => s.number > 0) // specials (season 0) are not "next"
        .flatMap((s) => s.episodes || []);
      const i = flat.findIndex(
        (e) => e.season === item.season && e.episode === item.episode,
      );
      const next = i >= 0 ? flat[i + 1] : null;
      if (!next) return null;
      // An unaired episode is not up next, whatever the metadata lists.
      if (next.released && new Date(next.released) > new Date()) return null;
      // Already downloaded? Then it's a library episode: "Play now" and
      // auto-advance, never a trip back to the sources list.
      const owned = await api
        .libraryFor({
          imdbId: item.imdbId,
          type: "series",
          title: item.title,
          year: item.year,
          season: next.season,
          episode: next.episode,
        })
        .catch(() => null);
      if (owned && owned.id && owned.showId) {
        return { ...owned, title: owned.title || next.title };
      }
      return { ...next, _stream: true };
    }
    return null;
  };

  // The next episode is about to be asked for: its record goes into the cache the next player
  // reads, prestart asks its playlists, and the progress is read now. Library files only, once
  // per episode.
  let nextWarmed = null;
  const warmNext = (next) => {
    if (!next || next._stream || next._savedCopy || isTorrent || item._offline || nextWarmed === next.id) return;
    nextWarmed = next.id;
    api.item(next.id, { low: true })
      .then((it) => { if (!exited && it) prestart(it, { low: true }); })
      .catch(() => {});
    refreshProgress().catch(() => {});
  };

  const showUpNext = async () => {
    if (upNextShown) return;
    upNextShown = true;
    let next;
    try {
      next = await findNextEpisode();
    } catch {
      // Transient lookup failure must not latch upNextShown forever — the
      // timeupdate ticks near the end will retry.
      upNextShown = false;
      return;
    }
    if (!next || exited) return;
    warmNext(next);

    // Auto-advance only for a library file: a streamed episode needs a source picked. A guest
    // never advances by itself; the host's party_item does it for everyone.
    const autoplay = !next._stream && playerPrefs.get("autoplayNext", true) && !(inParty() && party.role === "guest");
    // "Still watching?": three episodes started by themselves, so this one waits to be asked
    // for. Never in a watch party.
    if (autoplay && !inParty() && autoRunN >= STILL_WATCHING_AFTER) {
      track("feat", { f: "still_watching_shown" });
      upNextEl = el(
        "div",
        { class: "upnext still-watching" },
        el("div", { class: "k" }, "Still watching?"),
        el("div", { class: "t" }, `Up next · ${next.epCode || `S${next.season} E${next.episode}`} · ${next.title}`),
        el(
          "div",
          { class: "upnext-actions" },
          el("button", { "data-ui": "player.stillwatching.keep",
            class: "btn btn-primary focusable",
            html: icons.play + `<span>Keep watching</span>`,
            onclick: () => {
              noteInput();
              track("feat", { f: "still_watching_keep" });
              goNext(next);
            },
          }),
          el("button", { "data-ui": "player.stillwatching.done",
            class: "btn focusable",
            onclick: () => {
              noteInput();
              track("feat", { f: "still_watching_done" });
              dismissUpNext();
              exit();
            },
          }, "I'm done"),
        ),
      );
      overlay.append(upNextEl);
      upNextEl.querySelector(".btn-primary").focus({ preventScroll: true });
      return; // no countdown: nothing starts until someone answers
    }
    // The Next episode card: from the credits (or a window near the end) a 15-second countdown,
    // then the next episode, where the person's setting allows it and the episode is on disk.
    // "Watch credits" stops it. A scene after the credits does not stop it; the card says so.
    let remaining = UPNEXT_COUNTDOWN_SEC;
    const counting = autoplay;
    // (an episode that ends before the countdown does — short credits — goes
    // on to this one at its end, as the countdown would have)
    nextAtEnd = counting ? next : null;
    const counter = el("span", { class: "ring" }, String(remaining));
    const bar = el("i");
    const label = `${next.epCode || `S${next.season} E${next.episode}`} · ${next.title}`;
    // the next episode's own picture (a library file: its still frame)
    const art = !next._stream && next.id && !next._savedCopy && !next._localFile
      ? el("div", { class: "upnext-art" }, el("img", { src: `/img/still/${encodeURIComponent(next.id)}`, alt: "", decoding: "async", onerror: (e) => { const box = e.target.closest(".upnext"); if (box) box.classList.remove("has-art"); e.target.parentNode && e.target.parentNode.remove(); } }))
      : null;
    upNextEl = el(
      "div",
      { class: `upnext upnext-card${art ? " has-art" : ""}` },
      art,
      el(
        "div",
        { class: "upnext-body" },
        el("div", { class: "k" }, "Next episode"),
        el("div", { class: "t" }, label),
        counting ? el("div", { class: "upnext-count" }, "Starts in ", counter) : null,
        counting && creditsScene ? el("div", { class: "upnext-scene" }, "A scene follows the credits") : null,
        counting ? el("div", { class: "upnext-bar", "aria-hidden": "true" }, bar) : null,
      ),
      el(
        "div",
        { class: "upnext-actions" },
        el("button", { "data-ui": "player.upnext.play",
          class: "btn btn-primary focusable",
          html: next._stream
            ? icons.play + `<span>Choose episode</span>`
            : icons.play + `<span>Play now</span>`,
          onclick: () => goNext(next),
        }),
        el(
          "button",
          { "data-ui": "player.upnext.dismiss", class: "btn focusable", onclick: () => { noteInput(); dismissUpNext(); } },
          "Watch credits",
        ),
      ),
    );
    overlay.append(upNextEl);
    upNextEl.querySelector(".btn-primary").focus({ preventScroll: true });

    if (counting) {
      // the bar fills over the countdown (a transition: no work per frame)
      bar.style.transitionDuration = `${UPNEXT_COUNTDOWN_SEC}s`;
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = "scaleX(1)"; }));
      countdownTimer = setInterval(() => {
        remaining--;
        counter.textContent = String(Math.max(0, remaining));
        if (remaining <= 0) {
          // started by itself: one more in the run the next player reads
          // (a party's episodes are never counted)
          if (inParty()) autoRun.write(0);
          else autoRun.write(autoRunN + 1, next.id);
          goNext(next);
        }
      }, 1000);
    }
  };

  // Someone is there: a key, a click, a tap, a remote, a headset button. The
  // run of self-started episodes is over. (A function declaration — hoisted —
  // so the handlers wired anywhere in this function can name it.)
  function noteInput() {
    if (!autoRunN) return;
    autoRunN = 0;
    autoRun.write(0);
  }

  const dismissUpNext = () => {
    clearInterval(countdownTimer);
    nextAtEnd = null;
    if (upNextEl) upNextEl.remove();
    upNextEl = null;
  };

  const goNext = (next) => {
    trail("play", { e: "next", to: next && (next.season != null ? `S${next.season}E${next.episode}` : next.id) }); // [report trail]
    dismissUpNext();
    saveProgress();
    if (inParty() && party.role === "guest") {
      toast("Following the host — the next episode starts when theirs does", "👥");
      return;
    }
    // Streamed episode: back to the show's page to pick a source — episode
    // deep-linked so it's one press away.
    if (next._stream) {
      navigate(`#/discover/series/${next.imdbId || item.imdbId}?s=${next.season}&e=${next.episode}`);
      return;
    }
    // A hosted party comes along: the guests are told the new episode and
    // follow; the next player finds the party still running.
    if (inParty() && party.role === "host") {
      setPartyItem(partySnapshotOf(next));
      keepParty = true;
      goPlay(`#/play/${next.id}?party=${party.current.code}`);
      return;
    }
    if (inParty()) keepParty = false;
    goPlay(`#/play/${next.id}${next._savedCopy ? "?offline=1" : next._localFile ? "?local=1" : ""}`);
  };

  // the Next episode button learns what is next once, a moment after start
  if (isEpisode || localEpisode) {
    setTimeout(async () => {
      if (exited) return;
      try {
        const n = await findNextEpisode();
        if (!n || exited) return;
        nextKnown = n;
        nextBtn.title = `Next episode — ${n.epCode || `S${n.season} E${n.episode}`}${n.title ? ` · ${n.title}` : ""}`;
        nextBtn.classList.remove("hidden");
        // the pointer (or the focus) on the button is the hint, as on a title page's Play
        for (const ev of ["pointerenter", "focus", "touchstart"]) nextBtn.addEventListener(ev, () => warmNext(n), { passive: true });
      } catch {}
    }, 1500);
  }

  // ---------- skip intro ----------
  // The button over the film while an intro (or a "Previously on…") plays. A
  // range marked by hand (/api/intro, per show) beats the detected one.
  const introKey = isEpisode
    ? `show:${item.showId}`
    : isStreamEpisode
      ? `imdb:${item.imdbId}`
      : null;
  let intro = null; // {start, end} seconds, content-absolute
  // Detected from the file (chapters, or sound the season's episodes share): the skip range
  // when nobody marked one, and where the credits start, which is when Up next appears.
  let autoIntro = null;
  let creditsStart = null;
  // the server heard a scene after the credits: Up next does not count down
  // over it — the next episode starts when this one ends (the TV the same)
  let creditsScene = false;
  let nextAtEnd = null;
  // "Previously on…" — only the public databases know these (a recap repeats
  // in no other episode, so the audio comparison can never find one). The
  // same button offers it, under its own name.
  let autoRecap = null;
  const skipIntroBtn = el("button", { "data-ui": "player.skipintro",
    class: "btn skip-intro focusable hidden",
    html: `<span>Skip intro</span> ⏭`,
    onclick: () => {
      const seg = skippableNow();
      if (!seg) return;
      skipIntroBtn.classList.add("hidden");
      track("feat", { f: seg.kind === "recap" ? "skip_recap" : "skip_intro" });
      seekTo(seg.range.end);
    },
  });
  overlay.append(skipIntroBtn);
  // (a saved copy starts from the mark it was saved with; the server's
  // answer, when there is one, replaces it)
  if (item._offline && item.introMark) intro = item.introMark;
  if (introKey) {
    api
      .intro(introKey)
      .then((r) => {
        if (r && isFinite(r.start) && isFinite(r.end)) intro = r;
        paintScrubMarks();
      })
      .catch(() => {});
  }
  // A library episode asks by file id, a streamed one by identity; both give the same shape.
  const applyAutoSegments = (r) => {
    if (!r) return;
    const ok = (x) => x && isFinite(x.start) && isFinite(x.end) && x.end > x.start;
    if (ok(r.intro)) autoIntro = r.intro;
    if (ok(r.recap)) autoRecap = r.recap;
    if (r.credits && isFinite(r.credits.start)) {
      creditsStart = r.credits.start;
      creditsScene = !!r.credits.scene;
    }
    paintScrubMarks();
  };
  if (isEpisode) {
    // A saved copy has its file's timeline, so the ranges it carries apply (offline.js
    // extrasFor); with the server in reach its answer wins. A tick later: the scrubber's marks
    // read names declared below this block.
    if (item._offline && item.segments) Promise.resolve().then(() => applyAutoSegments(item.segments));
    // An episode nobody has measured is read by the server when asked about (`pending`): ask
    // again shortly (the TV's schedule: playerRules.ts AUTO_ASK_MS).
    const askAuto = (n) => api
      .introAuto(item.id)
      .then((r) => {
        if (exited) return;
        applyAutoSegments(r);
        if (item._offline && r && !r.pending) {
          offline.patchSaved(item.id, { segments: { intro: r.intro || null, recap: r.recap || null, credits: r.credits || null }, extrasAt: Date.now() }).catch(() => {});
        }
        if (r && r.pending && n < AUTO_ASK_MS.length) setTimeout(() => { if (!exited) askAuto(n + 1); }, AUTO_ASK_MS[n]);
      })
      .catch(() => {});
    askAuto(0);
  } else if (isStreamEpisode) {
    api
      .segments({ imdbId: item.imdbId, season: item.season, episode: item.episode, duration: item.duration || 0 })
      .then(applyAutoSegments)
      .catch(() => {});
  }
  const activeIntro = () => intro || autoIntro;
  // What the button would skip at this moment: the recap while inside it,
  // else the intro. Never in a range's final second — skipping to "one
  // second from now" reads as a broken button.
  const skippableNow = () => {
    const t = effTime();
    const inside = (x) => x && t >= x.start && t < x.end - 1;
    if (inside(autoRecap)) return { kind: "recap", range: autoRecap };
    const i = activeIntro();
    if (inside(i)) return { kind: "intro", range: i };
    return null;
  };
  let skipLabel = "intro";
  let skipSoon = null;
  const maybeSkipIntro = () => {
    if (!activeIntro() && !autoRecap) return;
    const seg = video.paused ? null : skippableNow();
    if (seg && seg.kind !== skipLabel) {
      skipLabel = seg.kind;
      skipIntroBtn.innerHTML = `<span>Skip ${seg.kind}</span> ⏭`;
    }
    skipIntroBtn.classList.toggle("hidden", !seg);
    // The clock is reported a few times a second: a range starting before
    // the next report is looked at again exactly when it starts — the
    // button comes with the first note, not up to a quarter second later.
    clearTimeout(skipSoon);
    skipSoon = null;
    if (!seg && !video.paused) {
      const t = effTime();
      const next = [autoRecap, activeIntro()].filter((x) => x && x.start > t).map((x) => x.start - t).sort((a, b) => a - b)[0];
      if (next != null && next <= 1) skipSoon = setTimeout(() => { skipSoon = null; if (!exited) maybeSkipIntro(); }, (next / (video.playbackRate || 1)) * 1000 + 5);
    }
  };

  // ---------- video events ----------
  video.addEventListener("loadedmetadata", () => {
    // Fires on every (re)load — including transcode restarts that change
    // streamOffset (far seek / resume). Re-anchor all subtitle cues to the
    // new clock, or subs go out of sync the moment a seek restarts the stream.
    applyOffsetAll();
    paintScrubMarks();
    // The new stream's clock is valid from here, so the held seek target can
    // hand the scrubber back to it without the bar ever stepping backwards.
    seekPreview = null;
    const prog = progressFor(item.id) || titleProgressFor(item);
    // Transcoded streams resume through their start offset; direct playback seeks natively
    // here. A re-pointed stream (repoint) and AirPlay's come back where they were: no resume
    // point, no card.
    if (quietLoad || onAir()) {
      // nothing to resume
    } else if (!usingTranscode && !restart && remoteStart && remoteStart.position > 0) {
      // [play-on-tv] opened by a remote (Continue on this phone, Play on this
      // computer): the second it was at wins over this profile's saved spot
      video.currentTime = resumeAt;
    } else if (
      !usingTranscode &&
      !restart &&
      prog &&
      !prog.finished &&
      prog.position > 10 &&
      prog.position < totalDuration() - 20
    ) {
      // four seconds early, the same as resumeAt on the repackaged path
      const at = Math.max(0, Math.floor(prog.position) - 4);
      video.currentTime = at;
      showResumeCard(at);
    } else if (usingTranscode && resumeAt > 0) {
      showResumeCard(resumeAt);
    }
    // Put the chosen subtitle track back: a restart re-attaches the media element, which
    // disables every text track. selectTrack also anchors the cues to the new streamOffset.
    // Subtitles turned off stay off: only the FIRST load picks by itself.
    if (activeTrack >= 0) {
      selectTrack(activeTrack);
    } else if (!autoSubsApplied && (item.subtitles || []).length > 0) {
      autoSubsApplied = true;
      const auto = autoTrackIndex(0);
      if (auto >= 0) selectTrack(auto);
    }
    updateScrubber();
  });
  // The credits window scales with runtime — a fixed 30s missed the long
  // credits of hour-long episodes and fired mid-scene on very short ones.
  const upNextWindow = (d) => Math.max(30, Math.min(90, d * 0.05));
  // A FILM at its credits: "Enjoyed it?" — Recommend it to someone in the
  // household (js/recommend.js). Once per play, only while playing, never
  // taking the focus from the film; Dismiss or seeking back takes it away.
  let filmEndEl = null;
  let filmEndShown = false;
  let filmEndSeq = 0;
  // A film in a franchise (js/franchise.js, src/media/franchises): the end card offers the next
  // one in the person's order. On the server: Play now, counting down under the same rules as
  // episodes. Not on the server: its title page, which presses Save & watch once, and nothing
  // starts by itself.
  let franchiseNextP = null;
  let franchiseAtEnd = null; // the countdown's start, when the film ends first
  let filmEndTimer = null;
  const franchiseNext = () => {
    if (!franchiseNextP) {
      const fid = item.imdbId;
      franchiseNextP = fid && /^tt\d+$/.test(String(fid)) && !isEpisode && !isStreamEpisode && !localEpisode && !item._local
        ? api.franchiseNext(fid, state.profile ? state.profile.id : null).then((r) => (r && r.next) || null).catch(() => { franchiseNextP = null; return null; })
        : Promise.resolve(null);
    }
    return franchiseNextP;
  };
  const hideFilmEnd = () => {
    clearInterval(filmEndTimer);
    franchiseAtEnd = null;
    if (filmEndEl) filmEndEl.remove();
    filmEndEl = null;
  };
  const showRecommendEnd = () => {
    if (!state.profile) return;
    const recItem = { ...item, type: "movie", title: item.title };
    if (!canRecommend(recItem)) return;
    const rb = recommendButton(recItem, { ui: "player.recommend", className: "btn btn-primary focusable" }); // data-ui
    if (!rb) return;
    filmEndEl = el("div", { class: "upnext film-end" },
      el("div", { class: "k" }, "Enjoyed it?"),
      el("div", { class: "t" }, `Recommend “${item.title}” to someone in your household`),
      el("div", { class: "upnext-actions" },
        rb,
        el("button", { "data-ui": "player.upnext.dismiss", class: "btn focusable", onclick: hideFilmEnd }, "Dismiss")));
    overlay.append(filmEndEl);
  };
  const showFranchiseNext = (next) => {
    const e = next.entry;
    const owned = !!(e.onServer && e.onServer.id && e.onServer.type !== "show");
    const autoplay = owned && playerPrefs.get("autoplayNext", true) && !(inParty() && party.role === "guest");
    const counting = autoplay && !(!inParty() && autoRunN >= STILL_WATCHING_AFTER);
    let remaining = 15;
    const ring = el("span", { class: "ring" }, counting ? String(remaining) : "");
    let going = false;
    const play = async (auto) => {
      if (going) return;
      going = true;
      clearInterval(filmEndTimer);
      franchiseAtEnd = null;
      const it = await api.item(e.onServer.id).catch(() => null);
      if (exited) return;
      if (!it || !it.id) {
        going = false;
        toast("Couldn't open the next film — try again", "⚠️");
        return;
      }
      track("feat", { f: auto ? "franchise_next_auto" : "franchise_next_play" });
      // started by itself: one more in the run the next player reads
      if (auto) {
        if (inParty()) autoRun.write(0);
        else autoRun.write(autoRunN + 1, it.id);
      }
      hideFilmEnd();
      goNext(it);
    };
    filmEndEl = el("div", { class: "upnext film-end franchise-next" },
      el("div", { class: "k" }, next.kicker),
      el("div", { class: "t" }, `${e.title} · ${next.position} of ${next.total}`),
      el("div", { class: "upnext-actions" },
        owned
          ? el("button", { "data-ui": "player.franchise.play", class: "btn btn-primary focusable", html: icons.play + "<span>Play now</span>", onclick: () => { noteInput(); play(false); } })
          : (() => {
              // not on the server: Save & watch (a film — its page presses its
              // own Save & watch once); a show: its page (Open / Choose episode)
              const act = entryAction(e);
              const save = act.kind === "save";
              return el("button", { "data-ui": save ? "player.franchise.save" : "player.franchise.open", class: "btn btn-primary focusable",
                html: (save ? icons.download : icons.play) + `<span>${escapeHtml(act.label)}</span>`,
                onclick: () => {
                  noteInput();
                  track("feat", { f: save ? "franchise_next_save" : "franchise_next_open" });
                  hideFilmEnd();
                  saveProgress();
                  navigate(act.href);
                } });
            })(),
        el("button", { "data-ui": "player.franchise.dismiss", class: "btn focusable", onclick: () => { noteInput(); hideFilmEnd(); } },
          counting ? ring : null, counting ? " Dismiss" : "Dismiss")));
    overlay.append(filmEndEl);
    filmEndEl.querySelector(".btn-primary").focus({ preventScroll: true });
    if (counting) {
      franchiseAtEnd = () => play(true);
      filmEndTimer = setInterval(() => {
        if (exited) return hideFilmEnd();
        remaining--;
        ring.textContent = String(Math.max(0, remaining));
        if (remaining <= 0) play(true);
      }, 1000);
    }
  };
  // asked a while into the film, so the card is ready the moment it is due
  const franchiseAsk = setTimeout(() => { if (!exited) franchiseNext(); }, 20000);
  const filmEnd = () => {
    const d = totalDuration();
    if (!d || item._offline || item._local) return;
    const remaining = d - effTime();
    const win = creditsStart && creditsStart < d - 5 ? d - creditsStart : upNextWindow(d);
    if (remaining <= win && !video.paused && !filmEndShown) {
      filmEndShown = true;
      const turn = ++filmEndSeq;
      franchiseNext().then((next) => {
        if (exited || !filmEndShown || turn !== filmEndSeq || filmEndEl) return;
        if (next && next.entry) showFranchiseNext(next);
        else showRecommendEnd();
      });
    } else if (remaining > win + 15 && filmEndShown) {
      // seeked back out of the credits: the card goes (its countdown with it)
      // and comes back when the credits do
      filmEndSeq++;
      hideFilmEnd();
      filmEndShown = false;
    }
  };
  const maybeUpNext = () => {
    if (!isEpisode && !isStreamEpisode && !localEpisode) return filmEnd();
    const d = totalDuration();
    if (!d) return;
    const t = effTime();
    const remaining = d - t;
    // Detected credits: Up Next appears the moment they start. Otherwise the
    // runtime-scaled window near the end.
    const win = creditsStart && creditsStart < d - 5 ? d - creditsStart : upNextWindow(d);
    if (remaining <= win) {
      // Only while actually playing — pausing on (or scrubbing across) the
      // last minute shouldn't pop a countdown over the frame.
      if (!video.paused) showUpNext();
    } else if (remaining > win + 15) {
      // Seeked back out of the credits: retract the popup (cancelling any
      // countdown) and re-arm so it can return when the credits do.
      if (upNextEl) dismissUpNext();
      upNextShown = false;
    }
  };
  video.addEventListener("timeupdate", () => {
    updateScrubber();
    maybeUpNext();
    maybeSkipIntro();
  });
  video.addEventListener("play", () => {
    playBtn.innerHTML = icons.pause;
    overlay.classList.remove("is-paused"); // (the glass's lens is for a still frame only: glass.css "Real glass")
    showControls();
  });
  video.addEventListener("pause", () => {
    playBtn.innerHTML = icons.play;
    overlay.classList.add("is-paused");
    showControls();
  });
  video.addEventListener("waiting", () => {
    spinner.classList.remove("hidden");
    // A torrent stream that stalls mid-playback: bring the peers/speed overlay
    // back (debounced so brief hiccups don't flash it).
    if (isTorrent && item.infoHash) {
      clearTimeout(rebufferTimer);
      rebufferTimer = setTimeout(() => {
        if (!exited && !video.paused && video.readyState < 3)
          startTorrentOverlay(false);
      }, 600);
    }
  });
  // A line that stops keeping up. The stream steps down by itself (file, 720p, 480p) at the
  // same spot, and back up:
  //  - the watcher (below), once a second: the buffer ahead is short AND
  //    fills slower than the film plays, so it steps down before a freeze
  //  - a stall of three seconds, or two short ones within three minutes;
  //    these measure the line first (on a fast line the disk or the server
  //    is slow, and a smaller picture fixes nothing)
  //  - the watcher again: a quarter of a minute with well over what the next
  //    quality needs steps back up, twice a film at most, and never again
  //    once a step up is followed by trouble
  // A chip says what happened, with Revert on a step down; reverting or choosing by hand ends
  // the automatic changes for this film.
  let stallAt = 0;
  let longStallTimer = null;
  let excuseTimer = null;
  let steppingDown = false;
  const stallTimes = [];
  // One small chip in the top corner for every change of quality: a step down ("Auto 720p" with
  // Revert, six seconds), a step up, a pick (two seconds). It only fades.
  let qualityPill = null;
  const qualityChip = (text, ms, action = null) => {
    if (qualityPill) qualityPill.remove();
    const pill = (qualityPill = el("div", { class: "quality-pill hide" }, el("span", {}, text), action));
    overlay.append(pill);
    requestAnimationFrame(() => pill.classList.remove("hide"));
    setTimeout(() => pill.classList.add("hide"), ms);
    setTimeout(() => pill.remove(), ms + 600);
    return pill;
  };
  showQualityNote = (text) => qualityChip(text, 2000);
  const showQualityPill = (hNow, prev) => {
    const pill = qualityChip(`Auto ${hNow}p`, 6000, el("button", {
      class: "focusable",
      title: `${hNow}p for your connection — go back to ${prev ? `${prev}p` : "the original"}`,
      onclick: () => {
        pill.remove();
        excuseUntil = Date.now() + 15000;
        track("feat", { f: "quality_revert" });
        switchQuality(prev);
      },
    }, "Revert"));
  };
  // What the watcher last read off the stream: { kbps (null when the stream's
  // own bitrate is unknown), at }. Fresh, it IS the measurement — no probe.
  let lineEst = null;
  let upsLeft = 2;
  let steppedUpAt = 0;
  // A file whose fetch went SILENT. The browser reads a file on one connection, and when that
  // dies no byte comes and nothing says so; the stall rule would take it for a slow line and
  // step down onto an encode. No "progress" for 4 s while it is loading and under 4 s of
  // picture is left: the file is opened again here (backToFile, a new connection), at most
  // every 15 s, and no step-down meanwhile.
  let fileProgressAt = Date.now();
  for (const heard of ["progress", "loadstart"]) video.addEventListener(heard, () => { fileProgressAt = Date.now(); });
  const fileAhead = () => {
    try {
      const b = video.buffered;
      const t = video.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.25 && b.end(i) > t) return b.end(i) - t;
    } catch {}
    return 0;
  };
  const filePlaying = () => !hls && !usingTranscode && !jitMode && !!video.currentSrc && !item._local && !item._offline && !isTorrent && !onAir();
  const fileSilent = (ms = FILE_SILENT_MS, ahead = 4) => filePlaying() && video.networkState === 2 && Date.now() - fileProgressAt >= ms && fileAhead() < ahead;
  let fileKickAt = 0;
  let fileKickN = 0;
  const fileKick = setInterval(() => {
    if (exited || !filePlaying() || video.paused || probing || seekWait || steppingDown || holdEl) return;
    const now = Date.now();
    if (!fileSilent() || now - fileKickAt < FILE_KICK_EVERY_MS || !fileDirectOk()) return;
    fileKickAt = now;
    fileProgressAt = now; // (a fresh start for the next look)
    const at = backTo(); // (the clock reads 0 while a file is being opened again)
    // the same address first; a second kick under a new one (the browser keeps
    // one loader per address, and that one may be the dead one)
    mark("file-kick", { at: Math.round(at), n: fileKickN + 1 });
    backToFile(at, { fresh: fileKickN++ > 0 });
  }, 1000);
  const stepDown = async (reason = "stalls") => {
    // on a ladder hls.js does the stepping, both ways
    if (ladderAsked) return;
    if (!autoQuality || steppingDown || exited || capH === 480 || probing || seekLocked()) return;
    // On AirPlay the TV fetches the film: this device's buffer and line say nothing about it.
    if (onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
    // a file whose fetch went silent is a dead connection: the kick below asks again, an encode
    // would not come sooner (nor in the half minute after a kick: the line is measured on the
    // same dead sockets)
    if (fileSilent(3000) || (filePlaying() && Date.now() - fileKickAt < FILE_KICK_HOLD_MS)) { mark("step-down-held", { reason, silentMs: Date.now() - fileProgressAt }); return; }
    steppingDown = true;
    try {
      let kbps;
      if (lineEst && Date.now() - lineEst.at < 8000) kbps = lineEst.kbps;
      else {
        const m = await probe();
        if (exited || !autoQuality || !m) return;
        // thin for what is playing now: the file itself, or the 720p stream
        // (bitrate unknown: anything under 8 Mbit/s may well be the reason)
        const thin = capH === 720 ? m.kbps < 2800 : fileKbps != null ? m.kbps < fileKbps * 1.3 : m.kbps < 8000;
        if (!thin) return;
        kbps = m.kbps;
      }
      const prev = capH;
      const next = prev === 720 ? 480 : kbps == null ? 720 : capFor(kbps);
      // trouble soon after a step up: this line does not hold it — stop trying
      if (steppedUpAt && Date.now() - steppedUpAt < 120000) upsLeft = 0;
      lastChangeAt = Date.now();
      stallTimes.length = 0;
      excuseUntil = Date.now() + 15000;
      // Onto the ladder when there can be one — the stream begins on the
      // lighter level and hls.js takes it from there, back up included. The
      // capped offset job otherwise, as before.
      let ok = false;
      // Stepped down off the FILE and the encode is then refused (404, or it died twice there):
      // back to the file, and no more step-downs for this film.
      const fromFile = !usingTranscode && !jitMode && !hls && fileDirectOk();
      const fileIfRefused = () => {
        if (fromFile && !exited) jitFallback = {
          url: transcodeUrl(streamOffset, "h264"),
          run: (at) => { capH = prev; autoQuality = false; backToFile(at); },
        };
      };
      if (ladderEligible()) {
        holdNext = true;
        ok = await tryJitSwitch(effTime(), { startH: next });
        if (!ok) holdNext = false;
        // refused once it has started (jitFallback): what a refusal up front gets, below
        else if (jitFallback) jitFallback.run = (at) => {
          capH = next;
          startTranscodeAt(at, "h264", { quiet: true, live: true }).then((done) => {
            if (!done && !exited) { capH = prev; autoQuality = false; }
            else if (done) fileIfRefused();
          });
        };
      }
      if (!ok && !exited) {
        capH = next;
        ok = await startTranscodeAt(effTime(), "h264", { quiet: true, live: true });
        if (ok) fileIfRefused();
      }
      if (exited) return;
      if (!ok) {
        // the server can't spare an encode: stay as we were, and stop asking
        capH = prev;
        autoQuality = false;
        return;
      }
      reportMark("client_switch", { reason, to: `h264-${next}`, position: effTime() });
      mark("step-down", { reason, to: next }); // (in a problem report's marks: what the stream became)
      track("feat", { f: `quality_stepdown_${next}` });
      showQualityPill(next, prev);
    } finally {
      steppingDown = false;
    }
  };
  const beginStall = () => {
    stallAt = Date.now();
    clearTimeout(longStallTimer);
    longStallTimer = setTimeout(() => stepDown("stalls"), 3000);
  };
  video.addEventListener("seeking", () => {
    excuseUntil = Math.max(excuseUntil, Date.now() + 8000);
    watchFrom = Math.max(watchFrom, Date.now() + 5000);
  });

  // The watcher, once a second: where the buffer ends against three seconds ago. `fill` is
  // seconds of film arriving per second; under 1 with little in hand means a freeze is coming,
  // and times the bitrate it is the line's speed. It only means something while the buffer is
  // short.
  if (canCap) {
    const win = [];
    let thinSince = 0;
    let richSince = 0;
    const bufEnd = () => {
      const b = video.buffered;
      const t = video.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.25 && b.end(i) >= t) return b.end(i);
      return t;
    };
    const watcher = setInterval(() => {
      if (exited) return clearInterval(watcher);
      const now = Date.now();
      // (an hls.js stream before its first frame is starting, not starving: its buffer is short
      // by design, and it has its own watch, see ladderWire)
      if (ladderAsked || !autoQuality || video.paused || video.seeking || probing || steppingDown || holdEl || now < watchFrom || (hls && !firstFrameMarked) || onAir() || video.webkitCurrentPlaybackTargetIsWireless) {
        win.length = 0;
        thinSince = richSince = 0;
        return;
      }
      const end = bufEnd();
      const ahead = end - video.currentTime;
      win.push({ t: now, end });
      while (win.length > 4) win.shift();
      if (win.length < 4) return;
      const fill = (end - win[0].end) / ((now - win[0].t) / 1000);
      const cur = capH === 720 ? 2500 : capH === 480 ? 1200 : fileKbps;

      // short of buffer and not gaining on the playhead (at the film's end the buffer stops
      // growing because nothing is left to fetch)
      const atEnd = Number.isFinite(video.duration) && end >= video.duration - 1.5;
      // Only for hls.js, which keeps 45 s in hand. An iPhone's native HLS and a file played as
      // it is choose their own buffer: "under 8 s and nothing for 3 s" is their normal rhythm
      // on a good line, and stepping down put healthy playback on a live encode. There a real
      // stall decides, unless this device's last measurement (lineKbps) says the line is too
      // thin for this file.
      const thinLine = () => { const k = lineKbps(); return k > 0 && fileKbps > 0 && k < fileKbps * 1.5; };
      const asFile = !hls || (copyFirstUrl != null && stall.url === copyFirstUrl);
      const starving = capH !== 480 && !atEnd && ahead < 8 && fill < 0.9 && (!asFile ? true : !nativeHlsOnly && thinLine());
      if (starving) {
        thinSince = thinSince || now;
        // two seconds of it — or at once when there is almost nothing left
        if (now - thinSince >= 2000 || (ahead < 3 && fill < 0.7)) {
          thinSince = 0;
          win.length = 0;
          lineEst = { kbps: cur != null ? Math.round(cur * Math.max(fill, 0.05)) : null, at: now };
          stepDown("starving");
        }
      } else thinSince = 0;

      // room to spare: what hls.js measured on the segments it fetched
      const est = hls && hls.bandwidthEstimate ? hls.bandwidthEstimate / 1000 : null;
      const need = capH === 480 ? 2800 * 1.6 : capH === 720 && fileKbps != null ? fileKbps * 1.5 : null;
      const rich =
        capH && upsLeft > 0 && est != null && need != null && est >= need &&
        ahead >= 12 && now - lastChangeAt > 45000 && dataMode() !== "saver";
      if (rich) {
        richSince = richSince || now;
        if (now - richSince >= 15000) {
          richSince = 0;
          win.length = 0;
          upsLeft--;
          steppedUpAt = now;
          const to = capH === 480 ? 720 : 0;
          reportMark("client_switch", { reason: "recovered", to: to ? `h264-${to}` : "original", position: effTime() });
          track("feat", { f: `quality_stepup_${to || "original"}` });
          excuseUntil = now + 15000;
          applyQuality(to, { auto: true });
        }
      } else richSince = 0;
    }, 1000);
  }
  video.addEventListener("waiting", () => {
    if (!autoQuality || video.paused || probing || onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
    const left = excuseUntil - Date.now();
    if (left <= 0) return beginStall();
    // Still inside the grace period: look again when it ends. A start that
    // never gets going is a stall too, it just began early.
    clearTimeout(excuseTimer);
    excuseTimer = setTimeout(() => {
      if (!exited && autoQuality && !stallAt && !video.paused && !probing && video.readyState < 3) beginStall();
    }, left + 100);
  });
  // A pause is the viewer's doing: whatever was being timed is void.
  video.addEventListener("pause", () => {
    stallAt = 0;
    clearTimeout(longStallTimer);
    clearTimeout(excuseTimer);
  });
  if (bootCapped) setTimeout(() => { if (!exited && capH) showQualityPill(capH, 0); }, 1200);

  video.addEventListener("playing", () => {
    clearTimeout(longStallTimer);
    clearTimeout(excuseTimer);
    if (stallAt) {
      const now = Date.now();
      if (now - stallAt > 700) {
        stallTimes.push(now);
        while (stallTimes.length && now - stallTimes[0] > 180000) stallTimes.shift();
        if (stallTimes.length >= 2) stepDown("stalls");
      }
      stallAt = 0;
    }
    spinner.classList.add("hidden");
    clearTimeout(rebufferTimer);
    hlsRecoveries = 0; // a working stream earns a fresh recovery budget
    stopTorrentOverlay();
  });
  video.addEventListener("ended", () => {
    // A transcode that "ends" FAR before the known duration is a truncated playlist, not the
    // end of the film: restart it where it died instead of closing the player.
    const d = totalDuration();
    if (usingTranscode && d && d - effTime() > 90) {
      toast("Stream ended early — recovering…", "⚙️");
      // Under a seek that was still landing, the clock is not where the viewer asked to be (the
      // browser clamped it): recover at the seek's target.
      const asked =
        lastNativeSeek && Date.now() - lastNativeSeek.at < 15000 && effTime() < lastNativeSeek.target - 5
          ? lastNativeSeek.target
          : null;
      lastNativeSeek = null;
      startTranscodeAt(asked != null ? asked : effTime(), currentV);
      return;
    }
    saveProgress();
    // the episode ended while the Next episode card counted down: the next
    // episode now, as the countdown would have started it
    if (nextAtEnd && !exited) {
      const next = nextAtEnd;
      if (inParty()) autoRun.write(0);
      else autoRun.write(autoRunN + 1, next.id);
      goNext(next);
      return;
    }
    // a film whose end card was counting down to the next in its franchise
    if (franchiseAtEnd && !exited) {
      const go = franchiseAtEnd;
      franchiseAtEnd = null;
      go();
      return;
    }
    if (!isEpisode && !localEpisode) exit();
  });
  // ---- what the player is doing, for a report sent from it (report.js) ----
  const playerState = () => {
    const o = { id: item.id };
    try {
      let ahead = 0;
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 0.5 && b.end(i) > video.currentTime) ahead = b.end(i) - video.currentTime;
      const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
      const lv = hls && hls.levels && hls.currentLevel >= 0 ? hls.levels[hls.currentLevel] : null;
      const at = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === audioIdx);
      const st = activeTrack >= 0 ? (item.subtitles || [])[activeTrack] : null;
      const src = video.currentSrc && !video.currentSrc.startsWith("blob:") ? video.currentSrc : (hls && hls.url) || "";
      Object.assign(o, {
        pos: Math.round(effTime()), dur: Math.round(totalDuration() || 0) || undefined, ahead: Math.round(ahead * 10) / 10,
        ready: video.readyState, net: video.networkState, paused: video.paused, ended: video.ended || undefined, seeking: video.seeking || undefined,
        rate: video.playbackRate !== 1 ? video.playbackRate : undefined, picture: video.videoHeight ? `${video.videoWidth}x${video.videoHeight}` : undefined,
        dropped: q && q.totalVideoFrames ? `${q.droppedVideoFrames}/${q.totalVideoFrames}` : undefined,
        path: item._offline ? "offline" : isTorrent ? "torrent" : ladderOn ? "ladder" : jitMode ? "jit" : usingTranscode ? "transcode" : "direct",
        v: currentV, cap: capH || undefined, level: lv ? `${lv.height}p` : undefined,
        audio: at ? audioTrackName(at, audioIdx) : undefined, subtitles: st ? st.label || st.lang : "off",
        src: src ? trailPath(src) : undefined, error: video.error ? video.error.code : undefined,
        waiting: playerWaiting() || undefined, client: state.clientId || undefined,
        party: inParty() ? party.role : undefined, airplay: onAir() || undefined,
      });
    } catch {}
    return o;
  };
  // The error card: what happened, Try again from this second, or go back.
  let errorCard = null;
  const hideErrorCard = () => { if (errorCard) errorCard.remove(); errorCard = null; };
  // (`retry` null: nothing to try again — a file this browser cannot play;
  // `title` replaces "Playback stopped", `back` the label of the way out)
  const showErrorCard = (message, retry, { title = "Playback stopped", back = "Back" } = {}) => {
    if (exited) return;
    reportError("media", "the player showed its error card"); // [analytics] that it happened, never the words on it
    trail("err", { w: "card", m: `${title}: ${message}` }); // [report trail] the words the viewer read
    hideErrorCard();
    spinner.classList.add("hidden");
    const again = retry ? el("button", { "data-ui": "player.retry",
      class: "btn btn-primary focusable",
      onclick: () => {
        hideErrorCard();
        spinner.classList.remove("hidden");
        track("feat", { f: "player_retry" });
        try { retry(); } catch {}
      },
    }, "Try again") : null;
    const backBtn = el("button", { class: `btn focusable${again ? "" : " btn-primary"}`, onclick: () => exit() }, back);
    errorCard = el("div", { class: "player-error", role: "alert" },
      el("div", { class: "player-error-glyph" }, "⚠️"),
      el("h3", {}, title),
      el("p", {}, message),
      el("div", { class: "player-error-actions" },
        again,
        backBtn));
    overlay.append(errorCard);
    setTimeout(() => { try { (again || backBtn).focus(); } catch {} }, 0);
  };
  video.addEventListener("playing", () => { if (!localRefusedShown) hideErrorCard(); });

  // A file from this device that this browser will not play. No server can convert it, so the
  // player says WHICH part was refused (sniffed from the file by localplay.js) and what would
  // play.
  let localRefusedShown = false;
  const localRefused = async (what) => {
    if (localRefusedShown || exited) return;
    localRefusedShown = true;
    const info = await sniffLocal(item.id);
    if (exited) return;
    try { video.pause(); } catch {}
    showErrorCard(failureSentence(what, info), null, { title: "Can't play this file here", back: "Choose another file" });
  };
  let localNoSoundSaid = false;
  if (item._local) {
    // the sound plays but there is no picture: the video codec was refused
    // (an audio-only file names no video codec and is left alone)
    video.addEventListener("loadedmetadata", async () => {
      if (video.videoWidth || video.videoHeight) return;
      const info = await sniffLocal(item.id);
      if (info.video && !exited) localRefused("video");
    });
    // The picture plays in silence: Chromium counts decoded audio bytes, and none after a few
    // seconds means the audio codec was refused. Said once; the film goes on.
    video.addEventListener("playing", () => {
      setTimeout(async () => {
        if (exited || localNoSoundSaid || localRefusedShown || video.paused) return;
        if (typeof video.webkitAudioDecodedByteCount !== "number" || video.webkitAudioDecodedByteCount > 0) return;
        const info = await sniffLocal(item.id);
        if (!info.audio || exited) return;
        localNoSoundSaid = true;
        toast(failureSentence("audio", info), "🔇");
      }, 2500);
    });
    // the browser's own audio tracks (Safari; Chrome behind a flag), for the
    // Settings menu's Audio section
    video.addEventListener("loadedmetadata", () => {
      try {
        const at = video.audioTracks;
        if (!at || at.length < 2) return;
        item.audioTracks = [...at].map((t, i) => ({ index: i, language: t.language || "", title: t.label || "" }));
        const on = [...at].findIndex((t) => t.enabled);
        audioIdx = on >= 0 ? on : 0;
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
        if (added) ccBtn.classList.remove("hidden");
      } catch {}
    });
  }

  // A stream that silently stops: the picture freezes and nothing errors. The media clock is
  // watched once a second; a second counts as stalled only when the film has really played on
  // this stream and nothing explains the stop (paused, ended, blocked, hidden tab, a seek or
  // quality change on its way, an error card, AirPlay, the stream's end). Grace periods:
  // excuseUntil.
  // 
  //   6 s  one harmless nudge: hop a gap of up to half a second, or startLoad
  //        on an idle hls.js loader; and play() again
  //  20 s  ONE rebuild here (startHls, same url), only when hls.js's loader is
  //        idle: while it fetches, its own retries own the outcome (until 90 s).
  //        At most two in five minutes
  // +45 s  the rebuilt stream never came back: the error card
  // 
  // Never rebuilt: a torrent still downloading, a watch party, a plain file (load() would
  // re-apply the saved resume point, reset the tracks and drop an iPhone out of fullscreen;
  // real failures reach the "error" listener). Native HLS on an iPhone has its own ladder: a
  // seek in place at 20 s, the stream re-pointed at 45 s, the card at 90 s.
  const STALL_NUDGE_S = 6;
  const STALL_REBUILD_S = 20;
  const STALL_LEAVE_S = 90;
  const STALL_REPOINT_S = 45; // native HLS: the same stream re-pointed (see the kick)
  const STALL_CARD_MS = 45000;
  const STALL_IDLE_MS = 8000;
  const STALL_NUDGE_EVERY_MS = 30000; // a stream that stutters is not nudged on every stutter
  const STALL_MAX_REBUILDS = 2;
  const STALL_BUDGET_MS = 5 * 60000;
  let stGen = hlsGen; // the stream the counters belong to
  let stLastCt = video.currentTime || 0;
  let stMoved = false; // this stream has really played
  let stStalled = 0; // seconds counted
  let stStage = 0; // 0 watching · 1 nudged · 2 done with this stall · 3 native: kicked · 4 native: re-pointed
  let stLastTick = Date.now();
  let stGraceUntil = 0;
  let stSeenUser = 0;
  let stNudgedAt = 0;
  const stRebuilds = [];
  const stReset = () => {
    stStalled = 0;
    stStage = 0;
  };
  // seconds buffered from the playhead on, and the start of a range that
  // begins just ahead of it (null when there is none)
  const stBuffer = (ct) => {
    let ahead = 0;
    let gap = null;
    try {
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) {
        const s = b.start(i);
        const e = b.end(i);
        if (s <= ct + 0.05 && e > ct) ahead = Math.max(ahead, e - ct);
        else if (s > ct && s - ct <= 0.5 && e - s > 0.5) gap = gap == null ? s : Math.min(gap, s);
      }
    } catch {}
    return { ahead, gap };
  };
  const stLoaderIdle = (now) => !stall.inFlight && now - stall.netAt >= STALL_IDLE_MS;
  // content time for a media time on the current stream (for the marks)
  const stContent = (mediaT) => (usingTranscode ? clockBase : 0) + (mediaT || 0);
  const stNote = (stage, mediaT, extra = {}) => {
    const info = {
      stage,
      position: Math.round(stContent(mediaT)),
      path: ladderOn ? "ladder" : jitMode ? "jit" : usingTranscode ? currentV : hls ? "hls" : "direct",
      ...extra,
    };
    reportMark("client_stall", info); // torrents: the per-stream perf record
    mark("stall", info); // library files: the [play] log
    track("feat", { f: `stall_${stage}` });
    if (stage !== "nudge") reportError("stall", `playback stalled (${stage})`, { level: stage === "card" ? "error" : "warn" }); // [analytics]
  };
  const stallWatch = setInterval(() => {
    if (exited) return;
    const now = Date.now();
    const ct = video.currentTime || 0;
    const late = now - stLastTick > 3000; // the timer itself was held up (sleep, throttling)
    stLastTick = now;

    // A rebuild that is still coming back: released once the picture is where
    // it was (or another stream took over); the card if it never arrives.
    const hold = stall.hold;
    if (hold) {
      if (hold.gen !== hlsGen || ct >= hold.pos - 2) stall.hold = null;
      else if (
        !hold.carded && now - hold.at >= STALL_CARD_MS &&
        !video.paused && !document.hidden && !errorCard && !probing && !seekWait
      ) {
        hold.carded = true;
        stopTorrentOverlay();
        stNote("card", hold.pos);
        showErrorCard(
          "The stream stopped and didn't come back by itself. Try again from the same spot, or go back.",
          () => {
            // only while this is still the stream that stopped
            if (exited || stall.hold !== hold || hold.gen !== hlsGen || !stall.url) return;
            startHls(stall.url, hold.pos, stall.lad && ladderNow());
            stall.hold = { gen: hlsGen, pos: hold.pos, at: Date.now(), carded: false };
          },
        );
      }
    }

    // another stream (a seek's restart, a quality change, a fatal-error
    // rebuild): everything starts over, and it has to play before it counts
    if (stGen !== hlsGen) {
      stGen = hlsGen;
      stMoved = false;
      stLastCt = ct;
      return stReset();
    }
    if (document.hidden) {
      stGraceUntil = now + 5000; // a tab coming back gets a moment
      stLastCt = ct;
      return stReset();
    }
    const userSeek = stall.userAt !== stSeenUser;
    stSeenUser = stall.userAt;
    const delta = ct - stLastCt;
    stLastCt = ct;
    if (Math.abs(delta) > 0.2) {
      // the clock moved: playing (a step the size of a second or so), or a jump
      if (delta > 0 && delta <= 4 && !late) stMoved = true;
      return stReset();
    }
    if (
      late || userSeek || !stMoved ||
      (video.paused && !errorPausedAt) || video.ended || playBlocked || errorCard ||
      probing || seekWait || pendingSeek != null || seekPreview != null || scrubDragging ||
      holdEl || steppingDown || video.webkitCurrentPlaybackTargetIsWireless
    ) return stReset();
    // at the end of what the stream has (the film's end, or the edge of a
    // transcode still being made): not a stall this can do anything about
    if (isFinite(video.duration) && video.duration > 0 && ct >= video.duration - 1.5) return stReset();
    // waits that are already understood: paused, not forgotten
    // (a native kick below is a seek that may hang where the stream hangs:
    // from then on a seek in flight no longer pauses the count)
    if ((video.seeking && stStage < 3) || now < excuseUntil || now < stGraceUntil) return;

    stStalled++;

    if (stStage === 0 && stStalled >= STALL_NUDGE_S) {
      stStage = 1;
      if (now - stNudgedAt < STALL_NUDGE_EVERY_MS) return;
      stNudgedAt = now;
      const { ahead, gap } = stBuffer(ct);
      let did = "play";
      try {
        if (ahead < 0.1 && gap != null) {
          video.currentTime = gap + 0.05;
          did = "gap";
        } else if (hls && ahead < 1 && stLoaderIdle(now)) {
          // an explicit position: -1 would mean "the live edge" on a playlist
          // that is still being written (see startPosition in startHls)
          hls.startLoad(ct);
          did = "load";
        }
      } catch {}
      try {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } catch {}
      stNote("nudge", ct, { did });
      return;
    }

    // Native HLS (an iPhone): its loader is out of reach, but a seek to where it stands makes
    // it drop what it waits on and ask again (on AirPlay's twin: a fresh link). Still frozen 25
    // s later, the stream is re-pointed here, which may leave fullscreen. At 90 s, the card.
    if (stStage === 3 && stStalled >= STALL_REPOINT_S) {
      stStage = 4;
      stNote("reload", ct);
      spinner.classList.remove("hidden");
      repoint(airSrc(video.getAttribute("src")), { mediaPos: ct, play: true });
      return;
    }
    if (stStage === 4 && stStalled >= STALL_LEAVE_S) {
      stStage = 2;
      stNote("card", ct);
      const src = video.getAttribute("src");
      showErrorCard(
        "The stream stopped and didn't come back by itself. Try again from the same spot, or go back.",
        () => { if (!exited && !onAir()) repoint(airSrc(src), { mediaPos: ct, play: true }); },
      );
      return;
    }
    if (stStage === 1 && stStalled >= STALL_REBUILD_S) {
      while (stRebuilds.length && now - stRebuilds[0] > STALL_BUDGET_MS) stRebuilds.shift();
      const swarmBound = isTorrent && !(serverLoaded != null && serverLoaded >= 0.99);
      if (nativeHlsOnly && !hls && !swarmBound && !inParty() && video.getAttribute("src")) {
        stStage = 3;
        let did = "seek";
        if (air && air.recover()) did = "link";
        else { try { video.currentTime = Math.max(0, ct - 0.05); } catch {} }
        stNote("kick", ct, { did });
        return;
      }
      const why =
        !hls || nativeHlsOnly || !stall.url ? "not-hls"
        : swarmBound ? "swarm"
        : inParty() ? "party"
        : stRebuilds.length >= STALL_MAX_REBUILDS ? "budget"
        : !stLoaderIdle(now) ? "loading"
        : null;
      if (why) {
        // "loading" can pass (hls.js gives up on a request); the rest cannot
        if (why !== "loading" || stStalled >= STALL_LEAVE_S) {
          stStage = 2;
          // the rebuilds this stream may have are spent and it is still
          // frozen: never a still picture with nothing said — the card, with
          // Try again from this spot
          if (why === "budget") {
            stNote("card", ct, { why });
            const url = stall.url;
            const lad = stall.lad;
            showErrorCard(
              "The stream stopped and didn't come back by itself. Try again from the same spot, or go back.",
              () => { if (!exited && !onAir() && url) { stRebuilds.length = 0; startHls(url, ct, lad && ladderNow()); } },
            );
          } else stNote("left", ct, { why });
        }
        return;
      }
      stStage = 2;
      stRebuilds.push(now);
      stNote("rebuild", ct);
      // what the fatal-error handler does before it rebuilds: the element is
      // about to be reset, so say that something is happening
      spinner.classList.remove("hidden");
      if (isTorrent && item.infoHash) startTorrentOverlay(false);
      startHls(stall.url, ct, stall.lad && ladderNow()); // same url, back at this media time
      stall.hold = { gen: hlsGen, pos: ct, at: now, carded: false };
      stGen = hlsGen;
      stMoved = false;
      stLastCt = 0;
      stReset();
    }
  }, 1000);

  // Back online: hls.js asks again on its back-off, up to 8 s apart, so the moment the browser
  // is online the stream asks for what it needs. Not under a seek, a rebuild or AirPlay.
  const onOnline = () => {
    try {
      if (exited || !hls || probing || onAir() || hls.media !== video || !(hls.levels && hls.levels.length)) return;
      mark("online", { at: Math.round(effTime()) });
      hls.startLoad(video.currentTime || 0);
    } catch {}
  };
  window.addEventListener("online", onOnline);

  // Media Session: lock screen, headset buttons, media keys, Dynamic Island. It is handed back
  // IN the route cleanup (msRelease), never on a timer: the next episode's player has written
  // its own by then.
  let msRelease = null;
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const art = item.cover || item.poster || (item.showId ? `/img/cover/${item.showId}` : null);
    const abs = (u) => { try { return new URL(u, location.origin).href; } catch { return null; } };
    try {
      ms.metadata = new MediaMetadata({
        title: isEpisode ? `S${item.season} E${item.episode}${item.title && !/^Episode \d+$/.test(item.title) ? ` · ${item.title}` : ""}` : localEpisode ? `${item.epCode} · ${item.title}` : item.title || "Aurora",
        artist: isEpisode || localEpisode ? item.showTitle || "" : item.year ? String(item.year) : "",
        album: "Aurora",
        artwork: art && abs(art) ? [{ src: abs(art), sizes: "512x512" }] : [],
      });
    } catch {}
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
        if (exited || video.paused || video.ended || video.readyState < 2) return;
        if (document.pictureInPictureElement || !video.requestPictureInPicture) return;
        video.requestPictureInPicture().then(() => track("feat", { f: "pip_auto" })).catch(() => {});
      } catch {}
    });
    const position = () => {
      if (exited) return void clearInterval(msTimer); // (the session itself: msRelease)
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
    msRelease = () => {
      clearInterval(msTimer);
      try { ms.metadata = null; ms.playbackState = "none"; } catch {}
      for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto", "stop", "enterpictureinpicture"]) on(a, null);
    };
  }

  // Seconds this device has really played of a COPY stream (jit, or an
  // offset copy): the proof that it decodes the file's video as it is (see
  // the "error" listener below).
  let copyPlayed = 0;
  let filePlayed = 0; // …and of the file itself, played as it is
  let wholePlayed = 0; // …and of an encode on the whole film's playlist (wholeAt)
  const onWhole = () => nativeHlsOnly && jitMode && currentV === "h264";
  const played = () => (!usingTranscode ? filePlayed : onWhole() ? wholePlayed : copyPlayed);
  let copyLastT = null;
  // Where the film was last seen MOVING, in content time. After a native
  // stream errors, the element's own clock is not to be trusted: a reload
  // that failed leaves it at 0. Every way back below starts from here.
  let lastGood = null;
  video.addEventListener("timeupdate", () => {
    const t = video.currentTime || 0;
    if (copyLastT != null && !video.paused && !onAir()) {
      const d = t - copyLastT;
      if (d > 0 && d < 2) {
        if (!usingTranscode && !hls) filePlayed += d;
        else if (usingTranscode && currentV === "copy") copyPlayed += d;
        else if (onWhole()) wholePlayed += d;
      }
    }
    if (copyLastT != null && !video.paused && !video.seeking && t > 0.5) {
      const d = t - copyLastT;
      if (d > 0 && d < 2) lastGood = effTime();
    }
    copyLastT = t;
  });
  // The content position to come back to: the playhead while it is real,
  // else where the film was last seen moving.
  const backTo = () => ((video.currentTime || 0) > 0.5 || lastGood == null ? effTime() : lastGood);
  // The same native stream again where it stopped, each try later than the last: a minute in
  // all, at most six in five minutes, which outlasts a server restart or a Wi-Fi hand-over —
  // and at once when a server that was away answers again. A minute of film played since the
  // last try starts the count over. false when it is spent (then the card below).
  const NATIVE_RETRY_S = [1, 2, 4, 8, 15, 30];
  let nativeBeat = null; // the card's background retry (below): off the moment the film plays
  video.addEventListener("playing", () => { clearTimeout(nativeBeat); nativeBeat = null; });
  const nativeRetries = [];
  let nativePlayed = 0; // (what had been played at the last try)
  const nativeAgain = () => {
    const now = Date.now();
    if (copyPlayed + filePlayed - nativePlayed >= 60) nativeRetries.length = 0;
    nativePlayed = copyPlayed + filePlayed;
    while (nativeRetries.length && now - nativeRetries[0] > 5 * 60000) nativeRetries.shift();
    const src = video.getAttribute("src");
    if (nativeRetries.length >= NATIVE_RETRY_S.length || !src || hls) return false;
    nativeRetries.push(now);
    const mediaPos = Math.max(0, backTo() - (usingTranscode ? clockBase : 0));
    const n = nativeRetries.length;
    mark("media-error", { did: "again", n, at: Math.round(effTime()), played: Math.round(played()) });
    spinner.classList.remove("hidden");
    const gen = hlsGen;
    const due = now + 1000 * NATIVE_RETRY_S[n - 1];
    let away = false;
    const step = async () => {
      const left = due - Date.now();
      if (left > 0) {
        const up = await Promise.race([
          fetch("/healthz", { cache: "no-store" }).then((res) => res.ok, () => false),
          new Promise((done) => setTimeout(done, Math.min(left, 3000), false)),
        ]);
        if (!up) away = true;
        if (!up || !away) return void setTimeout(step, Math.max(0, Math.min(1000, due - Date.now())));
      }
      if (exited || onAir() || gen !== hlsGen) return;
      repoint(airSrc(src), { mediaPos, play: true });
    };
    step();
    return true;
  };
  // The same hls.js stream again, here, when the media pipeline under it failed: a fresh
  // MediaSource after 0.3 s, then 2 s. A third within three minutes shows the card (Try again),
  // with one more try every 30 s behind it.
  const MSE_AGAIN_MAX = 2;
  const MSE_AGAIN_WINDOW_MS = 3 * 60000;
  const mseAgains = [];
  let mseTimer = null;
  let mseBeat = null;
  video.addEventListener("playing", () => { clearTimeout(mseBeat); mseBeat = null; });
  mseAgain = (why) => {
    const url = stall.url;
    if (exited || onAir() || !url) return false;
    const lad = stall.lad;
    const now = Date.now();
    while (mseAgains.length && now - mseAgains[0] > MSE_AGAIN_WINDOW_MS) mseAgains.shift();
    const content = backTo();
    const pos = Math.max(0, content - (usingTranscode ? clockBase : 0));
    const again = () => {
      if (exited || onAir()) return;
      startHls(url, pos, lad && ladderNow());
      // (this has its own card: the stall watcher's hold only keeps the 0
      // the reset element reports out of the saved place)
      if (pos > 2) stall.hold = { gen: hlsGen, pos, at: Date.now(), carded: true };
    };
    clearTimeout(mseTimer);
    if (mseAgains.length >= MSE_AGAIN_MAX) {
      // a copy this device has not really played (half a minute of it) that
      // keeps failing: its decoder may refuse the file's video after all —
      // the full encode, as a copy refused at its start gets (below)
      if (usingTranscode && currentV === "copy" && !switchedToTranscode && copyPlayed < 30) {
        switchedToTranscode = true;
        copyRefused = true;
        toast("This device refused the fast path — re-encoding instead…", "⚙️");
        reportMark("client_switch", { reason: "media-error", to: "h264", position: content });
        mark("media-error", { did: "h264", why, played: Math.round(copyPlayed) });
        startTranscodeAt(content, "h264", { fallbackToZero: true });
        return true;
      }
      mark("media-error", { did: "card", why, at: Math.round(content) });
      try { if (hls) hls.stopLoad(); } catch {}
      const retry = () => { mseAgains.length = 0; clearTimeout(mseBeat); again(); };
      showErrorCard("The film stopped and didn't come back by itself. Try again from the same spot, or go back.", retry);
      clearTimeout(mseBeat);
      const beat = () => {
        if (exited || !errorCard) return;
        hideErrorCard();
        spinner.classList.remove("hidden");
        again();
      };
      mseBeat = setTimeout(beat, 30000);
      return true;
    }
    mseAgains.push(now);
    mark("media-error", { did: "rebuild", why, n: mseAgains.length, at: Math.round(content) });
    spinner.classList.remove("hidden");
    mseTimer = setTimeout(again, mseAgains.length === 1 ? 300 : 2000);
    return true;
  };
  video.addEventListener("playing", () => { errorPausedAt = 0; });
  video.addEventListener("error", () => {
    // (the element pauses itself on an error: that pause is not the viewer's —
    // the stall watcher keeps counting through it)
    errorPausedAt = Date.now();
    // An hls.js stream this element has been PLAYING that fails in the element is the media
    // pipeline, not a refused codec: mseAgain. A copy refused from its first frame goes on
    // below.
    if (hls && !onAir() && stall.url && stGen === hlsGen && stMoved) {
      if (mseAgain("element")) return;
    }
    // On AirPlay the error is the TV's: a fresh link, or a word on why
    // (js/airplay.js) — never this device's fallbacks below
    if (air && air.onError()) return;
    if (onAir()) return;
    // the phone's own stream on its AirPlay twin: the link ended (expired,
    // the server restarted) — a fresh one, same stream, same spot
    if (air && air.recover()) return;
    // a file from this device: no server to convert it — say why, once
    if (item._local) return void localRefused("file");
    // The element's error is also how a dropped connection or a server restart ends. What this
    // device has been playing — the file itself, or on an iPhone a copy — it does not refuse:
    // the same again first, here, a few times. (3: the picture could not be decoded.)
    const code = video.error ? video.error.code : 0;
    const playedHere = usingTranscode
      ? nativeHlsOnly && (currentV === "copy" || onWhole()) && played() >= 30
      : !hls && !isTorrent && code !== 3 && (filePlayed >= 10 || code === 2);
    if (playedHere) {
      if (nativeAgain()) return;
      // Still failing after a minute: the server or the line is away, and an encode would not
      // help. Say so, keep trying, let the viewer try now.
      const src = video.getAttribute("src");
      const pos = backTo();
      spinner.classList.add("hidden");
      mark("media-error", { did: "card", at: Math.round(pos), played: Math.round(played()) });
      const again = () => {
        if (exited || onAir() || !src) return;
        nativeRetries.length = 0;
        repoint(airSrc(src), { mediaPos: Math.max(0, pos - (usingTranscode ? clockBase : 0)), play: true });
      };
      showErrorCard("The stream stopped answering. Aurora keeps trying in the background — or try again now.", again);
      clearTimeout(nativeBeat);
      nativeBeat = setTimeout(again, 30000);
      return;
    }
    // A decode or format error on a direct stream → the transcode, before giving up.
    if (canFallback && !switchedToTranscode) {
      fallbackToTranscode();
      return;
    }
    // An encode on the whole film's playlist that will not start here: the offset job.
    if (onWhole() && !wholeRefused.has(capH || 0)) {
      wholeRefused.add(capH || 0);
      mark("media-error", { did: "offset", played: Math.round(played()) });
      startTranscodeAt(backTo(), "h264", { fallbackToZero: true });
      return;
    }
    // A copy refused by the device: the h264 encode, from here, is the one thing every device
    // decodes.
    if (usingTranscode && currentV === "copy" && !switchedToTranscode) {
      switchedToTranscode = true;
      copyRefused = true; // remember: no later "upgrade" may ping-pong back to copy
      toast("This device refused the fast path — re-encoding instead…", "⚙️");
      reportMark("client_switch", { reason: "media-error", to: "h264", position: backTo() });
      mark("media-error", { did: "h264", played: Math.round(copyPlayed) });
      startTranscodeAt(backTo(), "h264", { fallbackToZero: true });
      return;
    }
    mark("media-error", { did: "card", why: `code${code}`, at: Math.round(backTo()), played: Math.round(played()) });
    showErrorCard(
      "This device couldn't play the file as it is. Trying again re-encodes it into a format every device plays.",
      () => {
        if (item.transcodeBase || !isTorrent) {
          if (!item.transcodeBase) item.transcodeBase = `/stream/transcode/${item.id}`;
          startTranscodeAt(effTime(), "h264", { fallbackToZero: true });
        } else {
          video.load();
          video.play().catch(() => {});
        }
      },
    );
  });
  // Single click toggles play/controls. Double: a mouse goes fullscreen; on touch the
  // left/right third is -10/+10 s and the middle fullscreen. TV remotes never fire pointer
  // events.
  let clickTimer = null;
  let lastPointerType = "mouse";
  video.addEventListener(
    "pointerdown",
    (e) => { lastPointerType = e.pointerType || "mouse"; },
    { passive: true },
  );
  // The ripple under a double tap — a soft disc where the finger landed,
  // saying which way and how far, the way iOS players do it.
  const tapRipple = (side, x, y) => {
    const r = overlay.getBoundingClientRect();
    const node = el("div", { class: `tap-ripple ${side}`, style: { left: `${x - r.left}px`, top: `${y - r.top}px` } },
      el("span", {}, side === "left" ? "−10s" : "+10s"));
    overlay.append(node);
    setTimeout(() => node.remove(), 700);
    try { if (navigator.vibrate) navigator.vibrate(8); } catch {}
  };
  video.addEventListener("click", (e) => {
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
      if (lastPointerType === "touch") {
        const r = video.getBoundingClientRect();
        const f = r.width > 0 ? (e.clientX - r.left) / r.width : 0.5;
        if (f < 0.35) return (tapRipple("left", e.clientX, e.clientY), skip(-1));
        if (f > 0.65) return (tapRipple("right", e.clientX, e.clientY), skip(1));
      }
      toggleFullscreen();
      return;
    }
    clickTimer = setTimeout(() => {
      clickTimer = null;
      if (controlsHidden()) showControls();
      else togglePlay();
    }, 250);
  });

  // Real watch time: the clock adds only what PLAYED, each report carries
  // it, and the server credits no more than that.
  const watchClock = createWatchClock();
  const reallyPlaying = () => !video.paused && !video.seeking && !video.ended && video.readyState >= 3;
  const playState = () => (video.ended ? "ended" : video.paused ? "paused" : reallyPlaying() ? "playing" : "buffering");
  video.addEventListener("timeupdate", () => watchClock.tick(effTime(), { playing: reallyPlaying(), rate: video.playbackRate || 1 }));
  video.addEventListener("seeking", () => watchClock.reset());
  const report = () => {
    if (item._local || exited) return;
    watchClock.tick(effTime(), { playing: reallyPlaying(), rate: video.playbackRate || 1 });
    // Keep the admin panel's live view honest: position/duration ride along,
    // paused or not (a paused player still holds the title open) — and what
    // played since the last report, which is all that counts as watch time.
    reportActivity("Watching", activityLabel, {
      position: effTime() || 0,
      duration: totalDuration() || 0,
      played: watchClock.take(),
      state: playState(),
      rate: video.playbackRate || 1,
      visible: document.visibilityState !== "hidden",
      // What THIS device's element believes, against the total we compute: on an iPhone the
      // native fullscreen player shows the element's value.
      streamDuration: isFinite(video.duration)
        ? Math.round(video.duration)
        : null,
      streamReady: video.readyState,
    });
  };
  // a pause, a resume, the page hidden: said now (the admin's playing/paused,
  // and the last seconds played before a tab goes to sleep), at most once a second
  let reportedAt = 0;
  const reportSoon = () => { if (performance.now() - reportedAt > 1000) { reportedAt = performance.now(); report(); } };
  for (const ev of ["pause", "playing", "ended"]) video.addEventListener(ev, reportSoon);
  const onHidden = () => { if (document.visibilityState === "hidden") report(); };
  document.addEventListener("visibilitychange", onHidden);
  saveTimer = setInterval(() => {
    if (!video.paused) saveProgress();
    reportedAt = performance.now();
    report();
  }, 5000);

  // Input. "Still watching?" hears every real one. The listeners on window and document are
  // removed in the route cleanup. A pointermove counts only when the pointer moved: browsers
  // fire one when the page moves under it.
  let lastPtr = null;
  const onRealMove = (e) => {
    const at = `${e.screenX},${e.screenY}`;
    if (lastPtr !== null && at !== lastPtr) noteInput();
    lastPtr = at;
  };
  const onAnyInput = () => noteInput();
  overlay.addEventListener("pointermove", onRealMove, { passive: true });
  overlay.addEventListener("pointerdown", onAnyInput, { passive: true });
  overlay.addEventListener("touchstart", onAnyInput, { passive: true });
  overlay.addEventListener("wheel", onAnyInput, { passive: true });
  window.addEventListener("keydown", onAnyInput, true); // capture: before anything can swallow it
  document.addEventListener("nav-move", onAnyInput);
  document.addEventListener("media-key", onAnyInput);

  const onPointerMove = () => showControls();
  overlay.addEventListener("pointermove", onPointerMove); // mouse, pen and finger alike
  overlay.addEventListener("touchstart", onPointerMove, { passive: true });
  overlay.addEventListener("wheel", onPointerMove, { passive: true });

  // (the Recommend sheet over the film counts too: its keys are its own)
  const typing = () =>
    !!document.querySelector(".modal-backdrop:not(.leaving), .look-notice-wrap") || /INPUT|TEXTAREA/.test((document.activeElement && document.activeElement.tagName) || "");
  const onNavMove = (e) => {
    if (typing()) return;
    const dir = e.detail;
    if (controlsHidden()) {
      if (dir === "left") {
        skip(-1);
        e.preventDefault();
      } else if (dir === "right") {
        skip(1);
        e.preventDefault();
      } else {
        showControls();
        scrubber.focus({ preventScroll: true });
        e.preventDefault();
      }
      return;
    }
    showControls();
    // Left/right seek, except on a focused control, where they walk the row (a D-pad crosses
    // the bar that way).
    if (dir === "left" || dir === "right") {
      const focused = document.activeElement;
      const onControl =
        focused &&
        focused !== scrubber &&
        overlay.contains(focused) &&
        focused.closest(".player-controls, .menu");
      if (!onControl) {
        skip(dir === "left" ? -1 : 1);
        e.preventDefault();
        return;
      }
    }
    // On the volume slider, up/down adjusts volume (left/right freely moves
    // focus to the neighbouring controls, so the slider never traps the D-pad)
    if (
      document.activeElement === volSlider &&
      (dir === "up" || dir === "down")
    ) {
      video.muted = false;
      video.volume = Math.max(
        0,
        Math.min(1, video.volume + (dir === "up" ? 0.1 : -0.1)),
      );
      playerPrefs.set("volume", video.volume);
      paintVolume();
      e.preventDefault();
    }
  };
  document.addEventListener("nav-move", onNavMove);

  const onKey = (e) => {
    if (typing()) return;
    const k = e.key;
    if (k === " " || e.keyCode === 32) {
      togglePlay();
      e.preventDefault();
    } else if ((k === "Enter" || e.keyCode === 13) && controlsHidden()) {
      togglePlay();
      e.preventDefault();
    } else if (k === "m" || k === "M") {
      toggleMute();
      showControls();
    } else if (k === "f" || k === "F") {
      toggleFullscreen();
    } else if ((k === "c" || k === "C") && (item.subtitles || []).length > 0) {
      showControls();
      toggleMenu("cc");
    }
  };
  document.addEventListener("keydown", onKey);

  const onMediaKey = (e) => {
    const action = e.detail;
    if (action === "playpause") togglePlay();
    else if (action === "play") {
      video.play().catch(() => {});
      partyUser(true);
    } else if (action === "pause") {
      video.pause();
      partyUser(false);
    }
    else if (action === "rewind") skip(-1);
    else if (action === "forward") skip(1);
    else if (action === "stop") exit();
  };
  document.addEventListener("media-key", onMediaKey);

  const onBack = (e) => {
    if (document.querySelector(".modal-backdrop:not(.leaving), .look-notice-wrap, .person-wrap")) return; // a sheet owns Back
    e.preventDefault();
    if (xraySheet) return closeXray(); // Back / Escape closes the X-Ray sheet, not the film
    if (upNextEl) return dismissUpNext();
    if (menuHost.childElementCount > 0) {
      closeMenu();
      showControls();
      return;
    }
    if (!controlsHidden() && !video.paused) {
      hideControls();
      return;
    }
    exit();
  };
  document.addEventListener("ui-back", onBack);

  // Torrent subtitles (Hebrew / English / Russian) are fetched asynchronously after play
  // starts — add them as switchable tracks the moment they arrive.
  const addTracks = (tracks) => {
    const have = new Set(
      [...video.querySelectorAll("track")].map(trackSrcOf),
    );
    let firstNew = -1;
    for (const t of tracks) {
      if (have.has(t.url)) continue;
      const trackEl = el("track", {
        kind: "subtitles",
        label: t.label,
        "data-src": t.url,
        srclang: t.lang || "",
      });
      armTrackOffset(trackEl);
      video.append(trackEl);
      // Keep item.subtitles in sync with the DOM tracks so the CC menu lists
      // dynamically-added tracks (external fetch / resume / OCR) too.
      if (!item.subtitles) item.subtitles = [];
      if (!item.subtitles.some((s) => s.url === t.url)) item.subtitles.push(t);
      if (firstNew === -1)
        firstNew = video.querySelectorAll("track").length - 1;
    }
    if (firstNew === -1) return;
    ccBtn.classList.remove("hidden");
    if (activeTrack === -1 && !autoSubsApplied) {
      autoSubsApplied = true;
      const auto = autoTrackIndex(firstNew); // preferred language, else the first new one
      if (auto >= 0) selectTrack(auto);
    }
  };
  const onTorrentSubs = (e) => {
    if (e.detail && e.detail.id === item.id) addTracks(e.detail.subtitles);
  };
  document.addEventListener("torrent-subs", onTorrentSubs);
  // subs may already be present if the fetch resolved before the player mounted
  if (isTorrent && item.subtitles && item.subtitles.length)
    addTracks(item.subtitles);
  // Resuming a stream from Continue Watching skips the Discover page's subtitle
  // fetch. Fetch them here — but deferred + re-checked, so on a normal play we
  // don't double-fetch (and double-add) alongside the Discover page's own fetch.
  if (isTorrent && item.imdbId) {
    setTimeout(() => {
      if (exited || (item.subtitles && item.subtitles.length)) return;
      const subType = item.season && item.episode ? "series" : "movie";
      api
        .torrentSubtitles(subType, item.imdbId, item.season, item.episode, item.release || null)
        .then(({ subtitles }) => {
          if (subtitles && subtitles.length) addTracks(subtitles);
        })
        .catch(() => {});
    }, 2500);
  }

  // A subtitle that arrives while watching joins the menu, and is switched on when it is in the
  // viewer's language, unless that overrules them: "Off" stays off, a remembered language that
  // is already here stays, a pick by hand in this session is never undone.
  let awaitingAi = null; // the language the server is translating into for this title
  const switchToWanted = (want, words) => {
    const i = bestTrackIndex(item.subtitles || [], want);
    const mine = normPick(profilePick("subPick"));
    const overruled = subsPickedByHand || mine === "off" || (mine && mine !== want && bestTrackIndex(item.subtitles || [], mine) >= 0);
    if (i >= 0 && !overruled && i !== activeTrack) {
      selectTrack(i);
      toast(words, "💬");
    }
  };
  // Auto-subtitles: the language from Settings is missing here, so the server fetches one,
  // keeps it next to the file, and it switches on when it lands.
  if (!isTorrent && !item._offline && playerPrefs.get("subsDefault", true)) {
    const want = playerPrefs.get("subLang", "any");
    const test = SUB_LANG_TEST[want];
    // (lang.js: a "he" / "heb" / "iw" tag, or a label in any of its spellings)
    const matches = (t) => !!test && langOf(t) === want;
    if (test && !(item.subtitles || []).some(matches)) {
      api.subtitlesFetch(item.id, want)
        .then((r) => {
          // none from the providers: the server translates one (src/media/
          // subai.js) and says so; it arrives with "subtitle_sync" below
          if (!exited && r && r.ai && !(r.tracks || []).length) {
            awaitingAi = want;
            toast("No Hebrew subtitles yet — translating with AI, ready in a few minutes", "💬", null, { quiet: true });
          }
          if (exited || !r || !r.tracks || !r.tracks.length) return;
          addTracks(r.tracks.map((t) => ({ ...t, lang: t.lang || want })));
          switchToWanted(want, `${SUB_LANG_NAME[want] || "Matching"} subtitles found — switched on`);
        })
        .catch(() => {});
    }
  }
  const unsubOcr = onMessage("subtitle_ocr", async (msg) => {
    if (msg.status !== "done" || item._local) return;
    try {
      const fresh = await api.item(item.id);
      const have = new Set((item.subtitles || []).map((t) => t.url));
      for (const t of fresh.subtitles || []) {
        if (have.has(t.url)) continue;
        item.subtitles.push(t);
        const trackEl = el("track", {
          kind: "subtitles",
          label: t.label,
          "data-src": t.url,
        });
        armTrackOffset(trackEl);
        video.append(trackEl);
        ccBtn.classList.remove("hidden");
        if (activeTrack === -1) {
          const auto = autoTrackIndex(item.subtitles.length - 1);
          if (auto >= 0) selectTrack(auto);
        }
      }
    } catch {}
  });

  // A subtitle of THIS title was lined up with the sound, here or elsewhere ("subtitle_sync"):
  // learn the new star and timing by url (the menu's order is the <track> order and must not
  // move), refetch the showing track if its timing changed, and move to the starred one only
  // when nobody chose by hand in this session.
  const unsubSync = onMessage("subtitle_sync", async (msg) => {
    if (!msg || msg.id !== item.id || exited) return;
    let fresh;
    // past the read cache (api.js warmed: a minute), or the news is not in
    // the answer — the title opened less than a minute ago
    forgetWarm(`/api/item/${encodeURIComponent(item.id)}`);
    try { fresh = await api.item(item.id); } catch { return; }
    if (exited || !fresh) return;
    const byUrl = new Map((fresh.subtitles || []).map((t) => [trackPath(t), t]));
    // tracks new to this title (the server's AI translation): added at the
    // end (the menu's order never moves), and switched on for the viewer who
    // was waiting for that language
    {
      const have = new Set((item.subtitles || []).map(trackPath));
      const added = (fresh.subtitles || []).filter((t) => !have.has(trackPath(t)));
      if (added.length) {
        addTracks(added);
        // (the language this viewer's subtitles follow: the last pick by
        // hand, else Settings — autoTrackIndex)
        const last = normPick(profilePick("subPick"));
        const want = awaitingAi || (SUB_LANG_TEST[last] ? last : playerPrefs.get("subLang", "any"));
        if ((awaitingAi || SUB_LANG_TEST[last] || playerPrefs.get("subsDefault", true)) && SUB_LANG_TEST[want] && added.some((t) => langOf(t) === want)) {
          awaitingAi = null;
          const t = added.find((x) => langOf(x) === want);
          switchToWanted(want, t.ai ? "Hebrew subtitles translated with AI — switched on" : `${SUB_LANG_NAME[want] || "Matching"} subtitles found — switched on`);
        }
      }
    }
    const changed = new Set();
    for (const t of item.subtitles || []) {
      const f = byUrl.get(trackPath(t));
      if (!f) continue;
      if (JSON.stringify(f.timing || null) !== JSON.stringify(t.timing || null)) changed.add(trackPath(t));
      t.timing = f.timing;
      t.star = f.star;
      t.starWhy = f.starWhy;
    }
    const shown = activeTrack >= 0 ? (item.subtitles || [])[activeTrack] : null;
    if (shown && changed.has(trackPath(shown))) {
      const mine = justSynced.get(trackPath(shown));
      if (!mine || Date.now() - mine > 15000) refetchTrack(activeTrack);
    }
    if (shown && !shown.star && !subsPickedByHand && autoSubsApplied) {
      const lang = langOf(shown);
      const i = lang ? bestTrackIndex(item.subtitles || [], lang) : -1;
      if (i >= 0 && i !== activeTrack && item.subtitles[i].star) {
        selectTrack(i);
        toast(`Switched to “${item.subtitles[i].label}” — matches this release`, "💬", null, { quiet: true });
      }
    }
  });

  // ---------- exit ----------
  let exitConfirmed = false;
  const exit = () => {
    if (exited) return;
    if (inParty() && party.role === "host" && party.current.members.length > 1 && !exitConfirmed) {
      exitConfirmed = true;
      setTimeout(() => { exitConfirmed = false; }, 6000);
      const next = party.current.members.find((m) => m.id !== party.me && !m.away) || party.current.members.find((m) => m.id !== party.me);
      toast(`Leaving hands the party to ${next ? next.name : "the others"} — press Back again to leave`, "👥");
      return;
    }
    report(); // the last seconds played, before the player says it is gone
    exited = true;
    saveProgress();
    reportActivity("Browsing");
    // Torrent sources remember where they came from (the Discover detail page)
    if (item.returnHash && item.returnHash !== location.hash)
      navigate(item.returnHash);
    else if (isEpisode && item.showId) {
      // Opened from the show's own page: go BACK to it. Pushing it again left
      // Back on the show page pointing into the player, round and round.
      if (enteredFrom === `#/show/${item.showId}` && history.length > 1) history.back();
      else navigate(`#/show/${item.showId}`);
    }
    else if (history.length > 1) history.back();
    else navigate("#/");
  };

  // Tells the server nobody watches this here any more: its producers stop now and the encoder
  // is free. A beacon, so it leaves with a closing tab too.
  const sayBye = () => {
    if (!jitMode || isTorrent || !item.id) return;
    try { navigator.sendBeacon(`/stream/transcode/${encodeURIComponent(item.id)}/jit/bye`); } catch {}
  };
  window.addEventListener("pagehide", sayBye);

  // First picture, once: ONE definition for the play mark, the statistics and the timing
  // harness (tools/ttff/lib.js): the first frame of the film AS ASKED FOR (at the resume point,
  // not one from the top or from a seek on its way), stamped with that frame's own time. Where
  // frames cannot be watched, the element's `playing` event.
  let firstFrameMarked = false;
  const firstFrame = (at) => {
    if (firstFrameMarked || exited) return;
    firstFrameMarked = true;
    const ms = Math.round(at - t0);
    mark("first-frame", { transcode: usingTranscode, jit: jitMode, v: currentV || null }, at);
    track("play", {
      ms,
      path: jitMode ? "jit" : usingTranscode ? currentV : "direct",
      kind: isTorrent ? "torrent" : item._offline ? "offline" : "library",
    });
    playFirstFrame(ms, { torrent: isTorrent, offline: !!item._offline, remux: jitMode, transcode: usingTranscode }); // [analytics]
    startSteps.frame = at;
    subsLater();
    // A moment later (the first segment's timing entry lands when it has
    // arrived whole): the start-up, step by step, from the press.
    startSteps.startupTimer = setTimeout(() => {
      if (exited) return;
      try {
        const isMedia = (u) => /\/stream\/(video|transcode|torrent)\//.test(u) || /\/offline\/(media|file)\//.test(u);
        const entries = (performance.getEntriesByType ? performance.getEntriesByType("resource") : []).filter((e) => e.startTime >= pressAt - 5);
        const fm = firstMedia(entries, isMedia, pressAt);
        const at2 = { ...startSteps };
        if (fm) {
          if (fm.ask != null) at2.ask = Math.min(at2.ask != null ? at2.ask : Infinity, fm.ask);
          if (fm.byte != null) at2.byte = fm.byte;
        }
        if (at2.byte == null && startSteps.byteSeen != null) at2.byte = startSteps.byteSeen;
        const path = isTorrent ? "torrent" : item._offline ? "offline" : jitMode ? "jit" : usingTranscode ? (currentV === "copy" ? "copy" : "encode") : "direct";
        startup = startupOf({ press: pressAt, at: at2, path, srv: serverSide(entries, isMedia) });
        if (!startup) return;
        const body = { total: startup.total, slow: startup.slow, path, steps: stepsText(startup), ...(startup.srv && startup.srv.seg != null ? { seg: startup.srv.seg } : {}), ...(startup.srv && startup.srv.playlist != null ? { pl: startup.srv.playlist } : {}) };
        playMarks.push({ name: "start-up", ms: startup.total, ...body });
        if (startup.total >= SLOW_START_MS) console.info(`[player] slow start: ${startup.total} ms, mostly "${startup.slow}" (${body.steps})`);
        // (a torrent's or a saved copy's marks are not posted — this one is:
        // the admin's Slow starts card counts every way a film starts)
        const markId = isTorrent ? String(item.infoHash || "").slice(0, 12) : item.id;
        if (markId && !item._local) {
          fetch(`/api/play-mark/${encodeURIComponent(markId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "start-up", ms: Math.round(at - t0), ...body }), keepalive: true }).catch(() => {});
        }
      } catch {}
    }, 2500);
  };
  // "At the resume point": within half a minute before it (a stream begins on the keyframe
  // before), and never more than half-way back to the top. Same rule: lib.js digest.
  const frameAsked = (mediaTime) =>
    resumeAt <= 0 || (usingTranscode ? clockBase : 0) + mediaTime >= resumeAt - Math.min(30, resumeAt / 2);
  if (video.requestVideoFrameCallback) {
    const onFrame = (now, meta) => {
      if (firstFrameMarked || exited) return;
      if (!video.seeking && frameAsked(meta.mediaTime)) return firstFrame(now);
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
  }
  video.addEventListener("playing", () => {
    if (firstFrameMarked) return;
    const at = performance.now();
    if (!video.requestVideoFrameCallback) return firstFrame(at);
    // frames are being watched: give the one asked for a moment to arrive
    setTimeout(() => firstFrame(at), 2000);
  });

  // This player as a device a phone controls (js/remote.js), and the "Play on TV" button: this
  // title, at this second, with these subtitles and this sound.
  const remoteSubs = () => (item.subtitles || []).map((t, i) => ({ id: String(i), label: t.label || `Track ${i + 1}`, lang: langOf(t) || t.lang || null }));
  const remoteAudios = () => (item.audioTracks || []).map((t, i) => ({ id: String(t.index != null ? t.index : i), label: audioTrackName(t, i), lang: t.language || null }));
  const unRemote = item._local ? () => {} : registerPlayerTarget({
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
      position: pendingSeek != null ? pendingSeek : effTime(),
      paused: video.paused,
      buffering: !video.paused && (video.seeking || video.readyState < 3),
      canSeek: true,
      hasNext: !!nextKnown,
      nextLabel: nextKnown ? `S${nextKnown.season} E${nextKnown.episode}` : null,
      subs: remoteSubs(),
      sub: activeTrack >= 0 ? String(activeTrack) : null,
      audios: remoteAudios(),
      audio: String(audioIdx),
      subDelay: activeTrack >= 0 ? offsetFor(activeTrack) : 0,
    }),
    getVolume: () => ({ level: video.volume, muted: video.muted }),
    toggle: () => togglePlay(),
    play: () => { if (video.paused) togglePlay(); },
    pause: () => { if (!video.paused) togglePlay(); },
    seek: (to) => seekTo(to),
    skip: (by) => seekTo((pendingSeek != null ? pendingSeek : effTime()) + by),
    next: () => { if (!nextKnown) return false; goNext(nextKnown); return true; },
    sub: (id) => {
      const idx = id == null ? -1 : Number(id);
      if (!(idx >= -1 && idx < (item.subtitles || []).length)) return;
      autoSubsApplied = true;
      subsPickedByHand = true;
      selectTrack(idx);
      const t = idx >= 0 ? (item.subtitles || [])[idx] : null;
      const pick = idx < 0 ? "off" : pickOf(t);
      if (pick) rememberPick("subPick", pick);
    },
    audio: (id) => { const n = Number(id); if (Number.isFinite(n)) switchAudio(n); },
    subDelay: ({ value, by }) => {
      if (activeTrack < 0) return false;
      if (by != null) return nudgeSubs(by);
      const v = Math.round(Number(value) * 10) / 10 || 0;
      delayAnnounced.add(activeTrack);
      setOffset(activeTrack, v);
      applyOffsetToTrack(video.textTracks[activeTrack]);
      toast(`Subtitle delay ${v >= 0 ? "+" : ""}${v.toFixed(1)}s`, "💬");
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
  const tvBtn = el("button", { class: "pbtn focusable tv-btn hidden", "data-ui": "player.playontv", "aria-label": "Play on TV", title: "Play on TV", html: REMOTE_ICONS.cast,
    onclick: async () => {
      const d = await chooseDevice("Play on…", { confirm: true, what: isEpisode && item.showTitle ? `${item.showTitle} · S${item.season} E${item.episode}` : item.title || "" }); // [play-on-tv]
      if (!d || exited) return;
      const t = activeTrack >= 0 ? (item.subtitles || [])[activeTrack] : null;
      const a = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === audioIdx);
      const at = pendingSeek != null ? pendingSeek : effTime();
      const r = await playOn(d, item, { position: at, subLang: activeTrack < 0 ? "off" : (langOf(t) || null), audioLang: (a && audioPick(a.language)) || null, open: false });
      if (r.ok && !exited) {
        try { video.pause(); } catch {}
        navigate(`#/remote/${encodeURIComponent(d.deviceId)}`);
      }
    } });
  if (!item._local && !isTorrent) {
    overlay.querySelector(".pc-tools")?.insertBefore(tvBtn, pipBtn);
  }
  const offTvBtn = onDevices((list) => tvBtn.classList.toggle("hidden", !list.length));
  tvBtn.classList.toggle("hidden", !getDevices().length);
  // ---------- [/phone-remote] ----------

  applyCueStyle();
  paintVolume();
  showControls();

  // cleanup when the route changes away
  return () => {
    // Leaving by any way (Back in the browser, a link, the next episode): the
    // last seconds played, then "not watching" — without it the server heard
    // "Watching" until the tab closed, and counted all of it
    if (!exited) { report(); if (!item._local) reportActivity("Browsing"); }
    exited = true;
    clearTimeout(startSteps.subsTimer);
    clearTimeout(startSteps.subsCheck);
    for (const t of scrubTimers) clearTimeout(t);
    clearTimeout(skipHideTimer);
    clearTimeout(startSteps.startupTimer);
    subsHeld.length = 0;
    try { if (subsAbort) subsAbort.abort(); } catch {}
    playGone(); // [analytics]
    clearInterval(saveTimer);
    document.removeEventListener("visibilitychange", onHidden);
    clearInterval(partySync);
    clearInterval(partyDrift);
    clearTimeout(partyStartTimer);
    clearTimeout(partyLandTimer);
    for (const un of unsubParty) un();
    // a host who walks out of the player leaves the party running for the
    // others (the next member hosts); "End for everyone" is in the panel
    if (!keepParty) leaveParty({ handover: party.role === "host" && !!party.current && party.current.members.length > 1 });
    setPlayingContext(null);
    if (torrentPoll) clearInterval(torrentPoll);
    if (statusPoll) clearInterval(statusPoll);
    if (stallTimer) clearInterval(stallTimer);
    if (audioProbe) clearInterval(audioProbe);
    if (keepAlive) clearInterval(keepAlive);
    if (air) air.destroy();
    clearInterval(stallWatch); // (stall.hold is left as it is: the save below must still respect it)
    if (msRelease) msRelease(); // now — before the next player claims the media session
    clearTimeout(rebufferTimer);
    clearTimeout(seekDebounce);
    clearTimeout(hlsRecoverTimer);
    clearTimeout(controlsTimer);
    clearTimeout(franchiseAsk); // (a timer holds the whole player until it fires)
    clearInterval(filmEndTimer);
    franchiseAtEnd = null;
    try {
      if (prefetchCtrl) prefetchCtrl.abort();
    } catch {}
    dismissUpNext();
    saveProgress();
    try {
      video.pause();
    } catch {}
    if (hls) {
      try {
        hls.destroy();
      } catch {}
      hls = null;
    }
    window.removeEventListener("pagehide", sayBye);
    sayBye();
    // The subtitle tracks go with the player: Chromium keeps every text track on a list of the
    // DOCUMENT, and one still on its <video> holds the whole player in memory
    // (test/ui/leaks.test.js).
    try {
      for (const tt of video.textTracks) tt.mode = "disabled";
      for (const t of [...video.querySelectorAll("track")]) {
        // (a subtitle this player fetched itself is let go of with it)
        const u = t.getAttribute("src");
        if (u && u.startsWith("blob:") && t.getAttribute("data-src") !== u) { try { URL.revokeObjectURL(u); } catch {} }
        t.remove();
      }
    } catch {}
    video.removeAttribute("src");
    video.load();
    document.removeEventListener("nav-move", onNavMove);
    window.removeEventListener("resize", replaceMenu);
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("media-key", onMediaKey);
    document.removeEventListener("ui-back", onBack);
    document.removeEventListener("torrent-subs", onTorrentSubs);
    window.removeEventListener("keydown", onAnyInput, true);
    window.removeEventListener("online", onOnline);
    clearInterval(fileKick);
    document.removeEventListener("nav-move", onAnyInput);
    document.removeEventListener("media-key", onAnyInput);
    if (dockRO) dockRO.disconnect();
    else window.removeEventListener("resize", paintDockH);
    window.removeEventListener("resize", onLiftResize);
    window.removeEventListener("aurora:player-options", applyPlayerOptions); // [player-options]
    fx.dispose();
    unsubOcr();
    unsubSync();
    unRemote(); offTvBtn(); // [phone-remote]
    popScope(overlay);
  };
};
