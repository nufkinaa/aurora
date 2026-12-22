// The focused title keeps its place when its shelf is re-read. Two reads of /api/home are never
// the same shelf (the billboard is random, the recommendations re-rank), and Row knows focus only
// as an INDEX: without this the pressed card leaves the window on BACK, unmounts under the focus,
// and focus lands on the billboard.
//
// A title that is gone from the new list is HELD there when the pin carries it (`item`); after a
// ✕ (which drops the pin) it is not brought back.

/** The title focus was on (by identity), where it stood (by index), and the
 *  title itself — what is held in place if the re-read no longer has it. */
export type Pin<T = unknown> = {key: string; index: number; item?: T};

/** `items` with the pinned title moved back to `pin.index` (clamped to the
 *  shelf). The SAME array when nothing has to move — a re-read that did not
 *  reorder must not hand the shelf a new list. */
export function pinFocused<T>(items: T[], keyOf: (item: T) => string, pin: Pin<T> | null): T[] {
  if (!pin || !items) return items;
  const at = items.findIndex(it => keyOf(it) === pin.key);
  if (at < 0) {
    // gone from the re-read: held where focus is, when the pin carries it
    if (pin.item === undefined || !items.length) return items;
    const out = items.slice();
    out.splice(Math.min(Math.max(0, pin.index), out.length), 0, pin.item);
    return out;
  }
  if (items.length < 2) return items;
  const to = Math.min(Math.max(0, pin.index), items.length - 1);
  if (at === to) return items;
  const out = items.slice();
  out.splice(at, 1);
  out.splice(to, 0, items[at]);
  return out;
}
