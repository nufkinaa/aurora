// A page made while focus rests on what opens it: a section's name in the menu, a title's card
// (src/pageAhead.ts), against the navigator's own router.
import {StackActions, StackRouter} from '@react-navigation/routers';
import {browseId, dropPageAhead, pageAhead, titleAhead, titleId, titleParams} from '../../src/pageAhead';

type Route = {key: string; name: string; params?: {kind?: string; ahead?: number; item?: {id: string}}};
type State = {routes: Route[]; index: number; preloadedRoutes: Route[]};
const routeNames = ['Home', 'Browse', 'MyList', 'Detail', 'Pick'];
const options = {routeNames, routeParamList: {}, routeGetIdList: {Browse: browseId, Detail: titleId}} as never;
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
jest.mock('../../src/realtime', () => ({onLibraryNews: jest.fn()}));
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
  pageAhead('ai');
  const [pick] = mockState.preloadedRoutes;
  mockAct(StackActions.popToTop());
  mockAct(StackActions.push('Pick'));
  expect(mockState.routes.map(r => r.key)).toEqual(['h', pick.key]);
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

const film = (id: string) => ({id, title: id, type: 'movie', source: 'downloaded'}) as never;
test("a title's page made ahead is opened by the press on its card, and by no other", () => {
  titleAhead(film('a'));
  titleAhead(film('b'));
  expect(mockState.preloadedRoutes.map(r => r.params?.item?.id)).toEqual(['b']);
  const {key} = mockState.preloadedRoutes[0];
  mockAct(StackActions.push('Detail', titleParams(film('a'))));
  expect(mockState.routes[1].key).not.toBe(key);
  mockAct(StackActions.push('Detail', titleParams(film('b'))));
  expect(mockState.routes.map(r => r.params?.item?.id)).toEqual([undefined, 'a', 'b']);
  expect(mockState.routes[2].key).toBe(key);
  expect(mockState.preloadedRoutes).toEqual([]);
});

test('a title opened again further on is a page of its own: Back still goes through both', () => {
  titleAhead(film('a'));
  mockAct(StackActions.push('Detail', titleParams(film('a'))));
  mockAct(StackActions.push('Detail', titleParams(film('b'))));
  titleAhead(film('a'));
  mockAct(StackActions.push('Detail', titleParams(film('a'))));
  expect(mockState.routes.map(r => r.params?.item?.id)).toEqual([undefined, 'a', 'b', 'a']);
  mockAct(StackActions.push('Detail', titleParams(film('b'))));
  expect(mockState.routes).toHaveLength(5);
});

test('one nobody opens for minutes goes again', () => {
  jest.useFakeTimers();
  titleAhead(film('a'));
  jest.advanceTimersByTime(4 * 60000);
  expect(mockState.preloadedRoutes).toEqual([]);
  expect(titleParams(film('a'))).toEqual({item: film('a')});
  jest.useRealTimers();
});

test('a title that was deleted or arrived since: the page made ahead is not what a press opens', () => {
  const item = {id: 'a', type: 'movie'} as never;
  titleAhead(item);
  expect(titleParams(item).ahead).toBeDefined();
  jest.requireMock('../../src/realtime').onLibraryNews.mock.calls[0][0]();
  expect(mockState.preloadedRoutes).toEqual([]);
  expect(titleParams(item)).toEqual({item});
});
