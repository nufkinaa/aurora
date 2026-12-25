// Aurora opened with no server in reach (src/phone/offline/OfflineHome.tsx): with nothing saved it says so at
// once; a poster opens the title's page; while a saved film plays it holds the app where it is, whatever the
// server does.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type C = {id: string};
const mockCopies = {current: [] as C[]};
jest.mock('../../src/storage', () => ({loadSession: async () => ({profileId: 'p1'})}));
jest.mock('../../src/phone/offline/store', () => ({useOfflineOf: () => mockCopies.current, UNDO_MS: 6000, onCopies: () => () => {}}));
jest.mock('../../src/phone/offline/pages', () => ({}));
jest.mock('../../src/phone/offline/hereRules', () => ({hereOf: (c: object[]) => c, cardOf: (c: C) => ({id: c.id, title: c.id}), titleIdOf: (c: C) => c.id}));
jest.mock('../../src/phone/offline/Here', () => ({useFree: () => 0, hereGroup: () => ({}), menuHere: () => {}, watchedOf: () => []}));
jest.mock('../../src/phone/offline/reach', () => ({useWhy: () => 'line', stillPlays: (why: string) => why}));
jest.mock('../../src/phone/title/here', () => ({useHere: ({copies, play}: {copies: C[]; play: (c: C) => void}) => (copies.length ? {act: () => play(copies[0])} : null)}));
jest.mock('../../src/phone/title/Body', () => 'page');
jest.mock('../../src/phone/screens/OfflinePlayer', () => ({OfflinePlayerView: 'film'}));
jest.mock('../../src/phone/native', () => ({phoneNative: {setOrientation: () => {}}}));
jest.mock('../../src/phone/Overlays', () => 'overlays');
jest.mock('../../src/phone/ui/Grid', () => 'grid');
jest.mock('../../src/phone/ui/Head', () => 'head');
jest.mock('../../src/phone/ui/Note', () => ({Trouble: 'trouble'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

import OfflineHome from '../../src/phone/offline/OfflineHome';
import {standing} from '../../src/phone/offline/standing';

const back: (() => boolean)[] = []; // (the last to listen is asked first)
require('react-native').BackHandler = {addEventListener: (_: string, f: () => boolean) => (back.push(f), {remove: () => void back.splice(back.indexOf(f), 1)})};
const show = async (busy: {current: boolean}) => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<OfflineHome onRetry={() => {}} busy={busy} fallback="out of reach" />)));
  const has = (name: string) => r.root.findAllByType(name as never).length > 0;
  const its = (name: string) => r.root.findByType(name as never).props;
  return {r, has, its};
};

test('nothing saved: it says so at once', async () => {
  expect((await show({current: false})).r.toJSON()).toBe('out of reach');
});

test("a poster opens the title's page, Play plays over it, and nothing takes the place of the film; Back goes back one by one", async () => {
  mockCopies.current = [{id: 'f1'}];
  const busy = {current: false};
  const {has, its} = await show(busy);
  await act(async () => its('grid').onPress({id: 'f1'}));
  expect([has('page'), has('film'), busy.current]).toEqual([true, false, false]);
  expect(standing('p1')).toEqual({id: 'f1', title: 'f1'}); // (the server may come back now: the app goes on with this page)
  expect(standing('p2')).toBeNull();
  await act(async () => its('page').act());
  expect([its('film').id, busy.current]).toEqual(['f1', true]);
  await act(async () => void back.at(-1)!());
  expect([has('page'), has('film'), busy.current]).toEqual([true, false, false]);
  await act(async () => void back.at(-1)!());
  expect([has('page'), standing('p1'), back.length]).toEqual([false, null, 0]);
});

test('the page goes with its last copy', async () => {
  mockCopies.current = [{id: 'f1'}, {id: 'f2'}];
  const {r, has, its} = await show({current: false});
  await act(async () => its('grid').onPress({id: 'f1'}));
  mockCopies.current = [{id: 'f2'}];
  await act(async () => r.update(<OfflineHome onRetry={() => {}} busy={{current: false}} fallback="out of reach" />));
  expect([has('page'), has('grid')]).toEqual([false, true]);
});
