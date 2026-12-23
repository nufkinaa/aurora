// The name in the large picture: drawn when the title has a drawn one, and never missing while that is on its way.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('../../src/specs/AuroraHeroArtNativeComponent', () => ({__esModule: true, default: () => null, Commands: {}}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({HeroFilm: () => null, useFilm: () => null}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
jest.mock('../../src/cardArt', () => ({...jest.requireActual('../../src/cardArt'), logoArt: (id: string | null) => (id ? {uri: `logo/${id}`} : null)}));

import {Name} from '../../src/components/HomeHero';

let tree: TestRenderer.ReactTestRenderer;
const typed = () => tree.root.findAllByType('Text' as never).map(t => t.children.join(''));
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

test('a drawn name that takes its time: the typed one stands there until it comes', async () => {
  await act(async () => void (tree = TestRenderer.create(<Name name="The Lion King" imdb="tt1" />)));
  await pass(500);
  expect(typed()).toEqual([]);
  await pass(500);
  expect(typed()).toEqual(['The Lion King']);
  await act(async () => tree.root.findByType('Image' as never).props.onLoad({nativeEvent: {source: {width: 640, height: 200}}}));
  expect(typed()).toEqual([]);
  // the next title has its own patience
  await act(async () => tree.update(<Name name="Dune" imdb="tt2" />));
  expect(typed()).toEqual([]);
  await pass(1000);
  expect(typed()).toEqual(['Dune']);
});

test('no drawn name: typed at once', async () => {
  await act(async () => void (tree = TestRenderer.create(<Name name="Dune" imdb={null} />)));
  expect(typed()).toEqual(['Dune']);
});
