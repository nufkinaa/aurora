// The heads of two of the phone's pages: nothing under them moves at a press, and nothing says it listens
// when it does not.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
const mockMic = {on: false, failed: false, says: '', words: '', other: null, press: () => {}, stop: () => {}, switchLang: () => {}, level: null as unknown};
jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), BackHandler: {addEventListener: () => ({remove: () => {}})}, Keyboard: {dismiss: () => {}}}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true, createNavigationContainerRef: () => ({isReady: () => false})}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}), useSafeAreaFrame: () => ({x: 0, y: 0, width: 390, height: 844})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useSearchVoice', () => ({useSearchVoice: () => mockMic}));
jest.mock('../../src/useMyList', () => ({
  lotsOf: (d: {items: object[]}) => ({next: d.items, seen: []}),
  useMyList: () => ({data: {items: [{id: 'a', title: 'A', type: 'movie'}, {id: 'b', title: 'B', type: 'movie'}], cal: null}, failed: false, read: () => {}, view: {kind: '', sort: 'added'}, setView: () => {}, takeOff: async () => true, putBack: async () => {}}),
}));
jest.mock('../../src/phone/nav', () => ({usePNav: () => ({push: () => {}, canGoBack: () => false, isFocused: () => true}), pushPhone: () => {}}));
jest.mock('../../src/phone/ui/Icon', () => mockHost('Icon'));
jest.mock('../../src/phone/ui/Field', () => mockHost('Field'));
jest.mock('../../src/phone/ui/Empty', () => mockHost('Empty'));
jest.mock('../../src/phone/ui/Shelf', () => mockHost('Shelf'));
jest.mock('../../src/phone/ui/Lead', () => ({...mockHost('Lead'), BoneLead: () => null}));
jest.mock('../../src/phone/sheets/PersonSheet', () => ({openPerson: () => {}}));
jest.mock('../../src/phone/ui/Tap', () => mockHost('Tap'));
jest.mock('../../src/phone/ui/Top', () => ({...mockHost('Top'), useBarBottom: () => 90, useTop: () => ({onScroll: () => {}, moved: 0})}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 80}));
jest.mock('../../src/phone/ui/Menu', () => mockHost('Menu'));
jest.mock('../../src/phone/ui/Grid', () => {
  const R = jest.requireActual('react');
  return {...mockHost('Grid'), default: (p: {header: unknown}) => R.createElement('Grid', null, p.header), BoneGrid: () => null};
});

import MyList from '../../src/phone/screens/MyList';
import Search from '../../src/phone/screens/Search';

type Node = TestRenderer.ReactTestInstance;
const draw = async (page: React.ReactElement) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(page)));
  return tree;
};
const style = (n: Node) => Object.assign({}, ...[n.props.style].flat(9));
const taps = (tree: TestRenderer.ReactTestRenderer) => tree.root.findAll(n => (n.type as unknown) === 'Tap');

test('My List: "Edit" is pressed, the icons beside it go, and the posters stay where they are', async () => {
  const tree = await draw(<MyList />);
  const high = () => Math.max(...taps(tree).map(t => style(t).height || style(t).minHeight));
  const before = high();
  await act(async () => taps(tree).find(t => t.props.uiId === 'mylist.edit')!.props.onPress());
  expect(taps(tree).map(t => t.props.accessibilityLabel)).toEqual(['Done']);
  expect(high()).toBe(before);
  await act(async () => tree.unmount());
});

test('Search: the red light is on while it listens, and off beside what went wrong', async () => {
  const {Animated} = jest.requireMock('react-native');
  mockMic.level = new Animated.Value(0);
  const red = (tree: TestRenderer.ReactTestRenderer) => tree.root.findAll(n => typeof n.type === 'string' && !!style(n).backgroundColor && style(n).width === style(n).height && style(n).width < 20).length;
  for (const [state, lights] of [[{on: true, failed: false, says: 'Listening'}, 1], [{on: false, failed: true, says: "Didn't catch that"}, 0]] as const) {
    Object.assign(mockMic, state);
    const tree = await draw(<Search />);
    expect(red(tree)).toBe(lights);
    await act(async () => tree.unmount());
  }
});
