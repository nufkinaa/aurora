
// The posters of Movies and Shows as they come (src/useBrowse.ts), for the TV and the phone.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Any = Record<string, unknown>;
type Page = {items: Any[]; hasMore: boolean};
const mockShelf = jest.fn();
const mockCatalog = jest.fn();
const mockState = jest.fn();
jest.mock('../../src/api', () => ({
  api: {shelf: (...a: unknown[]) => mockShelf(...a), catalog: (...a: unknown[]) => mockCatalog(...a), state: (...a: unknown[]) => mockState(...a)},
}));
const mockLive = {on: true, tell: () => {}};
jest.mock('../../src/focus', () => {
  const R = jest.requireActual('react');
  return {
    useIsLive: () => {
      const [on, set] = R.useState(mockLive.on);
      mockLive.tell = () => set(mockLive.on);
      return on;
    },
  };
});
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
const mockTold = new Set<() => void>();
jest.mock('../../src/householdLive', () => ({onHouseholdChanged: (fn: () => void) => (mockTold.add(fn), () => mockTold.delete(fn))}));

import {ADDED, PLAIN, View} from '../../src/browse';
import {clearProfileCaches} from '../../src/profileScope';
import {useBrowse, warmBrowse} from '../../src/useBrowse';

const film = (n: number, over: Any = {}): Any => ({id: `disc:tt${1000 + n}`, imdbId: `tt${1000 + n}`, type: 'movie', title: `Film ${n}`, ...over});
const films = (from: number, count: number) => Array.from({length: count}, (_, i) => film(from + i));
const mine = (n: number, addedAt: number, over: Any = {}): Any => film(n, {id: `lib${n}`, addedAt, ...over});
const pages = (...p: Page[]) => mockCatalog.mockImplementation(async ({page}: {page: number}) => p[page] || {items: [], hasMore: false});
const LAST = {items: [], hasMore: false};

type Hook = ReturnType<typeof useBrowse>;
let b: Hook;
let r: TestRenderer.ReactTestRenderer | null = null;
const Probe = () => {
  b = useBrowse('movie', 'p1');
  return null;
};
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const enter = async () => {
  await act(async () => {
    r = TestRenderer.create(<Probe />);
  });
  await pass(50);
};
const leave = async () => {
  await act(async () => r?.unmount());
  r = null;
};
const open = async (v: Partial<View>) => {
  await act(async () => b.open({...PLAIN, ...v}));
  await pass(50);
};
const more = async () => {
  await act(async () => void b.next());
  await pass(50);
};
const names = () => b.shown.items.map(i => i.title);

beforeEach(() => {
  jest.useFakeTimers();
  mockLive.on = true;
  mockShelf.mockReset().mockResolvedValue([]);
  mockCatalog.mockReset().mockResolvedValue(LAST);
  mockState.mockReset().mockResolvedValue({});
  clearProfileCaches();
});
afterEach(async () => {
  await leave();
  jest.useRealTimers();
});

test('a page warmed long ago is warmed again', async () => {
  pages({items: films(0, 50), hasMore: true});
  await act(async () => void (await warmBrowse('movie')));
  await pass(61 * 60e3);
  pages({items: films(100, 50), hasMore: true});
  let first: unknown = null;
  await act(async () => void (first = (await warmBrowse('movie'))?.[0].title));
  expect(first).toBe('Film 100');
  await enter();
  expect([names()[0], b.shown.state, mockCatalog.mock.calls.length]).toEqual(['Film 100', 'ready', 2]); // (and the page opens with it)
});

test('Children mode takes all of the first page out: the wall is what the next pages have', async () => {
  pages({items: [], hasMore: true}, {items: films(0, 3), hasMore: true}, {items: films(3, 20), hasMore: true});
  await enter();
  expect([names().length, b.shown.state, mockCatalog.mock.calls.length]).toEqual([23, 'ready', 3]);
});

