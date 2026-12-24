// Home's shelves over a new answer: which one has the focus is known by the shelf, not by its number.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
const mk = (ids: string) => ids.split(' ').map(id => ({id, title: id, type: 'movie'}) as HeroItem);
const shelf = (id: string, ids: string, live?: boolean) => ({id, title: id, items: mk(ids), live});
const mockHome = {rows: [] as object[], look: null as null | {current: () => {focus?: {rowId: string} | null}}};
jest.mock('react-native', () => ({...jest.requireActual('react-native'), BackHandler: {addEventListener: () => ({remove: () => {}})}}));
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => ({
  useHome: (_p: string, _l: boolean, look: never) => {
    mockHome.look = look;
    const R = jest.requireActual('react');
    return {data: R.useMemo(() => ({hero: [], rows: mockHome.rows}), [mockHome.rows]), error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}};
  },
}));
jest.mock('../../src/components/Column', () => mockHost('Column'));
jest.mock('../../src/components/NavRail', () => ({...mockHost('NavRail'), askWhoElse: () => {}}));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/States', () => ({Empty: () => null, ErrorState: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/components/HomeHero', () => ({GAP: 4, Going: () => null, HeroArt: () => null, HeroWords: () => null}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, pressMovedFocus: () => false, railOpen: () => false, useUnderPanel: () => false, requestRailOpen: () => {}, useFocusFallback: () => {}, useIsLive: () => true, useTVKeys: () => {}}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({glance: () => () => {}, measureOnce: () => () => {}, isLowRam: () => false, isLite: () => false}));
jest.mock('../../src/useSuggestion', () => ({useSuggestion: () => ({lead: {get: () => null, set: () => {}, aim: () => {}, subscribe: () => () => {}}, start: () => {}, stop: () => {}, plays: () => {}, another: () => {}, others: () => false, dismiss: () => {}, undo: null})}));
const mockCard = {focus: {} as Record<string, () => void>, at: {} as Record<string, number>};
jest.mock('../../src/components/Card', () => ({
  __esModule: true,
  default: (p: {item: HeroItem; index: number; onFocus: (item: HeroItem, index: number) => void}) => {
    mockCard.focus[p.item.id!] = () => p.onFocus(p.item, p.index);
    mockCard.at[p.item.id!] = p.index;
    return null;
  },
  CARD_W: 124,
  CARD_H: 186,
  FRAME_W: 224,
  FRAME_H: 140,
}));

import Home from '../../src/screens/Home';

let tree!: TestRenderer.ReactTestRenderer;
const nav = {push: () => {}, addListener: () => () => {}} as never;
const show = (rows: object[]) =>
  act(async () => {
    mockHome.rows = rows;
    if (tree) tree.update(<Home navigation={nav} route={{} as never} />);
    else tree = TestRenderer.create(<Home navigation={nav} route={{} as never} />);
  });
const go = (id: string) => act(async () => mockCard.focus[id]());
beforeAll(() => {
  (globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = (fn: () => void) => (fn(), 0);
  (globalThis as {cancelAnimationFrame?: unknown}).cancelAnimationFrame = () => {};
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => act(() => tree.unmount()));

// Continue Watching holds one film, and it is played to its end from the page of a title further down.
test('Continue Watching above it goes: the shelf in focus is still the one in focus', async () => {
  await show([shelf('continue', 'x', true), shelf('a', 'a0 a1 a2 a3'), shelf('b', 'b0 b1 b2 b3'), shelf('c', 'c0 c1 c2 c3')]);
  await go('c0');
  await go('c1');
  await go('b0');
  await go('b1');
  await go('b2');
  // (a whole new answer: b2 is first now, and c1 is gone from the shelf below, which gets b's old number)
  await show([shelf('a', 'a0 a1 a2 a3'), shelf('b', 'b2 b0 b1 b3'), shelf('c', 'c0 c2 c3')]);
  expect(mockCard.at.b2).toBe(2); // the title focus is on stays where it is
  expect(mockHome.look!.current().focus!.rowId).toBe('b');
});
