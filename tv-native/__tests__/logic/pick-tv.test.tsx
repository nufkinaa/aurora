// Help me choose on the TV (src/screens/Pick.tsx, src/useChoice.ts), against a server that answers when the
// test says so: when a title is there, what "Not this" still has to fetch, and what a press does while the
// server does not answer.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockArt = {asked: [] as string[]};
const mockStill = new Set<() => void>(); // what waits for the remote to rest
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  NativeModules: {AuroraArt: {prefetch: async (uri: string) => (mockArt.asked.push(uri), 'ok')}},
}));
jest.mock('../../src/settle', () => ({
  ...jest.requireActual('../../src/settle'),
  whenSettled: (fn: () => void) => (mockStill.add(fn), () => void mockStill.delete(fn)),
}));
const mockScreen = {on: true};
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), useIsFocused: () => mockScreen.on, useRoute: () => ({key: 'r'}), createNavigationContainerRef: () => ({isReady: () => false}), StackActions: {}}));
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  const focus = jest.requireActual('../../src/focus');
  return {
    __esModule: true,
    default: ({ref, invert, children, ...p}: Record<string, unknown>) => {
      const node = R.useRef({requestTVFocus: () => mockAsked.push(String(p.uiId))}).current;
      R.useImperativeHandle(ref, () => node, []);
      R.useEffect(() => () => focus.noteFocusLost(node), []); // (as the real one, when it goes with the focus on it)
      p.takeFocus = () => focus.noteFocus(node, false);
      return R.createElement('Focusable', p, typeof invert === 'function' ? invert('#fff') : (children as never));
    },
  };
});
const mockAsked: string[] = [];
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Skeleton', () => ({__esModule: true, default: 'Skeleton'}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({}), useFilm: () => null, HeroFilm: () => null}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
const mockKid = {on: false};
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1', kids: mockKid.on ? {maxAge: 9} : null})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/telemetry', () => ({titleShown: () => {}, uiHit: () => {}, httpFailed: () => {}}));
jest.mock('../../src/navLock', () => ({canNavigate: () => mockNav.may, navWait: () => 0}));
const mockNav = {may: true};
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));

import {api, homeThere, setActiveProfile, setBaseUrl} from '../../src/api';
import {clearProfileCaches} from '../../src/profileScope';
import {setPrefetchProfile, warmSection} from '../../src/prefetch';
import Pick from '../../src/screens/Pick';
import theme, {onPicture} from '../../src/theme';
import {choiceAhead, useChoice} from '../../src/useChoice';

type Any = Record<string, unknown>;
const film = (n: number, o: Any = {}): Any => ({id: `tt${n}`, imdbId: `tt${n}`, title: `Film ${n}`, type: 'movie', source: 'stream', poster: `/p/${n}`, backdrop: `/b/${n}`, ...o});
let films = 0; // (every test has films of its own: a picture is fetched once in a run)
const homeOf = (items: Any[]) => ({hero: [], rows: [{id: 'foryou', title: 'For you', items}]});

