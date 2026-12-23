// A film that stops comes back by itself at the same spot; when it cannot, the person is told. Never a
// still picture for minutes, never a restart at 0:00.
//  An error on a film that was playing is not the device refusing it: the same source again, twice in
//  three minutes. Then the card, with a quiet try behind it. Failing twice at one spot means the file is
//  damaged there: the server's copy reads past that.
//  A picture that stands still is nudged after 6 s, handed over again after 20 s, and after 45 s the
//  card says so. Only the person's own pause stops that count.
import {stallStep} from '../playerRules';

export const AGAIN_MAX = 2;
export const AGAIN_WINDOW_MS = 3 * 60000;
/** How long after the 1st / 2nd error the source is handed over again. */
export const AGAIN_DELAYS_MS = [300, 2000];
/** While the card is up, one more quiet try this often. */
export const CARD_RETRY_MS = 30000;
/** Less than this much of a path played: a failure may be the device refusing it. */
export const REFUSED_UNDER_S = 30;
/** Reloads for a standing picture, within a window. */
export const STALL_MAX_REBUILDS = 2;
export const STALL_BUDGET_MS = 5 * 60000;
/** No tick for this long: the TV slept, and what stood still meanwhile did not stall. */
const SLEPT_MS = 5000;

export type StopKind = 'film' | 'stream';
export const STOPPED = 'Aurora keeps trying, and goes on from the same spot.';

const prune = (list: number[], now: number, windowMs: number) => {
  while (list.length && now - list[0] > windowMs) list.shift();
};

type AgainStep =
  | {kind: 'again'; delayMs: number; n: number}
  | {kind: 'copy'}
  | {kind: 'encode'}
  | {kind: 'card'};

/** Two errors this close together are at one spot (s)… */
export const SAME_SPOT_S = 3;
/** …when the film played this much between them: a reload that fails at once is the server or the line. */
export const SAME_SPOT_PLAYED_S = 2;

export const sameSpot = (prev: {at: number; played: number} | null, now: {at: number; played: number}) =>
  !!prev && Math.abs(now.at - prev.at) <= SAME_SPOT_S && now.played - prev.played >= SAME_SPOT_PLAYED_S;

/** What to do after an error on a film that was playing. `tries`: when it was handed over again (kept by
 *  the caller, added to here); `played`: seconds this device has played of the present path; `canCopy`
 *  and `canEncode`: the server's copy, its encode, not used yet for this film. */
export const againStep = (
  tries: number[],
  now: number,
  o: {played: number; canEncode: boolean; canCopy?: boolean; sameSpot?: boolean},
): AgainStep => {
  prune(tries, now, AGAIN_WINDOW_MS);
  if (o.canCopy && o.sameSpot && tries.length) return {kind: 'copy'};
  if (tries.length >= AGAIN_MAX) {
    if (o.played < REFUSED_UNDER_S) {
      // (the copy first, never straight to an encode that makes the picture anew)
      if (o.canCopy) return {kind: 'copy'};
      if (o.canEncode) return {kind: 'encode'};
    }
    return {kind: 'card'};
  }
  tries.push(now);
  return {kind: 'again', delayMs: AGAIN_DELAYS_MS[tries.length - 1] ?? AGAIN_DELAYS_MS[AGAIN_DELAYS_MS.length - 1], n: tries.length};
};

export type Watch = {
  at: number;
  lastCt: number;
  since: number;
  nudged: boolean;
  rebuilt: boolean;
  carded: boolean;
  /** our own reload is coming back: the clock's jumps are not the film moving */
  hold: boolean;
  rebuilds: number[];
};
export const watchNew = (): Watch => ({at: 0, lastCt: 0, since: 0, nudged: false, rebuilt: false, carded: false, hold: false, rebuilds: []});
const resetStall = (w: Watch) => {
  w.since = 0;
  w.nudged = false;
  w.rebuilt = false;
  w.carded = false;
};
export const watchReset = (w: Watch) => {
  resetStall(w);
  w.rebuilds.length = 0;
};

export type WatchIn = {
  now: number;
  ct: number;
  /** the film should be moving */
  countable: boolean;
  /** the current source has loaded (a nudge needs something to seek in) */
  loaded: boolean;
  /** watching together the others wait for this one: no reload, no card */
  party: boolean;
};
/** 'moved': the film is playing (a card up for it can go). */
type WatchOut = 'moved' | 'nudge' | 'rebuild' | 'card' | null;

/** One tick (once a second) of the frozen-picture watcher. */
export const watchTick = (w: Watch, i: WatchIn): WatchOut => {
  const delta = i.ct - w.lastCt;
  w.lastCt = i.ct;
  if (i.now - w.at > SLEPT_MS) resetStall(w);
  w.at = i.now;
  // playing: a step the size of a second or so
  if (delta > 0.2 && delta <= 4) {
    w.hold = false;
    resetStall(w);
    return 'moved';
  }
  // a jump: someone's seek starts the count again, our own reload's does not
  if (Math.abs(delta) > 0.2 && !w.hold) {
    resetStall(w);
    return null;
  }
  if (!i.countable) {
    resetStall(w);
    return null;
  }
  if (!w.since) w.since = i.now;
  const step = stallStep(i.now - w.since, w);
  if (step === 'nudge') {
    w.nudged = true;
    return i.loaded ? 'nudge' : null;
  }
  if (step === 'rebuild') {
    w.rebuilt = true;
    if (i.party) return null;
    prune(w.rebuilds, i.now, STALL_BUDGET_MS);
    if (w.rebuilds.length >= STALL_MAX_REBUILDS) {
      w.carded = true;
      return 'card';
    }
    w.rebuilds.push(i.now);
    w.hold = true;
    return 'rebuild';
  }
  if (step === 'card') {
    w.carded = true;
    return i.party ? null : 'card';
  }
  return null;
};

/** Where a reload goes back to: never 0:00 for a film that was further on. */
export const spotOf = (o: {resumeAt: number; held: number; cur: number}) =>
  o.resumeAt > 0 ? o.resumeAt : o.held > 0 ? o.held : Math.max(0, o.cur);
