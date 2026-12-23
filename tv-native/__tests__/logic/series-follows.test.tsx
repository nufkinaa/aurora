// "Watch in order" left open on the TV (src/screens/Franchise.tsx) while its next film is watched on another
// device: the one button plays the film after it, not that one a second time.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockWatched = new Set<string>();
const mockLive = {on: true};
let mockReads = 0;
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  FlatList: (p: {ListHeaderComponent: unknown}) => p.ListHeaderComponent,
}));
jest.mock('../../src/api', () => ({
  api: {
    franchise: async () => (mockReads++, {
      name: 'Iron Man',
      orders: [],
      entries: [1, 2, 3].map(n => ({type: 'movie', imdbId: `tt000${n}`, title: `Iron Man ${n}`, position: n, state: mockWatched.has(`Iron Man ${n}`) ? 'watched' : 'none', onServer: {id: `m${n}`, type: 'movie'}})),
    }),
  },
}));
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: 'Btn'}));
jest.mock('../../src/components/Card', () => ({__esModule: true, CARD_W: 104, default: () => null}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Page', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/States', () => ({ErrorState: () => null}));
jest.mock('../../src/components/Words', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}, useIsLive: () => mockLive.on}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import {householdChanged} from '../../src/householdLive';
import Franchise from '../../src/screens/Franchise';

test('the button follows what was watched on another device', async () => {
  const page = () => <Franchise navigation={{push: () => {}} as never} route={{params: {id: 'im'}} as never} />;
  let r!: TestRenderer.ReactTestRenderer;
  mockWatched.add('Iron Man 1');
  await act(async () => void (r = TestRenderer.create(page())));
  const label = () => r.root.findByType('Btn' as never).props.label;
  expect(label()).toBe('Play Iron Man 2');

  mockWatched.add('Iron Man 2'); // in bed, on the phone
  await act(async () => householdChanged());
  expect(label()).toBe('Play Iron Man 3');

  // under a film nothing is read
  mockLive.on = false;
  await act(async () => r.update(page()));
  const reads = mockReads;
  await act(async () => householdChanged());
  expect(mockReads).toBe(reads);
  await act(async () => r.unmount());
});
