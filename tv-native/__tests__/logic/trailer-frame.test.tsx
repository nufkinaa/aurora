// The trailer's player (src/components/Trailer.tsx) and its window (Overlays.tsx): what the owner hears, and when.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockVideo: any = null;
let mockFresh: (v: unknown) => void;
const mockFailed = jest.fn();
jest.mock('react-native-video', () => ({
  __esModule: true,
  default: (p: unknown) => {
    mockVideo = p;
    return null;
  },
  SelectedTrackType: {DISABLED: 'disabled'},
  ViewType: {SURFACE: 1},
}));
jest.mock('../../src/trailers', () => ({
  prepareTrailer: async () => ({uri: 'file://a.mpd', type: 'mpd', source: 'youtube', kind: 'dash', quality: 1080, imdbId: 'tt1', ytId: 'videoAAAA'}),
  refreshTrailer: () => new Promise(r => (mockFresh = r)),
  trailerPlayFailed: (...a: unknown[]) => mockFailed(...a),
}));
jest.mock('../../src/usage', () => ({track: () => {}}));
let mockLine: number | null = null;
jest.mock('../../src/av', () => ({lastLineKbps: () => mockLine}));
// (what else the layer above the pages can hold)
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ActivityIndicator: 'ActivityIndicator', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
for (const m of ['Btn', 'Field', 'Line', 'RecommendSheet', 'TitleMenu', 'WrongSheet']) jest.doMock(`../../src/components/${m}`, () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Sheet', () => ({__esModule: true, default: () => null, Say: 'Say', Wrong: 'Wrong', sheetStyles: {}}));
jest.mock('../../src/components/UpdateSheet', () => ({}));
jest.mock('../../src/api', () => ({api: {}}));
jest.mock('../../src/clientContext', () => ({}));
jest.mock('../../src/focus', () => ({focusedBox: () => false, useKeyTrap: () => {}}));
jest.mock('../../src/party', () => ({}));
jest.mock('../../src/rootNav', () => ({}));
jest.mock('../../src/toast', () => ({showToast: () => {}, useToasts: () => []}));

import TrailerFrame, {TrailerHandle} from '../../src/components/Trailer';

const YT = {uri: 'file://a.mpd', type: 'mpd', source: 'youtube', kind: 'dash', quality: 1080, imdbId: 'tt1', ytId: 'videoAAAA'} as const;
const refused = {error: {errorCode: '22004', errorString: 'ExoPlaybackException: ERROR_CODE_IO_BAD_HTTP_STATUS'}};
let said: string[];
const open = async (p: object = {}) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<TrailerFrame trailer={YT} muted={false} onState={s => void said.push(s)} {...p} />)));
  return tree;
};
// what the player says when the picture begins to move, and when it has to stop for more of the film
const moves = (at = 1) =>
  act(async () => {
    mockVideo.onPlaybackStateChanged?.({isPlaying: true, isSeeking: false});
    mockVideo.onProgress({currentTime: at});
  });
const stalls = () =>
  act(async () => {
    mockVideo.onPlaybackStateChanged?.({isPlaying: false, isSeeking: false});
    mockVideo.onBuffer?.({isBuffering: true});
  });
beforeEach(() => {
  said = [];
  mockVideo = null;
  mockLine = null;
  mockFailed.mockClear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('it plays from the moment the player says so, not from the next look at where it stands', async () => {
  await open();
  await act(async () => mockVideo.onLoad());
  expect(said).toEqual(['ready']);
  await act(async () => mockVideo.onPlaybackStateChanged({isPlaying: true, isSeeking: false}));
  expect(said).toEqual(['ready', 'playing']);
});

test('the line gives out: it waits, and then goes on; the wait at its beginning is not one', async () => {
  await open();
  await stalls();
  expect(said).toEqual([]);
  await moves();
  await stalls();
  expect(said).toEqual(['playing', 'waiting']);
  await moves(2);
  expect(said).toEqual(['playing', 'waiting', 'playing']);
});

test('refused part-way: got again, and on from there; it waits meanwhile', async () => {
  await open();
  await moves(61.4);
  await act(async () => void mockVideo.onError(refused));
  expect(said).toEqual(['playing', 'waiting']);
  await act(async () => mockFresh({...YT, uri: 'file://b.mpd'}));
  expect(mockVideo.source).toMatchObject({uri: 'file://b.mpd', startPosition: 61400});
  expect(mockFailed).not.toHaveBeenCalled();
});

test("Home's does not stand still for that: it is over at once", async () => {
  const handle: {current: TrailerHandle | null} = {current: null};
  await open({hero: true, muted: true, handle});
  expect(mockVideo.paused).toBe(true);
  await act(async () => handle.current!.cmd('play'));
  expect(mockVideo.paused).toBe(false);
  await moves();
  await act(async () => void mockVideo.onError(refused));
  expect(said).toEqual(['playing', 'error']);
  expect(mockFailed).toHaveBeenCalledWith(YT, expect.stringContaining('BAD_HTTP_STATUS'), true);
});

test('the first picture is as sharp as the line was when a film last played, and never more than a trailer has', async () => {
  const guess = async (kbps: number | null) => {
    mockLine = kbps;
    await open();
    return mockVideo.source.bufferConfig.initialBitrate;
  };
  expect(await guess(null)).toBe(5_000_000);
  expect(await guess(2500)).toBe(2_500_000);
  expect(await guess(3_000_000)).toBe(13_000_000); // (more than the player can count to)
});

const window = async () => {
  const Overlays = require('../../src/components/Overlays').default;
  const {closeOverlay, openTrailer} = require('../../src/overlay');
  closeOverlay();
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Overlays />)));
  await act(async () => openTrailer(['videoAAAA'], 'The Film', {imdbId: 'tt1'}));
  return {tree, turns: () => tree.root.findAll(n => (n.type as unknown) === 'ActivityIndicator').length > 0};
};
test('over the whole screen: something turns whenever the picture stands still', async () => {
  const {tree, turns} = await window();
  expect(turns()).toBe(true);
  await moves();
  expect(turns()).toBe(false);
  await stalls();
  expect(turns()).toBe(true);
  await moves(2);
  expect(turns()).toBe(false);
  await act(async () => tree.unmount());
});

test('…and while YouTube is asked for another address part-way', async () => {
  const {tree, turns} = await window();
  await moves();
  expect(turns()).toBe(false);
  await act(async () => void mockVideo.onError(refused));
  expect(turns()).toBe(true);
  await act(async () => tree.unmount());
});
