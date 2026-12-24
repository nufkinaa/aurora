// OK twice in a hurry on a button that leaves the page (a face, Done, Skip): the page goes, and the one under it
// stays. The router takes off whatever is on top, whoever asks, and a busy TV hands over the second press before
// it has drawn the first. The real router is asked.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type MockList = {data: unknown[]; renderItem: (x: {item: unknown; index: number}) => unknown; keyExtractor: (x: unknown) => string};
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    ScrollView: 'ScrollView',
    FlatList: (p: MockList) => p.data.map((item, index) => R.createElement(R.Fragment, {key: p.keyExtractor(item)}, p.renderItem({item, index}))),
  };
});
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Face', () => mockHost('Face'));
jest.mock('../../src/components/Field', () => mockHost('Field'));
jest.mock('../../src/components/Focusable', () => mockHost('Focusable'));
jest.mock('../../src/components/Icon', () => mockHost('Icon'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Page', () => mockHost('Page'));
jest.mock('../../src/components/Pic', () => mockHost('Pic'));
jest.mock('../../src/components/Skeleton', () => mockHost('Skeleton'));
jest.mock('../../src/components/Words', () => mockHost('Words'));
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/faceSave', () => ({saveFace: () => Promise.resolve()}));
jest.mock('../../src/personSync', () => ({personNow: () => null, setPersonPref: () => {}}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/screens/door', () => ({useBack: () => {}}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), createNavigationContainerRef: () => ({isReady: () => false})}));
const mockDeck: {fail: (e: Error) => void} = {fail: () => {}};
jest.mock('../../src/api', () => ({
  api: {tasteDeck: () => new Promise((_, no) => (mockDeck.fail = no)), taste: () => Promise.resolve({liked: [], disliked: []})},
  artSrc: () => ({src: null}),
}));

import YourFace from '../../src/screens/YourFace';
import Taste from '../../src/screens/Taste';

// a page's own `navigation`, on the real router
const {StackRouter, StackActions} = jest.requireActual('@react-navigation/routers');
const routeNames = ['Home', 'Settings', 'YourFace', 'Taste', 'Player'];
type State = {index: number; routes: {key: string; name: string}[]};
let state: State;
const stand = (...names: string[]) => {
  state = {type: 'stack', key: 's', stale: false, routeNames, preloadedRoutes: [], index: names.length - 1, routes: names.map(name => ({key: name, name}))} as never;
};
const send = (action: object, source: string) => {
  state = StackRouter({}).getStateForAction(state, {source, ...action}, {routeNames, routeParamList: {}, routeGetIdList: {}}) || state;
};
const navOf = (key: string) => ({
  isFocused: () => state.routes[state.index].key === key,
  canGoBack: () => state.index > 0,
  goBack: () => send({type: 'GO_BACK'}, key),
  replace: (name: string) => send(StackActions.replace(name), key),
  addListener: () => () => {},
});
const names = () => state.routes.map(r => r.name).join(' ');
const page = (Screen: React.ComponentType<never>, name: string, params?: object) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => void (r = TestRenderer.create(React.createElement(Screen as never, {navigation: navOf(name), route: {key: name, name, params}} as never))));
  return r;
};
const twice = (press: () => void) => act(() => (press(), press()));

test('a face chosen with two quick presses leaves one in Settings', () => {
  stand('Home', 'Settings', 'YourFace');
  const r = page(YourFace as never, 'YourFace');
  twice(r.root.findAll(n => (n.type as unknown) === 'Focusable')[3].props.onPress);
  expect(names()).toBe('Home Settings');
  act(() => r.unmount());
});

test('the menu is at the left of the first face of every row, and of no other', () => {
  stand('Home', 'Settings', 'YourFace');
  const r = page(YourFace as never, 'YourFace');
  const faces = r.root.findAll(n => (n.type as unknown) === 'Focusable');
  expect(faces.length).toBeGreaterThan(14);
  expect(faces.flatMap((f, i) => (f.props.edgeLeft ? [i % 7] : []))).toEqual(faces.filter((_, i) => i % 7 === 0).map(() => 0));
  act(() => r.unmount());
});

test('posters that fail to come after "Skip" change nothing: a film may be on by then', async () => {
  stand('Taste');
  const r = page(Taste as never, 'Taste', {first: true});
  act(() => r.root.findAll(n => (n.type as unknown) === 'Btn' && n.props.uiId === 'taste.done')[0].props.onPress());
  act(() => r.unmount());
  stand('Home', 'Player');
  await act(async () => mockDeck.fail(new Error('timeout')));
  expect(names()).toBe('Home Player');
});

test('posters that fail to come while one waits for them: Home', async () => {
  stand('Taste');
  const r = page(Taste as never, 'Taste', {first: true});
  await act(async () => mockDeck.fail(new Error('timeout')));
  expect(names()).toBe('Home');
  act(() => r.unmount());
});

test('"Skip" pressed twice opens Home once', () => {
  stand('Taste');
  const r = page(Taste as never, 'Taste', {first: true});
  const skip = r.root.findAll(n => (n.type as unknown) === 'Btn' && n.props.uiId === 'taste.done')[0].props.onPress;
  act(() => skip());
  const home = state.routes[0].key;
  act(() => skip());
  expect(names()).toBe('Home');
  expect(state.routes[0].key).toBe(home);
  act(() => r.unmount());
});
