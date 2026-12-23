// "Pick a few you loved" (src/useTwelve.ts, the TV's src/screens/Taste.tsx): what is said about a title, in the
// order it was said, against a server that keeps one answer a title; and looking for one.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  FlatList: (p: {data: unknown[]; renderItem: (o: {item: unknown; index: number}) => unknown}) => p.data.map((item, index) => p.renderItem({item, index})),
  BackHandler: {addEventListener: () => ({remove: () => {}})},
}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null)}));
jest.mock('react-native-qrcode-svg', () => 'QR');
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: ({invert, children, ...p}: Record<string, unknown>) => R.createElement('Focusable', p, typeof invert === 'function' ? invert('#fff') : (children as never))};
});
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Night', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Skeleton', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/personSync', () => ({personNow: () => ({tasteAsked: true}), setPersonPref: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/settle', () => ({noteMove: () => {}, onMove: () => () => {}, whenSettled: () => () => {}}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));
type Call = {go: () => void; fail: () => void};
const mockServer = {
  said: new Map<string, string>(),
  calls: [] as Call[],
  hold: false,
  search: null as null | {results: unknown[]},
  deck: null as null | Promise<unknown>,
};
jest.mock('../../src/api', () => {
  const answer = (fn: () => unknown) =>
    new Promise((ok, no) => {
      const call = {go: () => ok(fn()), fail: () => no(new Error('offline'))};
      if (mockServer.hold) mockServer.calls.push(call);
      else call.go();
    });
  const card = (n: number) => ({imdbId: `tt${n}`, title: `Film ${n}`, type: 'movie', poster: `/p/${n}`});
  const list = (verdict: string) => [...mockServer.said].filter(([, v]) => v === verdict).map(([imdbId]) => ({imdbId, title: `Film ${imdbId.slice(2)}`}));
  return {
    artSrc: () => ({src: null}),
    api: {
      tasteDeck: () => mockServer.deck || Promise.resolve({cards: Array.from({length: 12}, (_, i) => card(i + 1))}),
      taste: async () => ({liked: list('love'), disliked: list('nope')}),
      tasteAnswer: (_p: string, b: {imdbId: string; verdict: string | null}) =>
        answer(() => {
          const was = mockServer.said.get(b.imdbId) || null;
          if (b.verdict) mockServer.said.set(b.imdbId, b.verdict);
          else mockServer.said.delete(b.imdbId);
          return {verdict: b.verdict, was};
        }),
      searchAll: async () => {
        if (!mockServer.search) throw new Error('offline');
        return mockServer.search;
      },
    },
  };
});

import Taste from '../../src/screens/Taste';
import {useTwelve} from '../../src/useTwelve';

const flush = (ms = 0) => act(async () => void (await new Promise<void>(r => setTimeout(r, ms))));
let tree: TestRenderer.ReactTestRenderer;
let t!: ReturnType<typeof useTwelve>;
const Probe = () => ((t = useTwelve('p1')), null);
const film = (n: number) => ({imdbId: `tt${n}`, title: `Film ${n}`});
const press = (n: number, mark: 'love' | 'nope') => act(async () => void t.press(film(n), mark));
const marks = (n: number) => [t.loves.has(`tt${n}`), t.nopes.has(`tt${n}`)];
const start = async (el = <Probe />) => {
  await act(async () => void (tree = TestRenderer.create(el)));
  await flush();
};
beforeEach(() => {
  Object.assign(mockServer, {said: new Map(), calls: [], hold: false, search: null, deck: null});
  mockToast.mockClear();
});
afterEach(() => act(() => tree.unmount()));

describe('one answer a title', () => {
  test('one that was not for you and is loved now leaves "Not for you"; taking that back puts it there again', async () => {
    mockServer.said.set('tt50', 'nope');
    await start();
    expect(marks(50)).toEqual([false, true]);
    await press(50, 'love');
    expect(marks(50)).toEqual([true, false]);
    // (a press on it under "Not for you" says that again; it once took the love back and showed it all the same)
    await press(50, 'nope');
    await flush();
    expect(marks(50)).toEqual([false, true]);
    expect(mockServer.said.get('tt50')).toBe('nope');
    await press(50, 'love');
    await press(50, 'love');
    await flush();
    expect(marks(50)).toEqual([false, true]);
    expect(mockServer.said.get('tt50')).toBe('nope');
  });

  test('on, and off again before the server has answered: they arrive in that order, and it is what it was', async () => {
    mockServer.said.set('tt3', 'skip');
    await start();
    mockServer.hold = true;
    await press(3, 'love');
    await press(3, 'love');
    expect(marks(3)).toEqual([false, false]);
    // whatever is on its way arrives, the newest first: two connections keep no order
    for (let i = 0; i < 3; i++) await act(async () => mockServer.calls.splice(0).reverse().forEach(c => c.go()));
    await flush();
    expect(mockServer.said.get('tt3')).toBe('skip');
    expect(marks(3)).toEqual([false, false]);
  });

  test('on, and off again, and neither arrived: it is what the server has', async () => {
    mockServer.said.set('tt50', 'nope');
    await start();
    mockServer.hold = true;
    for (const n of [3, 50]) {
      await press(n, 'love');
      await press(n, 'love');
      for (let i = 0; i < 3; i++) await act(async () => mockServer.calls.splice(0).forEach(c => c.fail()));
      await flush();
    }
    expect(marks(3)).toEqual([false, false]);
    expect(marks(50)).toEqual([false, true]);
  });

  test('one that was not saved is put back, and said', async () => {
    mockServer.said.set('tt50', 'nope');
    await start();
    mockServer.hold = true;
    await press(50, 'love');
    await act(async () => mockServer.calls[0].fail());
    expect(marks(50)).toEqual([false, true]);
    expect(mockToast).toHaveBeenCalledWith("That wasn't saved. Try again.");
  });
});

describe('looking for one', () => {
  test('a server that does not answer is not "Nothing called …"', async () => {
    await start();
    await act(async () => t.setWords('dune'));
    await flush(340);
    expect(t.hits).toBeNull();
    expect(mockToast).toHaveBeenCalledWith("Can't reach Aurora. Try again.");
    mockServer.search = {results: []};
    await act(async () => t.setWords('dune 9'));
    await flush(340);
    expect(t.hits).toEqual({of: 'dune 9', list: []});
  });

  test('posters that come while somebody types leave the focus with the field', async () => {
    let come!: (d: unknown) => void;
    mockServer.deck = new Promise(r => (come = r));
    await start(<Taste navigation={{goBack: () => {}, replace: () => {}} as never} route={{} as never} />);
    const all = () => tree.root.findAll(n => (n.type as unknown) === 'Focusable');
    act(() => all().find(n => n.props.uiId === 'taste.search')!.props.onPress());
    await act(async () => come({cards: [film(1), film(2)]}));
    await flush();
    const posters = all().filter(n => n.props.uiId === 'taste.love');
    expect(posters.length).toBeGreaterThan(1);
    expect(posters.filter(n => n.props.hasTVPreferredFocus)).toHaveLength(0);
  });
});
