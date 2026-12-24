// The one "at rest" clock (src/settle.ts) and the two things that read it in
// plain modules: the Detail warm-up on a dwell (prefetch.ts) and the pictures
// fetched ahead (artPrefetch.ts — its own file has the rest).
jest.mock('react-native', () => {
  const heard: ((s: string) => void)[] = [];
  return {...jest.requireActual('./rn-stub.js'), AppState: {currentState: 'active', heard, addEventListener: (_: string, fn: (s: string) => void) => (heard.push(fn), {remove: () => {}})}};
});
const app = (s: string) => (jest.requireMock('react-native').AppState.heard as ((s: string) => void)[]).forEach(fn => fn(s));
jest.mock('@react-navigation/native', () => ({NavigationContext: require('react').createContext(null)}));
import {noteMove, whenSettled, isSettled, onMove, SETTLE_MS, _settleInternals} from '../../src/settle';
import {api, setBaseUrl, HeroItem} from '../../src/api';
import {_artInternals} from '../../src/artPrefetch';
import * as calendar from '../../src/calendar';
import {setMyList} from '../../src/myList';
import {leaveSections, pressSection, setPrefetchProfile, warmItem, warmSection, warmSections, stopPrefetch, DWELL_MS} from '../../src/prefetch';
import {warmMyList} from '../../src/useMyList';
import {clearProfileCaches} from '../../src/profileScope';
import {holdLibraryRefresh} from '../../src/realtime';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(1_000_000);
  _settleInternals.reset();
});
afterEach(() => {
  stopPrefetch();
  jest.useRealTimers();
});

test('runs once, after the rest, counted from the ask when nothing has moved', () => {
  const fn = jest.fn();
  whenSettled(fn);
  jest.advanceTimersByTime(SETTLE_MS - 1);
  expect(fn).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(5000);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(_settleInternals.armed()).toBe(false); // nothing waiting: no timer left running
});

test('a held key (a move every 110 ms) never lets it run; it runs SETTLE_MS after the last move', () => {
  const fn = jest.fn();
  whenSettled(fn);
  for (let i = 0; i < 40; i++) {
    jest.advanceTimersByTime(110);
    noteMove();
  }
  expect(fn).not.toHaveBeenCalled();
  jest.advanceTimersByTime(SETTLE_MS - 1);
  expect(fn).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledTimes(1);
});

test('a move costs no timer: during a held key the clock re-arms once per rest, not once per press', () => {
  const set = jest.spyOn(globalThis, 'setTimeout');
  whenSettled(() => {});
  const before = set.mock.calls.length;
  for (let i = 0; i < 30; i++) {
    jest.advanceTimersByTime(50); // 1.5 s of key repeat
    noteMove();
  }
  // 1.5 s / 300 ms = 5 firings that found nothing due and re-armed
  expect(set.mock.calls.length - before).toBeLessThanOrEqual(6);
  set.mockRestore();
});

test('withdrawn before the rest: never runs', () => {
  const fn = jest.fn();
  const off = whenSettled(fn);
  jest.advanceTimersByTime(100);
  off();
  jest.advanceTimersByTime(5000);
  expect(fn).not.toHaveBeenCalled();
});

test('each ask has its own rest; a longer one is not run with a shorter one', () => {
  const short = jest.fn();
  const long = jest.fn();
  whenSettled(long, 450);
  whenSettled(short, 300);
  jest.advanceTimersByTime(300);
  expect(short).toHaveBeenCalledTimes(1);
  expect(long).not.toHaveBeenCalled();
  jest.advanceTimersByTime(150);
  expect(long).toHaveBeenCalledTimes(1);
});

test('an ask made from inside a settled callback waits for its own rest', () => {
  const second = jest.fn();
  whenSettled(() => whenSettled(second));
  jest.advanceTimersByTime(SETTLE_MS);
  expect(second).not.toHaveBeenCalled();
  jest.advanceTimersByTime(SETTLE_MS);
  expect(second).toHaveBeenCalledTimes(1);
});

test('isSettled follows the last move; onMove hears every move until withdrawn', () => {
  const heard = jest.fn();
  const off = onMove(heard);
  noteMove();
  expect(isSettled()).toBe(false);
  jest.advanceTimersByTime(SETTLE_MS);
  expect(isSettled()).toBe(true);
  noteMove();
  expect(heard).toHaveBeenCalledTimes(2);
  off();
  noteMove();
  expect(heard).toHaveBeenCalledTimes(2);
});

