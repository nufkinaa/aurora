// Pictures fetched ahead of the cards (src/artPrefetch.ts, src/cardArt.ts):
// the address and headers are the card's own, the plan is bounded, nothing
// starts during a run of presses, and a move drops what had not started.
import {setActiveProfile, setBaseUrl, setSession, HeroItem} from '../../src/api';
import {cardArt, heroArt, heroStandIn, lyingPictures, prefetchable} from '../../src/cardArt';
import {blurOf, forgetDrawn, markDrawn, takeBlur, wasDrawn} from '../../src/blur';
import {clearImageMemory} from '../../src/perfTier';
import {clearProfileCaches} from '../../src/profileScope';
import {noteMove} from '../../src/settle';
import {artFirst, artIdle, artNow, planPrefetch, IDLE_MS, LIMITS, LIMITS_LITE, LIMITS_LOW, _artInternals} from '../../src/artPrefetch';

let mockLow = false;
jest.mock('../../src/perfTier', () => ({...jest.requireActual('../../src/perfTier'), isLowRam: () => mockLow}));

const BASE = 'http://tv.test:4000';
const poster = (i: number): HeroItem => ({id: `m${i}`, title: `t${i}`, type: 'movie', poster: `https://images.metahub.space/poster/small/tt${1000 + i}/img`}) as HeroItem;

beforeEach(() => {
  setBaseUrl(BASE);
  setSession('sess-1');
  setActiveProfile('prof-1');
  _artInternals.reset();
  forgetDrawn();
  mockLow = false;
});

describe('the address is the card\'s', () => {
  test('a poster the server sizes: the proxied address at the card\'s width step, with the session headers', () => {
    const it = poster(1);
    const src = prefetchable(it)!;
    // PixelRatio 2 in the stub: 124dp → 248px → the 256 step
    expect(src.uri).toBe(`${BASE}/img/ext?u=${encodeURIComponent(it.poster!)}&w=256`);
    expect(src.headers).toEqual({'X-Session': 'sess-1', 'X-Profile': 'prof-1'});
    // and it IS what the card's <Image> is given
    expect(src).toEqual(cardArt(it).src);
  });

  test('a library cover', () => {
    const it = {id: 'abc123', title: 'x', type: 'movie', cover: '/img/abc123'} as HeroItem;
    expect(prefetchable(it)!.uri).toBe(`${BASE}/img/abc123?w=256`);
  });

  test('Continue Watching: the title\'s landscape art at the lying card\'s step, never a frame of the film', () => {
    const it = {...poster(2), imdbId: 'tt1002', progress: {position: 300, duration: 6000}} as HeroItem;
    // 212dp → 424px → the 480 step
    const u = encodeURIComponent('https://images.metahub.space/background/medium/tt1002/img');
    expect(prefetchable(it, {wide: true, frame: true})!.uri).toBe(`${BASE}/img/ext?u=${u}&w=480&v=2`);
    // the poster stands in should that one not come
    expect(cardArt(it, {wide: true, frame: true}).second).toBe(it.poster);
    const lib = {id: 'lib1', title: 'x', type: 'movie', cover: '/img/lib1', progress: {position: 300, duration: 6000}} as HeroItem;
    const f = prefetchable(lib, {wide: true, frame: true})!;
    expect(f.uri).toBe(`${BASE}/img/lib1?w=480`);
    expect(f).toEqual(cardArt(lib, {wide: true, frame: true}).src);
  });

  test('a picture the server cannot size is left to the card (it is decoded at the view\'s size, another cache key)', () => {
    const it = {id: 'x', title: 'x', type: 'movie', poster: 'https://example.org/p.jpg'} as HeroItem;
    expect(cardArt(it).src!.uri).toBe('https://example.org/p.jpg');
    expect(prefetchable(it)).toBeNull();
    expect(prefetchable({id: 'y', title: 'y'} as HeroItem)).toBeNull();
  });

  test('no session, no profile: no headers (an open server)', () => {
    setSession(null);
    setActiveProfile(null);
    expect(prefetchable(poster(3))!.headers).toBeUndefined();
  });
});

