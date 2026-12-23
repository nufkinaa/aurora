// The TV player's start-up numbers (GET /api/tv/tuning). They live here and not
// in the APK so a better value reaches every TV without a new build. A key left
// out falls back to what the app was built with (tv-native playback/tuning.ts).
// Measured on the Mi TV; change one only with a new measurement there.
"use strict";

module.exports = Object.freeze({
  // Film buffered before the first frame, and before playback resumes after a stall
  // (never less than the first). 1000 ms started a second sooner but stalled within
  // seconds on 2 of 3 plays over a 4 Mbit/s line; 5000 never stalled but took 5.6 s.
  startBufferMs: 2500,
  rebufferMs: 5000,
  resumeAtSource: true, // open a direct file AT the resume point instead of 0:00 and a seek
  resumeOnKey: true, // move that point onto a nearby keyframe (lib/tvkeys.js): nothing to decode unseen
  seekSnapMs: 0, // a seek lands exactly where it was sent
  // From TV 5.9.12:
  seekWindowMs: 1500, // a viewer's seek may land on a segment start this close; resumes and parties stay exact
  fastStartMs: 1000, // start on this much film once the line fills the buffer…
  fastStartRatioPct: 150, // …this much faster than real time
  bodyTimeoutMs: 8000, // an answer silent this long after it began is a dead connection
  realBuffer: true, // report the real buffered position, not whole percents
  tapSeekNow: true, // a tap seeks at once when that part is loaded
  bufferCap: true, // a low-RAM TV stops filling its buffer at…
  capHeapPct: 45, // …this share of the app's heap class, and then…
  capBackBufferMs: 10000, // …keeps this much film behind
  longBackMs: 25000, // a film light enough for it: this much, so that ten seconds back is still loaded
  // The head start (tv-native playback/ahead.ts): the film's first bytes are asked for
  // while the screen changes its rate and the player is built. false: every start as before it.
  headStart: true,
  headStartMb: 8, // at most this much…
  headStartLowRamMb: 4, // …and this much on a low-RAM TV
  packed: true, // a film with a small index (media/packed.js). false: the file as it lies there
  headStartPageKb: 0, // already while Play is in focus on a title's page; 0 = not before the press
  rateSettleMs: 1200, // from the screen's new rate to the film: less loses its first second on a slow TV
});
