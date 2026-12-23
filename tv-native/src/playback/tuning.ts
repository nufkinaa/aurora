// How a film starts, as the server says it (GET /api/tv/tuning): these can only be judged on a real TV on
// a real line, so they are no constants of the build. What it does not say keeps this build's value.
import {api} from '../api';
import {setPlayerTuning} from '../av';

type Tuning = {
  /** film that must be there before the first picture, and after a stall */
  startBufferMs: number;
  rebufferMs: number;
  /** the file is opened at the resume point, not at 0:00 and then sought */
  resumeAtSource: boolean;
  /** a resume lands on a keyframe inside its leeway (keyframes.ts) */
  resumeOnKey: boolean;
  /** a seek lands on a keyframe this close to its target; 0 = exactly there */
  seekSnapMs: number;
  /** the same, chosen by the player itself, for a viewer's seek (coarse, a finger on the line or a held key: 3.5 times it) */
  seekWindowMs: number;
  /** a start may begin on this much film once the line has filled the buffer that much faster than
   *  real time (150 = 1.5 times); 0 = off */
  fastStartMs: number;
  fastStartRatioPct: number;
  /** silent this long after it began: a dead connection, tried again on a fresh one; 0 = 20 s */
  bodyTimeoutMs: number;
  /** the player reports the real buffered position (false: whole percent steps) */
  realBuffer: boolean;
  /** a tap on the bar seeks at once when that part is loaded */
  tapSeekNow: boolean;
  /** with little memory the buffer stops growing at this share of it, percent (memCap.ts) */
  bufferCap: boolean;
  capHeapPct: number;
  capBackBufferMs: number;
  longBackMs: number;
  /** the film's first bytes are asked for before there is a player (ahead.ts): at most this much, this
   *  much with little memory, and this much while Play is only in focus (0 = not then) */
  headStart: boolean;
  headStartMb: number;
  headStartLowRamMb: number;
  headStartPageKb: number;
  /** an MP4 with its index in small pieces beside the film (way.ts) */
  packed: boolean;
  /** after the screen says it changed its rate: this long more before the film, or its first second is
   *  lost to a screen that is still dark */
  rateSettleMs: number;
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
  longBackMs: 25000,
  headStart: false,
  headStartMb: 8,
  headStartLowRamMb: 4,
  headStartPageKb: 0,
  packed: false,
  rateSettleMs: 1200,
};

/** The server's answer over the defaults; anything odd is ignored. */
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
  const long = num(r.longBackMs, 10000, 30000);
  if (long != null) out.longBackMs = long;
  if (typeof r.headStart === 'boolean') out.headStart = r.headStart;
  const ahead = num(r.headStartMb, 1, 16);
  if (ahead != null) out.headStartMb = ahead;
  const aheadLow = num(r.headStartLowRamMb, 1, 8);
  if (aheadLow != null) out.headStartLowRamMb = aheadLow;
  const page = num(r.headStartPageKb, 0, 4096);
  if (page != null) out.headStartPageKb = page;
  if (typeof r.packed === 'boolean') out.packed = r.packed;
  const settle = num(r.rateSettleMs, 0, 4000);
  if (settle != null) out.rateSettleMs = settle;
  return out;
};

let current: Tuning = TUNING_DEFAULTS;
let asked = 0;

export const tuning = (): Tuning => current;

/** Asked at most once a minute; a film that opens before the answer uses what is known. */
export const refreshTuning = (): void => {
  if (Date.now() - asked < 60000) return;
  asked = Date.now();
  api
    .tvTuning()
    .then(raw => {
      current = applyTuning(raw);
      setPlayerTuning(current);
    })
    .catch(() => {
      asked = 0; // what we have stands, and the next one asks again
    });
};
