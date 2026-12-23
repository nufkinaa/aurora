// Movies and Shows, and a series of films, as the remote drives them (src/screens/Browse.tsx, Franchise.tsx).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Any = Record<string, any>;
const mockApi: Record<string, jest.Mock> = {};
const mockMade: string[] = []; // the cards that were made or made again
const mockLive = {on: true, tell: () => {}};
const mockApp: {say: (s: string) => void} = {say: () => {}};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  AppState: {
    addEventListener: (_: string, fn: (s: string) => void) => {
      mockApp.say = fn;
      return {remove: () => (mockApp.say = () => {})};
    },
  },
  ActivityIndicator: 'ActivityIndicator',
  FlatList: (p: Any) => [p.ListHeaderComponent, ...p.data.map((item: Any, index: number) => p.renderItem({item, index}))].map((x, i) => jest.requireActual('react').cloneElement(x, {key: i})),
}));
jest.mock('../../src/api', () => ({
  forgetLibraryReads: () => mockApi.forget(),
  api: new Proxy({}, {get: (_, k: string) => (k === 'genresThere' ? () => undefined : (...a: unknown[]) => mockApi[k](...a))}),
}));
jest.mock('../../src/components/Card', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    CARD_W: 104,
    default: R.memo((p: Any) => {
      mockMade.push(p.item.title);
      return null;
    }),
  };
});
jest.mock('../../src/components/Grid', () => ({__esModule: true, GridWaiting: () => null, default: (p: Any) => [p.head, p.items, !p.groups[0].items.length && p.empty].map((x, i) => x && jest.requireActual('react').cloneElement(x, {key: i}))}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: 'Btn'}));
jest.mock('../../src/components/Words', () => ({__esModule: true, default: 'Words'}));
jest.mock('../../src/components/Line', () => ({__esModule: true, default: 'Line'}));
jest.mock('../../src/components/Sheet', () => ({__esModule: true, default: 'Sheet'}));
jest.mock('../../src/components/MiniSpinner', () => ({__esModule: true, default: 'MiniSpinner'}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Page', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/States', () => ({Empty: 'Empty', ErrorState: 'ErrorState'}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/pageAhead', () => ({titleParams: (item: Any) => ({item})}));
jest.mock('../../src/householdLive', () => ({onHouseholdChanged: () => () => {}}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/focus', () => {
  const R = jest.requireActual('react');
  return {
    afterFocusLeaves: (fn: () => void) => fn(),
    useFocusFallback: () => {},
    useIsLive: () => {
      const [on, set] = R.useState(mockLive.on);
      mockLive.tell = () => set(mockLive.on);
      return on;
    },
  };
});

import {clearProfileCaches} from '../../src/profileScope';
import Browse from '../../src/screens/Browse';
import Franchise from '../../src/screens/Franchise';

let r: TestRenderer.ReactTestRenderer | null = null;
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const show = async (Page: any, params: Any) => {
  await act(async () => {
    r = TestRenderer.create(<Page route={{params}} navigation={{push: () => {}}} />);
  });
  await pass(50);
};
const button = () => (r!.root.findAll(n => (n.type as unknown) === 'Btn')[0].props as Any).label;
const words = () => r!.root.findAll(n => (n.type as unknown) === 'Words')[0]?.props as Any;
const away = async () => {
  for (const on of [false, true]) {
    mockLive.on = on;
    await act(async () => mockLive.tell());
  }
  await pass(50);
};
const films = (n: number) => Array.from({length: n}, (_, i) => ({id: `disc:tt${i}`, imdbId: `tt${i}`, type: 'movie', title: `Film ${i}`}));

beforeEach(() => {
  jest.useFakeTimers();
  mockLive.on = true;
  mockMade.length = 0;
  clearProfileCaches();
  for (const k of ['shelf', 'catalog', 'catalogGenres', 'state', 'franchise', 'franchiseSetOrder', 'forget']) mockApi[k] = jest.fn();
  mockApi.shelf.mockResolvedValue([]);
  mockApi.state.mockResolvedValue({});
  mockApi.catalogGenres.mockResolvedValue({genres: ['Comedy', 'Drama']});
  mockApi.catalog.mockResolvedValue({items: films(50), hasMore: true});
});
afterEach(async () => {
  await act(async () => r?.unmount());
  jest.useRealTimers();
});

test('Movies opened while the server starts again: the genres come with the posters', async () => {
  for (const k of ['shelf', 'catalog', 'catalogGenres']) mockApi[k].mockRejectedValue(new Error('no line'));
  await show(Browse, {kind: 'movie'});
  expect(words().words.length).toBe(2);
  mockApi.shelf.mockResolvedValue([]);
  mockApi.catalog.mockResolvedValue({items: films(50), hasMore: true});
  mockApi.catalogGenres.mockResolvedValue({genres: ['Comedy', 'Drama']});
  await pass(4000);
  expect(words().words.map((w: Any) => w.label)).toEqual(['All', 'Recently added', 'Comedy', 'Drama']);
});

test('"Look again" looks', async () => {
  mockApi.catalog.mockResolvedValue({items: [], hasMore: false});
  await show(Browse, {kind: 'movie'});
  const said = () => r!.root.findAll(n => (n.type as unknown) === 'Empty')[0]?.props as Any;
  expect(said().actionLabel).toBe('Look again');
  const asked = mockApi.catalog.mock.calls.length;
  mockApi.catalog.mockResolvedValue({items: films(50), hasMore: true});
  await act(async () => said().onAction());
  await pass(50);
  expect([mockApi.catalog.mock.calls.length, said()]).toEqual([asked + 1, undefined]);
});

const series = (order = 'release', seen = 0) => ({
  name: 'Series',
  summary: null,
  order,
  orders: [
    {id: 'release', label: 'As they came out'},
    {id: 'story', label: 'As the story goes'},
  ],
  entries: Array.from({length: 53}, (_, i) => ({imdbId: `tt${i}`, type: 'movie', title: `Part ${i}`, year: 2000 + i, position: i + 1, optional: false, state: i < seen ? 'watched' : null, onServer: {id: `f${i}`, type: 'movie'}})),
});

test('a series: back from a title only the poster that changed is made again', async () => {
  mockApi.franchise.mockImplementation(async () => series());
  await show(Franchise, {id: 'x'});
  expect(mockMade.length).toBe(53);
  mockMade.length = 0;
  await away();
  expect([mockApi.franchise.mock.calls.length, mockMade]).toEqual([2, []]);
  mockApi.franchise.mockImplementation(async () => series('release', 1));
  await away();
  expect(mockMade).toEqual(['1. Part 0']);
});

test('a series: an order that could not be set is set with the next press on it', async () => {
  mockApi.franchiseSetOrder.mockResolvedValue({});
  mockApi.franchise.mockImplementation(async (_id: string, _who: string, want: string) => series(want || 'release'));
  await show(Franchise, {id: 'x'});
  mockApi.franchise.mockRejectedValue(new Error('no line'));
  await act(async () => words().onPick('story'));
  await pass(50);
  expect(words().on).toBe('release');
  mockApi.franchise.mockImplementation(async (_id: string, _who: string, want: string) => series(want || 'release'));
  await act(async () => words().onPick('story'));
  await pass(50);
  expect(words().on).toBe('story');
});

test('a series: the app comes back to the front, and what was watched on a phone meanwhile is marked', async () => {
  mockApi.franchise.mockImplementation(async () => series('release', 1));
  await show(Franchise, {id: 'x'});
  expect(button()).toBe('Play Part 1');
  mockApi.franchise.mockImplementation(async () => series('release', 2));
  await act(async () => mockApp.say('background'));
  await act(async () => mockApp.say('active'));
  await pass(50);
  expect(button()).toBe('Play Part 2');
});

test('a series: the one that was begun is the one to play, also when an earlier one was left out', async () => {
  const s = series();
  s.entries[4].state = 'started';
  mockApi.franchise.mockImplementation(async () => s);
  await show(Franchise, {id: 'x'});
  expect(button()).toBe('Play Part 4');
});
