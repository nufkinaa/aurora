// A film started from outside a screen (an invitation, a link, a notification): over another film it takes
// that one's place, so two of them never follow one watch party and Back does not start the first again.
const mockSent: {type: string; payload: {name: string}}[] = [];
let mockTop = 'Home';
const mockUnder: string[] = [];
jest.mock('@react-navigation/native', () => ({
  createNavigationContainerRef: () => ({isReady: () => true, getCurrentRoute: () => ({name: mockTop}), getRootState: () => ({routes: [...mockUnder, mockTop].map(name => ({name}))}), dispatch: (a: never) => mockSent.push(a)}),
  StackActions: {push: (name: string) => ({type: 'PUSH', payload: {name}}), replace: (name: string) => ({type: 'REPLACE', payload: {name}}), popTo: jest.requireActual('@react-navigation/routers').StackActions.popTo},
}));
jest.mock('../../src/navLock', () => ({navReady: () => true}));
jest.mock('../../src/party', () => ({party: {current: null}}));
import {party} from '../../src/party';
import {openOver, pushScreen, rootNav} from '../../src/rootNav';

test('a film over a film takes its place; everything else goes on top', () => {
  pushScreen('Player', {id: 'a', title: 'A'});
  mockTop = 'Player';
  pushScreen('Player', {id: 'b', title: 'B'});
  openOver('Player', {id: 'c'});
  (rootNav().nav as {push: (n: string, p: object) => void}).push('Player', {id: 'd'});
  pushScreen('Detail', {item: {id: 'x', title: 'X'}} as never);
  expect(mockSent.map(a => a.type)).toEqual(['PUSH', 'REPLACE', 'REPLACE', 'REPLACE', 'PUSH']);
});

test('the link of the party one is in leads back to its film, and ends nothing', () => {
  mockSent.length = 0;
  party.current = {code: 'ABCD'} as never;
  mockTop = 'Player';
  openOver('Player', {id: 'a', party: 'ABCD'});
  expect(mockSent).toEqual([]);
  mockTop = 'Detail';
  mockUnder.push('Player');
  openOver('Player', {id: 'a', party: 'ABCD'});
  expect(mockSent.map(a => a.type)).toEqual(['POP_TO']);
  // (and the film is still the film: its route keeps what it was opened with)
  const {StackRouter} = jest.requireActual('@react-navigation/routers');
  const routeNames = ['Home', 'Player', 'Detail'];
  const was = {type: 'stack', key: 's', index: 2, stale: false, routeNames, preloadedRoutes: [], routes: [{key: 'h', name: 'Home'}, {key: 'p', name: 'Player', params: {id: 'a', party: 'ABCD'}}, {key: 'd', name: 'Detail'}]};
  const now = StackRouter({}).getStateForAction(was, mockSent[0], {routeNames, routeParamList: {}, routeGetIdList: {}});
  expect(now.routes[now.index]).toMatchObject({name: 'Player', params: {id: 'a', party: 'ABCD'}});
  // (just made on the title's page: there is no player yet)
  mockUnder.length = 0;
  openOver('Player', {id: 'a', party: 'ABCD'});
  expect(mockSent.map(a => a.type)).toEqual(['POP_TO', 'PUSH']);
});
