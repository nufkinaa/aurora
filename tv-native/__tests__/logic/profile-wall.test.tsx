// "Who's watching?" (src/profileWall.ts, the TV's and the phone's): what a press on a face comes to.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockApi: Record<string, jest.Mock> = {};
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  api: new Proxy({}, {get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a)}),
}));

import {ApiError, Profile, setSession} from '../../src/api';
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
