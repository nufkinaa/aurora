// The focused title keeps its place when its shelf is re-read. Two reads of /api/home are never
// the same shelf (the billboard is random, the recommendations re-rank), and Row knows focus only
// as an INDEX: without this the pressed card leaves the window on BACK, unmounts under the focus,
// and focus lands on the billboard.
//
// A title that is gone from the new list is not brought back: homeMerge.ts holds what may be held, and what
// it let go is finished, removed, or not for this profile any more.

/** The title focus was on (by identity) and where it stood (by index). */
export type Pin = {key: string; index: number};

/** `items` with the pinned title moved back to `pin.index` (clamped to the
 *  shelf). The SAME array when nothing has to move — a re-read that did not
 *  reorder must not hand the shelf a new list. */
export function pinFocused<T>(items: T[], keyOf: (item: T) => string, pin: Pin | null): T[] {
  const at = pin ? items.findIndex(it => keyOf(it) === pin.key) : -1;
  if (!pin || at < 0) return items;
  const to = Math.min(Math.max(0, pin.index), items.length - 1);
  if (at === to) return items;
  const out = items.slice();
  out.splice(at, 1);
  out.splice(to, 0, items[at]);
  return out;
}
