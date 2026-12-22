// Where Home's shelves stand and where the column comes to rest. Pure, and
// shared: Home.tsx measures and slides with it, homeLook.ts asks it what is on
// screen, and its results are the `targets` the native column
// (android/.../ui/home/HomeMath.kt) slides to by itself on a focus change.

/** The nativeIDs the native column reads to know which shelf focus landed in. */
export const COL_TOP_ID = 'aurora-col-top';
export const colRowId = (index: number): string => `aurora-col-row-${index}`;

/** Shelf heights nobody has measured yet: Row's pitch for a poster shelf and
 *  for Continue Watching. */
export const EST_SHELF_H = 247;
export const EST_WIDE_H = 201;

export type Layout = {
  /** Each shelf's top inside the column, dp. */
  tops: number[];
  /** Each shelf's height, dp. */
  h: number[];
  viewportH: number;
};

/** `top`: where shelf 0 starts (the hero's height). */
export function layoutOf(top: number, heights: number[], viewportH: number): Layout {
  const tops: number[] = [];
  let y = top;
  for (const hh of heights) {
    tops.push(y);
    y += hh;
  }
  return {tops, h: heights, viewportH};
}

/** How far the column has travelled, at rest, with the shelf at `y` focused:
 *  its heading `pageY` from the top, clamped to the end of the column.
 *  `y` undefined: the hero band, or a shelf not laid out yet. */
export function restOffset(y: number | undefined, colH: number, viewportH: number, pageY: number): number {
  if (y == null) return 0;
  return Math.min(Math.max(0, y - pageY), Math.max(0, colH - viewportH));
}

/** In `columnTargets`: "not measured yet". Any value above 0; a real target never is. */
export const NO_TARGET = 1;

/** The native column's `targets`: the resting translateY of every shelf. */
export const columnTargets = (rowY: ReadonlyArray<number | undefined>, colH: number, viewportH: number, pageY: number): number[] =>
  Array.from(rowY, y => (y == null ? NO_TARGET : 0 - restOffset(y, colH, viewportH, pageY)));

/** The shelves any part of which is in the viewport while the column travels
 *  between `a` and `b`. Null: none. */
export function visibleBetween(a: number, b: number, L: Layout): {from: number; to: number} | null {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b) + L.viewportH;
  let from = -1;
  let to = -1;
  for (let i = 0; i < L.tops.length; i++) {
    if (L.h[i] <= 0) continue; // an empty shelf draws nothing
    if (L.tops[i] < hi && L.tops[i] + L.h[i] > lo) {
      if (from < 0) from = i;
      to = i;
    }
  }
  return from < 0 ? null : {from, to};
}
