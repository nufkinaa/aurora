// "Who's watching?" (src/profileWall.ts, the TV's and the phone's): what a press on a face comes to.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState} from 'react-native';

const mockApi: Record<string, jest.Mock> = {};
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  api: new Proxy({}, {get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a)}),
}));

import {ApiError, Profile, setBaseUrl, setSession} from '../../src/api';
import {primedSnapshot, saveSnapshot} from '../../src/homeSnapshot';
import {clearProfileCaches} from '../../src/profileScope';
import {useProfileWall} from '../../src/profileWall';
import {loadKidsLock, saveKidsLock} from '../../src/storage';

const face = (id: string, more: Partial<Profile> = {}) => ({id, name: id, color: '', avatar: '', hasPassword: false, ...more}) as Profile;
const no = (status: number, more: object = {}) => Object.assign(new ApiError(status, `${status} /api/x`), more);

let wall: ReturnType<typeof useProfileWall>;
let house: Profile[];
const chosen = jest.fn();
let tree: TestRenderer.ReactTestRenderer;
const Wall = () => ((wall = useProfileWall(chosen)), null);
const stand = () => act(async () => void (tree = TestRenderer.create(<Wall />)));
const press = async (id: string) => {
  let door = '';
  await act(async () => void (door = await wall.onTile(wall.ordered.find(p => p.id === id)!)));
  return door;
};

beforeEach(() => {
  chosen.mockClear();
  setSession(null);
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  house = [face('mum'), face('dad')];
  mockApi.profiles = jest.fn(async () => house.map(p => ({...p})));
  mockApi.home = jest.fn(async () => ({}));
  mockApi.unlock = jest.fn(async (id: string) => ({token: `t:${id}`}));
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.requireMock('@react-native-async-storage/async-storage').__store.clear();
});

test('children mode with a passcode of its own: nobody else opens without it', async () => {
  house[0] = face('mum', {kids: {maxAge: 7}});
  await saveKidsLock({id: 'mum', maxAge: 7});
  // (the server: no PIN for the house; it is told whose passcode is meant, or it knows of none)
  mockApi.kidsStatus = jest.fn(async (id?: string) => ({pinSet: id === 'mum'}));
  await stand();
  expect(await press('dad')).toBe('pin');
  expect(chosen).not.toHaveBeenCalled();
  expect(await loadKidsLock()).toEqual({id: 'mum', maxAge: 7});
});

test('children mode, and no passcode anywhere: the server says whether it lets go, as on the website', async () => {
  house[0] = face('mum', {kids: {maxAge: 7}});
  await saveKidsLock({id: 'mum', maxAge: 7});
  mockApi.kidsStatus = jest.fn(async () => ({pinSet: false}));
  const words = 'This account has no passcode. Ask Elia to turn Children mode off in the admin page.';
  mockApi.kidsExit = jest.fn(async () => Promise.reject(Object.assign(no(403), {message: words})));
  await stand();
  expect(await press('dad')).toBe('error');
  expect(wall.loadError).toBe(words);
  expect(chosen).not.toHaveBeenCalled();
  expect(await loadKidsLock()).toEqual({id: 'mum', maxAge: 7});
  // (a server from before children mode has nothing to check then)
  mockApi.kidsExit.mockImplementation(async () => ({ok: true}));
  expect(await press('dad')).toBe('in');
  expect(await loadKidsLock()).toBeNull();
});

test('the passcode while the server starts again: words, not a status and an address', async () => {
  house[0] = face('mum', {kids: {maxAge: 7}});
  await saveKidsLock({id: 'mum', maxAge: 7});
  mockApi.kidsStatus = jest.fn(async () => ({pinSet: true}));
  mockApi.kidsExit = jest.fn(async () => Promise.reject(no(502)));
  await stand();
  await press('dad');
  await act(async () => wall.setPin('2468'));
  await act(async () => void (await wall.submitPin()));
  expect(wall.pinError).toBe("Can't reach Aurora. Check your connection and try again.");
  mockApi.kidsExit.mockImplementation(async () => Promise.reject(Object.assign(no(401), {message: "That's not the passcode."})));
  await act(async () => wall.setPin('1111'));
  await act(async () => void (await wall.submitPin()));
  expect(wall.pinError).toBe("That's not the passcode.");
});

