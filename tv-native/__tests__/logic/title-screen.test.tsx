// A title's page on the TV (src/screens/Detail.tsx) as the remote drives it: the copy a person chose is
// the one that plays, what is not here is fetched and starts by itself, an episode's card opens at it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBacks: (() => void)[] = []; // who hears Back, the last one first
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  FlatList: (p: {data: unknown[]; renderItem: (o: {item: unknown; index: number}) => unknown}) => p.data.map((item, index) => jest.requireActual('react').cloneElement(p.renderItem({item, index}), {key: index})),
  BackHandler: {addEventListener: (_: string, fn: () => void) => (mockBacks.push(fn), {remove: () => void mockBacks.splice(mockBacks.indexOf(fn), 1)})},
}));
const mockTook = jest.fn(); // what was asked to take the focus
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ref, invert, children, ...p}: Record<string, unknown>) => {
      R.useImperativeHandle(ref, () => ({requestTVFocus: () => mockTook(p.uiId)}), []);
      return R.createElement('Focusable', p, typeof invert === 'function' ? invert('#fff') : (children as never));
    },
  };
});
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Trailer', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/WrongSheet', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/rootNav', () => ({rootNav: {isReady: () => false}, pushScreen: () => {}}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true, navWait: () => 0}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/telemetry', () => ({titleShown: () => {}, uiHit: () => {}, firstPoster: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
const mockTrailer = jest.fn(async (_: {quiet?: boolean}) => {});
jest.mock('../../src/trailers', () => ({prepareTrailer: (o: {quiet?: boolean}) => mockTrailer(o)}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
const mockRest: {held: Set<() => void> | null} = {held: null}; // set: nothing runs until the test says the remote rests
jest.mock('../../src/settle', () => ({
  ...jest.requireActual('../../src/settle'),
  whenSettled: (fn: () => void) => (mockRest.held ? mockRest.held.add(fn) : fn(), () => void mockRest.held?.delete(fn)),
}));
const mockWarm = jest.fn(async (id: string, _who: string, _saved: unknown, bytes?: boolean) => (bytes ? `film:${id}` : null));
const mockDrop = jest.fn();
jest.mock('../../src/playback/ahead', () => ({
  ...jest.requireActual('../../src/playback/ahead'),
  warmStart: (...a: Parameters<typeof mockWarm>) => mockWarm(...a),
  dropAhead: (url: string) => mockDrop(url),
}));
const mockList = jest.fn(async (_on: boolean) => {});
const mockListed = jest.fn(async () => false);
jest.mock('../../src/myList', () => ({onMyList: () => mockListed(), setMyList: (_p: string, _i: unknown, on: boolean) => mockList(on), onListChanged: () => () => {}}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1', follows: []}), patchMe: () => {}}));
const mockMenu = {open: false};
const mockLive = {on: true};
jest.mock('../../src/focus', () => ({
  useFocusFallback: () => {},
  useKeyTrap: () => {},
  useUnderPanel: () => false,
  useTVKeys: () => {},
  useIsLive: () => mockLive.on,
  pressMovedFocus: () => false,
  requestRailOpen: () => {},
  railOpen: () => mockMenu.open,
  afterFocusLeaves: (fn: () => void) => fn(),
  noteOwnFocusMove: () => {},
}));
const mockSocket: {hear: Record<string, (d: unknown) => void>} = {hear: {}};
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onLibraryNews: () => () => {},
  onMessage: (type: string, fn: (d: unknown) => void) => {
    mockSocket.hear[type] = fn;
    return () => {};
  },
}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({
  UNDO_MS: 9000,
  showToast: (...a: unknown[]) => mockToast(...a),
  showUndo: (text: string, undo: () => void) => (mockToast(text, 9000, {label: 'Undo', onPress: undo}), {undo}),
}));

import {api} from '../../src/api';
import {closeOverlay, useOverlay} from '../../src/overlay';
import Detail from '../../src/screens/Detail';
import {useTitle} from '../../src/title/useTitle';

const DAY = 86400e3;
const GB = 1e9;
type Any = Record<string, unknown>;
const server: {item: (id: string) => Any; shelf: Any[]; state: Any; streams: Any[]; jobs: Any[]; meta: Any} = {} as never;
const calls: {chose: string[]; asked: Any[]} = {chose: [], asked: []};
const nav = {push: jest.fn(), goBack: jest.fn(), canGoBack: () => true, popToTop: jest.fn(), isFocused: () => true};

const version = (id: string, height: number) => ({id, height, width: Math.round(height * 1.78), sizeBytes: height * 1e6, fileName: `${id}.mkv`});
const refused = (status: number, message: string) => Object.assign(new Error(message), {status});

beforeEach(() => {
  jest.useFakeTimers();
  nav.push.mockClear();
  nav.goBack.mockClear();
  mockToast.mockClear();
  mockTook.mockClear();
  mockRest.held = null;
  mockLive.on = true;
  mockList.mockClear();
  mockListed.mockImplementation(async () => false);
  mockWarm.mockClear();
  mockDrop.mockClear();
  mockSocket.hear = {};
  calls.chose = [];
  calls.asked = [];
  Object.assign(server, {
    item: () => {
      throw refused(404, 'Not found');
    },
    shelf: [],
    state: {progress: {}},
    streams: [],
    jobs: [],
    meta: {type: 'movie', title: 'The Film', synopsis: 'A story.', seasons: []},
  });
  Object.assign(api, {
    torrentsOff: async () => false,
    item: async (id: string) => server.item(id),
    shelf: async () => server.shelf,
    state: async () => server.state,
    discoverMeta: async () => server.meta,
    myDownloads: async () => server.jobs,
    serverInfo: async () => ({adminName: 'Elia'}),
    torrentSources: async () => ({streams: server.streams, release: null}),
    chooseVersion: async (_p: string, id: string) => void calls.chose.push(id),
    requestDownload: async (wish: Any) => {
      calls.asked.push(wish);
      return {job: {id: 'j1', status: 'downloading', progress: 0.1, etaSec: 290, mine: true, imdbId: wish.imdbId, season: wish.season ?? undefined, episode: wish.episode ?? undefined}};
    },
    householdFor: async () => ({from: []}),
    start: async () => ({}),
    xray: async () => ({cast: []}),
    similar: async () => ({items: []}),
    franchiseFor: async () => ({franchise: null}),
    collection: async () => ({collection: null}),
  });
});

// The panels a page opens, and a question's answers as plain lines.
const Panels = () => {
  const o = useOverlay();
  if (o?.kind === 'panel') return o.panel;
  if (o?.kind !== 'actions') return null;
  return React.createElement(
    'Question',
    {title: o.title},
    o.items.map(i => React.createElement('Focusable', {key: i.label, accessibilityLabel: i.label, onPress: () => (closeOverlay(), i.onPress())})),
  );
};
let tree: TestRenderer.ReactTestRenderer;
const flush = async (ms = 0) => {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      jest.advanceTimersByTime(ms / 6);
      await Promise.resolve();
    });
};
let shown: Any; // what the page was opened with
const page = () => (
  <>
    <Detail navigation={nav as never} route={{key: 'd', name: 'Detail', params: shown} as never} />
    <Panels />
  </>
);
const open = async (item: Any, more: Any = {}) => {
  shown = {item, ...more};
  await act(async () => {
    tree = TestRenderer.create(page());
  });
  await flush();
};
/** Another screen (the player) comes over the page, or goes again. */
const look = async (on: boolean) => {
  mockLive.on = on;
  await act(async () => tree.update(page()));
};
/** An answer that comes when the test says so. */
const later = <T,>() => {
  let come!: (v: T) => void;
  const answer = new Promise<T>(ok => (come = ok));
  return {answer, come: (v: T) => act(async () => come(v))};
};
afterEach(async () => {
  await act(async () => {
    closeOverlay();
    tree.unmount();
  });
  jest.useRealTimers();
});
const words = () =>
  tree.root
    .findAll(n => (n.type as unknown) === 'Text')
    .map(n => n.children.filter(c => typeof c === 'string').join(''))
    .filter(Boolean);
const pressable = (what: string) =>
  tree.root.findAll(
    n =>
      (n.type as unknown) === 'Focusable' &&
      (n.props.uiId === what || n.props.accessibilityLabel === what || n.findAll(x => (x.type as unknown) === 'Text' && x.children.join('') === what).length > 0),
  );
const press = async (what: string, index = 0) => {
  const at = pressable(what)[index];
  if (!at) throw new Error(`nothing to press called ${what}; the page says: ${words().join(' | ')}`);
  await act(async () => {
    at.props.onPress();
  });
  await flush();
};

const back = async () => {
  await act(async () => mockBacks[mockBacks.length - 1]());
  await flush();
};

describe('a film with three copies', () => {
  let chosen: string;
  beforeEach(() => {
    chosen = 'best';
    const versions = [version('best', 2160), version('mid', 1080), version('small', 720)];
    // the server answers with the chosen file, whichever of them is asked for
    server.item = () => ({...versions.find(v => v.id === chosen), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000, versions});
    (api as never as Any).chooseVersion = async (_p: string, id: string) => {
      calls.chose.push(id);
      chosen = id;
    };
  });
  test('the one that is pressed plays, and stays the one Play means', async () => {
    await open({id: 'best', type: 'movie', title: 'The Film'});
    await press('detail.more');
    await press('Versions');
    expect(pressable('detail.source.play')).toHaveLength(3);
    await press('720p');
    expect(calls.chose).toEqual(['small']);
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'small'}));
    await flush(300);
    await press('detail.play');
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'small'}));
  });
  test('the one its card named was deleted: another that is here plays', async () => {
    server.shelf = [{id: 'mid', type: 'movie', title: 'The Film', imdbId: 'tt1'}];
    const all = server.item;
    chosen = 'mid';
    server.item = id => {
      if (id === 'best') throw refused(404, 'Not found');
      return all(id);
    };
    await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
    await press('detail.play');
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'mid'}));
  });
  test('Play waits for nothing but the copy', async () => {
    const never = () => new Promise(() => {});
    Object.assign(api, {discoverMeta: never, state: never});
    await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
    await press('detail.play');
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'best'}));
  });
  test('the file that is here, asked for once more out of all of them: nothing is on its way', async () => {
    server.streams = [{infoHash: 'a', fileIdx: 0, release: 'The.Film.1080p', quality: '1080p', sizeBytes: 6 * GB, seeders: 9}];
    Object.assign(api, {requestDownload: async () => ({job: {id: 'j0', status: 'done', imdbId: 'tt1', mine: true}, duplicate: true})});
    await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
    await press('detail.more');
    await press('Versions');
    await press('All files, with every detail');
    await press('The.Film.1080p');
    await press('Get this one');
    expect(mockToast.mock.calls.map(c => c[0])).toEqual(['That one is here already']);
  });
  test('ticked half way, watched to the end later, and taken back: not at that half again', async () => {
    const sent: Any[] = [];
    Object.assign(api, {markWatched: async (_p: string, entries: Any[]) => void sent.push(...entries)});
    server.state = {progress: {best: {position: 3000, duration: 6000, finished: false, updatedAt: 1}}};
    await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
    await press('detail.more');
    await press('Mark as watched');
    await look(false);
    server.state = {progress: {best: {position: 6000, duration: 6000, finished: true, updatedAt: 9}}};
    await look(true);
    await flush();
    await press('detail.more');
    await press('Mark as not watched');
    expect(sent.map(e => [e.itemId, e.watched, e.restore])).toEqual([
      ['best', true, undefined],
      ['best', false, undefined],
    ]);
  });
  test('Back while the server is told: the film does not start by itself, and the panel opened since stays', async () => {
    let told = () => {};
    (api as never as Any).chooseVersion = () => new Promise<void>(r => (told = r));
    await open({id: 'best', type: 'movie', title: 'The Film'});
    await press('detail.more');
    await press('Versions');
    await press('720p');
    await back();
    await press('detail.more');
    await act(async () => told());
    await flush();
    expect(nav.push).not.toHaveBeenCalled();
    expect(pressable('Versions')).toHaveLength(1);
  });
});

