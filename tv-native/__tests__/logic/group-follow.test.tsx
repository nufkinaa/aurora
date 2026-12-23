// A room, followed (groupPickApi.ts followGroup, useGroup.ts): the socket says that it changed and the whole
// session is read again. How often that is, what is drawn for it, and what is left when the page is gone.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {GroupSession} from '../../src/groupPick';

const mockSocket = {open: true, deaf: false, on: new Set<(d: Record<string, unknown>) => void>()};
jest.mock('../../src/realtime', () => ({
  isOpen: () => mockSocket.open,
  onMessage: (_: string, fn: (d: Record<string, unknown>) => void) => {
    mockSocket.on.add(fn);
    return () => mockSocket.on.delete(fn);
  },
  onSocketOpen: () => () => {},
  send: () => {},
}));
jest.mock('../../src/formFactor', () => ({appId: () => 'tv'}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));

// ---------- the server: one room; a change is told on the socket before it is answered, as routes/group.js does
const CARDS = ['a', 'b', 'c'].map(key => ({key, title: key, type: 'movie' as const, lib: false}));
const mockServer = {
  s: null as unknown as GroupSession,
  reads: 0,
  gone: 0, // the status every reading is refused with
  posts: [] as string[],
  wait: null as Promise<void> | null,
  fails: [] as (number | null)[], // what the next posts are refused with
  change(o: Partial<GroupSession>) {
    this.s = {...this.s, ...o, rev: this.s.rev + 1};
    if (mockSocket.open && !mockSocket.deaf) for (const fn of [...mockSocket.on]) fn({code: this.s.code, rev: this.s.rev});
  },
};
jest.mock('../../src/api', () => ({
  getActiveProfile: () => 'elia',
  getToken: () => null,
  apiRequest: async (path: string) => {
    if (path.endsWith('/options')) return {moods: [], lengths: [], kinds: [], limits: []};
    mockServer.reads++;
    if (mockServer.gone) throw Object.assign(new Error('No such room'), {status: mockServer.gone});
    return {session: {...mockServer.s, now: Date.now()}};
  },
  apiPost: async (path: string, body: {key?: string; verdict?: string}) => {
    mockServer.posts.push(path.replace('/api/profiles/elia/group', '') || '/');
    if (mockServer.wait) await mockServer.wait;
    const status = mockServer.fails.shift();
    if (status != null) throw Object.assign(new Error('no'), {status});
    if (!path.endsWith('/vote')) return {session: mockServer.s};
    const {[body.key!]: _was, ...others} = mockServer.s.mine;
    mockServer.change({mine: body.verdict ? {...others, [body.key!]: body.verdict as 'yes'} : others});
    return {ok: true, answered: 1, of: 3};
  },
}));

const {useGroup} = require('../../src/useGroup') as typeof import('../../src/useGroup');
const seat = {id: 'elia|tv', profileId: 'elia', name: 'Elia', role: 'voter' as const, app: 'tv' as const, host: true, away: false, answered: 0, done: false};
const flush = () => act(async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
});
let g: ReturnType<typeof useGroup>;
let drawn = 0;
let r: TestRenderer.ReactTestRenderer;
const Page = ({code, role}: {code?: string; role?: 'voter'}) => {
  g = useGroup(code, () => {}, role);
  drawn++;
  return null;
};
const open = async (code?: string, role?: 'voter') => {
  await act(async () => {
    r = TestRenderer.create(<Page code={code} role={role} />);
  });
  await flush();
};
beforeEach(() => {
  mockSocket.open = true;
  mockSocket.deaf = false;
  mockServer.wait = null;
  mockServer.fails = [];
  mockServer.gone = 0;
  mockServer.reads = 0;
  mockServer.posts = [];
  mockServer.s = {
    code: 'AB7K', rev: 1, phase: 'swiping', round: 1, now: 0, createdAt: 0, expiresAt: 0,
    settings: {kind: 'movie', mood: 'any', length: 'any', limitSec: 180}, host: null,
    you: {id: 'elia|tv', profileId: 'elia', role: 'voter', host: true}, members: [seat], voters: 1, added: [], deck: CARDS, mine: {}, deadline: null, limitSec: 180,
  };
});
afterEach(() => {
  act(() => r.unmount());
  expect(mockSocket.on.size).toBe(0);
});

test('an answer of this box: the room is read once for it, and drawn for what changed', async () => {
  await open();
  mockServer.reads = drawn = 0;
  await act(async () => g.vote(CARDS[0], 'yes'));
  await flush();
  expect(g.session!.mine).toEqual({a: 'yes'});
  expect({reads: mockServer.reads, drawn}).toEqual({reads: 1, drawn: 3}); // (pressed, said back, no longer kept here)
  // without a socket nobody says that it changed
  mockSocket.open = false;
  mockServer.reads = 0;
  await act(async () => g.vote(CARDS[1], 'no'));
  await flush();
  expect(mockServer.reads).toBe(1);
  expect(g.session!.mine).toEqual({a: 'yes', b: 'no'});
});

