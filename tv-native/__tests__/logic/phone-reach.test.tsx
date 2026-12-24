// The phone's word on whether Aurora is in reach, and the one that says it is back: never both at once.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockToasts: string[] = [];
let mockNews: (n: object) => void = () => {};
jest.mock('../../src/realtime', () => ({isOpen: () => false}));
jest.mock('../../src/toast', () => ({showToast: (t: string) => mockToasts.push(t)}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false}));
jest.mock('../../src/api', () => ({getActiveProfile: () => 'p1'}));
jest.mock('../../src/phone/nav', () => ({pushPhone: () => {}}));
jest.mock('../../src/phone/tabs', () => ({tabNow: () => 'home'}));
jest.mock('../../src/phone/offline/store', () => ({onOfflineNews: (fn: (n: object) => void) => (mockNews = fn), offlinePrefs: () => ({})}));
jest.mock('@react-native-async-storage/async-storage', () => ({getItem: async () => null, setItem: async () => {}}));

import {startNews} from '../../src/phone/offline/news';
import {awayWords, useAway} from '../../src/phone/offline/reach';

test('"Connected again" does not stand over "Can\'t reach Aurora": what was watched has reached the server, its socket opens a moment later', async () => {
  jest.useFakeTimers();
  startNews();
  let said = '';
  const Line = () => {
    const away = useAway();
    said = away ? awayWords(away) : '';
    return null;
  };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Line />)));
  await act(async () => void (await jest.advanceTimersByTimeAsync(7000)));
  expect(said).toBe("Can't reach Aurora. Trying again.");
  await act(async () => mockNews({kind: 'delivered'}));
  expect(mockToasts).toEqual(['Connected again. Where you stopped is saved.']);
  expect(said).toBe('');
  await act(async () => void (await jest.advanceTimersByTimeAsync(2000)));
  expect(said).toBe('');
  // (the socket never opened: then it is said again)
  await act(async () => void (await jest.advanceTimersByTimeAsync(5000)));
  expect(said).not.toBe('');
  await act(async () => tree.unmount());
  jest.useRealTimers();
});
