// The other screens' code is read while nobody waits for the app (src/navigation.tsx, warmScreens): not
// while a film is on, and not in the first moments of a page that was just opened.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockRead: string[] = [];
const mockOn = {route: 'Home', nav: 0};
const mockScreen = (name: string) => (mockRead.push(name), {__esModule: true, default: () => null});
jest.mock('../../src/screens/Detail', () => mockScreen('Detail'));
jest.mock('../../src/playback/Player', () => mockScreen('Player'));
jest.mock('../../src/screens/Browse', () => mockScreen('Browse'));
jest.mock('../../src/screens/Search', () => mockScreen('Search'));
jest.mock('../../src/screens/MyList', () => mockScreen('MyList'));
jest.mock('../../src/screens/Settings', () => mockScreen('Settings'));
jest.mock('../../src/screens/Watched', () => mockScreen('Watched'));
jest.mock('../../src/screens/YourFace', () => mockScreen('YourFace'));
jest.mock('../../src/screens/Downloads', () => mockScreen('Downloads'));
jest.mock('../../src/screens/Pick', () => mockScreen('Pick'));
jest.mock('../../src/screens/WhatsNew', () => mockScreen('WhatsNew'));
jest.mock('../../src/screens/Taste', () => mockScreen('Taste'));
jest.mock('../../src/screens/Wrapped', () => mockScreen('Wrapped'));
jest.mock('../../src/screens/Household', () => mockScreen('Household'));
jest.mock('../../src/screens/GroupPick', () => mockScreen('GroupPick'));
jest.mock('../../src/screens/Franchise', () => mockScreen('Franchise'));
jest.mock('../../src/screens/Calendar', () => mockScreen('Calendar'));
jest.mock('../../src/screens/ChildMode', () => mockScreen('ChildMode'));
jest.mock('../../src/screens/Home', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Night', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Overlays', () => ({__esModule: true, default: () => null}));
jest.mock('@react-navigation/native', () => ({DefaultTheme: {colors: {}}, NavigationContainer: () => null}));
jest.mock('@react-navigation/native-stack', () => ({createNativeStackNavigator: () => ({Navigator: () => null, Screen: () => null})}));
jest.mock('../../src/pageAhead', () => ({}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => true, getCurrentRoute: () => ({name: mockOn.route})}}));
jest.mock('../../src/navLock', () => ({lastNavAt: () => mockOn.nav}));
jest.mock('../../src/routeTiming', () => ({}));
jest.mock('../../src/perfTier', () => ({}));
jest.mock('../../src/focus', () => ({focusJustMoved: () => false}));
jest.mock('../../src/voiceKey', () => ({wireVoiceKey: () => () => {}}));
jest.mock('../../src/trail', () => ({}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useFirstStop', () => ({useFirstStop: () => false}));

import AppNavigator from '../../src/navigation';

test('Resume pressed on a TV just switched on: nothing else is read while the film starts', async () => {
  jest.useFakeTimers();
  const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<AppNavigator />)));
  await pass(7000); // Home, at rest
  const before = mockRead.length;
  expect(before).toBeGreaterThan(0);

  mockOn.route = 'Player';
  mockOn.nav = Date.now();
  await pass(15000);
  expect(mockRead.length).toBe(before);

  mockOn.route = 'Home'; // Back: the rest has its turn
  await pass(30000);
  expect(mockRead.length).toBe(18);
  await act(async () => r.unmount());
  jest.useRealTimers();
});