test("out with the child's own passcode, and the house has another: that one is asked for, not called wrong", async () => {
  house[0] = face('mum', {kids: {maxAge: 7}});
  await saveKidsLock({id: 'mum', maxAge: 7});
  mockApi.kidsStatus = jest.fn(async () => ({pinSet: true}));
  mockApi.kidsExit = jest.fn(async () => ({ok: true}));
  mockApi.unlock = jest.fn(async (_id: string, _pw: string, pin?: string) =>
    pin === '9999' ? {token: 't'} : Promise.reject(Object.assign(no(401, {pinRequired: true}), {message: pin ? "That's not the PIN." : 'The household PIN opens it.'})),
  );
  const type = async (pin: string) => {
    await act(async () => wall.setPin(pin));
    await act(async () => {
      await wall.submitPin();
      await new Promise<void>(r => setTimeout(() => r(), 5));
    });
  };
  await stand();
  await press('dad');
  await type('2468');
  expect([wall.pinFor?.mode, wall.pinError]).toEqual(['open', '']);
  await type('1111');
  expect(wall.pinError).toBe("That's not the PIN.");
  await type('9999');
  expect(chosen).toHaveBeenCalledWith('dad', 't', null, undefined);
});

describe('the page stood there while the house changed', () => {
  test('somebody new was let in: the TV wakes and they are there, and no network yet is no error', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    await stand();
    const wake = () => act(async () => listen.mock.calls.forEach(([, hears]) => hears('active')));
    mockApi.profiles.mockImplementationOnce(async () => Promise.reject(no(0)));
    await wake();
    expect([wall.ordered.length, wall.loadError]).toEqual([2, '']);
    house.push(face('zoe'));
    await wake();
    expect(wall.ordered.map(p => p.id)).toEqual(['dad', 'mum', 'zoe']);
  });

  test('the network comes later than the TV, or than this page: the faces are asked for until they are there', async () => {
    jest.useFakeTimers();
    const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
    const listen = jest.spyOn(AppState, 'addEventListener');
    const answers = mockApi.profiles.getMockImplementation();
    const silent = () => mockApi.profiles.mockImplementation(async () => Promise.reject(no(0)));
    silent();
    await stand();
    expect(wall.loadError).toBe("Can't reach Aurora. Check your connection and try again.");
    mockApi.profiles.mockImplementation(answers);
    await pass(3000);
    expect([wall.ordered.length, wall.loadError]).toEqual([2, '']);
    // standby, and somebody new
    house.push(face('zoe'));
    silent();
    await act(async () => listen.mock.calls.forEach(([, hears]) => hears('active')));
    await pass(4000);
    mockApi.profiles.mockImplementation(answers);
    await pass(3000);
    expect(wall.ordered.map(p => p.id)).toEqual(['dad', 'mum', 'zoe']);
    mockApi.profiles.mockClear();
    await pass(60000);
    expect(mockApi.profiles).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  test('somebody has a password since: it is asked for, and not called wrong', async () => {
    await stand();
    house[1].hasPassword = true;
    mockApi.unlock.mockImplementation(async () => Promise.reject(Object.assign(no(401), {message: 'wrong password'})));
    expect(await press('dad')).toBe('password');
    expect(wall.pwFor?.id).toBe('dad');
    expect([wall.pwError, wall.loadError]).toEqual(['', '']);
    expect(wall.profiles?.find(p => p.id === 'dad')?.hasPassword).toBe(true);
  });

  test('somebody has gone: it says so, and their face goes too', async () => {
    await stand();
    house.pop();
    mockApi.unlock.mockImplementation(async () => Promise.reject(Object.assign(no(404), {message: 'not found'})));
    await press('dad');
    expect(wall.loadError).toBe("dad isn't here any more.");
    expect(wall.ordered.map(p => p.id)).toEqual(['mum']);
  });
});

describe('what stood in the way has gone since the faces were read', () => {
  test('the admin unlocked them: the next press goes in', async () => {
    house[1].locked = true;
    await stand();
    await press('dad');
    expect(wall.loadError).toBe('dad is locked. Ask the admin.');
    house[1].locked = false;
    expect(await press('dad')).toBe('in');
    expect(wall.loadError).toBe('');
  });

  test('children mode was left on a phone: no passcode is asked for it here', async () => {
    house[0] = face('mum', {kids: {maxAge: 7}});
    await saveKidsLock({id: 'mum', maxAge: 7});
    mockApi.kidsStatus = jest.fn(async () => ({pinSet: true})); // (the account keeps its passcode for the next time)
    await stand();
    expect(await press('dad')).toBe('pin');
    await act(async () => wall.setPinFor(null));
    house[0] = face('mum');
    expect(await press('dad')).toBe('in');
    expect(await loadKidsLock()).toBeNull();
  });

  test('nobody can say: the faces as they were read decide, and a passcode is asked for', async () => {
    house = [face('mum', {kids: {maxAge: 7}}), face('dad'), face('dan', {locked: true})];
    await saveKidsLock({id: 'mum', maxAge: 7});
    mockApi.kidsStatus = jest.fn(async () => Promise.reject(no(0)));
    await stand();
    mockApi.profiles.mockImplementation(async () => Promise.reject(no(0)));
    await press('dan');
    expect(wall.loadError).toBe('dan is locked. Ask the admin.');
    expect(await press('dad')).toBe('pin');
    expect(await loadKidsLock()).toEqual({id: 'mum', maxAge: 7});
  });
});

describe('a TV that is signed in', () => {
  beforeEach(() => {
    setSession('s');
    house[0].hasPassword = house[1].hasPassword = true;
    mockApi.me = jest.fn(async () => ({user: {profileId: 'mum'}}));
    mockApi.profileTokenFromSession = jest.fn(async () => ({profileId: 'mum', token: 't'}));
  });

  test('whose it is was asked with the faces: a press waits for one answer, or for none', async () => {
    await stand();
    mockApi.me.mockClear();
    expect(await press('dad')).toBe('password');
    expect(mockApi.profileTokenFromSession).not.toHaveBeenCalled();
    expect(await press('mum')).toBe('in');
    expect(mockApi.me).not.toHaveBeenCalled();
    expect(chosen).toHaveBeenCalledWith('mum', 't', null, undefined);
  });

  test('there was no answer then: the press asks', async () => {
    mockApi.me.mockImplementationOnce(async () => Promise.reject(no(0)));
    await stand();
    expect(await press('mum')).toBe('in');
  });

  test('the server starts again just then: it says so, and does not ask for the password as if they were signed out', async () => {
    await stand();
    mockApi.profileTokenFromSession.mockImplementationOnce(async () => Promise.reject(no(502)));
    expect(await press('mum')).toBe('error');
    expect([wall.pwFor, wall.loadError]).toEqual([null, "Can't reach Aurora. Check your connection and try again."]);
    expect(await press('mum')).toBe('in');
    // (a sign-in that has ended is another thing)
    mockApi.profileTokenFromSession.mockImplementationOnce(async () => Promise.reject(no(401)));
    expect(await press('mum')).toBe('password');
  });

  test('a new password has become due since: its page, not the old password', async () => {
    await stand();
    mockApi.profileTokenFromSession.mockImplementation(async () => Promise.reject(no(401, {passwordResetRequired: true})));
    expect(await press('mum')).toBe('in');
    expect(chosen).toHaveBeenCalledWith('mum', null, null, {mustReset: true, typed: null});
  });
});

test("their Home starts with this TV's copy of it, or is on its way before its page is made", async () => {
  setBaseUrl('https://here');
  const text = '{"rows":[],"hero":[]}';
  await saveSnapshot({v: 1, at: Date.now(), server: 'https://here', profileId: 'dad', audience: 'all', chars: text.length, text});
  chosen.mockImplementation(clearProfileCaches); // (AppRoot: nothing of whoever was here before)
  await stand();
  await press('dad');
  expect(primedSnapshot('dad')?.rec?.text).toBe(text);
  expect(mockApi.home).not.toHaveBeenCalled();
  await press('mum');
  expect(mockApi.home).toHaveBeenCalledWith('mum');
  // a copy from before children mode is not for the child
  house[1].kids = {maxAge: 7};
  await act(async () => wall.retry());
  await press('dad');
  expect(mockApi.home).toHaveBeenLastCalledWith('dad');
});
