// Moving the marker with the remote: a tap is ten seconds, a held key glides and gets faster, and one
// seek is made when the keys rest. The remote says "held" once and "let go" once and nothing between, so
// the motion is made here on a clock.

export const TAP_STEP_S = 10;
/** A hold never moves less than a tap. */
export const HOLD_FIRST_STEP_S = TAP_STEP_S;
/** Seconds of film per second. */
export const HOLD_START_SPEED = 15;
/** Its top speed: a whole film in about 25 s, within these two. */
const HOLD_VMAX_PER_LENGTH = 25;
const HOLD_VMAX_MIN = 60;
const HOLD_VMAX_MAX = 300;
/** Until it is that fast. */
const HOLD_RAMP_S = 2.5;
/** Let go, it comes back by this much of its speed: the time between seeing the place and letting go… */
const RELEASE_REACTION_S = 0.25;
/** …at most this far, and never behind where the hold began. */
const RELEASE_PULLBACK_MAX_S = 45;
/** The quiet after the last input before the one seek is made. */
export const COMMIT_PAUSE_MS = 700;
/** A hold whose release was lost stops by itself: after this long, and never before it could cross the film. */
export const HOLD_SAFETY_MS = 20000;
/** After the seek the marker stays until the player reports a place this close to it… */
const SETTLE_NEAR_S = 3;
/** …or this long has passed. */
export const SETTLE_MAX_MS = 2500;
export const SCRUB_TICK_MS = 33;

export type Hold = {
  dir: 1 | -1;
  /** when the long press arrived (ms) */
  at: number;
  /** where the glide starts (content s), the first step included */
  from: number;
  vmax: number;
};

export type ScrubSession = {
  open: boolean;
  /** where the film was; Back returns to it */
  origin: number;
  /** where the marker is (while gliding: where the glide was last stopped) */
  target: number;
  duration: number;
  hold: Hold | null;
  lastInputAt: number;
  /** where a tap has already sought: nothing is left to do when the marker is still there */
  sought?: number | null;
};

type ScrubCtx = {now: number; position: number; duration: number};

export const scrubClosed = (): ScrubSession => ({open: false, origin: 0, target: 0, duration: 0, hold: null, lastInputAt: 0});

// (a seek onto the very end would end the film)
const limitOf = (duration: number) => (duration > 0 ? duration - 1 : Infinity);
const clampT = (t: number, duration: number) => Math.max(0, Math.min(limitOf(duration), t));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

const smoothstep = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

export const holdVmax = (duration: number) =>
  Math.max(HOLD_VMAX_MIN, Math.min(HOLD_VMAX_MAX, (duration > 0 ? duration : 0) / HOLD_VMAX_PER_LENGTH));

export const holdSpeed = (elapsed: number, vmax: number) =>
  HOLD_START_SPEED + (vmax - HOLD_START_SPEED) * smoothstep(elapsed / HOLD_RAMP_S);

/** The exact integral of holdSpeed, so the marker is right whatever the frame rate. */
export const holdDistance = (elapsed: number, vmax: number) => {
  const t = Math.max(0, elapsed);
  const R = HOLD_RAMP_S;
  // ∫ smoothstep(τ/R) dτ from 0 to t: R(u³ − u⁴/2) while ramping, then R/2 + (t − R)
  const u = Math.min(1, t / R);
  const ramp = t <= R ? R * (u * u * u - (u * u * u * u) / 2) : R / 2 + (t - R);
  return HOLD_START_SPEED * t + (vmax - HOLD_START_SPEED) * ramp;
};

const opened = (s: ScrubSession, c: ScrubCtx): ScrubSession =>
  s.open
    ? {...s, duration: c.duration > 0 ? c.duration : s.duration}
    : {open: true, origin: c.position, target: clampT(c.position, c.duration), duration: c.duration, hold: null, lastInputAt: c.now};

const glideAt = (h: Hold, now: number) => h.from + h.dir * holdDistance((now - h.at) / 1000, h.vmax);

const stopHold = (s: ScrubSession, now: number, pullback: boolean): ScrubSession => {
  const h = s.hold;
  if (!h) return s;
  const el = Math.max(0, (now - h.at) / 1000);
  let t = glideAt(h, now);
  if (pullback) {
    const back = Math.min(RELEASE_PULLBACK_MAX_S, holdSpeed(el, h.vmax) * RELEASE_REACTION_S);
    t = h.dir > 0 ? Math.max(h.from, t - back) : Math.min(h.from, t + back);
  }
  return {...s, hold: null, target: clampT(t, s.duration)};
};