test('what one thought of a film is taken back by pressing it again', async () => {
  const rate = jest.fn(async () => ({}));
  (api as never as Any).rate = rate;
  server.item = () => ({...version('f1', 1080), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
  server.state = {progress: {f1: {position: 6000, duration: 6000, finished: true, updatedAt: 1000}}, ratings: {tt1: 5}};
  await open({id: 'f1', type: 'movie', title: 'The Film'});
  await press('detail.more');
  await press('Loved it');
  expect(rate).toHaveBeenLastCalledWith('p1', 'tt1', 0);
  expect(mockToast).not.toHaveBeenCalled();
  await press('detail.more');
  await press('It was good');
  expect(rate).toHaveBeenLastCalledWith('p1', 'tt1', 4);
  expect(mockToast).toHaveBeenLastCalledWith('It was good');
});

test('the trailer is looked up while the page is read, as something nobody asked for', async () => {
  server.meta = {...server.meta, trailers: ['videoAAAA']};
  mockTrailer.mockClear();
  await open({id: 'tt5', type: 'movie', title: 'The Film', imdbId: 'tt5'});
  await flush(300);
  expect(mockTrailer).toHaveBeenCalledTimes(1);
  expect(mockTrailer).toHaveBeenCalledWith(expect.objectContaining({imdbId: 'tt5', quiet: true}));
});

describe('marked by hand', () => {
  test('Undo of "Mark as watched" gives the place back where it was', async () => {
    const at = {position: 4028, duration: 8888, finished: false, updatedAt: 77};
    const told: Any[] = [];
    server.item = () => ({...version('best', 2160), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 8888, versions: []});
    server.state = {progress: {best: at}};
    (api as never as Any).markWatched = async (_p: string, entries: Any[]) => {
      told.push(...entries);
      server.state = {progress: {best: entries[0].watched ? {...at, position: 8888, finished: true} : at}}; // (it keeps the place with the mark)
    };
    await open({id: 'best', type: 'movie', title: 'The Film'});
    await press('detail.more');
    await press('Mark as watched');
    expect(told).toEqual([expect.objectContaining({itemId: 'best', watched: true})]);
    const [, , undo] = mockToast.mock.calls.slice(-1)[0];
    expect(undo.label).toBe('Undo');
    await act(async () => undo.onPress());
    await flush();
    expect(told[1]).toMatchObject({itemId: 'best', watched: false});
    expect(told[1]).not.toHaveProperty('restore'); // (a place of the page's own could be from before it was watched)
    expect(words()).toContain('Resume, 1h 21m left');
  });
});

describe('recommended by somebody here', () => {
  test('Not for me has its Undo beside the menu, and then offers Not for me again', async () => {
    const told: unknown[] = [];
    server.item = () => ({...version('best', 2160), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000, versions: []});
    Object.assign(api, {householdFor: async () => ({from: [{name: 'Dana'}]}), householdDismiss: async (_p: string, _k: string, undo = false) => void told.push(undo)});
    await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
    expect(pressable('detail.hh.undo')).toHaveLength(0);
    await press('detail.more');
    await press('detail.hh.dismiss');
    await press('detail.hh.undo');
    expect([told, pressable('detail.hh.undo').length]).toEqual([[false, true], 0]);
    await press('detail.more');
    expect(pressable('detail.hh.dismiss')).toHaveLength(1);
  });
});

describe('a head start', () => {
  const rests = async (focused: boolean) => {
    mockRest.held = new Set();
    server.item = () => ({...version('best', 2160), type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000, versions: []});
    await open({id: 'best', type: 'movie', title: 'The Film'});
    await act(async () => pressable('detail.play')[0].props.onFocusChange(focused));
    await act(async () => [...mockRest.held!].forEach(fn => fn()));
  };
  test("Play in focus: the film's first bytes are asked for, and dropped on leaving", async () => {
    await rests(true);
    expect(mockWarm.mock.calls.map(c => [c[0], c[1], c[3]])).toEqual([['best', 'p1', true]]);
    expect(mockDrop).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
    expect(mockDrop.mock.calls).toEqual([['film:best']]);
  });
  test('the remote is elsewhere: only the questions, no bytes', async () => {
    await rests(false);
    expect(mockWarm.mock.calls.map(c => c[3])).toEqual([false]);
  });
});

describe('a film that is not here', () => {
  const card = {id: 'tt1', imdbId: 'tt1', type: 'movie', title: 'The Film', source: 'stream'};
  const good = {infoHash: 'a', fileIdx: 0, quality: '1080p', sizeBytes: 6 * GB, seeders: 80, recommended: true};
  test('Play gets the good one, says how long, and it starts by itself', async () => {
    server.streams = [good];
    await open(card);
    await press('detail.play');
    expect(calls.asked).toEqual([expect.objectContaining({infoHash: 'a', imdbId: 'tt1', type: 'movie'})]);
    expect(words()).toEqual(expect.arrayContaining(['Ready in about 5 minutes', 'Keep browsing']));
    expect(nav.push).not.toHaveBeenCalled();
    server.shelf = [{id: 'new', imdbId: 'tt1', title: 'The Film'}];
    server.item = () => ({id: 'new', type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
    await act(async () => mockSocket.hear.download_update({job: {id: 'j1', status: 'done', imdbId: 'tt1'}}));
    await flush(1500);
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'new'}));
  });
  test('the menu opened while the server looks for it keeps the focus', async () => {
    server.streams = [good];
    await open(card);
    await press('detail.play');
    expect(mockTook.mock.calls).toEqual([['detail.play']]); // (Play may have been pressed on an episode further down)
    mockTook.mockClear();
    await act(async () => tree.unmount());
    mockMenu.open = true;
    await open(card);
    await press('detail.play');
    mockMenu.open = false;
    expect(mockTook).not.toHaveBeenCalled();
  });
  test('only cinema recordings: nothing is fetched before a yes', async () => {
    server.streams = [{...good, cam: true}];
    await open(card);
    await press('detail.play');
    expect(calls.asked).toEqual([]);
    await press('Get it anyway');
    expect(calls.asked).toHaveLength(1);
  });
  test('nothing fits by itself: every file, and one Back is the page again', async () => {
    server.streams = [{...good, dubbed: true}];
    await open(card);
    await press('detail.play');
    expect(words()).toContain('Dubbed');
    await back();
    expect(words()).not.toContain('Versions');
    expect(mockBacks).toHaveLength(0);
  });
  test('Play without waiting: whoever went on to another page meanwhile is left alone there', async () => {
    await open(card);
    let found = (_: Any) => {};
    (api as never as Any).torrentSources = () => new Promise(r => (found = r));
    await press('detail.more');
    await press('Play without waiting');
    nav.isFocused = () => false;
    await act(async () => found({streams: [{...good, dubbed: true}], release: null}));
    await flush();
    nav.isFocused = () => true;
    expect(words()).not.toContain('Versions');
  });
  test('a story longer than the two lines of the page can be read to its end', async () => {
    server.meta = {type: 'movie', title: 'The Film', synopsis: 'A former detective returns to the small town where her sister vanished twenty years ago, and nobody there wants the old case opened again, least of all he.', seasons: []};
    const told = () => words().filter(w => w === server.meta.synopsis).length;
    expect((server.meta.synopsis as string).length).toBe(155);
    await open(card);
    expect(told()).toBe(1);
    await press('detail.more');
    expect(told()).toBe(2);
  });
  test('half of it was streamed: from the beginning means from the beginning, also when it has to come first', async () => {
    server.state = {progress: {}, streamProgress: {tt1: {position: 2000, duration: 6000, finished: false, updatedAt: 1000}}};
    server.streams = [good];
    await open(card);
    await press('detail.more');
    await press('Start from the beginning');
    expect(calls.asked).toHaveLength(1);
    server.shelf = [{id: 'new', imdbId: 'tt1', title: 'The Film'}];
    server.item = () => ({id: 'new', type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
    await act(async () => mockSocket.hear.download_update({job: {id: 'j1', status: 'done', imdbId: 'tt1'}}));
    await flush(1500);
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'new', restart: true}));
  });
  test('one on its way already: the page waits for it, and nothing is asked twice', async () => {
    server.streams = [good];
    server.jobs = [{id: 'j9', status: 'pending', imdbId: 'tt1', progress: 0, mine: true}];
    await open(card);
    expect(words()).toEqual(expect.arrayContaining(['Waiting for Elia to say yes', 'Keep browsing']));
    await press('detail.play');
    expect(calls.asked).toEqual([]);
    expect(nav.goBack).toHaveBeenCalled();
  });
  test('it has come in: the page says no more when it comes out', async () => {
    Object.assign(api, {torrentSources: async () => ({streams: [], release: {state: 'early', line: 'Only an early copy so far'}})});
    await open(card);
    expect(words()).toContain('Only an early copy so far');
    server.shelf = [{id: 'new', imdbId: 'tt1', title: 'The Film'}];
    server.item = () => ({id: 'new', type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
    await act(async () => mockSocket.hear.library_updated({}));
    await flush(1500);
    expect(words()).not.toContain('Only an early copy so far');
  });
  test('the server was starting as the page asked what is here: it is asked again, and the copy that is here plays', async () => {
    server.streams = [good];
    server.item = () => ({id: 'here', type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
    const starting = async () => {
      throw refused(502, 'Bad gateway');
    };
    Object.assign(api, {shelf: starting});
    await open(card);
    await press('detail.play');
    Object.assign(api, {shelf: async () => [{id: 'here', type: 'movie', imdbId: 'tt1', title: 'The Film'}]});
    await flush(6000);
    expect(calls.asked).toEqual([]);
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'here'}));
  });
});

describe('a show with one episode here', () => {
  const past = (n: number) => new Date(Date.now() - n * DAY).toISOString();
  const card = {id: 's1', imdbId: 'tt7', type: 'show', title: 'The Show', season: 1, episode: 2};
  const wish = (episode: number) => expect.objectContaining({type: 'show', imdbId: 'tt7', season: 1, episode});
  beforeEach(() => {
    server.meta = {type: 'show', title: 'The Show', seasons: [{number: 1, episodes: [1, 2, 3, 4].map(n => ({episode: n, title: `Name ${n}`, released: past(n === 4 ? -9 : 400 - n)}))}]};
    server.item = () => ({id: 's1', type: 'show', title: 'The Show', imdbId: 'tt7', seasons: [{number: 1, episodes: [{id: 'e1', episode: 1, title: 'Name 1', duration: 3000}]}]});
    server.streams = [{infoHash: 'b', fileIdx: 0, quality: '1080p', sizeBytes: GB, seeders: 9, recommended: true}];
  });
  test('an episode that is not here, opened from Continue Watching: Play means that one, and nothing is asked before', async () => {
    await open({...card, id: 'stream|tt7|1|2', source: 'stream', away: true, showId: 's1'});
    expect(words()).toContain('Play S1 E2');
    expect(calls.asked).toEqual([]);
    await press('detail.play');
    expect(calls.asked).toEqual([wish(2)]);
  });
  test('Play on a list carries over: that episode is fetched, once, and the page waits for it', async () => {
    await open(card, {save: true});
    expect(calls.asked).toEqual([wish(2)]);
    expect(words()).toEqual(expect.arrayContaining(['S1 E2, Name 2', 'Ready in about 5 minutes', 'Keep browsing']));
    await flush(3000);
    expect(calls.asked).toHaveLength(1);
  });
  test('…also one seen before; one that is here plays; one on its way is waited for; one not out says the day', async () => {
    server.state = {progress: {}, episodeProgress: {'tt7:1:2': {position: 3000, duration: 3000, finished: true}}};
    await open(card, {save: true});
    expect(calls.asked).toEqual([wish(2)]);
    await act(async () => tree.unmount());
    await open({...card, episode: 1}, {save: true});
    expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'e1'}));
    await act(async () => tree.unmount());
    server.jobs = [{id: 'j9', status: 'approved', imdbId: 'tt7', season: 1, episode: 3, mine: true}];
    await open({...card, episode: 3}, {save: true});
    expect(words()).toContain('Waiting for its turn');
    await act(async () => tree.unmount());
    await open({...card, episode: 4}, {save: true});
    expect(mockToast).toHaveBeenLastCalledWith(expect.stringMatching(/^It comes out on /));
    expect(calls.asked).toHaveLength(1);
  });
  test('…and never another in its place: one nobody has heard of only opens the page', async () => {
    await open({...card, episode: 9}, {save: true});
    await flush(3000);
    expect(calls.asked).toEqual([]);
    expect(nav.push).not.toHaveBeenCalled();
    expect(pressable('detail.play')).toHaveLength(1);
  });
  test('the catalogue is slower than the server waits for it: its answer comes in while the page is open', async () => {
    const all = server.meta;
    let asked = 0;
    Object.assign(api, {
      discoverMeta: async () => {
        if (!asked++) throw refused(502, 'no answer in 2500 ms');
        return all;
      },
    });
    await open({id: 'tt7', imdbId: 'tt7', type: 'show', title: 'The Show', source: 'stream'});
    await press('detail.play');
    await flush(6000);
    expect(calls.asked).toEqual([wish(1)]);
  });
});