describe('the Detail warm-up on a dwell', () => {
  const card = (n: number) => ({id: `lib${n}`, imdbId: `tt000${n}`, title: `t${n}`, type: 'movie'}) as HeroItem;
  let meta: jest.SpyInstance;
  let item: jest.SpyInstance;
  beforeEach(() => {
    setBaseUrl('http://tv.test');
    meta = jest.spyOn(api, 'discoverMeta').mockResolvedValue({} as never);
    item = jest.spyOn(api, 'item').mockResolvedValue({} as never);
  });
  afterEach(() => {
    meta.mockRestore();
    item.mockRestore();
  });

  test('a card focus holds for DWELL_MS: its two reads are made, and its picture and name, once', () => {
    noteMove();
    warmItem(card(1));
    jest.advanceTimersByTime(DWELL_MS - 1);
    expect(meta).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(meta).toHaveBeenCalledTimes(1);
    expect(meta).toHaveBeenCalledWith('movie', 'tt0001');
    expect(item).toHaveBeenCalledTimes(1);
  });

  test('a run along a shelf reads nothing; only the card it stops on is read', () => {
    for (let i = 1; i <= 12; i++) {
      noteMove();
      warmItem(card(i));
      jest.advanceTimersByTime(110);
    }
    expect(meta).not.toHaveBeenCalled();
    jest.advanceTimersByTime(DWELL_MS);
    expect(meta).toHaveBeenCalledTimes(1);
    expect(meta).toHaveBeenCalledWith('movie', 'tt00012');
  });

  test('focus leaves for something that is not a card (a hero button, the rail): the card it left is not read', () => {
    noteMove();
    warmItem(card(3));
    jest.advanceTimersByTime(DWELL_MS - 50);
    noteMove(); // focus went somewhere that never calls warmItem
    jest.advanceTimersByTime(5000);
    expect(meta).not.toHaveBeenCalled(); // (the old private timer fired regardless)
  });

  describe('what the press on it needs', () => {
    let start: jest.SpyInstance;
    let state: jest.SpyInstance;
    beforeEach(() => {
      state = jest.spyOn(api, 'state').mockResolvedValue({progress: {}} as never);
      start = jest.spyOn(api, 'start').mockResolvedValue({v: 1, reads: null});
      jest.spyOn(api, 'tvTuning').mockResolvedValue({});
      setPrefetchProfile('p1');
    });
    afterEach(() => {
      setPrefetchProfile(null);
      jest.restoreAllMocks();
    });
    const rest = (it: object) => {
      noteMove();
      warmItem(it as HeroItem);
      jest.advanceTimersByTime(DWELL_MS);
      return item.mock.calls.map(c => c[0]);
    };
    test('an episode plays from its card: its own file is asked about, not its whole show', () => {
      expect(rest({id: 'e4', showId: 's1', season: 1, episode: 4, title: 'Four', progress: {position: 604, duration: 2400}})).toEqual(['e4']);
      expect(start.mock.calls.map(c => c.slice(0, 2))).toEqual([['e4', 600]]);
      expect(state).toHaveBeenCalledTimes(1); // (where it was left: the player asks nothing before it starts)
    });
    test('an episode that is not here opens its show, which is', () => {
      expect(rest({id: 'stream|tt9|2|1', source: 'stream', away: true, type: 'show', showId: 's1', imdbId: 'tt9', title: 'S'})).toEqual(['s1']);
      expect(start).not.toHaveBeenCalled();
      expect(state).not.toHaveBeenCalled();
    });
    test('a title of the catalogue that is here opens with the copy that is here', () => {
      expect(rest({id: 'tt5', source: 'stream', type: 'movie', imdbId: 'tt5', inLibrary: 'lib5', title: 'F'})).toEqual(['lib5']);
      expect(rest({id: 'tt6', source: 'stream', type: 'movie', imdbId: 'tt6', title: 'G'})).toEqual(['lib5']);
    });
  });

  const read = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  test('its page is made once both answers are in and focus still rests there', async () => {
    const page = jest.fn();
    noteMove();
    warmItem(card(4), page);
    jest.advanceTimersByTime(DWELL_MS);
    expect(page).not.toHaveBeenCalled();
    await read();
    jest.advanceTimersByTime(1000);
    expect(page.mock.calls).toEqual([[card(4)]]);
  });

  test('…and not when focus went on meanwhile, or the title could not be read', async () => {
    const page = jest.fn();
    noteMove();
    warmItem(card(5), page);
    jest.advanceTimersByTime(DWELL_MS);
    noteMove();
    await read();
    jest.advanceTimersByTime(5000);
    item.mockRejectedValue(new Error('gone'));
    warmItem(card(6), page);
    jest.advanceTimersByTime(DWELL_MS);
    await read();
    jest.advanceTimersByTime(5000);
    expect(page).not.toHaveBeenCalled();
  });
});

