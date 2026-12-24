// Aurora Wrapped on the TV (src/screens/Wrapped.tsx), driven the way the remote drives it: the pages of the
// year in their order, the clock that turns them and stops at the last one, what holds it, calm, the last
// page's two buttons, the empty year, a request that fails, a child who is never roasted, and nothing left
// running when the screen goes.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// every animation that is started, with the value it moves (they end at once, like the stub's)
type Run = {v: unknown; to: number; ms: number};
const mockRuns: Run[] = [];
jest.mock('react-native', () => {
  const rn = jest.requireActual('./rn-stub.js');
  return {
    ...rn,
    Animated: {
      ...rn.Animated,
      timing: (v: unknown, cfg: {toValue: number; duration: number}) => ({start: () => mockRuns.push({v, to: cfg.toValue, ms: cfg.duration}), stop: () => {}}),
      sequence: (parts: {start: () => void}[]) => ({start: () => parts.forEach(p => p.start()), stop: () => {}}),
      parallel: (parts: {start: () => void}[]) => ({start: () => parts.forEach(p => p.start()), stop: () => {}}),
    },
  };
});
jest.mock('react-native-svg', () => ({__esModule: true, default: 'Svg', Path: 'Path'}));
const mockLite = {on: false};
jest.mock('../../src/perfTier', () => ({isLite: () => mockLite.on}));
jest.mock('../../src/trail', () => ({trail: () => {}}));
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Focusable', p, p.children as never)};
});
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: 'Icon'}));
jest.mock('../../src/components/States', () => ({ErrorState: 'ErrorState', Empty: 'Empty'}));
jest.mock('../../src/play/wrapped/Stage', () => ({
  __esModule: true,
  default: 'Stage',
  stageOf: (w: number, h: number) => ({k: w / 960, crest: h - 88, fall: 56, edgeAt: () => h - 88}),
}));
const mockArtFirst = jest.fn();
jest.mock('../../src/artPrefetch', () => ({artFirst: (all: ({uri: string} | null)[]) => mockArtFirst(all.filter(Boolean).map(s => s!.uri))}));
const mockApi = {request: jest.fn(), me: jest.fn()};
jest.mock('../../src/api', () => ({
  apiRequest: (...a: unknown[]) => mockApi.request(...a),
  artPath: () => null,
  artPx: () => 480,
  imgSrc: (p: string | null) => (p ? {uri: p} : null),
}));
jest.mock('../../src/navSection', () => ({loadMe: (...a: unknown[]) => mockApi.me(...a)}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p 1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
const mockRemote: {key: (e: {eventType: string}) => void; moved: boolean; own: number} = {key: () => {}, moved: false, own: 0};
jest.mock('../../src/focus', () => ({
  useFocusFallback: () => {},
  noteOwnFocusMove: () => {
    mockRemote.own++;
  },
  pressMovedFocus: () => mockRemote.moved,
  // (the real one hears nothing while `deaf`)
  useTVKeys: (fn: (e: {eventType: string}) => void, opts?: {deaf?: boolean}) => {
    mockRemote.key = e => {
      if (!opts?.deaf) fn(e);
    };
  },
}));
const mockHit = jest.fn();
jest.mock('../../src/telemetry', () => ({uiHit: (id: string) => mockHit(id)}));
jest.mock('../../src/navigation', () => ({}));

import Wrapped from '../../src/screens/Wrapped';
import {chaptersFor} from '../../src/play/wrappedRules';
import type {Chapter, WrappedStats} from '../../src/play/wrappedRules';
import {storyOf} from '../../src/play/wrapped/story';

type Node = TestRenderer.ReactTestInstance;

// a full year: every chapter is there
const YEAR: WrappedStats = {
  since: '2026-01-04',
  totalSec: 136 * 3600,
  plays: 240,
  activeDays: 88,
  distinctTitles: 41,
  started: 30,
  finished: 12,
  bestStreak: 13,
  streak: {from: '2026-03-02', to: '2026-03-14'},
  nightsFrom: '2026-01-04',
  nights: Array.from({length: 88}, (_, i) => [i * 3 < 57 || i * 3 > 69 ? i * 3 : 57 + (i % 13), 30 + ((i * 37) % 200)] as [number, number]).sort((a, b) => a[0] - b[0]),
  byHour: [3, 2, 1, 0, 0, 0, 0, 1, 2, 2, 3, 4, 5, 6, 6, 8, 10, 14, 22, 30, 41, 38, 20, 9].map(v => v * 1800),
  byWeekday: [40, 12, 10, 11, 14, 30, 44].map(v => v * 3000),
  topTitles: [
    {name: 'Northern Static', sec: 45 * 3600, poster: '/art/northern.jpg'},
    {name: 'The Long Winter', sec: 22 * 3600},
    {name: 'כאן גרים בכיף', sec: 12 * 3600},
    {name: 'Paper Planets', sec: 9 * 3600},
    {name: 'A Very Long Title That Goes On And On And On Until It Wraps', sec: 6 * 3600},
  ],
  topGenres: [{name: 'Drama', sec: 60 * 3600}, {name: 'Sci-Fi', sec: 40 * 3600}, {name: 'Comedy', sec: 22 * 3600}, {name: 'Family', sec: 9 * 3600}],
  biggestDay: {day: '2026-03-08', sec: 7.5 * 3600},
  longestSession: {watchedSec: 3 * 3600 + 41 * 60, title: 'Northern Static'},
  lateNightSessions: 9,
  latestFinish: {title: 'Northern Static', hour: 3},
  rank: {rank: 3, of: 9, behindSec: 14 * 3600, aheadSec: 6 * 3600},
  binge: {title: 'Northern Static', day: '2026-03-08', episodes: 6},
  abandoned: {title: 'The Glass Orchard', watchedSec: 840, pct: 12},
};
// a first week: only the chapters that have something to say
const TINY: WrappedStats = {totalSec: 2400, plays: 1, activeDays: 1, distinctTitles: 1, started: 1, finished: 0, bestStreak: 1, topTitles: [{name: 'Pilot', sec: 2400}], topGenres: [{name: 'Comedy', sec: 2400}]};
const ROAST = 'A roast the server wrote, about your couch.';
const pageOf = (id: Chapter, w = YEAR) => storyOf(w, 'Elia', false).pages.find(p => p.id === id)!;

// the navigation: in front unless a test says otherwise
const listeners: Record<string, Array<() => void>> = {focus: [], blur: []};
const nav = {
  front: true,
  isFocused: () => nav.front,
  addListener: (e: 'focus' | 'blur', fn: () => void) => {
    listeners[e].push(fn);
    return () => {
      listeners[e] = listeners[e].filter(x => x !== fn);
    };
  },
  goBack: jest.fn(),
};

// what the app asked to take focus (a Focusable's node, by its control id)
const asked: string[] = [];
let tree: TestRenderer.ReactTestRenderer;
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
};
const mount = async () => {
  await act(async () => {
    tree = TestRenderer.create(<Wrapped navigation={nav as never} route={{key: 'Wrapped', name: 'Wrapped'} as never} />, {
      createNodeMock: el => ((el.type as unknown) === 'Focusable' ? {requestTVFocus: () => asked.push(String((el.props as {uiId?: string}).uiId))} : null),
    });
  });
  await flush();
};
const all = (type: string): Node[] => tree.root.findAll(n => (n.type as unknown) === type);
const texts = () => all('Text').map(n => n.children.filter(c => typeof c === 'string').join('')).filter(Boolean);
const byUi = (id: string): Node[] => all('Focusable').filter(n => n.props.uiId === id);
const byId = (testID: string): Node[] => tree.root.findAll(n => typeof n.type === 'string' && n.props.testID === testID);
// the pages on the screen now (there must only ever be one)
const shown = (): string[] =>
  tree.root
    .findAll(n => typeof n.type === 'string' && typeof n.props.testID === 'string' && n.props.testID.startsWith('wrapped.page.'))
    .map(n => String(n.props.testID).slice('wrapped.page.'.length));
const stage = () => all('Stage')[0].props;
// where the sun has been sent since `mockRuns` was last emptied
const walks = () => mockRuns.filter(r => r.v === stage().at).map(({to, ms}) => ({to: +to.toFixed(4), ms}));
const key = async (eventType: string) => {
  act(() => mockRemote.key({eventType}));
  await flush();
};
// OK is the page's own press: "story.pause" while there is a clock, "story.next" under calm
const page = (): Node[] => [...byUi('story.pause'), ...byUi('story.next')];
const ok = async () => {
  act(() => page()[0].props.onPress());
  await flush();
};
// time passes (and what the passing started is given its turn)
const tick = (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
  act(() => {
    jest.advanceTimersByTime(0);
  });
};
const goTo = async (chapter: Chapter) => {
  for (let i = 0; i < 16 && shown()[0] !== chapter; i++) await key('right');
  expect(shown()).toEqual([chapter]);
};
const answer = (stats: unknown, me: unknown = {id: 'p 1', name: 'Elia'}) => {
  mockApi.request.mockResolvedValue(stats);
  mockApi.me.mockResolvedValue(me);
};

beforeEach(() => {
  // (microtasks stay real: React's own `act` queues some, and they are not the screen's timers)
  jest.useFakeTimers({doNotFake: ['queueMicrotask', 'nextTick']});
  mockRuns.length = 0;
  asked.length = 0;
  mockLite.on = false;
  mockRemote.moved = false;
  mockRemote.own = 0;
  mockHit.mockClear();
  mockArtFirst.mockClear();
  nav.front = true;
  nav.goBack.mockClear();
  listeners.focus = [];
  listeners.blur = [];
  mockApi.request.mockReset();
  mockApi.me.mockReset();
  answer(YEAR);
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
});

describe('the show', () => {
  it.each([[YEAR, 14], [TINY, 6]])('asks for this profile and shows the pages the rules list, in their order', async (year, n) => {
    answer(year);
    await mount();
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(mockApi.request.mock.calls).toEqual([[`/api/profiles/p%201/wrapped?tz=${zone}`]]);
    const want = chaptersFor(year);
    expect(want).toHaveLength(n);
    const seen: string[] = [];
    for (let i = 0; i < want.length; i++) {
      expect(shown()).toHaveLength(1); // only the page that is on is mounted
      seen.push(shown()[0]);
      if (i < want.length - 1) await key('right');
    }
    expect(seen).toEqual(want);
  });

  it('the posters are fetched on the first page, not when they rise', async () => {
    await mount();
    expect(shown()).toEqual(['opening']);
    expect(mockArtFirst.mock.calls).toEqual([[['/art/northern.jpg', '/art/northern.jpg']]]);
  });

  it('the light is the person\'s own day, as high as each page asks', async () => {
    await mount();
    expect(stage()).toMatchObject({byHour: YEAR.byHour, light: 1});
    await key('right');
    expect(stage().light).toBe(pageOf('hours').light);
  });

  it('the place says the field and the distance, and names nobody; the card has a star for each night since the last full one', async () => {
    await mount();
    await goTo('rank');
    expect(texts()).toEqual(expect.arrayContaining(['Who watched the most here', '3rd of 9', '14 hours behind #2. A project for next year.']));
    await goTo('stamps');
    expect(byId('wrapped.page.stamps')[0].findAll(n => typeof n.props.accessibilityLabel === 'string').map(n => n.props.accessibilityLabel)).toContain('A card with 8 of 10 stars');
    expect(texts()).toEqual(expect.arrayContaining(['Free*', '*It is never free.', 'Card 9', '88 nights']));
    await goTo('awards');
    expect(storyOf(YEAR, 'Elia', false).awards.map(a => a.id)).toEqual(['binge', 'abandoned', 'buffet', 'sofa']);
    expect(texts()).toContain('You left “The Glass Orchard” at 12% and never came back. It waited up.');
  });
});

describe('the remote', () => {
  it('RIGHT goes on, LEFT goes back, and LEFT on the first page does nothing', async () => {
    await mount();
    await key('left');
    expect(shown()).toEqual(['opening']);
    expect(mockHit).not.toHaveBeenCalled();
    await key('right');
    await key('right');
    expect(shown()).toEqual(['rank']);
    await key('left');
    expect(shown()).toEqual(['hours']);
    expect(mockHit.mock.calls.map(c => c[0])).toEqual(['story.next', 'story.next', 'story.prev']);
  });

  it('UP, DOWN and the OK key event do nothing here; one view holds the focus, in a guide that traps every side', async () => {
    await mount();
    for (const k of ['up', 'down', 'select', 'longSelect', 'menu']) await key(k);
    expect(shown()).toEqual(['opening']);
    expect(all('Focusable')).toHaveLength(1);
    expect(page()[0].props).toMatchObject({ring: 'none', noScale: true, hasTVPreferredFocus: true});
    expect(all('TVFocusGuideView')[0].props).toMatchObject({trapFocusUp: true, trapFocusDown: true, trapFocusLeft: true, trapFocusRight: true});
  });

  it('the release of the press that carried focus here is not a move', async () => {
    await mount();
    mockRemote.moved = true;
    await key('right');
    expect(shown()).toEqual(['opening']);
    mockRemote.moved = false;
    await key('right');
    expect(shown()).toEqual(['hours']);
  });
});

describe('the clock', () => {
  it('goes through every page, each after its own time, the sun with it, and stops on the last', async () => {
    await mount();
    const {pages} = storyOf(YEAR, 'Elia', false);
    pages.slice(0, -1).forEach((p, i) => {
      expect(shown()).toEqual([p.id]);
      expect(walks()).toEqual([{to: +(i / 14).toFixed(4), ms: 420}, {to: +((i + 1) / 14).toFixed(4), ms: p.ms - 420}]);
      mockRuns.length = 0;
      tick(p.ms - 1);
      expect(shown()).toEqual([p.id]);
      mockRuns.length = 0;
      tick(1);
    });
    expect(shown()).toEqual(['finale']);
    expect(walks()).toEqual([{to: 1, ms: 1400}]);
    expect(jest.getTimerCount()).toBe(0);
    tick(10 * 60 * 1000);
    expect(shown()).toEqual(['finale']);
  });

  it.each(['OK', 'playPause'])('%s holds the show where it is, and again lets it go on for the rest of the page', async how => {
    const press = () => (how === 'OK' ? ok() : key(how));
    await mount();
    const {ms} = pageOf('opening');
    tick(3000);
    await press();
    expect(texts()).toContain('Paused. OK to go on.');
    expect(jest.getTimerCount()).toBe(0);
    tick(5 * 60 * 1000);
    expect(shown()).toEqual(['opening']);
    mockRuns.length = 0;
    await press();
    expect(byId('wrapped.paused')).toHaveLength(0);
    expect(walks()).toEqual([{to: +(1 / 14).toFixed(4), ms: ms - 3000}]);
    tick(ms - 3000 - 1);
    expect(shown()).toEqual(['opening']);
    tick(1);
    expect(shown()).toEqual(['hours']);
  });

  it('a held show still answers RIGHT, and moving lets it go on', async () => {
    await mount();
    await key('pause');
    expect(byId('wrapped.paused')).toHaveLength(1);
    await key('right');
    expect(shown()).toEqual(['hours']);
    expect(byId('wrapped.paused')).toHaveLength(0);
    tick(pageOf('hours').ms);
    expect(shown()).toEqual(['rank']);
  });

  it('does not run while another screen is in front', async () => {
    nav.front = false;
    await mount();
    tick(60 * 1000);
    expect(shown()).toEqual(['opening']);
    expect(jest.getTimerCount()).toBe(0);
    act(() => listeners.focus.forEach(f => f()));
    tick(pageOf('opening').ms);
    expect(shown()).toEqual(['hours']);
    act(() => listeners.blur.forEach(f => f()));
    tick(60 * 1000);
    expect(shown()).toEqual(['hours']);
  });

  it('leaves nothing running when the screen goes, and drops an answer that comes later', async () => {
    await mount();
    tick(2000);
    expect(jest.getTimerCount()).toBeGreaterThan(0);
    act(() => tree.unmount());
    expect(jest.getTimerCount()).toBe(0);
    let give: (w: WrappedStats) => void = () => {};
    mockApi.request.mockReturnValue(new Promise<WrappedStats>(r => (give = r)));
    await mount();
    expect(shown()).toEqual([]);
    act(() => tree.unmount());
    give(YEAR);
    await flush();
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('calm', () => {
  it('keeps no clock and moves nothing: every page is whole, and only a key turns it', async () => {
    mockLite.on = true;
    await mount();
    expect(jest.getTimerCount()).toBe(0);
    tick(10 * 60 * 1000);
    expect(shown()).toEqual(['opening']);
    expect(stage().at.v).toBeCloseTo(1 / 14);
    // nothing to hold: play/pause is not a thing here, and the hint does not offer it
    expect(texts()).toContain('Right for the next page');
    await key('playPause');
    expect(byId('wrapped.paused')).toHaveLength(0);
    expect(byUi('story.pause')).toHaveLength(0);
    await ok();
    expect(shown()).toEqual(['hours']);
    expect(stage().at.v).toBeCloseTo(2 / 14);
    await key('left');
    expect(stage().at.v).toBeCloseTo(1 / 14);
    await goTo('finale');
    expect(mockRuns).toEqual([]);
  });
});

describe('the last page', () => {
  it('has Done, in focus, and Play again; LEFT and RIGHT are the platform\'s again', async () => {
    await mount();
    await goTo('finale');
    tick(0);
    expect(page()).toHaveLength(0);
    expect(all('TVFocusGuideView')).toHaveLength(0);
    expect(all('Focusable').map(n => [n.props.accessibilityLabel, !!n.props.hasTVPreferredFocus])).toEqual([['Done', true], ['Play again', false]]);
    expect(asked[asked.length - 1]).toBe('wrapped.done'); // and it is asked to take the focus, announced
    expect(mockRemote.own).toBeGreaterThan(0);
    mockHit.mockClear();
    for (const k of ['left', 'right', 'playPause']) await key(k);
    expect(shown()).toEqual(['finale']);
    expect(mockHit).not.toHaveBeenCalled();
    expect(texts()).toEqual(expect.arrayContaining(['136', 'hours', '41', 'titles', '88', 'nights']));
    act(() => byUi('wrapped.done')[0].props.onPress());
    expect(nav.goBack).toHaveBeenCalledTimes(1);
  });

  it('Play again starts over, with the page in focus again', async () => {
    await mount();
    await goTo('finale');
    tick(0);
    act(() => byUi('wrapped.replay')[0].props.onPress());
    await flush();
    tick(0);
    expect(shown()).toEqual(['opening']);
    expect(asked[asked.length - 1]).toBe('story.pause');
    tick(pageOf('opening').ms);
    expect(shown()).toEqual(['hours']);
  });
});

describe('nothing to show', () => {
  it.each([[{empty: true}], [null]])('a year without anything is one sentence and one button (%j)', async stats => {
    answer(stats);
    await mount();
    tick(0);
    expect(all('Empty')[0].props.message).toBe('Your sky is still dark');
    expect(all('Focusable')).toHaveLength(0); // the state's own button holds the focus
    expect(jest.getTimerCount()).toBe(0);
    await key('right');
    expect(shown()).toEqual([]);
    act(() => all('Empty')[0].props.onAction());
    expect(nav.goBack).toHaveBeenCalledTimes(1);
  });

  it('a request that fails says so, and Try again asks again', async () => {
    mockApi.request.mockRejectedValueOnce(new Error('503 /api/profiles/p1/wrapped'));
    await mount();
    expect(all('ErrorState')).toHaveLength(1);
    expect(all('Focusable')).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    await act(async () => {
      all('ErrorState')[0].props.onAction();
    });
    await flush();
    expect(mockHit).toHaveBeenCalledWith('wrapped.retry');
    expect(mockApi.request).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual(['opening']);
  });
});

describe('who is watching', () => {
  const NOA = {id: 'p 1', name: 'Noa', kids: {maxAge: 9}};
  it('a grown-up gets the roast the server wrote', async () => {
    answer({...YEAR, roasts: [ROAST]});
    await mount();
    await goTo('roasts');
    expect(texts()).toEqual(expect.arrayContaining(['We need to talk, Elia', ROAST]));
  });

  it('a child gets kind words, never a roast, and no place among the grown-ups', async () => {
    answer({...YEAR, roasts: [ROAST]}, NOA);
    await mount();
    const seen: string[] = [];
    const words: string[] = [];
    for (let i = 0; i < 14 && seen[seen.length - 1] !== 'finale'; i++) {
      seen.push(shown()[0]);
      words.push(...texts());
      await key('right');
    }
    expect(seen).not.toContain('rank');
    expect(words).toContain('Look at you, Noa');
    expect(words).not.toContain(ROAST);
    expect(words.some(x => /your couch|need to talk|permanently/i.test(x))).toBe(false);
  });

  it('a profile that cannot be read is told the kind words too', async () => {
    answer({...YEAR, roasts: [ROAST]}, null);
    await mount();
    await goTo('roasts');
    expect(texts()).toContain('Look at you');
    expect(texts()).not.toContain(ROAST);
  });

  it('the show does not start before it is known who is watching', async () => {
    let give: (me: unknown) => void = () => {};
    mockApi.me.mockReturnValue(new Promise(r => (give = r)));
    await mount();
    expect(shown()).toEqual([]);
    expect(stage().light).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
    // the page already holds the focus while it waits, and OK on it does nothing
    act(() => all('Focusable')[0].props.onPress());
    await act(async () => {
      give(NOA);
    });
    await flush();
    expect(shown()).toEqual(['opening']);
    expect(texts()[0]).toMatch(/^Noa,\nthis is your 20\d\d$/);
  });
});
