// The player's start-up tuning.
//
// Three things about how a film starts can only be judged on the TV itself,
// on real lines — so they are not constants of the build. The app asks the
// server once (GET /api/tv/tuning, the admin's config.json "tvPlayer") and
// uses what it is told; anything not told is the value this build has always
// had. A server that predates the endpoint answers 404 and changes nothing.
//
//   startBufferMs    film ExoPlayer must have buffered before it shows the
//                    first frame (bufferForPlaybackMs). 2000 here. On a line
//                    that carries the file with room to spare the buffer
//                    fills in a blink either way; on a thin one this is
//                    two seconds of film the viewer waits for with a black
//                    screen.
//   rebufferMs       the same after a stall (bufferForPlaybackAfterRebufferMs).
//                    8000 here.
//   resumeAtSource   a library file that plays as itself is OPENED at the
//                    resume point (the source's startPosition) instead of at
//                    0:00 and then sought: one seek, and the bytes of the
//                    film's first seconds, saved on every resume.
//
// docs/qa/ttff/REPORT.md (in the repo) has the device measurement plan.
//
// The same answer carries the RENDERING switches (`tvRender`, config.json's
// "tvRender", chosen per TV model by the server — src/lib/tvtuning.js), handed to
// render.ts, which keeps them for the next launch (docs/qa/native-port/DEVICE-PLAN.md).
import {api} from '../api';
import {applyServerRender} from '../render';
import {deviceInfo} from '../perfTier';
import {setPlayerTuning} from '../av';

export type Tuning = {
  startBufferMs: number;
  rebufferMs: number;
  resumeAtSource: boolean;
  /** a resume lands on a keyframe inside its leeway (playback/keyframes.ts) */
  resumeOnKey: boolean;
  /** a seek lands on a keyframe this close to its target; 0 = exactly there */
  seekSnapMs: number;
  // ---- streaming round 3 (native player; this build and later)
  /** a viewer's seek (a tap, a hold, the phone's scrub) may land on a keyframe /
   *  segment start this close either side of its target, chosen by ExoPlayer
   *  itself (seek parameters); 0 = exactly there */
  seekWindowMs: number;
  /** a start (not a rebuffer) may begin on this much film once the line has
   *  filled the buffer fastStartRatioPct faster than real time; 0 = off (the
   *  startBufferMs threshold for every line) */
  fastStartMs: number;
  /** …how much faster than real time the buffer must have filled, in percent
   *  (150 = 1.5x), counted from the start's first request */
  fastStartRatioPct: number;
  /** a film's answer that goes silent this long after it began is a dead
   *  connection (the player retries on a fresh one); 0 = the 20 s read timeout */
  bodyTimeoutMs: number;
  /** the player reports the real buffered position (false: whole percent steps) */
  realBuffer: boolean;
  /** a D-pad tap on the bar seeks at once when that part is already loaded */
  tapSeekNow: boolean;
  /** a low-RAM TV's buffer stops growing at its memory cap (BUFFER_CONFIG_LOW_RAM:
   *  30 % of the heap class); false = media3 1.8's stock rule only, as before */
  bufferCap: boolean;
  /** the low-RAM memory cap's share of the app's heap class, percent */
  capHeapPct: number;
  /** the back buffer (ms) of a film the low-RAM cap will hold (playback/memCap.ts) */
  capBackBufferMs: number;
};

/** What this build does when the server says nothing. */
export const TUNING_DEFAULTS: Tuning = {
  startBufferMs: 2000,
  rebufferMs: 8000,
  resumeAtSource: false,
  resumeOnKey: true,
  seekSnapMs: 0,
  seekWindowMs: 1500,
  fastStartMs: 1000,
  fastStartRatioPct: 150,
  bodyTimeoutMs: 8000,
  realBuffer: true,
  tapSeekNow: true,
  bufferCap: true,
  capHeapPct: 45,
  capBackBufferMs: 10000,
};

/** PURE: the server's answer over the defaults; anything odd is ignored. */
export const applyTuning = (raw: unknown, base: Tuning = TUNING_DEFAULTS): Tuning => {
  const out = {...base};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) =>
    typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null;
  const start = num(r.startBufferMs, 250, 5000);
  const again = num(r.rebufferMs, 1000, 20000);
  if (start != null) out.startBufferMs = start;
  if (again != null) out.rebufferMs = again;
  // never resume on less than a start needs
  if (out.rebufferMs < out.startBufferMs) out.rebufferMs = out.startBufferMs;
  if (typeof r.resumeAtSource === 'boolean') out.resumeAtSource = r.resumeAtSource;
  if (typeof r.resumeOnKey === 'boolean') out.resumeOnKey = r.resumeOnKey;
  const snap = num(r.seekSnapMs, 0, 5000);
  if (snap != null) out.seekSnapMs = snap;
  const win = num(r.seekWindowMs, 0, 5000);
  if (win != null) out.seekWindowMs = win;
  const fast = num(r.fastStartMs, 0, 5000);
  if (fast != null) out.fastStartMs = fast;
  const ratio = num(r.fastStartRatioPct, 110, 1000);
  if (ratio != null) out.fastStartRatioPct = ratio;
  const body = num(r.bodyTimeoutMs, 0, 20000);
  if (body != null) out.bodyTimeoutMs = body;
  if (typeof r.realBuffer === 'boolean') out.realBuffer = r.realBuffer;
  if (typeof r.tapSeekNow === 'boolean') out.tapSeekNow = r.tapSeekNow;
  if (typeof r.bufferCap === 'boolean') out.bufferCap = r.bufferCap;
  const heap = num(r.capHeapPct, 10, 60);
  if (heap != null) out.capHeapPct = heap;
  const back = num(r.capBackBufferMs, 0, 30000);
  if (back != null) out.capBackBufferMs = back;
  return out;
};

let current: Tuning = TUNING_DEFAULTS;
let asked = 0;

/** The tuning in force right now (the defaults until the server has answered). */
export const tuning = (): Tuning => current;

/** Ask the server (at most once a minute). Never throws, never blocks a start:
 *  a player that opens before the answer is in simply uses what is known. */
export const refreshTuning = (): void => {
  if (Date.now() - asked < 60000) return;
  asked = Date.now();
  api
    .tvTuning(deviceInfo()?.model)
    .then(raw => {
      current = applyTuning(raw);
      setPlayerTuning(current);
      // (an answer without the section switches every rendering switch off again)
      applyServerRender(raw && typeof raw === 'object' ? (raw as Record<string, unknown>).tvRender : null);
    })
    .catch(() => {
      // an older server (404), or no line: what we have stands
    });
};