// ---- the server ----
let answers: {path: string; go: (status?: number) => void}[] = [];
const sent: string[] = [];
const server: Record<string, unknown> = {};
let hold = false; // answers wait for the test
let coming = 0; // answers on their way
class Xhr {
  readyState = 0;
  status = 0;
  statusText = '';
  response = '';
  responseType = '';
  onload?: () => void;
  onerror?: () => void;
  onreadystatechange?: () => void;
  private path = '';
  open(_m: string, url: string) {
    this.path = url.replace('http://tv.test', '');
  }
  setRequestHeader() {}
  getAllResponseHeaders() {
    return 'Content-Type: application/json\r\n';
  }
  abort() {}
  send() {
    const {path} = this;
    sent.push(path);
    const go = () => {
      const key = Object.keys(server).find(k => path.startsWith(k));
      const body = key ? server[key] : undefined;
      if (body === undefined) return this.onerror?.();
      this.status = 200;
      this.response = JSON.stringify(body);
      this.readyState = 4;
      this.onload?.();
    };
    if (hold) answers.push({path, go});
    else {
      coming++;
      setTimeout(() => (coming--, go()), 0);
    }
  }
}
(globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = Xhr;

// (a busy machine: an answer, and what is asked because of it, can take longer than that)
const flush = () =>
  act(async () => {
    do await new Promise<void>(r => setTimeout(r, 30));
    while (coming);
  });
const rest = () =>
  act(async () => {
    const now = [...mockStill];
    mockStill.clear();
    now.forEach(f => f());
  });
const pushed: [string, Any][] = [];
const nav = {push: (n: string, p: Any) => pushed.push([n, p]), navigate: () => {}} as never;
let tree: TestRenderer.ReactTestRenderer;
const open = () => act(async () => void (tree = TestRenderer.create(<Pick navigation={nav} route={{} as never} />)));
const all = (type: string) => tree.root.findAll(n => (n.type as unknown) === type);
const texts = () => all('Text').map(n => n.children.filter(c => typeof c === 'string').join('')).filter(Boolean);
const has = (uiId: string) => all('Focusable').filter(n => n.props.uiId === uiId);
const press = async (uiId: string, i = 0) => {
  await act(async () => void has(uiId)[i].props.onPress());
  await flush();
};
// the title whose picture is on the screen, and that picture's address
const picture = () => String(all('AuroraNative').find(n => n.props.stands)?.props.uri || '');
const shown = () => /tt\d+/.exec(decodeURIComponent(picture()))?.[0];

beforeEach(() => {
  clearProfileCaches();
  setBaseUrl('http://tv.test');
  setActiveProfile('p1');
  setPrefetchProfile('p1');
  for (const k of Object.keys(server)) delete server[k];
  server['/api/home'] = homeOf(Array.from({length: 12}, (_, i) => film(films + i + 1)));
  server['/api/discover/meta'] = {id: 'x', synopsis: 'A story.'};
  server['/api/tuning'] = {};
  films += 100;
  answers = [];
  hold = false;
  mockScreen.on = true;
  mockKid.on = false;
  mockNav.may = true;
  for (const a of [mockArt.asked, mockAsked, sent, pushed]) a.length = 0;
  mockStill.clear();
  mockToast.mockClear();
});
afterEach(() => act(async () => tree?.unmount()));

describe('a title is there', () => {
  test('in the first frame, when Home has been read: no answer is waited for', async () => {
    await api.home('p1');
    hold = true;
    act(() => {
      tree = TestRenderer.create(<Pick navigation={nav} route={{} as never} />);
    });
    const first = shown();
    expect(first).toMatch(/^tt\d+$/);
    expect(all('Skeleton')).toHaveLength(0);
    // (Home is asked again behind it; its answer moves nothing)
    expect(answers.filter(a => a.path.startsWith('/api/home'))).toHaveLength(1);
    await act(async () => answers.forEach(a => a.go()));
    await flush();
    expect(shown()).toBe(first);
  });

  test('once the server has said it, when something was watched since Home was read', async () => {
    await api.home('p1');
    server['/api/profiles/p1/progress'] = {ok: true};
    await api.saveProgress('p1', 'm1', 100, 200);
    await open();
    expect(shown()).toBeUndefined();
    await flush();
    expect(shown()).toMatch(/^tt\d+$/);
  });
});

test('Home read as somebody else, or for another age, and answered only after the change, chooses nothing', async () => {
  hold = true;
  const ahead = choiceAhead('p1');
  clearProfileCaches(); // (AppRoot.tsx does this at every change)
  await act(async () => answers.forEach(a => a.go()));
  expect(await ahead).toBe(false);
  expect(homeThere('p1')).toBeNull();
});

describe('nothing is fetched after a press', () => {
  const pictures = (of: string) => mockArt.asked.filter(u => decodeURIComponent(u).includes(`/${of}/`)).length;

  test('"Not this": the picture and the drawn name of the next one are here once the remote has rested', async () => {
    await api.home('p1');
    await open();
    await flush();
    await rest();
    const fetched = [...mockArt.asked];
    await press('choose.again');
    const next = shown()!;
    expect(fetched.filter(u => decodeURIComponent(u).includes(`/${next}/`))).toHaveLength(2);
  });

  test('the menu rests on it: its title is chosen, its pictures fetched and its page made; the page opens with that title', async () => {
    await api.home('p1');
    sent.length = 0;
    const page = jest.fn();
    warmSection('ai', page);
    await rest();
    await flush();
    await rest();
    expect(page).toHaveBeenCalledWith('ai');
    expect(sent.filter(p => p.startsWith('/api/home'))).toEqual([]);
    expect(mockArt.asked).toHaveLength(2);
    act(() => {
      tree = TestRenderer.create(<Pick navigation={nav} route={{} as never} />);
    });
    expect(pictures(shown()!)).toBe(2);
  });

  test('made before it is opened, it makes no page of its own and fetches nothing further', async () => {
    await api.home('p1');
    mockScreen.on = false;
    await open();
    await flush();
    await rest();
    expect(mockArt.asked).toEqual([]);
    mockScreen.on = true;
    await act(async () => tree.update(<Pick navigation={nav} route={{} as never} />));
    await rest();
    expect(pictures(shown()!)).toBe(2);
  });
});

describe('Play', () => {
  const openWith = async (items: Any[]) => {
    server['/api/home'] = homeOf(items);
    await open();
    await flush();
  };
  test('a movie that is here starts; nothing stands between', async () => {
    await openWith([1, 2, 3].map(n => film(films + n, {id: `lib${n}`, source: 'downloaded'})));
    await press('choose.play');
    expect(pushed).toEqual([['Player', {id: expect.stringMatching(/^lib/), title: expect.any(String)}]]);
  });

  test.each([['a movie that is not here', {}], ['a show', {type: 'show', source: 'downloaded'}]])('%s opens its page with Play pressed', async (_what, o) => {
    await openWith([1, 2, 3].map(n => film(films + n, o)));
    await press('choose.play');
    expect(pushed).toEqual([['Detail', {item: expect.objectContaining(o), save: true}]]);
  });
});

describe('the remote', () => {
  test('the focus is not lost with "Back to …", when there is nothing further back', async () => {
    await open();
    await flush();
    await press('choose.again');
    act(() => has('choose.back')[0].props.takeFocus());
    await press('choose.back');
    expect(has('choose.back')).toHaveLength(0);
    await act(async () => void (await new Promise<void>(r => setTimeout(r, 160))));
    expect(mockAsked).toEqual(['choose.play']);
  });

  test('two quick presses on "Choose together" open one room', async () => {
    await open();
    await flush();
    await press('choose.together');
    mockNav.may = false; // (navLock.ts: the first one is still opening)
    await press('choose.together');
    expect(pushed).toEqual([['GroupPick', undefined]]);
  });
});

test('what is said of it lies on its picture: in the full colour of words, with their shadow, as on Home and on its page', async () => {
  server['/api/home'] = homeOf([film(films + 1, {why: 'Because you liked it', year: 2020, synopsis: 'A story.'})]);
  await open();
  await flush();
  const said = (words: string) => all('Text').filter(n => n.children.join('') === words).map(n => Object.assign({}, ...[n.props.style].flat(9)) as Any);
  for (const words of ['Because you liked it', '2020', 'A story.']) expect([words, said(words)]).toMatchObject([words, [{color: theme.colors.text, ...onPicture}]]);
});

test('when it would end is said of a film that is here, not of one out of the catalogue, which has to come first', async () => {
  server['/api/home'] = homeOf([film(films + 1, {id: 'lib1', source: 'downloaded'})]);
  server['/api/catalog'] = {items: [film(films + 2, {id: undefined, source: undefined})], page: 0, hasMore: false}; // (as the server sends it)
  server['/api/discover/meta'] = {runtime: '120 min'};
  await open();
  await flush();
  const says: Record<string, boolean> = {};
  for (let i = 0; i < 2; i++) {
    await flush(); // (how long it is comes a little later)
    says[shown()!] = texts().some(t => t.startsWith('ends '));
    expect(texts()).toContain('2h');
    await press('choose.again');
  }
  expect(says).toEqual({[`tt${films + 1}`]: true, [`tt${films + 2}`]: false});
});

describe('what was watched to the end', () => {
  const done = {position: 95, duration: 100, finished: true, updatedAt: 1};
  // the server's shelf "New movies" has all three, whoever watched them
  const shelf = () => {
    server['/api/home'] = {hero: [], rows: [{id: 'new-movies', title: 'New movies', items: [1, 2, 3].map(n => film(films + n, {id: `lib${n}`, source: 'downloaded'}))}]};
  };
  const watched = (...of: string[]) => (server['/api/profiles/p1/state'] = {progress: Object.fromEntries(of.map(id => [id, done]))});

  test('is not offered: neither a film that is here, nor what many people watch', async () => {
    shelf();
    server['/api/profiles/p1/state'] = {progress: {lib1: done}, streamProgress: {[`tt${films + 3}`]: done, [`tt${films + 4}`]: done}};
    server['/api/catalog'] = {items: [4, 5].map(n => film(films + n)), page: 0, hasMore: false};
    await open();
    await flush();
    const offered = [shown()];
    await press('choose.again');
    offered.push(shown());
    await press('choose.again'); // (from the start again)
    offered.push(shown());
    expect([...new Set(offered)].sort()).toEqual([`tt${films + 2}`, `tt${films + 5}`]);
  });

  test('the one that stood there and was watched since: another one is there the next time, and it is a press back', async () => {
    await open();
    await flush();
    const it = shown()!;
    await act(async () => tree.unmount());
    await choiceAhead('p1');
    await open();
    expect(shown()).toBe(it); // (nothing was watched: it is where one left it)
    await act(async () => tree.unmount());
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600000);
    watched(it);
    await act(async () => void (await choiceAhead('p1')));
    clock.mockRestore();
    await open();
    expect(shown()).toMatch(/^tt\d+$/);
    expect(shown()).not.toBe(it);
    await flush();
    await press('choose.back');
    expect(shown()).toBe(it);
  });

  test('nor is it the first one that stands there, when that was read before', async () => {
    shelf();
    watched('lib1', 'lib3');
    await api.home('p1');
    expect(await choiceAhead('p1')).toBe(false); // (with one of its own, others are asked for)
    server['/api/home'] = homeOf(Array.from({length: 12}, (_, i) => film(films + i + 1)));
    watched(...Array.from({length: 9}, (_, i) => `tt${films + i + 1}`));
    clearProfileCaches();
    for (let i = 0; i < 4; i++) {
      await choiceAhead('p1');
      act(() => {
        tree = TestRenderer.create(<Pick navigation={nav} route={{} as never} />);
      });
      expect([10, 11, 12].map(n => `tt${films + n}`)).toContain(shown());
      await flush();
      act(() => tree.unmount());
      clearProfileCaches();
    }
  });
});

