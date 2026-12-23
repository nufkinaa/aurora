// A box that keeps nothing it may show (it was off since the day before yesterday) shows the server's Home. That
// answer is asked for as soon as the sign-in is known to be fine (src/AppRoot.tsx), and the page that needs it waits
// for the one on its way, unless another server's was asked.
import React, {useEffect} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const URL = 'https://here';
let mockPing: (url: string | null) => void = () => {};
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {...real, resolveServer: () => new Promise(r => (mockPing = r)), getAuthMode: () => 'closed', saidBy: () => ({authMode: 'closed', imgBlur: false, hosts: []})};
});

import {api} from '../../src/api';
import AppRoot, {RootUi} from '../../src/AppRoot';
import {clearProfileCaches} from '../../src/profileScope';
import {saveSnapshot} from '../../src/homeSnapshot';

const store: Map<string, string> = require('./async-storage-stub').__store;
type Ask = {path: string; answer: (body: object) => void};
let asks: Ask[] = [];
// (the line: every request waits until it is answered here)
class Line {
  status = 0;
  response = '';
  onload: null | (() => void) = null;
  open(_: string, url: string) {
    asks.push({
      path: url.replace(/^https?:..[^/]+/, ''),
      answer: body => {
        this.status = 200;
        this.response = JSON.stringify(body);
        this.onload?.();
      },
    });
  }
  setRequestHeader() {}
  getAllResponseHeaders = () => '';
  abort() {}
  send() {}
}
(globalThis as {XMLHttpRequest?: unknown}).XMLHttpRequest = Line;
const homes = () => asks.filter(a => a.path.startsWith('/api/home'));
const HOME = {hero: [], rows: [{id: 'continue', title: 'Continue Watching', items: []}]};
let got: unknown;
let drawn = 0;
let running = false;
const page = () => null;
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page, Offline: page, Banned: page, Gate: page, SignIn: page, NewPassword: page,
  Main: () => {
    drawn++;
    useEffect(() => ((running = true), void api.home('p1').then(h => (got = h))), []);
    return null;
  },
} as unknown as RootUi;
const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
let tree: TestRenderer.ReactTestRenderer;
const open = async () => {
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
};
const signin = () =>
  act(async () => asks.filter(a => !a.path.startsWith('/api/home')).forEach(a => a.answer(a.path === '/api/me' ? {authMode: 'closed', user: {profileId: 'p1'}} : {ok: true, profileId: 'p1', token: 't2'})));

beforeEach(() => {
  clearProfileCaches();
  store.clear();
  store.set('aurora.serverUrl', URL).set('aurora.profileId', 'p1').set('aurora.session', 's');
  store.set('aurora.serverSaid', JSON.stringify({url: URL, authMode: 'closed', imgBlur: false, hosts: []}));
  asks = [];
  got = undefined;
  drawn = 0;
  running = false;
});
afterEach(() => act(async () => tree.unmount()));

test('nothing kept: Home is asked for once they are known to be in, before the ping is back, and only once', async () => {
  await open();
  expect(homes()).toHaveLength(0);
  await signin();
  await pass();
  expect(homes()).toHaveLength(1);
  await act(async () => mockPing(URL));
  await pass();
  expect(homes()).toHaveLength(1);
  homes()[0].answer(HOME);
  await pass();
  expect(got).toEqual(HOME);
});

test('something kept is shown meanwhile, and nothing is asked before Home runs', async () => {
  await saveSnapshot({v: 1, at: Date.now(), server: URL, profileId: 'p1', audience: 'all', chars: 2, text: '{}'});
  await open();
  await signin();
  await pass();
  expect(homes()).toHaveLength(0);
});

test('the Home made while the server is asked is the one that is shown: nothing is made twice', async () => {
  await saveSnapshot({v: 1, at: Date.now(), server: URL, profileId: 'p1', audience: 'all', chars: 2, text: '{}'});
  await open();
  expect([drawn, running]).toEqual([1, false]);
  await signin();
  await act(async () => mockPing(URL));
  await pass();
  expect([drawn, running]).toEqual([1, true]);
});

test('another server answered the ping: Home asks that one, and does not wait for the first', async () => {
  await open();
  await signin();
  await pass();
  await act(async () => mockPing('http://10.0.0.1:4000'));
  await pass();
  for (let i = 0; i < 2; i++) {
    await signin(); // (the sign-in is asked again too: who it is, then the unlock)
    await pass();
  }
  expect(homes()).toHaveLength(2);
  homes()[1].answer(HOME);
  await pass();
  expect(got).toEqual(HOME);
});
