// The remote's own microphone key (src/voiceKey.ts), and words from the TV's own search.
type Rig = {press: () => void; link: (e: {url: string}) => void};
jest.mock('react-native', () => {
  const rig = {} as Rig;
  return {
    ...jest.requireActual('./rn-stub.js'),
    rig,
    NativeModules: {AuroraVoice: {captureKeys: () => {}}},
    NativeEventEmitter: class {
      addListener(_: string, fn: () => void) {
        rig.press = fn;
        return {remove: () => {}};
      }
    },
    Linking: {
      getInitialURL: () => Promise.resolve(null),
      addEventListener: (_: string, fn: (e: {url: string}) => void) => {
        rig.link = fn;
        return {remove: () => {}};
      },
    },
  };
});
const mockAt = {route: 'Home'};
const mockPush = jest.fn();
jest.mock('../../src/rootNav', () => ({
  currentRouteName: () => mockAt.route,
  navRef: {isReady: () => true, navigate: jest.fn()},
  pushScreen: (...a: unknown[]) => mockPush(...a),
}));

import {closeOverlay, openPeek, overlayOpen} from '../../src/overlay';
import {wireVoiceKey} from '../../src/voiceKey';

const {rig} = jest.requireMock('react-native') as {rig: Rig};
const menu = () => openPeek({id: 'dune', title: 'Dune', type: 'movie'} as never);
let off: () => void;
beforeEach(() => {
  mockPush.mockReset();
  off = wireVoiceKey();
  menu();
});
afterEach(() => {
  off();
  closeOverlay();
});

test('a menu that is up closes: Search would come under it, and the menu would keep the keys', () => {
  mockAt.route = 'Home';
  mockPush.mockImplementation(() => expect(overlayOpen()).toBe(false));
  rig.press();
  expect(mockPush).toHaveBeenCalledWith('Search', {voice: true});
  menu();
  rig.link({url: 'aurora://search?q=dune'});
  expect(mockPush).toHaveBeenLastCalledWith('Search', {q: 'dune'});
});

test('over a film the key does nothing, to a panel neither', () => {
  mockAt.route = 'Player';
  rig.press();
  expect([mockPush.mock.calls.length, overlayOpen()]).toEqual([0, true]);
});
