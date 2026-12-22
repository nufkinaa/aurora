// Pick together: this device's id in a session (groupPickApi.ts). The server
// keys a member by person + device, so the id must never change between two
// mockCalls of one run. Found 2026-11-29 on the phone QA build: a join from a QR /
// aurora-phone://group/CODE link right after a cold start went out with the
// temporary id while AsyncStorage was still being read, and the next call
// with the stored one → 403 "You are not in this session" (or a second seat,
// "Name (phone 2)", on every cold start).
// AsyncStorage here answers only when the test says so (a slow cold start).

export {}; // a module (its names are its own)

type Call = {path: string; body?: Record<string, unknown>};
let mockCalls: Call[] = [];
let mockSent: Record<string, unknown>[] = [];
const mockStore = new Map<string, string>();
let mockAnswer: (() => void) | null = null; // the pending getItem, answered by the test
let mockFail = false;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (k: string) =>
      new Promise((resolve, reject) => {
        mockAnswer = () => (mockFail ? reject(new Error('storage broken')) : resolve(mockStore.has(k) ? mockStore.get(k) : null));
      }),
    setItem: (k: string, v: string) => {
      mockStore.set(k, String(v));
      return Promise.resolve();
    },
  },
}));
jest.mock('../../src/api', () => ({
  apiPost: (path: string, body: Record<string, unknown>) => {
    mockCalls.push({path, body});
    return Promise.resolve({session: {code: 'K7QM', rev: 1, phase: 'lobby'}});
  },
  apiRequest: (path: string) => {
    mockCalls.push({path});
    return Promise.resolve({session: {code: 'K7QM', rev: 1, phase: 'lobby'}});
  },
  getActiveProfile: () => 'p1',
  getToken: () => null,
}));
jest.mock('../../src/formFactor', () => ({appId: () => 'phone'}));
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onMessage: () => () => {},
  onSocketOpen: () => () => {},
  send: (d: Record<string, unknown>) => mockSent.push(d),
}));

const KEY = 'aurora.group.device';
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const loadApi = (): typeof import('../../src/groupPickApi') => {
  let mod: typeof import('../../src/groupPickApi') | undefined;
  jest.isolateModules(() => {
    mod = require('../../src/groupPickApi');
  });
  return mod!;
};
const deviceOf = (c: Call) => (c.body ? c.body.device : decodeURIComponent(/[?&]device=([^&]+)/.exec(c.path)![1]));

beforeEach(() => {
  mockCalls = [];
  mockSent = [];
  mockStore.clear();
  mockAnswer = null;
  mockFail = false;
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test('a join made before the stored id is read waits for it: every call sends the stored id', async () => {
  mockStore.set(KEY, 'phonestored42');
  const {groupApi, followGroup} = loadApi();
  const join = groupApi.join('K7QM'); // the QR link, right after a cold start
  const follow = followGroup('K7QM', () => {}, () => {});
  await flush();
  expect(mockCalls).toEqual([]); // nothing went out with the temporary id
  expect(mockSent).toEqual([]);
  mockAnswer!();
  await join;
  await flush();
  await groupApi.vote('K7QM', 'm1', 'yes');
  follow.stop();
  expect(mockCalls.map(c => c.path)).toEqual([
    '/api/profiles/p1/group/join',
    '/api/profiles/p1/group/K7QM?device=phonestored42',
    '/api/profiles/p1/group/K7QM/vote',
  ]);
  expect(mockCalls.map(deviceOf)).toEqual(['phonestored42', 'phonestored42', 'phonestored42']);
  expect(mockSent.find(d => d.type === 'group_watch')).toMatchObject({code: 'K7QM', device: 'phonestored42'});
  expect(mockStore.get(KEY)).toBe('phonestored42');
});

test('the first run on a device: the new id is stored and used by every call', async () => {
  const {groupApi, groupDevice, groupDeviceReady} = loadApi();
  const temp = groupDevice();
  expect(temp).toMatch(/^phone[a-z0-9]+$/);
  const join = groupApi.join('K7QM');
  mockAnswer!();
  await join;
  await groupApi.start('K7QM');
  expect(await groupDeviceReady()).toBe(temp);
  expect(mockCalls.map(deviceOf)).toEqual([temp, temp]);
  expect(mockStore.get(KEY)).toBe(temp);
});

test('storage too slow: the temporary id is kept for good (and stored), never switched later', async () => {
  mockStore.set(KEY, 'phonestored42');
  const {groupApi, groupDevice} = loadApi();
  const temp = groupDevice();
  const join = groupApi.join('K7QM');
  jest.advanceTimersByTime(3000);
  await join;
  expect(deviceOf(mockCalls[0])).toBe(temp);
  expect(mockStore.get(KEY)).toBe(temp); // the next cold start takes the same seat
  mockAnswer!(); // the late read (it still saw the old id) changes nothing
  await flush();
  await groupApi.leave('K7QM');
  expect(groupDevice()).toBe(temp);
  expect(mockCalls.map(deviceOf)).toEqual([temp, temp]);
});

test('storage broken: the calls still go out, all with one id', async () => {
  mockFail = true;
  const {groupApi, groupDevice} = loadApi();
  const temp = groupDevice();
  const join = groupApi.join('K7QM');
  mockAnswer!();
  await join;
  await groupApi.get('K7QM');
  expect(mockCalls.map(deviceOf)).toEqual([temp, temp]);
});

test('a stored value that is not an id is replaced', async () => {
  mockStore.set(KEY, 'bad id!');
  const {groupApi, groupDevice} = loadApi();
  const join = groupApi.join('K7QM');
  mockAnswer!();
  await join;
  expect(deviceOf(mockCalls[0])).toBe(groupDevice());
  expect(mockStore.get(KEY)).toBe(groupDevice());
});
