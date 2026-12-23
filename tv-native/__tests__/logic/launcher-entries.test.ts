// What Aurora puts on the TV's own home screen (homeScreen.ts), and what its links open.
type Any = any;
const mockNext = jest.fn((..._: Any[]) => Promise.resolve(1));
const mockRow = jest.fn((..._: Any[]) => Promise.resolve(1));
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  Linking: {getInitialURL: () => Promise.resolve(null), addEventListener: () => ({remove: () => {}})},
  NativeModules: {AuroraHomeScreen: {setWatchNext: (...a: Any[]) => mockNext(...a), setChannel: (...a: Any[]) => mockRow(...a), clear: () => Promise.resolve(true)}},
}));
jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), api: {myDownloads: () => Promise.resolve([])}}));

import {clearHomeScreen, syncHomeScreen} from '../../src/homeScreen';

const publish = async (going: Any[]) => {
  syncHomeScreen([{id: 'continue', title: 'Continue Watching', items: going}] as Any, 'p1');
  for (let i = 0; i < 6; i++) await Promise.resolve();
  return {next: mockNext.mock.calls[0][0] as Any[], row: mockRow.mock.calls[0][1] as Any[]};
};
beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  clearHomeScreen();
  mockNext.mockClear();
  mockRow.mockClear();
});
afterEach(() => jest.restoreAllMocks());

test('Continue watching says when each title was watched: the TV sorts every app’s titles by it', async () => {
  const {next} = await publish([
    {id: 'a', type: 'movie', title: 'A', progress: {position: 60, duration: 600, updatedAt: 1760000001000}},
    {id: 'b', showId: 's', showTitle: 'B', title: 'Two', season: 1, episode: 2, progress: null, upNext: true},
  ]);
  expect(next.map(e => e.at)).toEqual([1760000001000, 0]);
});

test('an episode that is up next and not here says so: its show opens by its id, not by a search of every show', async () => {
  const {next, row} = await publish([
    {id: 'stream|tt1|1|4', source: 'stream', type: 'show', imdbId: 'tt1', showId: 'abc', title: 'Silo', season: 1, episode: 4, progress: null, upNext: true, away: true},
  ]);
  for (const e of [next[0], row[0]]) expect(JSON.parse(decodeURIComponent(e.link.split('&d=')[1]))).toMatchObject({showId: 'abc', away: true});
});
