// Which screen is open, as the navigator tells the stats and a problem report: once for each visit.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockAt: {key: string; name: string; params?: object} = {key: 'Home-1', name: 'Home'};
let mockChanged: () => void = () => {};
const mockTold: string[] = [];
jest.mock('react-native', () => jest.requireActual('./rn-stub.js'));
jest.mock('@react-navigation/native', () => ({
  DefaultTheme: {colors: {}},
  NavigationContainer: (p: {onStateChange: () => void}) => ((mockChanged = p.onStateChange), null),
}));
jest.mock('@react-navigation/native-stack', () => ({createNativeStackNavigator: () => ({Navigator: () => null, Screen: () => null})}));
jest.mock('../../src/screens/Home', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Night', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Overlays', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/pageAhead', () => ({dropPageAhead: () => {}}));
jest.mock('../../src/navLock', () => ({}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => true, getCurrentRoute: () => mockAt}}));
jest.mock('../../src/routeTiming', () => ({routeStarted: () => {}}));
jest.mock('../../src/perfTier', () => ({frameScreen: () => {}}));
jest.mock('../../src/focus', () => ({focusJustMoved: () => false}));
jest.mock('../../src/voiceKey', () => ({wireVoiceKey: () => {}}));
jest.mock('../../src/trail', () => ({trailScreen: (_: string, r: {name: string}) => mockTold.push(r.name)}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useFirstStop', () => ({useFirstStop: () => false}));

import AppNavigator from '../../src/navigation';

test('Search opened with the microphone key is one step: it drops the word that made it listen', () => {
  jest.useFakeTimers();
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => void (tree = TestRenderer.create(<AppNavigator />)));
  const go = (r: typeof mockAt) => ((mockAt = r), act(() => mockChanged()));
  go({key: 'Search-1', name: 'Search', params: {voice: true}});
  go({key: 'Search-1', name: 'Search', params: {voice: undefined}});
  go({key: 'Home-1', name: 'Home'});
  go({key: 'Search-2', name: 'Search'});
  expect(mockTold).toEqual(['Search', 'Home', 'Search']);
  act(() => tree.unmount());
  jest.useRealTimers();
});
