// What a signed-in session tells the server by itself (src/SessionWiring.tsx).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  NativeModules: {AuroraAv: {getCapabilities: async () => ({passthrough: ['ac3'], hdr: ['hdr10']}), watchOutputs: () => {}}},
}));
function mockQuiet() {
  return new Proxy({}, {get: () => () => () => {}});
}
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'me'})}));
jest.mock('../../src/homeScreen', () => mockQuiet());
jest.mock('../../src/householdLive', () => mockQuiet());
jest.mock('../../src/navSection', () => ({patchMe: () => {}, useMe: () => null}));
jest.mock('../../src/partyInvite', () => mockQuiet());
jest.mock('../../src/personSync', () => mockQuiet());
jest.mock('../../src/prefetch', () => mockQuiet());
jest.mock('../../src/remote/target', () => mockQuiet());
jest.mock('../../src/rootNav', () => mockQuiet());
jest.mock('../../src/storage', () => ({loadPrefs: () => new Promise(() => {})}));
jest.mock('../../src/usage', () => mockQuiet());
const mockOpens = new Set<() => void>();
jest.mock('../../src/realtime', () => ({
  connect: () => {},
  disconnect: () => {},
  setIdentity: () => {},
  onMessage: () => () => {},
  onSocketOpen: (fn: () => void) => {
    mockOpens.add(fn);
    return () => mockOpens.delete(fn);
  },
}));
const mockServer = {away: true, heard: 0};
jest.mock('../../src/api', () => ({
  getBaseUrl: () => 'http://srv',
  api: {
    postCaps: async () => {
      if (mockServer.away) throw new Error('Cannot reach server');
      mockServer.heard++;
      return {id: '0123456789abcdef'};
    },
  },
}));

import {currentCapsId} from '../../src/av';
import SessionWiring from '../../src/SessionWiring';

const opened = () => act(async () => mockOpens.forEach(fn => fn()));

test('what this box plays reaches a server that was away when it was told, as soon as it is back; and is told once', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<SessionWiring />);
  });
  expect(currentCapsId()).toBeNull();
  mockServer.away = false;
  await opened();
  expect(currentCapsId()).toBe('0123456789abcdef');
  await opened();
  expect(mockServer.heard).toBe(1);
  await act(async () => tree.unmount());
  expect(mockOpens.size).toBe(0);
});
