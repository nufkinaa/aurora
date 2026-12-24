// A start asks for the profiles once. Four parts of the app want the same record at that moment (the rail and
// the page's own name, the settings that follow the person, the children's lock), and each used to ask: the
// answer holds everybody in the house, and the line to the server is what the first pictures wait for.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockReads = 0;
let mockKids: {maxAge: number} | null = null;
let mockName = 'A';
let mockNoLine = false;
const mockHellos: unknown[] = [];
const mockHeard: [string, (d: object) => void][] = []; // (several listen for one word, as in realtime.ts)
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: async () => 'https://here',
    getAuthMode: () => 'open',
    saidBy: () => null,
    api: {
      ...real.api,
      state: async () => ({}),
      profiles: async () => {
        mockReads++;
        if (mockNoLine) throw new real.ApiError(0, 'Cannot reach server');
        return [{id: 'p1', name: mockName, prefs: {usageStats: false}, kids: mockKids}, {id: 'p2', name: 'B'}];
      },
      updateProfile: async (_: string, b: {prefs: object}) => ({id: 'p1', name: 'A', prefs: b.prefs}),
    },
  };
});
jest.mock('../../src/realtime', () => ({
  connect: () => {},
  disconnect: () => {},
  onMessage: (type: string, fn: (d: object) => void) => {
    const one: [string, (d: object) => void] = [type, fn];
    mockHeard.push(one);
    return () => void mockHeard.splice(mockHeard.indexOf(one), 1);
  },
  onSocketOpen: () => () => {},
  setIdentity: (who: unknown) => void mockHellos.push(who),
}));
jest.mock('../../src/usage', () => ({setUsageEnabled: () => {}, setUsageProfile: () => {}, track: () => {}}));
jest.mock('../../src/prefetch', () => ({setPrefetchProfile: () => {}, stopPrefetch: () => {}}));
jest.mock('../../src/remote/target', () => ({startTarget: () => {}, stopTarget: () => {}}));
jest.mock('../../src/householdLive', () => ({startHouseholdLive: () => () => {}}));
jest.mock('../../src/partyInvite', () => ({startPartyInvites: () => () => {}}));
jest.mock('../../src/av', () => ({reportCaps: () => {}}));
jest.mock('../../src/rootNav', () => ({setRootIdentity: () => {}}));
jest.mock('../../src/title/get', () => ({waited: {id: null}}));

import AppRoot, {RootUi} from '../../src/AppRoot';
import SessionWiring from '../../src/SessionWiring';
import {useApp} from '../../src/AppContext';
import {useMe} from '../../src/navSection';
import {personNow, refreshPerson} from '../../src/personSync';
import {clearProfileCaches} from '../../src/profileScope';

const store: Map<string, string> = require('./async-storage-stub').__store;
const names: (string | undefined)[] = [];
const Rail = () => {
  const me = useMe(useApp().profileId);
  names.push(me?.name);
  return null;
};
const none = () => null;
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: none, Offline: none, Banned: none, Gate: none, SignIn: none, NewPassword: none,
  Main: () => (
    <>
      <SessionWiring />
      <Rail />
    </>
  ),
} as unknown as RootUi;
let tree: TestRenderer.ReactTestRenderer;
const start = () =>
  act(async () => {
    tree = TestRenderer.create(<AppRoot ui={ui} />);
    await new Promise<void>(r => setTimeout(() => r(), 60));
  });

beforeEach(() => {
  clearProfileCaches();
  store.clear();
  store.set('aurora.profileId', 'p1');
  store.set('aurora.token', 't');
  mockReads = names.length = mockHellos.length = 0;
  mockKids = null;
  mockName = 'A';
  mockNoLine = false;
});
afterEach(() => act(async () => tree.unmount()));

test('one read serves the rail, the settings of the person and the children\'s lock', async () => {
  store.set('aurora.kidsLock', JSON.stringify({id: 'p1', maxAge: 7})); // (switched off elsewhere since)
  await start();
  expect(names[names.length - 1]).toBe('A');
  expect(personNow()?.usageStats).toBe(false); // (the profile's word, not the box's)
  expect(store.has('aurora.kidsLock')).toBe(false);
  expect(mockReads).toBe(1);
});

test('back in front, the record is read again; one that says nothing new draws nothing and greets nobody', async () => {
  await start();
  expect(mockHellos).toHaveLength(1);
  const drawn = names.length;
  await act(async () => refreshPerson());
  expect(mockReads).toBe(2);
  expect(names.length).toBe(drawn);
  expect(mockHellos).toHaveLength(1);
});

test('a name or a face changed on the phone is on the rail when the TV is back in front', async () => {
  await start();
  mockName = 'Dana';
  await act(async () => refreshPerson());
  expect(names[names.length - 1]).toBe('Dana');
  expect(mockHellos[mockHellos.length - 1]).toMatchObject({id: 'p1', name: 'Dana'}); // (and in a watch party)
});

// (the server greets every socket that opens)
const lineIsBack = () => act(async () => mockHeard.filter(([type]) => type === 'welcome').forEach(([, fn]) => fn({})));

test('changed on the phone while the TV slept, and its Wi-Fi was not back when it woke: it arrives with the line', async () => {
  await start();
  await lineIsBack(); // (the first greeting of a start: what was just read is not read again)
  expect(mockReads).toBe(1);
  mockName = 'Dana';
  mockNoLine = true;
  await act(async () => refreshPerson());
  mockNoLine = false;
  await lineIsBack();
  expect(names[names.length - 1]).toBe('Dana');
});

test('the line that was long in coming: what was changed before it was there arrives too', async () => {
  await start();
  mockName = 'Dana';
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 20000);
  await lineIsBack();
  clock.mockRestore();
  expect(names[names.length - 1]).toBe('Dana');
});

test('nobody could be read at the start: the rail has a name, and the server a hello, once the line is there', async () => {
  mockNoLine = true;
  await start();
  expect(mockHellos).toHaveLength(0);
  mockNoLine = false;
  await lineIsBack();
  expect(names[names.length - 1]).toBe('A');
  expect(mockHellos).toHaveLength(1);
});

test('a children\'s profile is locked to this TV by the same read', async () => {
  mockKids = {maxAge: 7};
  await start();
  expect(JSON.parse(store.get('aurora.kidsLock')!)).toEqual({id: 'p1', maxAge: 7});
  expect(mockReads).toBe(1);
});
