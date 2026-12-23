// What was saved or watched on another device while this one had no line (asleep, no Wi-Fi) is on My List
// when the line is back, not only after leaving the page (src/householdLive.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockHear = new Map<string, Set<(d: object) => void>>();
let mockList = ['Dune'];
let mockAsked = 0;
jest.mock('../../src/api', () => {
  const list = async () => (mockAsked++, {items: mockList.map(title => ({id: title, type: 'movie', title}))});
  return {api: {watchlist: list, myList: list, state: async () => ({progress: {}}), stateElsewhere: () => {}}, apiRequest: async () => ({today: '2026-12-23', upcoming: [], recent: []})};
});
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, fn: (d: object) => void) => {
    const all = mockHear.get(type) || new Set();
    mockHear.set(type, all.add(fn));
    return () => all.delete(fn);
  },
}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

import {startHouseholdLive} from '../../src/householdLive';
import {useMyList} from '../../src/useMyList';

let titles: string[] | undefined;
const Page = () => {
  titles = useMyList('p1', true).data?.items.map(i => i.title);
  return null;
};
const greeted = () => act(async () => mockHear.get('welcome')?.forEach(fn => fn({})));

test('My List open on a television that slept has what was saved on the phone', async () => {
  const off = startHouseholdLive('p1');
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<Page />)));
  expect(titles).toEqual(['Dune']);
  const asked = mockAsked;
  await greeted(); // the first greeting of a start: everything was read a moment ago
  expect(mockAsked).toBe(asked);

  mockList = ['Silo', 'Dune'];
  await greeted();
  expect(titles).toEqual(['Silo', 'Dune']);
  await act(async () => r.unmount());
  off();
});
