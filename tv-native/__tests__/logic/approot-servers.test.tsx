// The two servers an app knows, each with its own people (src/AppRoot.tsx): the TV that starts while the
// first is down goes to the second, and is still signed in at the first when that one is back.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockWorld = {
  up: '' as string,
  modes: {} as Record<string, string>,
  // what each server accepts, and what it was shown
  people: {} as Record<string, {profileId: string; session: string; token: string}>,
  shown: [] as string[],
};
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  const {ApiError} = real;
  let session: string | null = null;
  let token: string | null = null;
  const here = () => mockWorld.people[real.getBaseUrl()];
  const show = () => void mockWorld.shown.push(`${real.getBaseUrl()} ${session} ${token}`);
  const refuse = () => {
    throw new ApiError(401, 'no');
  };
  return {
    ...real,
    setSession: (s: string | null) => void (session = s),
    setToken: (t: string | null) => void (token = t),
    resolveServer: async () => mockWorld.up || null,
    getAuthMode: () => mockWorld.modes[mockWorld.up],
    saidBy: () => null,
    api: {
      ...real.api,
      me: async () => (show(), {user: session && session === here().session ? {profileId: here().profileId} : null}),
      profileTokenFromSession: async () => (show(), session && session === here().session ? {profileId: here().profileId, token: here().token} : refuse()),
      state: async (id: string) => (show(), id === here().profileId && token === here().token ? {} : refuse()),
      profiles: async () => [],
      logout: async () => ({}),
    },
  };
});

import AppRoot, {RootUi} from '../../src/AppRoot';
import {AppContext} from '../../src/AppContext';
import {SERVER_CANDIDATES} from '../../src/api';
import {clearProfileCaches} from '../../src/profileScope';
import {saveKidsLock} from '../../src/storage';

const [FIRST, HOUSE] = SERVER_CANDIDATES;
const kept: Map<string, string> = require('./async-storage-stub').__store;
let now = '';
let who: string | null = null;
let into: (profileId: string, token: string, session: string) => void = () => {};
let choose: (profileId: string, token: string | null) => void = () => {};
let leave: () => void = () => {};
const page = (name: string) => () => ((now = name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'),
  Offline: page('offline'),
  Banned: page('banned'),
  Gate: (p: {onChosen: typeof choose}) => ((choose = p.onChosen), (now = 'gate'), null),
  SignIn: (p: {onSignedIn: typeof into}) => ((into = p.onSignedIn), (now = 'login'), null),
  NewPassword: page('reset'),
  Main: () => {
    const app = React.useContext(AppContext)!;
    now = 'home';
    who = app.profileId;
    leave = app.switchProfile;
    return null;
  },
} as unknown as RootUi;
const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
let tree: TestRenderer.ReactTestRenderer | null = null;
/** The app is opened while this server is the one that answers. */
const start = async (up: string) => {
  if (tree) await act(async () => tree!.unmount());
  clearProfileCaches();
  mockWorld.up = up;
  mockWorld.shown = [];
  who = null;
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
};

beforeEach(() => {
  kept.clear();
  mockWorld.modes = {[FIRST]: 'closed', [HOUSE]: 'open'};
  mockWorld.people = {
    [FIRST]: {profileId: 'noa', session: 's-first', token: 't-first'},
    [HOUSE]: {profileId: 'dan', session: 's-house', token: 't-house'},
  };
  kept.set('aurora.serverUrl', FIRST);
  kept.set('aurora.profileId', 'noa');
  kept.set('aurora.token', 't-first');
  kept.set('aurora.session', 's-first');
});

test('a start on the other server costs nobody the sign-in at the first, and tells it nothing of it', async () => {
  await start(FIRST);
  expect([now, who]).toEqual(['home', 'noa']);
  await start(HOUSE);
  expect(now).toBe('gate');
  expect(mockWorld.shown.join()).not.toContain('first');
  await act(async () => choose('dan', 't-house'));
  await pass();
  expect([now, who]).toEqual(['home', 'dan']);
  // back at the first, and at the house once more: each knows who it was
  await start(FIRST);
  expect([now, who]).toEqual(['home', 'noa']);
  expect(mockWorld.shown.join()).not.toContain('house');
  await start(HOUSE);
  expect([now, who]).toEqual(['home', 'dan']);
});

test('somebody who leaves by hand is signed in at neither', async () => {
  await start(HOUSE);
  await act(async () => choose('dan', 't-house'));
  await pass();
  leave();
  await pass(100);
  expect(now).toBe('gate');
  await start(FIRST);
  expect(now).toBe('login');
});

test('a TV locked to a child does not come back as the grown-up of the other server', async () => {
  await start(HOUSE);
  await act(async () => choose('dan', 't-house'));
  await saveKidsLock({id: 'dan', maxAge: 7});
  await start(FIRST);
  expect(now).toBe('login');
  await start(HOUSE);
  expect([now, who]).toEqual(['home', 'dan']);
});

test('an address of an older app is the same server: what is signed in stays so', async () => {
  kept.set('aurora.serverUrl', 'http://old.address');
  await start(FIRST);
  expect([now, who]).toEqual(['home', 'noa']);
});
