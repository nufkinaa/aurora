// The page that waits for the server (src/AppRoot.tsx): it looks by itself and walks in, but never over a
// film saved on this phone, also when that film was opened while the server was already answering.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockUp = false;
let mockAnswer: (v: object) => void = () => {};
jest.mock('../../src/api', () => {
  const real = jest.requireActual('../../src/api');
  return {
    ...real,
    resolveServer: async () => (mockUp ? 'http://here' : null),
    getAuthMode: () => 'open',
    api: {...real.api, state: () => new Promise(r => (mockAnswer = r)), profiles: async () => []},
  };
});
jest.mock('../../src/storage', () => ({
  ...jest.requireActual('../../src/storage'),
  loadSession: async () => ({serverUrl: 'http://here', profileId: 'p1', token: 't', session: null}),
  saveServerUrl: async () => {},
  loadMustReset: async () => null,
}));

import AppRoot, {RootUi} from '../../src/AppRoot';

const seen: string[] = [];
let busy!: {current: boolean};
const page = (name: string) => () => (seen.push(name), null);
const ui = {
  Frame: ({children}: {children?: React.ReactNode}) => <>{children}</>,
  Loading: page('loading'),
  Offline: (p: {busy: {current: boolean}}) => ((busy = p.busy), seen.push('offline'), null),
  Banned: page('banned'),
  Gate: page('gate'),
  SignIn: page('login'),
  NewPassword: page('reset'),
  Main: page('home'),
} as unknown as RootUi;
const now = () => seen[seen.length - 1];
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

test('it walks in by itself, and waits for the end of a film that was opened meanwhile', async () => {
  jest.useFakeTimers();
  await act(async () => void TestRenderer.create(<AppRoot ui={ui} />));
  await pass(50);
  expect(now()).toBe('offline');
  seen.length = 0;

  // the server is back; its answer about the profile is still on its way when a saved film is opened
  mockUp = true;
  await pass(9500);
  expect(seen).not.toContain('loading'); // (the page stands still while it is looked for)
  busy.current = true;
  await act(async () => mockAnswer({}));
  await pass(50);
  expect(seen).not.toContain('home');
  await pass(30000);
  expect(seen).not.toContain('home');

  // the film is over
  busy.current = false;
  await pass(9500);
  await act(async () => mockAnswer({}));
  await pass(50);
  expect(now()).toBe('home');
  expect(seen).not.toContain('gate');
  jest.useRealTimers();
});
