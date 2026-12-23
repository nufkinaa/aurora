// Home's answer, from the box's copy to the screen (src/useHome.ts with the real homeSnapshot.ts, homeMerge.ts
// and api.ts): a small server stands in for Aurora, and each test is a new process.
type Item = {id: string; title: string; type?: string; [k: string]: unknown};
type Answer = {hero: Item[]; rows: {id: string; title: string; live?: boolean; items: Item[]}[]};
const film = (id: string, extra = {}): Item => ({id, title: `Film ${id}`, type: 'movie', ...extra});
const homeOf = (watching: string[], picks = ['p1', 'p2'], others = ['a', 'b', 'c']): Answer => ({
  hero: picks.map(id => film(id)),
  rows: [
    {id: 'continue', title: 'Continue Watching', live: true, items: watching.map(id => film(id, {progress: {position: 60, duration: 6000}}))},
    {id: 'fresh', title: 'New', items: others.map(id => film(id))},
  ].filter(r => r.items.length),
});

const mockApp = {state: 'active', fns: new Set<(s: string) => void>()};
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  AppState: {
    get currentState() {
      return mockApp.state;
    },
    addEventListener: (_: string, fn: (s: string) => void) => (mockApp.fns.add(fn), {remove: () => mockApp.fns.delete(fn)}),
  },
}));
const mockHeard = new Map<string, Set<(d: object) => void>>();
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, fn: (d: object) => void) => {
    if (!mockHeard.has(type)) mockHeard.set(type, new Set());
    mockHeard.get(type)!.add(fn);
    return () => mockHeard.get(type)!.delete(fn);
  },
  setHomeOnScreen: () => {},
}));
const mockLauncher = jest.fn();
jest.mock('../../src/homeScreen', () => ({syncHomeScreen: (...a: unknown[]) => mockLauncher(...a)}));
jest.mock('../../src/toast', () => ({showToast: jest.fn()}));
let mockMerges = 0;
jest.mock('../../src/homeMerge', () => {
  const real = jest.requireActual('../../src/homeMerge');
  return {...real, mergeHome: (...a: unknown[]) => (mockMerges++, real.mergeHome(...a))};
});

