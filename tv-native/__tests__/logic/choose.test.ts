// "Help me choose" and "Pick a few you loved": which titles stand there.
import {Choice, choiceKey, heaps, nextChoice, wasBefore} from '../../src/choose';
import {seenBy} from '../../src/browse';
import {dealTwelve} from '../../src/tasteTwelve';
import type {HeroItem, HomeRow} from '../../src/api';
import {endsWords} from '../../src/when';

const T = (id: string, o: Partial<HeroItem> = {}): HeroItem => ({id, title: id, type: 'movie', poster: 'p', source: 'stream', ...o});
const row = (id: string, items: HeroItem[], title = id): HomeRow => ({id, title, items});

test('three heaps, and why each title is there', () => {
  const [fits, here, other] = heaps([
    row('continue', [T('c')]),
    row('because-x', [T('a'), T('b', {inLibrary: 'l1'})], 'Because you watched Dune'),
    row('foryou', [T('a'), T('d', {genres: ['Drama', 'Crime', 'War']}), T('e', {source: undefined}), T('f', {poster: null}), T('g', {progress: {position: 9, duration: 9, finished: true} as never})]),
    row('trending-week', [T('h')]),
  ]);
  expect(fits.map(c => [c.it.id, c.why])).toEqual([['a', 'Because you watched Dune'], ['d', null]]);
  expect(here.map(c => [c.it.id, c.why])).toEqual([['b', 'Because you watched Dune'], ['e', null]]);
  expect(other.map(c => c.why)).toEqual(['Many people are watching it now']);
});

test('what was watched is in none of them: a film to its end, a show once an episode was', () => {
  const p = (finished: boolean) => ({position: 50, duration: 100, finished, updatedAt: 1});
  const state = {progress: {l1: p(true), l2: p(false), 'stream|tt5': p(true)}, streamProgress: {tt3: p(true)}, episodeProgress: {'tt4:1:1': p(true), 'tt6:1:1': p(false)}};
  const items = [T('l1'), T('l2'), T('x', {imdbId: 'tt3'}), T('y', {imdbId: 'tt4', type: 'show'}), T('z', {imdbId: 'tt5'}), T('w', {imdbId: 'tt6', type: 'show'})];
  expect(heaps([row('new-movies', items)], seenBy(state as never)).flat().map(c => c.it.id)).toEqual(['l2', 'w']);
});

test('one at a time, mostly from what fits; nothing twice until everything was shown; a kind narrows it', () => {
  const heap = (p: string, n: number, type: 'movie' | 'show' = 'movie'): Choice[] => Array.from({length: n}, (_, i) => ({it: T(`${p}${i}`, {type}), why: null}));
  const all = [heap('a', 4), heap('b', 1), heap('c', 3, 'show')];
  const seen = new Set<string>();
  const ids: string[] = [];
  let now: Choice | null = null;
  for (let i = 0; i < 8; i++) ids.push(choiceKey((now = nextChoice(all, seen, '', now)!).it));
  expect(ids.slice(0, 4).map(k => k[0])).toEqual(['a', 'b', 'a', 'c']);
  expect(new Set(ids).size).toBe(8);
  const again = nextChoice(all, seen, '', now)!; // all shown: from the start, but not the one on screen
  expect(choiceKey(again.it)).not.toBe(ids[7]);
  expect(nextChoice(all, seen, 'show', again)!.it.type).toBe('show');
  expect(nextChoice([heap('a', 2), [], []], new Set(), 'show')).toBeNull();
});

test('Back goes to one of the kind that is asked for now', () => {
  const past = (...types: ('movie' | 'show')[]): Choice[] => types.map((type, i) => ({it: T(`${i}`, {type}), why: null}));
  expect(wasBefore(past('movie', 'show', 'show', 'movie'), 'movie')).toBe(0);
  expect(wasBefore(past('movie', 'show', 'show', 'movie'), '')).toBe(2);
  expect(wasBefore(past('show', 'movie'), 'movie')).toBe(-1);
  expect(wasBefore([], '')).toBe(-2);
});

test('when it would end', () => {
  expect(endsWords(9300, new Date(2026, 11, 22, 20, 0).getTime())).toMatch(/^ends (22:35|10:35 PM)$/);
});

test('"Show me others" keeps the loved ones where they are, unless they have filled the page', () => {
  const now = Array.from({length: 12}, (_, i) => ({imdbId: `tt${i}`, title: `${i}`}));
  const fresh = Array.from({length: 12}, (_, i) => ({imdbId: `n${i}`, title: `${i}`}));
  const next = dealTwelve(now, fresh, t => t.imdbId === 'tt3');
  expect(next[3].imdbId).toBe('tt3');
  expect(next[4].imdbId).toBe('n3');
  expect(dealTwelve(now, fresh, t => Number(t.title) < 7)).toEqual(fresh);
});