describe('the server does not answer', () => {
  // a title chosen earlier stands there again, and something was watched since: Home has to be asked, and is not there
  const backWithout = async () => {
    await open();
    await flush();
    const was = shown();
    server['/api/profiles/p1/progress'] = {ok: true};
    await act(async () => void (await api.saveProgress('p1', 'm1', 100, 200)));
    await act(async () => tree.unmount());
    const home = server['/api/home'];
    delete server['/api/home'];
    await open();
    await flush();
    expect(shown()).toBe(was);
    return {was, answer: () => (server['/api/home'] = home)};
  };

  test('"Not this" goes to the one already chosen, then says so, and goes on once it answers again', async () => {
    const {was, answer} = await backWithout();
    await press('choose.again');
    const second = shown();
    expect(second).not.toBe(was);
    expect(mockToast).not.toHaveBeenCalled();
    await press('choose.again');
    expect(shown()).toBe(second);
    expect(mockToast).toHaveBeenLastCalledWith("Can't reach Aurora. Try again.");
    answer();
    await press('choose.again');
    expect(shown()).toMatch(/^tt\d+$/);
    expect([was, second]).not.toContain(shown());
  });

  test('another kind chosen meanwhile: it is not said that there is none of it', async () => {
    await backWithout();
    await press('choose.kind', 2);
    expect(texts()).not.toContain('No show to suggest right now');
    expect(mockToast).toHaveBeenLastCalledWith("Can't reach Aurora. Try again.");
  });

  test('a server without the internet: the few titles it has itself are what one chooses from', async () => {
    server['/api/home'] = homeOf([film(films + 1, {id: 'lib1', source: 'downloaded'})]);
    await open();
    await flush();
    expect(shown()).toBe(`tt${films + 1}`);
    await press('choose.again'); // the only one there is
    expect(shown()).toBe(`tt${films + 1}`);
    expect(texts()).toContain('Nothing to suggest yet');
    // with nothing of its own either, it is the server that has to be reached
    await act(async () => tree.unmount());
    clearProfileCaches();
    server['/api/home'] = homeOf([]);
    await open();
    await flush();
    expect(texts()).toContain("Can't reach Aurora");
  });

  test('a title that stands there is not "nothing to suggest" (a phone takes the page away for that)', async () => {
    await backWithout();
    await act(async () => tree.unmount());
    let choice!: ReturnType<typeof useChoice>;
    const Probe = () => ((choice = useChoice('p1')), null);
    await act(async () => void (tree = TestRenderer.create(<Probe />)));
    await flush();
    expect(choice.now).toBeTruthy();
    expect(choice.state).toBe('');
  });
});
