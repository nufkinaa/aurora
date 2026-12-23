// A title's drawn name (HomeHero.tsx Name): one that did not come this time is asked for again, one that does not
// exist is not.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), artPath: (u: string) => u, imgSrc: (u: string) => ({uri: u})}));
jest.mock('../../src/cardArt', () => ({heroArt: () => null, HERO_PX: 1920, sizedArt: () => null, logoArt: (imdb: string | null) => (imdb ? {uri: `http://tv/logo/${imdb}`} : null)}));
jest.mock('../../src/components/HeroTrailer', () => ({HeroFilm: () => null, useFilm: () => null}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Ends', () => ({__esModule: true, default: () => null}));

import {Name} from '../../src/components/HomeHero';

type Any = any;
let tree: TestRenderer.ReactTestRenderer;
const show = async (imdb: string) => act(async () => void (tree = TestRenderer.create(<Name name="Arrival" imdb={imdb} />)));
const picture = () => tree.root.findAll(n => (n.type as Any) === 'Image')[0];
const type = () => tree.root.findAll(n => (n.type as Any) === 'Text').length > 0;
const fail = (error: string) => act(async () => void picture().props.onError({nativeEvent: {error}}));
const http = (code: number) => `Unexpected HTTP code Response{protocol=http/1.1, code=${code}, message=X, url=http://tv/logo}`;

test.each([['the server was still fetching it', http(502)], ['the server was starting again', 'Failed to connect to /10.0.0.2:4000'], ['the line was slow', 'timeout']])('%s: in type now, asked for again the next time', async (_, error) => {
  const imdb = `tt${error.length}00`;
  await show(imdb);
  await fail(error);
  expect(type()).toBe(true);
  // (it stays in type while it is on the screen)
  await act(async () => tree.update(<Name name="Arrival" imdb={imdb} />));
  expect(type()).toBe(true);
  await act(async () => tree.unmount());
  await show(imdb);
  expect(picture()).toBeTruthy();
  await act(async () => void picture().props.onLoad({nativeEvent: {source: {width: 780, height: 236}}}));
  expect(picture().props.style).toEqual({width: 390, height: 118});
});

test('another title and back, on the same first screen: asked for again as well', async () => {
  await show('tt1');
  await fail('timeout');
  await act(async () => tree.update(<Name name="Heat" imdb="tt2" />));
  expect(picture().props.source.uri).toBe('http://tv/logo/tt2');
  await act(async () => tree.update(<Name name="Arrival" imdb="tt1" />));
  expect(picture().props.source.uri).toBe('http://tv/logo/tt1');
});

test('there is none (404): in type from then on, without asking', async () => {
  await show('tt404');
  await fail(http(404));
  await act(async () => tree.unmount());
  await show('tt404');
  expect(picture()).toBeUndefined();
  expect(type()).toBe(true);
});
