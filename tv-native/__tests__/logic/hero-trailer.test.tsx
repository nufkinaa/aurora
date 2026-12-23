// A title that is only suggested plays its trailer on Home: after a rest, without sound, once.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockLite = false;
let mockCalm = false;
let mockWants: boolean | undefined = true;
const mockAsked: string[] = [];
const mockAway = new Set<(s: string) => void>();
let mockFound: any = {uri: 'u', source: 'apple'};
jest.mock('react-native', () => ({
  AccessibilityInfo: {isReduceMotionEnabled: async () => mockCalm},
  AppState: {
    currentState: 'active',
    // (one put on as the file is read comes before there is a list)
    addEventListener: jest.fn((_: string, fn: (s: string) => void) => {
      mockAway?.add(fn);
      return {remove: () => void mockAway.delete(fn)};
    }),
  },
  StyleSheet: {create: (x: unknown) => x},
}));
jest.mock('../../src/components/Trailer', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/perfTier', () => ({isLite: () => mockLite, readsAloud: async () => false}));
jest.mock('../../src/personSync', () => ({personNow: () => ({homeTrailers: mockWants})}));
jest.mock('../../src/theme', () => ({__esModule: true, default: {motion: {horizon: 420}}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/trailers', () => ({
  prepareTrailer: async (o: {imdbId: string}) => {
    mockAsked.push(o.imdbId);
    return mockFound;
  },
}));

import {makeFilm, useQuietTrailer} from '../../src/components/HeroTrailer';

const film = (n: number) => ({id: `x${n}`, imdbId: `tt${n}`, title: `Film ${n}`, type: 'movie'}) as any;
let seq = 0;
let item: any;
let there: boolean;
let gone: number;
let f: ReturnType<typeof makeFilm>;
let cmds: string[];
const Page = ({live = true}: {live?: boolean}) => {
  useQuietTrailer(f, {live, may: () => item, there: () => there, gone: () => void gone++});
  return null;
};
const wait = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
const open = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<Page />);
  });
  return tree;
};
/** The frame has its first pictures; when it is told to, it plays. */
const plays = async () => {
  await wait(3500);
  expect(f.get()).toMatchObject({on: false, muted: true});
  f.said('ready');
  await wait(1250);
  expect(cmds).toEqual([]);
  await wait(500);
  expect(cmds).toEqual(['play']);
  f.said('playing');
  expect(f.get()).toMatchObject({on: true, muted: true});
};

beforeEach(() => {
  jest.useFakeTimers();
  f = makeFilm();
  cmds = [];
  f.handle.current = {cmd: c => void cmds.push(c)};
  item = film(++seq);
  there = true;
  gone = 0;
  mockAway.clear();
  mockAsked.length = 0;
  mockFound = {uri: 'u', source: 'apple'};
  mockLite = mockCalm = false;
  mockWants = true;
});
afterEach(() => jest.useRealTimers());

test('five seconds of rest, then it plays without sound; at its end the picture is back, and it does not come twice', async () => {
  await open();
  await plays();
  await wait(60_000);
  expect(f.get()?.on).toBe(true);
  f.said('ended');
  expect(gone).toBe(1);
  expect(f.get()?.on).toBe(false);
  f.said('playing'); // (its last word, while the picture comes back)
  expect(f.get()?.on).toBe(false);
  await wait(600);
  expect(f.get()).toBeNull();
  await wait(30_000);
  expect(f.get()).toBeNull();
  expect(mockAsked).toEqual([item.imdbId]);
});

test('down to the shelves: the picture is back', async () => {
  await open();
  await plays();
  there = false;
  await wait(250);
  expect(f.get()?.on).toBe(false);
  await wait(600);
  expect(f.get()).toBeNull();
});

test('leaving Home ends it at once', async () => {
  const tree = await open();
  await plays();
  await act(async () => tree.update(<Page live={false} />));
  expect(f.get()).toBeNull();
  expect(cmds).toEqual(['play', 'stop']);
});

test('Aurora is put away (its timers stand still then): the trailer is over, and back again it rests first', async () => {
  const tree = await open();
  await plays();
  await act(async () => mockAway.forEach(fn => fn('background')));
  expect(f.get()).toBeNull();
  expect(cmds).toEqual(['play', 'stop']);
  // one that was only being held ready
  item = film(++seq);
  await wait(4500);
  f.said('ready');
  await act(async () => mockAway.forEach(fn => fn('background')));
  expect(f.get()).toBeNull();
  cmds = [];
  await wait(3000);
  expect(f.get()).toBeNull();
  expect(cmds).toEqual([]);
  await act(async () => tree.unmount());
  expect(mockAway.size).toBe(0);
});

test('nothing for a title that is not a suggestion, one that turned before its time, or one with no trailer', async () => {
  const one = item;
  item = null;
  await open();
  await wait(20_000);
  expect(mockAsked).toEqual([]);
  item = one;
  await wait(1000);
  item = film(++seq); // the page turned
  await wait(1000);
  expect(mockAsked).toEqual([]);
  mockFound = null;
  await wait(20_000);
  expect(mockAsked).toEqual([item.imdbId]);
  expect(f.get()).toBeNull();
});

test('not on a weak box, not when it is switched off, not for who asked for stillness', async () => {
  mockLite = true;
  await open();
  await wait(9000);
  mockLite = false;
  mockWants = false;
  await wait(9000);
  expect(mockAsked).toEqual([]);
  mockWants = true;
  mockCalm = true;
  f = makeFilm();
  await open();
  mockAsked.length = 0;
  item = null; // (the first page is quiet, the second would ask)
  await wait(9000);
  expect(mockAsked).toEqual([]);
});

test('nobody is there: four in a row and no more', async () => {
  await open();
  for (let i = 0; i < 4; i++) {
    cmds = [];
    await plays();
    f.said('ended');
    await wait(600);
    item = film(++seq);
  }
  await wait(20_000);
  expect(mockAsked.length).toBe(4);
});
