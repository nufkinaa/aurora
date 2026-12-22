// "Help me choose" and "Tap a few you loved": which titles stand there.
import {Choice, choiceKey, deal, factsOf, heaps} from '../../src/choose';
import {dealTwelve} from '../../src/tasteTwelve';
import type {HeroItem, HomeRow} from '../../src/api';

const T = (id: string, o: Partial<HeroItem> = {}): HeroItem => ({id, title: id, type: 'movie', poster: 'p', source: 'stream', ...o});
const row = (id: string, items: HeroItem[], title = id): HomeRow => ({id, title, items});

test('three heaps, and why each title is there', () => {
  const [fits, here, other] = heaps([
    row('continue', [T('c')]),
    row('because-x', [T('a'), T('b', {inLibrary: 'l1'})], 'Because you watched Dune'),
    row('foryou', [T('a'), T('d', {genres: ['Drama', 'Crime', 'War']}), T('e', {source: undefined}), T('f', {poster: null}), T('g', {progress: {position: 9, duration: 9, finished: true} as never})]),
    row('trending-week', [T('h')]),
  ]);
  expect(fits.map(c => [c.it.id, c.why])).toEqual([['a', 'Because you watched Dune'], ['d', 'Drama and Crime']]);
  expect(here.map(c => [c.it.id, c.why])).toEqual([['b', 'Because you watched Dune'], ['e', 'Here, and you have not seen it']]);
  expect(other.map(c => c.why)).toEqual(['Many people are watching it now']);
});

test('one of each heap; nothing twice until everything was shown', () => {
  const heap = (p: string, n: number): Choice[] => Array.from({length: n}, (_, i) => ({it: T(`${p}${i}`), why: ''}));
  const all = [heap('a', 4), heap('b', 1), heap('c', 4)];
  const seen = new Set<string>();
  const ids = (h: Choice[]) => h.map(c => choiceKey(c.it));
  const first = ids(deal(all, seen));
  expect(first.map(k => k[0]).sort()).toEqual(['a', 'b', 'c']);
  const rest = [...ids(deal(all, seen)), ...ids(deal(all, seen))];
  expect(new Set([...first, ...rest]).size).toBe(9);
  expect(ids(deal(all, seen))).toHaveLength(3); // all shown: it starts over
});

test('the facts under a name', () => {
  expect(factsOf(T('a', {year: 2021, duration: 9300}))).toBe('Film, 2021, 2 h 35 min');
  expect(factsOf(T('a', {type: 'show'}))).toBe('Show');
});

test('"Show me others" keeps the loved ones where they are, unless they have filled the page', () => {
  const now = Array.from({length: 12}, (_, i) => ({imdbId: `tt${i}`, title: `${i}`}));
  const fresh = Array.from({length: 12}, (_, i) => ({imdbId: `n${i}`, title: `${i}`}));
  const next = dealTwelve(now, fresh, t => t.imdbId === 'tt3');
  expect(next[3].imdbId).toBe('tt3');
  expect(next[4].imdbId).toBe('n3');
  expect(dealTwelve(now, fresh, t => Number(t.title) < 7)).toEqual(fresh);
});
