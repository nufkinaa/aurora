// A finger that rests on something opens its menu, also when Aurora was too busy to notice in time.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), Pressable: 'Pressable'}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));
jest.mock('../../src/trail', () => ({trail: () => {}}));
import Tap from '../../src/phone/ui/Tap';

/** What React Native says when its own timer for a hold came too late: pressed at one time, let go at another. */
const finger = (ms: number | null, props: Partial<React.ComponentProps<typeof Tap>>) => {
  const did: string[] = [];
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => void (tree = TestRenderer.create(<Tap onPress={() => did.push('press')} onLongPress={() => did.push('hold')} {...props} />)));
  const it = tree.root.find(n => (n.type as unknown) === 'Pressable');
  act(() => {
    it.props.onPressIn?.({nativeEvent: {timestamp: 1000}});
    it.props.onPressOut?.({nativeEvent: {}});
    it.props.onPress({nativeEvent: ms === null ? {} : {timestamp: 1000 + ms}});
  });
  act(() => tree.unmount());
  return did.join();
};

test('a hold that nobody noticed in time is still a hold, not a press', () => {
  for (const flat of [false, true]) {
    expect(finger(800, {flat, delayLongPress: 420})).toBe('hold');
    expect(finger(120, {flat, delayLongPress: 420})).toBe('press');
    // (React Native's own time when none is given)
    expect(finger(450, {flat})).toBe('press');
    expect(finger(520, {flat})).toBe('hold');
  }
});

test('without a menu a long press is a press, and so is one that has no time (a screen reader)', () => {
  expect(finger(3000, {onLongPress: undefined})).toBe('press');
  expect(finger(null, {})).toBe('press');
});
