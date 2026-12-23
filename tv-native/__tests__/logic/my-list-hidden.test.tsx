// My List under another page, or under a film, asks the server nothing (src/useMyList.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockAsked: string[] = [];
jest.mock('../../src/api', () => {
  const ask = (k: string) => (mockAsked.push(k), Promise.resolve({items: [{id: 'm1', type: 'movie', title: 'Dune'}], progress: {}, upcoming: [], recent: []}));
  return {api: new Proxy({}, {get: (_, k: string) => () => ask(k)}), apiRequest: () => ask('calendar')};
});
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

import {householdChanged} from '../../src/householdLive';
import {useMyList} from '../../src/useMyList';

let shown = 0;
const Page = ({live}: {live: boolean}) => {
  shown++;
  useMyList('p1', live);
  return null;
};

test('what another device begins or finishes is read when the page is looked at', async () => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<Page live />)));
  await act(async () => householdChanged());
  expect(mockAsked.length).toBeGreaterThan(0);

  await act(async () => r.update(<Page live={false} />)); // a film is on
  mockAsked.length = 0;
  shown = 0;
  await act(async () => householdChanged());
  await act(async () => householdChanged());
  expect([mockAsked, shown]).toEqual([[], 0]);

  await act(async () => r.update(<Page live />)); // Back
  expect(mockAsked.length).toBeGreaterThan(0);
  await act(async () => r.unmount());
});