describe('a section the rail rests on', () => {
  const poster = (n: number) => ({id: `tt00${n}`, imdbId: `tt00${n}`, title: `t${n}`, type: 'movie', source: 'stream', poster: `https://images.metahub.space/poster/small/tt00${n}/img`}) as HeroItem;
  const fetched: string[] = [];
  let catalog: jest.SpyInstance;
  const soon = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  beforeEach(() => {
    fetched.length = 0;
    clearProfileCaches();
    _artInternals.reset();
    _artInternals.setNative({prefetch: async u => (fetched.push(u), 'ok'), fetch: async () => 'fail'});
    setBaseUrl('http://tv.test');
    setPrefetchProfile('p1');
    jest.spyOn(api, 'shelf').mockResolvedValue([]);
    catalog = jest.spyOn(api, 'catalog').mockResolvedValue({items: Array.from({length: 20}, (_, i) => poster(i)), page: 0, hasMore: true});
  });
  afterEach(() => jest.restoreAllMocks());

  test('its first screen of posters is read and decoded, the next time without asking again', async () => {
    noteMove();
    warmSection('movies');
    jest.advanceTimersByTime(60);
    await soon();
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(new Set(fetched).size).toBe(14);
    warmSection('movies');
    jest.advanceTimersByTime(60);
    await soon();
    expect(catalog).toHaveBeenCalledTimes(1);
  });

  describe('all of them, after Home', () => {
    let genres: jest.SpyInstance;
    const pass = async (ms: number) => {
      for (let t = 0; t < ms; t += 100) {
        jest.advanceTimersByTime(100);
        await soon();
      }
    };
    beforeEach(() => {
      genres = jest.spyOn(api, 'catalogGenres').mockResolvedValue({genres: ['Drama']});
      jest.spyOn(api, 'watchlist').mockResolvedValue({items: []});
      jest.spyOn(api, 'state').mockResolvedValue({progress: {}} as never);
      jest.spyOn(api, 'tvTuning').mockResolvedValue({});
      warmSections();
    });
    test('one after the other', async () => {
      await pass(10000);
      expect(catalog).toHaveBeenCalledTimes(2);
      expect(genres).toHaveBeenCalledTimes(2);
    });
    test('a film that starts has the line to itself; they go on after it', async () => {
      holdLibraryRefresh('player:1', true);
      await pass(20000);
      expect(catalog).not.toHaveBeenCalled();
      holdLibraryRefresh('player:1', false);
      await pass(20000);
      expect(catalog).toHaveBeenCalledTimes(2);
    });
    test('the person left while one was read: the others are not asked for', async () => {
      let answer: (v: object) => void = () => {};
      catalog.mockImplementationOnce(() => new Promise(r => (answer = r)));
      await pass(3000);
      expect(catalog).toHaveBeenCalledTimes(1);
      stopPrefetch();
      answer({items: [], page: 0, hasMore: false});
      await pass(20000);
      expect(genres).not.toHaveBeenCalled();
      expect(catalog).toHaveBeenCalledTimes(1);
    });
  });

  test('walked over: nothing is asked for it', async () => {
    noteMove();
    warmSection('movies');
    jest.advanceTimersByTime(40);
    noteMove();
    warmSection('settings');
    jest.advanceTimersByTime(500);
    await soon();
    expect(catalog).not.toHaveBeenCalled();
  });

  test('what was read for somebody who left is not kept for the next one', async () => {
    let answer: (v: {items: HeroItem[]; page: number; hasMore: boolean}) => void = () => {};
    catalog.mockImplementationOnce(() => new Promise(r => (answer = r)));
    noteMove();
    warmSection('movies');
    jest.advanceTimersByTime(60);
    clearProfileCaches();
    answer({items: [poster(1)], page: 0, hasMore: true});
    await soon();
    setPrefetchProfile('p2');
    warmSection('movies');
    jest.advanceTimersByTime(60);
    await soon();
    expect(catalog).toHaveBeenCalledTimes(2);
  });
});

