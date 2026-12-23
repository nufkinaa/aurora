// The box's own storage on the way in. Nobody waits for what is written down there (every write is a trip to a
// cheap TV's flash), and a box with no room left must still let people in.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const URL = 'https://here';
let mockMode = 'closed';
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: async () => 'https://here',
    getAuthMode: () => mockMode,
    saidBy: () => null,
    api: {
      ...real.api,
      me: async () => ({user: {profileId: 'p1'}}),
      profileTokenFromSession: async () => ({profileId: 'p1', token: 't2'}),
      unlock: async () => ({token: 't3', session: 's3'}),
      profiles: async () => [{id: 'p1', name: 'A'}, {id: 'p2', name: 'B'}],
    },
  };
});

import AppRoot, {RootUi} from '../../src/AppRoot';
import {useApp} from '../../src/AppContext';
import {clearProfileCaches} from '../../src/profileScope';
import {useProfileWall} from '../../src/profileWall';

const {default: box, __store: store} = jest.requireMock('@react-native-async-storage/async-storage');
const works = {...box};
const seen: string[] = [];
const page = (name: string) => () => (seen.push(name), null);
let wall: ReturnType<typeof useProfileWall>;
let leave: () => void;
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'), Offline: page('offline'), Banned: page('banned'), SignIn: page('login'), NewPassword: page('reset'),
  Main: () => {
    leave = useApp().switchProfile;
    seen.push('home');
    return null;
  },
  Gate: ({onChosen}: {onChosen: Parameters<typeof useProfileWall>[0]}) => {
    wall = useProfileWall(onChosen);
    seen.push('gate');
    return null;
  },
} as unknown as RootUi;
let tree: TestRenderer.ReactTestRenderer;
const pass = () => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), 30))));
const open = async () => {
  await act(async () => void (tree = TestRenderer.create(<AppRoot ui={ui} />)));
  await pass();
};
const last = () => seen[seen.length - 1];

beforeEach(() => {
  clearProfileCaches();
  store.clear();
  seen.length = 0;
  mockMode = 'closed';
});
afterEach(async () => {
  await act(async () => tree.unmount());
  Object.assign(box, works);
});

test('signed in: Home does not wait for the new unlock to be written down', async () => {
  store.set('aurora.serverUrl', URL).set('aurora.profileId', 'p1').set('aurora.session', 's');
  box.setItem = box.removeItem = () => new Promise(() => {});
  await open();
  expect(last()).toBe('home');
});

test('a face is pressed: Home does not wait for the box to write down who it was', async () => {
  mockMode = 'open';
  await open();
  expect(last()).toBe('gate');
  box.setItem = box.removeItem = () => new Promise(() => {});
  await act(async () => void (await wall.onTile(wall.ordered.find(p => p.id === 'p2')!)));
  await pass();
  expect(last()).toBe('home');
});

describe('a box with no room left', () => {
  const full = () => Promise.reject(new Error('database or disk is full (code 13 SQLITE_FULL)'));

  test('signed in: Home, not "Can\'t reach Aurora"', async () => {
    store.set('aurora.serverUrl', URL).set('aurora.profileId', 'p1').set('aurora.session', 's');
    box.setItem = box.removeItem = full;
    await open();
    expect(last()).toBe('home');
  });

  test('a face is picked, and left again', async () => {
    mockMode = 'open';
    box.setItem = box.removeItem = full; // (the address it was found at cannot be kept either)
    await open();
    expect(last()).toBe('gate');
    await act(async () => void (await wall.onTile(wall.ordered.find(p => p.id === 'p2')!)));
    await pass();
    expect(last()).toBe('home');
    await act(async () => leave());
    await pass();
    await pass();
    expect(last()).toBe('gate');
  });

  test('its storage does not open at all: somebody can still sign in', async () => {
    box.getItem = box.setItem = box.removeItem = full;
    await open();
    expect(last()).toBe('login');
  });
});
