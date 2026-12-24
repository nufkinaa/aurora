// Aurora's rows on the TV's own home screen (homeScreen.ts): what is asked for them, and when they are written again.
type Any = any;
const mockRow = jest.fn((..._: Any[]) => Promise.resolve(1));
const mockNext = jest.fn((..._: Any[]) => Promise.resolve(1));
let mockJobs: Any[] = [];
const mockAsked = jest.fn((_: string) => Promise.resolve(mockJobs));
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  Linking: {getInitialURL: () => Promise.resolve(null), addEventListener: () => ({remove: () => {}})},
  NativeModules: {AuroraHomeScreen: {setWatchNext: (...a: Any[]) => mockNext(...a), setChannel: (...a: Any[]) => mockRow(...a), clear: () => Promise.resolve(true)}},
}));
jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), api: {myDownloads: (p: string) => mockAsked(p)}}));
let mockLine = true;
jest.mock('../../src/realtime', () => ({isOpen: () => mockLine}));

import {clearHomeScreen, downloadsUnsure, onDownloadGone, onDownloadLanded, syncHomeScreen} from '../../src/homeScreen';

const film = (id: string, more: object = {}) => ({id, type: 'movie', title: `Film ${id}`, cover: `/img/${id}`, ...more});
const rowsOf = (going: Any[], picks: Any[] = []): Any[] => [
  ...(going.length ? [{id: 'continue', title: 'Continue Watching', live: true, items: going}] : []),
  ...(picks.length ? [{id: 'recommended', title: 'Picked for you', items: picks}] : []),
];
const landed = (id: string, more: object = {}): Any => ({id, type: 'movie', status: 'done', mine: true, title: `New ${id}`, libraryId: `lib-${id}`, doneAt: new Date(Date.now() - 1000).toISOString(), ...more});
const rest = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const shown = (): string[] => mockRow.mock.calls[mockRow.mock.calls.length - 1][1].map((e: Any) => e.title);
let now = Date.parse('2026-12-23T20:00:00Z');
const home = async (rows: Any[], profile = 'p1') => {
  syncHomeScreen(JSON.parse(JSON.stringify(rows)), profile);
  await rest();
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  now += 60 * 60 * 1000;
  clearHomeScreen();
  mockJobs = [];
  mockLine = true;
  [mockRow, mockNext, mockAsked].forEach(f => f.mockClear());
});
afterEach(() => jest.restoreAllMocks());

test('the household’s downloads are asked for once in a while, not at every return to Home', async () => {
  mockJobs = [landed('a')];
  for (let i = 0; i < 5; i++) {
    await home(rowsOf([film('m1', {progress: {position: 60 * i, duration: 6000}})]));
    now += 60 * 1000;
  }
  expect(mockAsked).toHaveBeenCalledTimes(1);
  expect(shown()).toEqual(['Film m1', 'New: New a']);
  now += 10 * 60 * 1000;
  mockJobs = [landed('b')];
  await home(rowsOf([film('m1')]));
  expect(mockAsked).toHaveBeenCalledTimes(2);
  expect(shown()).toEqual(['Film m1', 'New: New b']);
});

test('…for another person at once, and again after they could not be read', async () => {
  mockJobs = [landed('a')];
  await home(rowsOf([film('m1')]));
  clearHomeScreen();
  mockJobs = [];
  mockAsked.mockImplementationOnce(() => Promise.reject(new Error('no answer')));
  await home(rowsOf([film('m1')]), 'p2');
  expect(shown()).toEqual(['Film m1']);
  mockJobs = [landed('c')];
  await home(rowsOf([film('m1')]), 'p2');
  expect(mockAsked.mock.calls.map(c => c[0])).toEqual(['p1', 'p2', 'p2']);
  expect(shown()).toEqual(['Film m1', 'New: New c']);
});

test('in between the socket says what landed, what was opened and what was taken away', async () => {
  await home(rowsOf([film('m1')]));
  onDownloadLanded(landed('d'));
  onDownloadLanded(landed('e', {doneAt: new Date(now - 5000).toISOString()}));
  expect(shown()).toEqual(['Film m1', 'New: New d', 'New: New e']);
  onDownloadLanded(landed('d', {seenAt: new Date(now).toISOString()}));
  expect(shown()).toEqual(['Film m1', 'New: New e']);
  onDownloadGone('e');
  expect(shown()).toEqual(['Film m1']);
});

