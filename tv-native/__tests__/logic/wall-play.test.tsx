// "Play on TV" to a TV that asks who is watching: the page itself (ProfileGate), the rules under it and the
// line to the server, as a phone and the remote in the hand drive them.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  return (p: object) => jest.requireActual('react').createElement(name, p);
}
type MockList = {data: {id: string}[]; renderItem: (o: {item: unknown; index: number}) => React.ReactElement; ListHeaderComponent?: React.ReactNode};
jest.mock('react-native', () => {
  const RN = jest.requireActual('./rn-stub.js');
  const R = jest.requireActual('react');
  const FlatList = (p: MockList) => [R.createElement(R.Fragment, {key: 'head'}, p.ListHeaderComponent), ...p.data.map((item, index) => R.cloneElement(p.renderItem({item, index}), {key: item.id}))];
  return {...RN, FlatList, Animated: {...RN.Animated, FlatList, event: () => undefined}};
});
jest.mock('../../src/screens/door', () => ({useBack: () => {}, Door: ({children}: {children: React.ReactNode}) => children, Ask: mockHost('Ask')}));
jest.mock('../../src/screens/Reset', () => ({ResetScreen: () => null}));
jest.mock('../../src/screens/SignIn', () => ({PhoneCode: () => null, useFinish: () => ({finish: () => {}, done: {current: false}})}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Face', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Focusable', () => ({__esModule: true, default: mockHost('Focusable')}));
jest.mock('../../src/components/States', () => ({ErrorState: mockHost('ErrorState')}));
jest.mock('../../src/components/Skeleton', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/remote/open', () => ({bringAuroraForward: async () => 'already'}));
const mockSent: Record<string, unknown>[] = [];
jest.mock('../../src/realtime', () => {
  const hears: Record<string, (d: object) => void> = {};
  return {
    hears,
    connect: () => {},
    disconnect: () => {},
    isOpen: () => true,
    send: (d: Record<string, unknown>) => !!mockSent.push(d),
    onSocketOpen: () => () => {},
    onMessage: (type: string, fn: (d: object) => void) => ((hears[type] = fn), () => {}),
  };
});
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  api: new Proxy({}, {get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a)}),
}));

import {clearPendingPlay, takePendingPlay} from '../../src/remote/handoff';
import {MSG} from '../../src/remote/protocol';
import ProfileGate from '../../src/screens/ProfileGate';

let tree: TestRenderer.ReactTestRenderer;
const chosen = jest.fn();
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
let ref = 0;
const play = (title: string, profileId = 'ann') =>
  act(async () =>
    jest.requireMock('../../src/realtime').hears.remote_command({
      type: 'remote_command', ref: `r${++ref}`, cmd: 'play_item', args: {item: {id: title, title}, position: 60}, from: {label: 'iPhone', profileName: 'Ann', profileId},
    }),
  );
const answers = () => mockSent.filter(m => m.type === 'remote_ack').map(m => m.status || m.message);
const asked = () => tree.root.findByType('Ask' as never).props;

beforeEach(async () => {
  jest.useFakeTimers();
  mockSent.length = 0;
  chosen.mockClear();
  clearPendingPlay();
  mockApi.profiles = jest.fn(async () => [{id: 'ann', name: 'Ann'}, {id: 'bob', name: 'Bob', hasPassword: true}]);
  mockApi.home = jest.fn(async () => ({}));
  mockApi.unlock = jest.fn(() => new Promise(r => setTimeout(() => r({token: 't'}), 400)));
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});
const show = () => act(async () => void (tree = TestRenderer.create(<ProfileGate onChosen={chosen} />)));

test('another title a moment after the first, while the door opens: the later one plays, and nobody is told it failed', async () => {
  await show();
  await play('Arrival');
  await pass(100);
  await play('Dune');
  await pass(1000);
  expect(answers()).toEqual(['playing', 'playing']);
  expect(chosen).toHaveBeenCalledTimes(1);
  expect(takePendingPlay('ann')?.item.title).toBe('Dune');
});

test('"Enter your password to play Arrival" stands for as long as it takes: whoever answers it gets Arrival', async () => {
  await show();
  await play('Arrival', 'bob');
  await pass(5 * 60000); // (to the television, and letter by letter)
  expect(answers()).toEqual(['needs-password']);
  expect(asked().title).toBe('Enter your password to play Arrival');
  await act(async () => void asked().onGo('secret'));
  await pass(1000);
  expect(chosen).toHaveBeenCalledWith('bob', 't', null, undefined);
  expect(takePendingPlay('bob')?.item.title).toBe('Arrival');
});

test('a TV that came on before the server: a title from a phone asks for the faces again', async () => {
  const faces = mockApi.profiles.getMockImplementation()!;
  mockApi.profiles.mockImplementation(async () => Promise.reject(new Error('down')));
  await show();
  expect(tree.root.findAllByType('ErrorState' as never)).toHaveLength(1);
  await play('Arrival');
  await pass(3500);
  expect(answers()).toEqual([MSG.wallFailed]); // (not "That profile isn't on this TV")
  mockApi.profiles.mockImplementation(faces);
  await play('Arrival');
  await pass(1000);
  expect(answers()[1]).toBe('playing');
  expect(takePendingPlay('ann')?.item.title).toBe('Arrival');
});
