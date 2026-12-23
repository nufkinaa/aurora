// The rows of a wall of posters (components/Grid.tsx): where each one stands and what is on it. Pure.
import type {HeroItem} from './api';
import {CARD_H} from './cardArt';
import {assignSlots, Slots} from './shelfPool';

export const GAP = 16;
export const TITLE_H = 56;
export type GridGroup = {title?: string; items: HeroItem[]};
export type GridRow = {key: string; title?: string; items: HeroItem[]; from: number; y: number; h: number};

export function gridOf(groups: GridGroup[], cols: number): {rows: GridRow[]; items: HeroItem[]} {
  const rows: GridRow[] = [];
  let y = 0;
  let from = 0;
  const push = (row: Omit<GridRow, 'y'>) => {
    rows.push({...row, y});
    y += row.h;
  };
  groups.forEach((g, n) => {
    if (!g.items.length) return;
    if (g.title) push({key: `t${n}`, title: g.title, items: [], from, h: TITLE_H});
    for (let i = 0; i < g.items.length; i += cols) push({key: `${n}.${i / cols}`, items: g.items.slice(i, i + cols), from: from + i, h: CARD_H + GAP});
    from += g.items.length;
  });
  return {rows, items: groups.length === 1 ? groups[0].items : groups.flatMap(g => g.items)};
}

// ---- which of them are made ----
// The rows round the one in focus and the first few, where Back goes; always as many. The row that is
// left behind becomes the next one ahead, with new titles on the same cards (shelfPool.ts).

/** Made with the page; the others follow one by one. */
export const FIRST_ROWS = 3;

/** The place in `rows` of the row that holds title number `index`. */
export function rowOf(rows: GridRow[], index: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid].from <= index) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** [from, to) round row `at`, beside the first few: `most` of them, or `ahead` rows beyond it while they are being made. */
export function rowsRound(n: number, at: number, most: number, ahead: number): {from: number; to: number} {
  const r = Math.max(0, Math.min(at, n - 1));
  const from = Math.max(0, Math.min(r - Math.min((most - 1) >> 1, ahead), n - most));
  return {from, to: Math.min(n, Math.max(from, FIRST_ROWS) + most, r + 1 + ahead)};
}

/** The headings that stand among those rows (they have no cards, and no slot). */
export const headingsRound = (rows: GridRow[], from: number, to: number): number[] =>
  rows.flatMap((r, i) => (r.title != null && (i < FIRST_ROWS || (i >= from && i < to)) ? [i] : []));

/** Which row's cards each slot holds (by key), after the rows [from, to) and the first few are wanted. The slots
 *  that are over keep the rows nearest to those, `most` and the first few in all: nothing is unmade on the way. */
export function rowSlots(prev: Slots, rows: GridRow[], places: Map<string, number>, from: number, to: number, most: number): (string | null)[] {
  const want = [...rows.slice(0, Math.min(FIRST_ROWS, from)), ...rows.slice(from, to)].filter(r => r.title == null).map(r => r.key);
  const far = (k: string) => {
    const at = places.get(k) ?? Infinity;
    return at < from ? from - at : at - to + 1;
  };
  const over = prev.filter((k): k is string => k != null && !want.includes(k));
  const free = over.length - want.filter(k => !prev.includes(k)).length;
  const stay = over.filter(k => places.has(k)).sort((a, b) => far(a) - far(b));
  return assignSlots(prev, [...want, ...stay.slice(0, Math.max(0, Math.min(free, most + FIRST_ROWS - want.length)))]);
}
