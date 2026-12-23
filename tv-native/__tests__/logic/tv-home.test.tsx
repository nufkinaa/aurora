// The TV's Home is made hidden while the server is asked (AppRoot.tsx): it has to be whole then, its title
// included. (It once came up with the shelves alone: the title was only set after the first drawing.)
import React, {Activity} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockWords: string[] = [];
const mockWarmed: unknown[] = [];
let mockFocus: (on: boolean, own?: boolean) => void = () => {};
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
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/States', () => ({Empty: () => null, ErrorState: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/components/HomeHero', () => {
  const R = jest.requireActual('react');
  let shown: {title: string} | null = null;
  const subs = new Set<() => void>();
  const lead = {get: () => shown, set: (i: typeof shown) => ((shown = i), subs.forEach(f => f())), aim: () => {}, subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f))};
  const HeroWords = (p: {onFocus: typeof mockFocus}) => {
    mockFocus = p.onFocus;
    const item = R.useSyncExternalStore(lead.subscribe, lead.get);
    mockWords.push(item ? item.title : 'nothing');
    return null;
  };
  return {makeLead: () => lead, HeroArt: () => null, HeroWords};
});
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, pressMovedFocus: () => false, railOpen: () => false, requestRailOpen: () => {}, useFocusFallback: () => {}, useIsLive: () => true, useTVKeys: () => {}, focusJustMoved: () => false}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: (i: unknown) => mockWarmed.push(i), warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({measureOnce: () => {}}));
jest.mock('../../src/turns', () => ({nextOf: () => undefined, picksOf: () => [], stays: () => null, useTurns: () => ({stop: () => {}, meant: (i: object) => i})}));

import Home from '../../src/screens/Home';

test('a Home nobody sees yet already has the title of its first screen', async () => {
  const nav = {push: () => {}, addListener: () => () => {}} as never;
  await act(async () => void TestRenderer.create(<Activity mode="hidden"><Home navigation={nav} route={{} as never} /></Activity>));
  expect(mockWords[0]).toBe('Arrival');

  // Focus on its Play: what the press needs is read, as for a card. Not for a button about something else.
  mockFocus(true, true);
  expect(mockWarmed).toEqual([]);
  mockFocus(true);
  expect(mockWarmed).toEqual([mockItem]);
});