// ---- the server ------------------------------------------------------------------------------------------------
const server = {
  home: homeOf(['x', 'y']),
  down: false,
  gate: null as Promise<void> | null, // Home's answers wait for it (what they say is what was so when they were asked)
  asked: [] as {what: string; tag?: string; status: number; bytes: number}[],
};
class Xhr {
  readyState = 0;
  status = 0;
  statusText = '';
  response = '';
  onload?: () => void;
  onerror?: () => void;
  private what = '';
  private tag?: string;
  private etag = '';
  open(method: string, url: string) {
    this.what = `${method} ${url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`;
  }
  setRequestHeader(k: string, v: string) {
    if (k === 'If-None-Match') this.tag = v;
  }
  getAllResponseHeaders() {
    return `Content-Type: application/json\r\n${this.etag ? `ETag: ${this.etag}\r\n` : ''}`;
  }
  abort() {}
  async send() {
    const isHome = this.what === 'GET /api/home';
    const body = JSON.stringify(isHome ? server.home : {ok: true});
    const {down, gate} = server;
    await new Promise<void>(r => setTimeout(() => r(), 0));
    if (isHome && gate) await gate;
    if (down) {
      server.asked.push({what: this.what, status: 0, bytes: 0});
      return this.onerror?.();
    }
    this.etag = isHome ? `"${require('crypto').createHash('sha1').update(body).digest('hex')}"` : '';
    this.status = this.etag && this.tag === this.etag ? 304 : 200;
    this.response = this.status === 304 ? '' : body;
    this.readyState = 4;
    server.asked.push({what: this.what, tag: this.tag, status: this.status, bytes: this.response.length});
    this.onload?.();
  }
}
(globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = Xhr;
const homes = () => server.asked.filter(a => a.what === 'GET /api/home');

// ---- a process, and the app opened in it ----------------------------------------------------------------------------
const ME = 'me';
let box = new Map<string, string>();
type Look = {rows?: {id: string; from: number; to: number}[]; heroVisible?: boolean; focus?: {rowId: string; key: string; index: number} | null};
function start() {
  jest.resetModules();
  mockHeard.clear();
  mockApp.fns.clear();
  mockApp.state = 'active';
  const store: Map<string, string> = require('@react-native-async-storage/async-storage').__store;
  store.clear();
  for (const [k, v] of box) store.set(k, v);
  box = store;
  const React = require('react');
  const {act, create} = require('react-test-renderer');
  const api = require('../../src/api');
  const snapshot = require('../../src/homeSnapshot');
  const {useHome} = require('../../src/useHome');
  api.setBaseUrl('http://tv.test');
  api.setActiveProfile(ME);
  const later = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
  /** The app is opened: `seen` holds what each of its frames drew. */
  const open = async (look: () => Look = () => ({})) => {
    snapshot.primeSnapshot(ME);
    await later(1);
    const seen: (Answer | null)[] = [];
    const now: {home: ReturnType<typeof useHome>} = {home: null};
    const lookRef = {current: look};
    const Page = ({live}: {live: boolean}) => {
      now.home = useHome(ME, live, lookRef);
      seen.push(now.home.data);
      return null;
    };
    let tree: {update: (el: unknown) => void; unmount: () => void};
    await act(async () => void (tree = create(React.createElement(Page, {live: true}))));
    return {
      seen,
      now: () => now.home,
      row: (id: string) => (now.home.data?.rows.find((r: {id: string}) => r.id === id)?.items || []).map((i: Item) => i.id),
      live: (live: boolean) => act(async () => tree.update(React.createElement(Page, {live}))),
      close: () => act(async () => tree.unmount()),
    };
  };
  const app = (s: string) =>
    act(async () => {
      mockApp.state = s;
      for (const fn of [...mockApp.fns]) fn(s);
    });
  const hear = (type: string) => act(async () => [...(mockHeard.get(type) || [])].forEach(fn => fn({type})));
  return {api, snapshot, open, later, app, hear, act};
}

jest.setTimeout(60000); // (each process reads the app's files anew)
beforeEach(() => {
  jest.useFakeTimers({now: new Date('2026-12-23T20:00:00Z')});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  box = new Map();
  Object.assign(server, {home: homeOf(['x', 'y']), down: false, gate: null, asked: []});
  mockLauncher.mockClear();
  mockMerges = 0;
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const idsOf = (h: Answer | null, id: string) => (h?.rows.find(r => r.id === id)?.items || []).map(i => i.id);

test('the next start is drawn from the copy, and the server only says that it still holds', async () => {
  const one = start();
  const a = await one.open();
  await one.later(5000);
  await a.close();
  server.asked = [];
  const two = start(); // (another process)
  const b = await two.open();
  expect(idsOf(b.seen[0], 'continue')).toEqual(['x', 'y']);
  await two.later(100);
  expect(homes()).toEqual([expect.objectContaining({status: 304, bytes: 0})]);
  expect(new Set(b.seen).size).toBe(1); // the same shelves: nothing is merged or drawn again
});

test('Back leaves the app and it is opened again: it starts from the last answer, not from what this process began with', async () => {
  const p = start();
  const a = await p.open();
  expect(a.seen[0]).toBeNull(); // the first start on this box
  await p.later(100);
  server.home = homeOf(['z', 'x', 'y']);
  await p.hear('library_updated');
  await p.later(100);
  expect(a.row('continue')).toEqual(['z', 'x', 'y']);
  await a.close();
  const b = await p.open();
  expect(idsOf(b.seen[0], 'continue')).toEqual(['z', 'x', 'y']);
});

test('the TV is switched off right after a film: the next start knows where it stood', async () => {
  const p = start();
  await p.open();
  await p.later(5000);
  server.home = homeOf(['film', 'x', 'y']); // (watched in the player, over Home)
  await p.app('background');
  await p.later(100); // the answer still comes; the app's timers stand still, and then the process goes
  const next = start();
  const b = await next.open();
  expect(idsOf(b.seen[0], 'continue')).toEqual(['film', 'x', 'y']);
});

test('Home stays on with something of the new answer held back: it is not merged again every five seconds', async () => {
  const p = start();
  const look = () => ({rows: [{id: 'fresh', from: 0, to: 3}], focus: {rowId: 'fresh', key: 'b', index: 1}});
  const a = await p.open(look);
  await p.later(100);
  server.home = homeOf(['x', 'y'], ['p1', 'p2'], ['d', 'e', 'f']); // (the focused title is no longer in the row)
  await p.hear('library_updated');
  await p.later(6000);
  expect(a.row('fresh')).toEqual(['d', 'b', 'e', 'f']);
  mockMerges = 0;
  await p.later(10 * 60 * 1000);
  expect(mockMerges).toBeLessThanOrEqual(1);
});

test('the TV wakes before its Wi-Fi: Home asks again when the line is back', async () => {
  const p = start();
  const a = await p.open();
  await p.later(100);
  server.home = homeOf(['new', 'x', 'y']); // (watched on the phone meanwhile)
  server.down = true;
  await p.app('background');
  await p.later(100);
  await p.app('active');
  await p.later(100);
  expect(a.row('continue')).toEqual(['x', 'y']);
  server.down = false;
  await p.hear('welcome');
  await p.later(100);
  expect(a.row('continue')).toEqual(['new', 'x', 'y']);
  server.asked = [];
  await p.hear('welcome'); // (nothing was missed: nothing is asked)
  await p.later(100);
  expect(homes()).toEqual([]);
});

test('no line on the first start: Home comes by itself once there is one', async () => {
  const p = start();
  server.down = true;
  const a = await p.open();
  await p.later(100);
  expect(a.now().error).toBeTruthy();
  server.down = false;
  await p.hear('welcome');
  await p.later(100);
  expect(a.row('continue')).toEqual(['x', 'y']);
  expect(a.now().error).toBe('');
});

test('a title is taken off while a read is on its way: that answer does not bring it back', async () => {
  const p = start();
  const a = await p.open();
  await p.later(100);
  let come = () => {};
  server.gate = new Promise<void>(r => (come = r));
  await p.hear('library_updated'); // asked, and slow
  await p.later(100);
  const x = a.now().data.rows[0].items[0];
  await p.act(async () => a.now().remove(x));
  await p.later(100);
  expect(a.row('continue')).toEqual(['y']);
  const drawn = a.seen.length;
  server.home = homeOf(['y']);
  server.gate = null;
  await p.act(async () => come()); // the answer from before
  await p.later(100);
  expect(a.row('continue')).toEqual(['y']);
  expect(a.seen.slice(drawn).some(h => idsOf(h, 'continue').includes('x'))).toBe(false); // (not for a moment)
});

test('Home is left again before its answer came: the next look at it asks anew', async () => {
  const p = start();
  const a = await p.open();
  await p.later(20000);
  await a.live(false); // a film is watched to its end
  server.home = homeOf(['y']);
  let come = () => {};
  server.gate = new Promise<void>(r => (come = r));
  await a.live(true); // back on Home, asked, and at once on to another title
  await p.later(300);
  await a.live(false);
  await p.act(async () => come());
  server.gate = null;
  await p.later(3000);
  await a.live(true);
  await p.later(100);
  expect(a.row('continue')).toEqual(['y']);
});

test("the launcher's rows are not written for a profile that was left while the answer was on its way", async () => {
  const p = start();
  const a = await p.open();
  await p.later(100);
  let come = () => {};
  server.gate = new Promise<void>(r => (come = r));
  await p.app('background'); // the launcher is told what was watched
  await p.app('active');
  await a.close();
  p.api.setActiveProfile('another');
  mockLauncher.mockClear();
  await p.act(async () => come());
  await p.later(100);
  expect(mockLauncher).not.toHaveBeenCalled();
});

test('a library with nothing in it says so, not that Aurora cannot be reached', async () => {
  const p = start();
  server.down = true;
  const a = await p.open();
  await p.later(100);
  expect(a.now().error).toBeTruthy();
  Object.assign(server, {down: false, home: homeOf([], [], [])});
  await p.hear('library_updated');
  await p.later(100);
  expect(a.now().data).toEqual({hero: [], rows: []});
  expect(a.now().error).toBe('');
});

test('"Not for me": the card goes at once, from a shelf that is on screen too', async () => {
  const told = (id: string, ...who: string[]) => film(id, {hh: {key: `k-${id}`, from: who.map(w => ({id: w, name: w, at: 1}))}});
  const all = [told('one', 'dana'), told('two', 'dana', 'avi'), told('three', 'dana')];
  const withHousehold = (items: Item[]): Answer => {
    const h = homeOf(['x']);
    return {...h, rows: [h.rows[0], {id: 'household', title: 'From people you know', items}, h.rows[1]].filter(r => r.items.length)};
  };
  server.home = withHousehold(all);
  const p = start();
  const a = await p.open(() => ({heroVisible: false, rows: [{id: 'household', from: 0, to: 3}], focus: {rowId: 'household', key: 'one', index: 0}}));
  await p.later(100);
  const {householdChanged} = require('../../src/householdLive');
  server.home = withHousehold(all.slice(1));
  await p.act(async () => householdChanged((hh: {key: string}) => hh.key === 'k-one'));
  expect(a.row('household')).toEqual(['two', 'three']);
  await p.later(20000);
  expect(a.row('household')).toEqual(['two', 'three']);
  // no more from Dana: what Avi told them too stays
  server.home = withHousehold([told('two', 'avi')]);
  await p.act(async () => householdChanged((hh: {from: {id: string}[]}) => hh.from.every(f => f.id === 'dana')));
  await p.later(20000);
  expect(a.row('household')).toEqual(['two']);
});

describe('the picks the first screen goes on to', () => {
  test('a film that was just finished is no longer one of them (TV)', async () => {
    const p = start();
    const a = await p.open(() => ({rows: [{id: 'continue', from: 0, to: 2}]}));
    await p.later(100);
    await a.live(false); // the player
    p.api.api.saveProgress(ME, 'p1', 6000, 6000);
    await p.later(100);
    server.home = homeOf(['x', 'y'], ['p2', 'p3']);
    await a.live(true);
    await p.later(100);
    expect(a.now().data.hero.map((i: Item) => i.id)).toEqual(['p2', 'p3']);
    expect(a.now().data.hero[0]).toBe(a.seen.find(Boolean)!.hero[1]); // (the one that stayed is the same object)
  });

  test('a phone: they hold still under the eyes, but not after something was played', async () => {
    const p = start();
    const a = await p.open(() => ({heroVisible: true}));
    await p.later(100);
    server.home = homeOf(['x', 'y'], ['p2', 'p3']);
    await p.hear('library_updated');
    await p.later(20000);
    expect(a.now().data.hero.map((i: Item) => i.id)).toEqual(['p1', 'p2']);
    await a.live(false);
    await a.live(true);
    expect(a.now().data.hero.map((i: Item) => i.id)).toEqual(['p2', 'p3']);
    server.home = homeOf(['x', 'y'], ['p3', 'p4']);
    p.api.api.saveProgress(ME, 'p2', 6000, 6000);
    await p.later(100);
    await a.live(false);
    await a.live(true);
    await p.later(100);
    expect(a.now().data.hero.map((i: Item) => i.id)).toEqual(['p3', 'p4']);
  });
});

describe('a shelf whose last card was taken off here', () => {
  // (what the TV's Home says it shows: the first two shelves with something in them, focus on the first of them)
  const tv = (home: () => Answer | null, focus: string | null) => () => {
    const rows = (home()?.rows || []).filter(r => r.items.length);
    const on = rows.find(r => r.id === focus);
    return {rows: rows.slice(0, 2).map(r => ({id: r.id, from: 0, to: 3})), above: 0, focus: on ? {rowId: on.id, key: on.items[0].id, index: 0} : null};
  };

  test('Continue Watching: what is begun after that is in it', async () => {
    server.home = homeOf(['x']);
    const p = start();
    let a: Awaited<ReturnType<typeof p.open>>;
    a = await p.open(() => tv(() => a?.now().data, 'fresh')());
    await p.later(100);
    server.home = homeOf([]);
    await p.act(async () => a.now().remove(a.now().data.rows[0].items[0]));
    await p.later(20000);
    expect(a.row('continue')).toEqual([]);
    await a.live(false); // a film from the shelf below
    p.api.api.saveProgress(ME, 'a', 120, 6000);
    await p.later(100);
    server.home = homeOf(['a']);
    await a.live(true);
    await p.later(20000);
    expect(a.row('continue')).toEqual(['a']);
  });

  test('...and an Undo puts it back in its place', async () => {
    server.home = homeOf(['x']);
    const p = start();
    let a: Awaited<ReturnType<typeof p.open>>;
    a = await p.open(() => tv(() => a?.now().data, 'fresh')());
    await p.later(100);
    const {showToast} = require('../../src/toast');
    server.home = homeOf([]);
    await p.act(async () => a.now().remove(a.now().data.rows[0].items[0], true));
    await p.later(100);
    await p.hear('library_updated');
    await p.later(1000);
    expect(a.row('continue')).toEqual([]);
    const undo = showToast.mock.calls.pop()[2];
    server.home = homeOf(['x']);
    await p.act(async () => undo.onPress());
    await p.later(100);
    expect(a.now().data.rows.map((r: {id: string}) => r.id)).toEqual(['continue', 'fresh']);
    expect(a.row('continue')).toEqual(['x']);
  });

  test('From people you know: Undo, or somebody who recommends something else', async () => {
    const told = (id: string) => film(id, {hh: {key: `k-${id}`, from: [{id: 'dana', name: 'Dana', at: 1}]}});
    const withHousehold = (...items: Item[]): Answer => {
      const h = homeOf(['x']);
      return {...h, rows: [h.rows[0], {id: 'household', title: 'From people you know', items}, h.rows[1]].filter(r => r.items.length)};
    };
    server.home = withHousehold(told('one'));
    const p = start();
    let a: Awaited<ReturnType<typeof p.open>>;
    a = await p.open(() => tv(() => a?.now().data, 'fresh')());
    await p.later(100);
    const {householdChanged} = require('../../src/householdLive');
    server.home = withHousehold();
    await p.act(async () => householdChanged((hh: {key: string}) => hh.key === 'k-one'));
    await p.later(2000);
    expect(a.row('household')).toEqual([]);
    server.home = withHousehold(told('one'));
    await p.act(async () => householdChanged());
    await p.later(2000);
    expect(a.row('household')).toEqual(['one']);
  });
});

describe('news that comes while Home is being read', () => {
  test('the answer on its way is from before it: Home is read once more', async () => {
    const p = start();
    const a = await p.open();
    await p.later(100);
    let come = () => {};
    server.gate = new Promise<void>(r => (come = r));
    await p.hear('library_updated'); // asked, and slow
    await p.later(100);
    server.home = homeOf(['x', 'y'], ['p1', 'p2'], ['a', 'b', 'c', 'landed']);
    await p.hear('library_updated');
    server.gate = null;
    server.asked = [];
    await p.act(async () => come());
    await p.later(1000);
    expect(a.row('fresh')).toEqual(['a', 'b', 'c', 'landed']);
    expect(homes().length).toBe(2); // (the one on its way, and one more)
  });

  test('at the very first start the answer on its way is drawn all the same, and Home is read once more', async () => {
    let come = () => {};
    server.gate = new Promise<void>(r => (come = r));
    const p = start();
    const a = await p.open();
    server.home = homeOf(['x', 'y'], ['p1', 'p2'], ['a', 'b', 'c', 'landed']);
    await p.hear('library_updated');
    server.gate = null;
    await p.act(async () => come());
    await p.later(100); // (drawn)
    await p.later(1000);
    expect(a.seen.find(Boolean)!.rows[1].items.map(i => i.id)).toEqual(['a', 'b', 'c']);
    expect(a.row('fresh')).toEqual(['a', 'b', 'c', 'landed']);
    expect(homes().length).toBe(2);
  });

  test('the TV wakes and its question hangs on the line that is gone: Home is there soon after the new line, not when that is given up', async () => {
    const p = start();
    const a = await p.open();
    await p.later(100);
    await p.app('background');
    await p.later(100);
    let giveUp = () => {};
    server.gate = new Promise<void>(r => (giveUp = r));
    server.down = true;
    await p.app('active');
    await p.later(5000);
    server.home = homeOf(['new', 'x', 'y']);
    server.down = false;
    server.gate = null;
    await p.hear('welcome');
    await p.later(4000);
    expect(a.row('continue')).toEqual(['new', 'x', 'y']);
    await p.act(async () => giveUp());
    await p.later(1000);
    expect(a.row('continue')).toEqual(['new', 'x', 'y']);
  });

  test('a start like any other, greeted by the server while its first read is on its way, reads once', async () => {
    const p = start();
    let come = () => {};
    server.gate = new Promise<void>(r => (come = r));
    await p.open();
    await p.later(400);
    await p.hear('welcome');
    await p.act(async () => come());
    await p.later(5000);
    expect(homes().length).toBe(1);
  });
});

describe('the page is pulled down', () => {
  test('a title taken off while it is being read does not come back', async () => {
    const p = start();
    const a = await p.open();
    await p.later(100);
    let come = () => {};
    server.gate = new Promise<void>(r => (come = r));
    let pulled: Promise<boolean>;
    await p.act(async () => void (pulled = a.now().pull()));
    await p.later(100);
    server.home = homeOf(['y']);
    server.gate = null;
    await p.act(async () => a.now().remove(a.now().data.rows[0].items[0], true));
    await p.act(async () => come());
    await p.later(1000);
    expect(await pulled!).toBe(true);
    expect(a.row('continue')).toEqual(['y']);
  });

  test('the title at the top holds still at the next news: what was taken off is known', async () => {
    const p = start();
    const a = await p.open(() => ({heroVisible: true}));
    await p.later(100);
    server.home = homeOf(['y']);
    await p.act(async () => a.now().remove(a.now().data.rows[0].items[0], true));
    await p.later(100);
    await p.act(async () => void a.now().pull());
    await p.later(100);
    server.home = homeOf(['y'], ['p3', 'p4']);
    await p.hear('library_updated');
    await p.later(1000);
    expect(a.now().data.hero.map((i: Item) => i.id)).toEqual(['p1', 'p2']);
  });
});

test('the copy is as old as the last time the server said that it holds', async () => {
  const one = start();
  const a = await one.open(); // eight in the evening
  await one.later(5000);
  await one.app('background');
  jest.setSystemTime(Date.now() + 22 * 3600 * 1000); // (the app stays in memory)
  await one.app('active');
  await one.later(5000);
  expect(homes().pop()).toEqual(expect.objectContaining({status: 304}));
  await one.app('background');
  await a.close();
  const two = start(); // (another process)
  jest.setSystemTime(Date.now() + 10 * 3600 * 1000);
  const b = await two.open();
  expect(idsOf(b.seen[0], 'continue')).toEqual(['x', 'y']);
});
