// The real player over stand-ins for the film, the server, the remote and Android's focus: what the
// tests of the player's screens share.
import React from 'react';
import TestRenderer, {act, ReactTestInstance} from 'react-test-renderer';

export type Props = Record<string, any>;
// ---- the remote, and Back (the last one that listens is asked first)
export const mockKeys = new Set<(e: object) => void>();
export const mockBack: (() => boolean)[] = [];
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  const stub = jest.requireActual('./rn-stub.js');
  stub.NativeModules.AuroraArt = {prefetch: () => Promise.resolve('ok')}; // (into the one object, which tests put their own into)
  return {
    ...stub,
    Animated: {...stub.Animated, multiply: (a: unknown) => a, add: (a: unknown) => a},
    ScrollView: 'ScrollView',
    PanResponder: {create: (panHandlers: object) => ({panHandlers})},
    AccessibilityInfo: {...stub.AccessibilityInfo, isScreenReaderEnabled: () => Promise.resolve(false)},
    Share: {share: () => Promise.resolve()},
    ActivityIndicator: 'ActivityIndicator',
    BackHandler: {
      addEventListener: (_: string, fn: () => boolean) => {
        mockBack.push(fn);
        return {remove: () => void mockBack.splice(mockBack.lastIndexOf(fn), 1)};
      },
    },
    useTVEventHandler: (fn: (e: object) => void) => {
      const now = R.useRef(fn);
      now.current = fn;
      R.useEffect(() => {
        const on = (e: object) => now.current(e);
        mockKeys.add(on);
        return () => void mockKeys.delete(on);
      }, []);
    },
    FlatList: (p: Props) => p.data.map((item: unknown, index: number) => R.createElement(R.Fragment, {key: p.keyExtractor(item)}, p.renderItem({item, index}))),
  };
});
// ---- the focus: what claims it has it; what goes away with it leaves it to focus.ts
export const mockFocus: {on: {id: string; press: () => void; blur: () => void} | null} = {on: null};
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  const {noteFocus, noteFocusLost} = jest.requireActual('../../src/focus');
  return {
    __esModule: true,
    default: (p: Props) => {
      const now = R.useRef(p);
      now.current = p;
      const me = R.useRef(null);
      if (!me.current) {
        const it = {
          gone: false,
          get id() {
            return now.current.accessibilityLabel || now.current.uiId || 'rest';
          },
          press: () => now.current.onPress?.(),
          blur: () => now.current.onFocusChange?.(false),
          requestTVFocus: () => {
            if (it.gone || mockFocus.on === it) return; // (what has left the screen cannot be given it)
            mockFocus.on?.blur();
            mockFocus.on = it;
            noteFocus(it, false);
            now.current.onFocusChange?.(true);
          },
        };
        me.current = it;
      }
      R.useImperativeHandle(p.ref, () => me.current, []);
      R.useEffect(() => {
        // (as Android does: a moment after the element is there)
        const t = now.current.hasTVPreferredFocus ? setTimeout(me.current.requestTVFocus, 5) : undefined;
        return () => {
          clearTimeout(t);
          me.current.gone = true;
          if (mockFocus.on === me.current) mockFocus.on = null;
          noteFocusLost(me.current);
        };
      }, []);
      return R.createElement('Focusable', {...p, ref: undefined, node: me.current}, p.invert ? p.invert('#fff') : p.children);
    },
  };
});
// ---- the film
export const mockVideo: {props: Props; seeks: number[]; does: string[]} = {props: {}, seeks: [], does: []};
jest.mock('react-native-video', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Props) => {
      mockVideo.props = p;
      R.useImperativeHandle(p.ref, () => ({seek: (t: number) => mockVideo.seeks.push(t), pause: () => mockVideo.does.push('pause'), resume: () => mockVideo.does.push('resume')}), []);
      return null;
    },
    BufferingStrategyType: {DEFAULT: 'Default', DEPENDING_ON_MEMORY: 'DependingOnMemory'},
    SelectedTrackType: {DISABLED: 'disabled', INDEX: 'index'},
    ViewType: {SURFACE: 1},
  };
});
// ---- the server
export const mockServer: Record<string, unknown> = {};
const mockCalls: [string, unknown[]][] = [];
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  imgSrc: (u: string | null) => (u ? {uri: u} : null),
  mediaHeaders: () => ({}),
  assetUrl: (u: string | null) => (u ? (/^file:/.test(u) ? u : `http://srv${u}`) : null),
  api: new Proxy(
    {},
    {
      get: (_, name: string) => (...a: unknown[]) => {
        mockCalls.push([name, a]);
        if (name === 'stateIfFresh') return name in mockServer ? mockServer[name] : mockServer.state;
        if (name === 'stateKept') return mockServer.stateKept ?? mockServer.state;
        if (name === 'itemThere') return mockServer.itemThere;
        if (name === 'itemToPlay') name = 'item';
        if (name === 'forgetState' || name === 'noteProgress') return undefined;
        const r = mockServer[name];
        return r === undefined ? Promise.reject(new Error(`no ${name}`)) : Promise.resolve(typeof r === 'function' ? r(...a) : r);
      },
    },
  ),
}));
// ---- the others: what they are told, and what they say
export const mockSent: Props[] = [];
/** The seconds that really played, as the server is told of them. */
export const mockPlayed = {s: 0, away: false};
jest.mock('../../src/realtime', () => {
  const hears: [string, (d: object) => void][] = [];
  return {
    ...jest.requireActual('../../src/realtime'),
    hears,
    isOpen: () => true,
    send: (d: Props) => !!mockSent.push(d),
    reportActivity: (_: string, __: string, of?: Props) => {
      if (!mockPlayed.away) mockPlayed.s += of?.played || 0;
      return !mockPlayed.away;
    },
    onMessage: (type: string, fn: (d: object) => void) => {
      hears.push([type, fn]);
      return () => {};
    },
  };
});
jest.mock('@react-navigation/native', () => ({
  NavigationContext: jest.requireActual('react').createContext(null),
  createNavigationContainerRef: () => ({isReady: () => false}),
}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'me'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));

