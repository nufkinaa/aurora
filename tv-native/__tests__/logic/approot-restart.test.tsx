// The profile the app is open in is shut to it (src/AppRoot.tsx): the server started again and knows the unlock token
// of one with a password and no sign-in no more; the admin locked it; it was deleted on another device.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Answer, queue, resetXhr, sent} from './fake-xhr';

jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), resolveServer: async () => 'http://10.0.0.1:4000', getAuthMode: () => 'open', saidBy: () => null}));
jest.mock('react-native', () => {
  const hear = new Set();
  return {
    ...jest.requireActual('./rn-stub.js'),
    AppState: {currentState: 'active', hear, addEventListener: (_: string, fn: unknown) => (hear.add(fn), {remove: () => hear.delete(fn)})},
  };
});
const mockLine = new Map<string, (d: object) => void>();
jest.mock('../../src/realtime', () => ({
  ...jest.requireActual('../../src/realtime'),
  onMessage: (type: string, fn: (d: object) => void) => (mockLine.set(type, fn), () => mockLine.delete(type)),
}));
jest.mock('../../src/toast', () => ({showToast: (words: string) => mockSaid.push(words)}));
const mockSaid: string[] = [];

import {AppState} from 'react-native';
import {AppContext} from '../../src/AppContext';
import {api} from '../../src/api';
import AppRoot, {RootUi} from '../../src/AppRoot';
import {holdLibraryRefresh} from '../../src/realtime';

jest.setTimeout(20000); // (real time passes in here, and the machine may be busy)
const store: Map<string, string> = require('./async-storage-stub').__store;
let good = 't1'; // the token this run of the server knows
let shut: Answer | null = null; // Gil has no password: what else his profile answers with
let older = false; // a server from before Children mode
let saved: {body: Record<string, unknown>}[] = [];
const answer = (url: string, method: string, headers: Record<string, string>, body: unknown): Answer => {
  const path = url.replace('http://10.0.0.1:4000', '');
  const ok = (v: unknown): Answer => ({status: 200, body: JSON.stringify(v)});
  if (path === '/api/profiles') return ok([{id: 'dana', name: 'Dana', hasPassword: true}, {id: 'gil', name: 'Gil'}]);
  if (!path.startsWith('/api/profiles/')) return ok({});
  if (path.startsWith('/api/profiles/dana/') && headers['X-Profile-Token'] !== good) return {status: 401, body: '{"error":"locked"}'};
  if (older && path.endsWith('/child-mode')) return {status: 404, body: '{"error":"Not found"}'};
  if (shut && path.startsWith('/api/profiles/gil/')) return shut;
  if (method === 'POST' && path.endsWith('/progress')) saved.push({body: JSON.parse(String(body))});
  return ok({ok: true, progress: {}});
};
// (every request is answered by the server above)
const X = (globalThis as unknown as {XMLHttpRequest: {prototype: {send: (b?: unknown) => void}}}).XMLHttpRequest;
const real = X.prototype.send;
X.prototype.send = function (this: {url: string; method: string; headers: Record<string, string>}, b?: unknown) {
  queue(answer(this.url, this.method, this.headers, b));
  real.call(this, b);
};

let now = '';
let who: string | null = null;
let leave: () => void = () => {};
let notice = '';
let choose: (profileId: string, token: string | null) => void = () => {};
const page = (name: string) => () => ((now = name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'),
  Offline: page('offline'),
  Banned: page('banned'),
  Gate: (p: {onChosen: typeof choose; notice?: string}) => ((choose = p.onChosen), (notice = p.notice || ''), (now = 'gate'), null),
  SignIn: page('login'),
  NewPassword: page('reset'),
  Main: () => {
    ({profileId: who, switchProfile: leave} = React.useContext(AppContext)!);
    now = 'home';
    return null;
  },
} as unknown as RootUi;
// (what one step starts is drawn at its end: a new start of the app takes a few)
const pass = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 20))));
};
let tree: TestRenderer.ReactTestRenderer;

beforeEach(async () => {
  resetXhr();
  good = 't1';
  shut = null;
  older = false;
  saved = [];
  mockSaid.length = 0;
  store.clear();
  for (const [k, v] of Object.entries({serverUrl: 'http://10.0.0.1:4000', profileId: 'dana', token: 't1'})) store.set(`aurora.${k}`, v);
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
  expect([now, who]).toEqual(['home', 'dana']);
});
afterEach(() => act(async () => tree.unmount()));

const hears = (type: string, d: object = {}) => act(async () => mockLine.get(type)?.({type, ...d}));
const app = (to: string) => act(async () => [...(AppState as unknown as {hear: Set<(s: string) => void>}).hear].forEach(fn => fn(to)));

test('Home, which only loses its rows, asks when the server is back', async () => {
  await hears('welcome'); // (the first of this start: it has just been asked)
  await pass();
  sent.length = 0;
  good = 't2';
  await hears('welcome');
  await pass();
  expect(now).toBe('gate');
  expect(notice).toBe('You were signed out — sign in again.');
  expect(mockSaid).toHaveLength(1);
});

