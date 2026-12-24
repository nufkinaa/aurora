// Help me choose: which title comes next. Pure (the website's twin is public/js/screens/choose.js).
import type {DiscoverMeta, HeroItem, HomeRow} from './api';
import {plainText} from './leadWords';

/** `why`: a real reason, or nothing. */
export type Choice = {it: HeroItem; why: string | null};
export type Kind = '' | 'movie' | 'show';
export const choiceKey = (it: HeroItem) => it.imdbId || it.id;

const SKIP = new Set(['continue', 'upcoming', 'new-episodes', 'household', 'movies', 'shows']);
const NAMED = /^(because|theme|person|stretch|franchise)/; // rows whose title is the reason
export const TRENDING = 'Popular right now';

/** Home's own suggestions in three heaps: what fits you, what is here already, what is a little different.
 *  `watched`: seen to its end; Home's shelves of what is here, and of what is popular, keep those. */
export const heaps = (rows: HomeRow[], watched: (it: HeroItem) => boolean = () => false): Choice[][] => {
  const fits: Choice[] = [];
  const here: Choice[] = [];
  const other: Choice[] = [];
  const had = new Set<string>();
  for (const row of rows) {
    if (SKIP.has(row.id)) continue;
    const trending = row.id.startsWith('trending');
    const why = NAMED.test(row.id) ? row.title : row.id === 'new-movies' ? 'A new movie' : trending ? TRENDING : null;
    for (const it of row.items || []) {
      if ((it.season != null && it.type !== 'show') || it.cta || !(it.cover || it.poster) || it.progress?.finished || watched(it) || had.has(choiceKey(it))) continue;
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

/** Where Back goes from the last of `past`: to the one before it of the kind that is asked for now. -1: nowhere. */
export const wasBefore = (past: Choice[], kind: Kind): number => {
  let n = past.length - 2;
  while (n >= 0 && !fitsKind(past[n], kind)) n--;
  return n;
};

const minutes = (v: unknown) => {
  const s = String(v || '');
  const h = /(\d+)\s*h/i.exec(s);
  const m = /(\d+)\s*m/i.exec(s);
  return h || m ? (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0) : parseInt(s, 10) || 0;
};
/** What is said of a title at a glance: from its card, and from the catalogue once that has answered. */
export const choiceFacts = (it: HeroItem, m: DiscoverMeta | HeroItem | null) => {
  const d = m as DiscoverMeta | null;
  const score = Number(it.rating || m?.rating);
  const seasons = it.type === 'show' ? (d?.seasons || []).filter(s => Number(s.number) > 0).length : 0;
  return {
    score: score ? score.toFixed(1) : null,
    year: it.year ? String(it.year) : null,
    /** seconds; 0 for a show, or not known */
    long: it.type === 'show' ? 0 : it.duration || minutes(d?.runtime) * 60,
    /** plays now; one that has to come first ends nobody knows when */
    here: it.source !== 'stream' || !!it.inLibrary,
    seasons: it.type !== 'show' ? null : seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : 'Show',
    genre: (it.genres || m?.genres || [])[0] || null,
    story: plainText(it.synopsis || m?.synopsis) || null,
  };
};
