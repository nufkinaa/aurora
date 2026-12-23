// The TV's Home (screens/Home.tsx): where the focus is as it opens, what its large picture is, and what its
// buttons do. (A Home made hidden while the server is asked has to be whole then: it once came up without its title.)
import React, {Activity} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockKey: (e: {eventType: string}) => void = () => {};
let mockBack: () => boolean = () => false;
let mockData: object | null;
let mockLive = true;
const mockFocused: string[] = [];
const mockPeeks: any[] = [];
let mockRail = 0;
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  BackHandler: {addEventListener: (_: string, fn: () => boolean) => ((mockBack = fn), {remove: () => {}})},
}));
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => {
  const audience = {current: 'all'};
  return {useHome: () => ({data: mockData, audience, error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}})};
});
jest.mock('../../src/components/Column', () => mockHost('Column'));
jest.mock('../../src/components/Row', () => {
  const R = jest.requireActual('react');
  const Row = (p: Record<string, any>) => {
    const [claims] = R.useState(() => !!p.opens?.());
    R.useLayoutEffect(() => {
      if (p.api) p.api.current = {first: () => mockFocused.push(`${p.title} first`), requestTVFocus: () => mockFocused.push(p.title)};
    }, []);
    return R.createElement('Row', {...p, claims});
  };
  return {__esModule: true, default: Row, shelfGeom: () => ({})};
});
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Btn', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Record<string, any>) => {
      R.useLayoutEffect(() => {
        const el = {requestTVFocus: () => mockFocused.push(p.uiId)};
        if (typeof p.ref === 'function') p.ref(el);
        else if (p.ref) p.ref.current = el;
      });
      return R.createElement('Btn', p);
    },
  };
});
jest.mock('../../src/components/States', () => ({Empty: () => null, ErrorState: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null, set: () => {}, subscribe: () => () => {}}), useFilm: () => null, HeroFilm: () => null, useQuietTrailer: () => () => {}}));
jest.mock('../../src/focus', () => ({
  noteOwnFocusMove: () => {},
  pressMovedFocus: () => false,
  railOpen: () => false,
  requestRailOpen: () => void mockRail++,
  useFocusFallback: () => {},
  useIsLive: () => mockLive,
  useTVKeys: (fn: typeof mockKey) => void (mockKey = fn),
  focusJustMoved: () => false,
}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false, openPeek: (...a: unknown[]) => void mockPeeks.push(a)}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({measureOnce: () => {}, measured: () => true, isLite: () => false, readsAloud: async () => false}));

import Home from '../../src/screens/Home';

(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = () => 0;
(globalThis as {cancelAnimationFrame?: unknown}).cancelAnimationFrame = () => {};
const film = (id: string, more: object = {}) => ({id, imdbId: `tt-${id}`, type: 'movie', title: id, source: 'downloaded', why: 'Because', ...more});
const begun = film('begun', {progress: {position: 600, duration: 1200}});
const page = (hero: object[], watching: object[]) => ({hero, rows: [...(watching.length ? [{id: 'continue', title: 'Continue Watching', items: watching}] : []), {id: 'new', title: 'New', items: [film('n1')]}]});
const push = jest.fn();
const nav = {push, addListener: () => () => {}} as never;
const el = () => <Home navigation={nav} route={{} as never} />;
const open = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(el())));
  return tree;
};
type Tree = TestRenderer.ReactTestRenderer;
const btn = (t: Tree, id: string) => t.root.findAll(n => (n.type as unknown) === 'Btn' && n.props.uiId === id)[0];
const row = (t: Tree, title: string) => t.root.findAll(n => (n.type as unknown) === 'Row' && n.props.title === title)[0];
const words = (t: Tree) => JSON.stringify(t.toJSON());
let clock = 1000;
beforeEach(() => {
  mockFocused.length = mockPeeks.length = mockRail = 0;
  mockLive = true;
  push.mockClear();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  clock += 60_000;
});
afterEach(() => jest.restoreAllMocks());

test('a Home nobody sees yet already has the title of its first screen', async () => {
  mockData = page([film('hidden')], [begun]);
  let tree!: Tree;
  await act(async () => void (tree = TestRenderer.create(<Activity mode="hidden">{el()}</Activity>)));
  expect(tree.root.findAll(n => n.props.accessibilityLabel === 'hidden' || n.props.children === 'hidden').length).toBeGreaterThan(0);
});

