// Help me choose: which three. Pure (the website's twin is public/js/screens/choose.js).
import type {HeroItem, HomeRow} from './api';
import {lengthWords} from './when';

export type Choice = {it: HeroItem; why: string};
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
      const one = {it, why: it.why || why || (hereNow ? 'Here, and you have not seen it' : (it.genres || []).slice(0, 2).join(' and ') || 'Something new')};
      (row.id === 'stretch' || trending ? other : hereNow ? here : fits).push(one);
    }
  }
  return [fits, here, other];
};

const shuffled = <T>(list: T[], random: () => number): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Three to choose from: one of each heap, an empty heap filled from the others. `seen` grows with them;
 *  nothing comes twice until everything was shown. */
export const deal = (all: Choice[][], seen: Set<string>, random: () => number = Math.random): Choice[] => {
  const left = all.map(h => h.filter(c => !seen.has(choiceKey(c.it))));
  // (the best of a heap come first in the first hands, then further down)
  const hand = left.map(h => shuffled(h.slice(0, 8), random)[0]).filter(Boolean);
  for (const c of shuffled(left.flat(), random)) {
    if (hand.length >= 3) break;
    if (!hand.includes(c)) hand.push(c);
  }
  if (hand.length < 3 && seen.size) {
    seen.clear();
    return deal(all, seen, random);
  }
  for (const c of hand) seen.add(choiceKey(c.it));
  return shuffled(hand, random);
};

export const factsOf = (it: HeroItem): string => [it.type === 'show' ? 'Show' : 'Film', it.year, it.duration ? lengthWords(it.duration) : null].filter(Boolean).join(', ');