describe('what stands in for a title\'s large picture', () => {
  const hub = 'https://images.metahub.space/background/medium/tt1004/img';
  const ext = (u: string, w: number) => `${BASE}/img/ext?u=${encodeURIComponent(u)}&w=${w}`;
  test('its poster, when its own backdrop is the very picture that did not come', () => {
    const it = {...poster(4), imdbId: 'tt1004', backdrop: hub} as HeroItem;
    expect(heroArt(it)!.uri).toContain(encodeURIComponent(hub));
    expect(heroStandIn(it).src!.uri).toBe(ext(it.poster!, 480));
    expect(heroStandIn(it).blur).toBe(true);
    // (one of the library, without the catalogue's id: its backdrop was asked for first already)
    const lib = {id: 'l', title: 'x', type: 'movie', backdrop: '/img/bd', cover: '/img/l'} as HeroItem;
    expect(heroArt(lib)!.uri).toContain('/img/bd');
    expect(heroStandIn(lib).src!.uri).toBe(`${BASE}/img/l?w=480`);
  });
  test('its own backdrop, when that is another one', () => {
    const it = {...poster(4), imdbId: 'tt1004', backdrop: 'https://image.tmdb.org/t/p/original/a.jpg'} as HeroItem;
    expect(heroStandIn(it).src!.uri).toContain(encodeURIComponent(it.backdrop!));
    expect(heroStandIn(it).blur).toBe(false);
  });
  test('a lying card tries each picture once: the same address again would never answer, and the poster never come', () => {
    const it = {...poster(4), imdbId: 'tt1004', backdrop: hub} as HeroItem;
    expect(lyingPictures(it)).toEqual([hub, it.poster]);
    expect(lyingPictures({...it, backdrop: 'https://image.tmdb.org/t/p/original/a.jpg'})).toHaveLength(3);
  });
  test('nothing, when it has nothing', () => {
    expect(heroStandIn({id: 'n', title: 'n', type: 'movie'} as HeroItem).src).toBeNull();
  });
});

describe('the placeholders', () => {
  const pic = (of: string) => `data:image/webp;base64,${of}`;
  const answer = (from: number, n: number) => ({_blur: Object.fromEntries(Array.from({length: n}, (_, i) => [`/img/b${from + i}`, pic(String(from + i))]))});
  test('those sent again with the last answer are the last to go', () => {
    takeBlur(answer(0, 300)); // Home, at the start
    takeBlur(answer(1000, 2700)); // an evening of walls
    takeBlur(answer(0, 300)); // Home again
    takeBlur(answer(5000, 300)); // and one more wall
    expect(blurOf('/img/b0')).toBe(pic('0'));
    expect(blurOf('/img/b1000')).toBeNull();
  });
});

describe('planPrefetch', () => {
  const s = (u: string) => ({uri: u});
  test('in order, each address once, nothing already known, at most max', () => {
    const plan = planPrefetch([s('a'), null, s('b'), s('a'), s('c'), undefined, s('d'), s('e')], u => u === 'c', 3);
    expect(plan.map(p => p.uri)).toEqual(['a', 'b', 'd']);
    expect(planPrefetch([s('a')], () => false, 0)).toEqual([]);
  });
  test('the tiers only ever shrink the plan', () => {
    for (const k of ['row', 'shelves', 'gridRows', 'total', 'flying'] as const) {
      expect(LIMITS_LITE[k]).toBeLessThanOrEqual(LIMITS[k]);
      expect(LIMITS_LOW[k]).toBeLessThanOrEqual(LIMITS_LITE[k]);
    }
    expect(LIMITS.total).toBeLessThanOrEqual(20);
    expect(LIMITS.flying).toBeLessThanOrEqual(4);
  });
});

