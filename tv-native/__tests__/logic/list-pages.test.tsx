// The pages that are a long list, with the real grid under them: where the focus goes as something comes in
// the place of something else, and how much of the page's head is seen from where it stands.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
const mockScrolls: number[] = [];
type MockList = {data: unknown[]; keyExtractor: (x: unknown, i: number) => string; renderItem: (x: {item: unknown; index: number}) => unknown; ListHeaderComponent: unknown; ListEmptyComponent: unknown};
jest.mock('react-native', () => {
  const R = require('react');
  const part = (C: unknown) => (!C ? null : R.isValidElement(C) ? C : R.createElement(C));
  class FlatList extends R.Component {
    scrollToOffset = ({offset}: {offset: number}) => mockScrolls.push(offset);
    render() {
      const p = this.props as MockList;
      return [
        R.createElement(R.Fragment, {key: 'head'}, part(p.ListHeaderComponent)),
        ...p.data.map((item, index) => R.createElement(R.Fragment, {key: p.keyExtractor(item, index)}, p.renderItem({item, index}))),
        p.data.length ? null : R.createElement(R.Fragment, {key: 'empty'}, part(p.ListEmptyComponent)),
      ];
    }
  }
  class ScrollView extends R.Component {
    scrollTo = ({y}: {y?: number}) => void (y != null && mockScrolls.push(y));
    render() {
      return this.props.children;
    }
  }
  return {...jest.requireActual('./rn-stub.js'), BackHandler: {addEventListener: () => ({remove() {}})}, FlatList, ScrollView};
});
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), useIsFocused: () => true}));
jest.mock('../../src/components/Card', () => ({...mockHost('Card'), CARD_W: 124, CARD_H: 186, FRAME_W: 212, FRAME_H: 119}));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Face', () => mockHost('Face'));
jest.mock('../../src/components/Field', () => mockHost('Field'));
jest.mock('../../src/components/Focusable', () => mockHost('Focusable'));
jest.mock('../../src/components/Line', () => mockHost('Line'));
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/People', () => ({PersonSheet: () => null}));
jest.mock('../../src/components/Page', () => mockHost('PageHead'));
jest.mock('../../src/components/Sheet', () => mockHost('Sheet'));
jest.mock('../../src/components/Skeleton', () => mockHost('Skeleton'));
jest.mock('../../src/components/TitleLine', () => ({...mockHost('TitleLine'), lineH: (w: number) => w * 1.5 + 12}));
jest.mock('../../src/components/Words', () => mockHost('Words'));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}}));
jest.mock('../../src/openItem', () => ({pageOf: () => {}, openItem: () => {}}));
jest.mock('../../src/pageAhead', () => ({titleParams: (item: unknown) => ({item})}));
jest.mock('../../src/holdHint', () => ({cardFocused: () => {}}));
jest.mock('../../src/artPrefetch', () => ({artForget: () => {}, artIdle: () => {}, limits: () => ({gridRows: 0})}));
jest.mock('../../src/navSection', () => ({goSection: () => {}, useMe: () => null}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}, isOpen: () => true}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/overlay', () => ({openPeek: () => {}}));
jest.mock('../../src/playFrom', () => ({playFrom: () => {}, warmPlay: () => {}}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
jest.mock('../../src/useSearchVoice', () => ({useSearchVoice: () => ({on: false, failed: false, words: '', says: '', level: 0, press: () => {}, stop: () => {}, switchLang: () => {}, other: null})}));
const mockSearch: {found: object | null} = {found: null};
jest.mock('../../src/useSearch', () => ({canAsk: async () => false, useSearch: () => ({q: 'heat', phase: 'shown', found: mockSearch.found, recent: [], type: () => {}, remember: () => {}, forget: () => {}})}));
const mockCal: {days: object[]} = {days: []};
jest.mock('../../src/calendar', () => ({loadComingUp: async () => ({today: '2026-12-23', upcoming: mockCal.days, recent: []})}));
const mockApi: Record<string, unknown> = {};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => mockApi[k as string]}), artSrc: () => ({src: null})}));

type Props = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: TestRenderer.ReactTestRenderer;
const open = async (file: string, params: object = {}) => {
  const Screen = require(`../../src/screens/${file}`).default;
  mockScrolls.length = 0;
  await act(async () => void (r = TestRenderer.create(<Screen navigation={{push: () => {}}} route={{params}} />)));
};
const all = (name: string): Props[] => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props);
const cards = () => all('Card').map(c => c.item.title);
const taking = () => all('Card').filter(c => c.hasTVPreferredFocus).map(c => c.item.title);
const focus = (title: string) =>
  act(async () => {
    const c = all('Card').find(x => x.item.title === title)!;
    c.onFocus(c.item, c.index);
  });
const btn = (uiId: string) => all('Btn').find(b => b.uiId === uiId)!;
const pick = (id: string) => act(async () => all('Words')[0].onPick(id));
const press = (what: 'Empty' | 'ErrorState') => act(async () => all(what)[0].onAction());
const titles = (n: number, p: string) => Array.from({length: n}, (_, i) => ({id: `${p}${i}`, title: `${p}${i}`, type: 'movie'}));
afterEach(() => act(async () => r.unmount()));

