// The TV's door on a slow line: this TV's code is made once, not again for every little thing the page hears.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return (p: object) => R.createElement(name, p);
}
jest.mock('react-native-svg', () => ({__esModule: true, default: () => null, Path: () => null}));
jest.mock('../../src/screens/door', () => ({
  useBack: () => {},
  Door: ({children}: {children: React.ReactNode}) => children,
  ...Object.fromEntries(['Ask', 'Tell', 'CodePage'].map(n => [n, mockHost(n)])),
}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: mockHost('Btn')}));
jest.mock('../../src/components/Line', () => ({__esModule: true, default: mockHost('Line')}));
const mockHears = new Set<() => void>();
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, fn: () => void) => {
    if (type === 'welcome') mockHears.add(fn);
    return () => mockHears.delete(fn);
  },
}));
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  getBaseUrl: () => 'http://here',
  api: new Proxy({}, {get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a)}),
}));

import SignIn from '../../src/screens/SignIn';

let tree: TestRenderer.ReactTestRenderer;
const show = (el: React.ReactElement) => act(async () => void (tree = TestRenderer.create(el)));
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const labels = (type: string) => tree.root.findAll(n => (n.type as unknown) === type).map(n => n.props.label);

beforeEach(() => {
  jest.useFakeTimers();
  mockHears.clear();
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  let n = 0;
  mockApi.serverInfo = jest.fn(async () => ({adminName: 'Elia', googleDevice: true}));
  mockApi.deviceStart = jest.fn(async () => ({code: `C${++n}`, secret: 's', expiresIn: 300, linkPath: `/link?code=C${n}`}));
  mockApi.devicePoll = jest.fn(async () => ({pending: true}));
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

const code = () => tree.root.findByType('CodePage' as never).props.code;

test('sign-in: the name of the admin comes in, and the code on the screen stays the one it is', async () => {
  let say = (_: object) => {};
  mockApi.serverInfo = jest.fn(() => new Promise(r => (say = r)));
  await show(<SignIn onSignedIn={() => {}} />);
  await pass(100);
  expect(code()).toBe('C1');
  await act(async () => say({adminName: 'Elia', googleDevice: true}));
  expect(labels('Btn')).toContain('Continue with Google');
  expect(code()).toBe('C1');
  // (the app around it is drawn anew: the same)
  await act(async () => tree.update(<SignIn onSignedIn={() => {}} />));
  expect(code()).toBe('C1');
  expect(mockApi.deviceStart).toHaveBeenCalledTimes(1);
});

test('sign-in: the one it was last drawn with is who hears of it', async () => {
  const before = jest.fn();
  const now = jest.fn();
  await show(<SignIn onSignedIn={before} />);
  await act(async () => tree.update(<SignIn onSignedIn={now} />));
  mockApi.devicePoll.mockImplementation(async () => ({profile: {id: 'p1'}, profileToken: 't', session: 's'}));
  await pass(4000);
  expect(before).not.toHaveBeenCalled();
  expect(now).toHaveBeenCalledTimes(1);
});
