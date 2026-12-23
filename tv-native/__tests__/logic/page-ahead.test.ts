// A section's page made while the menu rests on its name (src/pageAhead.ts), against the navigator's own router.
import {StackActions, StackRouter} from '@react-navigation/routers';
import {browseId, dropPageAhead, pageAhead} from '../../src/pageAhead';

type Route = {key: string; name: string; params?: {kind?: string}};
type State = {routes: Route[]; index: number; preloadedRoutes: Route[]};
const routeNames = ['Home', 'Browse', 'MyList', 'Detail'];
const options = {routeNames, routeParamList: {}, routeGetIdList: {Browse: browseId}} as never;
const router = StackRouter({});
let mockState: State;
const mockAct = (action: unknown) => {
  mockState = router.getStateForAction(mockState as never, action as never, options) as never ?? mockState;
};
jest.mock('../../src/rootNav', () => ({
  navRef: {
    isReady: () => true,
    getRootState: () => mockState,
    dispatch: (a: unknown) => mockAct(typeof a === 'function' ? a(mockState) : a),
  },
}));
const names = (of: Route[]) => of.map(r => (r.params?.kind ? `${r.name}/${r.params.kind}` : r.name));

beforeEach(() => {
  mockState = router.getInitialState(options) as never;
  mockAct({type: 'RESET', payload: {...mockState, routes: [{key: 'h', name: 'Home'}], index: 0}});
});

test('OK puts the page on the screen that was made: the same one, not a second', () => {
  pageAhead('movies');
  expect(names(mockState.routes)).toEqual(['Home']);
  const {key} = mockState.preloadedRoutes[0];
  mockAct(StackActions.popToTop());
  mockAct(StackActions.push('Browse', {kind: 'movie'}));
  expect(names(mockState.routes)).toEqual(['Home', 'Browse/movie']);
  expect(mockState.routes[1].key).toBe(key);
  expect(mockState.preloadedRoutes).toEqual([]);
});

test('Movies made ahead is not what Shows opens, and only the last one is kept', () => {
  pageAhead('movies');
  const {key} = mockState.preloadedRoutes[0];
  mockAct(StackActions.push('Browse', {kind: 'show'}));
  expect(names(mockState.routes)).toEqual(['Home', 'Browse/show']);
  expect(mockState.routes[1].key).not.toBe(key);
  pageAhead('list');
  expect(names(mockState.preloadedRoutes)).toEqual(['MyList']);
});

test('nothing is made for the page one is on, for one that has no page to make, or twice; it goes with the menu', () => {
  mockAct(StackActions.push('Browse', {kind: 'movie'}));
  pageAhead('movies');
  pageAhead('settings');
  expect(mockState.preloadedRoutes).toEqual([]);
  pageAhead('shows');
  const {key} = mockState.preloadedRoutes[0];
  pageAhead('shows');
  expect(mockState.preloadedRoutes.map(r => r.key)).toEqual([key]);
  dropPageAhead();
  expect(mockState.preloadedRoutes).toEqual([]);
  expect(names(mockState.routes)).toEqual(['Home', 'Browse/movie']);
});
