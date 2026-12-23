// A new answer over the Home that is shown: the page's own two rules (useHome.ts mergeAnswer).
jest.mock('../../src/homeScreen', () => ({syncHomeScreen: () => {}}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}, setHomeOnScreen: () => {}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => false}));
import {mergeAnswer} from '../../src/useHome';

const some = (s: string) => s.split('').map(id => ({id, title: id}));
const home = (hero: string, watching: string | null, ...shelves: string[]) =>
  ({hero: some(hero), rows: [...(watching === null ? [] : [{id: 'continue', title: 'Continue Watching', live: true, items: some(watching)}]), ...shelves.map((s, i) => ({id: `r${i}`, title: `r${i}`, items: some(s)}))]}) as any;
const ids = (h: any) => h.rows.map((r: any) => `${r.id}:${r.items.map((i: any) => i.id).join('')}`);
const see = (...rows: string[]) => ({rows: rows.map(id => ({id, from: 0, to: 9})), above: 0, focus: null});

test('the suggestions are the answer\'s own, the first one too', () => {
  const r = mergeAnswer(home('abc', 'w', 'kl'), home('xbc', 'w', 'kl'), 'quiet', see('continue'));
  expect(r.home.hero.map(i => i.id)).toEqual(['x', 'b', 'c']);
  expect(r.pending).toBe(false);
});

test('nothing new: the same Home, nothing is drawn', () => {
  const shown = home('abc', 'w', 'kl');
  expect(mergeAnswer(shown, home('abc', 'w', 'kl'), 'quiet', see('continue')).home).toBe(shown);
});

test('the first thing begun: Continue Watching comes in at the first place, over shelves that are on screen', () => {
  for (const before of [null, '']) {
    const r = mergeAnswer(home('abc', before, 'kl', 'mn'), home('abc', 'w', 'kl', 'mn'), 'quiet', see('r0'));
    expect(ids(r.home)).toEqual(['continue:w', 'r0:kl', 'r1:mn']);
  }
});

test('…but not while somebody is on a shelf: it waits, and nothing is drawn meanwhile', () => {
  const shown = home('abc', null, 'kl', 'mn');
  const fresh = home('abc', 'w', 'kl', 'mn');
  const on = {...see('r0', 'r1'), focus: {rowId: 'r0', key: 'k', index: 0}};
  for (const mode of ['quiet', 'idle'] as const) {
    const r = mergeAnswer(shown, fresh, mode, on);
    expect([r.home === shown, r.pending]).toEqual([true, true]);
  }
  expect(mergeAnswer(shown, fresh, 'quiet', {...see('r1'), heroVisible: false}).home).toBe(shown);
  expect(ids(mergeAnswer(shown, fresh, 'quiet', see('r0')).home)[0]).toBe('continue:w');
});
