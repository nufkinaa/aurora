// A title's page opened in the seconds in which nobody answers (the Wi-Fi was gone, Aurora was starting
// again): once the line is back its My List button says what is so, and who told of it stands there.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true, navWait: () => 0}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/telemetry', () => ({titleShown: () => {}}));
jest.mock('../../src/trailers', () => ({prepareTrailer: async () => null}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/homeScreen', () => ({askWithDownload: () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/overlay', () => ({openActions: () => {}, overlayOpen: () => false}));
jest.mock('../../src/playback/ahead', () => ({warmStart: async () => null, dropAhead: () => {}}));
const mockTold = jest.fn();
jest.mock('../../src/householdLive', () => ({householdChanged: () => mockTold()}));
const mockHears = new Map<string, Set<() => void>>();
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onLibraryNews: () => () => {},
  onMessage: (type: string, fn: () => void) => {
    if (!mockHears.has(type)) mockHears.set(type, new Set());
    mockHears.get(type)!.add(fn);
    return () => mockHears.get(type)!.delete(fn);
  },
}));
const mockTitle = {name: 'Heat', imdbId: 'tt0113277', isShow: false, year: 1995, seasons: [], trailers: [], lib: null, copies: []};
jest.mock('../../src/title/useTitle', () => ({
  FAILED: 'That did not work. Try again.',
  useTitle: () => ({t: mockTitle, state: {}, jobs: [], admin: 'the admin', ready: false, sure: false, jobsKnown: false, canGet: false, whole: true}),
}));
const mockList = jest.fn();
jest.mock('../../src/myList', () => ({onMyList: () => mockList(), setMyList: async () => {}}));

import {api} from '../../src/api';
import {usePage} from '../../src/title/usePage';

const noLine = Object.assign(new Error('Cannot reach server'), {status: 0});
const refused = Object.assign(new Error('Not found'), {status: 404});
const nav = {push: () => {}, isFocused: () => true} as never;
let page: ReturnType<typeof usePage>;
const Page = () => {
  page = usePage({item: {id: 'tt0113277', imdbId: 'tt0113277', title: 'Heat', type: 'movie'}} as never, nav, true, {} as never);
  return null;
};
let tree: TestRenderer.ReactTestRenderer;
const open = () =>
  act(async () => {
    tree = TestRenderer.create(<Page />);
  });
const hello = () => act(async () => [...(mockHears.get('welcome') || [])].forEach(fn => fn()));
const householdFor = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  mockList.mockReset();
  householdFor.mockReset();
  mockTold.mockClear();
  mockHears.clear();
  api.householdFor = householdFor as never;
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('My List: what found nobody is asked again when the server says hello', async () => {
  householdFor.mockResolvedValue({from: []});
  mockList.mockRejectedValueOnce(noLine).mockResolvedValue(true);
  await open();
  expect(page.listed).toBe(false);
  await hello();
  expect(page.listed).toBe(true);
  expect(mockList).toHaveBeenCalledTimes(2);
});

test('My List: and after a while where the line itself never went', async () => {
  householdFor.mockResolvedValue({from: []});
  mockList.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), {status: 502})).mockResolvedValue(true);
  await open();
  await act(async () => void (await jest.advanceTimersByTimeAsync(2100)));
  expect(page.listed).toBe(true);
});

test('My List: a server that said no is not asked again', async () => {
  householdFor.mockResolvedValue({from: []});
  mockList.mockRejectedValue(refused);
  await open();
  await hello();
  await act(async () => void (await jest.advanceTimersByTimeAsync(100000)));
  expect(mockList).toHaveBeenCalledTimes(1);
});

test('who told them of it stands there once the line is back', async () => {
  mockList.mockResolvedValue(false);
  householdFor.mockRejectedValueOnce(noLine).mockResolvedValue({from: [{name: 'Dana', note: null}], dismissed: false});
  await open();
  expect(page.from).toEqual([]);
  await hello();
  expect(page.from.map(f => f.name)).toEqual(['Dana']);
  expect(mockTold).toHaveBeenCalledTimes(1);
});

test('nobody asks for a page that is gone', async () => {
  mockList.mockResolvedValue(false);
  householdFor.mockRejectedValue(noLine);
  await open();
  await act(async () => tree.unmount());
  await hello();
  await act(async () => void (await jest.advanceTimersByTimeAsync(100000)));
  expect(householdFor).toHaveBeenCalledTimes(1);
});
