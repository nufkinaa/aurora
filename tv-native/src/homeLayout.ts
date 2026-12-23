// Where Home's shelves stand and where the column comes to rest. Pure, and
// shared: Home.tsx measures and slides with it, homeLook.ts asks it what is on
// screen, and its results are the `targets` the native column
// (android/.../ui/home/HomeMath.kt) slides to by itself on a focus change.

/** The nativeIDs the native column reads to know which shelf focus landed in. */
export const COL_TOP_ID = 'aurora-col-top';
export const colRowId = (index: number): string => `aurora-col-row-${index}`;

/** Shelf heights nobody has measured yet: a poster shelf's, and Continue Watching's. */
export const EST_SHELF_H = 257;
export const EST_WIDE_H = 190;
/** What a shelf's height ends in: the air before the next one (Row.tsx), of which some always shows. */
export const ROW_GAP = 21;
const AIR = 19;
/** Home's first screen: as high as leaves Continue Watching whole under it, so that nothing slides when the focus
 *  goes there (`gap`: between the two). A panel of another shape has a higher one. */
export const homeHeroH = (viewportH: number, gap: number) => Math.floor(viewportH - gap - EST_WIDE_H + ROW_GAP - AIR);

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

/** The column's last resting place: its end, or the shelf that starts near there, so that no heading
 *  stands at the very edge and no strip of what is above is left over. */
function lastRest(L: Layout, colH: number, pageY: number): number {
  const end = colH - L.viewportH;
  const near = L.tops.find(y => y - pageY >= end - 30 && y - pageY <= end + 60);
  return near == null ? end : near - pageY;
}

/** How far the column has travelled, at rest, with shelf `i` focused. The first one stays under the large
 *  picture (HomeHero.tsx): the column goes up only as far as it takes to show the whole shelf.
 *  The others rest with their heading `pageY` from the top, as far as the column goes.
 *  Null: not laid out yet. */
export function restOffset(i: number, L: Layout, colH: number, pageY: number): number | null {
  const y = L.tops[i];
  if (y == null || L.h[i] == null) return null;
  const to = i === 0 ? y + L.h[0] - ROW_GAP + AIR - L.viewportH : Math.min(y - pageY, lastRest(L, colH, pageY));
  return Math.max(0, to);
}

/** In `columnTargets`: "not measured yet". Any value above 0; a real target never is. */
export const NO_TARGET = 1;

/** The native column's `targets`: the resting translateY of every shelf. */
export const columnTargets = (L: Layout, colH: number, pageY: number): number[] =>
  Array.from(L.tops, (_, i) => {
    const r = restOffset(i, L, colH, pageY);
    return r == null ? NO_TARGET : 0 - r;
  });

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
