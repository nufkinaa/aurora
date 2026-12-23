// What Home says while it has no shelves: that it waits, that the server cannot be reached, or that there is nothing.
// And what it says of a party that is no more.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockHome: {data: object | null; error: string};
const mockLead = {get: () => null, set: () => {}, aim: () => {}, subscribe: () => () => {}};
const mockNone = () => {};
jest.mock('react-native', () => ({...jest.requireActual('react-native'), ActivityIndicator: 'ActivityIndicator', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => ({useHome: () => ({...mockHome, retry: () => {}, remove: () => {}, viewMoved: () => {}})}));
jest.mock('../../src/components/Column', () => ({__esModule: true, default: 'Column'}));
jest.mock('../../src/components/Row', () => ({__esModule: true, default: () => null, shelfGeom: () => ({})}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: 'Btn'}));
jest.mock('../../src/components/States', () => ({Empty: 'Empty', ErrorState: 'ErrorState'}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/components/HomeHero', () => ({GAP: 4, makeLead: () => mockLead, HeroArt: () => null, HeroWords: 'HeroWords', Going: () => null}));
jest.mock('../../src/useSuggestion', () => ({useSuggestion: () => ({lead: mockLead, start: mockNone, stop: mockNone, meant: (i: object) => i, plays: mockNone, another: mockNone, others: () => false, dismiss: mockNone})}), {virtual: true});
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, pressMovedFocus: () => false, railOpen: () => false, requestRailOpen: () => {}, useFocusFallback: () => {}, useIsLive: () => true, useTVKeys: () => {}, focusJustMoved: () => false}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
let mockRoute: object | null = null;
const mockSaid = jest.fn();
jest.mock('../../src/party', () => ({resolvePartyRoute: async () => mockRoute}));
jest.mock('../../src/toast', () => ({showToast: (s: string) => mockSaid(s)}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({measureOnce: () => {}, isLowRam: () => false, isLite: () => false, readsAloud: async () => false}));

import Home from '../../src/screens/Home';

const nav = {push: () => {}, addListener: () => () => {}, isFocused: () => true} as never;
const page = () => <Home navigation={nav} route={{} as never} />;

test('the server could not be reached, then answered with nothing to show: that is what is said', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  const says = () => ['ActivityIndicator', 'ErrorState', 'Empty'].filter(what => tree.root.findAll(n => (n.type as unknown) === what).length);
  mockHome = {data: null, error: ''};
  await act(async () => void (tree = TestRenderer.create(page())));
  expect(says()).toEqual(['ActivityIndicator']);
  mockHome = {data: null, error: 'no answer'};
  await act(async () => tree.update(page()));
  expect(says()).toEqual(['ErrorState']);
  mockHome = {data: {hero: [], rows: []}, error: 'no answer'};
  await act(async () => tree.update(page()));
  expect(says()).toEqual(['Empty']);
  await act(async () => tree.unmount());
});

test('"Join" on a party that has ended says so; one that goes on opens', async () => {
  mockHome = {data: {hero: [], rows: [{id: 'popular', title: 'Popular', items: [{id: 'm1', type: 'movie', title: 'A film', cover: '/img/m1'}]}]}, error: ''};
  const push = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Home navigation={{push, addListener: () => () => {}, isFocused: () => true} as never} route={{} as never} />)));
  const join = () => act(async () => tree.root.find(n => (n.type as unknown) === 'HeroWords').props.onJoin({code: 'ABCD', title: 'A film', host: 'Dana'}));
  await join();
  expect(mockSaid.mock.calls).toEqual([['That watch party has ended']]);
  expect(push).not.toHaveBeenCalled();
  mockRoute = {id: 'm1', title: 'A film'};
  await join();
  expect(push).toHaveBeenCalledWith('Player', {id: 'm1', title: 'A film', party: 'ABCD'});
  expect(mockSaid).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
