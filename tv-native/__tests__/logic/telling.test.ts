// What the apps measure and tell (usage.ts, telemetry.ts, trail.ts): the real modules, over a remote, a
// clock, a store and a server that are stand-ins. `boot()` starts the app; again with the store it left,
// and it is the next start of the same box.
export {}; // (a module: its names are its own)
type Fn = (...a: any[]) => any;
type Tel = {s?: 1; e?: {k: string; m: string; n: number; c?: Record<string, number>}[]; t?: [string, number, string?][]; u?: [string, string, string, number, 1?][]};
type Batch = {profile: string; events: {n: string; p: Record<string, unknown>}[]; tel?: Tel};

jest.setTimeout(30000); // (the first start loads half the app, on a PC that may be busy)

let sent: Batch[] = [];
// what the server says to the next batch: a status, with its headers, or null when it is not there
let answer: () => {status: number; headers?: Record<string, string>} | null = () => ({status: 200});
const words = {error: console.error, warn: console.warn};

const boot = (left: Map<string, string> | null = null) => {
  if (left) jest.clearAllTimers(); // (the run before this one is gone)
  jest.resetModules();
  Object.assign(console, words);
  const apps: Fn[] = [];
  const remote: Fn[] = [];
  const device: [string, Fn][] = [];
  const stub = jest.requireActual('./rn-stub.js');
  jest.doMock('react-native', () => ({
    ...stub,
    AppState: {currentState: 'active', addEventListener: (_: string, fn: Fn) => (apps.push(fn), {remove: () => {}})},
    TVEventHandler: {addListener: (fn: Fn) => (remote.push(fn), {remove: () => {}})},
    DeviceEventEmitter: {addListener: (name: string, fn: Fn) => (device.push([name, fn]), {remove: () => {}})},
  }));
  const store: Map<string, string> = require('@react-native-async-storage/async-storage').__store;
  store.clear();
  if (left) for (const [k, v] of left) store.set(k, v);
  const usage = require('../../src/usage') as typeof import('../../src/usage');
  const tel = require('../../src/telemetry') as typeof import('../../src/telemetry');
  const trail = require('../../src/trail') as typeof import('../../src/trail');
  const {clearProfileCaches} = require('../../src/profileScope') as typeof import('../../src/profileScope');
  require('../../src/api').setBaseUrl('http://tv.test');
  return {
    usage,
    tel,
    trail,
    store,
    change: clearProfileCaches,
    /** Somebody comes in, and says yes to usage stats. */
    enter: (id: string, on = true) => {
      usage.setUsageProfile(id);
      usage.setUsageEnabled(on);
    },
    /** A batch leaves (timings and counts go with the next thing there is to say). */
    tell: async () => {
      usage.track('feat', {f: 'test'});
      await wait(21000);
    },
    app: (s: 'active' | 'background') => apps.forEach(f => f(s)),
    key: (eventType: string, eventKeyAction?: number) => remote.forEach(f => f({eventType, eventKeyAction})),
    /** Back: Android hands it to whoever listens for it, and never to the remote's own listener. */
    back: () => device.forEach(([name, f]) => name === 'hardwareBackPress' && f()),
  };
};
const wait = (ms: number) => {
  jest.advanceTimersByTime(Math.max(0, ms - 50));
  return jest.advanceTimersByTimeAsync(Math.min(ms, 50));
};
const kinds = (b?: Batch) => (b?.tel?.e || []).map(e => e.m);
const timed = (name: string) => sent.flatMap(b => b.tel?.t || []).filter(t => t[0] === name).map(t => t[1]);