test('it opens on the first card of Continue Watching, under a suggestion that is not in it', async () => {
  mockData = page([begun, film('s1'), film('s2')], [begun]);
  const t = await open();
  expect(row(t, 'Continue Watching').props.claims).toBe(true);
  expect(btn(t, 'home.hero.play').props.hasTVPreferredFocus).toBe(false);
  expect(t.root.findAll(n => n.props.name === 's1').length).toBeGreaterThan(0);
  expect(words(t)).not.toContain('begun');
});

test('nothing begun: it opens on Play', async () => {
  mockData = page([film('s3')], []);
  const t = await open();
  expect([row(t, 'New').props.claims, btn(t, 'home.hero.play').props.hasTVPreferredFocus]).toEqual([false, true]);
});

test('nothing to suggest: no large picture and no buttons, it opens on the first shelf, and UP leads to the rail', async () => {
  mockData = page([], []);
  const t = await open();
  expect([row(t, 'New').props.claims, btn(t, 'home.hero.play')]).toEqual([true, undefined]);
  await act(async () => row(t, 'New').props.onItemFocus(film('n1'), 0));
  mockKey({eventType: 'up'});
  expect(mockRail).toBe(1);
});

test('the first answer comes to a Home that is already up: the focus goes to the same place', async () => {
  mockData = null;
  const t = await open();
  expect(btn(t, 'home.switchprofile').props.hasTVPreferredFocus).toBe(true);
  mockData = page([film('s4')], []);
  await act(async () => t.update(el()));
  expect([row(t, 'New').props.claims, btn(t, 'home.hero.play').props.hasTVPreferredFocus]).toEqual([false, true]);
});

test('walking along the shelves leaves the suggestion where it is; Back from further down goes to the door, from there it leaves', async () => {
  mockData = page([film('s5'), film('s6')], [begun]);
  const t = await open();
  const name = () => t.root.findAll(n => typeof n.props.name === 'string' && 'imdb' in n.props)[0].props.name;
  const was = name();
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(begun, 0));
  expect([name(), mockBack()]).toEqual([was, false]);
  await act(async () => row(t, 'New').props.onItemFocus(film('n1'), 1));
  expect([name(), mockBack(), mockFocused]).toEqual([was, true, ['Continue Watching']]);
});

test('Play: a film that is here starts; one that is not opens its page, which gets it. Once, however fast it is pressed', async () => {
  mockData = page([film('here')], [begun]);
  let t = await open();
  await act(async () => (btn(t, 'home.hero.play').props.onPress(), btn(t, 'home.hero.play').props.onPress()));
  expect(push.mock.calls).toEqual([['Player', {id: 'here', title: 'here', epTitle: undefined}]]);
  push.mockClear();
  clock += 10_000;
  mockData = page([film('away', {source: 'stream'})], [begun]);
  t = await open();
  await act(async () => btn(t, 'home.hero.play').props.onPress());
  expect(push.mock.calls[0]).toMatchObject(['Detail', {item: {id: 'away'}, save: true}]);
});

test('its menu: another one, and not for me; no second Play', async () => {
  mockData = page([film('m1'), film('m2')], [begun]);
  const t = await open();
  btn(t, 'home.hero.more').props.onPress();
  expect(mockPeeks[0][2]).toMatchObject({lead: true, listed: true, onAnother: expect.any(Function), onDismiss: expect.any(Function)});
  const on = mockPeeks[0][0].id;
  await act(async () => mockPeeks[0][2].onAnother());
  btn(t, 'home.hero.more').props.onPress();
  expect(mockPeeks[1][0].id).not.toBe(on);
});

test('a new answer puts another title first in Continue Watching: only while nobody has touched the remote', async () => {
  mockData = page([film('s7')], [begun]);
  const t = await open();
  const follows = () => row(t, 'Continue Watching').props.follows();
  expect(follows()).toBe(false); // (the focus is not there yet)
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(begun, 0));
  expect(follows()).toBe(true);
  mockKey({eventType: 'right'});
  expect(follows()).toBe(false);
});
