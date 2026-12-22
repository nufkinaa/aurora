// Aurora opened with no server in reach (src/phone/offline/OfflineHome.tsx): there is something to read at
// once, and it goes on by itself when the server answers, never over a sheet.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockThere = {current: null as string | null};
const mockSheet = {current: false};
jest.mock('../../src/api', () => ({resolveServer: async () => mockThere.current}));
jest.mock('../../src/overlay', () => ({overlayOpen: () => mockSheet.current}));
jest.mock('../../src/storage', () => ({loadSession: async () => ({profileId: 'p1'})}));
jest.mock('../../src/phone/offline/store', () => ({useOfflineOf: () => mockNone, UNDO_MS: 6000}));
jest.mock('../../src/phone/offline/Here', () => ({useFree: () => 0, hereGroup: () => ({}), menuHere: () => {}, openHere: () => {}, watchedOf: () => []}));
jest.mock('../../src/phone/native', () => ({phoneNative: {setOrientation: () => {}}}));
jest.mock('../../src/phone/Overlays', () => 'overlays');
jest.mock('../../src/phone/ui/Grid', () => 'grid');
jest.mock('../../src/phone/ui/Head', () => 'head');
jest.mock('../../src/phone/ui/Note', () => ({Trouble: 'trouble'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
const mockNone: never[] = [];

import OfflineHome from '../../src/phone/offline/OfflineHome';

test('it says so at once, asks again by itself, and waits for a sheet to be closed', async () => {
  jest.useFakeTimers();
  const retry = jest.fn();
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<OfflineHome onRetry={retry} fallback="out of reach" />)));
  expect(r.toJSON()).toBe('out of reach');
  const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
  await pass(30000);
  expect(retry).not.toHaveBeenCalled();
  mockThere.current = 'http://server';
  mockSheet.current = true;
  await pass(20000);
  expect(retry).not.toHaveBeenCalled();
  mockSheet.current = false;
  await pass(10000);
  expect(retry).toHaveBeenCalledTimes(1);
  await act(async () => r.unmount());
  jest.useRealTimers();
});
