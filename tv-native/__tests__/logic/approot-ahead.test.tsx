// While the ping is out, Home is made hidden from this box's copy and the sign-in is asked beside it
// (src/AppRoot.tsx). Nothing in it runs before the server and the sign-in are known to be fine.
import React, {useEffect} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const URL = 'https://here';
let mockPing: (url: string | null) => void = () => {};
let mockMode = 'closed';
let mockAudience: string | undefined;
const mockAsked: string[] = [];
let mockMe: () => Promise<unknown> = async () => ({user: {profileId: 'p1'}});
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: () => new Promise(r => (mockPing = r)),
    getAuthMode: () => mockMode,
    saidBy: () => ({authMode: mockMode, imgBlur: true, hosts: []}),
    audienceOf: () => mockAudience,
    api: {
      ...real.api,
      me: () => (mockAsked.push('me'), mockMe()),
      profileTokenFromSession: async () => (mockAsked.push('unlock'), {profileId: 'p1', token: 't2'}),
      state: async () => (mockAsked.push('state'), {}),
      profiles: async () => [],
    },
  };
});
let mockSaid: object | null = null;
jest.mock('../../src/storage', () => ({
  ...jest.requireActual('../../src/storage'),
  loadSession: async () => ({serverUrl: 'https://here', profileId: 'p1', token: 't', session: 's'}),
  loadSaid: async () => mockSaid,
  saveSaid: jest.fn(async () => {}),
  saveServerUrl: async () => {},
  saveProfile: async () => {},
  saveAuthSession: async () => {},
  loadMustReset: async () => null,
  loadKidsLock: async () => null,
}));

import AppRoot, {RootUi} from '../../src/AppRoot';
import {clearProfileCaches} from '../../src/profileScope';
import {saveSnapshot} from '../../src/homeSnapshot';
import {saveSaid} from '../../src/storage';

const seen: string[] = [];
const page = (name: string) => () => (seen.push(name), null);
let made = 0;
const Main = () => {
  const id = React.useRef(0);
  if (!id.current) id.current = ++made;
  useEffect(() => void seen.push(`runs ${id.current}`), []);
  return null;
};
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'),
  Offline: page('offline'),
  Banned: page('banned'),
  Gate: page('gate'),
  SignIn: page('login'),
  NewPassword: page('reset'),
  Main,
} as unknown as RootUi;
const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
let tree: TestRenderer.ReactTestRenderer;
const open = async () => {
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
};

beforeEach(async () => {
  clearProfileCaches();
  seen.length = mockAsked.length = made = 0;
  mockMode = 'closed';
  mockAudience = undefined;
  mockSaid = {url: URL, authMode: 'closed', imgBlur: true, hosts: []};
  mockMe = async () => ({user: {profileId: 'p1'}});
  (saveSaid as jest.Mock).mockClear();
  await saveSnapshot({v: 1, at: Date.now(), server: URL, profileId: 'p1', audience: 'all', chars: 23, text: '{"rows":[],"hero":[]}  '});
});
afterEach(() => act(async () => tree.unmount()));

test('Home is made and the sign-in asked before the ping is back; then it only has to run', async () => {
  await open();
  expect(made).toBe(1);
  expect(mockAsked).toEqual(['me', 'unlock']);
  expect(seen.join()).not.toContain('runs'); // (hidden: no effect, so no request and no socket)
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 1');
  expect(made).toBe(1);
  expect(mockAsked).toEqual(['me', 'unlock']); // (not asked twice)
  expect(saveSaid).not.toHaveBeenCalled();
});

test('an open server is asked for the profile in the same way', async () => {
  mockMode = 'open';
  mockSaid = {...mockSaid, authMode: 'open'};
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 1');
  expect(mockAsked).toEqual(['state']);
});

test('a server never met before: nothing is guessed, and what it says is kept for the next start', async () => {
  mockSaid = null;
  await open();
  expect(made).toBe(0);
  expect(mockAsked).toEqual([]);
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 1');
  expect(saveSaid).toHaveBeenCalledWith({url: URL, authMode: 'closed', imgBlur: true, hosts: []});
});

test('the answers say the account is a kids one now: what was made for everybody is never shown', async () => {
  await open();
  expect(made).toBe(1);
  mockAudience = 'kids:7';
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 2');
  expect(seen).not.toContain('runs 1');
});

test('the sign-in is refused: the sign-in page, and Home never ran', async () => {
  const {ApiError} = jest.requireActual('../../src/api');
  mockMe = async () => Promise.reject(new ApiError(401, 'sign in first'));
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen[seen.length - 1]).toBe('login');
  expect(seen.join()).not.toContain('runs');
});

test('a question that got lost beside the ping is asked again', async () => {
  let n = 0;
  mockMe = async () => {
    if (!n++) throw new (jest.requireActual('../../src/api').ApiError)(0, 'Cannot reach server');
    return {user: {profileId: 'p1'}};
  };
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 1');
  expect(mockAsked).toEqual(['me', 'unlock', 'me']);
});

test('nobody answers: the waiting page, and Home goes', async () => {
  await open();
  await act(async () => mockPing(null));
  await pass();
  expect(seen[seen.length - 1]).toBe('offline');
  expect(seen.join()).not.toContain('runs');
});
