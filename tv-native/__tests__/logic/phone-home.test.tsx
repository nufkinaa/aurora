// The phone's Home: what its one button does, and that the page survives being left and looked at again.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockFocused = true;
let mockData: object;
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    FlatList: (p: Record<string, any>) => R.createElement(R.Fragment, null, p.ListHeaderComponent, p.data.map((item: any, index: number) => R.createElement(R.Fragment, {key: item.id}, p.renderItem({item, index})))),
    useWindowDimensions: () => ({width: 390, height: 844}),
  };
});
jest.mock('@react-navigation/native', () => ({useIsFocused: () => mockFocused}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/useHome', () => ({useHome: () => ({data: mockData, error: null, retry: () => {}, remove: () => {}, viewMoved: () => {}})}));
const mockNav = {push: jest.fn(), isFocused: () => mockFocused};
jest.mock('../../src/phone/nav', () => ({usePNav: () => mockNav, pushPhone: () => {}}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/phone/ui/Hero', () => ({...mockHost('Hero'), useHeroHeight: () => 600, useSideways: () => false}));
jest.mock('../../src/phone/ui/Btn', () => mockHost('Btn'));
jest.mock('../../src/phone/ui/Shelf', () => mockHost('Shelf'));
jest.mock('../../src/phone/ui/Note', () => mockHost('Note'));
jest.mock('../../src/phone/ui/Empty', () => mockHost('Empty'));
jest.mock('../../src/phone/ui/Bone', () => ({...mockHost('Bone'), BoneShelf: () => null}));
jest.mock('../../src/phone/ui/Top', () => ({...mockHost('Top'), useBarBottom: () => 90, useTop: () => ({onScroll: () => {}})}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 80}));

import Home from '../../src/phone/screens/Home';
import {setTab} from '../../src/phone/tabs';

(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame = () => 0;
const half = {position: 600, duration: 1200};
const rows = (...items: object[]) => ({hero: [], rows: [{id: 'continue', title: 'Continue watching', items}]});
const open = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<Home />);
  });
  return tree;
};
const press = (tree: TestRenderer.ReactTestRenderer) => act(async () => tree.root.findByProps({uiId: 'home.hero.play'}).props.onPress());
let clock = 1000;
beforeEach(() => {
  mockFocused = true;
  mockNav.push.mockClear();
  jest.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
  clock += 10000;
});
afterEach(() => jest.restoreAllMocks());

test('Resume plays the episode you are in, once however fast it is pressed', async () => {
  mockData = rows({id: 'e2', showId: 's1', showTitle: 'Ted', title: 'Two', season: 1, episode: 2, inLibrary: 'e2', progress: half});
  const tree = await open();
  await press(tree);
  await press(tree);
  expect(mockNav.push).toHaveBeenCalledTimes(1);
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Player', {id: 'e2'}]);
});

test('a film that is on the server plays; one that is not opens its page', async () => {
  mockData = rows({id: 'm1', type: 'movie', title: 'Here', progress: half});
  await press(await open());
  expect(mockNav.push.mock.calls[0]).toMatchObject(['Player', {id: 'm1'}]);
  mockNav.push.mockClear();
  clock += 10000;
  mockData = rows({id: 'tt1', imdbId: 'tt1', source: 'stream', type: 'movie', title: 'Away', progress: half});
  await press(await open());
  expect(mockNav.push.mock.calls[0][0]).toBe('Detail');
});

test('the page is whole after another page or another tab was up', async () => {
  mockData = rows({id: 'm1', type: 'movie', title: 'Here', progress: half});
  const tree = await open();
  for (const [focus, tab] of [[false, 'home'], [true, 'browse'], [false, 'you'], [true, 'home']] as const) {
    mockFocused = focus;
    await act(async () => {
      setTab(tab);
      tree.update(<Home />);
    });
    await act(async () => tree.update(<Home />));
  }
  expect(tree.root.findByProps({uiId: 'home.hero.play'}).props.label).toBe('Resume');
});
