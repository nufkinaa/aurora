// Help me choose: which title comes next. Pure (the website's twin is public/js/screens/choose.js).
import type {HeroItem, HomeRow} from './api';

/** `why`: a real reason, or nothing. */
export type Choice = {it: HeroItem; why: string | null};
export type Kind = '' | 'movie' | 'show';
export const choiceKey = (it: HeroItem) => it.imdbId || it.id;

const SKIP = new Set(['continue', 'upcoming', 'new-episodes', 'household', 'movies', 'shows']);
const NAMED = /^(because|theme|person|stretch|franchise)/; // rows whose title is the reason
export const TRENDING = 'Many people are watching it now';

/** Home's own suggestions in three heaps: what fits you, what is here already, what is a little different. */
export const heaps = (rows: HomeRow[]): Choice[][] => {
  const fits: Choice[] = [];
  const here: Choice[] = [];
  const other: Choice[] = [];
  const had = new Set<string>();
  for (const row of rows) {
    if (SKIP.has(row.id)) continue;
    const trending = row.id.startsWith('trending');
    const why = NAMED.test(row.id) ? row.title : row.id.startsWith('new') ? 'New, and well liked' : trending ? TRENDING : null;
    for (const it of row.items || []) {
      if ((it.season != null && it.type !== 'show') || it.cta || !(it.cover || it.poster) || it.progress?.finished || had.has(choiceKey(it))) continue;
      had.add(choiceKey(it));
      const hereNow = it.source !== 'stream' || !!it.inLibrary;
      (row.id === 'stretch' || trending ? other : hereNow ? here : fits).push({it, why: it.why || why});
    }
  }
  return [fits, here, other];
};

// Twice from what fits, once from what is here, once from what is different.
const TURN = [0, 1, 0, 2];
const fitsKind = (c: Choice, kind: Kind) => !kind || c.it.type === kind;
const pick = (all: Choice[][], seen: Set<string>, kind: Kind, random: () => number): Choice | null => {
  const left = all.map(h => h.filter(c => !seen.has(choiceKey(c.it)) && fitsKind(c, kind)));
  for (let i = 0; i < TURN.length; i++) {
    const heap = left[TURN[(seen.size + i) % TURN.length]].slice(0, 6); // (the best of a heap first, never in the same order)
    if (heap.length) return heap[Math.floor(random() * heap.length)];
  }
  return null;
};
/** The next one. `seen` grows with it; nothing comes twice until everything was shown. `now`: the one on screen. */
export const nextChoice = (all: Choice[][], seen: Set<string>, kind: Kind, now: Choice | null = null, random: () => number = Math.random): Choice | null => {
  let c = pick(all, seen, kind, random);
  if (!c && seen.size) {
    for (const x of all.flat()) if (fitsKind(x, kind) && x !== now) seen.delete(choiceKey(x.it));
    c = pick(all, seen, kind, random);
  }
  if (c) seen.add(choiceKey(c.it));
  return c;
};
