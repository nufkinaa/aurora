// While a trailer runs in Home's large picture, the horizon under it is lit as far as the trailer has come: what
// the native picture is told, by the real frame and film. (Where the light then is: FilmLightTest.kt.)
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockVideo: any = null;
const mockWords: unknown[][] = [];
jest.mock('react-native-video', () => ({
  __esModule: true,
  default: (p: object) => ((mockVideo = p), null),
  SelectedTrackType: {DISABLED: 'disabled'},
  ViewType: {SURFACE: 1},
}));
jest.mock('../../src/specs/AuroraHeroArtNativeComponent', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ref, ...p}: any) => {
      R.useLayoutEffect(() => {
        ref.current = 'the picture';
        return () => void (ref.current = null);
      }, [ref]);
      return R.createElement('Art', p, p.children);
    },
    Commands: {film: (...a: unknown[]) => void mockWords.push(a)},
  };
});
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/trailers', () => ({trailerPlayFailed: () => {}, refreshTrailer: async () => null}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));

import {HeroArt} from '../../src/components/HomeHero';
import {makeFilm} from '../../src/components/HeroTrailer';
import {makeLead} from '../../src/lead';

const title = (id: string) => ({id, imdbId: `tt-${id}`, type: 'movie', title: id, source: 'downloaded'}) as never;

test('told by the player itself: where it is, how long it is, and when it waits; the picture knows when it is over', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const lead = makeLead();
  lead.put(title('one'));
  lead.tell();
  const film = makeFilm();
  film.said = s => s === 'playing' && film.set({...film.get()!, on: true});
  let drawn = 0;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <React.Profiler id="p" onRender={() => void drawn++}>
        <HeroArt lead={lead} link="l" film={film} heroH={400} />
      </React.Profiler>,
    );
  });
  const art = () => tree.root.findByType('Art' as never).props;
  await act(async () => film.set({trailer: {uri: 'u', source: 'apple'} as never, key: 'tt-one', on: false, muted: true}));
  // it is fetched, and stands ready
  await act(async () => {
    mockVideo.onBuffer({isBuffering: true});
    mockVideo.onProgress({currentTime: 0, playableDuration: 8, seekableDuration: 130});
    mockVideo.onBuffer({isBuffering: false});
  });
  expect(art().moving).toBe(false);
  expect(mockWords).toEqual([]);
  // its first pictures
  await act(async () => mockVideo.onPlaybackStateChanged({isPlaying: true}));
  await act(async () => mockVideo.onProgress({currentTime: 0.45, playableDuration: 9, seekableDuration: 130}));
  expect(art().moving).toBe(true);
  expect(mockWords).toEqual([['the picture', 1, 450, 130_000, true]]);
  const before = drawn;
  await act(async () => mockVideo.onBuffer({isBuffering: true}));
  await act(async () => mockVideo.onProgress({currentTime: 0.5, playableDuration: 9.5, seekableDuration: 130}));
  await act(async () => mockVideo.onBuffer({isBuffering: false}));
  await act(async () => mockVideo.onProgress({currentTime: 12, playableDuration: 30, seekableDuration: 130}));
  expect(mockWords.slice(1).map(w => w.slice(2))).toEqual([
    [450, 130_000, false],
    [500, 130_000, true],
    [12_000, 130_000, true],
  ]);
  expect(drawn).toBe(before); // (no render for any of it)
  // over: the picture is told in the same moment as before, and hears no more of the film
  await act(async () => film.set({...film.get()!, on: false}));
  expect(art().moving).toBe(false);
  await act(async () => mockVideo.onProgress({currentTime: 13, playableDuration: 30, seekableDuration: 130}));
  expect(mockWords.length).toBe(4);
});
