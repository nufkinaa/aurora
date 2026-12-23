// What somebody searched for, taken away while Aurora cannot be reached: it is not gone, and the page says so.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockLost: (() => void)[] = [];
const mockSaid = jest.fn();
jest.mock('../../src/api', () => ({
  api: {
    recentSearches: () => Promise.resolve({items: ['dune', 'heat', 'up']}),
    addRecentSearch: (_: string, q: string) => Promise.resolve({items: [q, 'heat']}),
    removeRecentSearch: () => new Promise((_ok, no) => mockLost.push(() => no(new Error('Cannot reach server')))),
  },
}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
jest.mock('../../src/telemetry', () => ({tmLap: () => {}, tmStart: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/toast', () => ({showToast: (t: string) => mockSaid(t)}));

import {useSearch} from '../../src/useSearch';

let s: ReturnType<typeof useSearch>;
const Probe = () => {
  s = useSearch('p1');
  return null;
};
let tree: TestRenderer.ReactTestRenderer;
const lose = () => act(async () => mockLost.shift()!());
beforeEach(async () => {
  mockSaid.mockClear();
  await act(async () => {
    tree = TestRenderer.create(<Probe />);
  });
});
afterEach(() => act(async () => tree.unmount()));

test('"Forget these" that never got there: they stand there again', async () => {
  await act(async () => s.forget());
  expect(s.recent).toEqual([]);
  await lose();
  expect(s.recent).toEqual(['dune', 'heat', 'up']);
  expect(mockSaid).toHaveBeenCalledWith("Couldn't clear it. Try again.");
});

test('one after the other: each comes back to its place, beside what was searched for since', async () => {
  await act(async () => s.forget('dune'));
  await act(async () => s.forget('up'));
  expect(s.recent).toEqual(['heat']);
  await act(async () => s.remember('alien'));
  await lose();
  expect(s.recent).toEqual(['alien', 'dune', 'heat']);
  await lose();
  expect(s.recent).toEqual(['alien', 'dune', 'heat', 'up']);
  expect(mockSaid).toHaveBeenCalledWith("Couldn't remove it. Try again.");
});
