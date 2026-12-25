// Keeping the pages of what is on this phone (src/phone/offline/pages.ts), with a server and a phone that are
// only pretended.
import {ApiError} from '../../src/api';

const files = new Map<string, string>(); // file → where it came from
let refuse: (url: string) => boolean = () => false;
const saver = {
  fetchSmall: async (url: string, _h: object, name: string) => (refuse(url) ? null : (files.set(`/off/${name}`, url), `/off/${name}`)),
  remove: async (f: string) => files.delete(f),
};
let mockOpen = true;
jest.mock('../../src/realtime', () => ({isOpen: () => mockOpen}));
const mockCopies: {current: any[]} = {current: []};
jest.mock('../../src/phone/offline/store', () => ({everyCopy: () => mockCopies.current, listOffline: () => mockCopies.current.filter(c => !c.leaving), offlineRead: Promise.resolve(), onCopies: () => () => {}}));

const store = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({__esModule: true, default: {getItem: async (k: string) => mockStore().get(k) ?? null, setItem: async (k: string, v: string) => {
    if (mockFull) throw new Error('full');
    mockStore().set(k, v);
  }, removeItem: async (k: string) => void mockStore().delete(k)}}));
const mockStore = () => store;
let mockFull = false;
const row = (key: string) => JSON.parse(store.get(key) || 'null');
const marks = () => row('aurora.offline.pages') || {};

const asked: string[] = [];
let meta: () => object;
let item: () => object;
const film = {id: 'f1', profileId: 'p1', title: 'Arrival', year: 2016, state: 'saving', subs: []};
let followPages: () => Promise<void>;
/** The app opened anew: nothing was tried yet. */
const open = () => {
  jest.resetModules();
  (require('react-native') as {NativeModules: Record<string, unknown>}).NativeModules.AuroraOffline = saver;
  const {api, setActiveProfile} = require('../../src/api') as typeof import('../../src/api');
  setActiveProfile('p1');
  Object.assign(api, {
    item: async (id: string) => (asked.push(`item ${id}`), item()),
    imdbFor: async () => ({imdbId: 'tt1'}),
    discoverMeta: async () => (asked.push('meta'), meta()),
    xray: async () => ({cast: [{name: 'Amy', role: 'Louise', photo: 'https://image.tmdb.org/a.jpg'}]}),
  });
  followPages = require('../../src/phone/offline/pages').followPages;
};
beforeEach(() => {
  jest.useFakeTimers();
  store.clear();
  files.clear();
  asked.length = 0;
  refuse = () => false;
  mockOpen = true;
  mockFull = false;
  mockCopies.current = [film];
  meta = () => ({id: 'tt1', type: 'movie', title: 'Arrival', synopsis: 'They come.', backdrop: 'https://image.tmdb.org/b.jpg'});
  item = () => ({id: 'f1', type: 'movie', title: 'Arrival', year: 2016, imdbId: 'tt1', cover: '/img/c'});
  open();
});
afterEach(() => jest.useRealTimers());
const no = (status: number) => () => {
  throw new ApiError(status, 'no');
};

test('as soon as it is being saved: its words, its pictures, whole; and it is not asked for again', async () => {
  await followPages();
  expect(row('aurora.offline.page.p1|f1')).toMatchObject({lib: {title: 'Arrival'}, meta: {synopsis: 'They come.'}, imdbId: 'tt1', people: [{name: 'Amy'}]});
  expect(Object.keys(row('aurora.offline.pics.p1|f1'))).toEqual(['large', 'name', 'https://image.tmdb.org/a.jpg']);
  expect(files.size).toBe(3);
  expect(marks()['p1|f1']).toMatchObject({whole: expect.any(Number), has: ['f1']});
  asked.length = 0;
  await followPages();
  expect(asked).toEqual([]);
});

test('the catalogue gave no answer: a page, but not whole; asked again a little later, and at once when the copy lands', async () => {
  meta = no(502);
  await followPages();
  expect(row('aurora.offline.page.p1|f1').meta).toBeNull();
  expect(marks()['p1|f1'].whole).toBeUndefined();
  asked.length = 0;
  await followPages();
  expect(asked).toEqual([]);
  meta = () => ({id: 'tt1', type: 'movie', title: 'Arrival', synopsis: 'They come.'});
  mockCopies.current = [{...film, state: 'done'}];
  await followPages();
  expect(row('aurora.offline.page.p1|f1').meta.synopsis).toBe('They come.');
  expect(marks()['p1|f1'].whole).toBeTruthy();
});

test('404 is an answer; without its large picture a page is not whole, and what came is not fetched twice', async () => {
  meta = no(404);
  refuse = u => /background/.test(u);
  await followPages();
  expect(marks()['p1|f1'].whole).toBeUndefined();
  const had = files.size;
  refuse = u => !/background/.test(u);
  await jest.advanceTimersByTimeAsync(16000);
  expect(files.size).toBe(had + 1);
  expect(marks()['p1|f1'].whole).toBeTruthy();
});

test('the line goes in the middle: the words stay, nothing waits for the other pictures, and the rest comes later', async () => {
  refuse = () => true;
  mockOpen = false;
  await followPages();
  expect(row('aurora.offline.page.p1|f1').meta.synopsis).toBe('They come.');
  expect(marks()['p1|f1'].whole).toBeUndefined();
  refuse = () => false;
  mockOpen = true;
  await jest.advanceTimersByTimeAsync(16000);
  expect(marks()['p1|f1'].whole).toBeTruthy();
});

test('taken off the server since: what was kept stays', async () => {
  await followPages();
  mockCopies.current = [{...film, state: 'done'}, {...film, id: 'f2', profileId: 'p2'}];
  item = no(404);
  meta = no(502);
  store.set('aurora.offline.pages', JSON.stringify({'p1|f1': {has: []}})); // (as if it lacked something)
  open();
  await followPages();
  expect(row('aurora.offline.page.p1|f1')).toMatchObject({lib: {title: 'Arrival'}, meta: {synopsis: 'They come.'}, people: [{name: 'Amy'}]});
});

test('it goes with its last copy, and not while that can be undone', async () => {
  await followPages();
  mockCopies.current = [{...film, leaving: true}];
  await followPages();
  expect(files.size).toBe(3);
  mockCopies.current = [];
  await followPages();
  expect(files.size).toBe(0);
  expect([...store.keys()]).toEqual(['aurora.offline.pages']);
  expect(marks()).toEqual({});
});

test('a phone with no room for it says no: nothing breaks, and it comes when there is', async () => {
  mockFull = true;
  await followPages();
  expect(store.size).toBe(0);
  mockFull = false;
  await jest.advanceTimersByTimeAsync(16000);
  expect(marks()['p1|f1'].whole).toBeTruthy();
});
