// The recycling shelf: which title each mounted card SLOT holds. A slot whose title left the
// window (rowWindow.ts) is handed the title that came in, so a held key rebinds views instead of
// deleting and creating ~33 of them a card. The native track (ui/view/AuroraRowView.kt) paints the slots in
// shelf order.
//
// Must hold: a title keeps its slot while it is in the window, also when the shelf is reordered
// (or focus jumps to another title), and the focused title never loses its slot.

/** Cards that left the window kept mounted, to be handed on next (each holds its decoded picture). */
export const SPARES = 3;

/** slot → the title key it holds, or null for an empty slot (nothing mounted there). */
export type Slots = ReadonlyArray<string | null>;

/**
 * The slots after the window became `want` (title keys, in shelf order).
 *   - a key already in a slot keeps it;
 *   - a new key takes, in this order: the spare FURTHEST from the window, an
 *     empty slot, a new slot at the end;
 *   - `keep` (the focused title) is treated as wanted when it holds a slot;
 *   - of the keys left over (out of the window), the `spares` nearest to it stay,
 *     the rest are emptied (unmounted).
 * `distance(key)` says how far a title that is out of the window is from it
 * (Infinity for one that is no longer on the shelf at all — never kept).
 */
export function assignSlots(
  prev: Slots,
  want: readonly string[],
  distance: (key: string) => number,
  keep: string | null = null,
  spares: number = SPARES,
): (string | null)[] {
  const next = prev.slice();
  const wanted = new Set(want);
  if (keep != null && next.includes(keep)) wanted.add(keep);
  const placed = new Set<string>();
  for (const k of next) if (k != null && wanted.has(k)) placed.add(k);
  // the spares, furthest first: the first to be handed on
  const spare = next
    .map((k, s) => ({k, s}))
    .filter((x): x is {k: string; s: number} => x.k != null && !wanted.has(x.k))
    .sort((a, b) => distance(b.k) - distance(a.k) || a.s - b.s);
  let si = 0;
  for (const k of want) {
    if (placed.has(k)) continue;
    placed.add(k);
    if (si < spare.length) {
      next[spare[si++].s] = k;
      continue;
    }
    const empty = next.indexOf(null);
    if (empty >= 0) next[empty] = k;
    else next.push(k);
  }
  // what is left of the spares: the nearest `spares` stay, if they are still on the shelf
  const left = spare.slice(si).sort((a, b) => distance(a.k) - distance(b.k) || a.s - b.s);
  left.forEach((x, i) => {
    if (i >= spares || !Number.isFinite(distance(x.k))) next[x.s] = null;
  });
  while (next.length && next[next.length - 1] == null) next.pop();
  return next;
}

/** The slot that holds `from` is handed `to`, and `to`'s own, if it has one, gets `from`: the title under the
 *  focus changes, and the view that has the focus stays where it is. */
export const handOver = (slots: Slots, from: string, to: string): (string | null)[] => slots.map(k => (k === from ? to : k === to ? from : k));

/** How far shelf index `i` is from the window [from, to): 0 inside it. */
export const outside = (i: number, from: number, to: number): number => (i < from ? from - i : i >= to ? i - to + 1 : 0);