describe('a show that is here', () => {
  const card = {id: 's1', imdbId: 'tt7654321', type: 'show', title: 'The Show'};
  const at = (position: number) => ({position, duration: 3000, finished: position >= 3000, updatedAt: position});
  const plays = (id: string) => expect(nav.push).toHaveBeenLastCalledWith('Player', expect.objectContaining({id}));
  beforeEach(() => {
    api.forgetState();
    server.meta = {type: 'show', title: 'The Show', seasons: []};
    server.item = () => ({id: 's1', type: 'show', title: 'The Show', imdbId: 'tt7654321', seasons: [{number: 1, episodes: [1, 2, 3].map(n => ({id: `e${n}`, episode: n, duration: 3000}))}]});
  });
  test('back from an episode, Play pressed before the server has said how far: the next one, not that one again', async () => {
    server.state = {progress: {e1: at(2000)}};
    await open(card);
    await press('detail.play');
    plays('e1');
    nav.push.mockClear();
    await look(false);
    const now = later<Any>();
    Object.assign(api, {state: () => now.answer});
    await look(true);
    await press('detail.play');
    expect(nav.push).not.toHaveBeenCalled();
    await now.come({progress: {e1: at(3000)}});
    await flush();
    plays('e2');
  });
  test.each([
    ['no answer', new TypeError('Network request failed')],
    ['only the word of what stands before a server that is starting', refused(502, 'Bad gateway')],
  ])('how far this person is gets %s: Play waits and it is asked again, never the first episode for the third', async (_what, why) => {
    const lost = {state: async () => Promise.reject(why)};
    Object.assign(api, lost);
    await open(card);
    await press('detail.play');
    expect(nav.push).not.toHaveBeenCalled();
    Object.assign(api, {state: async () => ({progress: {e1: at(3000), e2: at(3000), e3: at(500)}})});
    await flush(6000);
    plays('e3');
  });
  test('a long download, less each time than can be seen: its light moves all the same', async () => {
    const job = {id: 'j1', status: 'downloading', progress: 0.5, etaSec: 36000, mine: true, imdbId: 'tt7654321', season: 2, episode: 1};
    server.jobs = [job];
    let share = 0;
    const Probe = () => {
      share = useTitle(card as never, 'p1', true, () => {}).jobs[0]?.progress || 0;
      return null;
    };
    await act(async () => {
      tree = TestRenderer.create(<Probe />);
    });
    await flush();
    for (let i = 1; i <= 50; i++) await act(async () => mockSocket.hear.download_update({job: {...job, progress: 0.5 + i * 0.002}}));
    expect(share).toBeGreaterThan(0.59);
  });
  test('Play pressed before the page knows, and then its menu opened: nothing starts behind the menu', async () => {
    const now = later<Any>();
    Object.assign(api, {state: () => now.answer});
    await open(card);
    await press('detail.play');
    await press('detail.more');
    await now.come({progress: {}});
    await flush();
    expect(nav.push).not.toHaveBeenCalled();
  });
  test('two episodes on their way: how far each is draws the page only when it shows', async () => {
    const jobs = [1, 2].map(n => ({id: `j${n}`, status: 'downloading', progress: 0.5, etaSec: 600, mine: true, imdbId: 'tt7654321', season: 2, episode: n}));
    server.jobs = jobs;
    let drawn = 0;
    const Probe = () => {
      useTitle(card as never, 'p1', true, () => {});
      drawn++;
      return null;
    };
    await act(async () => {
      tree = TestRenderer.create(<Probe />);
    });
    await flush();
    drawn = 0;
    for (const job of [...jobs, ...jobs, ...jobs]) await act(async () => mockSocket.hear.download_update({job: {...job, progress: 0.501}}));
    expect(drawn).toBe(0);
    await act(async () => mockSocket.hear.download_update({job: {...jobs[0], progress: 0.52}}));
    expect(drawn).toBe(1);
  });
  test('who is in it is asked for as the page opens, and again when there was no answer', async () => {
    const item = later<Any>();
    let down = true;
    const xray = jest.fn(async () => {
      if (down) throw new TypeError('Network request failed');
      return {cast: [{name: 'Ada Lovelace'}]};
    });
    Object.assign(api, {item: () => item.answer, xray});
    await open(card);
    expect(xray).toHaveBeenCalledTimes(1); // (before the page knows what is here)
    await item.come(server.item('s1'));
    await flush();
    down = false;
    await look(false);
    await look(true);
    await flush();
    expect(words()).toContain('Ada Lovelace');
  });
});

