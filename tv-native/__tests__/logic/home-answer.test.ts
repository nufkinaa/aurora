// A new answer over the Home that is shown: the page's own two rules (useHome.ts mergeAnswer).
jest.mock('../../src/homeScreen', () => ({syncHomeScreen: () => {}}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}, setHomeOnScreen: () => {}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => false}));
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {api} from '../../src/api';
import {mergeAnswer, useHome, withBegun} from '../../src/useHome';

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
    // (at rest there is nothing more to wait for: only Home left behind lets it in)
    expect([r.home === shown, r.pending, r.waits]).toEqual([true, mode === 'quiet', true]);
  }
  // Home is left: nobody sees it come in
  expect(ids(mergeAnswer(shown, fresh, 'away', on).home)[0]).toBe('continue:w');
  // …or they have only just come back to that shelf
  expect(ids(mergeAnswer(shown, fresh, 'quiet', {...on, still: true}).home)[0]).toBe('continue:w');
  // a phone scrolled down: its list would stand somewhere else
  for (const mode of ['quiet', 'away'] as const) expect(mergeAnswer(shown, fresh, mode, {...see('r1'), heroVisible: false}).home).toBe(shown);
  expect(ids(mergeAnswer(shown, fresh, 'quiet', see('r0')).home)[0]).toBe('continue:w');
});

test('begun here a moment ago: it stands first at once, and the answer takes its place without a second card', () => {
  const film = {id: 'x', title: 'x', progress: {position: 600, duration: 6000}} as any;
  expect(ids(withBegun(home('abc', 'wx', 'kl'), film))).toEqual(['continue:xw', 'r0:kl']);
  const shown = withBegun(home('abc', null, 'kl'), film);
  expect(ids(shown)).toEqual(['continue:x', 'r0:kl']);
  const r = mergeAnswer(shown, home('abc', 'xw', 'kl'), 'quiet', see('continue'));
  expect(ids(r.home)).toEqual(['continue:xw', 'r0:kl']);
});

test('the first answer is asked for after nothing was done here', async () => {
  const seen: number[] = [];
  jest.spyOn(api, 'home').mockResolvedValue(home('abc', null, 'kl'));
  const Page = () => {
    const h = useHome('p1', true, {current: () => ({})});
    seen.push(h.asOf.current);
    return null;
  };
  await act(async () => void TestRenderer.create(React.createElement(Page)));
  expect(seen.length).toBeGreaterThan(1);
  expect(new Set(seen).size).toBe(1);
});
