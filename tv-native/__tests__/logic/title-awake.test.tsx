// A title's page that stays open while the TV sleeps or shows another app (src/title/usePage.ts, useTitle.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// (both are listened to as the files are read in, so what they hold is made in there)
jest.mock('react-native', () => {
  const app = {hear: new Set(), now: 'active'};
  return {
    ...jest.requireActual('./rn-stub.js'),
    mockApp: app,
    AppState: {
      get currentState() {
        return app.now;
      },
      addEventListener: (_: string, fn: unknown) => (app.hear.add(fn), {remove: () => app.hear.delete(fn)}),
    },
  };
});
jest.mock('../../src/realtime', () => {
  const socket: Record<string, Set<unknown>> = {};
  return {
    mockSocket: socket,
    isOpen: () => true,
    onLibraryNews: () => () => {},
    onMessage: (type: string, fn: unknown) => {
      (socket[type] ||= new Set()).add(fn);
      return () => socket[type].delete(fn);
    },
  };
});
const {mockApp} = jest.requireMock('react-native') as {mockApp: {hear: Set<(s: string) => void>; now: string}};
const {mockSocket} = jest.requireMock('../../src/realtime') as {mockSocket: Record<string, Set<(d: unknown) => void>>};
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true, navWait: () => 0}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1'}), patchMe: () => {}}));
jest.mock('../../src/telemetry', () => ({titleShown: () => {}, uiHit: () => {}}));
jest.mock('../../src/trailers', () => ({prepareTrailer: async () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/myList', () => ({onMyList: async () => false, setMyList: async () => {}}));
jest.mock('../../src/playback/ahead', () => ({warmStart: async () => null, dropAhead: () => {}}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));

import {api} from '../../src/api';
import {usePage} from '../../src/title/usePage';

type Any = Record<string, unknown>;
const file = (id: string, episode: number) => ({id, episode, season: 1, title: `Part ${episode}`, videoUrl: `/video/${id}`, versions: []});
const show = () => ({id: 'show1', type: 'show', title: 'The Show', imdbId: 'tt1', seasons: [{number: 1, episodes: [file('e1', 1), file('e2', 2), file('e3', 3)]}]});
const film = () => ({id: 'film1', type: 'movie', title: 'The Film', imdbId: 'tt2', videoUrl: '/video/film1'});
const server = {items: {} as Record<string, () => Any>, state: {} as Any, jobs: [] as Any[]};
const nav = {push: jest.fn(), goBack: jest.fn(), canGoBack: () => true, isFocused: () => true};
let page: ReturnType<typeof usePage>;
let tree: TestRenderer.ReactTestRenderer;
const Page = ({item, live}: {item: Any; live: boolean}) => ((page = usePage({item} as never, nav as never, live, {versions: () => {}})), null);
const settle = (ms = 1500) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (item: Any) => {
  await act(async () => void (tree = TestRenderer.create(<Page item={item} live />)));
  await settle();
};
const app = (to: string) =>
  act(async () => {
    mockApp.now = to;
    [...mockApp.hear].forEach(fn => fn(to));
  });
const say = (type: string, d: Any = {}) => act(async () => [...(mockSocket[type] || [])].forEach(fn => fn(d)));
const refused = (status: number) => Object.assign(new Error('Not found'), {status});

beforeEach(() => {
  jest.useFakeTimers();
  nav.push.mockClear();
  mockToast.mockClear();
  mockApp.now = 'active';
  Object.assign(server, {items: {show1: show, film1: film}, state: {progress: {}}, jobs: []});
  Object.assign(api, {
    torrentsOff: async () => false,
    item: async (id: string) => {
      if (!server.items[id]) throw refused(404);
      return server.items[id]();
    },
    shelf: async () => Object.values(server.items).map(make => make()),
    state: async () => server.state,
    stateKept: () => null,
    discoverMeta: async (_: string, id: string) => ({type: id === 'tt1' ? 'series' : 'movie', title: 'It', seasons: []}),
    myDownloads: async () => server.jobs,
    serverInfo: async () => ({adminName: 'Elia'}),
    householdFor: async () => ({from: []}),
    torrentSources: async () => ({streams: [{infoHash: 'h', height: 1080, seeders: 9, title: 'The.Other.1080p', sizeBytes: 4e9}], release: null}),
    requestDownload: async (w: Any) => ({job: {id: 'j1', status: 'downloading', progress: 0.1, imdbId: w.imdbId}}),
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('the TV slept while the next episodes were watched on the phone: Play is the one that follows', async () => {
  await open({id: 'show1', type: 'show', title: 'The Show', imdbId: 'tt1'});
  expect(page.page.place.ep?.episode).toBe(1);
  await app('background');
  server.state = {progress: {e1: {position: 1, duration: 1, finished: true, updatedAt: 5}, e2: {position: 1, duration: 1, finished: true, updatedAt: 6}}};
  await settle(8 * 3600e3);
  await app('active');
  await settle();
  expect(page.page.place.ep?.episode).toBe(3);
});

test('what was waited for lands while the TV shows something else: it starts when Aurora is back, not behind it', async () => {
  await open({id: 'tt9', type: 'movie', title: 'The Other', imdbId: 'tt9', source: 'stream'});
  await act(async () => page.page.play(null));
  await settle();
  expect(page.waiting).toBeTruthy();
  await app('background');
  server.items.other = () => ({id: 'other', type: 'movie', title: 'The Other', imdbId: 'tt9', videoUrl: '/video/other'});
  server.jobs = [{id: 'j1', status: 'done', imdbId: 'tt9', libraryId: 'other', doneAt: new Date().toISOString()}];
  await say('download_update', {job: server.jobs[0]});
  await settle(20000);
  expect(nav.push).not.toHaveBeenCalled();
  await app('active');
  await settle(3000);
  expect(nav.push).toHaveBeenCalledTimes(1);
  expect(nav.push.mock.calls[0][1].id).toBe('other');
});

test('what was waited for came in at night: the TV that is switched on in the morning does not start it', async () => {
  await open({id: 'tt9', type: 'movie', title: 'The Other', imdbId: 'tt9', source: 'stream'});
  await act(async () => page.page.play(null));
  await settle();
  await app('background');
  server.items.other = () => ({id: 'other', type: 'movie', title: 'The Other', imdbId: 'tt9', videoUrl: '/video/other'});
  server.jobs = [{id: 'j1', status: 'done', imdbId: 'tt9', libraryId: 'other', doneAt: new Date().toISOString()}];
  await settle(8 * 3600e3);
  // (its Wi-Fi is a moment behind it)
  api.myDownloads = async () => Promise.reject(new Error('Cannot reach server'));
  await app('active');
  await settle(1000);
  api.myDownloads = async () => server.jobs as never;
  await say('welcome');
  await settle(3000);
  expect(nav.push).not.toHaveBeenCalled();
  expect(page.waiting).toBeFalsy();
  expect(page.page.t.lib?.id).toBe('other');
});

test('one that lands only in the morning, while somebody looks at the page, starts', async () => {
  await open({id: 'tt9', type: 'movie', title: 'The Other', imdbId: 'tt9', source: 'stream'});
  await act(async () => page.page.play(null));
  await settle();
  server.jobs = [{id: 'j1', status: 'downloading', progress: 0.9, imdbId: 'tt9'}];
  await app('background');
  await settle(8 * 3600e3);
  await app('active');
  await settle(3000);
  expect(page.waiting).toBeTruthy();
  server.items.other = () => ({id: 'other', type: 'movie', title: 'The Other', imdbId: 'tt9', videoUrl: '/video/other'});
  // (a TV whose clock is hours ahead, or behind, is no other TV)
  await say('download_update', {job: {id: 'j1', status: 'done', imdbId: 'tt9', libraryId: 'other', doneAt: new Date(Date.now() - 5 * 3600e3).toISOString()}});
  await settle(3000);
  expect(nav.push).toHaveBeenCalledTimes(1);
});

test('a home video that is deleted while its page is open: Play goes with it', async () => {
  server.items.home = () => ({id: 'home', type: 'movie', title: 'Birthday 2019', videoUrl: '/video/home'});
  await open({id: 'home', type: 'movie', title: 'Birthday 2019'});
  expect(page.page.t.lib?.id).toBe('home');
  delete server.items.home;
  await say('library_updated');
  await settle(2000);
  expect(page.page.t.lib).toBe(null);
});

test('a film that is deleted while another page lies over its own: gone when one is back', async () => {
  await open({id: 'film1', type: 'movie', title: 'The Film', imdbId: 'tt2'});
  await act(async () => tree.update(<Page item={{id: 'film1', type: 'movie', title: 'The Film', imdbId: 'tt2'}} live={false} />));
  delete server.items.film1;
  await say('library_updated');
  await settle(2000);
  await act(async () => tree.update(<Page item={{id: 'film1', type: 'movie', title: 'The Film', imdbId: 'tt2'}} live />));
  await settle(2000);
  expect(page.page.t.lib).toBe(null);
});
