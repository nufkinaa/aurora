// My List left open while the TV slept (src/useMyList.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockHear: Record<string, () => void> = {};
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onMessage: (type: string, fn: () => void) => {
    mockHear[type] = fn;
    return () => void delete mockHear[type];
  },
}));
jest.mock('../../src/calendar', () => ({loadComingUp: async () => null}));

import {api} from '../../src/api';
import {useMyList} from '../../src/useMyList';

const card = (id: string) => ({id, type: 'movie', title: id});
let list: unknown[] = [];
let shown: string[] = [];
const Page = () => ((shown = (useMyList('p1', true).data?.items || []).map(i => i.id)), null);
const wait = () => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 20))));

test('what the phone put on it while the TV slept is there once its Wi-Fi is awake, too', async () => {
  const answer = async () => ({items: list});
  Object.assign(api, {watchlist: answer, myList: answer, state: async () => ({progress: {}})});
  list = [card('a')];
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Page />)));
  await wait();
  expect(shown).toEqual(['a']);

  list = [card('b'), card('a')];
  await act(async () => mockHear.welcome?.());
  await wait();
  expect(shown).toEqual(['b', 'a']);
  await act(async () => tree.unmount());
});