export const scrubTap = (s: ScrubSession, dir: 1 | -1, c: ScrubCtx): ScrubSession => {
  let n = opened(s, c);
  // a tap while gliding (its release was lost): stop where it is, then step
  if (n.hold) n = stopHold(n, c.now, false);
  return {...n, target: clampT(n.target + dir * TAP_STEP_S, n.duration), lastInputAt: c.now};
};

export const scrubHoldStart = (s: ScrubSession, dir: 1 | -1, c: ScrubCtx): ScrubSession => {
  let n = opened(s, c);
  if (n.hold && n.hold.dir === dir) return {...n, lastInputAt: c.now}; // the same hold, said twice
  if (n.hold) n = stopHold(n, c.now, false); // the other way: a fresh glide from here
  const from = clampT(n.target + dir * HOLD_FIRST_STEP_S, n.duration);
  return {...n, hold: {dir, at: c.now, from, vmax: holdVmax(n.duration)}, target: from, lastInputAt: c.now};
};

export const scrubRelease = (s: ScrubSession, now: number): ScrubSession => {
  if (!s.open) return s;
  if (!s.hold) return {...s, lastInputAt: now};
  return {...stopHold(s, now, true), lastInputAt: now};
};

/** Another key during a glide (its release was lost): it stops where it is. */
export const scrubInterrupt = (s: ScrubSession, now: number): ScrubSession =>
  s.open && s.hold ? {...stopHold(s, now, false), lastInputAt: now} : s;

export const holdLasts = (h: Hold, duration: number) => Math.max(HOLD_SAFETY_MS, (duration / h.vmax + HOLD_RAMP_S) * 1000);

export const scrubTick = (s: ScrubSession, now: number): ScrubSession => {
  if (!s.open || !s.hold) return s;
  const last = s.hold.at + holdLasts(s.hold, s.duration);
  return now < last ? s : {...stopHold(s, last, false), lastInputAt: now};
};

/** Where a held key has it `ms` after the hold began. */
export const glidePlace = (h: Hold, ms: number, duration: number): number => clampT(glideAt(h, h.at + ms), duration);

export const scrubShown = (s: ScrubSession, now: number): number | null => {
  if (!s.open) return null;
  return s.hold ? glidePlace(s.hold, now - s.hold.at, s.duration) : s.target;
};

export const scrubCommitDue = (s: ScrubSession, now: number): boolean =>
  s.open && !s.hold && now - s.lastInputAt >= COMMIT_PAUSE_MS;

export const scrubCommitTarget = (s: ScrubSession, now: number): number | null => {
  if (!s.open) return null;
  return s.hold ? stopHold(s, now, false).target : s.target;
};

/** A tap seeks at once when its target is loaded: inside the buffer with `margin` to spare, or behind the
 *  picture and not before `heldFrom`. */
export const tapLoaded = (target: number, position: number, bufferedTo: number, margin: number, heldFrom = Infinity): boolean =>
  isFinite(target) && isFinite(bufferedTo) && (target > position + 0.5 ? target <= bufferedTo - margin : target < position - 0.5 && target >= heldFrom);

/** Two whole pictures are seldom further apart. */
const KEY_S = 10;
/** The first second that can be shown again without fetching: where the film was opened (`since`), or as
 *  far back as the player keeps it and a whole picture before that. */
export const heldSince = (since: number, position: number, keeps: number): number => Math.max(since, position - keeps + KEY_S);

export const scrubAlreadyThere = (s: ScrubSession, target: number): boolean =>
  s.sought != null && Math.abs(target - s.sought) < 0.05;

/** The marker stays on the target while the player still reports the old place: no jump back and forth. */
export type Settle = {target: number; at: number; near?: number} | null; // near: how far beside it may land
export const settleHolds = (st: Settle, reported: number, now: number): boolean =>
  !!st && now - st.at < SETTLE_MAX_MS && Math.abs(reported - st.target) > Math.max(SETTLE_NEAR_S, (st.near || 0) + 0.5);