test('My List pressed before it was read: the press stands', async () => {
  server.item = () => ({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1', duration: 6000});
  const before = later<boolean>();
  mockListed.mockImplementation(() => before.answer);
  await open({id: 'best', type: 'movie', title: 'The Film', imdbId: 'tt1'});
  await press('detail.mylist');
  expect(mockList).toHaveBeenLastCalledWith(true);
  await before.come(false);
  await press('detail.mylist');
  expect(mockList).toHaveBeenLastCalledWith(false);
});

test('closed to this profile: no Play, no way in, only the way home', async () => {
  server.item = () => {
    throw refused(403, 'Not for children');
  };
  await open({id: 'f1', type: 'movie', title: 'The Film', imdbId: 'tt1'});
  expect(pressable('detail.play')).toHaveLength(0);
  await press('Go to Home');
  expect(nav.popToTop).toHaveBeenCalled();
});

test('no answer at all: the page is never taken for a finished one, and asked again it has everything, also how far one was', async () => {
  const card = {id: 'tt1', type: 'movie', title: 'The Film', imdbId: 'tt1', source: 'discover'} as never;
  let page: ReturnType<typeof useTitle>;
  let finished = false;
  const Probe = () => {
    page = useTitle(card, 'p1', true, () => {});
    finished = finished || (page.ready && !page.cut && !page.gone);
    return null;
  };
  const lost = async () => {
    throw new TypeError('Network request failed');
  };
  Object.assign(api, {discoverMeta: lost, state: lost});
  await act(async () => {
    tree = TestRenderer.create(<Probe />);
  });
  await flush();
  await act(async () => page!.retry());
  await flush();
  expect([page!.cut, finished]).toEqual([true, false]);
  server.state = {progress: {tt1: {position: 600, duration: 6000, finished: false}}};
  Object.assign(api, {discoverMeta: async () => server.meta, state: async () => server.state});
  await act(async () => page!.retry());
  await flush();
  expect([page!.cut, page!.gone, page!.ready, page!.t.story, page!.state]).toEqual([false, null, true, 'A story.', server.state]);
});

describe('the server does not answer', () => {
  const busy = async () => {
    throw refused(503, '503 /api/discover/meta/series/tt9?profile=p1');
  };
  const card = {id: 'tt9', imdbId: 'tt9', type: 'show', title: 'The Show', source: 'stream'};
  test('a show: nobody has said that it has no episodes; Try again asks once more, and there they are', async () => {
    Object.assign(api, {discoverMeta: busy});
    await open(card);
    expect(words()).not.toContain('No episodes yet');
    Object.assign(api, {discoverMeta: async () => ({type: 'show', title: 'The Show', synopsis: '', seasons: [{number: 1, episodes: [{season: 1, episode: 1, title: 'One', released: new Date(Date.now() - DAY).toISOString()}]}]})});
    await press('Try again');
    expect(words()).not.toContain('Try again');
    expect(words()).toContain('Episodes');
  });
  test('a show the catalogue has nothing of says so', async () => {
    server.meta = {type: 'show', title: 'The Show', synopsis: '', seasons: []};
    await open(card);
    expect(words()).toContain('No episodes yet');
  });
  test('the page of a file: in words, never the address that was asked', async () => {
    server.item = () => {
      throw refused(503, '503 /api/item/f1?profile=p1');
    };
    await open({id: 'f1', type: 'movie', title: 'The Film'});
    expect(words()).toContain("Couldn't load this page");
    expect(words().join(' ')).not.toContain('/api/');
  });
});

describe('a show with two seasons, all of the first here', () => {
  const past = (n: number) => new Date(Date.now() - n * DAY).toISOString();
  const names = () => tree.root.findAll(n => (n.type as unknown) === 'Focusable' && n.props.uiId === 'detail.episode.play').map(n => n.props.accessibilityLabel as string);
  const cardOf = (name: string) => tree.root.find(n => (n.type as unknown) === 'Focusable' && n.props.uiId === 'detail.episode.play' && String(n.props.accessibilityLabel).includes(name)).props;
  const season = (number: number, day: number) => ({number, episodes: [1, 2, 3].map(n => ({episode: n, title: `S${number} Name ${n}`, overview: `Story ${number}.${n}`, released: past(n === 3 && number === 2 ? -9 : day - n)}))});
  beforeEach(() => {
    server.meta = {type: 'show', title: 'The Show', seasons: [season(1, 400), season(2, 30)]}; // (its third is not out yet)
    server.item = () => ({id: 's1', type: 'show', title: 'The Show', imdbId: 'tt7', seasons: [{number: 1, episodes: [1, 2, 3].map(n => ({id: `e${n}`, episode: n, title: `S1 Name ${n}`, duration: 3000}))}]});
    const seen = (id: string) => ({[id]: {position: 3000, duration: 3000, finished: true, updatedAt: 1000}});
    server.state = {progress: {...seen('e1'), ...seen('e2')}};
    (api as never as Any).markWatched = async (_p: string, items: {itemId: string}[]) => {
      server.state = {progress: Object.assign({}, server.state.progress, ...items.map(i => ({[i.itemId]: {position: 3000, duration: 3000, finished: true, updatedAt: 2000}})))};
    };
  });
  const card = {id: 's1', imdbId: 'tt7', type: 'show', title: 'The Show'};

  test('the last of a season is marked on its card: that card stays under the focus; the next season comes once focus is gone, or its word is pressed', async () => {
    await open(card);
    expect(names()).toEqual([expect.stringContaining('S1 Name 3')]); // (the two before it are one card)
    await act(async () => cardOf('S1 Name 3').onFocusChange(true));
    await act(async () => cardOf('S1 Name 3').onLongPress());
    await press('Mark as watched');
    expect(words()).toContain('Play S2 E1');
    expect(names()).toEqual([expect.stringContaining('S1 Name 3')]);
    await press('Season 2');
    expect(names()[0]).toContain('S2 Name 1');
    await press('Season 1');
    expect(names()[0]).toContain('S1 Name 1');
  });
  test('one that is not out yet has no menu: nothing in it could be true', async () => {
    await open(card);
    await press('Season 2');
    expect(cardOf('S2 Name 2').onLongPress).toBeDefined();
    expect(cardOf('S2 Name 3').onLongPress).toBeUndefined();
    await act(async () => cardOf('S2 Name 3').onPress());
    expect(mockToast).toHaveBeenLastCalledWith(expect.stringMatching(/^It comes out on /));
  });
  test('at one that is not out yet: More offers no copy of it', async () => {
    await open({...card, season: 2, episode: 3});
    await press('detail.more');
    expect(pressable('Mark season 2 as watched')).toHaveLength(1);
    expect(pressable('Versions')).toHaveLength(0);
    expect(pressable('Play without waiting')).toHaveLength(0);
    await act(async () => closeOverlay());
    await act(async () => tree.unmount());
    await open({...card, season: 2, episode: 2});
    await press('detail.more');
    expect(pressable('Versions')).toHaveLength(1);
    expect(pressable('Play without waiting')).toHaveLength(1);
  });
  test('all up to an episode is seen: there is nothing to mark up to there', async () => {
    await open(card);
    await press('detail.sources.fold');
    await act(async () => cardOf('S1 Name 2').onLongPress());
    expect(pressable('Mark as not watched')).toHaveLength(1);
    expect(pressable('Watched up to here')).toHaveLength(0);
    await act(async () => closeOverlay());
    await act(async () => cardOf('S1 Name 3').onLongPress());
    expect(pressable('Watched up to here')).toHaveLength(1);
  });
  test('the watched ones are taken off the disk while the remote is on the episodes, and the catalogue knows none: the page stays', async () => {
    server.meta = {type: 'show', title: 'The Show', seasons: []};
    await open(card);
    expect(names()).toEqual([expect.stringContaining('S1 Name 3')]);
    await act(async () => cardOf('S1 Name 3').onFocusChange(true));
    server.item = () => ({id: 's1', type: 'show', title: 'The Show', imdbId: 'tt7', seasons: [{number: 1, episodes: [{id: 'e3', episode: 3, title: 'S1 Name 3', duration: 3000}]}]});
    await act(async () => mockSocket.hear.library_updated({}));
    await flush(1500);
    expect(names()).toEqual([expect.stringContaining('S1 Name 3')]);
  });
  test('the story under the episodes comes with the catalogue, however late', async () => {
    let answer = () => {};
    (api as never as Any).discoverMeta = () => new Promise(r => (answer = () => r(server.meta)));
    await open(card);
    expect(names()[0]).toContain('S1 Name 3');
    expect(words()).not.toContain('Story 1.3');
    await act(async () => answer());
    await flush();
    expect(words()).toContain('Story 1.3');
  });
});
