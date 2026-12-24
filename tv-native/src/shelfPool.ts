// The recycling shelf: which title each mounted card SLOT holds. A slot whose title left the
// window (rowWindow.ts) is handed the title that came in, so a held key rebinds views instead of
// deleting and creating ~33 of them a card. The native track (ui/view/AuroraRowView.kt) paints the slots in
// shelf order.
//
// Must hold: a title keeps its slot while it is in the window, also when the shelf is reordered
// (or focus jumps to another title), and the slot under focus is never emptied nor given to a card that
// stands somewhere else: Android's focus is on that view, and stays where it is.

/** slot → the title key it holds, or null for an empty slot (nothing mounted there). */
export type Slots = ReadonlyArray<string | null>;

/** The slots after the window became `want` (title keys, in shelf order). `here`: the title that stands where
 *  focus is (or was last). `had`: the one the slot under focus shows; when that is gone from the window
 *  its slot shows `here`. A new title takes a slot whose title has left, else an empty one, else one more. */
export function assignSlots(prev: Slots, want: readonly string[], here: string | null = null, had: string | null | undefined = here): (string | null)[] {
  const stay = new Set(want).add(here as string);
  const next = prev.map(k => (k != null && stay.has(k) ? k : null));
  const lit = here == null || had == null || stay.has(had) ? -1 : prev.indexOf(had);
  if (lit >= 0) {
    const old = next.indexOf(here);
    if (old >= 0) next[old] = null;
    next[lit] = here;
  }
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

/** The slot that holds `from` is handed `to`, and `to`'s own, if it has one, gets `from`: the title under the
 *  focus changes, and the view that has the focus stays where it is. */
export const handOver = (slots: Slots, from: string, to: string): (string | null)[] => slots.map(k => (k === from ? to : k === to ? from : k));

/** What a shelf keeps between two drawings. `had`: the title focus came to last. */
export type Pool = {keys: readonly string[]; slots: Slots; had: string | null | undefined};
export const newPool = (): Pool => ({keys: [], slots: [], had: null});
/** Which card of the shelf each slot shows (-1: none), with the cards [from, to) mounted and focus on card `at`. */
export function dealSlots(pool: Pool, keys: readonly string[], from: number, to: number, at: number): number[] {
  const here = keys[Math.min(at, keys.length - 1)] ?? null;
  const slots = assignSlots(pool.slots, keys.slice(from, to), here, pool.had);
  pool.keys = keys;
  pool.slots = slots;
  if (pool.had == null || !slots.includes(pool.had)) pool.had = here;
  const where = new Map(keys.map((k, i) => [k, i]));
  return slots.map(k => (k == null ? -1 : where.get(k) ?? -1));
}
