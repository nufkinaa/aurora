// Movies and Shows when the catalogue is slow to answer: the page begins with what is on the server, instead of
// empty tiles for as long as it takes; the catalogue's posters come after them. And when it never answers.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockPage: Promise<unknown>;
let mockNext: Promise<unknown> | null = null;
let mockLate = 0;
jest.mock('../../src/api', () => ({
  api: {
    shelf: async () => (await new Promise<void>(r => setTimeout(r, mockLate)), [1, 2, 3]).map(n => ({id: `f${n}`, type: 'movie', title: `Here ${n}`, imdbId: `tt9${n}`, addedAt: n, source: 'downloaded'})),
    catalog: ({page}: {page: number}) => (page && mockNext) || mockPage,
    state: async () => null,
  },
}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/focus', () => ({useIsLive: () => true}));
jest.mock('../../src/motion', () => ({defer: (fn: () => void) => fn()}));
import {clearProfileCaches} from '../../src/profileScope';
import {useBrowse} from '../../src/useBrowse';

let got: ReturnType<typeof useBrowse>;
const Page = ({kind}: {kind: 'movie' | 'show'}) => {
  got = useBrowse(kind, 'p1');
  return null;
};
const names = () => got.shown.items.map(i => i.title);
const pass = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
const page = {items: [{type: 'movie', title: 'Far 1', imdbId: 'tt11'}, {type: 'movie', title: 'Here 3', imdbId: 'tt93', inLibrary: 'f3'}], hasMore: true};

beforeEach(() => {
  jest.useFakeTimers();
  mockNext = null;
  mockLate = 0;
});
afterEach(() => jest.useRealTimers());

test('a slow catalogue: what is here stands after a second, and nothing of it moves when the rest comes', async () => {
  let answer: (v: unknown) => void = () => {};
  mockPage = new Promise(done => (answer = done));
  await act(async () => void TestRenderer.create(<Page kind="movie" />));
  await pass(500);
  expect(got.shown.state).toBe('first');
  await pass(700);
  expect(names()).toEqual(['Here 3', 'Here 2', 'Here 1']);
  expect(got.shown.state).toBe('more');
  await act(async () => answer(page));
  await pass(10);
  expect(names()).toEqual(['Here 3', 'Here 2', 'Here 1', 'Far 1']);
  expect(got.shown.state).toBe('ready');
});

test('one that never answers: what is here stays, and it is said', async () => {
  let fail: (e: Error) => void = () => {};
  mockPage = new Promise((_, no) => (fail = no));
  await act(async () => void TestRenderer.create(<Page kind="show" />));
  await pass(1200);
  await act(async () => fail(new Error('no')));
  await pass(10);
  expect(names()).toEqual(['Here 3', 'Here 2', 'Here 1']);
  expect(got.shown.state).toBe('failed');
});

test('the library late, then a slow second page: the posters that are on stay', async () => {
  clearProfileCaches();
  mockLate = 900;
  mockPage = Promise.resolve(page);
  mockNext = new Promise(() => {});
  await act(async () => void TestRenderer.create(<Page kind="movie" />));
  await pass(950);
  const first = names();
  expect(first[0]).toBe('Far 1');
  await act(async () => void got.next());
  await pass(3000);
  expect(names()).toEqual(first);
});

test('Newest waits for the catalogue: its order is the catalogue\'s', async () => {
  clearProfileCaches();
  mockPage = new Promise(() => {});
  await act(async () => void TestRenderer.create(<Page kind="show" />));
  await act(async () => got.open({...got.shown.view, order: 'new'}));
  await pass(3000);
  expect(got.shown.state).toBe('first');
});
