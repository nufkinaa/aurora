// The history asked for beside the ping (src/AppRoot.tsx): a question from before the line was up can hang for as
// long as a request may. Once the server has answered the ping it is asked anew, not waited for.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const URL = 'https://here';
let mockPing: (url: string | null) => void = () => {};
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {...real, resolveServer: () => new Promise(r => (mockPing = r)), getAuthMode: () => 'open', saidBy: () => ({authMode: 'open', imgBlur: false, hosts: []})};
});

import AppRoot, {RootUi} from '../../src/AppRoot';
import {clearProfileCaches} from '../../src/profileScope';

const store: Map<string, string> = require('./async-storage-stub').__store;
let asked: {url: string; answer: () => void}[] = [];
class Line {
  status = 0;
  response = '';
  onload: null | (() => void) = null;
  open(_: string, url: string) {
    const answer = () => {
      this.status = 200;
      this.response = '{"progress":{}}';
      this.onload?.();
    };
    if (url.includes('/state')) asked.push({url, answer});
  }
  setRequestHeader() {}
  getAllResponseHeaders = () => '';
  abort() {}
  send() {}
}
(globalThis as {XMLHttpRequest?: unknown}).XMLHttpRequest = Line;

let stage = '';
const page = (name: string) => () => ((stage = name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'), Offline: page('offline'), Banned: page('banned'), Gate: page('gate'), SignIn: page('login'), NewPassword: page('reset'), Main: page('home'),
} as unknown as RootUi;
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
let tree: TestRenderer.ReactTestRenderer;

beforeEach(async () => {
  jest.useFakeTimers();
  clearProfileCaches();
  store.clear();
  store.set('aurora.serverUrl', URL).set('aurora.profileId', 'p1').set('aurora.unlockToken', 't');
  store.set('aurora.serverSaid', JSON.stringify({url: URL, authMode: 'open', imgBlur: false, hosts: []}));
  asked = [];
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass(50);
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('the first question hangs: a second one goes out, and its answer leads in', async () => {
  expect(asked).toHaveLength(1);
  await act(async () => mockPing(URL));
  await pass(1600);
  expect(asked).toHaveLength(2);
  await act(async () => asked[1].answer());
  await pass(50);
  expect(stage).toBe('home');
});

test('another address answered the ping: that server is asked, not the one from before', async () => {
  await act(async () => mockPing('https://there'));
  await pass(50);
  expect(asked.map(a => a.url.slice(0, 14))).toEqual(['https://here/a', 'https://there/']);
});
