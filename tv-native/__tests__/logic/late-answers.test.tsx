// The app's own panels (src/components/Overlays.tsx) and the server's answer: one that comes after Back
// leaves the panel that is up by then, and starts no film; none at all is said as what it is.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  BackHandler: {addEventListener: () => ({remove: () => {}})},
  Linking: {openURL: async () => {}},
}));
jest.mock('../../src/components/Focusable', () => ({__esModule: true, default: 'Focusable'}));
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Field', () => ({__esModule: true, default: 'Field'}));
jest.mock('../../src/components/Trailer', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/TitleMenu', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/WrongSheet', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/RecommendSheet', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/UpdateSheet', () => ({UpdateSheet: () => null, UpdateReadySheet: () => null}));
jest.mock('../../src/clientContext', () => ({reportContext: () => ({}), reportPeek: () => ''}));
jest.mock('../../src/focus', () => ({useKeyTrap: () => {}, focusedBox: () => false, useFocusFallback: () => {}}));
jest.mock('../../src/trailers', () => ({prepareTrailer: async () => null}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/realtime', () => ({isOpen: () => true, onMessage: () => () => {}, onSocketOpen: () => () => {}, send: () => {}}));
const mockWent: unknown[][] = [];
jest.mock('../../src/rootNav', () => ({rootNav: () => ({profileName: 'Dana'}), pushScreen: (...a: unknown[]) => mockWent.push(a)}));
const mockSaid: string[] = [];
jest.mock('../../src/toast', () => ({showToast: (t: string) => mockSaid.push(t), useToasts: () => []}));

import {api} from '../../src/api';
import Overlays from '../../src/components/Overlays';
import {closeOverlay, openActions, openJoinParty, openReport, overlayOpen} from '../../src/overlay';

let tree: TestRenderer.ReactTestRenderer;
let answer: (v: unknown) => void;
const wait = () => new Promise(done => (answer = done));
const hosts = (type: string) => tree.root.findAll(n => (n.type as unknown) === type);
const press = (label: string) => act(async () => void hosts('Focusable').find(n => n.props.accessibilityLabel === label)!.props.onPress());
const another = () => act(() => openActions({title: 'Another question', items: [{label: 'All right', onPress: () => {}}]}));
const later = (fn: () => void) => act(async () => fn());
beforeEach(() => {
  mockWent.length = 0;
  mockSaid.length = 0;
  act(() => void (tree = TestRenderer.create(<Overlays />)));
});
afterEach(() =>
  act(() => {
    closeOverlay();
    tree.unmount();
  }),
);
const typeCode = async () => {
  act(() => openJoinParty());
  act(() => hosts('Field')[0].props.onChangeText('ABCD'));
  await press('Join');
};
const words = () => hosts('Text').map(n => n.children.join(''));
const party = {code: 'ABCD', item: {id: 'f1', type: 'movie', title: 'The Film'}};

describe('watch together', () => {
  beforeEach(() => void Object.assign(api, {party: wait}));
  test('a code that is right opens the film', async () => {
    await typeCode();
    await later(() => answer(party));
    expect(mockWent).toEqual([['Player', {id: 'f1', title: 'The Film', party: 'ABCD'}]]);
    expect(overlayOpen()).toBe(false);
  });
  test('Back while it asks: no film starts, and what is open since stays open', async () => {
    await typeCode();
    act(() => closeOverlay());
    another();
    await later(() => answer(party));
    expect(mockWent).toEqual([]);
    expect(overlayOpen()).toBe(true);
  });
  test('a server that is away is not a code that is wrong', async () => {
    Object.assign(api, {party: async () => Promise.reject(Object.assign(new Error('Cannot reach server'), {status: 0}))});
    await typeCode();
    expect(words()).toContain("Can't reach Aurora. Check your connection, or give it a moment.");
    act(() => closeOverlay());
    // (nufurora.com while it starts again: what stands before it answers)
    Object.assign(api, {party: async () => Promise.reject(Object.assign(new Error('502 /api/party/ABCD'), {status: 502}))});
    await typeCode();
    expect(words()).toContain("Can't reach Aurora. Check your connection, or give it a moment.");
    act(() => closeOverlay());
    Object.assign(api, {party: async () => Promise.reject(Object.assign(new Error('no party with that code'), {status: 404}))});
    await typeCode();
    expect(words()).toContain('Nobody is watching with that code.');
  });
});

test('a report that does not arrive after Back says so too', async () => {
  Object.assign(api, {report: async () => Promise.reject(new Error('Cannot reach server'))});
  act(() => openReport());
  await press("It won't play");
  expect(words()).toContain('Cannot reach server');
  expect(mockSaid).toEqual([]);
  let lost!: () => void;
  Object.assign(api, {report: () => new Promise((_, fail) => (lost = () => fail(new Error('Cannot reach server'))))});
  await press("It won't play");
  act(() => closeOverlay());
  await later(() => lost());
  expect(mockSaid).toEqual(['Cannot reach server']);
});

test('OK twice sends one report, and one more after it failed', async () => {
  const report = jest.fn(async (): Promise<unknown> => ({}));
  Object.assign(api, {report});
  act(() => openReport());
  const line = hosts('Focusable').find(n => n.props.accessibilityLabel === "It won't play")!.props;
  report.mockRejectedValueOnce(new Error('Cannot reach server'));
  await act(async () => void (line.onPress(), line.onPress()));
  expect(report).toHaveBeenCalledTimes(1);
  await press("It won't play");
  expect(report).toHaveBeenCalledTimes(2);
  expect(mockSaid).toEqual(['Sent. Thank you.']);
});

test('a report that arrives after Back says so, and closes nothing', async () => {
  Object.assign(api, {report: wait});
  act(() => openReport());
  await press("It won't play");
  act(() => closeOverlay());
  another();
  await later(() => answer({}));
  expect(mockSaid).toEqual(['Sent. Thank you.']);
  expect(overlayOpen()).toBe(true);
});
