// The TV's page of a series of films (src/screens/Franchise.tsx): its posters.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('react-native', () => ({...jest.requireActual('react-native'), FlatList: 'FlatList', ActivityIndicator: 'ActivityIndicator'}));
for (const c of ['Btn', 'NavRail', 'Page', 'Words']) jest.mock(`../../src/components/${c}`, () => ({__esModule: true, default: 'Host'}));
jest.mock('../../src/components/States', () => ({ErrorState: 'ErrorState'}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}, useIsLive: () => true}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
import Franchise from '../../src/screens/Franchise';
import {api, HeroItem, setBaseUrl} from '../../src/api';
import {cardArt} from '../../src/cardArt';

test('a film of the series is numbered on its card, and its poster is looked for by its name', async () => {
  setBaseUrl('http://h:4000');
  const entry = {imdbId: 'tt0371746', type: 'movie', title: 'Iron Man', year: 2008, position: 1, state: 'none', cover: null, poster: null};
  jest.spyOn(api, 'franchise').mockResolvedValue({id: 'mcu', name: 'Marvel', orders: [], entries: [entry]} as never);
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(React.createElement(Franchise as React.ComponentType<object>, {navigation: {}, route: {params: {id: 'mcu'}}} as object));
  });
  const [film] = r.root.find(n => (n.type as unknown) === 'FlatList').props.data as HeroItem[];
  expect(film.title).toBe('1. Iron Man');
  expect(cardArt(film).src?.uri).toBe('http://h:4000/img/poster/tt0371746?type=movie&t=Iron%20Man&y=2008&w=256');
  act(() => r.unmount());
});