test('what landed while the socket was down is on the row at the next return to Home, not ten minutes later', async () => {
  await home(rowsOf([film('m1')]));
  mockLine = false; // (the TV slept)
  mockJobs = [landed('f')];
  now += 60 * 1000;
  await home(rowsOf([film('m1')])); // awake again, and its socket not yet
  expect(shown()).toEqual(['Film m1', 'New: New f']);
  mockJobs = [landed('g'), landed('f', {seenAt: new Date(now).toISOString()})];
  mockLine = true;
  downloadsUnsure();
  now += 60 * 1000;
  await home(rowsOf([film('m1')]));
  expect(shown()).toEqual(['Film m1', 'New: New g']);
  now += 60 * 1000;
  await home(rowsOf([film('m1')]));
  expect(mockAsked).toHaveBeenCalledTimes(3);
});

test('the last film is finished and there is nothing else to show: the row is emptied', async () => {
  await home(rowsOf([film('m1', {progress: {position: 3000, duration: 6000}})]));
  expect(shown()).toEqual(['Film m1']);
  await home([{id: 'popular', title: 'Popular', items: [film('x1')]}]);
  expect(shown()).toEqual([]);
});

test('a picture or a name that comes later reaches both rows', async () => {
  const going = {id: 'e1', showId: 's1', showTitle: 'A show', season: 1, episode: 2, progress: {position: 300, duration: 3000}};
  await home(rowsOf([{...going, title: 'Episode 2'}]));
  expect(mockNext.mock.calls[0][0][0]).toMatchObject({episodeTitle: null});
  await home(rowsOf([{...going, title: 'The one with a name', backdrop: '/img/e1-wide'}]));
  expect(mockNext).toHaveBeenCalledTimes(2);
  expect(mockNext.mock.calls[1][0][0].episodeTitle).toBe('The one with a name');
  expect(mockNext.mock.calls[1][0][0].art).toMatch(/e1-wide$/);
  expect(mockRow.mock.calls[mockRow.mock.calls.length - 1][1][0]).toMatchObject({description: 'The one with a name', art: expect.stringMatching(/e1-wide$/)});
});

test('an episode of a show nobody has a picture of: a frame of it, on both rows', async () => {
  await home(rowsOf([{id: 'e7', showId: 's9', showTitle: 'Our own films', title: 'Episode 7', season: 1, episode: 7, cover: null, progress: {position: 300, duration: 3000}}]));
  expect(mockNext.mock.calls[0][0][0].art).toMatch(/\/img\/still\/e7$/); // (/img/<a show's id> is no picture: 404)
  expect(mockRow.mock.calls[0][1][0].art).toMatch(/\/img\/still\/e7$/);
});

test('the next episode of a series, not here yet: an episode with its number, not a film by the show’s name', async () => {
  const next = {id: 'stream|tt5|2|4', source: 'stream', type: 'show', imdbId: 'tt5', showId: 's5', title: 'A show', showTitle: 'A show', season: 2, episode: 4, progress: null, upNext: true, away: true};
  await home(rowsOf([{...next, episodeTitle: 'The long way'}, {...next, id: 'stream|tt5|2|5', episode: 5, episodeTitle: 'Episode 5'}]));
  expect(mockNext.mock.calls[0][0][0]).toMatchObject({title: 'A show', season: 2, episode: 4, episodeTitle: 'The long way'});
  expect(mockNext.mock.calls[0][0][1]).toMatchObject({title: 'A show', season: 2, episode: 5, episodeTitle: null});
  const row = mockRow.mock.calls[0][1];
  expect(row[0]).toMatchObject({kind: 'show', title: 'A show · S2 E4', description: 'The long way'});
  expect(row[1]).toMatchObject({title: 'A show · S2 E5', description: 'Continue watching'});
});

test('nothing new: nothing is written', async () => {
  const rows = rowsOf([film('m1', {progress: {position: 300, duration: 3000}})], [film('r1'), film('r2')]);
  await home(rows);
  await home(rows);
  expect([mockNext.mock.calls.length, mockRow.mock.calls.length]).toEqual([1, 1]);
});

test('Continue watching says when each title was watched: the TV sorts every app’s titles by it', async () => {
  await home(rowsOf([film('a', {progress: {position: 60, duration: 600, updatedAt: 1760000001000}}), {id: 'b', showId: 's', showTitle: 'B', title: 'Two', season: 1, episode: 2, progress: null, upNext: true}]));
  expect(mockNext.mock.calls[0][0].map((e: Any) => e.at)).toEqual([1760000001000, 0]);
});

test('an episode that is up next and not here says so: its show opens by its id, not by a search of every show', async () => {
  await home(rowsOf([{id: 'stream|tt1|1|4', source: 'stream', type: 'show', imdbId: 'tt1', showId: 'abc', title: 'Silo', season: 1, episode: 4, progress: null, upNext: true, away: true}]));
  for (const e of [mockNext.mock.calls[0][0][0], mockRow.mock.calls[0][1][0]]) expect(JSON.parse(decodeURIComponent(e.link.split('&d=')[1]))).toMatchObject({showId: 'abc', away: true});
});
