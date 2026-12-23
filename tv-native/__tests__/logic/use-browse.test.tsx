// The posters of Movies and Shows as they come (src/useBrowse.ts), for the TV and the phone.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Any = Record<string, unknown>;
type Page = {items: Any[]; hasMore: boolean};
const mockShelf = jest.fn();
const mockCatalog = jest.fn();
const mockState = jest.fn();
jest.mock('../../src/api', () => ({
  api: {shelf: (...a: unknown[]) => mockShelf(...a), catalog: (...a: unknown[]) => mockCatalog(...a), state: (...a: unknown[]) => mockState(...a)},
}));
const mockLive = {on: true, tell: () => {}};
jest.mock('../../src/focus', () => {
  const R = jest.requireActual('react');
  return {
    useIsLive: () => {
      const [on, set] = R.useState(mockLive.on);
      mockLive.tell = () => set(mockLive.on);
      return on;
    },
  };
});
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));

import {ADDED, PLAIN, View} from '../../src/browse';
import {clearProfileCaches} from '../../src/profileScope';
import {useBrowse, warmBrowse} from '../../src/useBrowse';

const film = (n: number, over: Any = {}): Any => ({id: `disc:tt${1000 + n}`, imdbId: `tt${1000 + n}`, type: 'movie', title: `Film ${n}`, ...over});
const films = (from: number, count: number) => Array.from({length: count}, (_, i) => film(from + i));
const mine = (n: number, addedAt: number, over: Any = {}): Any => film(n, {id: `lib${n}`, addedAt, ...over});
const pages = (...p: Page[]) => mockCatalog.mockImplementation(async ({page}: {page: number}) => p[page] || {items: [], hasMore: false});
const LAST = {items: [], hasMore: false};

type Hook = ReturnType<typeof useBrowse>;
let b: Hook;
let r: TestRenderer.ReactTestRenderer | null = null;
const Probe = () => {
  b = useBrowse('movie', 'p1');
  return null;
};
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const enter = async () => {
  await act(async () => {
    r = TestRenderer.create(<Probe />);
  });
  await pass(50);
};
const leave = async () => {
  await act(async () => r?.unmount());
  r = null;
};
const open = async (v: Partial<View>) => {
  await act(async () => b.open({...PLAIN, ...v}));
  await pass(50);
};
const more = async () => {
  await act(async () => void b.next());
  await pass(50);
};
const names = () => b.shown.items.map(i => i.title);

beforeEach(() => {
  jest.useFakeTimers();
  mockLive.on = true;
  mockShelf.mockReset().mockResolvedValue([]);
  mockCatalog.mockReset().mockResolvedValue(LAST);
  mockState.mockReset().mockResolvedValue({});
  clearProfileCaches();
});
afterEach(async () => {
  await leave();
  jest.useRealTimers();
});

test('a page warmed long ago is warmed again', async () => {
  pages({items: films(0, 50), hasMore: true});
  await act(async () => void (await warmBrowse('movie')));
  await pass(61 * 60e3);
  pages({items: films(100, 50), hasMore: true});
  let first: unknown = null;
  await act(async () => void (first = (await warmBrowse('movie'))?.[0].title));
  expect(first).toBe('Film 100');
  await enter();
  expect([names()[0], b.shown.state, mockCatalog.mock.calls.length]).toEqual(['Film 100', 'ready', 2]); // (and the page opens with it)
});
