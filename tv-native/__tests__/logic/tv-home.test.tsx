// The TV's Home (screens/Home.tsx): where the focus is as it opens, what its large picture is, and what its
// buttons do. (A Home made hidden while the server is asked has to be whole then: it once came up without its title.)
import React, {Activity} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockKey: (e: {eventType: string}) => void = () => {};
let mockBack: () => boolean = () => false;
let mockData: object | null;
let mockLive = true;
let mockBegun: object | null = null;
let mockParties: object[] = [];
const mockFocused: string[] = [];
const mockPeeks: any[] = [];
let mockRail = 0;
let mockFallback: {current: {requestTVFocus?: () => void} | null} = {current: null};
const mockSettled: (() => void)[] = [];
const mockWarmed: {id: string}[] = [];
const mockMenu = jest.fn();
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  BackHandler: {addEventListener: (_: string, fn: () => boolean) => ((mockBack = fn), {remove: () => {}})},
}));
jest.mock('@react-navigation/native', () => ({StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: () => {}})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => {
  const R = jest.requireActual('react');
  const [audience, asOf] = [{current: 'all'}, {current: 0}];
  const useHome = () => {
    const [, draw] = R.useState(0);
    const begun = (i: {id: string}) => {
      mockData = mockPage((mockData as {hero: object[]}).hero, [(mockBegun = i), mockWatching]);
      draw((n: number) => n + 1);
    };
    return {data: mockData, audience, asOf, begun, error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}};
  };
  return {useHome};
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
jest.mock('../../src/components/NavRail', () => ({__esModule: true, askWhoElse: () => {}, default: () => (jest.requireActual('react').useEffect(() => mockMenu(), []), null)}));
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
  useUnderPanel: () => false,
  requestRailOpen: () => void mockRail++,
  useFocusFallback: (ref: typeof mockFallback) => void (mockFallback = ref),
  useIsLive: () => mockLive,
  useTVKeys: (fn: typeof mockKey) => void (mockKey = fn),
  focusJustMoved: () => false,
}));
jest.mock('../../src/settle', () => ({...jest.requireActual('../../src/settle'), whenSettled: (fn: () => void) => (mockSettled.push(fn), () => {})}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => false, openPeek: (...a: unknown[]) => void mockPeeks.push(a)}));
jest.mock('../../src/toast', () => ({UNDO_MS: 9000, showToast: () => {}, showUndo: (_: string, undo: () => void) => ({undo})}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
jest.mock('../../src/useParties', () => ({useParties: () => mockParties}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: (i: {id: string}) => void mockWarmed.push(i), warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({glance: () => () => {}, measureOnce: () => () => {}, measured: () => true, isLite: () => false, readsAloud: async () => false}));

import {api} from '../../src/api';
import {notePlayed} from '../../src/playedHere';
import Home from '../../src/screens/Home';

(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = () => 1;
(globalThis as {cancelAnimationFrame?: unknown}).cancelAnimationFrame = () => {};
const film = (id: string, more: object = {}) => ({id, imdbId: `tt-${id}`, type: 'movie', title: id, source: 'downloaded', why: 'Because', ...more});
const begun = film('begun', {progress: {position: 600, duration: 1200}});
const page = (hero: object[], watching: object[]) => ({hero, rows: [...(watching.length ? [{id: 'continue', title: 'Continue Watching', items: watching}] : []), {id: 'new', title: 'New', items: [film('n1')]}]});
const [mockPage, mockWatching] = [page, begun];
const push = jest.fn();
const nav = {push, isFocused: () => true, addListener: () => () => {}} as never;
const el = () => <Home navigation={nav} route={{} as never} />;
const open = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(el())));
  return tree;
};
type Tree = TestRenderer.ReactTestRenderer;
const btn = (t: Tree, id: string) => t.root.findAll(n => (n.type as unknown) === 'Btn' && n.props.uiId === id)[0];
const row = (t: Tree, title: string) => t.root.findAll(n => (n.type as unknown) === 'Row' && n.props.title === title)[0];
const name = (t: Tree) => t.root.findAll(n => typeof n.props.name === 'string' && 'imdb' in n.props)[0]?.props.name;
let clock = 1000;
beforeEach(() => {
  mockFocused.length = mockPeeks.length = mockWarmed.length = mockRail = 0;
  mockLive = true;
  mockBegun = null;
  mockParties = [];
  push.mockClear();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  clock += 60_000;
});
afterEach(() => jest.restoreAllMocks());

test('a Home nobody sees yet already has the title of its first screen', async () => {
  mockData = page([film('hidden')], [begun]);
  let tree!: Tree;
  await act(async () => void (tree = TestRenderer.create(<Activity mode="hidden">{el()}</Activity>)));
  expect(name(tree)).toBe('hidden');
});

test('it opens on the first card of Continue Watching, under a suggestion that is not in it', async () => {
  mockData = page([begun, film('s1'), film('s2')], [begun]);
  const t = await open();
  expect(row(t, 'Continue Watching').props.claims).toBe(true);
  expect(btn(t, 'home.hero.play').props.hasTVPreferredFocus).toBe(false);
  expect(name(t)).toBe('s1');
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
  const was = name(t);
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(begun, 0));
  expect([name(t), mockBack()]).toEqual([was, false]);
  await act(async () => row(t, 'New').props.onItemFocus(film('n1'), 1));
  expect([name(t), mockBack(), mockFocused]).toEqual([was, true, ['Continue Watching']]);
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
  clock += 1000;
  btn(t, 'home.hero.more').props.onPress();
  expect(mockPeeks[1][0].id).not.toBe(on);
});