describe('at rest only, a few at a time', () => {
  type Call = {uri: string; headers: Record<string, string> | null; decoded: boolean; done: (r: 'hit' | 'ok' | 'fail') => void};
  let calls: Call[];
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    calls = [];
    const ask = (decoded: boolean) => (uri: string, headers: Record<string, string> | null) => new Promise<'hit' | 'ok' | 'fail'>(res => calls.push({uri, headers, decoded, done: res}));
    _artInternals.setNative({prefetch: ask(true), fetch: ask(false)});
  });
  afterEach(() => {
    _artInternals.setNative(undefined);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const wish = (from: number, n: number) => () => Array.from({length: n}, (_, i) => prefetchable(poster(from + i)));
  const uris = (from: number, n: number) => wish(from, n)().map(s => s!.uri);

  test('nothing is asked for while presses keep coming; one rest asks, four at a time, with the headers', async () => {
    for (let i = 0; i < 10; i++) {
      artIdle('row', wish(100 + i, 6));
      jest.advanceTimersByTime(IDLE_MS - 50); // a held key: 50–110 ms a press
      expect(calls.length).toBe(0);
    }
    jest.advanceTimersByTime(60);
    expect(calls.length).toBe(4);
    expect(_artInternals.queued()).toBe(2);
    expect(calls[0].uri).toBe(prefetchable(poster(109))!.uri);
    expect(calls[0].headers).toEqual({'X-Session': 'sess-1', 'X-Profile': 'prof-1'});
    calls[0].done('ok');
    await flush();
    expect(calls.length).toBe(5);
    // fetched: a card that mounts now skips its placeholder
    expect(wasDrawn(calls[0].uri)).toBe(true);
    expect(wasDrawn(calls[1].uri)).toBe(false);
  });

  test('a focus move drops what had not started; the next rest does not ask twice for what is in flight', async () => {
    artIdle('row', wish(200, 6));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.length).toBe(4);
    artIdle('row', wish(200, 6)); // focus moved
    expect(_artInternals.queued()).toBe(0);
    jest.advanceTimersByTime(IDLE_MS);
    // the two that were dropped are asked for now — as the in-flight ones allow
    expect(calls.length).toBe(4);
    expect(_artInternals.queued()).toBe(2);
    calls[0].done('hit');
    calls[1].done('fail');
    await flush();
    expect(calls.length).toBe(6);
    expect(new Set(calls.map(c => c.uri)).size).toBe(6);
    // a failure may be asked for again at a later rest
    expect(wasDrawn(calls[1].uri)).toBe(false);
  });

  test('every place\'s wish is one plan, capped at the total', () => {
    artIdle('row', wish(300, 6));
    artIdle('shelves', wish(400, 14));
    artIdle('grid', wish(500, 18));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.length + _artInternals.queued()).toBe(LIMITS.total);
  });

  test('a page that was left wishes for nothing more: the wall that is rested on gets its own pictures', () => {
    noteMove();
    artIdle('row', wish(320, 6)); // Home, only passed through
    artIdle('shelves', wish(330, 14));
    noteMove();
    artIdle('grid', wish(350, 14));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.map(c => c.uri)).toEqual(uris(350, 4));
    expect(_artInternals.queued()).toBe(10);
  });

  test('a picture this run has drawn is not asked for again', async () => {
    artIdle('row', wish(700, 6));
    jest.advanceTimersByTime(IDLE_MS);
    for (let i = 0; i < 6; i++) {
      calls[i].done('ok');
      await flush();
    }
    expect(calls.length).toBe(6);
    expect(wasDrawn(calls[0].uri)).toBe(true);
    artIdle('row', wish(700, 6));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.length).toBe(6);
  });

  test('what OK would open is not thrown away by the shelf\'s own wish at the same rest', async () => {
    artIdle('row', wish(800, 6));
    jest.advanceTimersByTime(IDLE_MS); // four in the air, two wait
    artIdle('row', wish(800, 6)); // the focus moves
    artFirst(wish(850, 2)()); // …rests: the title's picture and its name (prefetch.ts)
    jest.advanceTimersByTime(IDLE_MS); // …and the shelf's
    for (let i = 0; i < 4; i++) calls[i].done('ok');
    await flush();
    expect(calls.map(c => c.uri)).toEqual([...uris(800, 4), ...uris(850, 2), ...uris(804, 2)]);
  });

  test('the phone: what still waits and is wanted again is not lost', async () => {
    artNow(wish(900, 6)()); // four in the air, two wait
    artNow(wish(904, 3)());
    for (let i = 0; i < 4; i++) calls[i].done('ok');
    await flush();
    expect(calls.map(c => c.uri)).toEqual(uris(900, 7));
  });

  test('another person comes in while pictures wait: they are fetched the next time they are wanted', async () => {
    artIdle('row', wish(1000, 6));
    jest.advanceTimersByTime(IDLE_MS);
    clearProfileCaches();
    for (let i = 0; i < 4; i++) calls[i].done('ok');
    await flush();
    artIdle('row', wish(1000, 6));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.map(c => c.uri)).toEqual(uris(1000, 6));
  });

  test('after a film has taken the pictures\' memory they are fetched again', async () => {
    artIdle('row', wish(1100, 4));
    jest.advanceTimersByTime(IDLE_MS);
    for (let i = 0; i < 4; i++) calls[i].done('ok');
    await flush();
    clearImageMemory();
    expect(wasDrawn(calls[0].uri)).toBe(false); // (a card has its placeholder again)
    artIdle('row', wish(1100, 4));
    jest.advanceTimersByTime(IDLE_MS);
    expect(calls.length).toBe(8);
  });

  test('a picture that has made room for many others since is not counted as in memory', () => {
    markDrawn('first');
    markDrawn('second');
    for (let i = 0; i < 100; i++) markDrawn(`p${i}`);
    markDrawn('first'); // (seen again)
    for (let i = 100; i < 119; i++) markDrawn(`p${i}`);
    expect(wasDrawn('second')).toBe(false);
    expect(wasDrawn('first')).toBe(true);
  });

  test('a TV that is short of memory has the bytes of what OK would open, one at a time, and decodes nothing for it', async () => {
    mockLow = true;
    artFirst(wish(1200, 2)());
    expect(calls.map(c => [c.uri, c.decoded])).toEqual([[uris(1200, 1)[0], false]]);
    calls[0].done('ok');
    await flush();
    expect(calls.map(c => c.uri)).toEqual(uris(1200, 2));
    expect(wasDrawn(calls[0].uri)).toBe(false);
  });

  test('without the native module nothing happens', () => {
    _artInternals.setNative(undefined);
    artIdle('row', wish(600, 6));
    jest.advanceTimersByTime(IDLE_MS * 2);
    expect(calls.length).toBe(0);
  });
});