import {_personInternals, enterPerson} from '../../src/personSync';
import Player from '../../src/playback/Player';

export const film = {
  id: 'f1',
  type: 'movie',
  title: 'Dune',
  year: 2021,
  imdbId: 'tt1160419',
  duration: 6000,
  videoUrl: '/stream/file/f1',
  transcodeBase: '/stream/hls/f1',
  subtitles: [
    {label: 'English', lang: 'en', url: '/stream/subtitle/en'},
    {label: 'Hebrew', lang: 'he', url: '/stream/subtitle/he'},
  ],
  audioTracks: [{index: 0, language: 'eng', original: true}],
};
export const episode = {...film, id: 'e4', type: 'episode', title: 'Four', showTitle: 'Dark', showId: 's1', season: 1, episode: 4, imdbId: undefined, duration: 3000};
export const show = {id: 's1', type: 'show', title: 'Dark', imdbId: 'tt5753856', seasons: [{number: 1, episodes: [3, 4, 5].map(n => ({id: `e${n}`, season: 1, episode: n, title: `Name ${n}`}))}]};
export const next = {next: {kind: 'library', id: 'e5', season: 1, episode: 5, title: 'Five'}};

export const nav = {isFocused: () => true, addListener: () => () => {}, goBack: jest.fn(), replace: jest.fn(), navigate: jest.fn(), setOptions: jest.fn()};
let tree: TestRenderer.ReactTestRenderer;
export const close = () => act(async () => tree.unmount());
export const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) await act(async () => void jest.advanceTimersByTime(Math.min(250, left)));
};
export const settle = () => wait(60);
export const render = async (screen: React.ReactElement) => {
  await act(async () => {
    tree = TestRenderer.create(screen);
  });
  await wait(500);
};
export const drawn = () => tree.root;
export const open = async (item: Props, params: Props = {}, answer?: unknown) => {
  mockServer.item = answer || ((id: string) => (id === 's1' ? show : {...item, id}));
  await render(<Player route={{params: {id: item.id, title: item.showTitle || item.title, ...params}} as never} navigation={nav as never} />);
};
export const report = async (t: number, ahead = 30) => {
  await act(async () => mockVideo.props.onProgress({currentTime: t, playableDuration: t + ahead, seekableDuration: 0}));
  await settle();
};
/** The picture comes, and the film runs for a few seconds. */
export const start = async (at = 0) => {
  await act(async () => {
    mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]});
    mockVideo.props.onReadyForDisplay();
    mockVideo.props.onBuffer({isBuffering: false});
  });
  await wait(700);
  for (let i = 1; i <= 4; i++) await report(at + i);
};
// A press: what has the focus answers OK; the app hears the key as it comes up (and an arrow with nowhere
// to go as it goes down, 0).
export const key = async (eventType: string, eventKeyAction = -1) => {
  await act(async () => {
    jest.advanceTimersByTime(100);
    if (eventType === 'select') mockFocus.on?.press();
    for (const on of [...mockKeys]) on({eventType, eventKeyAction});
  });
  await settle();
};
/** Whether the player took it itself (the screen closes when it did not). */
export const back = async () => {
  let took = false;
  await act(async () => void (took = [...mockBack].reverse().some(fn => fn())));
  await settle();
  return took;
};
const words = (): string[] => {
  const out: string[] = [];
  const read = (n: ReactTestInstance | string) => {
    if (typeof n === 'string') return void out.push(n);
    n.children.forEach(read);
  };
  read(tree.root);
  return out;
};
/** What is drawn with this press (the phone's own parts are not Focusables). */
export const having = (prop: string): Props => tree.root.findAll(n => typeof n.props[prop] === 'function')[0].props;
export const said = () => words().join(' ');
export const press = async (label: string) => {
  await act(async () => {
    jest.advanceTimersByTime(900);
    const it = tree.root.findAll(n => (n.type as unknown) === 'Focusable' && n.findAll(x => (x.type as unknown) === 'Text' && x.children.join('') === label).length > 0)[0];
    if (!it) throw new Error(`no "${label}" in: ${said()}`);
    it.props.node.requestTVFocus();
    it.props.onPress();
  });
  await settle();
};
export const told = async (type: string, d: Props) => {
  const {hears} = jest.requireMock('../../src/realtime') as {hears: [string, (d: object) => void][]};
  await act(async () => hears.forEach(([t, fn]) => t === type && fn({type, ...d})));
  await settle();
};
export const last = (name: string) => mockCalls.filter(c => c[0] === name).pop()?.[1];

