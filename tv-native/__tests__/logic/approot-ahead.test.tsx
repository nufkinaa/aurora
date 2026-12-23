// While the ping is out, Home is made hidden from this box's copy and the sign-in is asked beside it
// (src/AppRoot.tsx). Nothing in it runs before the server and the sign-in are known to be fine.
import React, {useEffect} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const URL = 'https://here';
let mockPing: (url: string | null) => void = () => {};
let mockMode = 'closed';
let mockOut: (how: {signedOut: boolean}) => void = () => {};
let mockAudience: string | undefined;
const mockAsked: string[] = [];
let mockMe: () => Promise<unknown> = async () => ({user: {profileId: 'p1'}});
let mockState: () => Promise<unknown> = async () => ({});
let mockSignedIn = 'p1';
// (a slow box: Home is made, and says so only when it is let)
let mockHeld: (() => void)[] | null = null;
jest.mock('react', () => {
  const real = jest.requireActual('react');
  return {...real, useInsertionEffect: (f: () => void, on: unknown[]) => real.useInsertionEffect(() => (mockHeld ? void mockHeld.push(f) : f()), on)};
});
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: () => new Promise(r => (mockPing = r)),
    getAuthMode: () => mockMode,
    onSigninRequired: (fn: typeof mockOut | null) => void (mockOut = fn || (() => {})),
    saidBy: () => ({authMode: mockMode, imgBlur: true, hosts: []}),
    audienceOf: () => mockAudience,
    api: {
      ...real.api,
      me: () => (mockAsked.push('me'), mockMe()),
      profileTokenFromSession: async () => (mockAsked.push('unlock'), {profileId: mockSignedIn, token: 't2'}),
      state: () => (mockAsked.push('state'), mockState()),
      profiles: async () => [],
    },
  };
});
let mockPhone = false;
jest.mock('../../src/formFactor', () => ({...jest.requireActual('../../src/formFactor'), isPhone: () => mockPhone}));
let mockWhere = 'https://here';
let mockSaid: object | null = null;
jest.mock('../../src/storage', () => ({
  ...jest.requireActual('../../src/storage'),
  loadSession: async () => ({serverUrl: mockWhere, profileId: 'p1', token: 't', session: 's'}),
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
  mockHeld = null;
  mockPhone = false;
  mockWhere = URL;
  mockSaid = {url: URL, authMode: 'closed', imgBlur: true, hosts: []};
  mockMe = async () => ({user: {profileId: 'p1'}});
  mockState = async () => ({});
  mockSignedIn = 'p1';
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

test('the server started again and knows the unlock no more: a sign-in on this TV opens its own profile, never another', async () => {
  const {ApiError} = jest.requireActual('../../src/api');
  mockMode = 'open';
  mockSaid = {...mockSaid, authMode: 'open'};
  mockState = async () => Promise.reject(new ApiError(401, 'locked'));
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(mockAsked).toEqual(['state', 'unlock']);
  expect(seen).toContain('runs 1');
  // the same, but it was somebody else who signed in here: p1 unlocked with a password at the wall after that
  await act(async () => tree.unmount());
  seen.length = made = 0;
  mockSignedIn = 'p2';
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen[seen.length - 1]).toBe('gate');
  expect(seen.join()).not.toContain('runs');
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

test.each([500, 502])('a %i from what stands before a server that is starting is not its answer: asked again', async status => {
  let n = 0;
  mockMe = async () => {
    if (!n++) throw new (jest.requireActual('../../src/api').ApiError)(status, 'starting');
    return {user: {profileId: 'p1'}};
  };
  await open();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen).toContain('runs 1');
  expect(seen.join()).not.toMatch(/offline|login/);
});

test('a phone in another house says nothing of its person to an address without https before Aurora has answered there', async () => {
  mockWhere = 'http://10.0.0.1:4000';
  mockSaid = {...mockSaid, url: mockWhere};
  mockPhone = true;
  await open();
  expect(mockAsked).toEqual([]);
  await act(async () => tree.unmount());
  mockPhone = false; // (a TV stays where it is)
  await open();
  expect(mockAsked).toEqual(['me', 'unlock']);
});

test('signed out while a nearly made Home is waited for: the sign-in page, not an empty Home', async () => {
  mockHeld = [];
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
  await act(async () => mockPing(URL));
  await pass();
  expect(seen.join()).not.toContain('runs');
  await act(async () => mockOut({signedOut: false}));
  expect(seen[seen.length - 1]).toBe('login');
  mockHeld.forEach(whole => whole());
  await pass();
  expect(tree.root.findAllByType(ui.SignIn)).toHaveLength(1); // (still on the screen)
  expect(seen.join()).not.toContain('runs');
});