test('and when the TV was asleep meanwhile', async () => {
  await app('background');
  good = 't2';
  await hears('welcome');
  await hears('welcome');
  await pass();
  expect(now).toBe('home');
  await app('active');
  await pass();
  expect(now).toBe('gate');
});

test('a profile that was deleted while Home stood there', async () => {
  await act(async () => leave());
  await pass();
  await act(async () => choose('gil', null));
  await hears('welcome');
  await pass();
  shut = {status: 404, body: '{"error":"Not found"}'};
  await app('active');
  await pass();
  expect([now, notice]).toEqual(['gate', 'This profile was deleted']);
});

test('a server that does not know the question has deleted nobody', async () => {
  older = true;
  await hears('welcome');
  await hears('welcome');
  await app('active');
  await pass();
  expect([now, who]).toEqual(['home', 'dana']);
  expect(mockSaid).toHaveLength(0);
});

test('signed out from another device: once, and in its own words', async () => {
  good = 't2';
  await hears('profile_signed_out', {profileId: 'dana'});
  await pass();
  expect(now).toBe('gate');
  expect(mockSaid).toEqual(['This profile was signed out from another device']);
});

test.each([
  ['locked by the admin', {status: 403, body: '{"error":"locked by admin"}'}, 'You were signed out — sign in again.'],
  ['deleted on another device', {status: 404, body: '{"error":"Not found"}'}, 'This profile was deleted'],
])('a profile that is %s is left', async (_, answers, words) => {
  await act(async () => leave());
  await pass();
  await act(async () => choose('gil', null));
  await pass();
  expect([now, who]).toEqual(['home', 'gil']);
  shut = answers;
  await act(async () => void api.state('gil').catch(() => {}));
  await pass();
  expect([now, notice]).toEqual(['gate', words]);
});

test('the first refusal leads to the wall, which says why', async () => {
  good = 't2';
  await act(async () => void api.state('dana').catch(() => {}));
  await pass();
  expect(now).toBe('gate');
  expect(notice).toBe('You were signed out — sign in again.');
});

test('not over a film; and the place it was left at is there when they are back', async () => {
  holdLibraryRefresh('player:1', true);
  good = 't2';
  expect(api.stateIfFresh('dana', -1)).toBeNull();
  await act(async () => void api.saveProgress('dana', 'film1', 600, 6000).catch(() => {}));
  await act(async () => void api.saveProgress('dana', 'film0', 5900, 6000).catch(() => {}));
  await pass();
  expect(now).toBe('home');
  // (the next episode goes by what is known, and so it is kept too: playback/parts/load.ts)
  expect(api.stateIfFresh('dana', -1)).toMatchObject({progress: {}});
  holdLibraryRefresh('player:1', false);
  await act(async () => void api.saveProgress('dana', 'film1', 4200, 6000).catch(() => {}));
  await pass();
  expect(now).toBe('gate');
  expect(saved).toHaveLength(0);
  await act(async () => choose('dana', 't2'));
  await pass();
  expect(now).toBe('home');
  // (the one that had ended before it, too)
  expect(saved.map(s => [s.body.itemId, s.body.position]).sort()).toEqual([['film0', 5900], ['film1', 4200]]);
  expect(saved[0].body.at).toBeLessThanOrEqual(saved[0].body.sentAt as number);
});

test('a film was opened and left at once: Home behind it is not read as nobody\'s', async () => {
  holdLibraryRefresh('player:2', true);
  good = 't2';
  await act(async () => void api.state('dana').catch(() => {}));
  await pass();
  expect(now).toBe('home');
  holdLibraryRefresh('player:2', false);
  sent.length = 0;
  const went = jest.fn();
  await act(async () => void (await api.home('dana').catch(went)));
  expect(went.mock.calls[0]?.[0]).toMatchObject({status: 401});
  await pass();
  expect(sent.filter(s => s.url.includes('/api/home'))).toHaveLength(0);
  expect([now, notice]).toEqual(['gate', 'You were signed out — sign in again.']);
  await act(async () => choose('dana', 't2'));
  await act(async () => void (await api.home('dana')));
  await pass();
  expect(now).toBe('home');
  expect(sent.filter(s => s.url.includes('/api/home'))).toHaveLength(1);
});

test('the server started again behind a film that stands: known once one is back on Home', async () => {
  await hears('welcome');
  holdLibraryRefresh('player:3', true);
  good = 't2';
  await hears('welcome');
  await pass();
  expect(now).toBe('home');
  holdLibraryRefresh('player:3', false);
  await act(async () => void (await api.home('dana').catch(() => {})));
  await pass();
  expect(now).toBe('gate');
});

test('somebody else gets in: the place of the one before is not theirs', async () => {
  good = 't2';
  await act(async () => void api.saveProgress('dana', 'film1', 4200, 6000).catch(() => {}));
  await pass();
  expect(now).toBe('gate');
  sent.length = 0;
  await act(async () => choose('gil', null));
  await pass();
  expect(sent.filter(s => s.method === 'POST')).toHaveLength(0);
  // …and is still there for the one it is of
  await act(async () => leave());
  await pass();
  await act(async () => choose('dana', 't2'));
  await pass();
  expect(saved.map(s => s.body.position)).toEqual([4200]);
});
