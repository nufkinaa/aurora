// nufurora.com did not answer for an evening and the house server stood in (src/serverPick.ts). Each knows only its own
// sign-ins: the other one's is not thrown away because this one does not know it (src/storage.ts changeServer).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const FAR = 'https://far';
const HOUSE = 'http://10.0.0.1:4000';
let mockLive = '';
const mockSignins: Record<string, string> = {'https://far sF': 'dad', 'http://10.0.0.1:4000 sH': 'dana'};
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  const whose = () => mockSignins[`${real.getBaseUrl()} ${real.getSession()}`];
  return {
    ...real,
    resolveServer: async () => mockLive,
    getAuthMode: () => 'closed',
    saidBy: () => null,
    api: {
      ...real.api,
      me: async () => ({user: whose() ? {profileId: whose()} : null}),
      profileTokenFromSession: async () => ({profileId: whose(), token: 't'}),
      profiles: async () => [],
      logout: async () => {},
    },
  };
});

import AppRoot, {RootUi} from '../../src/AppRoot';
import {useApp} from '../../src/AppContext';
import {clearProfileCaches} from '../../src/profileScope';

const store: Map<string, string> = require('./async-storage-stub').__store;
let shown = '';
let signIn: (profileId: string, token: string, sid: string) => void;
let signOut: () => void;
const page = (name: string) => () => ((shown = name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'), Offline: page('offline'), Banned: page('banned'), Gate: page('gate'), NewPassword: page('reset'),
  SignIn: ({onSignedIn}: {onSignedIn: typeof signIn}) => ((signIn = onSignedIn), (shown = 'login'), null),
  Main: () => (({profileId: shown, switchProfile: signOut} = useApp()), null),
} as unknown as RootUi;
const pass = () => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 30))));
/** The app is opened, and this server answers. `then`: what is done there. */
const startAt = async (url: string, then?: () => void) => {
  mockLive = url;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
  const came = shown;
  if (then) await act(async () => then());
  await pass();
  await act(async () => tree.unmount());
  return came;
};

beforeEach(() => {
  clearProfileCaches();
  store.clear();
  store.set('aurora.serverUrl', FAR).set('aurora.profileId', 'dad').set('aurora.session', 'sF');
});

test('an evening at the house server costs nobody their sign-in at the other one, nor the other way round', async () => {
  expect(await startAt(FAR)).toBe('dad');
  expect(await startAt(HOUSE)).toBe('login'); // (never been there)
  expect(await startAt(FAR)).toBe('dad');
  expect(await startAt(HOUSE, () => signIn('dana', 't', 'sH'))).toBe('login');
  expect(await startAt(FAR)).toBe('dad');
  expect(await startAt(HOUSE)).toBe('dana');
});

test('signed out by a server means signed out there', async () => {
  expect(await startAt(HOUSE)).toBe('login');
  delete mockSignins[`${FAR} sF`];
  expect(await startAt(FAR)).toBe('login');
  mockSignins[`${FAR} sF`] = 'dad';
  expect(await startAt(HOUSE)).toBe('login');
  expect(await startAt(FAR)).toBe('login'); // (what was refused was forgotten, and does not come back)
});

test('whoever signs out of the device is out at both', async () => {
  expect(await startAt(HOUSE, () => signIn('dad', 't', 'sH'))).toBe('login');
  expect(await startAt(HOUSE, () => signOut())).toBe('dana');
  expect(await startAt(FAR)).toBe('login');
});

test('a child who is in at the house server is not somebody else when the other one is back', async () => {
  expect(await startAt(HOUSE, () => signIn('kid', 't', 'sK'))).toBe('login');
  store.set('aurora.kidsLock', JSON.stringify({id: 'kid', maxAge: 7}));
  expect(await startAt(FAR)).toBe('login');
});
