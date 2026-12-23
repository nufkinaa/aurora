// "What you've watched" on the TV (src/screens/Watched.tsx): what a press does, and what stands there after it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {...jest.requireActual('./rn-stub.js'), FlatList: (p: {data: {key: string}[]; renderItem: (o: object) => unknown}) => p.data.map((item, index) => R.createElement(R.Fragment, {key: item.key}, p.renderItem({item, index})))};
});
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Page', () => mockHost('PageHead'));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
const mockApi = {watchHistory: jest.fn(), forgetHistory: jest.fn((_: string, __?: string) => Promise.resolve({}))};
jest.mock('../../src/api', () => ({artSrc: () => ({src: null}), api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
let mockLive = true;
jest.mock('@react-navigation/native', () => ({useIsFocused: () => mockLive}));
jest.mock('../../src/focus', () => ({afterFocusLeaves: (fn: () => void) => fn(), useFocusFallback: () => {}, useListClaim: () => () => false}));
let mockKid = false;
jest.mock('../../src/navSection', () => ({useMe: () => ({kids: mockKid})}));
jest.mock('../../src/pageAhead', () => ({titleParams: (item: object) => ({item})}));
const mockOpen = jest.fn();
jest.mock('../../src/overlay', () => ({openActions: (o: unknown) => mockOpen(o)}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (w: string) => mockToast(w)}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import WatchedScreen from '../../src/screens/Watched';

const film = (key: string, over: object = {}) => ({key, type: 'movie', title: key, year: 1995, cover: null, libraryId: `lib-${key}`, imdbId: null, episodes: 0, finished: true, at: Date.now(), ...over});
const nav = {push: jest.fn(), goBack: jest.fn(), isFocused: () => true};
let r: TestRenderer.ReactTestRenderer;
const screen = () => React.createElement(WatchedScreen as React.ComponentType<object>, {navigation: nav, route: {params: undefined}} as object);
const mount = async (items: object[]) => {
  mockApi.watchHistory.mockResolvedValue({items});
  await act(async () => {
    r = TestRenderer.create(screen());
  });
};
const all = (name: string) => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props);
const lines = () => all('Line').map(p => p.label);
const press = (title: string) => act(async () => all('Line').find(p => p.label === title)!.onPress());
const choose = (label: string) => act(async () => void mockOpen.mock.calls[mockOpen.mock.calls.length - 1][0].items.find((i: {label: string}) => i.label === label).onPress());

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.advanceTimersByTime(1000); // (the gate between two navigations)
  mockLive = true;
  mockKid = false;
});
afterEach(async () => {
  await act(async () => r.unmount());
  jest.useRealTimers();
});

test('Open opens its page; a child presses once, also with a remote that sends it twice', async () => {
  await mount([film('Heat')]);
  await press('Heat');
  await choose('Open');
  expect(nav.push).toHaveBeenCalledWith('Detail', {item: expect.objectContaining({id: 'lib-Heat', type: 'movie', title: 'Heat', year: 1995})});
  await act(async () => r.unmount());
  jest.advanceTimersByTime(1000);
  nav.push.mockClear();
  mockKid = true;
  await mount([film('Heat')]);
  await press('Heat');
  await press('Heat');
  expect(nav.push).toHaveBeenCalledTimes(1);
});

test('two taken off one after the other while the server is away: both come back, where they were', async () => {
  await mount([film('Heat'), film('Dune'), film('Alien')]);
  const fail: ((e: Error) => void)[] = [];
  mockApi.forgetHistory.mockImplementation(() => new Promise((_, no) => fail.push(no)));
  await press('Heat');
  await choose('Remove');
  await press('Dune');
  await choose('Remove');
  expect(lines()).toEqual(['Alien']);
  await act(async () => fail[0](new Error('away')));
  expect(lines()).toEqual(['Heat', 'Alien']); // (Dune is still being taken off)
  await act(async () => fail[1](new Error('away')));
  expect(lines()).toEqual(['Heat', 'Dune', 'Alien']);
  expect(mockToast).toHaveBeenCalledTimes(2);
});

const away = async () => {
  mockLive = false;
  await act(async () => r.update(screen()));
};
const back = async () => {
  mockLive = true;
  await act(async () => r.update(screen()));
};
test('back from a title: what was watched since stands there, and no line moved', async () => {
  const old = Date.now() - 20 * 86400000;
  await mount([film('Heat', {at: old}), film('Dune', {at: old, finished: false}), film('Alien', {at: old})]);
  const says = () => all('Line').map(p => [p.label, p.sub, p.value]);
  expect(says()[1]).toEqual(['Dune', 'Not finished', '3 weeks ago']);
  await away();
  mockApi.watchHistory.mockResolvedValue({items: [film('Jaws'), film('Dune'), film('Heat', {at: old})]});
  await back();
  expect(says()).toEqual([
    ['Jaws', null, 'Just now'],
    ['Heat', null, '3 weeks ago'],
    ['Dune', null, 'Just now'],
  ]);
  // (no answer: the list stays)
  await away();
  mockApi.watchHistory.mockRejectedValue(new Error('away'));
  await back();
  expect(lines()).toEqual(['Jaws', 'Heat', 'Dune']);
});

test('taken off, or everything cleared, while the list is read again: an answer from before brings nothing back', async () => {
  await mount([film('Heat'), film('Dune')]);
  await away();
  let answer: (a: object) => void = () => {};
  mockApi.watchHistory.mockImplementation(() => new Promise(ok => (answer = ok)));
  mockApi.forgetHistory.mockImplementation(() => Promise.resolve({}));
  await back();
  await press('Heat');
  await choose('Remove');
  await act(async () => answer({items: [film('Heat'), film('Dune')]}));
  expect(lines()).toEqual(['Dune']);
  await away();
  await back();
  await act(async () => all('Btn')[0].onPress());
  await choose('Clear everything');
  await act(async () => answer({items: [film('Dune')]}));
  expect([lines(), all('Empty').length]).toEqual([[], 1]);
});
