// Aurora opened with no server in reach (src/phone/offline/OfflineHome.tsx): with nothing saved it says so at
// once; while a saved film plays it holds the app where it is, whatever the server does.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockCopies = {current: [] as object[]};
jest.mock('../../src/storage', () => ({loadSession: async () => ({profileId: 'p1'})}));
jest.mock('../../src/phone/offline/store', () => ({useOfflineOf: () => mockCopies.current, UNDO_MS: 6000}));
jest.mock('../../src/phone/offline/hereRules', () => ({hereOf: (c: object[]) => c}));
jest.mock('../../src/phone/offline/Here', () => ({useFree: () => 0, hereGroup: () => ({}), menuHere: () => {}, openHere: (i: object, play: (c: object) => void) => play(i), watchedOf: () => []}));
jest.mock('../../src/phone/screens/OfflinePlayer', () => ({OfflinePlayerView: 'film'}));
jest.mock('../../src/phone/native', () => ({phoneNative: {setOrientation: () => {}}}));
jest.mock('../../src/phone/Overlays', () => 'overlays');
jest.mock('../../src/phone/ui/Grid', () => 'grid');
jest.mock('../../src/phone/ui/Head', () => 'head');
jest.mock('../../src/phone/ui/Note', () => ({Trouble: 'trouble'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

import OfflineHome from '../../src/phone/offline/OfflineHome';

require('react-native').BackHandler = {addEventListener: () => ({remove: () => {}})};
const show = async (busy: {current: boolean}) => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<OfflineHome onRetry={() => {}} busy={busy} fallback="out of reach" />)));
  return r;
};

test('nothing saved: it says so at once', async () => {
  expect((await show({current: false})).toJSON()).toBe('out of reach');
});

test('nothing takes the place of a saved film that is playing', async () => {
  mockCopies.current = [{id: 'f1'}];
  const busy = {current: false};
  const r = await show(busy);
  expect(busy.current).toBe(false);
  await act(async () => r.root.findByType('grid' as never).props.onPress({id: 'f1'}));
  expect(busy.current).toBe(true);
  await act(async () => r.root.findByType('film' as never).props.onBack());
  expect(busy.current).toBe(false);
});
