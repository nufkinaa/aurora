// What a finger on the film means.
//   a tap                   shows the controls, or takes them away; it never pauses
//   two taps at a side      ten seconds, and ten more for each quick one after them
//   two taps in the middle  the picture fills the screen, or fits it
//   held down               double speed while it is held
//   up and down             the light of the screen on the left half, the sound on the right
//   sideways                through the film, a screen's width is SEEK_SPAN_S
//   two fingers             fill, or fit
// A drag is told by its first DECIDE_PX and keeps that meaning until the finger lifts.
const DECIDE_PX = 14;
export const TAP_GAP_MS = 250;
export const CHAIN_MS = 700;
export const HOLD_MS = 450;
export const TAP_SLOP_PX = 12;
export const SEEK_SPAN_S = 240;
/** This share of the screen's height moves the light or the sound from end to end. */
const LEVEL_SPAN = 0.7;
const PINCH_FILL = 1.12;
const PINCH_FIT = 0.9;
/** The system's own strips: a pull that begins there is for the clock, to go home, or (at the sides) back. */
const EDGE = 36;

type Side = -1 | 0 | 1;
export type DragKind = 'seek' | 'light' | 'sound';

export const sideOf = (x: number, width: number): Side => (x < width * 0.35 ? -1 : x > width * 0.65 ? 1 : 0);

/** Which drag this is, once it has gone far enough to say (null: not yet, or none of ours). */
export function decideDrag(dx: number, dy: number, from: {x: number; y: number}, screen: {width: number; height: number}): DragKind | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < DECIDE_PX) return null;
  if (ax >= ay) return from.x < EDGE || from.x > screen.width - EDGE ? null : 'seek';
  if (from.y < EDGE || from.y > screen.height - EDGE) return null;
  return from.x < screen.width / 2 ? 'light' : 'sound';
}

/** Where a sideways drag of dx from `from` (s) lands: for a short film a screen's width is half of it. */
export function seekTarget(from: number, dx: number, width: number, duration: number): number {
  const span = duration > 0 ? Math.min(SEEK_SPAN_S, Math.max(30, duration * 0.5)) : SEEK_SPAN_S;
  const end = duration > 0 ? Math.max(0, duration - 1) : Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.min(end, from + (dx / Math.max(1, width)) * span));
}

/** A level (0 to 1) after a drag of dy; up is more. */
export const levelAfter = (from: number, dy: number, height: number) => Math.max(0, Math.min(1, from - dy / Math.max(1, height * LEVEL_SPAN)));

export function pinchVerdict(startDist: number, nowDist: number): 'fill' | 'fit' | null {
  if (!(startDist > 0)) return null;
  const r = nowDist / startDist;
  return r >= PINCH_FILL ? 'fill' : r <= PINCH_FIT ? 'fit' : null;
}

/** A place of the film was passed on the way from one second to another. */
export const crossed = (marks: number[], from: number, to: number) => marks.some(m => m > Math.min(from, to) && m <= Math.max(from, to));

type Tapped = 'show' | 'hide' | 'fill' | {jump: -1 | 1};
/** Taps in a row, told apart. `tap` answers what to do now; `later`: what a lone tap does once no second
 *  one came (the controls that show leave a moment late, or every double tap would flicker). */
export const makeTaps = () => {
  let last = {side: 0 as Side, at: -Infinity};
  let chain = {side: 0 as Side, until: -Infinity};
  return {
    tap: (side: Side, now: number, hidden: boolean): {now?: Tapped; later?: Tapped} => {
      if (side && side === chain.side && now < chain.until) {
        chain = {side, until: now + CHAIN_MS};
        return {now: {jump: side}};
      }
      const second = now - last.at < TAP_GAP_MS;
      last = {side, at: second ? -Infinity : now};
      if (!second) return hidden ? {now: 'show'} : {later: 'hide'};
      if (!side) return {now: 'fill'};
      chain = {side, until: now + CHAIN_MS};
      return {now: {jump: side}};
    },
  };
};
