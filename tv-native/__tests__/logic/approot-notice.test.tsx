// Why somebody has to start over is said where they are then (src/AppRoot.tsx): on the wall or the sign-in page.
// Once they are in again it is over, however they got in.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockHeard = new Map<string, (d: object) => void>();
let mockDead = false;
jest.mock('../../src/realtime', () => ({disconnect: () => {}, onMessage: (type: string, fn: (d: object) => void) => (mockHeard.set(type, fn), () => {})}));
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: async () => 'https://here',
    getAuthMode: () => 'open',
    saidBy: () => null,
    api: {
      ...real.api,
      state: async () => {
        if (mockDead) throw new real.ApiError(401, 'locked');
        return {};
      },
      profiles: async () => [{id: 'p1', name: 'A'}, {id: 'p2', name: 'B'}],
    },
  };
});

import AppRoot, {RootUi} from '../../src/AppRoot';
import {useApp} from '../../src/AppContext';

const store: Map<string, string> = jest.requireMock('@react-native-async-storage/async-storage').__store;
let shown = '';
let leave: () => void;
const page = (name: string) => () => ((shown = name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'), Offline: page('offline'), Banned: page('banned'), SignIn: page('login'), NewPassword: page('reset'),
  Gate: ({notice}: {notice: string}) => ((shown = `gate: ${notice}`), null),
  Main: () => ((leave = useApp().switchProfile), (shown = 'home'), null),
} as unknown as RootUi;
const pass = (ms = 30) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));

test('signed out by the admin and straight in again: the next Switch profile does not say so', async () => {
  store.set('aurora.serverUrl', 'https://here').set('aurora.profileId', 'p1').set('aurora.token', 't');
  await act(async () => void TestRenderer.create(<AppRoot ui={ui} />));
  await pass();
  expect(shown).toBe('home');
  await act(async () => mockHeard.get('kicked')!({reason: 'Signed out by the admin'}));
  await pass();
  expect(shown).toBe('home'); // (nothing this TV holds was taken away)
  await act(async () => leave());
  await pass(80);
  expect(shown).toBe('gate: ');

  // (and where it is meant to be read, it is)
  store.set('aurora.profileId', 'p1').set('aurora.token', 't');
  await act(async () => mockHeard.get('kicked')!({reason: 'Signed out by the admin'}));
  await pass();
  expect(shown).toBe('home');
  mockDead = true;
  await act(async () => mockHeard.get('kicked')!({reason: 'Signed out by the admin'}));
  await pass();
  expect(shown).toBe('gate: Signed out by the admin');
});
