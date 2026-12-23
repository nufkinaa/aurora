// "Pick a few you loved" (src/useFirstStop.ts): a slow answer puts it off to the next start, never for good.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockFresh = true;
let mockAfter = 0;
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {...real, api: {...real.api, tasteNew: () => new Promise(r => setTimeout(() => r({fresh: mockFresh}), mockAfter))}};
});
jest.mock('../../src/navSection', () => ({loadMe: async () => ({})}));

import {loadSnapshot, primeSnapshot, saveSnapshot, whenSnapshot} from '../../src/homeSnapshot';
import {clearProfileCaches} from '../../src/profileScope';
import {useFirstStop} from '../../src/useFirstStop';

const copy = {v: 1 as const, at: Date.now(), server: 'https://here', profileId: 'p1', audience: 'all', chars: 23, text: '{"rows":[],"hero":[]}  '};
let said: (boolean | null)[] = [];
const Page = () => (said.push(useFirstStop('p1')), null);
const start = async (ms: number) => {
  said = [];
  clearProfileCaches();
  primeSnapshot('p1');
  await whenSnapshot('p1');
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Page />)));
  await act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
  await act(async () => tree.unmount());
  return said;
};

test('the answer came too late: Home opened, none of it is kept, and the next start asks the question', async () => {
  mockAfter = 1300;
  expect((await start(1500)).slice(-1)).toEqual([false]);
  expect(await saveSnapshot(copy)).toBe(false);
  expect(await loadSnapshot('p1')).toBeNull();
  mockAfter = 0;
  expect(await start(30)).toEqual([null, true]);
});
