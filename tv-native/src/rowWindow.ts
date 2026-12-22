// Which cards of a shelf are mounted: those that can be ON SCREEN for the focused card, plus a
// margin beyond each edge. It follows focus one card per press, so a card is made (and its picture
// asked for) a press or two before any part of it shows. Pure (row-window.test.ts).

export type RowGeom = {
  /** A card plus the gap after it, dp. */
  step: number;
  /** The card's width, dp. */
  cardW: number;
  /** Where card 0's left edge sits when the shelf has not slid, dp. */
  contentLeft: number;
  /** The room kept free at the right when the shelf has slid to its end, dp. */
  right: number;
  /** The viewport's width, dp. */
  viewportW: number;
  /** How many cards stay to the left of the focused one once sliding. */
  lead: number;
};

export type Dir = 1 | -1;
/** Cards kept beyond the last visible one: `lead` in the direction of travel,
 *  `trail` behind it. */
export type Margins = {lead: number; trail: number};

// Two ahead: a mount is deferred, so on a slow box a press's commit can land a press or two late.
// One behind: the slide trails a held key, so the card that has just left is still partly on screen.
export const MARGINS: Margins = {lead: 2, trail: 1};
// Short of memory. Still one behind: at a turn the side behind becomes the side ahead at once.
export const MARGINS_LOW: Margins = {lead: 1, trail: 1};

// A held key leads further: while presses keep coming in one direction the lead grows by one card a
// press, up to HELD_EXTRA, so a late commit still finds every card it needs. A turn or a pause starts
// again from the plain margin.
export const HELD_GAP_MS = 250;
export const HELD_EXTRA = 2;
/** Presses in one run: `prev` the run so far (n presses, last at `at`). */
export type Run = {dir: Dir; at: number; n: number};
export function nextRun(prev: Run | null, dir: Dir, at: number): Run {
  return prev && prev.dir === dir && at - prev.at <= HELD_GAP_MS ? {dir, at, n: prev.n + 1} : {dir, at, n: 1};
}
const heldCache = new Map<Margins, Margins[]>();
/** The margins for the `n`-th press of a run (the same object for the same
 *  answer, so a caller can compare them by identity). A low-memory box grows
 *  by one card at most. */
export function runMargins(m: Margins, n: number): Margins {
  const max = Math.min(HELD_EXTRA, m.lead);
  const extra = Math.max(0, Math.min(max, n - 1));
  if (!extra) return m;
  let list = heldCache.get(m);
  if (!list) heldCache.set(m, (list = []));
  return list[extra] || (list[extra] = {lead: m.lead + extra, trail: m.trail});
}

/** How many cards a shelf of `n` slides at most: its last screen stays full, and focus walks on to its end. */
export const mostSlid = (n: number, g: RowGeom) => Math.max(0, n - Math.floor((g.viewportW - g.right - g.contentLeft + g.step - g.cardW) / g.step));
/** How far the shelf has slid, at rest, with card `f` focused. */
const slideFor = (f: number, n: number, g: RowGeom) => Math.max(0, Math.min(f - g.lead, mostSlid(n, g))) * g.step;

/** The cards any part of which is inside the viewport at rest, focus on `f`
 *  — inclusive indices, clamped to the shelf. */
export function visibleRange(f: number, n: number, g: RowGeom): {first: number; last: number} {
  const tx = slideFor(f, n, g);
  // card i spans [contentLeft + i*step - tx, … + cardW); on screen when its
  // right edge is > 0 and its left edge is < viewportW
  const first = Math.floor((tx - g.contentLeft - g.cardW) / g.step) + 1;
  const last = Math.ceil((tx + g.viewportW - g.contentLeft) / g.step) - 1;
  return {first: Math.max(0, first), last: Math.min(n - 1, last)};
}

/** The mounted slice [from, to) for focus on `f`, travelling `dir`. */
export function rowWindow(f: number, dir: Dir, n: number, g: RowGeom, m: Margins = MARGINS): {from: number; to: number} {
  const v = visibleRange(f, n, g);
  const before = dir > 0 ? m.trail : m.lead;
  const after = dir > 0 ? m.lead : m.trail;
  return {from: Math.max(0, v.first - before), to: Math.min(n, v.last + after + 1)};
}

/** A shelf nobody has focused yet: exactly what shows, no margin. */
export function restWindow(n: number, g: RowGeom): {from: number; to: number} {
  const v = visibleRange(0, n, g);
  return {from: v.first, to: v.last + 1};
}

/** The cards whose pictures are worth fetching before they are mounted: the
 *  next `count` beyond the window in the direction of travel. */
export function aheadOf(win: {from: number; to: number}, dir: Dir, n: number, count: number): number[] {
  const out: number[] = [];
  if (dir > 0) for (let i = win.to; i < Math.min(n, win.to + count); i++) out.push(i);
  else for (let i = win.from - 1; i >= Math.max(0, win.from - count); i--) out.push(i);
  return out;
}

// While the shelf is still sliding: under a held key the slide runs several cards behind focus, so
// nothing mounted is let go (the window only grows) until the remote has been still for SETTLE_MS.
// HELD_MAX bounds it: the cards furthest behind go first.
export const SETTLE_MS = 700;
const HELD_MAX = 30;
export function heldWindow(
  prev: {from: number; to: number},
  next: {from: number; to: number},
  dir: Dir,
  max: number = HELD_MAX,
): {from: number; to: number} {
  let from = Math.min(prev.from, next.from);
  let to = Math.max(prev.to, next.to);
  if (to - from > max) {
    // never cut into what the new focus needs
    if (dir > 0) from = Math.min(next.from, to - max);
    else to = Math.max(next.to, from + max);
  }
  return {from, to};
}
