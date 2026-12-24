// Home that has nothing to show yet has one button, "Switch profile", with the focus on it. One OK too many at
// "Try again", or on a face in "Who's watching?", left the profile, and on a server where everybody signs in any
// press of it signed the TV out without a word.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
const mockLeave = jest.fn();
let mockMode = 'open';
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ActivityIndicator: 'ActivityIndicator', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), useNavigation: () => ({}), StackActions: {}, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('../../src/api', () => ({...jest.requireActual('../../src/api'), getAuthMode: () => mockMode}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1', switchProfile: mockLeave})}));
jest.mock('../../src/navSection', () => ({...jest.requireActual('../../src/navSection'), useMe: () => ({name: 'Dana'})}));
jest.mock('../../src/useHome', () => ({useHome: () => ({data: null, error: '', retry: () => {}, remove: () => {}, viewMoved: () => {}})}));
jest.mock('../../src/components/NavRail', () => ({...jest.requireActual('../../src/components/NavRail'), ...mockHost('NavRail')}));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Row', () => ({...mockHost('Row'), shelfGeom: () => ({})}));
jest.mock('../../src/components/HeroTrailer', () => ({makeFilm: () => ({get: () => null}), useQuietTrailer: () => () => {}}));
jest.mock('../../src/components/HomeHero', () => ({GAP: 4, Going: () => null, HeroArt: () => null, HeroWords: () => null}));
jest.mock('../../src/homeScreen', () => ({useHomeScreenLinks: () => {}}));
jest.mock('../../src/useParties', () => ({useParties: () => []}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/useUpdateOffer', () => ({useUpdateOffer: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}, warmSections: () => {}}));
jest.mock('../../src/perfTier', () => ({glance: () => () => {}, measureOnce: () => () => {}, isLite: () => false}));
jest.mock('../../src/useSuggestion', () => ({useSuggestion: () => ({lead: {get: () => null, set: () => {}, aim: () => {}, subscribe: () => () => {}}, start: () => {}, stop: () => {}, plays: () => {}, another: () => {}, others: () => false, dismiss: () => {}, undo: null})}));

import Home from '../../src/screens/Home';
import {closeOverlay, useOverlay} from '../../src/overlay';

let up: ReturnType<typeof useOverlay>;
const Watch = () => ((up = useOverlay()), null);

const home = async () => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => void (r = TestRenderer.create(<><Home navigation={{addListener: () => () => {}} as never} route={{} as never} /><Watch /></>)));
  return {r, press: () => act(async () => r.root.find(n => (n.type as unknown) === 'Btn' && n.props.label === 'Switch profile').props.onPress())};
};
beforeEach(() => {
  mockLeave.mockClear();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());
const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

test.each(['open', 'closed'])('the OK that comes with the page is not for "Switch profile" (%s)', async mode => {
  mockMode = mode;
  const {r, press} = await home();
  await wait(400);
  await press();
  expect(mockLeave).not.toHaveBeenCalled();
  expect(up).toBeNull();
  await act(async () => r.unmount());
});

test('a press that is meant for it: who is watching, at once', async () => {
  mockMode = 'open';
  const {r, press} = await home();
  await wait(1000);
  await press();
  expect(mockLeave).toHaveBeenCalledTimes(1);
  expect(up).toBeNull();
  await act(async () => r.unmount());
});

test('where it signs this TV out it asks first, as the menu does', async () => {
  mockMode = 'closed';
  const {r, press} = await home();
  await wait(1000);
  await press();
  expect(mockLeave).not.toHaveBeenCalled();
  const {title, items} = up as unknown as {title: string; items: {label: string; onPress: () => void}[]};
  expect([title, ...items.map(i => i.label)]).toEqual(['Somebody else?', 'Sign out', 'Stay as Dana']);
  items[1].onPress();
  expect(mockLeave).not.toHaveBeenCalled();
  items[0].onPress();
  expect(mockLeave).toHaveBeenCalledTimes(1);
  await act(async () => (closeOverlay(), r.unmount()));
});
