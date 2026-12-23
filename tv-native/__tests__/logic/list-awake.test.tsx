// My List left open while the TV slept (src/useMyList.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => {
  const hear = new Set();
  return {
    ...jest.requireActual('./rn-stub.js'),
    AppState: {currentState: 'active', hear, addEventListener: (_: string, fn: unknown) => (hear.add(fn), {remove: () => hear.delete(fn)})},
  };
});
const mockHear: Record<string, () => void> = {};
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onMessage: (type: string, fn: () => void) => {
    mockHear[type] = fn;
    return () => void delete mockHear[type];
  },
}));
jest.mock('../../src/calendar', () => ({loadComingUp: async () => null}));

import {AppState} from 'react-native';
import {api} from '../../src/api';
import {useMyList} from '../../src/useMyList';

const card = (id: string) => ({id, type: 'movie', title: id});
let list: unknown[] = [];
let up = true;
let shown: string[] = [];
const Page = () => ((shown = (useMyList('p1', true).data?.items || []).map(i => i.id)), null);
const wait = () => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 20))));
const app = (to: string) => act(async () => [...(AppState as unknown as {hear: Set<(s: string) => void>}).hear].forEach(fn => fn(to)));

test('what the phone put on it meanwhile is there when the TV wakes, also when its Wi-Fi wakes later', async () => {
  const answer = async () => {
    if (!up) throw new Error('Network request failed');
    return {items: list};
  };
  Object.assign(api, {watchlist: answer, myList: answer, state: async () => ({progress: {}})});
  list = [card('a')];
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Page />)));
  await wait();
  expect(shown).toEqual(['a']);

  await app('background');
  list = [card('b'), card('a')];
  await app('active');
  await wait();
  expect(shown).toEqual(['b', 'a']);

  await app('background');
  list = [card('c'), card('b'), card('a')];
  up = false;
  await app('active');
  await wait();
  expect(shown).toEqual(['b', 'a']);
  up = true;
  await act(async () => mockHear.welcome?.());
  await wait();
  expect(shown).toEqual(['c', 'b', 'a']);
  await act(async () => tree.unmount());
});
