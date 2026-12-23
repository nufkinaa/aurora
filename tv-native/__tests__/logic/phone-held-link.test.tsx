// The link that started the phone app (a notification, a TV's code): its page opens the moment there is
// somewhere to open it, not after a fixed look at Home; what it opens with is asked for meanwhile. The same
// notification once more is the page that is on.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const LINK = 'aurora://open?a=detail&d=%7B%22id%22%3A%22a1%22%2C%22title%22%3A%22X%22%2C%22type%22%3A%22movie%22%7D';
let mockArrive: (e: {url: string}) => void = () => {};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  Linking: {
    getInitialURL: () => Promise.resolve('aurora://open?a=detail&d=%7B%22id%22%3A%22a1%22%2C%22title%22%3A%22X%22%2C%22type%22%3A%22movie%22%7D'),
    addEventListener: (_: string, fn: typeof mockArrive) => {
      mockArrive = fn;
      return {remove: () => {}};
    },
  },
}));
let mockUp = false;
const mockOpened: {name: string; params?: object; at: number}[] = [];
jest.mock('../../src/rootNav', () => ({
  navRef: {isReady: () => mockUp, getCurrentRoute: () => mockOpened[mockOpened.length - 1] || {name: 'Home'}},
  openOver: (name: string, params?: object) => mockOpened.push({name, params, at: Date.now()}),
}));
const mockWarm: string[] = [];
jest.mock('../../src/prefetch', () => ({warmTouch: (i: {id: string}) => mockWarm.push(i.id)}));
jest.mock('../../src/party', () => ({resolvePartyRoute: async () => null}));
import {useLinks} from '../../src/phone/links';

const App = () => {
  useLinks();
  return null;
};

test('the page opens as soon as the screens are up, once', async () => {
  await act(async () => {}); // (the starting link has been read)
  jest.useFakeTimers();
  const began = Date.now();
  await act(async () => void TestRenderer.create(<App />));
  expect(mockWarm).toEqual(['a1']);
  expect(mockOpened).toEqual([]);
  await act(async () => jest.advanceTimersByTime(300));
  mockUp = true;
  await act(async () => jest.advanceTimersByTime(60));
  expect(mockOpened.map(o => [o.name, (o.params as {item: {id: string}}).item.id])).toEqual([['Detail', 'a1']]);
  expect(mockOpened[0].at - began).toBeLessThanOrEqual(360);
  act(() => mockArrive({url: LINK}));
  expect(mockOpened.length).toBe(1);
  act(() => mockArrive({url: LINK.replace('a1', 'b2')}));
  expect(mockOpened.length).toBe(2);
  jest.useRealTimers();
});
