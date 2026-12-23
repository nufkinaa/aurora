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