// (the clock never goes back from one test to the next: focus.ts keeps times)
let now = new Date(2026, 11, 22, 20).getTime();
beforeEach(() => {
  now += 3600000;
  jest.useFakeTimers({now});
  for (const k of Object.keys(mockServer)) delete mockServer[k];
  Object.assign(mockServer, {state: {progress: {}}, tvTuning: {}, profiles: [], introAuto: {}, intro: {}, nextEpisode: {next: null}, start: {v: 1, reads: null}, similar: {items: []}, franchiseNext: {next: null}, rate: {}, torrentsOff: false, saveProgress: {}, scrubIndex: {ready: false}});
  _personInternals.reset();
  enterPerson('me');
  mockCalls.length = 0;
  mockVideo.seeks.length = mockVideo.does.length = 0;
  mockSent.length = 0;
  Object.assign(mockPlayed, {s: 0, away: false});
  mockFocus.on = null;
  nav.goBack.mockClear();
  nav.replace.mockClear();
  (globalThis as Props).fetch = jest.fn(async (u: string) => ({ok: true, status: 200, text: async () => (/hls/.test(u) ? '#EXTM3U\n#EXTINF:6,\n0.ts\n' : `WEBVTT\n\n00:00.000 --> 00:59.000\n${/he$/.test(u) ? 'שלום' : 'Hello there'}\n`), headers: {get: () => null}}));
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  await close();
  await wait(500);
  jest.useRealTimers();
});
