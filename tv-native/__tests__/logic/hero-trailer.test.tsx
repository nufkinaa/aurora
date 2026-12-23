// A title that is only suggested plays its trailer on Home: after a rest, without sound, once.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockLite = false;
let mockCalm = false;
let mockSlow = 0;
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
let mockMeasured = true;
const mockCounted: boolean[] = [];
jest.mock('../../src/perfTier', () => ({countFrames: (on: boolean) => void mockCounted.push(on), isLite: () => mockLite, measured: () => mockMeasured, readsAloud: async () => false}));
jest.mock('../../src/personSync', () => ({personNow: () => ({homeTrailers: mockWants})}));
jest.mock('../../src/theme', () => ({__esModule: true, default: {motion: {horizon: 420}}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/trailers', () => ({
  prepareTrailer: async (o: {imdbId: string}) => {
    mockAsked.push(o.imdbId);
    if (mockSlow) await new Promise<void>(r => setTimeout(r, mockSlow));
    return mockFound;
  },
}));

import {AppState} from 'react-native';
import {makeFilm, useQuietTrailer} from '../../src/components/HeroTrailer';
import {_settleInternals} from '../../src/settle';
const comesBack = (AppState.addEventListener as jest.Mock).mock.calls[0]?.[1] || (() => {}); // (from standby)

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
  _settleInternals.reset(); // (a timer of the test before is gone with it)
  f = makeFilm();
  cmds = [];
  f.handle.current = {cmd: c => void cmds.push(c)};
  item = film(++seq);
  there = true;
  gone = 0;
  mockAway.clear();
  mockAsked.length = mockCounted.length = 0;
  mockFound = {uri: 'u', source: 'apple'};
  mockLite = mockCalm = false;
  mockWants = mockMeasured = true;
  mockSlow = 0;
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

test('another title stands there by now: the film was not of that one', async () => {
  await open();
  await plays();
  item = film(++seq);
  await wait(250);
  expect(f.get()?.on).toBe(false);
  expect(gone).toBe(1);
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

test('nothing was found while the TV was only waking up: it comes when the title comes round again', async () => {
  const one = item;
  mockFound = null; // (the server is not to be reached yet)
  await open();
  await wait(20_000);
  expect(mockAsked).toEqual([one.imdbId]);
  item = film(++seq); // the page turned, and back
  await wait(500);
  item = one;
  mockFound = {uri: 'u', source: 'apple'};
  cmds = [];
  await wait(250);
  await plays();
  expect(mockAsked).toEqual([one.imdbId, one.imdbId]);
});

test('a TV that takes long to find it: too late for this rest, and there for the next', async () => {
  const one = item;
  mockSlow = 18_000;
  await open();
  await wait(40_000);
  expect(f.get()).toBeNull();
  mockSlow = 0; // (it lies ready: trailers.ts)
  item = null; // down to the shelves, and back
  await wait(500);
  item = one;
  cmds = [];
  await wait(250);
  await plays();
});

test('found only just before the time is up: that says nothing about the line', async () => {
  await open();
  for (let i = 0; i < 2; i++) {
    mockSlow = 11_500;
    await wait(13_750);
    expect(f.get()).toMatchObject({on: false}); // it begins to be fetched
    await wait(1000);
    expect(f.get()).toBeNull();
    if (!i) item = film(++seq);
    await wait(250);
  }
  mockSlow = 0;
  const one = item;
  item = null;
  await wait(500);
  item = one;
  cmds = [];
  await wait(250);
  await plays();
});

test('it could not be fetched: nothing more in this rest, and the title has its trailer the next time', async () => {
  const one = item;
  await open();
  await wait(3500);
  f.said('error');
  expect(f.get()).toBeNull();
  await wait(30_000);
  expect(f.get()).toBeNull();
  expect(mockAsked).toEqual([one.imdbId]);
  item = null;
  await wait(500);
  item = one;
  cmds = [];
  await wait(250);
  await plays();
  // and part-way it has been seen
  f.said('error');
  await wait(600);
  item = null;
  await wait(500);
  item = one;
  await wait(9000);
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
  // the TV was off for the night, and Home still stood there
  comesBack('active');
  cmds = [];
  await wait(250);
  await plays();
});

test('it stands still: the picture is back, but not for a short wait, and later for somebody who listens', async () => {
  await open();
  await plays();
  f.said('waiting');
  await wait(2000);
  f.said('playing');
  await wait(5000);
  expect(f.get()?.on).toBe(true);
  // (to turn the sound on makes it wait for the sound)
  f.set({...f.get()!, muted: false});
  f.said('waiting');
  await wait(5000);
  expect(f.get()?.on).toBe(true);
  f.said('playing');
  f.set({...f.get()!, muted: true});
  f.said('waiting');
  await wait(2750);
  expect(f.get()?.on).toBe(false);
  await wait(600);
  expect(f.get()).toBeNull();
});

test('the button that turns the sound on had the focus and went with the film: the next one leaves the focus where it is', async () => {
  await open();
  await plays();
  f.onButton = true; // (the view that goes says nothing of the focus it loses)
  f.said('ended');
  expect(gone).toBe(1);
  expect(f.onButton).toBe(false);
});

test('a line too thin for them is found out though the page turns first, and then no more is fetched', async () => {
  await open();
  for (let i = 0; i < 2; i++) {
    await wait(10_000); // the first of it does not come
    expect(f.get()).toMatchObject({on: false});
    item = film(++seq); // the page turned
    await wait(250);
    expect(f.get()).toBeNull();
  }
  mockAsked.length = 0;
  await wait(20_000);
  expect(mockAsked).toEqual([]);
  expect(f.get()).toBeNull();
  // the evening after
  comesBack('background');
  comesBack('active');
  cmds = [];
  await wait(250);
  await plays();
});
