// The recycling shelf: which title each mounted card SLOT holds. A slot whose title left the
// window (rowWindow.ts) is handed the title that came in, so a held key rebinds views instead of
// deleting and creating ~33 of them a card. The native track (ui/view/AuroraRowView.kt) paints the slots in
// shelf order.
//
// Must hold: a title keeps its slot while it is in the window, also when the shelf is reordered
// (or focus jumps to another title), and the focused title never loses its slot.

/** slot → the title key it holds, or null for an empty slot (nothing mounted there). */
export type Slots = ReadonlyArray<string | null>;

/** The slots after the window became `want` (title keys, in shelf order). `keep`, the focused title, stays
 *  where it is mounted. A new one takes a slot whose title has left, else an empty one, else one more. */
export function assignSlots(prev: Slots, want: readonly string[], keep: string | null = null): (string | null)[] {
  const stay = new Set(want).add(keep as string);
  const next = prev.map(k => (k != null && stay.has(k) ? k : null));
  const empty = next.map((k, s) => (k == null ? s : -1)).filter(s => s >= 0);
  const free = [...empty.filter(s => prev[s] != null), ...empty.filter(s => prev[s] == null)];
  const placed = new Set(next);
  for (const k of want) {
    if (placed.has(k)) continue;
    placed.add(k);
    next[free.length ? free.shift()! : next.length] = k;
  }
  while (next.length && next[next.length - 1] == null) next.pop();
  return next;
}
