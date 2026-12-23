// Back while a film sent from the phone ("Play on TV", remote/open.ts) lies over a page with something open on
// it: it leaves the film. What is open under it neither hears the press nor closes unseen.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBacks: (() => boolean)[] = [];
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  BackHandler: {addEventListener: (_: string, fn: () => boolean) => (mockBacks.push(fn), {remove: () => void mockBacks.splice(mockBacks.indexOf(fn), 1)})},
}));
jest.mock('react-native-qrcode-svg', () => 'QR');
jest.mock('../../src/components/Btn', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Field', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Night', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/focus', () => ({useKeyTrap: () => {}, useFocusFallback: () => {}}));
import {NavigationContext} from '@react-navigation/native';
import Sheet from '../../src/components/Sheet';
import {useBack} from '../../src/screens/door';

const page = {isFocused: () => true};
const Question = ({onClose}: {onClose: () => void}) => (useBack(onClose), null);
const shown = (el: React.ReactElement, on: object | undefined = page) => {
  let t!: TestRenderer.ReactTestRenderer;
  act(() => void (t = TestRenderer.create(<NavigationContext.Provider value={on as never}>{el}</NavigationContext.Provider>)));
  return t;
};
// (React Native's own: the newest first, until one takes it. The last is the navigator, which leaves the page on top.)
const back = () => [...mockBacks].reverse().some(fn => fn());
let close: jest.Mock;
beforeEach(() => {
  close = jest.fn();
  page.isFocused = () => true;
});

test.each([
  ['the orders of Movies or My List', () => <Sheet onClose={close} />],
  ['a question of a page (Children mode, "What do you love?")', () => <Question onClose={close} />],
])('%s', (_, open) => {
  const t = shown(open());
  page.isFocused = () => false;
  expect(back()).toBe(false);
  expect(close).not.toHaveBeenCalled();
  page.isFocused = () => true;
  expect(back()).toBe(true);
  expect(close).toHaveBeenCalledTimes(1);
  act(() => t.unmount());
  expect(mockBacks).toEqual([]);
});

test('a panel above every page (Overlays.tsx) always closes', () => {
  const t = shown(<Sheet onClose={close} />, undefined);
  expect(back()).toBe(true);
  expect(close).toHaveBeenCalledTimes(1);
  act(() => t.unmount());
});