test('four pages in a row with nothing are the end', async () => {
  mockCatalog.mockResolvedValue({items: [], hasMore: true});
  await enter();
  expect([names(), b.shown.state, mockCatalog.mock.calls.length]).toEqual([[], 'ready', 4]);
});

test('"Not watched yet": a page this person has seen all of is not the end', async () => {
  mockState.mockResolvedValue({streamProgress: Object.fromEntries(films(0, 50).map(i => [i.imdbId, {finished: true}]))});
  pages({items: films(0, 50), hasMore: true}, {items: films(50, 50), hasMore: true});
  await enter();
  await open({unseen: true});
  expect([names().length, names()[0], b.shown.state]).toEqual([50, 'Film 50', 'ready']);
});

test('a catalogue that sends its last page again and again ends', async () => {
  mockCatalog.mockResolvedValue({items: films(0, 50), hasMore: true});
  await enter();
  for (let i = 0; i < 8; i++) await more();
  expect([names().length, mockCatalog.mock.calls.length]).toEqual([50, 5]);
});

test('what is here comes in also when it is slower than the only page of a genre', async () => {
  mockShelf.mockReturnValue(new Promise(ok => setTimeout(() => ok([mine(900, 1), mine(901, 2)]), 5000)));
  pages({items: films(0, 5), hasMore: false});
  await enter();
  await pass(1000);
  expect([names().length, b.shown.state]).toEqual([5, 'more']);
  await pass(5000);
  expect([names().length, b.shown.state]).toEqual([7, 'ready']);
});

test('nothing here yet, and "Look again" looks', async () => {
  await enter();
  expect([names(), b.shown.state]).toEqual([[], 'ready']);
  pages({items: films(0, 50), hasMore: true});
  await open(PLAIN);
  expect(names().length).toBe(50);
  const asked = mockCatalog.mock.calls.length;
  await open(PLAIN); // (what is on the screen is not read again)
  expect(mockCatalog.mock.calls.length).toBe(asked);
});

test('back on "Recently added": what arrived since is there, what was deleted is not', async () => {
  mockShelf.mockResolvedValue([mine(1, 10), mine(2, 20)]);
  await enter();
  await open({word: ADDED});
  expect(names()).toEqual(['Film 2', 'Film 1']);
  await leave();
  mockShelf.mockResolvedValue([mine(2, 20), mine(3, 30)]);
  await enter();
  expect([b.shown.view.word, names()]).toEqual([ADDED, ['Film 3', 'Film 2']]);
});

test('back on "Not watched yet": what was watched since is gone', async () => {
  pages({items: films(0, 50), hasMore: true});
  await enter();
  await open({unseen: true});
  await leave();
  mockState.mockResolvedValue({streamProgress: {tt1000: {finished: true}}});
  await enter();
  expect([names().length, names()[0]]).toEqual([49, 'Film 1']);
});

test('what was on its way for the last person is not kept for the next one', async () => {
  mockCatalog.mockReturnValue(new Promise(ok => setTimeout(() => ok({items: films(0, 50), hasMore: true}), 1000)));
  await enter();
  clearProfileCaches(); // Children mode goes on, or another person is chosen; the page goes a moment later
  await pass(1500);
  await leave();
  mockCatalog.mockReturnValue(new Promise(() => {}));
  await enter();
  expect([names(), b.shown.state]).toEqual([[], 'first']);
});

test('back on a wall that is as it was: not one poster is made again', async () => {
  mockShelf.mockImplementation(async () => [mine(1, 10), mine(2, 20)]);
  await enter();
  await open({word: ADDED});
  await leave();
  await enter();
  const {items} = b.shown;
  await pass(1000);
  expect(b.shown.items).toBe(items);
});

