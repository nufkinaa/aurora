// A film started from outside a screen (an invitation, a link, a notification): over another film it takes
// that one's place, so two of them never follow one watch party and Back does not start the first again.
const mockSent: {type: string; payload: {name: string}}[] = [];
let mockTop = 'Home';
jest.mock('@react-navigation/native', () => ({
  createNavigationContainerRef: () => ({isReady: () => true, getCurrentRoute: () => ({name: mockTop}), dispatch: (a: never) => mockSent.push(a)}),
  StackActions: {push: (name: string) => ({type: 'PUSH', payload: {name}}), replace: (name: string) => ({type: 'REPLACE', payload: {name}})},
}));
jest.mock('../../src/navLock', () => ({navReady: () => true}));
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
