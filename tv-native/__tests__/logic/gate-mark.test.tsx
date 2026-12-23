// "Who's watching?" with more faces than one screen holds: the mark in the corner goes with the page. It
// stood still, and the faces went under it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockPeople = Array.from({length: 63}, (_, i) => ({id: `p${i}`, name: `Person ${i}`}));
jest.mock('react-native', () => {
  const RN = jest.requireActual('./rn-stub.js');
  return {
    ...RN,
    BackHandler: {addEventListener: () => ({remove: () => {}})},
    Animated: {...RN.Animated, FlatList: 'FlatList', event: (map: unknown) => map, multiply: (of: unknown, by: number) => ({of, by})},
  };
});
jest.mock('react-native-qrcode-svg', () => 'QR');
jest.mock('../../src/profileWall', () => ({useProfileWall: () => ({profiles: mockPeople, ordered: mockPeople, setPwFor: () => {}, setPinFor: () => {}, setPin: () => {}, setPinError: () => {}})}));
jest.mock('../../src/focus', () => ({useFocusFallback: () => {}}));
jest.mock('../../src/realtime', () => ({connect: () => {}, disconnect: () => {}}));
jest.mock('../../src/remote/wall', () => ({startWallTarget: () => {}, stopWallTarget: () => {}}));
jest.mock('../../src/remote/handoff', () => ({clearPendingPlay: () => {}}));
jest.mock('../../src/screens/Reset', () => ({ResetScreen: () => null}));
jest.mock('../../src/screens/SignIn', () => ({PhoneCode: () => null, useFinish: () => ({})}));
jest.mock('../../src/components/Night', () => 'Night');
jest.mock('../../src/components/Btn', () => 'Btn');
jest.mock('../../src/components/Field', () => 'Field');
jest.mock('../../src/components/Face', () => 'Face');
jest.mock('../../src/components/Focusable', () => 'Focusable');
jest.mock('../../src/components/Skeleton', () => 'Skeleton');
jest.mock('../../src/components/States', () => ({ErrorState: () => null}));

import ProfileGate from '../../src/screens/ProfileGate';

test('the mark goes up with the page', async () => {
  let t!: TestRenderer.ReactTestRenderer;
  await act(async () => void (t = TestRenderer.create(<ProfileGate onChosen={() => {}} />)));
  const of = (type: string) => t.root.findAll(n => (n.type as unknown) === type);
  const scrolls = of('FlatList')[0].props.onScroll[0].nativeEvent.contentOffset.y;
  const mark = of('Animated.View').find(n => n.findAll(x => (x.type as unknown) === 'Text' && x.props.children === 'Aurora').length)!;
  const moves = [mark.props.style].flat(9).find((s: {transform?: unknown}) => s?.transform);
  expect(moves.transform[0].translateY.of).toBe(scrolls);
  expect(moves.transform[0].translateY.by).toBe(-1);
});
