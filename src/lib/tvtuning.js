// The TV player's start-up tuning, served to the app (GET /api/tv/tuning).
//
// A few numbers decide how long a film takes to start on a TV, and the right
// values can only be found on the device, on real lines. So they are not
// baked into the APK: the app asks this server once, and what it gets is
// config.json's "tvPlayer" — checked and clamped here, over DEFAULT_PLAYER.
//
// DEFAULT_PLAYER is what the Mi TV measured best (2026-10-17, the device pass:
// thin lines remux -2.7..-4.8 s and resume -1.7..-2.7 s to the first frame, a
// LAN within noise, never an added stall), so a server whose config.json says
// nothing tells every TV these. config.json still wins key by key: a key it
// sets (inside its range) replaces the default; to go back to what the app was
// built with, set its own values (startBufferMs 2000, rebufferMs 8000,
// resumeAtSource false).
//
//   "tvPlayer": {
//     "startBufferMs": 1000,     // film buffered before the first frame is shown
//                                // (ExoPlayer bufferForPlaybackMs; the app's own: 2000)
//     "rebufferMs": 5000,        // …and before playback resumes after a stall
//                                // (bufferForPlaybackAfterRebufferMs; the app's own: 8000)
//     "resumeAtSource": true,    // a library file that plays as itself opens AT the
//                                // resume point, instead of opening at 0:00 and seeking
//     "resumeOnKey": true,       // ...and that point is moved onto a keyframe within the
//                                // resume's own leeway (4 s back, a few s either way):
//                                // ExoPlayer then has nothing to decode unseen before
//                                // the picture (Mi TV: ~0.1 s per second past a keyframe;
//                                // a resume 9 s past one took 1.1 s longer). The app:
//                                // tv-native src/playback/keyframes.ts; the list: lib/tvkeys.js
//     "seekSnapMs": 0,           // a SEEK lands on a keyframe this close to its target
//                                // (0 = exactly where it was sent, as always). It moves
//                                // where a seek lands, so it is off unless the admin sets it
//     // streaming round 3 — read by TV builds from 5.9.12 (ExoPlayer itself decides):
//     "seekWindowMs": 1500,      // a VIEWER's seek (a tap, a hold, a skip, the phone's
//                                // scrub) may land on a keyframe / segment start this
//                                // close either side (seek parameters); 0 = exact.
//                                // Resumes, the stall nudge and watch parties stay exact
//     "fastStartMs": 1000,       // a start may begin on this much film once the line has
//     "fastStartRatioPct": 150,  // filled the buffer this much faster than real time (1.5x,
//                                // counted from the first request); a thin line still
//                                // waits for startBufferMs; fastStartMs 0 = off
//     "bodyTimeoutMs": 8000,     // an answer that goes silent this long after it began is
//                                // a dead connection: the player retries on a fresh one
//                                // (the wait for the answer itself keeps 20 s); 0 = 20 s
//     "realBuffer": true,        // the player reports the real buffered position
//                                // (false: whole percents of the film, as before)
//     "tapSeekNow": true,        // a D-pad tap seeks at once when that part is loaded
//     "bufferCap": true,         // a low-RAM TV stops filling its buffer at its memory cap
//                                // (media3 1.8 had skipped it)…
//     "capHeapPct": 45,          // …this share of the app's heap class (30 % held a 40 Mbit/s
//                                // film at ~6 s ahead; 45 % ~14 s, heap 136 of 256 MB)…
//     "capBackBufferMs": 10000   // …and a film the cap will hold keeps this much behind
//                                // (tv-native playback/memCap.ts)
//   }
//
// Anything else in the object is dropped; a value out of range is dropped
// (not clamped to an edge nobody chose). docs/qa/ttff/REPORT.md has the
// measurement plan these exist for.
//
// THE RENDERING SWITCHES ride on the same answer, as `tvRender` — config.json's
// "tvRender" (docs/qa/native-port/DEVICE-PLAN.md). The native lab rebuilt five
// drawing components natively and found a few render fixes; the TV runs each
// one only when told to, so they can be turned on per TV without a new APK.
// Every key is true / false; anything not named is off. A TV keeps what it was
// told for its NEXT launch (they are read once at startup).
//
//   "tvRender": {
//     "recommended": true,        // the set the Mi TV measured best (below; the TV's own default)
//     "pool": false,              // …minus one switch
//     "models": {                 // per TV model (the app's Build.MODEL):
//       "MiTV-AFMU0": { "recommended": true }   // these keys win over the ones above
//     }
//   }
//
// The switches: focusable, card, row, hero, rail (native components);
// cardlayer, cull, shadowcache, unstuff, unstuffq, pool (render fixes);
// keyrate, cardtext, ringshare, herotext (the deeper options, docs/qa/native-deep/DEVICE-PLAN.md).
// "recommended" = the five components + cardlayer, cull, shadowcache, unstuff,
// pool, ringshare, herotext (the 2026-10-17 Mi TV pass), keyrate, cardtext (the
// 2026-10-19/20 pass, docs/qa/tv-smooth/REPORT.md). Unknown keys and
// non-boolean values are dropped; no "tvRender", or one that names nothing, adds
// nothing to the answer — and a TV told nothing runs "recommended" (its release
// default, tv-native/src/renderRules.ts releaseDefault). So this section is the
// EMERGENCY LEVER: {"recommended": false} turns every switch off on every TV
// (or one model's), {"pool": false} one switch.
"use strict";

