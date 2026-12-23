// A title's page on the TV (src/screens/Detail.tsx) as the remote drives it: the copy a person chose is
// the one that plays, what is not here is fetched and starts by itself, an episode's card opens at it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  FlatList: (p: {data: unknown[]; renderItem: (o: {item: unknown; index: number}) => unknown}) => p.data.map((item, index) => p.renderItem({item, index})),
  BackHandler: {addEventListener: () => ({remove: () => {}})},
}));
const mockTook = jest.fn(); // what was asked to take the focus
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ref, invert, children, ...p}: Record<string, unknown>) => {
      R.useImperativeHandle(ref, () => ({requestTVFocus: () => mockTook(p.uiId)}));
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
jest.mock('../../src/trailers', () => ({prepareTrailer: async () => {}}));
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
jest.mock('../../src/myList', () => ({onMyList: () => mockListed(), setMyList: (_p: string, _i: unknown, on: boolean) => mockList(on)}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1', follows: []}), patchMe: () => {}}));
const mockMenu = {open: false};
const mockLive = {on: true};
jest.mock('../../src/focus', () => ({
  useFocusFallback: () => {},
  useKeyTrap: () => {},
  useTVKeys: () => {},
  useIsLive: () => mockLive.on,
  pressMovedFocus: () => false,
  requestRailOpen: () => {},
  railOpen: () => mockMenu.open,
  afterFocusLeaves: (fn: () => void) => fn(),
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
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));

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
    await press('All files');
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