test('an answer whose word got lost (the socket stands, and says nothing): the room is read a second later, once', async () => {
  await open();
  jest.useFakeTimers();
  const pass = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
  try {
    mockSocket.deaf = true;
    mockServer.reads = 0;
    await act(async () => g.vote(CARDS[0], 'yes'));
    await flush();
    mockServer.s = {...mockServer.s, phase: 'result', rev: mockServer.s.rev + 1}; // (it was the last one)
    await pass(1100);
    await flush();
    expect(mockServer.reads).toBe(1);
    expect(g.step).toBe('nomatch');
    await pass(5000);
    expect(mockServer.reads).toBe(1);
    // said on the socket: nothing more is asked for
    mockSocket.deaf = false;
    await act(async () => g.vote(CARDS[1], 'no'));
    await flush();
    await pass(5000);
    expect(mockServer.reads).toBe(2);
  } finally {
    jest.useRealTimers();
  }
});

test('Undo that did not come through, pressed again: the same card comes back, not the one before it', async () => {
  await open();
  for (const c of CARDS.slice(0, 2)) await act(async () => g.vote(c, 'yes'));
  await flush();
  mockServer.fails = [502];
  await act(async () => void g.undo());
  await flush();
  expect(g.session!.mine).toEqual({a: 'yes', b: 'yes'}); // (as it was: "That didn't work. Try again.")
  expect(g.canUndo).toBe(true);
  await act(async () => void g.undo());
  await flush();
  expect(g.session!.mine).toEqual({a: 'yes'});
});

test('a room the server no longer knows is not asked for all evening', async () => {
  await open();
  jest.useFakeTimers();
  try {
    mockServer.gone = 502; // (starting again: that is asked once more)
    await act(async () => g.refresh());
    await flush();
    expect(g.step).toBe('swipe');
    mockServer.gone = 404;
    mockServer.reads = 0;
    for (let i = 0; i < 12; i++) {
      await act(async () => jest.advanceTimersByTime(5000));
      await flush();
    }
    expect(g.step).toBe('closed');
    expect(mockServer.reads).toBe(1);
  } finally {
    jest.useRealTimers();
  }
});

test('the same copy again (the slow poll) is not drawn', async () => {
  await open();
  drawn = 0;
  await act(async () => g.refresh());
  await flush();
  expect(drawn).toBe(0);
});

test("the page was left while somebody else's code was asked for: this TV does not stay in their room", async () => {
  await open();
  let come = () => {};
  mockServer.wait = new Promise<void>(res => (come = res));
  let said: unknown;
  act(() => void g.join('QQ22').then(x => (said = x)));
  await flush();
  act(() => r.unmount());
  mockServer.wait = null;
  mockServer.posts = [];
  mockServer.s = {...mockServer.s, code: 'QQ22'};
  come();
  await flush();
  expect(said).toBeNull();
  expect(mockServer.posts).toEqual(['/QQ22/leave']);
  expect(mockSocket.on.size).toBe(0); // (nothing follows it any more)
});

test.each([0, 502, 429])("a friend's link, and no answer (%d): trying again asks for that room, not for one of one's own", async status => {
  mockServer.fails = [status];
  await open('qq22');
  expect(g.failed).toBe('reach');
  await act(async () => g.begin());
  await flush();
  expect(mockServer.posts).toEqual(['/join', '/join']);
  expect(g).toMatchObject({failed: null, step: 'swipe'});
});

test("a friend's link to a room that is over: closed, and from there a room of one's own", async () => {
  mockServer.fails = [404];
  await open('qq22');
  expect(g.failed).toBe('closed');
  await act(async () => g.begin());
  await flush();
  expect(mockServer.posts).toEqual(['/join', '/']);
});

test('a phone comes back to its room while the server is starting again: the same room is asked for, no new one is made', async () => {
  await open(undefined, 'voter');
  act(() => r.unmount()); // (another page: the room stays)
  mockServer.posts = [];
  mockServer.fails = [502];
  await open(undefined, 'voter');
  expect(g.failed).toBe('reach');
  await act(async () => g.begin());
  await flush();
  expect(mockServer.posts).toEqual(['/join', '/join']);
  expect(g.session!.code).toBe('AB7K');
  // one that is over is not waited for
  act(() => r.unmount());
  mockServer.posts = [];
  mockServer.fails = [404];
  await open(undefined, 'voter');
  expect(mockServer.posts).toEqual(['/join', '/']);
});
