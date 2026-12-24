// The name in the large picture (HomeHero.tsx Name): drawn when the title has a drawn one, never missing while that
// is on its way; one that did not come this time is asked for again, one that does not exist is not.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('../../src/specs/AuroraHeroArtNativeComponent', () => ({__esModule: true, default: () => null, Commands: {}}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Ends', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/HeroTrailer', () => ({HeroFilm: () => null, useFilm: () => null}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useListed', () => ({useListed: () => ({listed: false, toggle: () => {}})}));
jest.mock('../../src/cardArt', () => ({...jest.requireActual('../../src/cardArt'), logoArt: (id: string | null) => (id ? {uri: `logo/${id}`} : null)}));

import {Name} from '../../src/components/HomeHero';

let tree: TestRenderer.ReactTestRenderer;
const el = (name: string, imdb: string | null) => <Name name={name} imdb={imdb} />;
const show = (name: string, imdb: string | null) => act(async () => void (tree = TestRenderer.create(el(name, imdb))));
const turn = (name: string, imdb: string | null) => act(async () => tree.update(el(name, imdb)));
const typed = () => tree.root.findAllByType('Text' as never).map(t => t.children.join(''));
const picture = () => tree.root.findAllByType('Image' as never)[0];
const comes = (width: number, height: number) => act(async () => picture().props.onLoad({nativeEvent: {source: {width, height}}}));
const fail = (error: string) => act(async () => picture().props.onError({nativeEvent: {error}}));
const http = (code: number) => `Unexpected HTTP code Response{protocol=http/1.1, code=${code}, message=X, url=http://tv/logo}`;
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

test('a drawn name that takes its time: the typed one stands there until it comes', async () => {
  await show('The Lion King', 'tt1');
  await pass(500);
  expect(typed()).toEqual([]);
  await pass(500);
  expect(typed()).toEqual(['The Lion King']);
  await comes(640, 200);
  expect(typed()).toEqual([]);
  // the next title has its own patience
  await turn('Dune', 'tt2');
  expect(typed()).toEqual([]);
  await pass(1000);
  expect(typed()).toEqual(['Dune']);
});

test('no drawn name: typed at once', async () => {
  await show('Dune', null);
  expect(typed()).toEqual(['Dune']);
});

test.each([['the server was still fetching it', http(502)], ['the server was starting again', 'Failed to connect to /10.0.0.2:4000'], ['the line was slow', 'timeout']])('%s: in type now, asked for again the next time', async (_, error) => {
  const imdb = `tt${error.length}00`;
  await show('Arrival', imdb);
  await fail(error);
  expect(typed()).toEqual(['Arrival']);
  // (it stays in type while it is on the screen)
  await turn('Arrival', imdb);
  expect(typed()).toEqual(['Arrival']);
  await act(async () => tree.unmount());
  await show('Arrival', imdb);
  await comes(780, 236);
  expect(typed()).toEqual([]);
  expect(picture().props.style).toEqual({width: 390, height: 118});
});

test('another title and back, on the same first screen: asked for again as well', async () => {
  await show('Arrival', 'tt11');
  await fail('timeout');
  await turn('Heat', 'tt12');
  expect(picture().props.source.uri).toBe('logo/tt12');
  await turn('Arrival', 'tt11');
  expect(picture().props.source.uri).toBe('logo/tt11');
});

test('there is none (404): in type from then on, without asking', async () => {
  await show('Arrival', 'tt404');
  await fail(http(404));
  await act(async () => tree.unmount());
  await show('Arrival', 'tt404');
  expect(picture()).toBeUndefined();
  expect(typed()).toEqual(['Arrival']);
});