beforeEach(() => {
  jest.useFakeTimers({now: new Date('2026-12-23T18:00:00Z')});
  sent = [];
  answer = () => ({status: 200});
  (globalThis as {fetch: unknown}).fetch = async (_: string, o: {body: string}) => {
    const a = answer();
    if (!a) throw new TypeError('Network request failed');
    if (a.status < 400) sent.push(JSON.parse(o.body));
    return {status: a.status, headers: {get: (k: string) => a.headers?.[k] ?? null}};
  };
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  Object.assign(console, words);
  delete (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__;
});

test('a profile is left: what was counted under it goes out with it', async () => {
  const {tel, enter, change} = boot();
  await wait(100);
  enter('ann');
  tel.reportError('media', 'the film stopped');
  tel.uiHit('detail.play');
  tel.tmValue('seek_resume', 900, 'direct');
  change();
  await wait(100);
  expect(sent).toHaveLength(1);
  expect(sent[0].profile).toBe('ann');
  expect(kinds(sent[0])).toEqual(['the film stopped']);
  expect(sent[0].tel?.u).toHaveLength(1);
  expect(sent[0].tel?.t).toEqual([['seek_resume', 900, 'direct']]);
});

test('what went wrong at the wall or the sign-in waits for whoever comes in; what the last person’s screens still said does not', async () => {
  const {tel, enter, change} = boot();
  await wait(100);
  enter('ann');
  change(); // she leaves
  tel.reportError('js', 'said by her screens as they closed');
  change(); // the wall is up
  tel.reportError('js', 'the wall could not be drawn');
  change(); // somebody is chosen
  enter('ben');
  await wait(21000);
  expect(sent.map(b => [b.profile, ...kinds(b)])).toEqual([['ben', 'the wall could not be drawn']]);
});

test('a batch the server was not there for comes back only to the person it was about', async () => {
  const {tel, enter} = boot();
  await wait(100);
  enter('ann');
  tel.reportError('js', 'hers');
  answer = () => null;
  enter('ben'); // hers goes out as she leaves, and does not arrive
  await wait(100);
  answer = () => ({status: 200});
  tel.reportError('js', 'his');
  await wait(21000);
  expect(sent.map(b => [b.profile, ...kinds(b)])).toEqual([['ben', 'his']]);
});

test('…and not to one who has said no meanwhile', async () => {
  const {tel, usage, enter, app} = boot();
  await wait(100);
  enter('ann');
  tel.reportError('js', 'before the no');
  answer = () => null;
  app('background');
  usage.setUsageEnabled(false);
  await wait(100);
  expect(tel.pending()).toBe(false);
});

test('a server that is starting again (502) has not taken the batch: its errors, and that this run began, are said again', async () => {
  const {tel, enter} = boot();
  await wait(100);
  enter('ann');
  tel.reportError('js', 'the first');
  answer = () => ({status: 502});
  await wait(21000);
  expect(sent).toEqual([]);
  answer = () => ({status: 200});
  tel.reportError('js', 'the second');
  await wait(21000);
  expect(sent).toHaveLength(1);
  expect(kinds(sent[0]).sort()).toEqual(['the first', 'the second']);
  expect(sent[0].tel?.s).toBe(1);
  // (said once)
  tel.reportError('js', 'the third');
  await wait(21000);
  expect(kinds(sent[1])).toEqual(['the third']);
  expect(sent[1].tel?.s).toBeUndefined();
});

const lastRun = async (store: Map<string, string>) => {
  const {enter} = boot(store);
  await wait(100);
  enter('ann');
  await wait(21000);
  return kinds(sent[sent.length - 1]).filter(m => m.startsWith('the last run ended'));
};

test('the power goes on Home after a film: the last run ended on screen, not while playing', async () => {
  const {tel, store} = boot();
  await wait(100);
  tel.setScreen('tv:home');
  tel.setScreen('tv:player');
  tel.playFirstFrame(900, {});
  tel.setScreen('tv:home', true);
  await wait(100);
  expect(await lastRun(new Map(store))).toEqual(['the last run ended while on screen']);
});

test('…and in a film that had been left for a moment and come back to: while playing', async () => {
  const {tel, store, app} = boot();
  await wait(100);
  tel.setScreen('tv:player');
  tel.playFirstFrame(900, {});
  app('background');
  app('active');
  await wait(100);
  expect(await lastRun(new Map(store))).toEqual(['the last run ended while playing']);
});

test('the phone’s player is a player too: a start holds the batches back, its own seek is no seek, and an end is “while playing”', async () => {
  (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__ = true;
  const {tel, store} = boot();
  await wait(5000);
  tel.setScreen('phone:player');
  expect(tel.quiet()).toBe(false);
  tel.seekStarted(1200); // to where the person left
  expect(tel.seeking()).toBe(false);
  tel.playFirstFrame(900, {});
  expect(tel.quiet()).toBe(true);
  await wait(100);
  expect(await lastRun(new Map(store))).toEqual(['the last run ended while playing']);
});

test('a film left in the middle of a seek: the next one is not seeking', async () => {
  const {tel, enter, tell} = boot();
  await wait(100);
  enter('ann');
  tel.setScreen('tv:player');
  tel.playFirstFrame(900, {});
  tel.seekStarted(3000);
  tel.setScreen('tv:player'); // the next episode takes its place
  tel.playFirstFrame(800, {});
  expect(tel.seeking()).toBe(false);
  await wait(600000);
  tel.seekStarted(600);
  await wait(700);
  tel.seekResumed(600);
  await tell();
  expect(timed('seek_resume')).toEqual([700]);
});

test('App start → Home is timed when it opened onto Home, not when somebody signed in first', async () => {
  const {tel, enter, change, tell} = boot();
  await wait(1500);
  change(); // the sign-in screen
  await wait(180000); // the code, the phone, the password
  change();
  enter('ann');
  tel.setScreen('tv:home');
  tel.homeUsable();
  await wait(100);
  await tell();
  expect(timed('app_start_home')).toEqual([]);
});

test('…nor when Home came after another screen: a new person is asked what they like first', async () => {
  const {tel, enter, change, tell} = boot();
  await wait(1500);
  change();
  tel.profilePicked();
  change();
  enter('ann');
  tel.setScreen('tv:taste');
  await wait(90000);
  tel.setScreen('tv:home');
  tel.homeUsable();
  await wait(100);
  await tell();
  expect([...timed('app_start_home'), ...timed('gate_home')]).toEqual([]);
});

test('…and as ever: straight onto Home, and from the wall to Home', async () => {
  const {tel, enter, change, tell} = boot();
  enter('ann');
  tel.setScreen('tv:home');
  await wait(1500);
  tel.homeUsable();
  await wait(100);
  await tell();
  await wait(60000);
  change();
  change(); // the wall
  tel.profilePicked();
  change();
  enter('ben');
  tel.setScreen('tv:home');
  await wait(700);
  tel.homeUsable();
  await wait(100);
  await tell();
  expect(timed('app_start_home')).toEqual([1500]);
  expect(timed('gate_home')).toEqual([700]);
});

test('an error that closes the app is told by the next run: this one is gone before a batch leaves', async () => {
  const first = boot();
  await wait(100);
  first.enter('ann');
  first.tel.setScreen('tv:player');
  first.usage.trackError('Cannot read property "duration" of undefined', true);
  await wait(0);
  expect(sent).toEqual([]);
  const next = boot(new Map(first.store));
  await wait(100);
  next.enter('ann');
  await wait(21000);
  expect(sent[0].tel?.e?.map(e => [e.k, e.m, e.c?.fatal, (e as {r?: string}).r])).toEqual([
    ['crash', 'the last run ended while playing', undefined, 'tv:start'],
    ['js', "Cannot read property 'duration' of undefined", 1, 'tv:player'],
  ]);
  // (once)
  sent = [];
  const third = boot(new Map(next.store));
  await wait(100);
  third.enter('ann');
  await wait(21000);
  expect(kinds(sent[0])).toEqual(['the last run ended while on screen']);
});

test('the live socket lost while the TV slept is timed from when it was looked at again', async () => {
  const {tel, enter, app, tell} = boot();
  await wait(100);
  enter('ann');
  app('background');
  tel.wsDown();
  await wait(20 * 60000);
  app('active');
  await wait(800);
  tel.wsUp();
  await tell();
  expect(timed('ws_reconnect')).toEqual([800]);
});

test('…and not over the wall: the next person’s socket was never lost', async () => {
  const {tel, enter, change, tell} = boot();
  await wait(100);
  enter('ann');
  tel.wsDown();
  change();
  await wait(5 * 60000);
  enter('ben');
  tel.wsUp();
  await tell();
  expect(timed('ws_reconnect')).toEqual([]);
});

test('a poster that would not load never says which title it was', async () => {
  const {usage, enter} = boot();
  await wait(100);
  enter('ann');
  usage.trackError('image /img/poster/tt0111161?type=movie&t=The%20Example%20Film: Unexpected HTTP code Response{protocol=http/1.1, code=404, message=Not Found, url=http://10.0.0.3:4000/img/poster/tt0111161?type=movie&t=The%20Example%20Film}');
  await wait(21000);
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(sent)).not.toMatch(/Example|Film/);
  expect(sent[0].events.map(e => String(e.p.m))).toEqual([expect.stringMatching(/^image \/img\/poster\/:id\?type&t: Unexpected HTTP code/)]);
});

test('a TV that is told the right time after a power cut did not stand still', async () => {
  const {tel, enter} = boot();
  enter('ann');
  await wait(1500);
  jest.setSystemTime(Date.now() + 3 * 3600000); // the network's clock is in
  await wait(10000);
  tel.reportError('js', 'something else');
  await wait(21000);
  expect(kinds(sent[0])).toEqual(['something else']);
});

test('a TV that runs for days goes on telling: yesterday’s kinds are not today’s', async () => {
  const {tel, enter, tell} = boot();
  await wait(100);
  enter('ann');
  const kind = (n: number) => `went wrong ${'abcdefghijklmnopqrstuvwxyz'[n % 26]}${'abcdefghij'[Math.floor(n / 26)]}`;
  for (let i = 0; i < 45; i++) tel.reportError('js', kind(i));
  for (let i = 0; i < 3; i++) await tell(); // (twenty a batch)
  expect(sent.flatMap(kinds)).toHaveLength(40);
  await wait(24 * 3600000);
  sent = [];
  tel.reportError('js', 'new today');
  await wait(21000);
  expect(sent.flatMap(kinds)).toEqual(['new today']);
});

const said = (b?: Batch) => (b?.tel?.e || []).map(e => [e.k, e.m, e.c?.fatal]);
/** errors.ts over React Native's own handler, which says an uncaught error on the console once more. */
const withErrors = () => {
  const g = globalThis as {ErrorUtils?: unknown};
  let uncaught: Fn = e => console.error(e);
  g.ErrorUtils = {getGlobalHandler: () => uncaught, setGlobalHandler: (h: Fn) => void (uncaught = h)};
  require('../../src/errors');
  delete g.ErrorUtils;
  return {uncaught: (e: Error, fatal: boolean) => uncaught(e, fatal)};
};
const quietly = async (run: () => Promise<void>) => {
  const as = {...words};
  words.error = words.warn = () => {};
  try {
    await run();
  } finally {
    Object.assign(words, as);
  }
};

test('an error that closes the app while it is out of sight ended no run on screen; its words are told all the same', async () => {
  const first = boot();
  await wait(100);
  first.enter('ann');
  first.app('background');
  first.usage.trackError('no such module', true);
  await wait(0);
  sent = [];
  const next = boot(new Map(first.store));
  await wait(100);
  next.enter('ann');
  await wait(21000);
  expect(said(sent[0])).toEqual([['js', 'no such module', 1]]);
});

test('an uncaught error is one error, though React Native says it on the console too', () =>
  quietly(async () => {
    const {enter} = boot();
    const {uncaught} = withErrors();
    await wait(100);
    enter('ann');
    uncaught(new TypeError('x is undefined'), false);
    console.error('something else');
    await wait(21000);
    expect(said(sent[0])).toEqual([
      ['js', 'x is undefined', undefined],
      ['console', 'something else', undefined],
    ]);
  }));

test('a page that could not be drawn closes the app, and the next run says why: React says it on the console only', () =>
  quietly(async () => {
    const first = boot();
    withErrors();
    await wait(100);
    first.enter('ann');
    first.tel.setScreen('tv:detail');
    // (drawn after all, at the second try: a warning)
    console.warn(Object.assign(new Error('drawn again'), {isComponentError: true}));
    await wait(0);
    expect(first.store.get('aurora.telRun')).not.toMatch(/drawn again/);
    console.error(Object.assign(new TypeError('Cannot read property "map" of undefined'), {isComponentError: true, componentStack: ''}));
    await wait(0);
    sent = [];
    const next = boot(new Map(first.store));
    await wait(100);
    next.enter('ann');
    await wait(21000);
    expect(said(sent[0])).toEqual([
      ['crash', 'the last run ended while on screen', undefined],
      ['js', "Cannot read property 'map' of undefined", 1],
    ]);
  }));

test('Back is a key: it is in a report’s steps, and holds a batch back like any other', async () => {
  const {tel, trail, back} = boot();
  await wait(5000);
  expect(tel.quiet()).toBe(true);
  back();
  expect(tel.quiet()).toBe(false);
  expect(trail.trailTake().slice(-1)).toEqual([expect.objectContaining({k: 'key', key: 'back'})]);
});

test('a server that is not there answered nothing: the port it was looked for at is no status', async () => {
  const {usage, enter} = boot();
  await wait(100);
  enter('ann');
  usage.trackError('image /img/<id>?w=256: Failed to connect to aurora.test/203.0.113.7:443');
  usage.trackError('image /img/<id>?w=416: Unexpected HTTP code Response{protocol=h2, code=502, message=, url=https://aurora.test/img/<id>?w=416}');
  await wait(21000);
  expect(sent[0].tel?.e?.map(e => [e.m, e.c?.status])).toEqual([
    ['/img/:id?w=256', undefined],
    ['/img/:id?w=416', 502],
  ]);
});

test('Back to a film from a page opened over it: it does not start again, so a seek in it is timed and nothing is held', async () => {
  const {tel, enter, tell} = boot();
  await wait(5000);
  enter('ann');
  tel.setScreen('tv:player');
  tel.playFirstFrame(900, {});
  tel.setScreen('tv:search');
  await wait(5000);
  tel.setScreen('tv:player', true);
  expect(tel.quiet()).toBe(true);
  tel.seekStarted(600);
  await wait(700);
  tel.seekResumed(600);
  await tell();
  expect(timed('seek_resume')).toEqual([700]);
});

test('a copy on the phone is a film as well: an end in it is “while playing”, and its seeks are not a stream’s', async () => {
  (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__ = true;
  const {tel, enter, tell, store} = boot();
  await wait(5000);
  enter('ann');
  tel.setScreen('phone:offlineplayer');
  expect(tel.quiet()).toBe(true); // (it says no first picture: nothing would end the wait for one)
  tel.seekStarted(600);
  await wait(60);
  tel.seekResumed(600);
  await tell();
  expect(sent.flatMap(b => b.tel?.t || []).filter(t => t[0] === 'seek_resume')).toEqual([['seek_resume', 60, 'offline']]);
  expect(await lastRun(new Map(store))).toEqual(['the last run ended while playing']);
});

test('at the wall and the sign-in nobody is on the page the last person left', async () => {
  const {tel, enter, change, store} = boot();
  await wait(100);
  enter('ann');
  tel.setScreen('tv:player');
  tel.playFirstFrame(900, {});
  await wait(100);
  change();
  change(); // the wall is up
  tel.uiHit('profile.pick');
  tel.httpFailed('POST', '/api/profiles/ben/unlock', 500);
  await wait(100);
  expect(JSON.parse(store.get('aurora.telRun')!).s).toBe('fg');
  change();
  enter('ben');
  await wait(21000);
  const his = sent.find(b => b.profile === 'ben');
  expect(his?.tel?.e?.map(e => (e as {r?: string}).r)).toEqual(['tv:start']);
  expect(his?.tel?.u?.map(u => u.slice(0, 2))).toEqual([['tv:start', 'profile.pick']]);
});

test('…and on a phone it is the phone’s', async () => {
  (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__ = true;
  const {tel, enter} = boot();
  await wait(100);
  tel.reportError('js', 'before the first page');
  enter('ann');
  await wait(21000);
  expect(sent[0].tel?.e?.map(e => (e as {r?: string}).r)).toEqual(['phone:start']);
});

/** The real wall, and somebody without a password chosen on it. */
const choose = async (id: string, mustReset: boolean) => {
  const React = require('react') as typeof import('react');
  const {act, create} = require('react-test-renderer') as typeof import('react-test-renderer');
  const {api} = require('../../src/api') as typeof import('../../src/api');
  jest.spyOn(api, 'profiles').mockResolvedValue([]);
  jest.spyOn(api, 'unlock').mockResolvedValue({token: 't', mustReset} as never);
  const {useProfileWall} = require('../../src/profileWall') as typeof import('../../src/profileWall');
  let wall: ReturnType<typeof useProfileWall> | undefined;
  const Wall = () => ((wall = useProfileWall(() => {})), null);
  await act(async () => void create(React.createElement(Wall)));
  await act(async () => void (await wall!.open({id, name: id} as never)));
};
test.each([
  [true, []],
  [false, [700]],
])('from the wall to Home is not timed over a new password that had to be chosen first (%s)', async (mustReset, want) => {
  const {tel, enter, change, tell} = boot();
  await wait(1500);
  change();
  await choose('ann', mustReset);
  change();
  if (mustReset) await wait(90000);
  enter('ann');
  tel.setScreen('tv:home');
  await wait(700);
  tel.homeUsable();
  await wait(100);
  await tell();
  expect(timed('gate_home')).toEqual(want);
});

test('a page, a start or a seek that the app was left in the middle of is not timed: the time away is nobody’s wait', async () => {
  const {tel, enter, app, tell} = boot();
  const {routeShown, routeStarted} = require('../../src/routeTiming') as typeof import('../../src/routeTiming');
  const away = async () => {
    app('background');
    await wait(60000);
    app('active');
    await wait(300);
  };
  enter('ann');
  routeStarted('tv:home', 'h1');
  await wait(400);
  await away(); // (another app was opened before Home was there)
  tel.homeUsable();
  routeShown('h1', true);
  tel.firstPoster();
  await wait(100);
  routeStarted('tv:player', 'p1');
  tel.playFirstFrame(900, {});
  await wait(5000);
  tel.seekStarted(600);
  await away();
  tel.seekResumed(600);
  await tell();
  const all = () => sent.flatMap(b => b.tel?.t || []).map(t => t.slice(0, 2));
  const pages = () => sent.flatMap(b => b.events).filter(e => e.n === 'route').map(e => e.p);
  expect(all()).toEqual([['play_first_frame', 900]]);
  expect(pages()).toEqual([{r: 'tv:home'}]);
  // (what was asked for after it is, and an update that came down meanwhile too)
  sent = [];
  routeStarted('tv:detail', 'd1');
  await wait(500);
  routeShown('d1', true);
  tel.tmValue('update_download', 90000);
  await tell();
  expect(all()).toEqual([
    ['nav_paint', 500],
    ['update_download', 90000],
  ]);
  expect(pages()).toEqual([{r: 'tv:player'}, {r: 'tv:detail', ms: 500}]);
});