const RANGES = {
  startBufferMs: [250, 5000],
  rebufferMs: [1000, 20000],
  seekSnapMs: [0, 5000],
  seekWindowMs: [0, 5000],
  fastStartMs: [0, 5000],
  fastStartRatioPct: [110, 1000],
  bodyTimeoutMs: [0, 20000],
  capHeapPct: [10, 60],
  capBackBufferMs: [0, 30000],
};
const FLAGS = ["resumeAtSource", "resumeOnKey", "realBuffer", "tapSeekNow", "bufferCap"];

// PURE: whatever config.json holds -> what the app is told.
const sanitize = (raw) => {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, [lo, hi]] of Object.entries(RANGES)) {
    const v = Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined;
    if (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi) out[key] = Math.round(v);
  }
  for (const key of FLAGS) if (Object.prototype.hasOwnProperty.call(raw, key) && typeof raw[key] === "boolean") out[key] = raw[key];
  // a film must be allowed to start with no more buffered than it resumes with
  if (out.startBufferMs != null && out.rebufferMs != null && out.rebufferMs < out.startBufferMs) delete out.rebufferMs;
  return out;
};

const RENDER_KEYS = [
  "recommended",
  "focusable", "card", "row", "hero", "rail",
  "cardlayer", "cull", "shadowcache", "unstuff", "unstuffq", "pool",
  "keyrate", "cardtext", "ringshare", "herotext",
];

const switchesOf = (raw) => {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of RENDER_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && typeof raw[key] === "boolean") out[key] = raw[key];
  }
  return out;
};

// PURE: config.json's "tvRender" + the asking TV's model -> the switches it is
// told ({} = none). The model's own entry wins key by key over the shared ones.
const renderFor = (raw, model) => {
  const out = switchesOf(raw);
  const models = raw && typeof raw === "object" && !Array.isArray(raw) ? raw.models : null;
  const m = typeof model === "string" ? model.trim().slice(0, 40) : "";
  if (m && models && typeof models === "object" && !Array.isArray(models) && Object.prototype.hasOwnProperty.call(models, m)) {
    Object.assign(out, switchesOf(models[m]));
  }
  return out;
};

// The measured start-up (see the top). Frozen: callers get copies.
// startBufferMs 2500 since the Mi TV pass of 2026-11-28 (research-stream-
// efficiency, docs/qa/streaming-efficiency REPORT "Built"): an HEVC film from
// its start on a 4 Mbit/s, 70 ms line, 3 plays each — 1000 ms: first frame
// 2.2 s, an early stall (~5 s) in 2 of 3; 2500 ms: 3.2 s, in 1 of 3, median 0;
// 5000 ms: 5.6 s, none. A second of start for most of the early stops.
// resumeOnKey since streaming round 2 (docs/qa/streaming-round-2/tv.md): a resume
// lands on a keyframe inside its own leeway. seekSnapMs stays 0 (see the top).
// The round-3 keys (seekWindowMs … tapSeekNow): docs/qa/streaming-round-3/tv.md.
const DEFAULT_PLAYER = Object.freeze({
  startBufferMs: 2500, rebufferMs: 5000, resumeAtSource: true, resumeOnKey: true, seekSnapMs: 0,
  seekWindowMs: 1500, fastStartMs: 1000, fastStartRatioPct: 150, bodyTimeoutMs: 8000, realBuffer: true, tapSeekNow: true, bufferCap: true,
  capHeapPct: 45, capBackBufferMs: 10000,
});

// PURE: config.json's "tvPlayer" -> what the app is told: the defaults, with
// every valid key config.json sets in their place.
const playerFor = (raw) => {
  const out = { ...DEFAULT_PLAYER, ...sanitize(raw) };
  // the same rule as sanitize's: never resume on less than a start needs
  if (out.rebufferMs < out.startBufferMs) delete out.rebufferMs;
  return out;
};

const current = (model) => {
  const cfg = require("../config");
  const out = playerFor(cfg.TV_PLAYER);
  const render = renderFor(cfg.TV_RENDER, model);
  if (Object.keys(render).length) out.tvRender = render;
  return out;
};

module.exports = { sanitize, playerFor, current, renderFor, DEFAULT_PLAYER, RANGES, FLAGS, RENDER_KEYS };
