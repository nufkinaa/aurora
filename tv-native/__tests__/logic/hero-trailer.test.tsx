// A title that is only suggested plays its trailer on Home: after a rest, without sound, once.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockLite = false;
let mockCalm = false;
let mockWants: boolean | undefined = true;
const mockAsked: string[] = [];
let mockFound: any = {uri: 'u', source: 'apple'};
jest.mock('react-native', () => ({
  AccessibilityInfo: {isReduceMotionEnabled: async () => mockCalm},
  AppState: {currentState: 'active'},
  StyleSheet: {create: (x: unknown) => x},
}));
jest.mock('../../src/components/Trailer', () => ({__esModule: true, default: () => null}));
let mockMeasured = true;
const mockCounted: boolean[] = [];
jest.mock('../../src/perfTier', () => ({countFrames: (on: boolean) => void mockCounted.push(on), isLite: () => mockLite, measured: () => mockMeasured, readsAloud: async () => false}));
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
  mockAsked.length = mockCounted.length = 0;
  mockFound = {uri: 'u', source: 'apple'};
  mockLite = mockCalm = false;
  mockWants = mockMeasured = true;
});
afterEach(() => jest.useRealTimers());

test('the box is still being judged by how smooth a still Home is: the film waits for that', async () => {
  mockMeasured = false;
  await open();
  await wait(8000);
  expect(f.get()).toBeNull();
  mockMeasured = true;
  await wait(500);
  f.said('ready');
  await wait(500);
  expect(cmds).toEqual(['play']);
});

test('five seconds of rest, then it plays without sound; at its end the picture is back, and it does not come twice', async () => {
  await open();
  await plays();
  await wait(60_000);
  expect(f.get()?.on).toBe(true);
  // (the light's own frames say nothing of how Home moves)
  expect(mockCounted).toEqual([false]);
  f.said('ended');
  expect(mockCounted).toEqual([false, true]);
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

test('the light on the horizon goes along by itself: it is told at the start, every two seconds, when the film stands still, and when it is elsewhere', async () => {
  const words: unknown[][] = [];
  f.light = (...w) => void words.push(w);
  await open();
  f.placed(0, 120, true);
  await plays();
  const at = Date.now();
  /** The player's word, twice a second; `lost`: seconds it has stood still. */
  const runs = async (s: number, lost = 0) => {
    for (let i = 0; i < s * 2; i++) {
      f.placed(0.4 + (Date.now() - at) / 1000 - lost, 120, true);
      await wait(500);
    }
  };
  await runs(1);
  expect(words).toEqual([[1, 400, 120_000, true]]);
  await runs(39);
  expect(words.length).toBe(20);
  words.length = 0;
  f.placed(40.4, 120, false); // (it waits for the line)
  await wait(500);
  expect(words).toEqual([[1, 40_400, 120_000, false]]);
  await runs(1, 0.5);
  expect(words.slice(1)).toEqual([[1, 40_400, 120_000, true]]);
  await runs(0.5, 1.5);
  expect(words[2]).toEqual([1, 40_400, 120_000, true]);
  words.length = 0;
  f.said('ended');
  f.placed(120, 120, true);
  expect(words).toEqual([]);
  // another title: another film, told of at once
  await wait(600);
  item = film(++seq);
  cmds = [];
  await plays();
  f.placed(0.4, 90, true);
  f.placed(0.4, 0, true);
  expect(words).toEqual([[2, 400, 90_000, true]]);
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