test('what this person has seen is asked again when it could not be read, and after another screen', async () => {
  pages({items: films(0, 50), hasMore: true});
  await enter();
  mockState.mockRejectedValue(new Error('no line'));
  await open({unseen: true});
  expect(names().length).toBe(50);
  mockState.mockResolvedValue({streamProgress: {tt1000: {finished: true}}});
  await open({unseen: true, word: 'Drama'});
  expect(names().length).toBe(49);
  // a film is watched
  for (const on of [false, true]) {
    mockLive.on = on;
    await act(async () => mockLive.tell());
  }
  mockState.mockResolvedValue({streamProgress: {tt1000: {finished: true}, tt1001: {finished: true}}});
  await open({unseen: true, word: 'Comedy'});
  expect(names()[0]).toBe('Film 2');
});

test('a page the catalogue did not give is asked for again, and is not the end', async () => {
  mockShelf.mockResolvedValue([mine(900, 1)]);
  mockCatalog.mockResolvedValue({items: [], hasMore: false, failed: true});
  await enter();
  expect([names(), b.shown.state]).toEqual([['Film 900'], 'failed']); // (what is here can be seen all the same)
  pages({items: films(0, 50), hasMore: true});
  await pass(3100);
  expect([names().length, b.shown.state]).toEqual([51, 'ready']);
});

test('"Not watched yet": a film marked as watched from its menu is gone from the next genre too', async () => {
  mockCatalog.mockImplementation(async () => ({items: films(0, 40), hasMore: true}));
  await enter();
  await open({unseen: true});
  expect(names()).toContain('Film 3');
  mockState.mockResolvedValue({streamProgress: {tt1003: {position: 9, duration: 9, finished: true}}});
  await act(async () => mockTold.forEach(fn => fn())); // (the menu stands over the page: no other screen came)
  await open({unseen: true, word: 'Drama'});
  expect(names()).not.toContain('Film 3');
});

describe('the catalogue is slow to answer', () => {
  const page = {items: [film(1), film(903, {id: 'lib903', inLibrary: 'lib903'})], hasMore: true};
  const here = ['Film 903', 'Film 902', 'Film 901'];
  beforeEach(() => mockShelf.mockResolvedValue([mine(901, 1), mine(902, 2), mine(903, 3)]));

  test('what is here stands after a second, and nothing of it moves when the rest comes', async () => {
    let answer: (v: unknown) => void = () => {};
    mockCatalog.mockImplementation(({page: n}: {page: number}) => (n ? LAST : new Promise(done => (answer = done))));
    await enter();
    await pass(450);
    expect(b.shown.state).toBe('first');
    await pass(700);
    expect([names(), b.shown.state]).toEqual([here, 'more']);
    await act(async () => answer(page));
    await pass(10);
    expect([names(), b.shown.state]).toEqual([[...here, 'Film 1'], 'ready']);
  });

  test('it never answers: what is here stays, and it is said', async () => {
    let fail: (e: Error) => void = () => {};
    mockCatalog.mockReturnValue(new Promise((_, no) => (fail = no)));
    await enter();
    await pass(1200);
    await act(async () => fail(new Error('no')));
    await pass(10);
    expect([names(), b.shown.state]).toEqual([here, 'failed']);
  });

  test('the library late, then a slow second page: the posters that are on stay', async () => {
    mockShelf.mockReturnValue(new Promise(ok => setTimeout(() => ok([mine(901, 1)]), 900)));
    mockCatalog.mockImplementation(({page: n}: {page: number}) => (n ? new Promise(() => {}) : Promise.resolve({items: films(0, 20), hasMore: true})));
    await enter();
    await pass(900);
    const first = names();
    expect(first[0]).toBe('Film 0');
    await act(async () => void b.next());
    await pass(3000);
    expect(names()).toEqual(first);
  });

  test("Newest waits for the catalogue: its order is the catalogue's", async () => {
    mockCatalog.mockReturnValue(new Promise(() => {}));
    await enter();
    await open({order: 'new'});
    await pass(3000);
    expect(b.shown.state).toBe('first');
  });
});