describe('Undo beside its menu, after Not for me', () => {
  const said: (string | null)[] = [];
  const dismissed = async () => {
    said.length = 0;
    jest.spyOn(api, 'tasteAnswer').mockImplementation(async (_p, b) => (said.push((b as {verdict: string | null}).verdict), {}) as never);
    mockData = page([film('u1'), film('u2'), film('u3')], [begun]);
    const t = await open();
    const was = name(t);
    btn(t, 'home.hero.more').props.onPress();
    await act(async () => mockPeeks[0][2].onDismiss());
    return {t, was};
  };
  const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  beforeEach(() => void jest.useFakeTimers({doNotFake: ['Date']}));
  afterEach(() => void jest.useRealTimers());

  test('it takes no focus; pressed, the title is back and the focus is on the button beside it', async () => {
    const {t, was} = await dismissed();
    expect([name(t) === was, btn(t, 'home.hero.undo').props.hasTVPreferredFocus, mockFocused]).toEqual([false, undefined, []]);
    await act(async () => btn(t, 'home.hero.undo').props.onPress());
    expect([name(t), said, mockFocused, btn(t, 'home.hero.undo')]).toEqual([was, ['nope', null], ['home.hero.more'], undefined]);
  });
  test('it goes by itself, but not from under the focus', async () => {
    const {t} = await dismissed();
    await wait(8000);
    await act(async () => btn(t, 'home.hero.undo').props.onFocusChange(true));
    await wait(60_000);
    expect(btn(t, 'home.hero.undo')).toBeDefined();
    await act(async () => btn(t, 'home.hero.undo').props.onFocusChange(false));
    expect(btn(t, 'home.hero.undo')).toBeUndefined();
    const other = (await dismissed()).t;
    await wait(9100);
    expect(btn(other, 'home.hero.undo')).toBeUndefined();
  });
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

test('back from the suggestion they watched a part of: it is the first card at once, and the ring is on it', async () => {
  mockData = page([film('p1'), film('p2')], [begun]);
  const t = await open();
  await act(async () => btn(t, 'home.hero.play').props.onPress());
  const on = push.mock.calls[0][1].id;
  mockLive = false;
  await act(async () => t.update(el()));
  clock += 600_000;
  notePlayed(on, 600, 6000);
  mockLive = true;
  await act(async () => t.update(el()));
  expect(mockBegun).toMatchObject({id: on, progress: {position: 600}});
  expect(name(t)).not.toBe(on);
  expect(row(t, 'Continue Watching').props.items[0].id).toBe(on);
  expect(mockFocused).toEqual(['Continue Watching first']);
});

test('nothing to suggest and a watch party: its button is there', async () => {
  mockParties = [{code: 'x', host: 'Dana', title: 'Dune', mine: false}];
  mockData = page([], [begun]);
  const t = await open();
  expect([btn(t, 'home.hero.party').props.label, btn(t, 'home.hero.play')]).toEqual(['Join Dana: Dune', undefined]);
});

test('the last suggestion is put away: what loses the focus finds the shelf', async () => {
  jest.spyOn(api, 'tasteAnswer').mockImplementation(async () => ({}) as never);
  mockData = page([film('only')], []);
  const t = await open();
  await act(async () => (btn(t, 'home.hero.more').props.onPress(), mockPeeks[0][2].onDismiss()));
  expect(btn(t, 'home.hero.play')).toBeUndefined();
  mockFallback.current!.requestTVFocus!();
  expect(mockFocused).toEqual(['New']);
});

test('the words beside Continue Watching follow a new answer', async () => {
  const at = (position: number, updatedAt: number) => film('e', {type: 'episode', showId: 's', seriesKey: 'k', season: 1, episode: 2, title: `Name ${updatedAt}`, showTitle: 'Show', progress: {position, duration: 6000, updatedAt}});
  mockData = page([film('q1')], [at(600, 1)]);
  const t = await open();
  const says = async () => {
    let beside!: Tree;
    await act(async () => void (beside = TestRenderer.create(row(t, 'Continue Watching').props.aside)));
    return JSON.stringify(beside.toJSON());
  };
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(at(600, 1), 0));
  await act(async () => mockSettled.splice(0).forEach(f => f()));
  expect(await says()).toContain('Name 1');
  mockData = page([film('q1')], [at(900, 2)]);
  await act(async () => t.update(el()));
  expect(await says()).toContain('Name 2');
});

test('Continue Watching comes in above the shelf they stand on: the page keeps that shelf in its place', async () => {
  mockData = page([film('v1')], []);
  const t = await open();
  let targets: number[] = []; // (where the column goes by itself for each shelf)
  t.root.findAll(n => (n.type as unknown) === 'Column')[0].props.api.current = {setTargets: (to: number[]) => (targets = to)};
  const lies = (title: string, y: number, height: number) => {
    let n: TestRenderer.ReactTestInstance | null = row(t, title);
    while (n && !n.props.onLayout) n = n.parent;
    n!.props.onLayout({nativeEvent: {layout: {y, height}}});
  };
  lies('New', 415, 260);
  await act(async () => row(t, 'New').props.onItemFocus(film('n1'), 0));
  mockData = page([film('v1')], [begun]);
  await act(async () => t.update(el()));
  lies('Continue Watching', 415, 230);
  lies('New', 645, 260);
  t.root.findAll(n => (n.type as unknown) === 'Column')[0].props.onLayout({nativeEvent: {layout: {height: 2000}}});
  expect(targets[1]).toBeLessThan(-300);
  expect([0, 1].map(i => row(t, 'New').props.holdsFocus(i))).toEqual([false, true]);
});

test('focus on a button of the suggestion: what the press needs is read, as for a card. Not on one about something else', async () => {
  mockParties = [{code: 'x', host: 'Dana', title: 'Dune', mine: false}];
  mockData = page([film('w1')], [begun]);
  const t = await open();
  await act(async () => btn(t, 'home.hero.party').props.onFocusChange(true));
  expect(mockWarmed).toEqual([]);
  await act(async () => btn(t, 'home.hero.play').props.onFocusChange(true));
  expect(mockWarmed.map(i => i.id)).toEqual(['w1']);
});

test('a menu opened while Home loads is the one Home has when it comes', async () => {
  mockData = null;
  mockMenu.mockClear();
  const t = await open();
  mockData = page([film('w2')], [begun]);
  await act(async () => t.update(el()));
  expect(name(t)).toBe('w2');
  expect(mockMenu).toHaveBeenCalledTimes(1);
});

test('a new answer while the ring is on its way to the next card: the words of that one still come', async () => {
  const [one, two] = ['one', 'two'].map(i => film(i, {type: 'episode', showId: i, seriesKey: i, season: 1, episode: 2, title: `Name ${i}`, showTitle: i, progress: {position: 600, duration: 6000, updatedAt: 1}}));
  mockData = page([film('q1')], [one, two]);
  const t = await open();
  const rest = () => act(async () => mockSettled.splice(0).forEach(f => f()));
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(one, 0));
  await rest();
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(two, 0));
  mockData = page([film('q1')], [{...one}, {...two}]);
  await act(async () => t.update(el()));
  await rest();
  let beside!: Tree;
  await act(async () => void (beside = TestRenderer.create(row(t, 'Continue Watching').props.aside)));
  expect(JSON.stringify(beside.toJSON())).toContain('Name two');
});
// (away from a near end by Back: "Continue Watching  Who Are You?, ends 6:12" stayed over the card of episode 2)
test('back from an episode: the new answer comes while the ring is still on its way to the card, and the words are about the next one', async () => {
  const card = (episode: number, more: object) => film(`e${episode}`, {type: 'episode', showId: 's', seriesKey: 'k', season: 1, episode, title: `Name ${episode}`, showTitle: 'Show', ...more});
  const first = card(1, {progress: {position: 2700, duration: 3108, updatedAt: 1}});
  mockData = page([film('q1')], [first]);
  const t = await open();
  const rest = () => act(async () => mockSettled.splice(0).forEach(f => f()));
  await act(async () => row(t, 'Continue Watching').props.onItemFocus(first, 0));
  await rest();
  await act(async () => row(t, 'Continue Watching').props.onItemFocus({...first}, 0));
  mockData = page([film('q1')], [card(2, {upNext: true, duration: 3108})]);
  await act(async () => t.update(el()));
  await rest();
  let beside!: Tree;
  await act(async () => void (beside = TestRenderer.create(row(t, 'Continue Watching').props.aside)));
  expect(JSON.stringify(beside.toJSON())).toContain('Name 2');
});