// The page OK opens in the menu, made while the focus rests on its name (src/prefetch.ts warmSection). My List opened in
// 50 ms with it and in 130-165 ms without (Mi TV): it was made only after the server had answered, and a rest more.
describe('the page of what the menu rests on', () => {
  const page = jest.fn();
  let list: jest.SpyInstance;
  let days: jest.SpyInstance;
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
  const film = (id: string) => ({id, type: 'movie', title: id, source: 'downloaded'}) as HeroItem;
  const slow = <T>(v: T, ms = 2000) => new Promise<T>(ok => setTimeout(() => ok(v), ms));
  const rest = (key: 'list' | 'movies') => {
    noteMove();
    warmSection(key, page);
  };
  beforeEach(() => {
    page.mockClear();
    clearProfileCaches();
    _artInternals.reset();
    _artInternals.setNative({prefetch: async () => 'ok', fetch: async () => 'fail'});
    setBaseUrl('http://tv.test');
    setPrefetchProfile('p1');
    list = jest.spyOn(api, 'myList').mockResolvedValue({items: [film('a')]});
    jest.spyOn(api, 'state').mockResolvedValue({progress: {}} as never);
    days = jest.spyOn(calendar, 'loadComingUp').mockResolvedValue(null as never);
    jest.spyOn(api, 'toggleWatchlist').mockResolvedValue({} as never);
  });
  afterEach(() => {
    leaveSections();
    jest.restoreAllMocks();
  });
  const wasRead = async () => {
    await warmMyList('p1');
  };

  test('is made of what is kept, however long the server takes', async () => {
    await wasRead();
    list.mockImplementation(() => slow({items: [film('a')]}));
    rest('list');
    await pass(SETTLE_MS - 1);
    expect(page).not.toHaveBeenCalled(); // (the menu is gone through at a press every 280 ms)
    await pass(1);
    expect(page).toHaveBeenCalledWith('list');
  });
  test('with nothing kept, it is made with the answer: no other rest after it', async () => {
    list.mockImplementation(() => slow({items: [film('a')]}, 400));
    rest('list');
    await pass(455);
    expect(page).not.toHaveBeenCalled();
    await pass(10);
    expect(page).toHaveBeenCalledWith('list');
  });
  test('a list with nothing on it, or nothing left to watch, has a page too', async () => {
    list.mockResolvedValue({items: []});
    rest('list');
    await pass(SETTLE_MS);
    expect(page).toHaveBeenCalledWith('list');
  });
  test('OK goes down before that: it is made while the key is on its way up', async () => {
    await wasRead();
    rest('list');
    await pass(90);
    pressSection();
    expect(page).toHaveBeenCalledWith('list');
  });
  test('walked past, nothing is made; nor by an OK after the menu has shut', async () => {
    await wasRead();
    rest('list');
    await pass(280);
    rest('movies');
    leaveSections();
    pressSection();
    await pass(5000);
    expect(page).not.toHaveBeenCalled();
  });
  test('the list was changed: it is read again at once, and the page is not made of the old one', async () => {
    jest.spyOn(api, 'catalog').mockResolvedValue({items: [], page: 0, hasMore: false});
    warmSections();
    await wasRead();
    list.mockImplementation(() => slow({items: [film('b'), film('a')]}, 500));
    await setMyList('p1', film('b') as never, true);
    rest('list');
    await pass(SETTLE_MS + 100);
    expect(page).not.toHaveBeenCalled();
    await pass(500);
    expect(page).toHaveBeenCalledTimes(1);
    leaveSections();
    list.mockResolvedValue({items: [film('c'), film('b'), film('a')]});
    await setMyList('p1', film('c') as never, true);
    await pass(SETTLE_MS + 50);
    list.mockImplementation(() => slow({items: []}, 5000));
    page.mockClear();
    rest('list');
    await pass(SETTLE_MS);
    expect(page).toHaveBeenCalledTimes(1);
  });
  test('a list of yesterday is not made a page of', async () => {
    await wasRead();
    jest.setSystemTime(Date.now() + 24 * 3600e3);
    list.mockImplementation(() => slow({items: [film('a')]}, 1000));
    rest('list');
    await pass(900);
    expect(page).not.toHaveBeenCalled();
    await pass(200);
    expect(page).toHaveBeenCalledTimes(1);
  });
  test('the television woke with the menu on it: the page that was thrown away is made again', async () => {
    await wasRead();
    rest('list');
    await pass(400);
    expect(page).toHaveBeenCalledTimes(1);
    expect(days).toHaveBeenCalled();
    app('active');
    await pass(400);
    expect(page).toHaveBeenCalledTimes(2);
    leaveSections();
    app('active');
    await pass(1000);
    expect(page).toHaveBeenCalledTimes(2);
  });
});
