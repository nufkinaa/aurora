// Whether a TV is too slow for Home's trailers is judged by Home's own frames, and by nothing after it: a film
// opened in those seconds puts the TV at 24 pictures a second, and trailers were gone until the next start.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockLive = {on: true};
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), BackHandler: {addEventListener: () => ({remove: () => {}})}}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, null, p.children as never)};
}
const mockItem = {id: 'm1', type: 'movie', title: 'Arrival', progress: {position: 600, duration: 1200}};
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => ({useHome: () => ({data: {hero: [], rows: [{id: 'continue', title: 'Continue Watching', items: [mockItem]}]}, error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}})}));
jest.mock('../../src/components/Column', () => mockHost('Column'));
jest.mock('../../src/components/Row', () => ({...mockHost('Row'), shelfGeom: () => ({})}));
jest.mock('../../src/components/NavRail', () => ({...mockHost('NavRail'), askWhoElse: () => {}}));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/States', () => ({Empty: () => null, ErrorState: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/components/HomeHero', () => ({GAP: 4, Going: () => null, HeroArt: () => null, HeroWords: () => null}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, pressMovedFocus: () => false, railOpen: () => false, useUnderPanel: () => false, requestRailOpen: () => {}, useFocusFallback: () => {}, useIsLive: () => mockLive.on, useTVKeys: () => {}, focusJustMoved: () => false}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useSuggestion', () => ({useSuggestion: () => ({lead: {get: () => null, set: () => {}, aim: () => {}, subscribe: () => () => {}}, start: () => {}, stop: () => {}, plays: () => {}, another: () => {}, others: () => false, dismiss: () => {}, undo: null})}));

import Home from '../../src/screens/Home';

import {isLite} from '../../src/perfTier';

let frames: ((t: number) => void)[] = [];
let now = 0;
const draw = (n: number, ms: number) => {
  for (let i = 0; i < n; i++) {
    now += ms;
    const due = frames;
    frames = [];
    for (const f of due) f(now);
  }
};
beforeAll(() => {
  jest.useFakeTimers();
  (globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = (fn: (t: number) => void) => frames.push(fn);
});
afterAll(() => {
  jest.useRealTimers();
});

test('a film opened while Home is timed says nothing about the TV; Home itself does', async () => {
  const home = () => <Home navigation={{push: () => {}, addListener: () => () => {}} as never} route={{} as never} />;
  const look = async (on: boolean) => {
    mockLive.on = on;
    await act(async () => r.update(home()));
    await act(async () => void jest.advanceTimersByTime(5000));
  };
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(home())));
  await act(async () => void jest.advanceTimersByTime(5000));
  await act(async () => draw(40, 16.7));
  await look(false); // Play: the film, and with it the TV's 24 pictures a second
  await act(async () => draw(150, 41.7));
  expect(isLite()).toBe(false);

  await look(true); // Back
  await act(async () => draw(151, 45)); // and this one is slow at Home
  expect(isLite()).toBe(true);
  act(() => r.unmount());
});
