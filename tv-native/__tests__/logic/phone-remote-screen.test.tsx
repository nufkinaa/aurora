// The remote (src/phone/screens/Remote.tsx) over a TV that answers: every key is one command, a press is
// drawn before the TV has answered, and the screen says what is in the way.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockDims = {width: 411, height: 915, fontScale: 1};
jest.mock('react-native', () => {
  const stub = jest.requireActual('./rn-stub.js');
  return {
    ...stub,
    Animated: {...stub.Animated, multiply: (a: unknown) => a, add: (a: unknown) => a},
    PanResponder: {create: (panHandlers: object) => ({panHandlers})},
    ScrollView: 'ScrollView',
    TextInput: 'TextInput',
    ActivityIndicator: 'ActivityIndicator',
    useWindowDimensions: () => mockDims,
  };
});
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 24, bottom: 16, left: 0, right: 0}), useSafeAreaFrame: () => ({x: 0, y: 0, ...mockDims})}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/phone/ui/Tap', () => mockHost('Tap'));
jest.mock('../../src/phone/ui/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Pic', () => ({...mockHost('Pic'), wideArt: () => []}));
jest.mock('../../src/phone/ui/Empty', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: ({title, text, action}: Record<string, any>) => R.createElement('Text', {}, title, text, action && R.createElement('Tap', {accessibilityLabel: action.label, onPress: action.onPress}))};
});
jest.mock('../../src/phone/ui/Sheet', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: {visible: boolean; title?: string; children: React.ReactNode; footer?: React.ReactNode}) => (p.visible ? R.createElement('Sheet', p, p.title, p.children, p.footer) : null),
    useFirstField: () => null, useCloseSheet: () => (then?: () => void) => then?.(),
  };
});
let mockParams: {deviceId?: string} | undefined;
jest.mock('@react-navigation/native', () => ({useRoute: () => ({params: mockParams})}));
const mockHome = jest.fn();
jest.mock('../../src/api', () => ({api: {home: (id: string) => mockHome(id)}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'Maya'})}));
jest.mock('../../src/playback/session', () => ({fmt: (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`}));
let mockOnline = true;
jest.mock('../../src/realtime', () => ({isOpen: () => mockOnline}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));
jest.mock('../../src/phone/native', () => ({phoneNative: {haptic: () => {}}}));
const mockPush = jest.fn();
const mockLeave = jest.fn();
jest.mock('../../src/phone/nav', () => ({pushPhone: (...a: unknown[]) => mockPush(...a), usePNav: () => ({canGoBack: () => true, goBack: mockLeave})}));
const mockHere = jest.fn();
jest.mock('../../src/phone/remote/playOnTv', () => ({
  continueHere: (...a: unknown[]) => mockHere(...a),
  livePosition: (n: {position: number}) => n.position,
}));
// the TVs: a list the test sets, every command kept and answered
let mockList: Record<string, any>[] = [];
const mockCmd = jest.fn();
const mockPlayOn = jest.fn();
let mockAnswer: () => Promise<Record<string, unknown>> = () => Promise.resolve({ok: true});
jest.mock('../../src/phone/remote/controller', () => ({
  useDevices: () => mockList,
  useDeviceState: () => null,
  command: (...a: unknown[]) => {
    mockCmd(...a);
    return mockAnswer();
  },
  playOn: (...a: unknown[]) => {
    mockPlayOn(...a);
    return Promise.resolve({ok: true});
  },
  devicesHeard: () => true,
  householdOn: () => false,
}));
import Remote from '../../src/phone/screens/Remote';

const VOLUME = {supported: true, level: 0.5, muted: false, scope: 'system'};
const NOW = {
  id: 'e1',
  title: 'Episode 1',
  showTitle: 'Test Show',
  epTitle: 'Its name',
  season: 1,
  episode: 1,
  poster: '/img/p.png',
  backdrop: '/img/b.png',
  duration: 2700,
  position: 754,
  paused: false,
  buffering: false,
  canSeek: true,
  hasNext: true,
  nextLabel: 'S1 E2',
  subs: [
    {id: 's0', label: 'English', lang: 'en'},
    {id: 's1', label: 'Hebrew', lang: 'he'},
  ],
  sub: 's0',
  audios: [
    {id: '0', label: 'English', lang: 'en'},
    {id: '1', label: 'Commentary', lang: 'en'},
  ],
  audio: '0',
  subDelay: 0,
};
const tv = (id: string, name: string, now: object | null = null, o: Record<string, unknown> = {}) => ({
  deviceId: id,
  name,
  kind: 'tv',
  mine: true,
  caps: {navigate: true, volume: true, playItem: true, tracks: true},
  heardAt: Date.now(),
  state: {screen: now ? 'player' : 'home', appState: 'active', now, volume: VOLUME},
  ...o,
});
const store = (jest.requireActual('@react-native-async-storage/async-storage') as {__store: Map<string, string>}).__store;

let tree: TestRenderer.ReactTestRenderer;
const settle = () => act(async () => new Promise<void>(r => setTimeout(r, 0)));
const open = async (...list: Record<string, unknown>[]) => {
  mockList = list;
  await act(async () => {
    tree = TestRenderer.create(<Remote />);
  });
  await settle();
};
const said = () => {
  const out: string[] = [];
  const read = (n: TestRenderer.ReactTestInstance | string) => (typeof n === 'string' ? void out.push(n) : n.children.forEach(read));
  read(tree.root);
  return out.join(' ');
};
const labels = () => tree.root.findAll(n => (n.type as unknown) === 'Tap').map(n => n.props.accessibilityLabel);
const press = async (label: string) => {
  const b = tree.root.findAll(n => (n.type as unknown) === 'Tap' && n.props.accessibilityLabel === label)[0];
  if (!b) throw new Error(`no "${label}" in: ${labels().join(', ')}`);
  await act(async () => void b.props.onPress());
  await settle();
};
const told = () => mockCmd.mock.calls[mockCmd.mock.calls.length - 1];
const finger = (testID: string) => tree.root.find(n => n.props.testID === testID && !!n.props.onPanResponderMove).props;

beforeEach(() => {
  store.clear();
  mockParams = undefined;
  mockOnline = true;
  mockDims = {width: 411, height: 915, fontScale: 1};
  mockAnswer = () => Promise.resolve({ok: true});
  [mockCmd, mockPlayOn, mockToast, mockPush, mockHere, mockLeave, mockHome].forEach(f => f.mockReset());
  mockHome.mockResolvedValue({rows: []});
});
afterEach(() => act(() => tree.unmount()));

test('what plays, with its keys and its tools, and no more than that', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  expect(said()).toContain('Living room TV');
  expect(said()).toContain('Test Show S1 E1 · Its name 12:34 −32:26');
  expect(labels()).toEqual([
    'Close the remote',
    'Living room TV',
    'More',
    'Back 10 seconds',
    'Pause',
    'Forward 10 seconds',
    'Subtitles',
    'Sound',
    'Next episode',
    'Mute',
    'Volume down',
    'Volume up',
    'Playing',
    'Pad',
  ]);
});

test('each key is one command', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  const keys: [string, unknown[]][] = [
    ['Back 10 seconds', ['tv1', 'skip', {by: -10}]],
    ['Forward 10 seconds', ['tv1', 'skip', {by: 10}]],
    ['Next episode', ['tv1', 'next', {}]],
    ['Volume up', ['tv1', 'volume', {step: 1}]],
    ['Volume down', ['tv1', 'volume', {step: -1}]],
    ['Mute', ['tv1', 'mute', {on: true}]],
  ];
  for (const [label, sent] of keys) {
    await press(label);
    expect(told()).toEqual(sent);
  }
  expect(labels()).toContain('Unmute');
  expect(mockCmd).toHaveBeenCalledTimes(keys.length);
});

test('a press shows before the TV has answered; a refusal takes it back and says why', async () => {
  let answer: (v: Record<string, unknown>) => void = () => {};
  mockAnswer = () => new Promise(r => (answer = r));
  await open(tv('tv1', 'Living room TV', NOW));
  await press('Pause');
  expect(labels()).toContain('Play');
  expect(told()).toEqual(['tv1', 'toggle', {}]);
  await act(async () => answer({ok: false, error: 'timeout', message: 'No answer. Is it still on?'}));
  expect(labels()).toContain('Pause');
  expect(mockToast).toHaveBeenCalledWith('No answer. Is it still on?');
  // (pressed faster than the server lets through: nothing to tell)
  mockToast.mockClear();
  mockAnswer = () => Promise.resolve({ok: false, error: 'slow-down', message: 'x'});
  await press('Volume up');
  expect(mockToast).not.toHaveBeenCalled();
});

test('the line follows the finger, and the TV hears of it once', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  await act(async () => tree.root.find(n => n.props.testID === 'line' && !!n.props.onLayout).props.onLayout({nativeEvent: {layout: {width: 300}}}));
  await act(async () => finger('line').onPanResponderGrant({nativeEvent: {locationX: 100}}));
  await act(async () => finger('line').onPanResponderMove({}, {dx: 50}));
  expect(said()).toContain('22:30');
  expect(mockCmd).not.toHaveBeenCalled();
  await act(async () => finger('line').onPanResponderRelease({}, {dx: 100}));
  expect(mockCmd.mock.calls).toEqual([['tv1', 'seek', {to: 1800}]]);
  expect(said()).toContain('30:00');
});

test('subtitles with their timing, and the sound', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  await press('Subtitles');
  expect(said()).toContain('In time');
  await press('Subtitles later');
  expect(told()).toEqual(['tv1', 'sub_delay', {by: 0.5}]);
  expect(said()).toContain('+0.5 s');
  await press('Hebrew');
  expect(told()).toEqual(['tv1', 'sub', {id: 's1'}]);
  await press('Off');
  expect(told()).toEqual(['tv1', 'sub', {id: null}]);
  await press('Sound');
  await press('Commentary');
  expect(told()).toEqual(['tv1', 'audio', {id: '1'}]);
});

test('the pad: its zones, a swipe that keeps stepping, Back and Home; none for a TV that cannot be steered', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  await press('Pad');
  expect(labels()).not.toContain('Pause');
  for (const [label, key] of [['Up', 'up'], ['Down', 'down'], ['Left', 'left'], ['Right', 'right'], ['OK', 'ok'], ['Back', 'back'], ['Home', 'home']]) {
    await press(label);
    expect(told()).toEqual(['tv1', 'key', {key}]);
  }
  mockCmd.mockClear();
  const pad = finger('pad');
  expect(pad.onMoveShouldSetPanResponderCapture({}, {dx: 12, dy: 2})).toBe(false);
  expect(pad.onMoveShouldSetPanResponderCapture({}, {dx: 34, dy: 2})).toBe(true);
  await act(async () => {
    pad.onPanResponderGrant();
    pad.onPanResponderMove({}, {dx: 40, dy: 0});
    pad.onPanResponderMove({}, {dx: 75, dy: 0});
    pad.onPanResponderMove({}, {dx: 75, dy: 72});
  });
  expect(mockCmd.mock.calls.map(c => c[2].key)).toEqual(['right', 'right', 'down']);
  act(() => tree.unmount());
  await open(tv('tv1', 'Living room TV', NOW, {caps: {navigate: false, volume: false}}));
  expect(labels()).not.toContain('Pad');
  expect(labels()).not.toContain('Volume up');
});

test('sideways both halves are there at once', async () => {
  mockDims = {width: 915, height: 411, fontScale: 1};
  await open(tv('tv1', 'Living room TV', NOW));
  expect(labels()).toEqual(expect.arrayContaining(['Pause', 'OK', 'Volume up']));
  expect(labels()).not.toContain('Playing');
  expect(tree.root.findAll(n => (n.type as unknown) === 'Pic')).toHaveLength(0);
});

test('nothing plays: what they were watching, there from where it was', async () => {
  mockHome.mockResolvedValue({rows: [{id: 'continue', title: 'x', items: [{id: 'f1', title: 'Arrival', progress: {position: 90, duration: 600}}]}]});
  await open(tv('tv1', 'Living room TV'));
  expect(said()).toContain('Nothing is playing Pick something and it plays on Living room TV.');
  await press('Play Arrival on Living room TV');
  expect(mockPlayOn).toHaveBeenCalledWith(expect.objectContaining({deviceId: 'tv1'}), expect.objectContaining({id: 'f1'}), {position: 90});
});

test('several TVs: the one that plays is shown, another can be chosen and is remembered', async () => {
  await open(tv('tv1', 'Living room TV'), tv('tv2', 'Bedroom TV', NOW));
  await press('Bedroom TV. Choose another');
  expect(said()).toContain('Your TVs');
  await press('Living room TV, On Home');
  expect(labels()).toContain('Living room TV. Choose another');
  expect(store.get('aurora.phone.remote.last')).toBe('tv1');
});

test('the TV asked for has gone while another is on: it says so, and the other is there to press', async () => {
  mockParams = {deviceId: 'a'};
  await open(tv('b', 'Bedroom'));
  expect(said()).toContain("That one isn't on any more");
  await press('Bedroom, On Home');
  expect(said()).toContain('Nothing is playing');
  expect(said()).toContain('Bedroom');
});

test('more: on this phone, stop, another name, a TV to sign in', async () => {
  await open(tv('tv1', 'Living room TV', NOW));
  await press('More');
  await press('Continue on this phone, The TV pauses');
  expect(mockHere).toHaveBeenCalledWith(expect.objectContaining({deviceId: 'tv1'}), expect.objectContaining({id: 'e1'}));
  await press('Stop');
  expect(told()).toEqual(['tv1', 'stop', {}]);
  await press('Sign in a TV');
  expect(mockPush).toHaveBeenCalledWith('PairTv', {code: null});
  await press('Rename');
  await act(async () => tree.root.findByType('TextInput' as never).props.onChangeText(' Kids room '));
  await press('Save');
  expect(told()).toEqual(['tv1', 'rename', {name: 'Kids room'}]);
});

test('no TV is on, and no line to the server', async () => {
  await open();
  expect(said()).toContain('No TV is on Open Aurora on your TV, signed in as Maya, and it shows up here.');
  await press('Sign in a TV');
  expect(mockPush).toHaveBeenCalledWith('PairTv', {code: null});
  act(() => tree.unmount());
  mockOnline = false;
  await open(tv('tv1', 'Living room TV', NOW));
  expect(said()).toContain('Reconnecting');
  await press('Close the remote');
  expect(mockLeave).toHaveBeenCalled();
});
