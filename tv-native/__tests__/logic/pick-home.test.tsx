// Help me choose with nothing to suggest: "Go to Home" goes to the Home there is, on the navigator's own router.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CommonActions, StackActions, StackRouter} from '@react-navigation/routers';

jest.mock('react-native', () => jest.requireActual('./rn-stub.js'));
jest.mock('@react-navigation/native', () => ({createNavigationContainerRef: () => ({isReady: () => false}), useIsFocused: () => true, NavigationContext: jest.requireActual('react').createContext(null)}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useChoice', () => ({useChoice: () => ({now: null, before: null, ahead: null, state: 'none', kind: ''}), warmChoice: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/HomeHero', () => ({styles: {}, HeroPicture: () => null, Name: () => null}));
jest.mock('../../src/components/States', () => ({Empty: 'Empty', ErrorState: () => null}));

import Pick from '../../src/screens/Pick';

test('there is one Home after it, and Back from there leaves', () => {
  const names = {routeNames: ['Home', 'Pick'], routeParamList: {}, routeGetIdList: {}};
  const router = StackRouter({});
  let state = router.getInitialState(names) as {routes: {key: string; name: string}[]; key: string};
  const act_ = (a: object) => {
    state = router.getStateForAction(state as never, a as never, names) as never;
  };
  act_(StackActions.push('Pick'));
  const {key: source} = state.routes[1];
  const from = (a: object) => act_({...a, source, target: state.key});
  const navigation = {navigate: (n: string) => from(CommonActions.navigate(n)), popToTop: () => from(StackActions.popToTop())} as never;
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => void (tree = TestRenderer.create(<Pick navigation={navigation} route={{} as never} />)));
  act(() => tree.root.findByType('Empty' as never).props.onAction());
  expect(state.routes.map(r => r.name)).toEqual(['Home']);
  act(() => tree.unmount());
});
