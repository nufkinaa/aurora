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

const store: Map<string, string> = jest.requireMock('@react-native-async-storage/async-storage').__store;
type Ask = {path: string; answer: (body: object | null) => void};
let asks: Ask[] = [];
const homes = () => asks.filter(a => a.path.startsWith('/api/home'));
const HOME = {hero: [], rows: [{id: 'continue', title: 'Continue Watching', items: []}]};
let got: unknown;
const page = () => null;
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page, Offline: page, Banned: page, Gate: page, SignIn: page, NewPassword: page,
  Main: () => {
    useEffect(() => void api.home('p1').then(h => (got = h)), []);
    return null;
  },
} as unknown as RootUi;
const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
let tree: TestRenderer.ReactTestRenderer;
const open = async () => {
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
};
const signin = (body: object | null) => asks.filter(a => !a.path.startsWith('/api/home')).forEach(a => a.answer(body && (a.path === '/api/me' ? {authMode: 'closed', user: {profileId: 'p1'}} : {ok: true, profileId: 'p1', token: 't2'})));

beforeEach(() => {
  clearProfileCaches();
  store.clear();
  store.set('aurora.serverUrl', URL).set('aurora.profileId', 'p1').set('aurora.session', 's');
  store.set('aurora.serverSaid', JSON.stringify({url: URL, authMode: 'closed', imgBlur: false, hosts: []}));
  asks = [];
  got = undefined;
  (globalThis as {fetch: unknown}).fetch = (url: string) =>
    new Promise((yes, no) => asks.push({
      path: url.replace(/^https?:\/\/[^/]+/, ''),
      answer: b => (b ? yes({ok: true, status: 200, headers: {get: () => null}, text: async () => JSON.stringify(b), json: async () => b}) : no(new Error('lost'))),
    }));
});
afterEach(() => act(async () => tree.unmount()));

test('nothing kept: Home is asked for once they are known to be in, before the ping is back, and only once', async () => {
  await open();
  expect(homes()).toHaveLength(0);
  signin({});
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
  signin({});
  await pass();
  expect(homes()).toHaveLength(0);
});

test('another server answered the ping: Home asks that one, and does not wait for the first', async () => {
  await open();
  signin({});
  await pass();
  await act(async () => mockPing('http://10.0.0.1:4000'));
  await pass();
  signin({}); // (the sign-in is asked again too)
  await pass();
  expect(homes()).toHaveLength(2);
  homes()[1].answer(HOME);
  await pass();
  expect(got).toEqual(HOME);
});
