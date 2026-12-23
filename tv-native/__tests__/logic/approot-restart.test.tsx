// The server starts again while the app is open in a profile that has a password and no sign-in (src/AppRoot.tsx):
// it knows the unlock token no more.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Answer, queue, resetXhr, sent} from './fake-xhr';

jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), resolveServer: async () => 'http://10.0.0.1:4000', getAuthMode: () => 'open', saidBy: () => null}));

import {AppContext} from '../../src/AppContext';
import {api} from '../../src/api';
import AppRoot, {RootUi} from '../../src/AppRoot';
import {holdLibraryRefresh} from '../../src/realtime';

const store: Map<string, string> = require('./async-storage-stub').__store;
let good = 't1'; // the token this run of the server knows
let saved: {body: Record<string, unknown>}[] = [];
const answer = (url: string, method: string, headers: Record<string, string>, body: unknown): Answer => {
  const path = url.replace('http://10.0.0.1:4000', '');
  const ok = (v: unknown): Answer => ({status: 200, body: JSON.stringify(v)});
  if (path === '/api/profiles') return ok([{id: 'dana', name: 'Dana', hasPassword: true}, {id: 'gil', name: 'Gil'}]);
  if (!path.startsWith('/api/profiles/')) return ok({});
  if (path.startsWith('/api/profiles/dana/') && headers['X-Profile-Token'] !== good) return {status: 401, body: '{"error":"locked"}'};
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
  Main: () => ((who = React.useContext(AppContext)!.profileId), (now = 'home'), null),
} as unknown as RootUi;
// (what one step starts is drawn at its end: a new start of the app takes a few)
const pass = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 20))));
};
let tree: TestRenderer.ReactTestRenderer;

beforeEach(async () => {
  resetXhr();
  good = 't1';
  saved = [];
  store.clear();
  for (const [k, v] of Object.entries({serverUrl: 'http://10.0.0.1:4000', profileId: 'dana', token: 't1'})) store.set(`aurora.${k}`, v);
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
  expect([now, who]).toEqual(['home', 'dana']);
});
afterEach(() => act(async () => tree.unmount()));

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
  await act(async () => void api.saveProgress('dana', 'film1', 600, 6000).catch(() => {}));
  await pass();
  expect(now).toBe('home');
  holdLibraryRefresh('player:1', false);
  await act(async () => void api.saveProgress('dana', 'film1', 4200, 6000).catch(() => {}));
  await pass();
  expect(now).toBe('gate');
  expect(saved).toHaveLength(0);
  await act(async () => choose('dana', 't2'));
  await pass();
  expect(now).toBe('home');
  expect(saved.map(s => [s.body.itemId, s.body.position])).toEqual([['film1', 4200]]);
  expect(saved[0].body.at).toBeLessThanOrEqual(saved[0].body.sentAt as number);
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
});