describe('"From people you know"', () => {
  const told = (n: number) => Promise.resolve({items: titles(n, 'got').map(t => ({...t, hh: {key: t.id, from: [{id: 'd', name: 'Dana'}]}}))});
  const sent = (n: number) => Promise.resolve({items: titles(n, 'sent').map(t => ({...t, hh: {key: t.id, to: [{id: 'd', name: 'Dana', status: 'sent'}]}}))});
  beforeEach(() => Object.assign(mockApi, {householdSeen: async () => ({}), recommendPeople: async () => ({people: []}), household: () => told(5), householdSent: () => sent(3)}));

  test('back up on the first title, the page has its name again', async () => {
    await open('Household');
    await focus('got2');
    expect(mockScrolls).toEqual([]);
    await focus('got0');
    expect(mockScrolls).toEqual([0]);
  });

  test('"You sent", picked where "For you" is empty: the focus stays on the word', async () => {
    mockApi.household = () => told(0);
    await open('Household');
    expect(all('Empty')[0].claimFocus).toBe(true);
    await pick('sent');
    expect(cards()).toEqual(['sent0', 'sent1', 'sent2']);
    expect(taking()).toEqual([]);
  });

  test('"Try again" on the second tab: the first title has the focus', async () => {
    mockApi.householdSent = () => Promise.reject(new Error('gone'));
    await open('Household');
    expect(taking()).toEqual(['got0']);
    await pick('sent');
    mockApi.householdSent = () => sent(3);
    await press('ErrorState');
    expect(taking()).toEqual(['sent0']);
  });
});

describe('Movies', () => {
  const page = (n: number, p: string) => ({items: titles(n, p).map(t => ({...t, imdbId: t.id})), hasMore: false});
  const byGenre: Record<string, () => Promise<unknown>> = {};
  beforeEach(() => {
    Object.assign(byGenre, {'': async () => page(60, 'all'), Comedy: async () => page(30, 'comedy'), Western: async () => page(0, '')});
    Object.assign(mockApi, {genresThere: () => ['Comedy', 'Western'], catalogGenres: async () => ({genres: ['Comedy', 'Western']}), shelf: async () => [], state: async () => ({}), catalog: ({genre}: {genre: string | null}) => byGenre[genre || '']()});
    require('../../src/profileScope').clearProfileCaches();
  });

  test('a genre picked before the first posters are there: the focus stays on its word', async () => {
    byGenre[''] = () => new Promise(() => {});
    await open('Browse', {kind: 'movie'});
    await pick('Comedy');
    expect(cards()[0]).toBe('comedy0');
    expect(taking()).toEqual([]);
  });

  test('"Nothing fits that", "Show all movies": the first poster has the focus', async () => {
    await open('Browse', {kind: 'movie'});
    expect(taking()).toEqual(['all0']);
    await pick('Western');
    expect(cards()).toEqual([]);
    await press('Empty');
    expect(taking()).toEqual(['all0']);
  });

  test('a genre that did not come, "Try again": the first poster has the focus', async () => {
    byGenre.Comedy = () => Promise.reject(new Error('gone'));
    await open('Browse', {kind: 'movie'});
    await pick('Comedy');
    byGenre.Comedy = async () => page(30, 'comedy');
    await press('ErrorState');
    expect(taking()).toEqual(['comedy0']);
  });
});

describe('My List', () => {
  beforeEach(() => {
    Object.assign(mockApi, {myList: async () => ({items: titles(14, 'mine')}), state: async () => ({})});
    require('../../src/profileScope').clearProfileCaches();
    mockCal.days = [];
  });

  test('"No shows on your list", "Show all": the first poster has the focus', async () => {
    jest.useFakeTimers();
    await open('MyList');
    await act(async () => btn('browse.sort.open').onPress());
    await act(async () => {
      all('Line').find(l => l.label === 'Only shows')!.onPress();
      jest.advanceTimersByTime(1000);
    });
    jest.useRealTimers();
    expect(cards()).toEqual([]);
    await press('Empty');
    expect(taking()).toEqual(['mine0']);
  });

  test('up from the posters to "Coming up": its heading and the page\'s name are there too', async () => {
    mockCal.days = [{day: '2026-12-24', label: 'Tomorrow', items: [{key: 'k', kind: 'episode', title: 'Severance', what: 'New episode', item: {}}]}];
    await open('MyList');
    await focus('mine0');
    mockScrolls.length = 0;
    await act(async () => all('TitleLine')[0].onFocusChange(true));
    expect(mockScrolls).toEqual([0]);
  });
});

test('Search: up from the posters to Play, and the best match is seen whole', async () => {
  mockSearch.found = {q: 'heat', sent: true, finds: {lead: {id: 'tt1', imdbId: 'tt1', title: 'Heat', type: 'movie', synopsis: 'Two men.'}, episode: null, person: null, theirs: [], list: titles(20, 'like')}, tail: [], films: null, note: null};
  Object.assign(mockApi, {popular: async () => ({items: []})});
  await open('Search');
  await focus('like8');
  mockScrolls.length = 0;
  await act(async () => btn('search.best.play').onFocusChange(true));
  expect(mockScrolls).toEqual([0]);
});
