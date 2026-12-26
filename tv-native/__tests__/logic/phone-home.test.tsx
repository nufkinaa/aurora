// The phone's Home: what its one button does, and that the page survives being left and looked at again.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockFocused = true;
let mockData: object;
let mockSize = {width: 390, height: 844, fontScale: 1};
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    FlatList: (p: Record<string, any>) => R.createElement(R.Fragment, null, p.ListHeaderComponent, p.data.map((item: any, index: number) => R.createElement(R.Fragment, {key: item.id}, p.renderItem({item, index})))),
    useWindowDimensions: () => mockSize,
  };
});
jest.mock('@react-navigation/native', () => ({useIsFocused: () => mockFocused}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => {
  const [audience, asOf] = [{current: 'all'}, {current: 0}];
  return {useHome: () => ({data: mockData, audience, asOf, begun: () => {}, error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}})};
});
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
const mockNav = {push: jest.fn(), isFocused: () => mockFocused};
jest.mock('../../src/phone/nav', () => ({usePNav: () => mockNav, pushPhone: () => {}}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/phone/ui/Hero', () => ({...mockHost('Hero'), heroArt: () => null, nameArt: () => null, useHomeHero: () => () => ({h: 500, low: false, story: true}), useSideways: () => false}));
jest.mock('../../src/phone/ui/Btn', () => mockHost('Btn'));
jest.mock('../../src/phone/ui/Shelf', () => mockHost('Shelf'));
jest.mock('../../src/phone/ui/Note', () => mockHost('Note'));
jest.mock('../../src/phone/ui/Empty', () => mockHost('Empty'));
jest.mock('../../src/phone/ui/Bone', () => ({...mockHost('Bone'), BoneShelf: () => null}));
jest.mock('../../src/phone/ui/Top', () => ({...mockHost('Top'), useBarBottom: () => 90, useTop: () => ({onScroll: () => {}})}));
jest.mock('../../src/phone/ui/sides', () => ({useSides: () => ({left: 0, right: 0, width: 390, out: null, list: null, inList: null})}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 80}));

import Home from '../../src/phone/screens/Home';
import {setTab} from '../../src/phone/tabs';

(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = () => 0;
const half = {position: 600, duration: 1200};
const film = (id: string, more: object = {}) => ({id, imdbId: `tt-${id}`, type: 'movie', title: id, source: 'downloaded', ...more});
const page = (hero: object[], ...watching: object[]) => ({hero, rows: watching.length ? [{id: 'continue', title: 'Continue Watching', items: watching}] : []});
const open = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<Home />);
  });
  return tree;
};
const hero = (tree: TestRenderer.ReactTestRenderer) => tree.root.findByType('Hero' as never).props;
const shelf = (tree: TestRenderer.ReactTestRenderer) => tree.root.findByType('Shelf' as never).props;
const press = (tree: TestRenderer.ReactTestRenderer) => act(async () => tree.root.findByProps({uiId: 'home.hero.play'}).props.onPress());
declare const performance: {now: () => number};
let clock = 1000;
beforeEach(() => {
  mockFocused = true;
  mockNav.push.mockClear();
  jest.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
  jest.spyOn(performance, 'now').mockImplementation(() => (clock += 1));
  clock += 10000;
});
afterEach(() => jest.restoreAllMocks());

test('the large picture is a suggestion, never what is begun; that is the first row, whole', async () => {
  const mine = film('begun', {progress: half});
  mockData = page([mine, film('s1', {why: 'You keep coming back to first contact', year: 2016, rating: 7.9})], mine, film('other', {progress: half}));
  const tree = await open();
  expect(hero(tree)).toMatchObject({item: {id: 's1'}, why: 'You keep coming back to first contact', facts: [{score: '7.9'}, '2016', {here: 'On the server'}]});
  expect([shelf(tree).going, shelf(tree).items.map((i: {id: string}) => i.id)]).toEqual([true, ['begun', 'other']]);
});

test('a card in Continue Watching plays the episode you are in, once however fast it is pressed', async () => {
  const e = {id: 'e2', showId: 's1', showTitle: 'Ted', title: 'Two', season: 1, episode: 2, inLibrary: 'e2', progress: half};
  mockData = page([film('s2')], e);
  const tree = await open();
  await act(async () => (shelf(tree).onPress(e), shelf(tree).onPress(e)));
  expect(mockNav.push).toHaveBeenCalledTimes(1);
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Player', {id: 'e2'}]);
});

test('Play: a film that is here starts; one that is not opens its page, which gets it', async () => {
  mockData = page([film('here')]);
  await press(await open());
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Player', {id: 'here'}]);
  mockNav.push.mockClear();
  clock += 10000;
  mockData = page([film('away', {source: 'stream'})]);
  await press(await open());
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Detail', {item: {id: 'away'}, save: true}]);
});

test('the word Play has room on every phone, and nothing beside it is missing', async () => {
  const room: Record<string, number> = {};
  for (const [width, fontScale] of [[320, 1.3], [320, 1], [359, 1], [360, 1], [360, 1.3], [380, 1.3], [384, 1], [384, 1.3]]) {
    mockSize = {width, height: 700, fontScale};
    mockData = page([film('s1', {imdbId: 'tt1'})]);
    const tree = await open();
    const all = tree.root.findAll(n => String(n.type) === 'Btn');
    expect(all.map(b => b.props.uiId)).toEqual(['play', 'details', 'mylist', 'more'].map(x => `home.hero.${x}`));
    // (Btn.tsx's own sizes; the words as they came out on the phone)
    const letters = Math.min(fontScale, 1.25);
    const wide = (b: any) => (b.props.label ? (b.props.style || fontScale > 1.1 ? 28 : 52) + 60 * letters : b.props.style?.width ?? 54);
    room[`${width} ${fontScale}`] = width - 36 - 30 - all.slice(1).reduce((n, b) => n + wide(b), 0) - (28 + 20 + 10 + 37 * letters);
  }
  mockSize = {width: 390, height: 844, fontScale: 1};
  for (const [on, left] of Object.entries(room)) expect([on, left >= 0]).toEqual([on, true]);
});

test('nobody touches it: it goes on to the next suggestion, and a touch stops it', async () => {
  jest.useFakeTimers();
  mockData = page([film('p1'), film('p2'), film('p3')], film('m1', {progress: half}));
  const tree = await open();
  const wait = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
  expect(hero(tree).item.id).toBe('p1');
  await wait(10000);
  expect([hero(tree).item.id, shelf(tree).items[0].id]).toEqual(['p2', 'm1']);
  await act(async () => tree.root.findAll(n => typeof n.props.onTouchStart === 'function')[0].props.onTouchStart());
  await wait(60000);
  expect(hero(tree).item.id).toBe('p2');
  await press(tree);
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Player', {id: 'p2'}]);
  jest.useRealTimers();
});

test('the page is whole after another page or another tab was up', async () => {
  mockData = page([film('s3')], film('m1', {progress: half}));
  const tree = await open();
  for (const [focus, tab] of [[false, 'home'], [true, 'browse'], [false, 'you'], [true, 'home']] as const) {
    mockFocused = focus;
    await act(async () => {
      setTab(tab);
      tree.update(<Home />);
    });
    await act(async () => tree.update(<Home />));
  }
  expect(tree.root.findByProps({uiId: 'home.hero.play'}).props.label).toBe('Play');
});
