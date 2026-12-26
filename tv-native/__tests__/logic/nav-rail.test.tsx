// The menu at the left, with the real focus bookkeeping and the real buttons: where the focus is after it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Key = {eventType: string; eventKeyAction: number};
const mockKeys = new Set<(e: Key) => void>();
const mockBack: (() => boolean)[] = [];
const mockAsked: string[] = []; // what was asked to take the focus, in order
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    BackHandler: {addEventListener: (_: string, fn: () => boolean) => (mockBack.push(fn), {remove: () => void mockBack.splice(mockBack.indexOf(fn), 1)})},
    useTVEventHandler: (fn: (e: Key) => void) => R.useEffect(() => (mockKeys.add(fn), () => void mockKeys.delete(fn)), [fn]),
  };
});
jest.mock('@react-navigation/native', () => {
  const R = jest.requireActual('react');
  const NavigationContext = R.createContext(null);
  return {NavigationContext, useNavigation: () => R.useContext(NavigationContext)};
});
// (one stub for every native view: a button has a label, the menu a `part`)
jest.mock('../../src/specs/AuroraFocusableNativeComponent', () => ({__esModule: true, default: 'AuroraNative', Commands: {requestTVFocus: (host: {label: string}) => mockAsked.push(host.label)}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/api', () => ({api: {profiles: () => Promise.resolve([{id: 'p1', name: 'Dana'}])}, getAuthMode: () => 'open'}));
jest.mock('../../src/storage', () => ({loadNewSeen: () => Promise.resolve(null), saveNewSeen: () => {}}));
jest.mock('../../src/update', () => ({APP_VERSION: '0.0.0'}));
jest.mock('../../src/overlay', () => ({openActions: () => {}}));
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
jest.mock('../../src/pageAhead', () => ({dropPageAhead: () => {}, pageAhead: () => {}}));
jest.mock('../../src/prefetch', () => ({leaveSections: () => {}, warmSection: () => {}, pressSection: () => mockAsked.push('page')}));
jest.mock('../../src/wrappedSeason', () => ({useWrappedShortcut: () => false, WRAPPED_LABEL: 'Wrapped'}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Face', () => ({__esModule: true, default: () => null}));

import {NavigationContext} from '@react-navigation/native';
import Focusable from '../../src/components/Focusable';
import NavRail, {itemsOf} from '../../src/components/NavRail';
import {closeRail, useFocusFallback} from '../../src/focus';
import {onlyFromTheTop} from '../../src/navLock';

const Ctx = NavigationContext as unknown as React.Context<unknown>;
let tree: TestRenderer.ReactTestRenderer;
const button = (label: string) => tree.root.findAll(n => (n.type as unknown) === 'AuroraNative' && n.props.accessibilityLabel === label)[0];
const strip = () => tree.root.findAll(n => (n.type as unknown) === 'AuroraNative' && n.props.part === 'strip')[0].props;
const focus = (label: string) => act(() => button(label).props.onFocusChange({nativeEvent: {focused: true, edgeLeft: !!button(label).props.edgeLeft, edgeRight: !!button(label).props.edgeRight}}));
const ok = (label: string) => act(() => button(label).props.onPress());
const key = (eventType: string, eventKeyAction = 1) => {
  const e = {eventType, eventKeyAction};
  act(() => [...mockKeys].forEach(fn => fn(e)));
};
const later = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const slidOut = () => act(() => strip().onSlideEnd({nativeEvent: {open: false}}));

function Page() {
  const first = React.useRef(null);
  useFocusFallback(first);
  return (
    <>
      <Focusable ref={first} accessibilityLabel="Play" edgeLeft />
      <Focusable accessibilityLabel="Arrival" edgeLeft />
      <NavRail active="movies" />
    </>
  );
}
let clock = 1e12;
let nav: {on: boolean; went: string[]; hear: Record<string, Set<() => void>>};
beforeEach(async () => {
  jest.useFakeTimers({now: (clock += 60_000)}); // (each test well after the last one's press)
  mockAsked.length = 0;
  nav = {on: true, went: [], hear: {focus: new Set(), blur: new Set()}};
  const navigation = {
    isFocused: () => nav.on,
    addListener: (what: string, fn: () => void) => (nav.hear[what].add(fn), () => void nav.hear[what].delete(fn)),
    getState: () => ({index: 0, routes: [{name: 'Browse', params: {kind: 'movie'}}]}),
    popToTop: () => {},
    push: (name: string) => nav.went.push(name),
  };
  await act(async () => {
    tree = TestRenderer.create(<Ctx.Provider value={navigation}><Page /></Ctx.Provider>, {createNodeMock: e => ({label: (e.props as {accessibilityLabel?: string}).accessibilityLabel})});
  });
  focus('Play');
  later(1000);
  focus('Arrival');
  later(1000);
});
afterEach(() => {
  act(() => tree.unmount());
  later(500);
  jest.useRealTimers();
});
const open = () => {
  key('left');
  expect(strip().open).toBe(true);
  focus('Movies');
  later(1000);
};

test('OK on the section one is in shuts the menu and gives the focus back', () => {
  open();
  ok('Movies');
  expect(nav.went).toEqual([]);
  expect(mockAsked).toEqual(['Arrival']);
  slidOut();
  expect(strip().open).toBe(false);
});

test('OK goes down on a section: its page is made while the key is on its way up', () => {
  open();
  act(() => button('Movies').props.onDown());
  expect(mockAsked).toEqual(['page']);
  expect(nav.went).toEqual([]);
});

test('Choose together stands right under Help me choose and opens at one press; a child has none', () => {
  open();
  ok('Choose together');
  expect(nav.went).toEqual(['GroupPick']);
  const words = (season: boolean, kids: boolean) => itemsOf(season, kids).map(it => it.label);
  expect(words(false, false)).toEqual(['Home', 'Search', 'Movies', 'Shows', 'My List', 'Help me choose', 'Choose together', 'Settings', 'Profile']);
  expect(words(true, false).slice(6, 8)).toEqual(['Choose together', 'Wrapped']);
  expect(words(true, true)).not.toContain('Choose together');
});

test('so does one that comes too soon after another page was opened', () => {
  open();
  ok('Search');
  expect(nav.went).toEqual(['Search']); // (this page stays on the screen here: only the next press matters)
  mockAsked.length = 0;
  focus('Arrival');
  later(150);
  key('left');
  later(50);
  focus('Shows');
  ok('Shows');
  expect(nav.went).toEqual(['Search']);
  expect(mockAsked).toEqual(['Arrival']);
});

test('Back while it slides out is the page’s own', () => {
  open();
  expect(mockBack).toHaveLength(1);
  act(() => void mockBack[0]());
  expect(strip().closing).toBe(true);
  expect(mockBack).toHaveLength(0);
});

test('a page left through the menu has its focus where it was on the way back', () => {
  open();
  ok('Search');
  expect(nav.went).toEqual(['Search']);
  expect(mockAsked).toEqual(['Arrival']); // (at once: the system gives the focus back to what had it as the page went)
  nav.on = false;
  act(() => nav.hear.blur.forEach(fn => fn()));
  let search!: TestRenderer.ReactTestRenderer;
  act(() => void (search = TestRenderer.create(<Focusable accessibilityLabel="Field" />)));
  act(() => search.root.findByType('AuroraNative' as never).props.onFocusChange({nativeEvent: {focused: true, edgeLeft: false, edgeRight: false}}));
  mockAsked.length = 0;
  // Back: what had the focus on Search is gone, and the system says nothing
  nav.on = true;
  act(() => nav.hear.focus.forEach(fn => fn()));
  act(() => search.unmount());
  later(500);
  expect(mockAsked[0]).toBe('Arrival');
});

test('so has one that another page covers while the menu is open: the microphone key, a film sent from a phone', () => {
  open();
  nav.on = false;
  act(() => nav.hear.blur.forEach(fn => fn()));
  expect(strip().open).toBe(false);
  let search!: TestRenderer.ReactTestRenderer;
  act(() => void (search = TestRenderer.create(<Focusable accessibilityLabel="Field" />)));
  act(() => search.root.findByType('AuroraNative' as never).props.onFocusChange({nativeEvent: {focused: true, edgeLeft: false, edgeRight: false}}));
  nav.on = true;
  act(() => nav.hear.focus.forEach(fn => fn()));
  act(() => search.unmount());
  mockAsked.length = 0;
  later(500);
  expect(mockAsked[0]).toBe('Arrival');
});

test('the Home key of a phone shuts it as Back does, and asks nothing of a menu that is shut', () => {
  act(() => closeRail());
  expect(mockAsked).toEqual([]);
  open();
  act(() => closeRail());
  expect(mockAsked).toEqual(['Arrival']);
  slidOut();
  expect(strip().open).toBe(false);
  act(() => closeRail());
  expect(mockAsked).toEqual(['Arrival']);
});

test('a page gone under another one opens nothing; the menu, whose page has left, does', () => {
  const {StackActions, StackRouter} = jest.requireActual('@react-navigation/routers');
  const names = {routeNames: ['Home', 'Settings', 'Taste'], routeParamList: {}, routeGetIdList: {}};
  const plain = StackRouter({});
  const ours = {...plain, ...onlyFromTheTop(plain)};
  type State = {routes: {key: string; name: string}[]};
  const from = (router: typeof plain, state: State, ...actions: object[]) => {
    const source = state.routes.at(-1)!.key;
    return actions.reduce<State>((s, a) => router.getStateForAction(s, {...a, source}, names), state);
  };
  const pages = (s: State) => s.routes.map(r => r.name);
  const settings = from(ours, plain.getInitialState(names), StackActions.push('Settings'));
  const twice = [StackActions.push('Taste'), StackActions.push('Taste')];
  expect(pages(from(plain, settings, ...twice))).toEqual(['Home', 'Settings', 'Taste', 'Taste']);
  expect(pages(from(ours, settings, ...twice))).toEqual(['Home', 'Settings', 'Taste']);
  expect(pages(from(ours, settings, StackActions.popToTop(), StackActions.push('Taste')))).toEqual(['Home', 'Taste']);
});
