// The page made ahead for the card in focus is not the one that opens after the television slept: the timer
// that takes it away stands still in the box's sleep (src/pageAhead.ts).
type State = {key: string; routes: object[]; index: number; preloadedRoutes: object[]};
let mockState: State = {key: 's', routes: [{key: 'h', name: 'Home'}], index: 0, preloadedRoutes: []};
type Heard = ((s: string) => void)[];
jest.mock('react-native', () => {
  const heard: Heard = [];
  return {...jest.requireActual('./rn-stub.js'), AppState: {currentState: 'active', heard, addEventListener: (_: string, fn: Heard[0]) => (heard.push(fn), {remove: () => {}})}};
});
const app = (s: string) => (jest.requireMock('react-native').AppState.heard as Heard).forEach(fn => fn(s));
jest.mock('../../src/realtime', () => ({onLibraryNews: () => {}}));
jest.mock('../../src/rootNav', () => ({
  navRef: {isReady: () => true, getRootState: () => mockState, dispatch: (a: (s: State) => {payload: State}) => void (mockState = a(mockState).payload)},
}));

import {titleAhead, titleParams} from '../../src/pageAhead';

test('OK on the same card the next evening opens a new page, not the one of yesterday', () => {
  jest.useFakeTimers();
  const show = {id: 'silo', type: 'show', title: 'Silo', source: 'downloaded'} as never;
  titleAhead(show);
  expect(titleParams(show)).toEqual({item: show, ahead: 1});
  app('background');
  jest.setSystemTime(Date.now() + 20 * 3600e3); // (the clock went on, no timer did)
  app('active');
  expect(mockState.preloadedRoutes).toEqual([]);
  expect(titleParams(show)).toEqual({item: show});
  jest.useRealTimers();
});
