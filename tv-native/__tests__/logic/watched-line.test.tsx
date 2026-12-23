// What you've watched, on a line that comes and goes: the list says what is still remembered.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    FlatList: (p: {data: {key: string}[]; renderItem: (o: object) => unknown}) => p.data.map((item, index) => R.createElement(R.Fragment, {key: item.key}, p.renderItem({item, index}))),
  };
});
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Page', () => mockHost('PageHead'));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
const mockApi = {watchHistory: jest.fn(), forgetHistory: jest.fn()};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]}), artSrc: () => ({src: null})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}, useListClaim: () => () => false, afterFocusLeaves: (fn: () => void) => fn()}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
const mockOpen = jest.fn();
jest.mock('../../src/overlay', () => ({openActions: (o: unknown) => mockOpen(o)}));
jest.mock('../../src/toast', () => ({showToast: jest.fn()}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import Watched from '../../src/screens/Watched';

const film = (title: string, at: number) => ({key: title, type: 'movie', title, year: 2000, cover: null, libraryId: title, imdbId: null, episodes: 0, finished: true, at});
let r: TestRenderer.ReactTestRenderer;
const lines = () => r.root.findAll(n => (n.type as unknown) === 'Line').map(n => n.props.label);
const remove = async (title: string) => {
  await act(async () => r.root.findAll(n => (n.type as unknown) === 'Line' && n.props.label === title)[0].props.onPress());
  const panel = mockOpen.mock.calls.pop()[0] as {items: {label: string; onPress: () => void}[]};
  await act(async () => void panel.items.find(i => i.label === 'Remove')!.onPress());
};

beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
  await act(async () => r.unmount());
  jest.useRealTimers();
});

test('of titles removed one after the other, the ones the server did not hear of come back, and only they', async () => {
  const lost: Record<string, () => void> = {};
  mockApi.watchHistory.mockResolvedValue({items: [film('Heat', 4), film('Alien', 3), film('Dune', 2), film('Up', 1)]});
  mockApi.forgetHistory.mockImplementation((_: string, key: string) => (key === 'Dune' ? Promise.resolve({ok: true}) : new Promise((_ok, no) => (lost[key] = () => no(new Error('Cannot reach server'))))));
  await act(async () => {
    r = TestRenderer.create(React.createElement(Watched as React.ComponentType<object>, {navigation: {push: jest.fn()}} as object));
  });
  await remove('Heat');
  await remove('Alien');
  await remove('Dune');
  expect(lines()).toEqual(['Up']);
  await act(async () => lost.Heat());
  expect(lines()).toEqual(['Heat', 'Up']);
  await act(async () => lost.Alien());
  expect(lines()).toEqual(['Heat', 'Alien', 'Up']);
});
